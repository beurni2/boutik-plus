import React from 'react';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { SOperations } from '../src/operations/screen';
import { SERA, SHOP, miniflareDuDepot } from './bundle-voisin';
import { bureauParametres, onglet } from './parametres-nav';

/**
 * ═══ THE SEAM: « Paramètres » against the REAL services it reads and writes ═══
 *
 * BOUTIK-R2 phase 4c. The desk is mounted as he opens it, and ONLY
 * globalThis.fetch is replaced — it ROUTES each call to the real Worker its
 * host names (Boutik+'s offer Worker, Shop+'s own Worker, Séra's logistics
 * Worker, each on workerd). Every outcome is asked of the BOOK afterwards,
 * never believed from the screen:
 *   1. « Limite provisoire »: the question's « Annuler » leaves the book as it
 *      was; « Confirmer ce changement » turns it, and the book says so.
 *   2. « Vérifier cet accès » on his operator key: the real door accepts it;
 *      a key the door does not know is refused, and the board says so.
 *   3. Key C (Shop+): accepted, then a key Shop+ refuses is said on both desks.
 *   4. « Aider une cliente »: « Annuler » mints nothing; his yes mints a code
 *      at Shop+'s door, and THAT code gives the buyer her account back.
 *   5. The Séra key: accepted by Séra's door; a key Séra refuses is said, and
 *      forgotten on this device, as every Séra read on this console does.
 * The fund's register lives in the platform repo and cannot be started here:
 * its read is walked against the certified stand-in (`rendu-parametres-r2`).
 *
 * ⚠ The Shop+ and Séra parts SKIP when their bundle is absent, with the reason
 * in the title (`bundle-voisin.ts`); under CI nothing skips. No app code is
 * stubbed. WHAT IT MAY NEVER CLAIM: appearance.
 */

const OFFER_BUNDLE = fileURLToPath(new URL('../../../services/offer-service/dist/worker/worker.mjs', import.meta.url));
const compat = (): string => {
  const toml = readFileSync(fileURLToPath(new URL('../../../services/offer-service/wrangler.toml', import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error('offer-service wrangler.toml has no compatibility_date');
  return found[1]!;
};
const Miniflare = miniflareDuDepot();
type Mf = { dispatchFetch(url: string, init?: unknown): Promise<Response>; dispose(): Promise<void> };
type Json = Record<string, unknown>;

const OPS = 'seam-ops-secret-parametres-r2-kk';
const FULFILL = 'seam-fulfillment-write-parametres-r2';
const CLE_C = 'test-cle-c-parametres-r2';
const SERA_OPS = 'test-sera-ops-parametres-r2';
const SHOP_BASE = 'http://shop.test';
const SERA_BASE = 'http://logistics.test';
const SLOTS = { ops: 'boutik.operateur.cle', c: 'boutik.livraisons.cle', sera: 'boutik.coursiers.cle' } as const;

const ACCEPTEE = /^A répondu à \d{1,2} h \d{2} : clé acceptée\.$/;
const REFUSEE = /^A répondu à \d{1,2} h \d{2} : clé refusée\.$/;
const VERIFIER = 'Vérifier cet accès';

const dirs: string[] = [];
let offre!: Mf;
let shop: Mf | null = null;
let sera: Mf | null = null;
/** Every call the desk made, as « host METHOD /path ». */
let envois: string[] = [];
/** The recovery codes Shop+'s door handed to the console — read off the wire. */
let codesDonnes: string[] = [];

function livreShop(): Mf {
  if (shop !== null) return shop;
  SHOP.exigerAJour();
  const dir = mkdtempSync(join(tmpdir(), 'parametres-r2-shop-'));
  dirs.push(dir);
  shop = new Miniflare({
    modules: [{ type: 'ESModule', path: 'shop.mjs', contents: readFileSync(SHOP.bundle, 'utf8') }],
    durableObjects: {
      STOREFRONT: 'StorefrontDO', LISTING: 'ListingDO', CHECKOUT: 'CheckoutDO', ORDER: 'OrderDO', ATTRIBUTION_LOCK: 'AttributionLockDO',
      LADDER: 'BuyerLadderDO', DISPATCH: 'DispatchIndexDO', RESELLER: 'ResellerFeedDO', COMPTES: 'ResellerAccountsDO', COMPTES_CLIENTES: 'BuyerAccountsDO',
    },
    durableObjectsPersist: dir,
    bindings: { PAYMENT_WEBHOOK_SECRET: 'test-webhook-parametres-r2', CHECKOUT_OPS_SECRET: CLE_C },
    serviceBindings: { OFFER: async () => Response.json({ status: 'not_found' }, { status: 404 }) },
  }) as Mf;
  return shop;
}

function livreSera(): Mf {
  if (sera !== null) return sera;
  SERA.exigerAJour();
  const dir = mkdtempSync(join(tmpdir(), 'parametres-r2-sera-'));
  dirs.push(dir);
  sera = new Miniflare({
    modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
    durableObjects: { LOGISTICS: 'LogisticsDO' },
    durableObjectsPersist: dir,
    bindings: { SERA_OPS_SECRET: SERA_OPS, SERA_INTAKE_SECRET: 'test-sera-intake-parametres-r2', SERA_COURSE_LIVREE_SECRET: 'test-sera-livree-parametres-r2' },
  }) as Mf;
  return sera;
}

/** NOT A FAKE: every call is ROUTED to the real Worker its host names. */
async function routee(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const u = new URL(String(input));
  const methode = init?.method ?? 'GET';
  envois.push(`${u.host} ${methode} ${u.pathname}`);
  const passe = { method: methode, headers: init?.headers as Record<string, string>, ...(typeof init?.body === 'string' ? { body: init.body } : {}) };
  if (u.host === 'offer.test') return offre.dispatchFetch(`http://offer${u.pathname}${u.search}`, passe);
  if (`${u.protocol}//${u.host}` === SHOP_BASE && SHOP.raisonSaut === null) {
    const res = await livreShop().dispatchFetch(u.toString(), passe);
    const text = await res.text();
    if (u.pathname === '/buyer/accounts/recovery-code' && res.status === 200) codesDonnes.push(String((JSON.parse(text) as Json)['code']));
    return new Response(text, { status: res.status, headers: { 'Content-Type': 'application/json' } });
  }
  if (`${u.protocol}//${u.host}` === SERA_BASE && SERA.raisonSaut === null) return livreSera().dispatchFetch(u.toString(), passe);
  throw new Error(`the console called a host it has no business calling: ${u.host}`);
}

/** THE BOOK, asked directly. */
async function demander(mf: Mf, url: string, o: { bearer?: string; body?: unknown } = {}): Promise<{ status: number; json: Json }> {
  const res = await mf.dispatchFetch(url, {
    method: o.body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(o.bearer === undefined ? {} : { Authorization: `Bearer ${o.bearer}` }) },
    ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const limiteDuLivre = async (): Promise<boolean> => {
  const r = await demander(offre, 'http://offer/fulfillment/limite-provisoire', { bearer: OPS });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json['actif'] as boolean;
};

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}
const lignes = (screen: Screen, motif: RegExp) => screen.texts().filter((x) => motif.test(x));

async function bureau(opsKey = OPS): Promise<Screen> {
  const screen = await mountEcran(<SOperations zone="parametres" opsKey={opsKey} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
  await bureauParametres(screen);
  return screen;
}

const previous = globalThis.fetch;
beforeAll(async () => {
  if (!existsSync(OFFER_BUNDLE)) throw new Error(`no bundle at ${OFFER_BUNDLE} — pretest builds it`);
  const d = mkdtempSync(join(tmpdir(), 'parametres-r2-offre-'));
  dirs.push(d);
  offre = new Miniflare({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
    compatibilityDate: compat(),
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: d,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: FULFILL },
  }) as Mf;
}, 120_000);
afterAll(async () => {
  globalThis.fetch = previous;
  await offre?.dispose();
  if (shop !== null) await shop.dispose();
  if (sera !== null) await sera.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
beforeEach(() => {
  wiredEnv(); // offer at http://offer.test
  envois = [];
  codesDonnes = [];
  globalThis.fetch = routee as typeof globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = previous;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

describe('Paramètres on the built offer Worker — his switch and his operator key, the book asked after every act', () => {
  it('« Limite provisoire »: « Annuler » leaves the book as it was; « Confirmer ce changement » turns it, both ways', async () => {
    storage({ [SLOTS.ops]: OPS });
    expect(await limiteDuLivre(), 'precondition: off').toBe(false);
    const screen = await bureau();
    await onglet(screen, 'Limite provisoire');
    await attendre(screen, () => screen.canPress('Activer'), 'the switch read from the book');
    await screen.press('Activer');
    expect(screen.shows('Après ce changement, ce réglage sera activé.')).toBe(true);
    await screen.press('Annuler');
    expect(await limiteDuLivre(), 'ASK THE BOOK: « Annuler » wrote nothing').toBe(false);
    expect(envois.filter((e) => e === 'offer.test POST /fulfillment/limite-provisoire')).toEqual([]);
    await screen.press('Activer');
    await screen.press('Confirmer ce changement');
    await attendre(screen, () => screen.canPress('Désactiver'), 'the book\'s answer');
    expect(await limiteDuLivre(), 'ASK THE BOOK: on').toBe(true);
    expect(screen.shows('Une commande à la fois pour les fournisseurs pas encore vérifiés : activé.')).toBe(true);
    await screen.press('Désactiver');
    await screen.press('Confirmer ce changement');
    await attendre(screen, () => screen.canPress('Activer'), 'the book\'s answer');
    expect(await limiteDuLivre(), 'ASK THE BOOK: off again').toBe(false);
    screen.unmount();
  });

  it('« Vérifier cet accès »: the real door accepts his key; a key it does not know is refused and the board says so', async () => {
    storage({ [SLOTS.ops]: OPS });
    const screen = await bureau();
    await screen.press(VERIFIER, 0);
    await attendre(screen, () => lignes(screen, ACCEPTEE).length === 1, 'the door\'s yes');
    expect(envois).toContain('offer.test GET /fulfillment/limite-provisoire');
    screen.unmount();

    storage({ [SLOTS.ops]: 'une-cle-que-le-livre-ne-connait-pas' });
    const autre = await bureau('une-cle-que-le-livre-ne-connait-pas');
    await attendre(autre, () => autre.canPress('Saisir la clé à nouveau'), 'the board\'s refusal');
    await autre.press(VERIFIER, 0);
    await attendre(autre, () => lignes(autre, REFUSEE).length === 1, 'the door\'s no');
    expect(autre.shows("Cette clé n'a pas été acceptée. Vérifiez-la et saisissez-la à nouveau.")).toBe(true);
    autre.unmount();
  });
});

describe.skipIf(SHOP.raisonSaut !== null)(SHOP.titre('Paramètres on the REAL Shop+ Worker — key C and a buyer\'s way back'), () => {
  beforeEach(() => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP_BASE;
  });

  // The refusal half proves the desk's own sentence on the real door (its first
  // read meets the refusal before any check can); the CHECK's refusal path is
  // walked on recorded forms in rendu-parametres-r2.
  it('key C: « Vérifier » is accepted by Shop+\'s own book; a key Shop+ refuses is said here and on Revendeuses', async () => {
    storage({ [SLOTS.ops]: OPS, [SLOTS.c]: CLE_C });
    const screen = await bureau();
    await screen.press(VERIFIER, 1);
    await attendre(screen, () => lignes(screen, ACCEPTEE).length === 1, 'Shop+\'s yes');
    screen.unmount();

    storage({ [SLOTS.ops]: OPS, [SLOTS.c]: 'une-autre-cle' });
    const autre = await bureau();
    await autre.press(VERIFIER, 1);
    await attendre(autre, () => autre.shows("Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé."), 'Shop+\'s no');
    await autre.rerender(<SOperations zone="revendeuses" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await attendre(autre, () => autre.canPress('Ressaisir la clé'), 'the same word on Revendeuses');
    autre.unmount();
  });

  it('« Aider une cliente »: « Annuler » mints nothing; his yes mints a code at Shop+, and that code gives her account back', async () => {
    const phone = '75 00 42 01';
    const inscrite = await demander(livreShop(), `${SHOP_BASE}/buyer/signup`, { body: { firstName: 'Awa', lastName: 'Ouédraogo', phone, password: 'grain-de-nere-77' } });
    expect(inscrite.status, JSON.stringify(inscrite.json)).toBe(200);
    storage({ [SLOTS.ops]: OPS, [SLOTS.c]: CLE_C });
    const screen = await bureau();
    await onglet(screen, 'Aider une cliente');
    await screen.type(phone, 'Numéro de la cliente');
    await screen.press('Créer le code');
    expect(screen.shows(`Créer un code pour le ${phone} ?`)).toBe(true);
    await screen.press('Annuler');
    expect(envois.filter((e) => e.endsWith('/buyer/accounts/recovery-code')), 'the first tap only asked').toEqual([]);
    await screen.press('Créer le code');
    await screen.press('Oui, créer le code');
    await attendre(screen, () => codesDonnes.length === 1 && screen.shows(codesDonnes[0]!), 'the code Shop+ gave, on his screen');
    expect(envois.filter((e) => e.endsWith('/buyer/accounts/recovery-code')), 'one yes, one code').toHaveLength(1);
    screen.unmount();
    // She types it in her own app, with her names and a new password: the book gives her account back.
    const retour = await demander(livreShop(), `${SHOP_BASE}/buyer/recover`, {
      body: { firstName: 'Awa', lastName: 'Ouédraogo', phone, code: codesDonnes[0], newPassword: 'karite-du-soir-8' },
    });
    expect(retour.status, JSON.stringify(retour.json)).toBe(200);
    const entree = await demander(livreShop(), `${SHOP_BASE}/buyer/login`, { body: { phone, password: 'karite-du-soir-8' } });
    expect(entree.status, 'ASK THE BOOK: her new password opens her account').toBe(200);
  });
});

describe.skipIf(SERA.raisonSaut !== null)(SERA.titre('Paramètres on the REAL Séra Worker — the Séra key'), () => {
  beforeEach(() => {
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  });

  it('accepted by Séra\'s door; a key Séra refuses is said and forgotten on this device, the others kept', async () => {
    storage({ [SLOTS.ops]: OPS, [SLOTS.sera]: SERA_OPS });
    const screen = await bureau();
    await screen.press(VERIFIER, 1);
    await attendre(screen, () => lignes(screen, ACCEPTEE).length === 1, 'Séra\'s yes');
    expect(envois).toContain('logistics.test GET /ops/riders');
    screen.unmount();

    // A key Séra does not know, typed after the room opened (the SOS strip
    // would otherwise meet the refusal first and forget it on its own).
    const store = storage({ [SLOTS.ops]: OPS });
    const autre = await bureau();
    store.set(SLOTS.sera, 'une-autre-cle-sera');
    await autre.rerender(<SOperations zone="parametres" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await autre.settle();
    await autre.press(VERIFIER, 1);
    await attendre(autre, () => lignes(autre, REFUSEE).length === 1, 'Séra\'s no');
    expect(store.has(SLOTS.sera), 'forgotten, as every Séra read on this console forgets a refused key').toBe(false);
    expect(autre.shows('Tapez-la dans Livraisons.')).toBe(true);
    expect(store.get(SLOTS.ops)).toBe(OPS);
    autre.unmount();
  });
});
