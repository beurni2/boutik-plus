import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { armerSelecteur, desarmerSelecteur, ouvertures } from './doubles/expo-image-picker';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { bytesToBase64 } from '../src/studio/normalization';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — RECHARGER-1 ON THE PARCEL CARD ═══
 *
 * A parcel (two articles for the same buyer) has its own card, with its own
 * « Choisir la photo du colis ». When the file that follows the photo choice
 * does not come — after a release it is gone from the host for good — the
 * parcel card offers « Recharger la page » first, sends nothing, and keeps
 * « Réessayer » for a network that only blinked; that next tap loads the
 * file and the one photo goes for both articles.
 *
 * ═══ BOUNDS ═══
 *
 * · The one import double is the one rendu-fournisseur-flux-pret.test.tsx
 *   states: its factory only THROWS the error a browser gives when a lazily
 *   loaded file cannot be fetched, never returns a module, and is removed
 *   before the tap that must load the real file.
 * · The page's own reload is stood in where a browser has it (`location`).
 * · Everything else is the harness's usual boundary: `fetch`, the browser
 *   storage, the OS photo sheet, the image pipeline and the file reader.
 * · APPEARANCE: nothing.
 */

const CODE = 'FOURN-RECHARGER-1';
const T = '2026-12-21T08:00:00.000Z';
const FLUX = '../src/fournisseur/pret-flux';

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

/** One parcel of two accepted articles, answered as the real doors answer them. */
function livreColis(): { routes: Route[]; photos: string[]; prets: string[] } {
  const colis = { packageId: 'col-r1', orderIds: ['ord-r1a', 'ord-r1b'] };
  const photos: string[] = [];
  const prets: string[] = [];
  const routes: Route[] = [
    (path) =>
      path === '/fulfillment/mine'
        ? {
            status: 200,
            json: {
              ok: true,
              orders: colis.orderIds.map((orderId) => ({
                orderId, productName: orderId, productVersionId: `pv-${orderId}`, offerVersion: 'ov-1',
                paymentMode: 'FULL_PREPAY', paidAt: T, sellerBasePrice: 8_000, colis,
                fulfillment: { acceptedAt: T, ...(prets.includes(orderId) ? { readyAt: '2026-12-21T08:02:00.000Z' } : {}) },
              })),
            },
          }
        : null,
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    (path) => (path === '/fulfillment/ready/challenge' ? { status: 200, json: { ok: true, challenge: 'srch-00000000-0000-4000-8000-000000000101', expiresAt: '2026-12-21T08:10:00.000Z' } } : null),
    (path, _b, _s, headers) => {
      if (path !== '/fulfillment/media') return null;
      if (headers['authorization'] !== `Bearer ${CODE}`) return { status: 401, json: { ok: false, reason: 'unauthorized' } };
      const ref = `media/0f8fad5b-d9cb-469f-a165-${String(photos.length + 1).padStart(12, '0')}`;
      photos.push(ref);
      return { status: 201, json: { ref, contentType: 'image/jpeg', width: 16, height: 16, byteLength: JPEG.length } };
    },
    (path, body) => {
      if (path !== '/fulfillment/ready') return null;
      prets.push(String(body?.['orderId']));
      return { status: 200, json: { ok: true, status: 'ready', confirmedAt: '2026-12-21T08:02:00.000Z' } };
    },
  ];
  return { routes, photos, prets };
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

describe('RECHARGER-1 — the parcel card, when the part after the photo choice does not come', () => {
  it('her parcel card offers « Recharger la page », sends nothing, and keeps « Réessayer », which loads the part: one photo goes for both articles', async () => {
    const rechargements: number[] = [];
    (globalThis as { location?: unknown }).location = { reload: () => rechargements.push(1) };
    vi.doMock(FLUX, () => {
      throw new TypeError('Failed to fetch dynamically imported module');
    });
    const b = livreColis();
    const w = wire(b.routes);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press(t('fournisseur.onglet_commandes'));
    expect(screen.shows('ord-r1a') && screen.shows('ord-r1b'), `her parcel is not on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press(t('fournisseur.pret_photo'));
    await attendre(screen, () => screen.shows(t('partie.absente')));

    expect(ouvertures, 'the sheet did not open inside her tap').toHaveLength(1);
    expect(screen.shows(t('partie.absente')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress(t('fournisseur.pret_envoyer')), 'a send was offered with no flow to send it').toBe(false);
    expect(w.calls.some((c) => c.path === '/fulfillment/media' || c.path === '/fulfillment/ready'), 'something was sent').toBe(false);
    await screen.press(t('partie.recharger'));
    expect(rechargements, '« Recharger la page » did not reload the page').toHaveLength(1);

    vi.doUnmock(FLUX);
    await screen.press(t('fournisseur.reessayer'));
    await attendre(screen, () => screen.canPress(t('fournisseur.pret_envoyer')));
    expect(ouvertures).toHaveLength(2);
    expect(screen.canPress(t('fournisseur.pret_envoyer')), `no photo in her hand after the second tap. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.press(t('fournisseur.pret_envoyer'));
    await attendre(screen, () => b.prets.length === 2);
    expect(b.photos, 'one photo for the parcel').toHaveLength(1);
    expect([...b.prets].sort()).toEqual(['ord-r1a', 'ord-r1b']);
    for (const c of w.calls.filter((x) => x.path === '/fulfillment/ready')) {
      expect(c.body?.['photoRef']).toMatchObject({ ref: b.photos[0], mimeType: 'image/jpeg' });
    }
    screen.unmount();
  });
});
