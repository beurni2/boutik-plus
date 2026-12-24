import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { deuxServices, MEDIA_BUNDLE, OFFER_BUNDLE, type DeuxServices } from './deux-services';
import { admettre } from './admettre';
import { bureauParametres, onglet } from './parametres-nav';
import { SOperations } from '../src/operations/screen';
import { SProduitsReal } from '../src/v2/produits-real';
import { initialState } from '../src/v2/machine';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';

/**
 * ═══ THE SEAM — ARRET-CATEGORIE-1: he stops one category on his console, and Shop+'s own read says so ═══
 *
 * The BUILT order and photo Workers in miniflare, wired as deployed, with two
 * products on sale, one per category. The founder's REAL page stops one
 * category by his own taps. The outcome is asked of the BOOK, never of the
 * page: the read Shop+ makes with its own key refuses that product by name and
 * its catalogue no longer lists it, while the other category sells on. Then the
 * two real product lists, his Catalogue and the supplier's page, each say why
 * in their own words. He puts it back on sale the same way.
 *
 * Only `fetch` routing and the browser storage are doubled. No app code is stubbed.
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance.
 */

const OPS = 'seam-ops-secret-arret-ventes-kkkk';
const FULFILL = 'seam-fulfillment-write-arret-ventes';
const READ = 'seam-supply-read-arret-ventes-kkkk';
const REVOKE = 'seam-media-revoke-arret-ventes-kk';
const OPS_SLOT = 'boutik.operateur.cle';
const CODE_SLOT = 'boutik.fournisseur.code';
const PORTE = '/offers/categories-arretees';

/** A baseline JPEG the media Worker stores as a photograph (256 × 256). */
const seg = (marker: number, body: readonly number[]): number[] => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
const JPEG = new Uint8Array([
  0xff, 0xd8,
  ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
  ...seg(0xc0, [8, 1, 0, 1, 0, 1, 0x11, 0]),
  ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
  ...seg(0xda, [1, 0, 0, 0, 63, 0]),
  0x12, 0x34, 0x56,
  0xff, 0xd9,
]);

const PRODUITS = {
  chaussures: { pv: 'pv-av-chaussures', nom: 'Sandales en cuir', category: 'Chaussures' },
  sacs: { pv: 'pv-av-sacs', nom: 'Sac en raphia', category: 'Sacs' },
} as const;

let livre!: DeuxServices;
let supplierId = '';
let code = '';
const dirs: string[] = [];
const previous = globalThis.fetch;
/** Every write the pages made on the stop's door, and the answers to lose on the way back. */
let ecrits: Record<string, unknown>[] = [];
let perdre = 0;

/** NOT A FAKE: every call is ROUTED to the real Worker its host names. */
const routee = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = new URL(String(url));
  if (u.host === 'media.test') return livre.media.dispatchFetch(`http://media${u.pathname}${u.search}`, init as never);
  if (u.host !== 'offer.test') throw new Error(`the page called a host it has no business calling: ${u.host}`);
  const res = await livre.dispatchFetch(`http://offer${u.pathname}${u.search}`, init as never);
  if (u.pathname === PORTE && init?.method === 'POST') {
    ecrits.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    if (perdre > 0) {
      perdre -= 1;
      throw new TypeError('the answer was lost on the way back');
    }
  }
  return res;
}) as unknown as typeof globalThis.fetch;

async function offre(path: string, o: { cle: string; body?: unknown }): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
  const res = await livre.dispatchFetch(`http://offer${path}`, {
    method: o.body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${o.cle}` },
    ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* the text says it */ }
  return { status: res.status, json, text };
}

/** THE BOOK, as Shop+ reads it: one product's page, then the whole catalogue. */
const pageShop = async (pv: string): Promise<string> => {
  const r = await offre(`/supply-projection/${pv}`, { cle: READ });
  return r.status === 200 ? 'en vente' : `${r.status} ${String(r.json['reason'])}`;
};
const catalogueShop = async (): Promise<string[]> => {
  const r = await offre('/supply-projections', { cle: READ });
  expect(r.status, r.text).toBe(200);
  return (r.json['items'] as { value: { productVersionId: string } }[]).map((i) => i.value.productVersionId).sort();
};

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

async function pageArret(): Promise<Screen> {
  const screen = await mountEcran(<SOperations zone="parametres" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
  await bureauParametres(screen);
  await onglet(screen, 'Arrêter les ventes');
  await attendre(screen, () => screen.canPress('Arrêter une catégorie'), 'the list read from the book');
  return screen;
}
async function arreter(screen: Screen, categorie: string): Promise<void> {
  await screen.press('Arrêter une catégorie');
  await screen.press(categorie);
  await screen.press('Arrêter la vente');
}

beforeAll(async () => {
  for (const b of [OFFER_BUNDLE, MEDIA_BUNDLE]) if (!existsSync(b)) throw new Error(`no bundle at ${b} — pretest builds it`);
  const d1 = mkdtempSync(join(tmpdir(), 'arret-ventes-offre-'));
  const d2 = mkdtempSync(join(tmpdir(), 'arret-ventes-media-'));
  dirs.push(d1, d2);
  livre = deuxServices({
    durableObjectsPersist: d1,
    r2Persist: d2,
    offre: { bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: FULFILL, SUPPLY_READ_SECRET: READ } },
    media: { r2Buckets: { BUCKET: 'arret-ventes-bucket' }, bindings: { MEDIA_REVOKE_SECRET: REVOKE } },
  });
  ({ supplierId, code } = await admettre(livre, 'http://offer', OPS, 'Awa Ouédraogo'));
  for (const p of Object.values(PRODUITS)) {
    const photos: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await livre.dispatchFetch('http://offer/offers/media', { method: 'POST', headers: { Authorization: `Bearer ${OPS}` }, body: JPEG });
      expect(res.status).toBe(201);
      photos.push(((await res.json()) as { ref: string }).ref);
    }
    const photo = (ref: string) => ({ ref, sha256: 'a'.repeat(64), mimeType: 'image/jpeg' });
    const cree = await offre('/offers', {
      cle: OPS,
      body: {
        commandId: `seed-${p.pv}`, offerId: `offer-${p.pv}`,
        product: {
          id: p.pv, supplierId, version: 1, name: p.nom, productCode: p.pv.slice(0, 20), facts: {},
          category: p.category, zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
        },
        draft: {
          productVersionId: p.pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
          effective: '2026-07-01T00:00:00.000Z', expiry: '2099-12-31T00:00:00.000Z',
        },
        available: 5,
        asOf: new Date().toISOString(),
        assets: {
          masterRef: photo('private/master/x'), heroSquare: photo(photos[0]!), heroVertical: photo(photos[1]!), proof: photo(photos[2]!),
          detail: [], hashes: ['a'.repeat(64)], processingVersion: 'premium-frame.v1',
        },
      },
    });
    expect(cree.status, cree.text).toBe(200);
  }
}, 120_000);

afterAll(async () => {
  globalThis.fetch = previous;
  await livre?.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
  ecrits = [];
  perdre = 0;
  globalThis.fetch = routee;
});
afterEach(() => {
  globalThis.fetch = previous;
});

describe('his page « Arrêter les ventes » on the built order service, the book asked after every act', () => {
  it('« Annuler » leaves everything on sale; his yes takes one category off Shop+, and only that one', async () => {
    expect(await pageShop(PRODUITS.chaussures.pv), 'precondition').toBe('en vente');
    expect(await catalogueShop(), 'precondition').toEqual([PRODUITS.chaussures.pv, PRODUITS.sacs.pv]);

    const screen = await pageArret();
    expect(screen.shows('Pour le moment, aucune catégorie n’est arrêtée.')).toBe(true);
    await screen.press('Arrêter une catégorie');
    await screen.press('Chaussures');
    await screen.press('Annuler');
    expect(ecrits, '« Annuler » wrote something').toEqual([]);
    expect(await pageShop(PRODUITS.chaussures.pv)).toBe('en vente');

    await screen.press('Chaussures');
    await screen.press('Arrêter la vente');
    await attendre(screen, () => screen.canPress('Remettre en vente'), 'the book\'s answer');
    expect(ecrits).toEqual([{ category: 'Chaussures', stopped: true }]);
    expect(await pageShop(PRODUITS.chaussures.pv), 'ASK THE BOOK: still on sale').toBe('409 category_stopped');
    expect(await pageShop(PRODUITS.sacs.pv), 'the other category stopped with it').toBe('en vente');
    expect(await catalogueShop()).toEqual([PRODUITS.sacs.pv]);
    screen.unmount();
  }, 60_000);

  it('his Catalogue and the supplier\'s page keep the product, not on sale, each with its own reason', async () => {
    const produits = await mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={supplierId} cache={{ current: { rows: null, asOf: null } }} />);
    await attendre(produits, () => produits.shows(PRODUITS.chaussures.nom), 'his list');
    const PHRASE = 'Vous avez arrêté la vente de cette catégorie. Pour la rouvrir : Paramètres, onglet Arrêter les ventes.';
    expect(produits.texts().filter((x) => x === PHRASE), `on screen: ${JSON.stringify(produits.texts())}`).toHaveLength(1);
    // the product's own page says it too, and he can leave it
    await produits.press(PRODUITS.chaussures.nom);
    await attendre(produits, () => produits.shows(PHRASE), 'its own page saying why');
    produits.unmount();

    storage({ [CODE_SLOT]: code });
    const sien = await mountEcran(<FournisseurApp />);
    await attendre(sien, () => sien.canPress('Produits'), 'her page');
    await sien.press('Produits');
    await attendre(sien, () => sien.shows(PRODUITS.chaussures.nom), 'her list');
    expect(sien.texts().filter((x) => x === "Pas en vente pour le moment : l'équipe Boutik+ a arrêté la vente de cette catégorie.")).toHaveLength(1);
    expect(sien.shows('1 en ligne chez les revendeuses'), `on screen: ${JSON.stringify(sien.texts())}`).toBe(true);
    sien.unmount();
  }, 60_000);

  it('he opens the page again: the stop stands; « Remettre en vente » brings the product back on Shop+ as it was', async () => {
    const screen = await pageArret();
    expect(screen.shows('Chaussures'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press('Remettre en vente');
    expect(await pageShop(PRODUITS.chaussures.pv), 'the question alone reopened it').toBe('409 category_stopped');
    await screen.press('Oui, remettre en vente');
    await attendre(screen, () => screen.shows('Pour le moment, aucune catégorie n’est arrêtée.'), 'the book\'s answer');
    expect(await pageShop(PRODUITS.chaussures.pv), 'ASK THE BOOK').toBe('en vente');
    expect(await catalogueShop()).toEqual([PRODUITS.chaussures.pv, PRODUITS.sacs.pv]);
    screen.unmount();
  }, 60_000);

  it('the book wrote it but its answer was lost: the page reads again, shows the stop, and says it was not sure', async () => {
    const screen = await pageArret();
    perdre = 1;
    await arreter(screen, 'Sacs');
    await attendre(screen, () => screen.canPress('Remettre en vente'), 'the list read again');
    expect(screen.shows('Pas de réponse claire : le changement est peut-être passé. Voici la liste lue à l’instant.')).toBe(true);
    expect(await pageShop(PRODUITS.sacs.pv), 'ASK THE BOOK').toBe('409 category_stopped');
    await screen.press('Remettre en vente');
    await screen.press('Oui, remettre en vente');
    await attendre(screen, () => screen.shows('Pour le moment, aucune catégorie n’est arrêtée.'), 'the way back');
    expect(await pageShop(PRODUITS.sacs.pv)).toBe('en vente');
    screen.unmount();
  }, 60_000);

  it('a key the book does not know: the board says so, nothing is claimed, nothing is stopped', async () => {
    const screen = await mountEcran(<SOperations zone="parametres" opsKey="une-cle-que-le-livre-ne-connait-pas" onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await bureauParametres(screen);
    await onglet(screen, 'Arrêter les ventes');
    await attendre(screen, () => screen.canPress('Saisir la clé à nouveau'), 'the board\'s refusal');
    expect(screen.canPress('Arrêter une catégorie')).toBe(false);
    expect(screen.shows('Pour le moment, aucune catégorie n’est arrêtée.')).toBe(false);
    screen.unmount();
  }, 60_000);
});
