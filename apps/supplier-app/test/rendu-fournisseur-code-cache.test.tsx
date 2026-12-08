import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { bytesToBase64 } from '../src/studio/normalization';

beforeAll(async () => {
  await import('../src/fournisseur/pret-flux');
});

/**
 * ═══ RENDU-RÉEL — THE READINESS CODE NEVER APPEARS ON HER SCREEN ═══
 *
 * The readiness code (`sellerReadinessChallenge`, Boutik+ Build Spec: one of
 * the four secrets, « short-TTL, in-app, seller↔readiness ») travels from the
 * book to her phone and back inside « Envoyer la preuve ». It is never shown:
 * not while she chooses the photo, not after a send that worked, not after a
 * send that failed and asks her to try again. Every code the book hands out
 * in these walks is looked for in every text on screen, at every step.
 *
 * Only native and host boundaries are doubled.
 * Bound: nothing here claims how anything LOOKS.
 */

const CODE = 'FOURN-CODE-CACHE-1';
const CLE_MEDIA = 'test-walk-media-write-key';
const T = '2026-12-02T08:00:00.000Z';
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
  colis?: { packageId: string; orderIds: string[] };
  fulfillment: { acceptedAt?: string; readyAt?: string };
}

/** Her book; `perdus` names the « prêt » acts whose answer is lost once (the network). Every code handed out is kept. */
function livre(articles: Article[], perdus: Set<string>): { routes: Route[]; codes: string[] } {
  const codes: string[] = [];
  const defis = new Map<string, string>();
  let photos = 0;
  const routes: Route[] = [
    (path) =>
      path === '/fulfillment/mine'
        ? {
            status: 200,
            json: {
              ok: true,
              orders: articles.map((a) => ({
                orderId: a.orderId, productName: a.productName, productVersionId: `pv-${a.orderId}`, offerVersion: 'ov-1',
                paymentMode: 'FULL_PREPAY', paidAt: T, sellerBasePrice: 8_000, fulfillment: { ...a.fulfillment },
                ...(a.colis !== undefined ? { colis: a.colis } : {}),
              })),
            },
          }
        : null,
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    (path, body) => {
      if (path !== '/fulfillment/ready/challenge') return null;
      const a = articles.find((x) => x.orderId === body?.['orderId']);
      if (a?.fulfillment.readyAt !== undefined) return { status: 409, json: { ok: false, reason: 'already_ready' } };
      const challenge = `srch-7e3c1a52-0d4b-4f6a-9c21-${String(codes.length + 1).padStart(12, '0')}`;
      codes.push(challenge);
      for (const x of articles) {
        if (x === a || (a?.colis !== undefined && a.colis.orderIds.includes(x.orderId) && x.fulfillment.readyAt === undefined)) defis.set(x.orderId, challenge);
      }
      return { status: 200, json: { ok: true, challenge, expiresAt: '2026-12-02T08:10:00.000Z' } };
    },
    (path, _b, _s, headers) => {
      if (path !== '/media') return null;
      if (headers['x-write-key'] !== CLE_MEDIA) return { status: 401, json: { error: 'unauthorized' } };
      photos += 1;
      return { status: 201, json: { ref: `media/0f8fad5b-d9cb-469f-a165-${String(photos).padStart(12, '0')}`, contentType: 'image/jpeg', width: 16, height: 16, byteLength: JPEG.length } };
    },
    (path, body) => {
      if (path !== '/fulfillment/ready') return null;
      const a = articles.find((x) => x.orderId === body?.['orderId']);
      if (a === undefined) return { status: 404, json: { ok: false, reason: 'unknown_order' } };
      if (perdus.delete(a.orderId)) return { status: 503, json: { ok: false } };
      if (a.fulfillment.readyAt !== undefined) return { status: 409, json: { ok: false, reason: 'already_ready' } };
      if (defis.get(a.orderId) !== body?.['readinessChallenge']) return { status: 409, json: { ok: false, reason: 'challenge_missing_or_mismatched' } };
      a.fulfillment.readyAt = '2026-12-02T08:06:00.000Z';
      return { status: 200, json: { ok: true, status: 'ready', confirmedAt: a.fulfillment.readyAt } };
    },
  ];
  return { routes, codes };
}

/** No text on screen carries a code the book handed out, nor any piece of one. */
function sansCode(s: Screen, codes: readonly string[], etape: string): void {
  const textes = s.texts();
  for (const code of codes) {
    const morceaux = [code, code.slice('srch-'.length), ...code.slice('srch-'.length).split('-').filter((m) => m.length >= 8)];
    for (const m of morceaux) {
      expect(textes.filter((x) => x.includes(m)), `${etape}: a readiness code is on her screen`).toEqual([]);
    }
  }
  expect(textes.filter((x) => x.includes('srch-')), `${etape}: a readiness code is on her screen`).toEqual([]);
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_MEDIA_WRITE_KEY'] = CLE_MEDIA;
  storage({ 'boutik.fournisseur.code': CODE });
  armerSelecteur([{ uri: 'file:///DCIM/colis.jpg', mimeType: 'image/jpeg', fileName: 'colis.jpg' }]);
  armerManipulateur({ base64: bytesToBase64(JPEG), width: 16, height: 16 });
  armerLectureDataUri();
});
afterEach(() => {
  desarmerSelecteur();
  armerManipulateur(null);
  desarmerLecture();
  delete process.env['EXPO_PUBLIC_MEDIA_WRITE_KEY'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('the readiness code stays off her screen', () => {
  it('one article: a send whose answer is lost, then the send that works', async () => {
    const articles: Article[] = [{ orderId: 'ord-k1', productName: 'Bazin', fulfillment: { acceptedAt: T } }];
    const b = livre(articles, new Set(['ord-k1']));
    wire(b.routes);
    const s = await mountEcran(<FournisseurApp />);
    await s.press('Commandes');
    await s.press('Choisir la photo du colis');
    await s.settle();
    sansCode(s, b.codes, 'photo chosen');
    await s.press('Envoyer la preuve');
    await s.settle();
    expect(b.codes.length, 'no code was handed out').toBeGreaterThan(0);
    expect(s.shows('Réessayez'), JSON.stringify(s.texts())).toBe(true);
    sansCode(s, b.codes, 'after a lost send');
    await s.press('Envoyer la preuve');
    await s.settle();
    expect(s.shows('Prêt, preuve reçue'), JSON.stringify(s.texts())).toBe(true);
    sansCode(s, b.codes, 'after the send that worked');
    s.unmount();
  });

  it('a parcel: a send whose second « prêt » is lost, then the send that finishes it', async () => {
    const colis = { packageId: 'col-k', orderIds: ['ord-k2', 'ord-k3'] };
    const articles: Article[] = [
      { orderId: 'ord-k2', productName: 'Pagne', colis, fulfillment: { acceptedAt: T } },
      { orderId: 'ord-k3', productName: 'Sandales', colis, fulfillment: { acceptedAt: T } },
    ];
    const b = livre(articles, new Set(['ord-k3']));
    wire(b.routes);
    const s = await mountEcran(<FournisseurApp />);
    await s.press('Commandes');
    await s.press('Choisir la photo du colis');
    await s.settle();
    await s.press('Envoyer la preuve');
    await s.settle();
    expect(b.codes.length).toBeGreaterThan(0);
    sansCode(s, b.codes, 'after a half-made parcel');
    await s.press('Envoyer la preuve');
    await s.settle();
    expect(s.shows('Prêt, preuve reçue'), JSON.stringify(s.texts())).toBe(true);
    sansCode(s, b.codes, 'after the parcel is ready');
    s.unmount();
  });
});
