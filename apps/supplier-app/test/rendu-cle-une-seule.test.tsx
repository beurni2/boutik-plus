import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { ouvrir } from './console-nav';
import { bureauRevendeuses } from './revendeuses-nav';
import { AppV2 } from '../src/v2/AppV2';
import { SCommandesReel } from '../src/commandes/screen';
import { ConfierCoursier } from '../src/commandes/confier';
import { SOperations } from '../src/operations/screen';
import type { PaidOrderRow } from '../src/operations/service';
import type { LivraisonRow } from '../src/operations/dispatch-service';

/**
 * ═══ RENDU-RÉEL — CLE-UNE-SEULE: a refusal forgets only the key that was refused ═══
 *
 * His founder's story: key A sits on this device and Commandes is open with
 * it; in another window he types key B (the service now takes only B). The
 * room still holding A gets a refusal — and used to wipe the stored key, which
 * by then was B: the key he had just typed was gone, and the room asked for a
 * key again. Now a refusal forgets a key only while it is still the stored
 * one; a newer stored key is taken, by the console's frame for the operator
 * key, and the room reads again with it. A refused key that IS the stored one
 * is still forgotten: that is how he gets back to the key box.
 *
 * « He types key B in another window » is a write to the browser storage the
 * two windows share — the one host boundary doubled here with `fetch`. Shop+'s
 * doors are matched by the end of their path (…/gains, …/dispatch, …/dlq):
 * every answer is still checked against Shop+'s recordings on its full path.
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS_SLOT = 'boutik.operateur.cle';
const C_SLOT = 'boutik.livraisons.cle';
const SERA_SLOT = 'boutik.coursiers.cle';
const FONDS_SLOT = 'boutik.fonds.cle';
const C_REFUSEE = "Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé.";
const OUBLIER = 'Oublier la clé sur cet appareil';
const BOITE_COMMANDES = 'Votre clé d’opérateur';
const RESSAISIR = 'Saisir la clé à nouveau';
const OUVRIR_CLE = 'Ouvrir avec cette clé';
const REFUSEE = "Cette clé n'a pas été acceptée. Vérifiez-la et saisissez-la à nouveau.";

const T = '2026-11-02T07:00:00.000Z';
const commande = (orderId: string, productName: string) => ({
  orderId, productVersionId: `pv-${orderId}`, productName, productPhotoRef: '', offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY', paidAt: T, zoneTo: 'Gounghin', sellerBasePrice: 10_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: T,
});

/** The offer book's doors, taking only the key the service holds now. */
function livre(valide: { cle: string }): Route[] {
  const porte = (h: Record<string, string>) => h['authorization'] === `Bearer ${valide.cle}`;
  const refus = { status: 401, json: { error: 'unauthorized' } };
  return [
    (p, _b, _s, h) => (p === '/fulfillment/orders' ? (porte(h) ? { status: 200, json: { ok: true, orders: [commande('ord-1', 'Bazin riche')] as never } } : refus) : null),
    (p, _b, _s, h) => (p === '/fulfillment/supplier-contacts' ? (porte(h) ? { status: 200, json: { ok: true, contacts: [] } } : refus) : null),
    (p, _b, _s, h) => (p === '/fulfillment/supplier-codes' ? (porte(h) ? { status: 200, json: { ok: true, codes: [] } } : refus) : null),
  ];
}

const lusAvec = (w: { calls: { path: string; headers: Record<string, string> }[] }, cle: string): number =>
  w.calls.filter((c) => c.path === '/fulfillment/orders' && c.headers['authorization'] === `Bearer ${cle}`).length;

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

async function console_(): Promise<Screen> {
  const screen = await mountEcran(<AppV2 />);
  // The shell boots on a real ¾ s timer before the Dock shows.
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  return screen;
}

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

describe('CLE-UNE-SEULE — Commandes, in his console', () => {
  it('key A open in Commandes, key B typed in another window: the refusal of A leaves B, and Commandes reads with B — no key box', async () => {
    const appareil = storage({ [OPS_SLOT]: 'cle-A' });
    const valide = { cle: 'cle-A' };
    const w = wire(livre(valide));
    const s = await console_();
    await ouvrir(s, 'Commandes');
    await attendre(s, () => s.shows('ord-1'), 'Commandes read with A');

    appareil.set(OPS_SLOT, 'cle-B');
    valide.cle = 'cle-B';
    await s.press('Actualiser la liste');
    await attendre(s, () => lusAvec(w, 'cle-B') > 0, 'Commandes read again with B');
    await s.settle();
    expect(appareil.get(OPS_SLOT), 'the key he just typed is still on this device').toBe('cle-B');
    expect(s.shows(BOITE_COMMANDES), 'no key box for a key that is already here').toBe(false);
    expect(s.shows('ord-1')).toBe(true);
    s.unmount();
  });

  it('the refused key IS the stored one: it is forgotten, and the key box asks for his key', async () => {
    const appareil = storage({ [OPS_SLOT]: 'cle-A' });
    const valide = { cle: 'cle-A' };
    wire(livre(valide));
    const s = await console_();
    await ouvrir(s, 'Commandes');
    await attendre(s, () => s.shows('ord-1'), 'Commandes read with A');

    valide.cle = 'cle-tournee';
    await s.press('Actualiser la liste');
    await attendre(s, () => s.shows(BOITE_COMMANDES), 'the key box');
    expect(appareil.has(OPS_SLOT), 'the refused key is gone').toBe(false);
    s.unmount();
  });
});

describe('CLE-UNE-SEULE — the board in « Fournisseurs »', () => {
  it('A refused, B typed in another window: « Saisir la clé à nouveau » takes B, the board reads with it, and the next minute too', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const appareil = storage({ [OPS_SLOT]: 'cle-A' });
    const valide = { cle: 'cle-B' };
    const w = wire(livre(valide));
    const s = await console_();
    await ouvrir(s, 'Fournisseurs');
    await attendre(s, () => s.shows(REFUSEE), 'the board says A was refused');

    appareil.set(OPS_SLOT, 'cle-B');
    await s.press(RESSAISIR);
    await attendre(s, () => lusAvec(w, 'cle-B') > 0 && !s.shows(REFUSEE), 'the board read with B');
    expect(appareil.get(OPS_SLOT)).toBe('cle-B');
    expect(s.shows(OUVRIR_CLE), 'no key screen for a key that is already here').toBe(false);

    const avantA = lusAvec(w, 'cle-A');
    const avantB = lusAvec(w, 'cle-B');
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    await s.settle();
    expect(lusAvec(w, 'cle-B'), 'the minute reads with B').toBe(avantB + 1);
    expect(lusAvec(w, 'cle-A'), 'never with A again').toBe(avantA);
    expect(s.shows(REFUSEE)).toBe(false);
    s.unmount();
  });

  it('A refused and still the stored key: « Saisir la clé à nouveau » forgets it, and the key screen asks', async () => {
    const appareil = storage({ [OPS_SLOT]: 'cle-A' });
    wire(livre({ cle: 'cle-B' }));
    const s = await console_();
    await ouvrir(s, 'Fournisseurs');
    await attendre(s, () => s.shows(REFUSEE), 'the board says A was refused');
    await s.press(RESSAISIR);
    await attendre(s, () => s.shows(OUVRIR_CLE), 'the key screen');
    expect(appareil.has(OPS_SLOT)).toBe(false);
    s.unmount();
  });

  it('« Oublier la clé sur cet appareil » is his own act: the key on this device goes, even one typed in another window', async () => {
    const appareil = storage({ [OPS_SLOT]: 'cle-A' });
    wire(livre({ cle: 'cle-A' }));
    const s = await console_();
    await ouvrir(s, 'Fournisseurs');
    await attendre(s, () => s.canPress(OUBLIER), 'the board and its foot');
    appareil.set(OPS_SLOT, 'cle-B');
    await s.press(OUBLIER);
    await attendre(s, () => s.shows(OUVRIR_CLE), 'the key screen');
    expect(appareil.has(OPS_SLOT), 'forgotten, whichever key it was').toBe(false);
    s.unmount();
  });
});

/* ── the other keys: key C in Commandes, the Séra key in « Confier » ── */

/** Holds one door's answers (by the end of its path) until released; the answer still comes from the routes, at that moment. */
function tenir(chemin: string): () => void {
  const repondre = globalThis.fetch;
  let lacher: () => void = () => {};
  const tenue = new Promise<void>((r) => { lacher = r; });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (new URL(url, 'http://x').pathname.endsWith(chemin)) await tenue;
    return repondre(url, init);
  }) as unknown as typeof globalThis.fetch;
  return lacher;
}

describe('CLE-UNE-SEULE — key C in Commandes', () => {
  it('Shop+ refuses C1 while C2 was typed meanwhile: C2 stays, the page never calls it refused, and the next read uses C2', async () => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    const appareil = storage({ [OPS_SLOT]: 'cle-A', [C_SLOT]: 'cle-C1' });
    const shop: Route[] = [
      (p, _b, _s, h) => (p.endsWith('/gains') ? (h['authorization'] === 'Bearer cle-C2' ? { status: 200, json: { ok: true, gains: [] } } : { status: 401, json: { error: 'unauthorized' } }) : null),
      (p, _b, _s, h) => (p.endsWith('/dispatch') ? (h['authorization'] === 'Bearer cle-C2' ? { status: 200, json: { ok: true, orders: [] } } : { status: 401, json: { error: 'unauthorized' } }) : null),
      (p, _b, s) => (p.endsWith('/dlq') && s.toString() === 'compte=1' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
    ];
    const w = wire([...livre({ cle: 'cle-A' }), ...shop]);
    const lacher = tenir('/dispatch');
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    appareil.set(C_SLOT, 'cle-C2');
    await act(async () => { lacher(); });
    await s.settle();
    expect(appareil.get(C_SLOT), 'the key C he typed meanwhile stays').toBe('cle-C2');
    await s.press('ord-1');
    expect(s.shows("Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé."), `On screen: ${JSON.stringify(s.texts())}`).toBe(false);
    await s.press('Retour');
    await s.press('Actualiser la liste');
    await s.settle();
    expect(w.calls.some((c) => c.path.endsWith('/dispatch') && c.headers['authorization'] === 'Bearer cle-C2'), 'the next read uses C2').toBe(true);
    s.unmount();
  });
});

describe('CLE-UNE-SEULE — the Séra key in « Confier »', () => {
  const ROW: PaidOrderRow = {
    orderId: 'ord-cle-1', productVersionId: 'pv-1', productName: 'Pagne tissé', productPhotoRef: '', offerVersion: 'v1',
    paymentMode: 'FULL_PREPAY', paidAt: T, zoneTo: 'Ouagadougou', sellerBasePrice: 10_000, supplierId: 'sup-1',
    supplierResolved: true, registeredAt: T,
  };
  const BUYER: LivraisonRow = {
    orderId: 'ord-cle-1', state: 'paid', createdAt: T,
    contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: "À l'échangeur, portail vert" },
    productVersionId: 'pv-1', zoneTo: 'Ouagadougou',
  };
  const planche = (valide: string): Route => (p, _b, _s, h) =>
    p === '/ops/board'
      ? h['authorization'] === `Bearer ${valide}`
        ? { status: 200, json: { ok: true, board: { queued: [], riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {} } } }
        : { status: 401, json: { error: 'unauthorized' } }
      : null;

  beforeEach(() => {
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  });

  it('Séra refuses S1 while S2 was typed meanwhile: S2 stays, and the card reads again with it to « Créer la course »', async () => {
    const appareil = storage({ [SERA_SLOT]: 'cle-S1' });
    const w = wire([planche('cle-S2')]);
    const lacher = tenir('/ops/board');
    const s = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await s.settle();
    appareil.set(SERA_SLOT, 'cle-S2');
    await act(async () => { lacher(); });
    await attendre(s, () => s.canPress('Créer la course'), 'the card read again with S2');
    expect(appareil.get(SERA_SLOT)).toBe('cle-S2');
    expect(w.calls.filter((c) => c.path === '/ops/board').map((c) => c.headers['authorization'])).toEqual(['Bearer cle-S1', 'Bearer cle-S2']);
    s.unmount();
  });

  it('« Créer la course » refused on S1 while S2 was typed: S2 stays, the act is offered again, and it goes on S2', async () => {
    const appareil = storage({ [SERA_SLOT]: 'cle-S1' });
    const valide = { cle: 'cle-S1' };
    const tache: Route = (p, _b, _s, h) =>
      p === '/ops/task'
        ? h['authorization'] === `Bearer ${valide.cle}`
          ? { status: 200, json: { admitted: true, duplicate: false, ok: true, taskId: 'task-cle-1' } }
          : { status: 401, json: { error: 'unauthorized' } }
        : null;
    const w = wire([(p, b, q, h) => planche(valide.cle)(p, b, q, h), tache]);
    const s = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await attendre(s, () => s.canPress('Créer la course'), 'the card on S1');

    valide.cle = 'cle-S2';
    appareil.set(SERA_SLOT, 'cle-S2');
    await s.press('Créer la course');
    await attendre(s, () => s.canPress('Créer la course'), 'the act offered again');
    expect(appareil.get(SERA_SLOT)).toBe('cle-S2');
    await s.press('Créer la course');
    await s.settle();
    expect(w.calls.filter((c) => c.path === '/ops/task').map((c) => c.headers['authorization'])).toEqual(['Bearer cle-S1', 'Bearer cle-S2']);
    s.unmount();
  });

  it('Séra refuses the stored key itself: it is forgotten and the card asks for it', async () => {
    const appareil = storage({ [SERA_SLOT]: 'cle-S1' });
    wire([planche('cle-S2')]);
    const s = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER} />);
    await s.settle();
    expect(appareil.has(SERA_SLOT)).toBe(false);
    expect(s.canPress('Créer la course')).toBe(false);
    s.unmount();
  });
});

describe('CLE-UNE-SEULE — key C in « Revendeuses »', () => {
  const AWA = {
    accessCodePending: false, accessCodeRevelable: false, accountId: 'rs-0001', createdAt: '2026-12-01T08:00:00.000Z',
    email: 'rs-0001@exemple.bf', name: 'Awa', phone: '+22670112233', state: 'active',
  };
  /** Shop+'s reseller doors, taking key C2 only (the key he typed in the other window). */
  const shopC2: Route[] = [
    (p, _b, _s, h) => (p === '/reseller/accounts' ? (h['authorization'] === 'Bearer cle-C2' ? { status: 200, json: { ok: true, accounts: [AWA] } } : { status: 401, json: { error: 'unauthorized' } }) : null),
    (p, _b, _s, h) => (p === '/reseller/suivi' ? (h['authorization'] === 'Bearer cle-C2' ? { status: 200, json: { ok: true, total: 0, lignes: [] } } : { status: 401, json: { error: 'unauthorized' } }) : null),
  ];
  const desk = () => <SOperations zone="revendeuses" opsKey="cle-A" onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />;

  beforeEach(() => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
  });

  it('C1 refused, C2 typed in another window: « Ressaisir la clé » takes C2 and her account opens — no key door', async () => {
    const appareil = storage({ [OPS_SLOT]: 'cle-A', [C_SLOT]: 'cle-C1' });
    const w = wire([...livre({ cle: 'cle-A' }), ...shopC2]);
    const s = await mountEcran(desk());
    await bureauRevendeuses(s);
    await attendre(s, () => s.shows(C_REFUSEE), 'C1 said refused');
    appareil.set(C_SLOT, 'cle-C2');
    await s.press('Ressaisir la clé');
    await attendre(s, () => s.canPress('Awa'), 'the accounts read with C2');
    expect(appareil.get(C_SLOT)).toBe('cle-C2');
    expect(s.shows('Ouvrir avec la clé Shop+'), 'no door for a key that is already here').toBe(false);
    expect(w.calls.some((c) => c.path === '/reseller/accounts' && c.headers['authorization'] === 'Bearer cle-C2')).toBe(true);
    s.unmount();
  });

  it('C1 refused and still the stored key: « Ressaisir la clé » forgets it, and the door asks', async () => {
    const appareil = storage({ [OPS_SLOT]: 'cle-A', [C_SLOT]: 'cle-C1' });
    wire([...livre({ cle: 'cle-A' }), ...shopC2]);
    const s = await mountEcran(desk());
    await bureauRevendeuses(s);
    await attendre(s, () => s.shows(C_REFUSEE), 'C1 said refused');
    await s.press('Ressaisir la clé');
    await attendre(s, () => s.canPress('Ouvrir avec la clé Shop+'), 'the key C door');
    expect(appareil.has(C_SLOT)).toBe(false);
    s.unmount();
  });
});

describe('CLE-UNE-SEULE — the fund key, read by Commandes', () => {
  beforeEach(() => {
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
  });
  afterEach(() => {
    delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
  });

  it('the claims read refuses F1 while F2 was typed meanwhile: F2 stays, and the tab reads the claims again with it', async () => {
    const appareil = storage({ [OPS_SLOT]: 'cle-A', [FONDS_SLOT]: 'cle-F1' });
    const w = wire([
      ...livre({ cle: 'cle-A' }),
      (p, _b, _s, h) => (p === '/claims' ? (h['authorization'] === 'Bearer cle-F2' ? { status: 200, json: { claims: [], nextBefore: null } } : { status: 401, json: { error: 'unauthorized' } }) : null),
    ]);
    const lacher = tenir('/claims');
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    appareil.set(FONDS_SLOT, 'cle-F2');
    await act(async () => { lacher(); });
    await attendre(s, () => w.calls.some((c) => c.path === '/claims' && c.headers['authorization'] === 'Bearer cle-F2'), 'the claims read again with F2');
    expect(appareil.get(FONDS_SLOT), 'the fund key he typed meanwhile stays').toBe('cle-F2');
    s.unmount();
  });
});

describe('CLE-UNE-SEULE — an act on key C, on the order page', () => {
  const ATTENTE = {
    orderId: 'ord-attente', productVersionId: 'pv-bazin', productName: 'Bazin riche', productPhotoRef: '', offerVersion: 'ov-1',
    paymentMode: 'FULL_PREPAY', paidAt: '2026-12-01T08:00:00.000Z', zoneTo: 'Gounghin', sellerBasePrice: 9_000,
    supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-01T08:00:01.000Z',
  };
  const ligne = {
    ok: true, exists: true, orderId: 'ord-attente', state: 'confirmed', createdAt: '2026-12-01T08:00:00.000Z',
    contact: { phone: '70 11 22 33', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
    productVersionId: 'pv', zoneTo: 'Gounghin', remboursement: null, aVerifier: null, refusParAcheteuse: false, colis: null, signalement: null,
  };
  const PORTE = '/ord-attente/resend-sera';

  beforeEach(() => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
  });

  it('« Renvoyer à Séra » refused on C1 while C2 was typed: C2 stays, the page reads again with it, and the act is offered again — never re-sent by itself', async () => {
    const appareil = storage({ [OPS_SLOT]: 'cle-A', [C_SLOT]: 'cle-C1' });
    const valideC = { cle: 'cle-C1' };
    const okC = (h: Record<string, string>): boolean => h['authorization'] === `Bearer ${valideC.cle}`;
    const refus = { status: 401, json: { error: 'unauthorized' } };
    const w = wire([
      (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [ATTENTE] } } : null),
      (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
      (p, _b, _s, h) => (p.endsWith('/gains') ? (okC(h) ? { status: 200, json: { ok: true, gains: [] } } : refus) : null),
      (p, _b, _s, h) => (p.endsWith('/dlq') ? (okC(h) ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : refus) : null),
      (p, _b, _s, h) => (p.endsWith('/dispatch') ? (okC(h) ? { status: 200, json: { ok: true, orders: [ligne] } } : refus) : null),
      (p, _b, _s, h) => (p.endsWith(PORTE) ? (okC(h) ? { status: 202, json: { ok: true, status: 'queued' } } : refus) : null),
    ]);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press('Bazin riche');
    await attendre(s, () => s.canPress('Renvoyer à Séra'), 'the act on the page');

    valideC.cle = 'cle-C2';
    appareil.set(C_SLOT, 'cle-C2');
    await s.press('Renvoyer à Séra');
    await attendre(s, () => w.calls.some((c) => c.path.endsWith('/dispatch') && c.headers['authorization'] === 'Bearer cle-C2'), 'the page read again with C2');
    await attendre(s, () => s.canPress('Renvoyer à Séra'), 'the act offered again');
    expect(appareil.get(C_SLOT)).toBe('cle-C2');
    expect(s.shows(C_REFUSEE)).toBe(false);
    expect(w.calls.filter((c) => c.path.endsWith(PORTE)).map((c) => c.headers['authorization']), 'sent once, on C1: never again by itself').toEqual(['Bearer cle-C1']);
    s.unmount();
  });
});
