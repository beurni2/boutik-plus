import React from 'react';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ENREGISTREMENTS, refusDuSubstitut } from '@platform/recorded-answers';
import { SERA, miniflareDuDepot } from './bundle-voisin';
import { admettre } from './admettre';
import { pageFournisseur } from './fournisseurs-nav';
import { mountEcran, storage, type Screen } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';
import { SOperations } from '../src/operations/screen';
import { resolveFournisseurService } from '../src/fournisseur/service';
import { gardePhotos } from '../../../services/offer-service/test/doubles/garde-photos';

/**
 * ═══ RENDU-RÉEL + THE SEAM — LIEU-BOUTIQUE-1 on the two REAL Workers ═══
 *
 * From the founder's hand to the rider's phone. He writes the shop's number and
 * its place on the supplier's page; Boutik+'s order service keeps them; on an
 * order ready to leave, his own taps create the course and give it to a rider;
 * Séra's logistics hands the place to that rider: the quartier alone while the
 * course is offered, the whole place and the number once he accepts. And two
 * bad roads between his console and Séra: an answer that never comes back, and
 * a request that arrives late.
 *
 * WHAT RUNS: both screens mounted whole, on the app's own ports; the offer
 * Worker and Séra's logistics, each wired to the other as their configs wire
 * them. Both BOOKS are asked: the founder's list of cards, and the rider's own
 * read (`/rider/moi`).
 *
 * STATED STAND-INS, not the seam under test: Shop+ (the buyer's own place
 * beside the shop's), whose every answer is held to its recorded forms; the
 * photo service's claim door, certified by the order service's own suite; and
 * Séra's custody, left unbound — nothing here is sealed.
 *
 * WHAT IT MAY NEVER CLAIM: appearance — the harness bound (test/rendu.tsx).
 */

const Miniflare = miniflareDuDepot();
type Mf = InstanceType<typeof Miniflare>;
type Json = Record<string, unknown>;

const OFFER_BUNDLE = fileURLToPath(new URL('../../../services/offer-service/dist/worker/worker.mjs', import.meta.url));
/** The day and the flags each Worker is deployed with, read from its own wrangler.toml. */
function compat(toml: string): { compatibilityDate: string; compatibilityFlags: string[] } {
  const lu = readFileSync(toml, 'utf8');
  const date = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(lu);
  if (date === null) throw new Error(`${toml} has no compatibility_date`);
  const flags = /^compatibility_flags\s*=\s*\[([^\]]*)\]/m.exec(lu);
  return { compatibilityDate: date[1]!, compatibilityFlags: flags === null ? [] : [...flags[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!) };
}

const OPS = 'test-seam-ops-secret-lieu-kkkkkk';
const INTAKE = 'test-seam-fulfillment-write-lieu';
const CLE_C = 'test-seam-cle-c-lieu';
const SERA_OPS = 'test-seam-sera-ops-lieu';
const SERA_INTAKE = 'test-seam-sera-intake-lieu';
const OFFER_BASE = 'http://offer.test';
const SERA_BASE = 'http://sera.test';
const SHOP_BASE = 'http://shop.test';
const T0 = '2026-12-06T08:00:00.000Z';
const PHOTO_REF = { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'b'.repeat(64), mimeType: 'image/jpeg' };

const AWA = 'Boutique Test Un';
const BEA = 'Boutique Test Deux';
const LIEU = {
  pin: { lat: 12.3714, lng: -1.5197 },
  zone: 'Gounghin',
  landmark: 'À côté de la pharmacie, portail bleu',
  directions: '',
  maskedRelay: '',
};
/** As it reaches the rider: the city travels with the quartier. */
const CHEZ_AWA = { ...LIEU, zone: 'Gounghin, Ouagadougou' };
const MUETTE = 'Séra ne répond pas. Réessayez.';
const CHEZ_ELLE = { zone: 'Zogona, Ouagadougou', landmark: "À l'échangeur, portail vert" };

let offre!: Mf;
let logistics!: Mf;
const dirs: string[] = [];
const previous = globalThis.fetch;
/** The orders Shop+'s stand-in knows, and what it said that Shop+ never says. */
const chezShop: { orderId: string; pv: string }[] = [];
const faussetes: string[] = [];
/** The road of « Créer la course » from his console to Séra: open; its answer
 *  lost on the way back; or the request itself held, and arriving late. */
let route: 'libre' | 'perdue' | 'en_route' = 'libre';
/** The request still on its way: it reaches her just before the next one. */
let enChemin: (() => Promise<unknown>) | null = null;

const dossier = (tag: string): string => {
  const d = mkdtempSync(join(tmpdir(), `lieu-seam-${tag}-`));
  dirs.push(d);
  return d;
};
async function appel(mf: Mf, url: string, key: string, body?: unknown): Promise<{ status: number; json: Json }> {
  const res = await mf.dispatchFetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}
const fondateur = (path: string, body?: unknown) => appel(offre, `${OFFER_BASE}${path}`, OPS, body);
const opsSera = (path: string, body?: unknown) => appel(logistics, `${SERA_BASE}${path}`, SERA_OPS, body);

/** Shop+, for the buyer beside the shop: paid orders, and where she lives. Its
 *  other doors are an outage, never kinder. */
function shop(method: string, path: string): Response {
  const orders = chezShop.map(({ orderId, pv }) => ({
    ok: true, exists: true, orderId, state: 'confirmed', createdAt: T0,
    contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: CHEZ_ELLE.landmark },
    productVersionId: pv, zoneTo: 'Ouagadougou', remboursement: null, aVerifier: null,
    refusParAcheteuse: false, colis: null, signalement: null,
  }));
  const dit: Record<string, Json> = {
    '/checkout/dispatch': { ok: true, orders },
    '/checkout/gains': { ok: true, gains: [] },
    '/checkout/dlq': { ok: true, held: 0, dropped: 0, oversize: 0 },
  };
  const json = dit[path];
  if (json === undefined) return Response.json({}, { status: 503 });
  const refus = refusDuSubstitut(ENREGISTREMENTS.filter((p) => p.producteur === 'shop-plus'), method, path, 200, json);
  if (refus !== null) faussetes.push(refus);
  return Response.json(json);
}

/** HIS BOOK: the card of one supplier, on the list his console reads. */
async function carteDe(supplierId: string): Promise<Json | undefined> {
  const r = await fondateur('/fulfillment/supplier-contacts');
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return (r.json['contacts'] as Json[]).find((c) => c['supplierId'] === supplierId);
}
/** SÉRA'S BOOK: what the rider's phone receives for his course. */
async function saCourse(codeRider: string): Promise<Json> {
  const r = await appel(logistics, `${SERA_BASE}/rider/moi`, codeRider);
  expect(r.status).toBe(200);
  const a = (r.json['rider'] as Json)['assignment'] as Json | null;
  expect(a, 'the rider has no course').not.toBeNull();
  return a!;
}
async function accepter(codeRider: string): Promise<void> {
  const { assignmentId } = await saCourse(codeRider);
  expect((await appel(logistics, `${SERA_BASE}/rider/assignment/ack`, codeRider, { assignmentId })).status).toBe(200);
}

/** A rider on Séra's roster, certified, on shift, with his code. */
async function coursier(riderId: string, displayName: string): Promise<string> {
  expect((await opsSera('/ops/riders', { riderId, displayName, phoneAlias: riderId })).status).toBe(200);
  expect((await opsSera('/ops/riders/certify', { riderId, certified: true })).status).toBe(200);
  const codeRider = (await opsSera('/ops/rider-code/mint', { riderId })).json['code'] as string;
  expect(codeRider).toEqual(expect.any(String));
  for (const pas of ['/rider/ack-privacy', '/rider/shift/start']) {
    expect((await appel(logistics, `${SERA_BASE}${pas}`, codeRider, {})).status, pas).toBe(200);
  }
  return codeRider;
}

/** A paid order the supplier accepted and made ready, that Séra knows is waiting for a course. */
async function prete(orderId: string, pv: string, codeFournisseur: string): Promise<void> {
  const svc = resolveFournisseurService();
  if (svc === null) throw new Error('the supplier port did not resolve on a wired build');
  const confirme = await appel(offre, `${OFFER_BASE}/fulfillment/order-confirmed`, INTAKE, {
    name: 'order.confirmed.v1',
    envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
    payload: { orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Ouagadougou', sellerBasePrice: 8_000 },
  });
  expect(confirme.status, JSON.stringify(confirme.json)).toBe(200);
  expect((await appel(logistics, `${SERA_BASE}/intake/funding`, SERA_INTAKE, { orderId, status: 'funded', paymentMode: 'FULL_PREPAY', asOf: T0 })).json).toMatchObject({ ok: true });
  expect(await svc.accept(codeFournisseur, orderId)).toEqual({ ok: true });
  const ch = await svc.challenge(codeFournisseur, orderId);
  if (!ch.ok) throw new Error(JSON.stringify(ch));
  expect(await svc.ready(codeFournisseur, { orderId, photoRef: PHOTO_REF, readinessChallenge: ch.challenge, qty: 1, variant: pv, availableConfirmed: true, at: new Date().toISOString() }))
    .toMatchObject({ ok: true, status: 'ready' });
  for (let i = 0; ; i += 1) {
    const r = await opsSera('/ops/a-preparer');
    if ((r.json['attente'] as Json[]).some((l) => l['orderId'] === orderId)) break;
    if (i === 120) throw new Error(`Séra never listed ${orderId} as ready: ${JSON.stringify(r.json)}`);
    await new Promise((res) => setTimeout(res, 100));
  }
  chezShop.push({ orderId, pv });
}

/** Real I/O runs outside React's microtasks: wait, inside act, until it lands. */
async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 400 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
}

/** « Commandes », on the page of this ready order, its « Confier » in place. */
async function pageCommande(orderId: string): Promise<Screen> {
  const s = await mountEcran(<SCommandesReel />);
  await attendre(s, () => s.canPress('Prêt à livrer'), 'his book was read');
  await s.press('Prêt à livrer');
  await s.press(orderId);
  await attendre(s, () => s.shows('Le lieu de la boutique'), 'the course can be created from this page');
  return s;
}
/** « Confier à … » once Séra admitted the course: the rider's own page has it. */
async function confierA(s: Screen, nom: string): Promise<void> {
  await attendre(s, () => s.canPress(`Confier à ${nom}`), 'Séra admitted the course: a rider to choose');
  await s.press(`Confier à ${nom}`);
  await attendre(s, () => s.shows(`Proposée à ${nom}. Sa réponse est attendue avant`), 'Séra offered the course to him');
}

describe.skipIf(SERA.raisonSaut !== null)(SERA.titre('the shop\'s place, from the founder\'s console through the real offer Worker to the rider at the real Séra'), () => {
  const awa = { supplierId: '', code: '' };
  const bea = { supplierId: '', code: '' };
  /** The first rider, on the road since the first test. */
  let issa = '';

  beforeAll(async () => {
    SERA.exigerAJour();
    expect(existsSync(OFFER_BUNDLE), `run pnpm --filter @boutik/offer-service bundle:worker, missing ${OFFER_BUNDLE}`).toBe(true);
    logistics = new Miniflare({
      modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
      ...compat(join(dirname(dirname(SERA.bundle)), 'wrangler.toml')),
      durableObjects: { LOGISTICS: 'LogisticsDO' },
      durableObjectsPersist: dossier('logistics'),
      bindings: { SERA_OPS_SECRET: SERA_OPS, SERA_INTAKE_SECRET: SERA_INTAKE },
    });
    offre = new Miniflare({
      modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
      ...compat(fileURLToPath(new URL('../../../services/offer-service/wrangler.toml', import.meta.url))),
      durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
      durableObjectsPersist: dossier('offre'),
      bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, SERA_INTAKE_BASE: SERA_BASE, SERA_INTAKE_SECRET: SERA_INTAKE },
      serviceBindings: { MEDIA_PHOTO: gardePhotos },
      // The network between the two Workers: handed to Séra as sent.
      outboundService: async (request: Request) => {
        if (new URL(request.url).origin !== SERA_BASE) throw new TypeError(`no route to ${request.url}`);
        const headers: Record<string, string> = {};
        request.headers.forEach((v, k) => { headers[k] = v; });
        return logistics.dispatchFetch(request.url, { method: request.method, headers, body: await request.text() });
      },
    });

    // The app's calls, each to the Worker its base names; nothing else answers.
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      if (u.origin === OFFER_BASE) return offre.dispatchFetch(u.href, init);
      if (u.origin === SERA_BASE && u.pathname === '/ops/task') {
        const cette = route;
        route = 'libre';
        const partir = () => logistics.dispatchFetch(u.href, init);
        if (cette === 'en_route') enChemin = partir;
        else {
          await enChemin?.();
          enChemin = null;
          const dit = await partir();
          if (cette === 'libre') return dit;
        }
        throw new TypeError('Failed to fetch');
      }
      if (u.origin === SERA_BASE) return logistics.dispatchFetch(u.href, init);
      if (u.origin === SHOP_BASE) return shop(init?.method ?? 'GET', u.pathname);
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof globalThis.fetch;
    process.env['EXPO_PUBLIC_OFFER_BASE'] = OFFER_BASE;
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP_BASE;

    for (const [qui, nom, pv] of [[awa, AWA, 'pv-lieu-1'], [bea, BEA, 'pv-lieu-2']] as const) {
      Object.assign(qui, await admettre(offre, OFFER_BASE, OPS, nom));
      const seme = await fondateur('/offers', {
        commandId: `seed-${pv}`,
        offerId: `offer-${pv}`,
        product: {
          id: pv, supplierId: qui.supplierId, version: 1, name: 'Bazin brodé', productCode: `CODE-${pv}`, facts: {},
          category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
        },
        draft: {
          productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
          effective: '2026-07-10T00:00:00.000Z', expiry: '2099-12-31T00:00:00.000Z',
        },
        available: 9,
        asOf: T0,
      });
      expect(seme.status, JSON.stringify(seme.json)).toBe(200);
    }
  }, 60_000);

  afterAll(async () => {
    globalThis.fetch = previous;
    for (const k of ['OFFER_BASE', 'SERA_LOGISTICS_BASE', 'SHOP_CHECKOUT_BASE']) delete process.env[`EXPO_PUBLIC_${k}`];
    await Promise.all([offre, logistics].map((m) => m?.dispose().catch(() => undefined)));
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }, 30_000);

  beforeEach(() => {
    storage({ 'boutik.operateur.cle': OPS, 'boutik.coursiers.cle': SERA_OPS, 'boutik.livraisons.cle': CLE_C });
  });
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
    expect(faussetes.splice(0), 'Shop+\'s stand-in said what Shop+ never says').toEqual([]);
  });

  it('he writes the number and the place once; his taps create the course and give it; the rider sees the quartier, then, once he accepts, the whole place and the number', async () => {
    const bureau = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await attendre(bureau, () => bureau.canPress(AWA), 'his list of suppliers was read');
    await pageFournisseur(bureau, AWA);
    await attendre(bureau, () => bureau.canPress('Enregistrer le lieu'), 'the form for the place arrived');
    await bureau.type('70000001', 'Numéro de téléphone');
    await bureau.press('Enregistrer la fiche');
    await attendre(bureau, () => !bureau.shows("Le coursier n'aura pas de numéro à appeler"), 'the card kept the number');
    await bureau.type(LIEU.zone, 'Quartier de la boutique');
    await bureau.type(LIEU.landmark, 'Repère');
    await bureau.type('12.3714, -1.5197', 'Point sur la carte (facultatif)');
    await bureau.press('Enregistrer le lieu');
    await attendre(bureau, () => bureau.shows('Lieu enregistré pour les prochaines courses.'), 'the place was saved');
    expect(bureau.shows('Numéro donné au coursier : 70 00 00 01'), 'whom the rider will be able to call').toBe(true);
    bureau.unmount();
    expect(await carteDe(awa.supplierId), 'ASK HIS BOOK').toEqual({ supplierId: awa.supplierId, name: AWA, phone: '70000001', lieu: LIEU });

    await prete('ord-lieu-1', 'pv-lieu-1', awa.code);
    issa = await coursier('rider-lieu-1', 'Issa');
    const s = await pageCommande('ord-lieu-1');
    for (const vu of [CHEZ_AWA.zone, LIEU.landmark, 'Numéro donné au coursier : 70 00 00 01']) {
      expect(s.shows(vu), `${vu} — on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    }
    await s.press('Créer la course');
    await confierA(s, 'Issa');
    s.unmount();

    const offerte = await saCourse(issa);
    expect(offerte['ramassage'], 'offered: enough to decide').toEqual({ location: { zone: CHEZ_AWA.zone } });
    await accepter(issa);
    const acceptee = await saCourse(issa);
    expect(acceptee['ramassage'], 'ASK SÉRA: accepted, he knows where to go and whom to call').toEqual({ location: CHEZ_AWA, telephone: '70 00 00 01' });
    expect(acceptee['location'], 'her place is not the shop\'s').toMatchObject(CHEZ_ELLE);
  }, 120_000);

  it('a place corrected from an order\'s page leaves with that order\'s course; the course already created keeps its own copy', async () => {
    await prete('ord-lieu-2', 'pv-lieu-1', awa.code);
    const ali = await coursier('rider-lieu-2', 'Ali');
    const s = await pageCommande('ord-lieu-2');
    await s.press('Corriger le lieu');
    await s.type('En face de la mosquée, porte verte', 'Repère');
    await s.press('Enregistrer le lieu');
    await attendre(s, () => s.shows('En face de la mosquée, porte verte') && s.canPress('Créer la course'), 'the new place is on the page');
    expect((await carteDe(awa.supplierId))?.['lieu'], 'ASK HIS BOOK').toEqual({ ...LIEU, landmark: 'En face de la mosquée, porte verte' });
    await s.press('Créer la course');
    await confierA(s, 'Ali');
    s.unmount();
    await accepter(ali);
    expect((await saCourse(ali))['ramassage']).toEqual({ location: { ...CHEZ_AWA, landmark: 'En face de la mosquée, porte verte' }, telephone: '70 00 00 01' });
    expect((await saCourse(issa))['ramassage'], 'the rider already on his way is not moved').toEqual({ location: CHEZ_AWA, telephone: '70 00 00 01' });
  }, 120_000);

  it('a shop with no place: the page says the rider will not know, « Créer sans le lieu » still sends the course, and Séra tells him none was given', async () => {
    await prete('ord-lieu-3', 'pv-lieu-2', bea.code);
    const oumar = await coursier('rider-lieu-3', 'Oumar');
    const s = await pageCommande('ord-lieu-3');
    expect(s.shows("Le lieu de la boutique n'est pas écrit. Le coursier ne saura pas où aller, et n'aura pas de numéro à appeler."), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress('Créer la course')).toBe(false);
    await s.press('Créer sans le lieu');
    await confierA(s, 'Oumar');
    s.unmount();
    await accepter(oumar);
    expect((await saCourse(oumar))['ramassage'], 'ASK SÉRA: nothing invented').toBeNull();
  }, 120_000);

  it('REPONSE-PERDUE — Séra creates the course and her answer is lost: the page goes on to the rider, never « try again », and he reads the place that left', async () => {
    await prete('ord-lieu-4', 'pv-lieu-1', awa.code);
    const moussa = await coursier('rider-lieu-4', 'Moussa');
    const s = await pageCommande('ord-lieu-4');
    route = 'perdue';
    await s.press('Créer la course');
    await attendre(s, () => s.canPress('Confier à Moussa'), 'the board showed the course');
    expect(s.shows(MUETTE), `on screen: ${JSON.stringify(s.texts())}`).toBe(false);
    await confierA(s, 'Moussa');
    s.unmount();
    await accepter(moussa);
    expect((await saCourse(moussa))['ramassage']).toEqual({ location: { ...CHEZ_AWA, landmark: 'En face de la mosquée, porte verte' }, telephone: '70 00 00 01' });
  }, 120_000);

  it('his request reaches Séra late, after he corrected the place: she keeps the course it made, and he is told that his correction is not on it', async () => {
    await prete('ord-lieu-5', 'pv-lieu-1', awa.code);
    const salif = await coursier('rider-lieu-5', 'Salif');
    const s = await pageCommande('ord-lieu-5');
    route = 'en_route';
    await s.press('Créer la course');
    await attendre(s, () => s.shows(MUETTE) && s.canPress('Corriger le lieu'), 'nothing reached Séra yet: he is told');
    await s.press('Corriger le lieu');
    await s.type('Après la station, portail rouge', 'Repère');
    await s.press('Enregistrer le lieu');
    await attendre(s, () => s.shows('Après la station, portail rouge') && s.canPress('Créer la course'), 'the new place is on the page');
    await s.press('Créer la course');
    await attendre(s, () => s.canPress('Confier à Salif'), 'the board showed the course');
    expect(s.shows("Cette course existait déjà. Si vous avez écrit ou corrigé le lieu depuis, dites-le au coursier"), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(MUETTE)).toBe(false);
    await confierA(s, 'Salif');
    s.unmount();
    await accepter(salif);
    expect((await saCourse(salif))['ramassage'], 'ASK SÉRA: the first place, as the page said').toEqual({ location: { ...CHEZ_AWA, landmark: 'En face de la mosquée, porte verte' }, telephone: '70 00 00 01' });
    expect((await carteDe(awa.supplierId))?.['lieu'], 'the correction is for the next courses').toEqual({ ...LIEU, landmark: 'Après la station, portail rouge' });
  }, 120_000);
});
