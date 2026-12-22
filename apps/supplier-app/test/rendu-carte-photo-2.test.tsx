import React from 'react';
import { createRequire } from 'node:module';
import { act } from 'react-test-renderer';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { armerSelecteur, cheminResolu, desarmerSelecteur, type ChoixDuSelecteur } from './doubles/expo-image-picker';
import { armerManipulateur, journalManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { installerHistorique, retirerHistorique } from './doubles/historique';
import { CryptoDigestAlgorithm, digest } from './doubles/expo-crypto';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { hexOfDigest } from '../src/supply/media-wire';
import { bytesToBase64, stripJpegMetadata } from '../src/studio/normalization';

// The « prêt » flow loads on the first photo (src/fournisseur/pret-flux.ts);
// loaded here first, the real module, as rendu-fournisseur-preuve does.
beforeAll(async () => {
  await import('../src/fournisseur/pret-flux');
});

/**
 * ═══ RENDU-RÉEL — CARTE-PHOTO-2: THE CARD KEEPS THE PHOTO IT IS ABOUT ═══
 *
 * A photo takes a moment to come in after he picks it: the browser reads the
 * file, the page makes the clean copy. The page stays live under his thumb
 * all that time. So:
 *
 * · he picks another photo and, while it is still coming in, sends the one in
 *   his hand: the card says it is sending, and the late photo never takes the
 *   place of the one on its way;
 * · he taps twice and the first photo is the slower one: when it comes in,
 *   the newer one stays on the card and is the one that leaves;
 * · a send that failed and kept his photo is a layer like the photo he picked:
 *   the phone's Back puts it down, and the page stays.
 *
 * Only native and host boundaries are doubled: `fetch`, the browser storage
 * and history, the OS photo sheet, the image library and the file reader. The
 * sheet is made SLOW here and nothing else: it hands back what the person
 * chose, only later — the web picker reading the file after its sheet closed.
 * Nothing here claims how anything looks.
 */

const CODE = 'FOURN-CARTE-2';
const T = '2026-12-01T08:00:00.000Z';

const seg = (marker: number, payload: number[]): number[] => {
  const len = payload.length + 2;
  return [0xff, marker, (len >> 8) & 0xff, len & 0xff, ...payload];
};
/** A small clean JPEG the app's own strip accepts; `scan` tells two photos apart. */
const jpeg = (scan: number[]): Uint8Array =>
  new Uint8Array([
    0xff, 0xd8,
    ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
    ...seg(0xc0, [8, 0, 16, 0, 16, 1, 0x11, 0]),
    ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
    ...seg(0xda, [1, 0, 0, 0, 63, 0]),
    ...scan,
    0xff, 0xd9,
  ]);
const SAC_1 = jpeg([0x12, 0x34, 0x56]);
const SAC_2 = jpeg([0x65, 0x43, 0x21]);
/** What the card shows for a photo: the app's own clean copy of its bytes. */
const apercu = (j: Uint8Array): string => `data:image/jpeg;base64,${bytesToBase64(stripJpegMetadata(j))}`;
const armer = (j: Uint8Array): void => armerManipulateur({ base64: bytesToBase64(j), width: 16, height: 16 });

const FICHIER_1: ChoixDuSelecteur = { uri: 'file:///DCIM/sac-1.jpg', mimeType: 'image/jpeg', fileName: 'sac-1.jpg' };
const FICHIER_2: ChoixDuSelecteur = { uri: 'file:///DCIM/sac-2.jpg', mimeType: 'image/jpeg', fileName: 'sac-2.jpg' };

async function empreinte(uri: string): Promise<string> {
  const bytes = new Uint8Array(Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64'));
  return hexOfDigest(await digest(CryptoDigestAlgorithm.SHA256, bytes));
}

interface Article { orderId: string; productName: string; productVersionId: string; fulfillment: { acceptedAt?: string; readyAt?: string } }

/** The book and the photo door, in the real doors' shapes (as rendu-fournisseur-preuve). */
function livre(articles: Article[], photo: 'recue' | 'indisponible'): Route[] {
  let n = 0;
  return [
    (path) =>
      path === '/fulfillment/mine'
        ? {
            status: 200,
            json: {
              ok: true,
              orders: articles.map((a) => ({
                orderId: a.orderId, productName: a.productName, productVersionId: a.productVersionId, offerVersion: 'ov-1',
                paymentMode: 'FULL_PREPAY', paidAt: T, sellerBasePrice: 8_000, fulfillment: { ...a.fulfillment },
              })),
            },
          }
        : null,
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    (path) => {
      if (path !== '/fulfillment/ready/challenge') return null;
      n += 1;
      return { status: 200, json: { ok: true, challenge: `srch-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, expiresAt: '2026-12-01T08:10:00.000Z' } };
    },
    (path, _b, _s, headers) => {
      if (path !== '/fulfillment/media') return null;
      if (headers['authorization'] !== `Bearer ${CODE}`) return { status: 401, json: { ok: false, reason: 'unauthorized' } };
      // the order service's own answer when the photo service is out of reach
      if (photo === 'indisponible') return { status: 502, json: { error: 'media_indisponible' } };
      return { status: 201, json: { ref: 'media/0f8fad5b-d9cb-469f-a165-000000000001', contentType: 'image/jpeg', width: 16, height: 16, byteLength: SAC_1.length } };
    },
    (path, body) => {
      if (path !== '/fulfillment/ready') return null;
      const a = articles.find((x) => x.orderId === body?.['orderId']);
      if (a === undefined) return null;
      a.fulfillment.readyAt = '2026-12-01T08:02:00.000Z';
      return { status: 200, json: { ok: true, status: 'ready', confirmedAt: a.fulfillment.readyAt } };
    },
  ];
}

type Feuille = { launchImageLibraryAsync: (o: { selectionLimit?: number }) => Promise<unknown> };
/** The OS sheet stand-in, where the app's `require('expo-image-picker')` finds it. */
const feuille = (): Feuille => (createRequire(import.meta.url).cache[cheminResolu]!.exports as Feuille);
const ouvrirAvant = feuille().launchImageLibraryAsync;

/** The NEXT opening of the sheet hands back `choix` only when `lacher()` is
 *  called: the browser still reading the file, the page live meanwhile. */
function feuilleLente(choix: ChoixDuSelecteur): { lacher: () => void } {
  const stand = feuille();
  let lacher!: () => void;
  const tenue = new Promise<void>((r) => {
    lacher = r;
  });
  stand.launchImageLibraryAsync = async () => {
    stand.launchImageLibraryAsync = ouvrirAvant;
    await tenue;
    return { canceled: false, assets: [choix] };
  };
  return { lacher };
}

/** The photo's upload stays on the line until `lacher()`: a send in flight. */
function envoiLent(): { lacher: () => void } {
  const passe = globalThis.fetch;
  let lacher!: () => void;
  const tenue = new Promise<void>((r) => {
    lacher = r;
  });
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    if (String(input).endsWith('/fulfillment/media')) await tenue;
    return passe(input, init);
  }) as typeof fetch;
  return { lacher };
}

/** Wait as he would, a little at a time, for something the page does by itself. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** A photo that came in late has finished being made: its save ran, then a beat for the rest. */
async function photoFaite(screen: Screen): Promise<void> {
  await attendre(screen, () => journalManipulateur().some(([verbe]) => verbe === 'saveAsync'), 'the late photo being made');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
  await screen.settle();
}

const pret = (w: Wire): Record<string, unknown> | null | undefined => w.calls.find((c) => c.path === '/fulfillment/ready')?.body;

beforeEach(() => {
  wiredEnv();
  storage({ 'boutik.fournisseur.code': CODE });
  armerSelecteur([FICHIER_1]);
  armer(SAC_1);
  armerLectureDataUri();
});

afterEach(() => {
  feuille().launchImageLibraryAsync = ouvrirAvant;
  desarmerSelecteur();
  armerManipulateur(null);
  desarmerLecture();
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('CARTE-PHOTO-2 — a photo still coming in never takes the place of the one on the card', () => {
  it('he picks another photo and sends the one in his hand while it comes in: the card keeps saying it is sending, and the late photo never shows', async () => {
    const articles: Article[] = [{ orderId: 'ord-k1', productName: 'Bazin', productVersionId: 'pv-bazin', fulfillment: { acceptedAt: T } }];
    const w = wire(livre(articles, 'recue'));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    expect(screen.images(), 'the first photo is in his hand').toContain(apercu(SAC_1));

    // he picks another; the browser is still reading it…
    const sac2 = feuilleLente(FICHIER_2);
    armer(SAC_2);
    await screen.press('Choisir une autre photo');
    // …and he sends the one on the card
    const envoi = envoiLent();
    await screen.press('Envoyer la preuve');
    expect(screen.shows('Envoi de la preuve…'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    sac2.lacher();
    await photoFaite(screen);
    expect(screen.shows('Envoi de la preuve…'), `the late photo took the card while the first one was on its way. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Envoyer la preuve'), 'a send button over a send in flight').toBe(false);
    expect(screen.images(), 'the late photo is shown while another one leaves').not.toContain(apercu(SAC_2));

    envoi.lacher();
    await attendre(screen, () => screen.shows('Prêt, preuve reçue'), '« Prêt, preuve reçue »');
    expect((pret(w)?.['photoRef'] as { sha256?: string } | undefined)?.sha256, 'the proof names the photo he sent').toBe(await empreinte(apercu(SAC_1)));
    expect(screen.images(), 'the late photo surfaced after the send').not.toContain(apercu(SAC_2));
    await screen.laisserPoser();
    expect(screen.canPress('Envoyer la preuve'), 'the proof is in: nothing left to send').toBe(false);
    screen.unmount();
  });

  it('he taps twice and the first photo is the slower one: when it comes in, the newer photo stays and is the one that leaves', async () => {
    const articles: Article[] = [{ orderId: 'ord-k2', productName: 'Pagne', productVersionId: 'pv-pagne', fulfillment: { acceptedAt: T } }];
    const w = wire(livre(articles, 'recue'));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');

    const sac1 = feuilleLente(FICHIER_1);
    await screen.press('Choisir la photo du colis');
    // nothing seems to happen: he taps again and picks the other one
    armerSelecteur([FICHIER_2]);
    armer(SAC_2);
    await screen.press('Choisir la photo du colis');
    await attendre(screen, () => screen.images().includes(apercu(SAC_2)), 'the second photo on the card');

    // the first one comes in only now
    armer(SAC_1);
    sac1.lacher();
    await photoFaite(screen);
    expect(screen.images(), `the older photo landed over the newer one. On screen: ${JSON.stringify(screen.images().map((u) => u.slice(0, 40)))}`).not.toContain(apercu(SAC_1));
    expect(screen.images(), 'the newer photo left the card').toContain(apercu(SAC_2));

    await screen.press('Envoyer la preuve');
    await attendre(screen, () => screen.shows('Prêt, preuve reçue'), '« Prêt, preuve reçue »');
    expect((pret(w)?.['photoRef'] as { sha256?: string } | undefined)?.sha256, 'the proof names the newer photo').toBe(await empreinte(apercu(SAC_2)));
    screen.unmount();
  });
});

describe('CARTE-PHOTO-2 — after a send another tap can cure, the phone\'s Back puts the kept photo down', () => {
  afterEach(() => retirerHistorique());

  it('the photo did not leave, the card keeps it with « Réessayez »; Back puts it down and the page stays', async () => {
    const nav = installerHistorique();
    const articles: Article[] = [{ orderId: 'ord-k3', productName: 'Sandales', productVersionId: 'pv-sandales', fulfillment: { acceptedAt: T } }];
    const w = wire(livre(articles, 'indisponible'));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    await screen.press('Envoyer la preuve');
    await attendre(screen, () => screen.shows("La photo n'a pas pu partir. Réessayez."), 'the refusal on his card');
    await screen.laisserPoser();
    expect(screen.canPress('Envoyer la preuve'), 'the kept photo is ready for another try').toBe(true);
    expect(w.calls.some((c) => c.path === '/fulfillment/ready'), 'nothing was readied').toBe(false);

    nav.retour();
    await screen.settle();
    await screen.settle();
    expect(nav.sorties, 'Back left the page with his photo').toBe(0);
    expect(screen.shows('Envoyer la preuve'), 'Back did not put the kept photo down').toBe(false);
    expect(screen.shows("La photo n'a pas pu partir. Réessayez."), 'the refusal stayed over a card with no photo').toBe(false);
    expect(screen.canPress('Choisir la photo du colis'), 'choosing the photo is the card\'s act again').toBe(true);
    expect(nav.traverseesMultiples).toBe(0);

    // nothing else was left on the history: the next Back is the browser's own
    nav.retour();
    await screen.settle();
    expect(nav.sorties).toBe(1);
    screen.unmount();
  });
});
