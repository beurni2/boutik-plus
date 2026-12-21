import React from 'react';
import type { ReactTestInstance } from 'react-test-renderer';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { bytesToBase64 } from '../src/studio/normalization';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — ANNONCE-1 on the supplier page, DRIVEN ═══
 *
 * A supplier who listens to her phone hears every warning the moment it
 * appears: « Code non confirmé. Ne remettez pas le colis. » most of all, with
 * the coursier standing in front of her. So every warning the page shows sits
 * in a node the screen reader is told to read out at once: role `alert`,
 * `aria-live` `assertive` — on the sentence itself or on the box it sits in.
 *
 * Each walk reaches its warning the way she does, then asks the tree for those
 * two props. Only `globalThis.fetch`, the browser storage and the photo
 * boundaries are doubled. Bound: nothing here claims how anything LOOKS.
 */

const CODE = 'FOURN-ANNONCE-1';
const T = '2026-12-20T08:00:00.000Z';
const seg = (marker: number, payload: number[]): number[] => {
  const len = payload.length + 2;
  return [0xff, marker, (len >> 8) & 0xff, len & 0xff, ...payload];
};
const JPEG = new Uint8Array([
  0xff, 0xd8,
  ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
  ...seg(0xc0, [8, 0, 16, 0, 16, 1, 0x11, 0]),
  ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
  ...seg(0xda, [1, 0, 0, 0, 63, 0]),
  0x00, 0xff, 0xd9,
]);

function commande(orderId: string, productName: string, fulfillment?: Record<string, unknown>, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    orderId,
    productName,
    productVersionId: `pv-${orderId}`,
    offerVersion: 'ov-1',
    paymentMode: 'FULL_PREPAY',
    paidAt: T,
    sellerBasePrice: 7_500,
    ...(fulfillment === undefined ? {} : { fulfillment }),
    ...over,
  };
}

function lectures(commandes: readonly Record<string, unknown>[]): Route[] {
  return [
    (path) => (path === '/fulfillment/mine' ? { status: 200, json: { ok: true, orders: [...commandes] } } : null),
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
  ];
}
const repond = (chemin: string, status: number, json: Record<string, unknown>): Route =>
  (path) => (path === chemin ? { status, json } : null);

/**
 * The two props the screen reader is handed for the sentence `texte`: on the
 * node that says it, or on the nearest box around it that carries a role.
 */
function annonce(screen: Screen, texte: string): { role: unknown; live: unknown } {
  const porteurs = screen.tree.root.findAll(
    (n) => (n.type as unknown) === 'Text' && [n.props['children']].flat().join('') === texte,
  );
  expect(porteurs.length, `« ${texte} » is not on screen. On screen: ${JSON.stringify(screen.texts())}`).toBeGreaterThan(0);
  let n: ReactTestInstance | null = porteurs[0]!;
  while (n !== null && n.props['role'] === undefined) n = n.parent;
  return { role: n?.props['role'], live: n?.props['aria-live'] };
}
const ALERTE = { role: 'alert', live: 'assertive' };

// The page loads its « prêt » flow the first time a photo is chosen, as a
// browser fetches that file once: loaded here first, the real module, so each
// press settles on the screen rather than on the runner's first transform.
beforeAll(async () => {
  await import('../src/fournisseur/pret-flux');
});

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  desarmerSelecteur();
  armerManipulateur(null);
  desarmerLecture();
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('ANNONCE-1 — every warning on the supplier page is read out the moment it appears', () => {
  it('a wrong pickup code: « Code non confirmé. Ne remettez pas le colis. » is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([
      ...lectures([commande('ord-r1', 'Bazin', { acceptedAt: T, readyAt: T })]),
      repond('/fulfillment/ramassage/verify', 200, { ok: true, verdict: 'non_confirme' }),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.type('RAM-FAUX', t('ramassage.placeholder'));
    await screen.press(t('ramassage.verifier'));
    expect(annonce(screen, t('ramassage.non_confirme'))).toEqual(ALERTE);
    screen.unmount();
  });

  it('the code door: « Ouvrir » with nothing typed — « Tapez d’abord votre code. » is an alert', async () => {
    storage({});
    wire([]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press(t('fournisseur.code_ouvrir'));
    expect(annonce(screen, t('fournisseur.code_vide'))).toEqual(ALERTE);
    screen.unmount();
  });

  // REPONSE-PERDUE — an act with no answer is read again; when nothing changed, that is the warning.
  it('one order: the accept gets no answer and nothing changed — « rien n’a changé » is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([...lectures([commande('ord-a1', 'Pagne')]), repond('/fulfillment/accept', 503, { ok: false })]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press(t('fournisseur.etape_accepter'));
    await screen.settle();
    expect(annonce(screen, t('reponse.rien'))).toEqual(ALERTE);
    screen.unmount();
  });

  it('one order: the accept is not his — « L’acceptation n’a pas marché. Réessayez. » is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([...lectures([commande('ord-a1', 'Pagne')]), repond('/fulfillment/accept', 404, { ok: false, reason: 'not_yours_or_unknown' })]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press(t('fournisseur.etape_accepter'));
    expect(annonce(screen, t('fournisseur.accepter_echec'))).toEqual(ALERTE);
    screen.unmount();
  });

  it('one order: the refusal gets no answer and nothing changed — « rien n’a changé » is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([...lectures([commande('ord-a2', 'Pagne')]), repond('/fulfillment/refuse', 503, { ok: false })]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press(t('fournisseur.refus_action'));
    await screen.press(t('fournisseur.refus_oui'));
    await screen.settle();
    expect(annonce(screen, t('reponse.rien'))).toEqual(ALERTE);
    screen.unmount();
  });

  it('one order: the refusal is not his — « Le refus n’a pas marché. Réessayez. » is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([...lectures([commande('ord-a2', 'Pagne')]), repond('/fulfillment/refuse', 404, { ok: false, reason: 'not_yours_or_unknown' })]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press(t('fournisseur.refus_action'));
    await screen.press(t('fournisseur.refus_oui'));
    expect(annonce(screen, t('fournisseur.refus_echec'))).toEqual(ALERTE);
    screen.unmount();
  });

  it('one order: refused too late — « Le colis est déjà prêt… » is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([
      ...lectures([commande('ord-a3', 'Pagne', { acceptedAt: T })]),
      repond('/fulfillment/refuse', 409, { ok: false, reason: 'already_ready' }),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press(t('fournisseur.refus_action'));
    await screen.press(t('fournisseur.refus_oui'));
    expect(annonce(screen, t('fournisseur.refus_trop_tard'))).toEqual(ALERTE);
    screen.unmount();
  });

  it('one order: the photo cannot go — « La photo n’a pas pu partir. Réessayez. » is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([
      ...lectures([commande('ord-p1', 'Bazin', { acceptedAt: T })]),
      repond('/fulfillment/ready/challenge', 200, { ok: true, challenge: 'srch-00000000-0000-4000-8000-000000000001', expiresAt: '2026-12-20T08:10:00.000Z' }),
      repond('/fulfillment/media', 502, { error: 'media_indisponible' }),
    ]);
    armerSelecteur([{ uri: 'file:///DCIM/colis.jpg', mimeType: 'image/jpeg', fileName: 'colis.jpg' }]);
    armerManipulateur({ base64: bytesToBase64(JPEG), width: 16, height: 16 });
    armerLectureDataUri();
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press(t('fournisseur.pret_photo'));
    await screen.press(t('fournisseur.pret_envoyer'));
    expect(annonce(screen, t('fournisseur.pret_photo_echec'))).toEqual(ALERTE);
    screen.unmount();
  });
});

describe('ANNONCE-1 — the parcel card says its warnings the same way', () => {
  const colis = { packageId: 'pkg-annonce', orderIds: ['ord-c1', 'ord-c2'] };

  it('the parcel accept gets no answer and nothing changed — « rien n’a changé » is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([
      ...lectures([commande('ord-c1', 'Pagne', undefined, { colis }), commande('ord-c2', 'Sac', undefined, { colis })]),
      repond('/fulfillment/accept', 503, { ok: false }),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press(t('fournisseur.colis_accepter'));
    await screen.settle();
    expect(annonce(screen, t('reponse.rien'))).toEqual(ALERTE);
    screen.unmount();
  });

  it('the parcel accept is not his — its sentence is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([
      ...lectures([commande('ord-c1', 'Pagne', undefined, { colis }), commande('ord-c2', 'Sac', undefined, { colis })]),
      repond('/fulfillment/accept', 404, { ok: false, reason: 'not_yours_or_unknown' }),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press(t('fournisseur.colis_accepter'));
    await screen.settle();
    expect(annonce(screen, t('fournisseur.accepter_echec'))).toEqual(ALERTE);
    screen.unmount();
  });

  it('an article of the parcel refused too late — « Le colis est déjà prêt… » is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([
      ...lectures([commande('ord-c1', 'Pagne', { acceptedAt: T }, { colis }), commande('ord-c2', 'Sac', { acceptedAt: T }, { colis })]),
      repond('/fulfillment/refuse', 409, { ok: false, reason: 'already_ready' }),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    // one « Je ne peux pas fournir » per article: the first
    await screen.press(t('fournisseur.refus_action'), 0);
    await screen.press(t('fournisseur.refus_oui'));
    expect(annonce(screen, t('fournisseur.refus_trop_tard'))).toEqual(ALERTE);
    screen.unmount();
  });

  it('the parcel photo cannot go — « La photo n’a pas pu partir. Réessayez. » is an alert', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire([
      ...lectures([commande('ord-c1', 'Pagne', { acceptedAt: T }, { colis }), commande('ord-c2', 'Sac', { acceptedAt: T }, { colis })]),
      repond('/fulfillment/ready/challenge', 200, { ok: true, challenge: 'srch-00000000-0000-4000-8000-000000000002', expiresAt: '2026-12-20T08:10:00.000Z' }),
      repond('/fulfillment/media', 502, { error: 'media_indisponible' }),
    ]);
    armerSelecteur([{ uri: 'file:///DCIM/colis.jpg', mimeType: 'image/jpeg', fileName: 'colis.jpg' }]);
    armerManipulateur({ base64: bytesToBase64(JPEG), width: 16, height: 16 });
    armerLectureDataUri();
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press(t('fournisseur.colis_photo'));
    await screen.press(t('fournisseur.pret_envoyer'));
    expect(annonce(screen, t('fournisseur.pret_photo_echec'))).toEqual(ALERTE);
    screen.unmount();
  });
});
