import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Wire } from './rendu';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { SCommandesReel } from '../src/commandes/screen';
import { bytesToBase64 } from '../src/studio/normalization';

// The supplier page loads its « prêt » flow the first time a photo is chosen
// (src/fournisseur/pret-flux.ts), as a browser fetches that file once. It is
// loaded here first, the real module, so each press below settles on the
// screen rather than on the test runner's first transform of that file. The
// cold load itself is walked in rendu-fournisseur-flux-pret.test.tsx.
beforeAll(async () => {
  await import('../src/fournisseur/pret-flux');
});

/**
 * ═══ RENDU-RÉEL — AN ACT WHOSE MESSAGES WERE NOT SAVED IS SAID, AND PRESSED AGAIN ═══
 *
 * « Accepter la commande », « Envoyer la preuve », « Je ne peux pas fournir »
 * and the founder's « Annuler et rembourser » each leave a message for
 * another app. The book writes the act and its messages together; when that
 * write fails it keeps nothing of the act and answers 503
 * `{ ok: false, reason: 'not_saved' }` (services/offer-service/test/
 * fils-ecriture.test.ts drives that answer out of the real book). Each walk
 * here meets that answer once, on the real screen, and asks the four
 * questions: the tree survives the tap · the failure is SAID and the act
 * stays pressable (the photo kept, for « prêt ») · the next press is WIRED
 * and the book takes it · the person reaches the next step.
 *
 * Only native and host boundaries are doubled: `fetch`, the browser storage,
 * the OS photo sheet, the image pipeline and the file reader. The stand-in
 * answers are the real doors' (offer-service fulfillment-do.ts): a not-saved
 * act leaves the book as it was — no mark, the readiness code still live —
 * so the next press is a fresh act, answered as the first one would have been.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const CODE = 'FOURN-FILS-1';
const T = '2026-12-02T08:00:00.000Z';
const NON_SAUVE = { status: 503, json: { ok: false, reason: 'not_saved' } };

/** A small clean JPEG the app's own privacy strip accepts. */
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
  0x12, 0x34, 0x56,
  0xff, 0xd9,
]);

interface Article {
  orderId: string;
  productName: string;
  productVersionId: string;
  fulfillment: { acceptedAt?: string; readyAt?: string; refusedAt?: string };
}

/**
 * His book and the photo store, as the real doors answer. `nonSauves` names
 * the acts whose next write fails ONCE (`accept:<id>`, `ready:<id>`,
 * `refuse:<id>`): checked as the real door checks, then 503 not_saved with
 * nothing kept.
 */
function livre(articles: Article[], nonSauves: Set<string>): { routes: Route[]; defis: Map<string, string> } {
  const defis = new Map<string, string>();
  let n = 0;
  let photos = 0;
  const trouver = (body: Record<string, unknown> | null | undefined) => articles.find((a) => a.orderId === body?.['orderId']);
  const routes: Route[] = [
    (path) =>
      path === '/fulfillment/mine'
        ? {
            status: 200,
            json: {
              ok: true,
              orders: articles.map((a) => ({
                orderId: a.orderId, productName: a.productName, productVersionId: a.productVersionId, offerVersion: 'ov-1',
                paymentMode: 'FULL_PREPAY', paidAt: T, zoneTo: 'Gounghin', sellerBasePrice: 8_000,
                ...(Object.keys(a.fulfillment).length > 0 ? { fulfillment: { ...a.fulfillment } } : {}),
              })),
            },
          }
        : null,
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    (path, body) => {
      if (path !== '/fulfillment/accept') return null;
      const a = trouver(body);
      if (a === undefined) return { status: 404, json: { ok: false, reason: 'unknown_order' } };
      if (a.fulfillment.acceptedAt !== undefined) return { status: 200, json: { ok: true, status: 'already_accepted', acceptedAt: a.fulfillment.acceptedAt } };
      if (nonSauves.delete(`accept:${a.orderId}`)) return NON_SAUVE;
      a.fulfillment.acceptedAt = '2026-12-02T08:01:00.000Z';
      return { status: 200, json: { ok: true, status: 'accepted', acceptedAt: a.fulfillment.acceptedAt } };
    },
    (path, body) => {
      if (path !== '/fulfillment/ready/challenge') return null;
      const a = trouver(body);
      if (a?.fulfillment.readyAt !== undefined) return { status: 409, json: { ok: false, reason: 'already_ready' } };
      n += 1;
      const challenge = `srch-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      defis.set(String(body?.['orderId']), challenge);
      return { status: 200, json: { ok: true, challenge, expiresAt: '2026-12-02T08:10:00.000Z' } };
    },
    (path, _b, _s, headers) => {
      if (path !== '/fulfillment/media') return null;
      if (headers['authorization'] !== `Bearer ${CODE}`) return { status: 401, json: { ok: false, reason: 'unauthorized' } };
      photos += 1;
      return { status: 201, json: { ref: `media/0f8fad5b-d9cb-469f-a165-${String(photos).padStart(12, '0')}`, contentType: 'image/jpeg', width: 16, height: 16, byteLength: JPEG.length } };
    },
    (path, body) => {
      if (path !== '/fulfillment/ready') return null;
      const a = trouver(body);
      if (a === undefined) return { status: 404, json: { ok: false, reason: 'unknown_order' } };
      if (a.fulfillment.readyAt !== undefined) return { status: 409, json: { ok: false, reason: 'already_ready' } };
      if (defis.get(a.orderId) !== body?.['readinessChallenge']) return { status: 409, json: { ok: false, reason: 'challenge_missing_or_mismatched' } };
      const ref = String((body?.['photoRef'] as { ref?: unknown } | undefined)?.ref);
      if (!/^media\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ref)) {
        return { status: 400, json: { ok: false, reason: 'photo_not_uploaded' } };
      }
      // Not saved: the readiness code stays live, nothing is marked.
      if (nonSauves.delete(`ready:${a.orderId}`)) return NON_SAUVE;
      a.fulfillment.readyAt = '2026-12-02T08:02:00.000Z';
      return { status: 200, json: { ok: true, status: 'ready', confirmedAt: a.fulfillment.readyAt } };
    },
    (path, body) => {
      if (path !== '/fulfillment/refuse') return null;
      const a = trouver(body);
      if (a === undefined) return { status: 404, json: { ok: false, reason: 'unknown_order' } };
      if (a.fulfillment.readyAt !== undefined) return { status: 409, json: { ok: false, reason: 'already_ready' } };
      if (a.fulfillment.refusedAt !== undefined) return { status: 200, json: { ok: true, status: 'already_refused', refusedAt: a.fulfillment.refusedAt } };
      if (nonSauves.delete(`refuse:${a.orderId}`)) return NON_SAUVE;
      a.fulfillment.refusedAt = '2026-12-02T08:03:00.000Z';
      return { status: 200, json: { ok: true, status: 'refused', refusedAt: a.fulfillment.refusedAt } };
    },
  ];
  return { routes, defis };
}

const appels = (w: Wire, path: string) => w.calls.filter((c) => c.path === path);

beforeEach(() => {
  wiredEnv();
  armerSelecteur([{ uri: 'file:///DCIM/colis.jpg', mimeType: 'image/jpeg', fileName: 'colis.jpg' }]);
  armerManipulateur({ base64: bytesToBase64(JPEG), width: 16, height: 16 });
  armerLectureDataUri();
});

afterEach(() => {
  desarmerSelecteur();
  armerManipulateur(null);
  desarmerLecture();
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('the supplier: an act whose messages were not saved is said, and the next press does it', () => {
  // REPONSE-PERDUE — not saved reaches his page as no answer: his list, read again, holds nothing new, and that is said.
  it('« Accepter la commande » not saved: « Pas de réponse, et rien n\'a changé », the button stays; the next press accepts and he reaches the photo step', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    const articles: Article[] = [{ orderId: 'ord-fils-acc', productName: 'Bazin', productVersionId: 'pv-bazin', fulfillment: {} }];
    const w = wire(livre(articles, new Set(['accept:ord-fils-acc'])).routes);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.settle();
    await screen.laisserPoser();
    expect(screen.canPress('Accepter la commande'), `no accept. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.press('Accepter la commande');
    await screen.settle();
    expect(appels(w, '/fulfillment/accept'), 'the tap reached the book').toHaveLength(1);
    expect(screen.shows("Pas de réponse, et rien n'a changé. Vous pouvez réessayer."), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(articles[0]!.fulfillment.acceptedAt, 'nothing of the act was kept').toBeUndefined();
    await screen.laisserPoser();
    expect(screen.canPress('Accepter la commande'), 'no way to try again').toBe(true);

    await screen.press('Accepter la commande');
    await screen.settle();
    const envois = appels(w, '/fulfillment/accept');
    expect(envois, 'the second press was never sent').toHaveLength(2);
    expect(envois[1]!.body).toEqual({ orderId: 'ord-fils-acc' });
    expect(envois[1]!.headers['authorization']).toBe(`Bearer ${CODE}`);
    expect(articles[0]!.fulfillment.acceptedAt, 'the book took the second press').toBeDefined();
    await screen.laisserPoser();
    expect(screen.canPress('Choisir la photo du colis'), `he never reached the photo step. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Accepter la commande')).toBe(false);
    expect(screen.shows('Pas de réponse')).toBe(false);
    screen.unmount();
  });

  it('« Envoyer la preuve » not saved: « L\'envoi n\'a pas marché. Réessayez. », the photo kept; the next press sends « prêt » under a fresh code and the card says « Prêt, preuve reçue »', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    const articles: Article[] = [{ orderId: 'ord-fils-pret', productName: 'Pagne', productVersionId: 'pv-pagne', fulfillment: { acceptedAt: T } }];
    const b = livre(articles, new Set(['ready:ord-fils-pret']));
    const w = wire(b.routes);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    expect(screen.canPress('Envoyer la preuve')).toBe(true);

    await screen.press('Envoyer la preuve');
    await screen.settle();
    expect(appels(w, '/fulfillment/ready'), '« prêt » was never sent').toHaveLength(1);
    expect(screen.shows("L'envoi n'a pas marché. Réessayez."), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(articles[0]!.fulfillment.readyAt, 'nothing of the act was kept').toBeUndefined();
    expect(screen.images().some((u) => u.startsWith('data:image/jpeg;base64,')), 'the photo was dropped').toBe(true);
    await screen.laisserPoser();
    expect(screen.canPress('Envoyer la preuve'), 'no way to try again').toBe(true);

    await screen.press('Envoyer la preuve');
    await screen.settle();
    const prets = appels(w, '/fulfillment/ready');
    expect(prets, 'the second press was never sent').toHaveLength(2);
    expect(appels(w, '/fulfillment/ready/challenge'), 'a fresh code for the second press').toHaveLength(2);
    expect(prets[1]!.body).toMatchObject({ orderId: 'ord-fils-pret', readinessChallenge: b.defis.get('ord-fils-pret'), qty: 1, variant: 'pv-pagne', availableConfirmed: true });
    expect(articles[0]!.fulfillment.readyAt, 'the book took the second press').toBeDefined();
    expect(screen.shows('Prêt, preuve reçue'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.laisserPoser();
    expect(screen.canPress('Envoyer la preuve')).toBe(false);
    screen.unmount();
  });

  it('« Je ne peux pas fournir » not saved: « Pas de réponse, et rien n\'a changé », the button stays; the next refusal is taken and the archive says so', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    const articles: Article[] = [{ orderId: 'ord-fils-ref', productName: 'Pagne wax', productVersionId: 'pv-wax', fulfillment: {} }];
    const w = wire(livre(articles, new Set(['refuse:ord-fils-ref'])).routes);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.settle();
    await screen.press('Je ne peux pas fournir');
    await screen.press('Oui, refuser la commande');
    await screen.settle();
    expect(appels(w, '/fulfillment/refuse')).toHaveLength(1);
    expect(screen.shows("Pas de réponse, et rien n'a changé. Vous pouvez réessayer."), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(articles[0]!.fulfillment.refusedAt, 'nothing of the act was kept').toBeUndefined();
    await screen.laisserPoser();
    expect(screen.canPress('Je ne peux pas fournir'), 'no way to try again').toBe(true);

    await screen.press('Je ne peux pas fournir');
    await screen.press('Oui, refuser la commande');
    await screen.settle();
    expect(appels(w, '/fulfillment/refuse'), 'the second refusal was never sent').toHaveLength(2);
    expect(articles[0]!.fulfillment.refusedAt, 'the book took the second refusal').toBeDefined();
    expect(screen.canPress('Accepter la commande')).toBe(false);
    expect(screen.shows('Rien à préparer')).toBe(true);
    await screen.press('Historique');
    await screen.settle();
    expect(screen.shows('Vous avez refusé cette commande'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});

describe('the founder: « Annuler et rembourser » not saved is said, and the next press cancels', () => {
  const OPS_KEY_SLOT = 'boutik.operateur.cle';
  const ATTENTE = {
    orderId: 'ord-fils-ann',
    productVersionId: 'pv-ann',
    productName: 'Bazin riche',
    productPhotoRef: '',
    offerVersion: 'ov-1',
    paymentMode: 'FULL_PREPAY',
    paidAt: '2026-12-02T07:00:00.000Z',
    zoneTo: 'Gounghin',
    sellerBasePrice: 9_000,
    supplierId: 'sup-1',
    supplierResolved: true,
    registeredAt: '2026-12-02T07:00:01.000Z',
  };

  // REPONSE-PERDUE — the answer was lost and the book, read again, holds nothing: said so, never « n'a pas abouti ».
  it('« Pas de réponse, et rien n\'a changé », the button stays; the next press is taken and the order moves to Incidents as his act', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops' });
    let restants = 1;
    let annulee = false;
    const fil = wire([
      (path, body, _s, headers) => {
        if (path !== '/fulfillment/order/annuler') return null;
        if (headers['authorization'] !== 'Bearer cle-ops') return { status: 401, json: { error: 'unauthorized' } };
        if (JSON.stringify(body) !== JSON.stringify({ orderId: ATTENTE.orderId })) return { status: 400, json: { ok: false, reason: 'malformed' } };
        if (annulee) return { status: 200, json: { ok: true, status: 'already_refused', refusedAt: '2026-12-02T08:00:00.000Z' } };
        if (restants > 0) {
          restants -= 1;
          return NON_SAUVE;
        }
        annulee = true;
        return { status: 200, json: { ok: true, status: 'annulee', refusedAt: '2026-12-02T08:00:00.000Z' } };
      },
      (path) =>
        path === '/fulfillment/orders'
          ? { status: 200, json: { ok: true, orders: [annulee ? { ...ATTENTE, fulfillment: { refusedAt: '2026-12-02T08:00:00.000Z', refusPar: 'fondateur' } } : ATTENTE] } }
          : null,
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Bazin riche');
    await screen.press('Annuler et rembourser');
    await screen.press('Oui, annuler et rembourser');
    await screen.settle();
    expect(fil.calls.filter((c) => c.path === '/fulfillment/order/annuler')).toHaveLength(1);
    expect(screen.shows("Pas de réponse, et rien n'a changé. Vous pouvez réessayer."), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(annulee, 'nothing of the act was kept').toBe(false);
    expect(screen.canPress('Annuler et rembourser'), 'no way to try again').toBe(true);

    await screen.press('Annuler et rembourser');
    await screen.press('Oui, annuler et rembourser');
    await screen.settle();
    expect(fil.calls.filter((c) => c.path === '/fulfillment/order/annuler'), 'the second press was never sent').toHaveLength(2);
    expect(annulee, 'the book took the second press').toBe(true);
    // Its own page says it at once (BOUTIK-R2 phase 3a)…
    expect(screen.texts()).toContain('Vous avez annulé cette commande. La cliente sera remboursée.');
    await screen.press('Retour');
    await screen.press('À accepter');
    expect(screen.shows('Bazin riche'), 'a cancelled order still waits to be prepared').toBe(false);
    // …and Incidents holds it.
    await screen.press('Incidents');
    expect(screen.shows('Bazin riche')).toBe(true);
    expect(screen.texts()).toContain('Vous avez annulé cette commande. La cliente sera remboursée.');
    screen.unmount();
  });
});
