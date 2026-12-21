import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * CATALOGUE-PAGES-1 · CROISSANCE-1 (AUDIT-B+2 slice 5: F-05, F-89 c) — THE SEAM,
 * on real workerd: the supplier app's OWN ports, against the REAL Worker, with
 * the outcome asked of the stored truth — the collection resellers browse and
 * the book's own board — never of the response that claimed it.
 *
 * 50 offers (26 for the supplier who is cut, 24 for a neighbour) is past every
 * page the Worker serves (40 for a list, 20 for a cut, 8 for an erase), so each
 * port must follow its cursor to be right at all. Miniflare does not enforce the
 * platform's per-request call ceiling; `croissance-offres.test.ts` counts those
 * calls page by page. This proves the pages JOIN UP.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'catalogue-pages-'));
const OPS = 'test-fulfillment-ops-secret-0005';
const READ = 'test-supply-read-secret-0005';
const FULFIL = 'test-fulfillment-write-secret-0005';
const T0 = '2026-09-27T08:00:00.000Z';
// The numbers the book gives, in admission order (asserted at admission).
const COUPE = 'F-0001';
const VOISIN = 'F-0002';
const N_COUPE = 26;
const N_VOISIN = 24;

const mf = new Miniflare({
  modules: true,
  scriptPath: SCRIPT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  serviceBindings: { MEDIA_PHOTO: gardePhotos },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS, SUPPLY_READ_SECRET: READ, FULFILLMENT_WRITE_SECRET: FULFIL },
});

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

const media = (i: number, k: number) => `media/${String(k).repeat(8)}-0000-4000-8000-${String(i).padStart(12, '0')}`;
const ref = (r: string) => ({ ref: r, sha256: 'a'.repeat(64), mimeType: 'image/jpeg' });

async function post(path: string, body: unknown, auth: string): Promise<Response> {
  return mf.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` },
    body: JSON.stringify(body),
  }) as unknown as Promise<Response>;
}

/** What resellers can buy right now — the ledger this slice must move. */
async function enVente(): Promise<string[]> {
  const res = await mf.dispatchFetch('http://o/supply-projections', { headers: { Authorization: `Bearer ${READ}` } });
  const body = (await res.json()) as { items: { value: { productVersionId: string } }[] };
  return body.items.map((i) => i.value.productVersionId).sort();
}
const pvs = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `pv-${prefix}-${String(i).padStart(3, '0')}`);

let codeCoupe = '';
/** offerId → productVersionId, as seeded (ETIQUETTE-FOURNISSEUR-1: a hidden offer is on no list). */
const pvDe = new Map<string, string>();
/** His offers an earlier test deleted outright — the erase counts what is left. */
let siensSupprimes = 0;

beforeAll(async () => {
  for (const s of [COUPE, VOISIN]) {
    const admis = await admettre(mf, OPS, s === COUPE ? 'Awa Ouédraogo' : 'Fatou Sawadogo');
    expect(admis.supplierId).toBe(s);
    if (s === COUPE) codeCoupe = admis.code;
  }
  // interleaved, so every page mixes the two suppliers: evens and the last are his
  const compte = { c: 0, v: 0 };
  pvDe.clear();
  for (let i = 0; i < N_COUPE + N_VOISIN; i += 1) {
    const sien = i % 2 === 0 || i === N_COUPE + N_VOISIN - 1;
    const supplierId = sien ? COUPE : VOISIN;
    const prefix = sien ? 'c' : 'v';
    const k = compte[prefix]++;
    const pv = `pv-${prefix}-${String(k).padStart(3, '0')}`;
    const offerId = `offer-${String(i).padStart(3, '0')}`;
    pvDe.set(offerId, pv);
    const res = await post('/offers', {
      commandId: `seed-${offerId}`, offerId,
      product: {
        id: pv, supplierId, version: 1, name: `Produit ${offerId}`, productCode: `PG-${i}`, facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
        effective: '2026-07-10T00:00:00.000Z', expiry: '2026-12-31T00:00:00.000Z',
      },
      available: 3, asOf: T0,
      ...(sien ? {} : { assets: PHOTOS }),
    }, OPS);
    expect(res.status, await res.clone().text()).toBe(200);
    if (sien) {
      const a = await post('/offers/assets', {
        commandId: `assets-${offerId}`, offerId,
        assets: {
          masterRef: ref('private/master/x'), heroSquare: ref(media(i, 1)), heroVertical: ref(media(i, 2)), proof: ref(media(i, 3)),
          detail: [], hashes: ['a'.repeat(64)], processingVersion: 'premium-frame.v1',
        },
      }, OPS);
      expect(a.status, await a.clone().text()).toBe(200);
    }
  }
  vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'http://o');
  vi.stubGlobal('fetch', ((url: string, init?: RequestInit) => mf.dispatchFetch(url, init as never)) as never);
}, 120_000);

async function ports() {
  const { resolveOperationsService } = await import('../../../apps/supplier-app/src/operations/service');
  const { resolveFournisseurService } = await import('../../../apps/supplier-app/src/fournisseur/service');
  const { HttpSupplyService } = await import('../../../apps/supplier-app/src/supply/service');
  return { ops: resolveOperationsService()!, four: resolveFournisseurService()!, supply: new HttpSupplyService('http://o', OPS) };
}

describe('F-05 · the lists reach every product, page after page', () => {
  it('his « Mes produits », the founder\'s list for him, and the whole inventory — each whole, none twice', async () => {
    expect(await enVente()).toHaveLength(N_COUPE + N_VOISIN);
    const { ops, four, supply } = await ports();

    const siens = await four.listProduits(codeCoupe);
    expect(siens.ok && siens.incomplet !== true).toBe(true);
    if (siens.ok) expect(siens.produits.map((p) => p.productVersionId).sort()).toEqual(pvs('c', N_COUPE));

    const pourLui = await supply.listOffers(COUPE);
    expect(pourLui.ok).toBe(true);
    if (pourLui.ok) expect(pourLui.value.items.map((p) => p.productVersionId).sort()).toEqual(pvs('c', N_COUPE));

    const inv = await ops.listInventaire(OPS);
    expect(inv.ok && inv.incomplet !== true).toBe(true);
    if (inv.ok) {
      expect(inv.rows).toHaveLength(N_COUPE + N_VOISIN);
      expect(new Set(inv.rows.map((r) => r.offerId)).size).toBe(N_COUPE + N_VOISIN);
    }
  });

  it('a product deleted between two pages: the port reads again from the start and still misses nothing', async () => {
    const { ops } = await ports();
    // one extra offer to delete, placed so it is the first page's LAST row
    let premiere = true;
    vi.stubGlobal('fetch', (async (url: string, init?: RequestInit) => {
      const res = await mf.dispatchFetch(url, init as never);
      if (premiere && String(url).includes('/offers/inventaire')) {
        premiere = false;
        const body = (await res.clone().json()) as { items: { offerId: string; productVersionId: string }[]; next?: string };
        const dernier = body.items.at(-1)!;
        // the founder deletes that very product while his list is loading
        const del = await post('/offers/delete', { commandId: 'del-pendant', offerId: dernier.offerId, productVersionId: dernier.productVersionId }, OPS);
        expect(del.status).toBe(200);
      }
      return res;
    }) as never);
    try {
      const inv = await ops.listInventaire(OPS);
      expect(inv.ok, JSON.stringify(inv).slice(0, 200)).toBe(true);
      if (inv.ok) expect(inv.rows).toHaveLength(N_COUPE + N_VOISIN - 1);
    } finally {
      vi.stubGlobal('fetch', ((url: string, init?: RequestInit) => mf.dispatchFetch(url, init as never)) as never);
    }
  });
});

describe('F-05 · the cut takes EVERY one of his products off sale; the re-mint puts every one back', () => {
  it('couper → the collection resellers browse holds none of his; redonner → all of them again; a stale « Terminer » is refused', async () => {
    const { ops } = await ports();
    const avant = await enVente();
    const siensEnVente = avant.filter((p) => p.startsWith('pv-c-'));
    const voisinEnVente = avant.filter((p) => p.startsWith('pv-v-'));
    expect(siensEnVente.length).toBeGreaterThan(20);

    const cut = await ops.revokeCode(OPS, COUPE);
    expect(cut).toEqual({ ok: true, status: 'revoked' }); // no « produitsIncomplets »: the walk reached the end
    expect((await enVente()).filter((p) => p.startsWith('pv-c-')), 'THE LEDGER: nothing of his is on sale').toEqual([]);
    expect((await enVente()).filter((p) => p.startsWith('pv-v-')), 'and not one of the neighbour\'s left').toEqual(voisinEnVente);

    // « Terminer » for a RE-MINT while he is cut would put a cut supplier back on sale: refused by name
    expect(await ops.finirProduits(OPS, COUPE, 'mint')).toEqual({ ok: false, reason: 'acces_change' });
    expect((await enVente()).filter((p) => p.startsWith('pv-c-'))).toEqual([]);
    // « Terminer » for the cut itself walks the whole catalogue again and changes nothing
    expect(await ops.finirProduits(OPS, COUPE, 'revoke')).toEqual({ ok: true, complet: true });

    const mint = await ops.mintCode(OPS, COUPE);
    expect(mint.ok && mint.produitsIncomplets !== true).toBe(true);
    if (mint.ok) codeCoupe = mint.code;
    expect((await enVente()).filter((p) => p.startsWith('pv-c-')), 'THE LEDGER: every one of his is back').toEqual(siensEnVente);
  });
});

describe('F-05 · a cut whose cursor offer is deleted between two pages restarts itself and still finishes (verifier MINOR 3)', () => {
  it('the founder deletes the very offer the cut would resume after: the port walks again from the start; none of his left on sale', async () => {
    const { ops } = await ports();
    let supprime = false;
    vi.stubGlobal('fetch', (async (url: string, init?: RequestInit) => {
      const res = await mf.dispatchFetch(url, init as never);
      if (!supprime && String(url).includes('/fulfillment/supplier-code/revoke')) {
        supprime = true;
        const body = (await res.clone().json()) as { suite?: string };
        expect(typeof body.suite, 'the cut has more than one page').toBe('string');
        // ETIQUETTE-FOURNISSEUR-1 — the walk reads his rows only, so the offer
        // it would resume after is one of HIS, already off sale on page one.
        const pv = pvDe.get(body.suite!);
        expect(pv?.startsWith('pv-c-'), 'the cursor offer is one of his').toBe(true);
        const del = await post('/offers/delete', { commandId: 'del-curseur-coupure', offerId: body.suite!, productVersionId: pv! }, OPS);
        expect(del.status).toBe(200);
        siensSupprimes += 1;
      }
      return res;
    }) as never);
    try {
      const cut = await ops.revokeCode(OPS, COUPE);
      expect(cut, 'restarted once by itself, and reached the end').toEqual({ ok: true, status: 'revoked' });
    } finally {
      vi.stubGlobal('fetch', ((url: string, init?: RequestInit) => mf.dispatchFetch(url, init as never)) as never);
    }
    expect((await enVente()).filter((p) => p.startsWith('pv-c-')), 'THE LEDGER: nothing of his on sale').toEqual([]);
    const mint = await ops.mintCode(OPS, COUPE);
    expect(mint.ok && mint.produitsIncomplets !== true).toBe(true);
  });
});

describe('F-05 · the erase, page by page, hands back every photograph and removes him last', () => {
  it('he is erased: his products gone from the inventory and the collection, all 3 × his refs returned, the neighbour intact, his registry row gone', async () => {
    const { ops } = await ports();
    expect((await ops.revokeCode(OPS, COUPE)).ok).toBe(true);

    const res = await ops.effacerFournisseur(OPS, COUPE);
    expect(res.ok, JSON.stringify(res).slice(0, 300)).toBe(true);
    if (!res.ok) return;
    expect(res.supprimes).toBe(N_COUPE - siensSupprimes);
    expect(new Set(res.refs).size).toBe(3 * (N_COUPE - siensSupprimes));
    expect(res.refs.every((r) => r.startsWith('media/'))).toBe(true);

    const inv = await ops.listInventaire(OPS);
    expect(inv.ok).toBe(true);
    if (inv.ok) expect(inv.rows.every((r) => r.supplierId === VOISIN)).toBe(true);
    expect((await enVente()).every((p) => p.startsWith('pv-v-'))).toBe(true);
    const codes = await ops.listCodes(OPS);
    expect(codes.ok && codes.codes.some((c) => c.supplierId === COUPE)).toBe(false);
  });
});

describe('F-89 c · the founder board, a page at a time, through the real Worker', () => {
  it('pages of two on the wire join into his whole board, newest first, photographs joined per page', async () => {
    const fil = [
      ['ord-pages-a', 'pv-v-001', '2026-09-27T07:00:00.000Z'],
      ['ord-pages-b', 'pv-v-002', '2026-09-27T09:00:00.000Z'],
      ['ord-pages-c', 'pv-v-003', '2026-09-27T08:00:00.000Z'],
    ] as const;
    for (const [orderId, pv, paidAt] of fil) {
      const r = await post('/fulfillment/order-confirmed', {
        name: 'order.confirmed.v1',
        envelope: { command_id: `oc-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: paidAt, version: 'v1' },
        payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt, zoneTo: 'Gounghin', sellerBasePrice: 8_000 },
      }, FULFIL);
      expect(r.status, await r.clone().text()).toBe(200);
    }
    // the wire itself, asked for pages of two
    const vus: string[] = [];
    let cursor: string | undefined;
    for (let t = 0; t < 5; t += 1) {
      const res = await mf.dispatchFetch(`http://o/fulfillment/orders?limit=2${cursor ? `&cursor=${cursor}` : ''}`, { headers: { Authorization: `Bearer ${OPS}` } });
      const body = (await res.json()) as { orders: { orderId: string; productPhotoRef?: unknown }[]; next?: string };
      expect(body.orders.length).toBeLessThanOrEqual(2);
      for (const o of body.orders) {
        vus.push(o.orderId);
        expect(typeof o.productPhotoRef).toBe('string');
      }
      if (body.next === undefined) break;
      cursor = body.next;
    }
    expect(vus.sort()).toEqual(['ord-pages-a', 'ord-pages-b', 'ord-pages-c']);

    // the port: the whole board, in the order the whole-book read gives
    const { ops } = await ports();
    const board = await ops.listPaidOrders(OPS);
    expect(board.ok && board.incomplet !== true).toBe(true);
    if (board.ok) expect(board.orders.map((o) => o.orderId)).toEqual(['ord-pages-b', 'ord-pages-c', 'ord-pages-a']);
    const whole = (await (await mf.dispatchFetch('http://o/fulfillment/orders', { headers: { Authorization: `Bearer ${OPS}` } })).json()) as { orders: { orderId: string }[] };
    if (board.ok) expect(board.orders.map((o) => o.orderId)).toEqual(whole.orders.map((o) => o.orderId));
  });
});

describe('ETIQUETTE-FOURNISSEUR-1 · products written before the labels are learnt by the founder\'s Produits; a new supplier\'s code then comes at once', () => {
  it('three old unlabelled products of the neighbour: his Produits labels them; a brand-new supplier gets his code with nothing to walk', async () => {
    const OFFER = await mf.getDurableObjectNamespace('OFFER');
    const index = OFFER.get(OFFER.idFromName('index'));
    // written the way the router wrote them before this slice: the entry, its
    // pointer, and an index row that names no supplier
    for (let i = 0; i < 3; i += 1) {
      const offerId = `offer-ancien-${i}`;
      const pv = `pv-ancien-${i}`;
      const cmd = {
        commandId: `seed-${offerId}`, offerId,
        product: {
          id: pv, supplierId: VOISIN, version: 1, name: `Ancien ${i}`, productCode: `PA-${i}`, facts: {},
          category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
        },
        draft: {
          productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
          effective: '2026-07-10T00:00:00.000Z', expiry: '2026-12-31T00:00:00.000Z',
        },
        available: 3, asOf: T0,
        assets: PHOTOS,
      };
      const cree = await OFFER.get(OFFER.idFromName(offerId)).fetch('https://do/entry/create', { method: 'POST', body: JSON.stringify(cmd) });
      expect(cree.status, await cree.clone().text()).toBe(200);
      await OFFER.get(OFFER.idFromName(`pv:${pv}`)).fetch('https://do/pointer', { method: 'PUT', body: JSON.stringify({ offerId }) });
      await index.fetch('https://do/index/add', { method: 'PUT', body: JSON.stringify({ offerId, productVersionId: pv }) });
    }
    type Ligne = { offerId: string; supplierId?: string };
    const avant = (await (await index.fetch('https://do/index')).json()) as Ligne[];
    expect(avant.filter((r) => r.supplierId === undefined).map((r) => r.offerId).sort()).toEqual(['offer-ancien-0', 'offer-ancien-1', 'offer-ancien-2']);
    expect(avant.length, 'more rows than one cut page, so a walk that read everyone would need a second page').toBeGreaterThan(20);

    const { ops } = await ports();
    const inv = await ops.listInventaire(OPS);
    expect(inv.ok).toBe(true);
    if (inv.ok) expect(inv.rows.filter((r) => r.productVersionId.startsWith('pv-ancien-')).map((r) => r.supplierId)).toEqual([VOISIN, VOISIN, VOISIN]);
    const apres = (await (await index.fetch('https://do/index')).json()) as Ligne[];
    expect(apres.every((r) => r.supplierId !== undefined), 'THE INDEX: every row now names its supplier').toBe(true);
    expect(apres.filter((r) => r.offerId.startsWith('offer-ancien-')).every((r) => r.supplierId === VOISIN)).toBe(true);

    // A supplier with nothing of his: admitted, then given a new code — the act that walks his products.
    const neuf = await admettre(mf, OPS, 'Mariam Kaboré');
    expect(neuf.supplierId).toBe('F-0003');
    const vus: string[] = [];
    let reponse: { produits?: unknown; suite?: unknown } | null = null;
    vi.stubGlobal('fetch', (async (url: string, init?: RequestInit) => {
      const res = await mf.dispatchFetch(url, init as never);
      vus.push(String(url));
      if (String(url).includes('/fulfillment/supplier-code?')) reponse = (await res.clone().json()) as typeof reponse;
      return res;
    }) as never);
    try {
      const mint = await ops.mintCode(OPS, neuf.supplierId);
      expect(mint.ok && mint.produitsIncomplets !== true, JSON.stringify(mint)).toBe(true);
    } finally {
      vi.stubGlobal('fetch', ((url: string, init?: RequestInit) => mf.dispatchFetch(url, init as never)) as never);
    }
    expect(reponse, 'his walk found nothing of his, in its first request').toMatchObject({ produits: 0 });
    expect(reponse!.suite).toBeUndefined();
    expect(vus.some((u) => u.includes('/fulfillment/supplier-acces/suite')), 'no second page asked').toBe(false);
  });
});
