import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';
import { carteAvecLieu, confierArrive } from './confier-nav';

/**
 * ═══ RENDU-RÉEL — PHOTO-AVANT-COURSE: the rider's brief waits for the ready photo ═══
 *
 * The supplier's « prêt » photo travels with the course: the rider checks the
 * parcel against it at the stall. « Créer la course » used to be pressable
 * while that photo was still being read — or after the read failed — and the
 * course then left without it, with nothing said. Now, while it loads, the
 * button waits and says why; when it cannot be read, he reads it again, or
 * the course leaves without it on the one button that says so. An order that
 * never had a ready photo keeps today's road: the course goes without one.
 *
 * What reaches Séra's door is read off the recorded fetch. Only `fetch` and
 * the browser storage are doubled; Séra's answers are its recorded forms, and
 * Shop+'s doors are matched by the end of their path (…/gains, …/dispatch,
 * …/dlq) — every answer is still checked against Shop+'s recordings on its full
 * path. Bound: nothing here claims how anything LOOKS.
 */

const OPS_SLOT = 'boutik.operateur.cle';
const C_SLOT = 'boutik.livraisons.cle';
const SERA_SLOT = 'boutik.coursiers.cle';
const ATTENTE = 'La photo « prêt » du fournisseur se charge. La course partira avec elle.';
const ILLISIBLE = "La photo « prêt » n'a pas pu être lue. Le coursier s'en sert pour vérifier le colis chez le fournisseur.";
const CREER = 'Créer la course';
const RELIRE = 'Relire la photo';
const SANS = 'Créer sans la photo';
const REF = 'media/pret-p1.jpg';

const PRET = {
  orderId: 'p1', productVersionId: 'pv-p1', productName: 'Sac en cuir', productPhotoRef: '', offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY', paidAt: '2026-12-01T07:00:00.000Z', zoneTo: 'Ouagadougou', sellerBasePrice: 9_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-01T07:00:01.000Z',
  fulfillment: { acceptedAt: '2026-12-01T07:10:00.000Z', readyAt: '2026-12-01T07:40:00.000Z' },
};
const LIGNE_SHOP = {
  ok: true, exists: true, orderId: 'p1', state: 'confirmed', createdAt: '2026-12-01T07:00:00.000Z',
  contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: "À l'échangeur, portail vert" },
  productVersionId: 'pv-p1', zoneTo: 'Ouagadougou', remboursement: null, aVerifier: null,
  refusParAcheteuse: false, colis: null, signalement: null,
};

type Preuve = { status: number; json: Record<string, unknown> };
const PHOTO: Preuve = {
  status: 200,
  json: { ok: true, photoRef: { ref: REF, sha256: 'a'.repeat(64), mimeType: 'image/jpeg' }, readyAt: PRET.fulfillment.readyAt, qty: 1, variant: '' },
};
const EN_PANNE: Preuve = { status: 503, json: {} };
const JAMAIS_ENVOYEE: Preuve = { status: 404, json: { ok: false, reason: 'not_ready' } };

/** The book, Shop+ and Séra; the evidence door answers `preuves` in turn (the last one again after). */
function routes(preuves: Preuve[]): Route[] {
  const file = [...preuves];
  return [
    (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [PRET] } } : null),
    (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [carteAvecLieu('sup-1')] } } : null),
    (p) => (p === '/fulfillment/order-evidence' ? (file.length > 1 ? file.shift()! : file[0]!) : null),
    (p) => (p.endsWith('/gains') ? { status: 200, json: { ok: true, gains: [] } } : null),
    (p) => (p.endsWith('/dlq') ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
    (p) => (p.endsWith('/dispatch') ? { status: 200, json: { ok: true, orders: [LIGNE_SHOP] } } : null),
    (p) =>
      p === '/ops/board'
        ? { status: 200, json: { ok: true, board: { queued: [], riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {} } } }
        : null,
    (p) => (p === '/ops/task' ? { status: 200, json: { ok: true, admitted: true, duplicate: false, taskId: 't-p1' } } : null),
  ];
}

/** Holds one door's answers until released; the answer still comes from the routes. */
function tenir(chemin: string): () => void {
  const repondre = globalThis.fetch;
  let lacher: () => void = () => {};
  const tenue = new Promise<void>((r) => { lacher = r; });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (new URL(url, 'http://x').pathname === chemin) await tenue;
    return repondre(url, init);
  }) as unknown as typeof globalThis.fetch;
  return lacher;
}

async function pageDeLaCommande(): Promise<Screen> {
  const s = await mountEcran(<SCommandesReel />);
  await s.settle();
  await s.press('Prêt à livrer');
  await s.press('Sac en cuir · Ouagadougou');
  await s.settle();
  await confierArrive(s);
  return s;
}

const composes = (w: { calls: { path: string; method: string; body: Record<string, unknown> | null }[] }) =>
  w.calls.filter((c) => c.path === '/ops/task' && c.method === 'POST');

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  storage({ [OPS_SLOT]: 'cle-ops', [C_SLOT]: 'cle-c', [SERA_SLOT]: 'cle-sera' });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

describe('PHOTO-AVANT-COURSE — « Créer la course » waits for the supplier\'s ready photo', () => {
  it('while the photo loads: the button waits and says why; once it is read, the course carries it', async () => {
    const w = wire(routes([PHOTO]));
    const lacher = tenir('/fulfillment/order-evidence');
    const s = await pageDeLaCommande();
    expect(s.shows(ATTENTE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(CREER), 'the act is on the page').toBe(true);
    expect(s.canPress(CREER), 'not before the photo').toBe(false);
    expect(composes(w)).toHaveLength(0);

    await act(async () => { lacher(); });
    await s.settle();
    expect(s.shows(ATTENTE)).toBe(false);
    expect(s.canPress(CREER)).toBe(true);
    await s.press(CREER);
    await s.settle();
    expect(composes(w).map((c) => c.body?.['preuvePhotoRefs'])).toEqual([[REF]]);
    s.unmount();
  });

  it('a photo that could not be read: said, « Créer la course » is not offered, and « Relire la photo » reads it again — then the course carries it', async () => {
    const w = wire(routes([EN_PANNE, PHOTO]));
    const s = await pageDeLaCommande();
    expect(s.shows(ILLISIBLE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(CREER), 'never a course that leaves without it unasked').toBe(false);
    expect(s.canPress(SANS)).toBe(true);
    await s.press(RELIRE);
    await s.settle();
    expect(w.calls.filter((c) => c.path === '/fulfillment/order-evidence')).toHaveLength(2);
    expect(s.shows(ILLISIBLE)).toBe(false);
    await s.press(CREER);
    await s.settle();
    expect(composes(w).map((c) => c.body?.['preuvePhotoRefs'])).toEqual([[REF]]);
    s.unmount();
  });

  it('a photo that could not be read, and his choice « Créer sans la photo »: the course leaves without a photo ref', async () => {
    const w = wire(routes([EN_PANNE]));
    const s = await pageDeLaCommande();
    expect(s.shows(ILLISIBLE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press(SANS);
    await s.settle();
    const envoyes = composes(w);
    expect(envoyes).toHaveLength(1);
    expect(Object.keys(envoyes[0]!.body ?? {}), 'no photo ref on the course').not.toContain('preuvePhotoRefs');
    s.unmount();
  });

  it('an order that never had a ready photo keeps today\'s road: « Créer la course » at once, and the course goes without one', async () => {
    const w = wire(routes([JAMAIS_ENVOYEE]));
    const s = await pageDeLaCommande();
    expect(s.shows(ATTENTE)).toBe(false);
    expect(s.shows(ILLISIBLE)).toBe(false);
    expect(s.canPress(CREER), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press(CREER);
    await s.settle();
    const envoyes = composes(w);
    expect(envoyes).toHaveLength(1);
    expect(Object.keys(envoyes[0]!.body ?? {})).not.toContain('preuvePhotoRefs');
    s.unmount();
  });
});
