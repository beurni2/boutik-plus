import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Wire } from './rendu';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { bytesToBase64 } from '../src/studio/normalization';
import { t } from '../src/i18n';

// The « prêt » flow is the page's later-loaded file; loaded here first, the
// real module, as rendu-fournisseur-preuve.test.tsx does.
beforeAll(async () => {
  await import('../src/fournisseur/pret-flux');
});

/**
 * ═══ RENDU-RÉEL — « ENVOYER LA PREUVE » ON AN ORDER BOUTIK+ HAS JUST CANCELLED ═══
 *
 * The founder cancels an order a moment after her list was read. Her
 * « Envoyer la preuve » then meets the book's own answer for a cancelled order
 * (409 `refusee` at the readiness code door, worker/fulfillment-do.ts). It is
 * read as « annulée », exactly as « Accepter » reads it: her list is read
 * again, the card leaves « Commandes », and « Livré » says Boutik+ cancelled
 * it — never « Réessayez » over an order being refunded. The readiness code is
 * asked BEFORE any photo leaves her phone, for one article and for a parcel:
 * nothing is uploaded for an order she no longer has to prepare. In a parcel,
 * an article cancelled is passed over and the rest is made ready.
 *
 * Only native and host boundaries are doubled: `fetch`, the browser storage,
 * the OS photo sheet, the image pipeline and the file reader.
 * Bound: nothing here claims how anything LOOKS.
 */

const CODE = 'FOURN-ANNULEE-1';
const CLE_MEDIA = 'test-walk-media-write-key';
const T = '2026-12-02T08:00:00.000Z';
const ANNULE = { refusedAt: '2026-12-02T08:05:00.000Z', refusPar: 'fondateur' };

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
  colis?: { packageId: string; orderIds: string[] };
  /** Cancelled by the founder right after her first list read. */
  annulee: boolean;
  fulfillment: { acceptedAt?: string; readyAt?: string };
}

/** Her book as the real doors answer it, the cancellation landing after her first read. */
function livre(articles: Article[]): Route[] {
  // The first two reads are Accueil's (the page opens there) and Commandes': both see it live.
  let lectures = 0;
  let n = 0;
  let photos = 0;
  const defis = new Map<string, string>();
  const trouver = (body: Record<string, unknown> | null) => articles.find((a) => a.orderId === body?.['orderId']);
  return [
    (path) => {
      if (path !== '/fulfillment/mine') return null;
      lectures += 1;
      return {
        status: 200,
        json: {
          ok: true,
          orders: articles.map((a) => ({
            orderId: a.orderId, productName: a.productName, productVersionId: a.productVersionId, offerVersion: 'ov-1',
            paymentMode: 'FULL_PREPAY', paidAt: T, sellerBasePrice: 8_000,
            fulfillment: { ...a.fulfillment, ...(a.annulee && lectures > 2 ? ANNULE : {}) },
            ...(a.colis !== undefined ? { colis: a.colis } : {}),
          })),
        },
      };
    },
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    (path, body) => {
      if (path !== '/fulfillment/ready/challenge') return null;
      const a = trouver(body);
      if (a === undefined) return { status: 404, json: { ok: false, reason: 'unknown_order' } };
      if (a.annulee) return { status: 409, json: { ok: false, reason: 'refusee' } };
      if (a.fulfillment.readyAt !== undefined) return { status: 409, json: { ok: false, reason: 'already_ready' } };
      n += 1;
      const challenge = `srch-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      for (const x of articles) {
        if (x === a || (a.colis !== undefined && a.colis.orderIds.includes(x.orderId) && !x.annulee && x.fulfillment.readyAt === undefined)) {
          defis.set(x.orderId, challenge);
        }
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
      const a = trouver(body);
      if (a === undefined) return { status: 404, json: { ok: false, reason: 'unknown_order' } };
      if (a.annulee) return { status: 409, json: { ok: false, reason: 'refusee' } };
      if (a.fulfillment.readyAt !== undefined) return { status: 409, json: { ok: false, reason: 'already_ready' } };
      if (defis.get(a.orderId) !== body?.['readinessChallenge']) return { status: 409, json: { ok: false, reason: 'challenge_missing_or_mismatched' } };
      a.fulfillment.readyAt = '2026-12-02T08:06:00.000Z';
      return { status: 200, json: { ok: true, status: 'ready', confirmedAt: a.fulfillment.readyAt } };
    },
  ];
}

/** The acts, in order, without her list reads. */
const actes = (w: Wire): string[] =>
  w.calls
    .filter((c) => c.path !== '/fulfillment/mine' && c.path !== '/offers/mine')
    .map((c) => `${c.path}${c.body?.['orderId'] !== undefined ? `:${String(c.body['orderId'])}` : ''}`);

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

async function envoyer(articles: Article[]): Promise<{ w: Wire; screen: Awaited<ReturnType<typeof mountEcran>> }> {
  const w = wire(livre(articles));
  const screen = await mountEcran(<FournisseurApp />);
  await screen.press('Commandes');
  await screen.press('Choisir la photo du colis');
  await screen.settle();
  await screen.press('Envoyer la preuve');
  await screen.settle();
  await screen.settle();
  return { w, screen };
}

describe('« Envoyer la preuve » on an order cancelled after her list was read', () => {
  it('one article: no photo leaves, the card leaves « Commandes », and « Livré » says Boutik+ cancelled it', async () => {
    const { w, screen } = await envoyer([{ orderId: 'ord-a1', productName: 'Pagne', productVersionId: 'pv-pagne', annulee: true, fulfillment: { acceptedAt: T } }]);
    expect(actes(w)).toEqual(['/fulfillment/ready/challenge:ord-a1']);
    expect(screen.shows('Réessayez'), `told to retry a cancelled order. On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    expect(screen.canPress('Envoyer la preuve')).toBe(false);
    await screen.press('Historique');
    await screen.settle();
    expect(screen.texts()).toContain(t('fournisseur.etape_annulee'));
    screen.unmount();
  });

  it('a parcel cancelled whole: the code is asked first, and no photo leaves', async () => {
    const colis = { packageId: 'col-a', orderIds: ['ord-c1', 'ord-c2'] };
    const { w, screen } = await envoyer([
      { orderId: 'ord-c1', productName: 'Pagne', productVersionId: 'pv-pagne', colis, annulee: true, fulfillment: { acceptedAt: T } },
      { orderId: 'ord-c2', productName: 'Sandales', productVersionId: 'pv-sandales', colis, annulee: true, fulfillment: { acceptedAt: T } },
    ]);
    expect(actes(w).filter((a) => a === '/media'), 'a photo was uploaded for a parcel she no longer has to prepare').toEqual([]);
    expect(screen.shows('Réessayez'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    expect(screen.canPress('Envoyer la preuve')).toBe(false);
    screen.unmount();
  });

  it('a parcel with one article cancelled: that article is passed over, the code comes before the photo, and the rest is made ready', async () => {
    const colis = { packageId: 'col-b', orderIds: ['ord-d1', 'ord-d2'] };
    const articles: Article[] = [
      { orderId: 'ord-d1', productName: 'Pagne', productVersionId: 'pv-pagne', colis, annulee: true, fulfillment: { acceptedAt: T } },
      { orderId: 'ord-d2', productName: 'Sandales', productVersionId: 'pv-sandales', colis, annulee: false, fulfillment: { acceptedAt: T } },
    ];
    const { w, screen } = await envoyer(articles);
    expect(actes(w)).toEqual([
      '/fulfillment/ready/challenge:ord-d1',
      '/fulfillment/ready/challenge:ord-d2',
      '/media',
      '/fulfillment/ready:ord-d2',
    ]);
    expect(articles[1]!.fulfillment.readyAt, 'the article still his was not made ready').toBeDefined();
    expect(screen.shows('Réessayez'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    screen.unmount();
  });

  it('a parcel whose cancelled article comes after the one the code names: the book refuses its « prêt », it is passed over, never « Réessayez »', async () => {
    const colis = { packageId: 'col-e', orderIds: ['ord-e1', 'ord-e2'] };
    const articles: Article[] = [
      { orderId: 'ord-e1', productName: 'Pagne', productVersionId: 'pv-pagne', colis, annulee: false, fulfillment: { acceptedAt: T } },
      { orderId: 'ord-e2', productName: 'Sandales', productVersionId: 'pv-sandales', colis, annulee: true, fulfillment: { acceptedAt: T } },
    ];
    const { w, screen } = await envoyer(articles);
    expect(actes(w)).toEqual([
      '/fulfillment/ready/challenge:ord-e1',
      '/media',
      '/fulfillment/ready:ord-e1',
      '/fulfillment/ready:ord-e2',
    ]);
    expect(articles[0]!.fulfillment.readyAt, 'the article still his was not made ready').toBeDefined();
    expect(articles[1]!.fulfillment.readyAt, 'the cancelled article was made ready').toBeUndefined();
    expect(screen.shows('Réessayez'), `told to retry a cancelled order. On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    screen.unmount();
  });
});
