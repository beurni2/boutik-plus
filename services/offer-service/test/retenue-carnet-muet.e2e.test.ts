import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ THE ONE-ORDER LIMIT, WHEN THE ORDER BOOK CANNOT BE ASKED ═══
 *
 * With the founder's switch on, a supplier he has not yet checked may have one
 * open order, and the order book decides it at each ask to set a unit aside.
 * When the book cannot be asked — it does not answer, or it answers anything
 * but yes or `one_open_order` — this one ask goes on unlimited: the unit is set
 * aside at the counter exactly as with the switch off, no place is taken in the
 * book, and one warn line names the supplier number and nothing of the buyer.
 *
 * The real offer Worker and the real book under Miniflare. ONE STATED FAULT:
 * the book's one-order door, and only it, fails for two orders — it throws for
 * an order named « jette », answers 500 for an order named « panne », and is
 * the real book for every other order. Every other door is the real book.
 * The counter is asked through the selling road Shop+ reads, and at the end
 * the stores themselves are read once the Worker is closed.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const OPS = 'test-fulfillment-ops-secret-muet';
const INTAKE = 'test-fulfillment-write-secret-muet';
const READ = 'test-supply-read-secret-muet';
const PV_MUET = 'pv-muet-a';
const PV_VRAI = 'pv-vrai-a';

/** The real book, with its one-order door failing for two named orders. */
const ENTREE = `
import worker, { FulfillmentDO, OfferDO } from './worker.mjs';
export { OfferDO };
export default worker;
export class CarnetMuet extends FulfillmentDO {
  async fetch(request) {
    if (new URL(request.url).pathname === '/limite-provisoire/retenir') {
      const corps = await request.clone().json();
      if (String(corps.orderId).includes('jette')) throw new Error('the book cannot be reached');
      if (String(corps.orderId).includes('panne')) return Response.json({ ok: false }, { status: 500 });
    }
    return super.fetch(request);
  }
}
`;

const persist = mkdtempSync(join(tmpdir(), 'carnet-muet-'));
const sorties: string[] = [];
let mf: Miniflare | undefined = new Miniflare({
  modules: [
    { type: 'ESModule', path: 'entree.mjs', contents: ENTREE },
    { type: 'ESModule', path: 'worker.mjs', contents: readFileSync(SCRIPT, 'utf8') },
  ],
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'CarnetMuet' },
  serviceBindings: { MEDIA_PHOTO: gardePhotos },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, SUPPLY_READ_SECRET: READ },
  handleStructuredLogs: (l) => {
    sorties.push(l.message);
  },
});
afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function appel(method: 'GET' | 'POST', path: string, body: unknown, cle: string) {
  const res = await mf!.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cle}` },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const retenir = (pv: string, reservationId: string, orderId: string) =>
  appel('POST', '/fulfillment/stock-hold', { productVersionId: pv, reservationId, orderId }, INTAKE);
/** THE COUNTER, as the selling road Shop+ reads it: units still on sale. */
const enVente = async (pv: string): Promise<number> => {
  const r = await appel('GET', `/supply-projection/${pv}`, null, READ);
  expect(r.status, r.text).toBe(200);
  return (r.json['value'] as { available: number }).available;
};

type Ligne = Record<string, unknown>;
const lignes = (): Ligne[] =>
  sorties.flatMap((m) => {
    try {
      const v = JSON.parse(m) as unknown;
      return typeof v === 'object' && v !== null ? [v as Ligne] : [];
    } catch {
      return [];
    }
  });
const avertissements = (): Ligne[] => lignes().filter((l) => l['msg'] === 'one_order_limit_unread');

/** Every object's store, one map per object, read from disk once the Worker is closed. */
function magasins(dir: string): Map<string, unknown>[] {
  const fichiers: string[] = [];
  const marcher = (d: string): void => {
    for (const nom of readdirSync(d)) {
      const p = join(d, nom);
      if (statSync(p).isDirectory()) marcher(p);
      else fichiers.push(p);
    }
  };
  marcher(dir);
  const out: Map<string, unknown>[] = [];
  for (const f of fichiers.filter((x) => x.endsWith('.sqlite') && !x.includes('metadata'))) {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
      if (db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() === undefined) continue;
      const m = new Map<string, unknown>();
      for (const r of db.prepare('select key, value from _cf_KV').all() as unknown as { key: string; value: Uint8Array }[]) {
        m.set(r.key, deserialize(Buffer.from(r.value)));
      }
      out.push(m);
    } finally {
      db.close();
    }
  }
  return out;
}

async function produit(pv: string, supplierId: string, tag: string): Promise<void> {
  const r = await appel('POST', '/offers', {
    commandId: `seed-${tag}`,
    offerId: `offer-${tag}`,
    product: {
      id: pv, supplierId, version: 1, name: `Pagne ${tag}`, productCode: `MUET-${tag}`, facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 5,
    assets: PHOTOS,
    asOf: new Date().toISOString(),
  }, OPS);
  expect(r.status, r.text).toBe(200);
}

beforeAll(async () => {
  const muet = await admettre(mf!, OPS, 'Awa Ouédraogo');
  expect(muet.supplierId).toBe('F-0001');
  const vrai = await admettre(mf!, OPS, 'Issa Kaboré');
  expect(vrai.supplierId).toBe('F-0002');
  await produit(PV_MUET, 'F-0001', 'muet');
  await produit(PV_VRAI, 'F-0002', 'vrai');
  const on = await appel('POST', '/fulfillment/limite-provisoire', { actif: true }, OPS);
  expect(on.json, on.text).toMatchObject({ ok: true, actif: true });
}, 60_000);

describe('the switch is on, and the book cannot be asked about one supplier', () => {
  it('the control: where the book answers, the limit holds — the first order is set aside, the second is refused by name', async () => {
    const un = await retenir(PV_VRAI, 'res-vrai-1', 'ord-vrai-1');
    expect(un.status, un.text).toBe(200);
    expect(un.json['status']).toBe('held');
    const deux = await retenir(PV_VRAI, 'res-vrai-2', 'ord-vrai-2');
    expect(`${deux.status} ${deux.text}`).toBe('409 {"error":"one_open_order"}');
    expect(await enVente(PV_VRAI), 'the counter: one unit set aside, the refused one not').toBe(4);
  });

  it('the book throws: the unit is set aside as with the switch off, and one warn line names the supplier number', async () => {
    const r = await retenir(PV_MUET, 'res-jette-1', 'ord-jette-1');
    expect(r.status, r.text).toBe(200);
    expect(r.json['status']).toBe('held');
    expect(await enVente(PV_MUET), 'the counter did not set the unit aside').toBe(4);
  });

  it('the book answers 500, for a second open order of the same supplier: set aside too — the limit is skipped for that one ask', async () => {
    const r = await retenir(PV_MUET, 'res-panne-2', 'ord-panne-2');
    expect(r.status, r.text).toBe(200);
    expect(r.json['status']).toBe('held');
    expect(await enVente(PV_MUET), 'the counter did not set the unit aside').toBe(3);
  });

  it('one warn line per ask the book could not answer: the supplier number, and nothing of the buyer', async () => {
    for (let i = 0; i < 40 && avertissements().length < 2; i += 1) await new Promise((r) => setTimeout(r, 50));
    const w = avertissements();
    expect(w, JSON.stringify(lignes().map((l) => l['msg']))).toHaveLength(2);
    for (const l of w) {
      expect(l['level']).toBe('warn');
      expect(l['supplierId']).toBe('F-0001');
      const texte = JSON.stringify(l);
      for (const acheteur of ['ord-jette-1', 'ord-panne-2', 'res-jette-1', 'res-panne-2']) {
        expect(texte.includes(acheteur), `the line carries ${acheteur}`).toBe(false);
      }
    }
    expect(lignes().some((l) => l['msg'] === 'one_order_limit_unread' && l['supplierId'] === 'F-0002'), 'a line for a supplier the book answered about').toBe(false);
  });

  it('ASK THE STORES: no place taken for the supplier the book could not answer about, the control\'s place is there; the counter holds both units', async () => {
    await mf!.dispose();
    mf = undefined;
    const tous = magasins(persist);
    const cles = tous.flatMap((m) => [...m.keys()]);
    expect(cles, 'the control\'s place is not in the book').toContain('placeprovisoire:F-0002');
    expect(cles.filter((k) => k.startsWith('placeprovisoire:F-0001') || k.startsWith('retenueprovisoire:F-0001')), 'a place was taken for the supplier the book could not answer about').toEqual([]);
    const tenues = tous.flatMap((m) => Object.keys((m.get('stock-holds') as Record<string, unknown> | undefined) ?? {}));
    expect(tenues).toEqual(expect.arrayContaining(['res-jette-1', 'res-panne-2', 'res-vrai-1']));
    expect(tenues, 'the refused ask was set aside').not.toContain('res-vrai-2');
  });
});
