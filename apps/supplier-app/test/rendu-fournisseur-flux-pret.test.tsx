import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { armerSelecteur, desarmerSelecteur, ouvertures } from './doubles/expo-image-picker';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { bytesToBase64 } from '../src/studio/normalization';

/**
 * ═══ RENDU-RÉEL — THE « PRÊT » FLOW LOADS WHEN FIRST NEEDED ═══
 *
 * The supplier page keeps its first load small: what follows the photo choice
 * (the image pipeline, the upload, the parcel loop) is its own file, fetched
 * the first time a photo is chosen. The photo sheet opens inside the tap,
 * before that file is asked for. Two walks:
 *   · nothing stood in for the load: the real file loads cold (it is the first
 *     walk here and nothing in this file loads it first) and she reaches
 *     « Prêt, preuve reçue »;
 *   · the file does not arrive: her card says the part could not open and
 *     offers « Recharger la page » (RECHARGER-1: after a release the old file
 *     is gone for good), nothing is sent, and « Réessayer » gets through to
 *     « Prêt, preuve reçue ».
 *
 * ═══ BOUNDS OF THE ONE IMPORT DOUBLE (coordinator's ruling) ═══
 *
 * · It ONLY makes the load fail. Its factory throws the error a browser gives
 *   when a lazily loaded file cannot be fetched; it never returns a module, so
 *   no app code is replaced by a stand-in.
 * · It is set in one walk only, for one tap, and removed before the next
 *   tap, which loads the real file.
 * · Everything else is the harness's usual boundary: `fetch`, the browser
 *   storage, the OS photo sheet, the image pipeline and the file reader.
 * · APPEARANCE: nothing.
 */

const CODE = 'FOURN-FLUX-1';
const T = '2026-12-08T08:00:00.000Z';
const FLUX = '../src/fournisseur/pret-flux';
/** RECHARGER-1 — what a part that did not come says (the shared « partie absente » card). */
const PARTIE_ABSENTE = "Cette partie n'a pas pu s'ouvrir. Une nouvelle version est peut-être arrivée : rechargez la page.";

const seg = (marker: number, payload: number[]): number[] => {
  const len = payload.length + 2;
  return [0xff, marker, (len >> 8) & 0xff, len & 0xff, ...payload];
};
/** A small clean JPEG the app's own privacy strip accepts. */
const JPEG = new Uint8Array([
  0xff, 0xd8,
  ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
  ...seg(0xc0, [8, 0, 16, 0, 16, 1, 0x11, 0]),
  ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
  ...seg(0xda, [1, 0, 0, 0, 63, 0]),
  0x12, 0x34, 0x56,
  0xff, 0xd9,
]);

/** One accepted order, answered as the real doors answer it; « prêt » marks it ready for the next read. */
function livre(): { routes: Route[]; photos: string[] } {
  const photos: string[] = [];
  let readyAt: string | undefined;
  let defi: string | null = null;
  const routes: Route[] = [
    (path) =>
      path === '/fulfillment/mine'
        ? {
            status: 200,
            json: {
              ok: true,
              orders: [{
                orderId: 'ord-f1', productName: 'Bazin', productVersionId: 'pv-bazin', offerVersion: 'ov-1',
                paymentMode: 'FULL_PREPAY', paidAt: T, sellerBasePrice: 8_000,
                fulfillment: { acceptedAt: T, ...(readyAt !== undefined ? { readyAt } : {}) },
              }],
            },
          }
        : null,
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    (path) => {
      if (path !== '/fulfillment/ready/challenge') return null;
      defi = `srch-00000000-0000-4000-8000-${String(photos.length + 1).padStart(12, '0')}`;
      return { status: 200, json: { ok: true, challenge: defi, expiresAt: '2026-12-08T08:10:00.000Z' } };
    },
    (path, _b, _s, headers) => {
      if (path !== '/fulfillment/media') return null;
      if (headers['authorization'] !== `Bearer ${CODE}`) return { status: 401, json: { ok: false, reason: 'unauthorized' } };
      const ref = `media/0f8fad5b-d9cb-469f-a165-${String(photos.length + 1).padStart(12, '0')}`;
      photos.push(ref);
      return { status: 201, json: { ref, contentType: 'image/jpeg', width: 16, height: 16, byteLength: JPEG.length } };
    },
    (path, body) => {
      if (path !== '/fulfillment/ready') return null;
      if (body?.['readinessChallenge'] !== defi || body?.['orderId'] !== 'ord-f1') {
        return { status: 409, json: { ok: false, reason: 'challenge_missing_or_mismatched' } };
      }
      readyAt = '2026-12-08T08:02:00.000Z';
      return { status: 200, json: { ok: true, status: 'ready', confirmedAt: readyAt } };
    },
  ];
  return { routes, photos };
}

/** Real time passes while a file loads; the harness's settle flushes promises only. */
async function attendre(screen: Screen, ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i += 1) {
    await new Promise((r) => setTimeout(r, 10));
    await screen.settle();
  }
}

beforeEach(() => {
  wiredEnv();
  storage({ 'boutik.fournisseur.code': CODE });
  armerSelecteur([{ uri: 'file:///DCIM/colis.jpg', mimeType: 'image/jpeg', fileName: 'colis.jpg' }]);
  armerManipulateur({ base64: bytesToBase64(JPEG), width: 16, height: 16 });
  armerLectureDataUri();
});

afterEach(() => {
  vi.doUnmock(FLUX);
  desarmerSelecteur();
  armerManipulateur(null);
  desarmerLecture();
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { location?: unknown }).location;
});

describe('the « prêt » flow is its own file, loaded when first needed', () => {
  // First in this file: nothing has loaded the flow yet, so this load is cold.
  it('nothing stood in for the load: the real file loads cold after the sheet opens, and she reaches « Prêt, preuve reçue »', async () => {
    const b = livre();
    const w = wire(b.routes);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    expect(ouvertures, 'the sheet did not open inside the tap').toHaveLength(1);
    await attendre(screen, () => screen.canPress('Envoyer la preuve'));
    expect(screen.canPress('Envoyer la preuve'), `the flow never loaded. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.press('Envoyer la preuve');
    await attendre(screen, () => screen.shows('Prêt, preuve reçue'));
    expect(screen.shows('Prêt, preuve reçue'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    const pret = w.calls.find((c) => c.path === '/fulfillment/ready');
    expect(pret?.headers['authorization']).toBe(`Bearer ${CODE}`);
    expect(pret?.body).toMatchObject({ orderId: 'ord-f1', photoRef: { ref: b.photos[0], mimeType: 'image/jpeg' }, availableConfirmed: true });
    screen.unmount();
  });

  it('the file does not arrive: the sheet still opened in her tap, her card says the part could not open and offers « Recharger la page », nothing is sent; « Réessayer » loads it and she reaches « Prêt, preuve reçue »', async () => {
    // RECHARGER-1 — the page's own reload, stood in where a browser has it.
    const rechargements: number[] = [];
    (globalThis as { location?: unknown }).location = { reload: () => rechargements.push(1) };
    vi.doMock(FLUX, () => {
      throw new TypeError('Failed to fetch dynamically imported module');
    });
    const b = livre();
    const w = wire(b.routes);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    await attendre(screen, () => screen.shows(PARTIE_ABSENTE));

    expect(ouvertures, 'the sheet did not open inside the tap').toHaveLength(1);
    expect(screen.shows(PARTIE_ABSENTE), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Envoyer la preuve'), 'a send was offered with no flow to send it').toBe(false);
    expect(w.calls.some((c) => c.path === '/fulfillment/media' || c.path === '/fulfillment/ready'), 'something was sent').toBe(false);
    // After a release the old file is gone for good: reloading the page is what helps.
    await screen.press('Recharger la page');
    expect(rechargements, '« Recharger la page » did not reload the page').toHaveLength(1);

    // The way out for a network that only blinked: « Réessayer », still there and pressable.
    vi.doUnmock(FLUX);
    await screen.press('Réessayer');
    await attendre(screen, () => screen.canPress('Envoyer la preuve'));
    expect(ouvertures).toHaveLength(2);
    expect(screen.canPress('Envoyer la preuve'), `no photo in her hand after the second tap. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press('Envoyer la preuve');
    await attendre(screen, () => screen.shows('Prêt, preuve reçue'));
    expect(screen.shows('Prêt, preuve reçue'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(b.photos, 'one photo uploaded').toHaveLength(1);
    expect(w.calls.find((c) => c.path === '/fulfillment/ready')?.body?.['photoRef']).toMatchObject({ ref: b.photos[0], mimeType: 'image/jpeg' });
    screen.unmount();
  });
});
