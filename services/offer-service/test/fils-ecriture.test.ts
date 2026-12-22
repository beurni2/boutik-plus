import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FulfillmentDO } from '../worker/fulfillment-do.js';
import { StockageCompteur } from './doubles/stockage-compteur.js';
import { gardePhotos } from './doubles/garde-photos.js';
import { admettreAuCarnet } from './admettre.js';

/**
 * AN ACT IS ANSWERED DONE ONLY ONCE ITS MESSAGES ARE SAVED.
 *
 * « Accepté », « prêt », « Je ne peux pas fournir » and « Annuler et
 * rembourser » each leave a message for another app: Shop+ for all four, Séra
 * as well for « prêt ». The act and its messages are written together, in one
 * write. When that write fails, nothing of the act is kept, the act answers
 * 503 `not_saved`, and one line says so; the next press does the act afresh
 * and saves its messages once.
 *
 * workerd cannot be made to fail a write, so this drives the REAL
 * `FulfillmentDO` over the counting storage double (its bounds are at its
 * top) with `put` refusing any write that names an outbox row, exactly as
 * `journal-fautes.test.ts` does. No app code is stubbed. The double refuses
 * BEFORE it writes anything, which is what a refused multi-key put does on
 * the platform.
 *
 * The answer 503 `{ ok: false, reason: 'not_saved' }` is the one the screen
 * walks' stand-ins give (apps/supplier-app/test/rendu-fils-actes.test.tsx).
 */

const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const T = Date.parse('2026-12-02T08:00:00.000Z');
const MESSAGE = 'sentinelle-message-de-la-plateforme';
const PHOTO = 'media/3c9e1f20-5a6b-4c7d-8e9f-a0b1c2d3e4f5';
const NON_SAUVE = { ok: false, reason: 'not_saved' };

/** Refuses any write naming an outbox row while `refuse` is true; writes nothing then. */
class EcritureRefusee extends StockageCompteur {
  refuse = true;
  /** The rows it refuses: every outbox row, or one. */
  cible = 'progressoutbox:';
  override async put(keyOrEntries: string | Record<string, unknown>, value?: unknown): Promise<void> {
    const cles = typeof keyOrEntries === 'string' ? [keyOrEntries] : Object.keys(keyOrEntries);
    if (this.refuse && cles.some((k) => k.startsWith(this.cible))) throw new Error(MESSAGE);
    return super.put(keyOrEntries, value);
  }
}

let imprime: string[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T);
  imprime = [];
  for (const voie of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, voie).mockImplementation((...args: unknown[]) => {
      imprime.push(args.map(String).join(' '));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const commandeId = (n: number): string => `ord-quote-5e471e11-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function ouvrir(orderId: string) {
  const storage = new EcritureRefusee();
  storage.refuse = false;
  // PHOTO-PROVISOIRE-1 — « prêt » claims its photo at media first: the claim stand-in answers as the real door does.
  const book = new FulfillmentDO({ storage } as unknown as DurableObjectState, { MEDIA_PHOTO: { fetch: gardePhotos } });
  const post = async (path: string, body: unknown) => {
    const r = await book.fetch(new Request(`https://do${path}`, { method: 'POST', body: JSON.stringify(body) }));
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  const admis = await admettreAuCarnet(book, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  const { code } = admis;
  await storage.put(`order:${orderId}`, {
    orderId,
    productVersionId: 'pv-fils',
    offerVersion: '1',
    paymentMode: 'A',
    paidAt: new Date(T).toISOString(),
    zoneTo: 'Gounghin',
    sellerBasePrice: 5_000,
    productName: 'Pagne tissé',
    supplierId: SUPPLIER,
    supplierResolved: true,
    correlationId: 'corr-de-shop-plus',
    registeredAt: new Date(T).toISOString(),
  });
  return { storage, post, code };
}

/** One round of sends, as the platform runs it. */
const tourner = (storage: StockageCompteur): Promise<void> =>
  new FulfillmentDO({ storage } as unknown as DurableObjectState, { SERA_INTAKE_BASE: 'http://sera.test', SERA_INTAKE_SECRET: 'test-sera' }).alarm();

/** Every stored row about this order, as the book holds it. */
const rangees = (storage: StockageCompteur, orderId: string): Record<string, unknown> =>
  Object.fromEntries([...storage.data].filter(([k]) => k.includes(orderId)));

const lignes = (): Record<string, unknown>[] => imprime.map((l) => JSON.parse(l) as Record<string, unknown>);

/** The one line a refused write leaves: the class of the error only. */
function uneLigneNonSauvee(orderId: string): void {
  const echecs = lignes().filter((l) => l['msg'] === 'outbox_enqueue_failed');
  expect(echecs, 'one line, and only one').toHaveLength(1);
  expect(echecs[0]).toMatchObject({ level: 'error', orderId, error: 'Error' });
  for (const l of imprime) expect(l).not.toContain(MESSAGE);
}

function confirmation(orderId: string, challenge: string) {
  return {
    orderId,
    photoRef: { ref: PHOTO, sha256: 'a'.repeat(64), mimeType: 'image/jpeg' },
    readinessChallenge: challenge,
    qty: 1,
    variant: 'pv-fils',
    availableConfirmed: true,
    at: new Date(T).toISOString(),
  };
}

describe('« accepté » is answered done only once its message to Shop+ is saved', () => {
  it('a write that fails keeps nothing of the acceptance and answers 503 not_saved; the next press accepts and saves the message once', async () => {
    const O = commandeId(1);
    const { storage, post, code } = await ouvrir(O);
    const avant = rangees(storage, O);
    storage.refuse = true;
    imprime.length = 0;

    const r = await post('/accept', { code, orderId: O });
    expect(r.status).toBe(503);
    expect(r.json).toEqual(NON_SAUVE);
    expect(rangees(storage, O), 'nothing of the act is kept').toEqual(avant);
    uneLigneNonSauvee(O);

    storage.refuse = false;
    const encore = await post('/accept', { code, orderId: O });
    expect(encore.status).toBe(200);
    expect(encore.json).toMatchObject({ ok: true, status: 'accepted' });
    expect(storage.data.get(`progressoutbox:${O}:accepted`)).toMatchObject({ status: 'pending', event: { name: 'fulfillment.accepted.v1' } });
    expect(storage.data.has(`progresspending:${O}:accepted`)).toBe(true);
  });

  it('an acceptance kept without its message (an earlier build) is answered done only once the message is saved', async () => {
    const O = commandeId(2);
    const { storage, post, code } = await ouvrir(O);
    await storage.put(`accept:${O}`, { orderId: O, supplierId: SUPPLIER, variant: 'pv-fils', qty: 1, acceptedAt: new Date(T).toISOString() });
    storage.refuse = true;
    imprime.length = 0;

    const r = await post('/accept', { code, orderId: O });
    expect(r.status).toBe(503);
    expect(r.json).toEqual(NON_SAUVE);
    expect(storage.data.has(`progressoutbox:${O}:accepted`)).toBe(false);
    uneLigneNonSauvee(O);

    storage.refuse = false;
    const encore = await post('/accept', { code, orderId: O });
    expect(encore.json).toMatchObject({ ok: true, status: 'already_accepted' });
    expect(storage.data.get(`progressoutbox:${O}:accepted`)).toMatchObject({ status: 'pending' });
  });
});

describe('« prêt » is answered done only once its two messages, to Shop+ and to Séra, are saved', () => {
  it('a write that fails keeps no readiness and leaves the challenge unused; the next press asks a fresh challenge and saves both messages once', async () => {
    const O = commandeId(3);
    const { storage, post, code } = await ouvrir(O);
    expect((await post('/accept', { code, orderId: O })).status).toBe(200);
    const defi = (await post('/ready/challenge', { code, orderId: O })).json as { challenge: string };
    const avant = rangees(storage, O);
    storage.refuse = true;
    imprime.length = 0;

    const r = await post('/ready', { code, confirmation: confirmation(O, defi.challenge) });
    expect(r.status).toBe(503);
    expect(r.json).toEqual(NON_SAUVE);
    expect(rangees(storage, O), 'no readiness, the challenge unused, no message').toEqual(avant);
    uneLigneNonSauvee(O);

    storage.refuse = false;
    const frais = await post('/ready/challenge', { code, orderId: O });
    expect(frais.status, 'the order is not ready: a fresh challenge is given').toBe(200);
    const encore = await post('/ready', { code, confirmation: confirmation(O, (frais.json as { challenge: string }).challenge) });
    expect(encore.status).toBe(200);
    expect(encore.json).toMatchObject({ ok: true, status: 'ready' });
    expect(storage.data.get(`progressoutbox:${O}:ready`)).toMatchObject({ status: 'pending', event: { name: 'fulfillment.ready.v1' } });
    expect(storage.data.get(`progressoutbox:${O}:sera_ready`)).toMatchObject({ status: 'pending', target: 'sera', event: { orderId: O, ready: true } });
    expect(storage.data.has(`progresspending:${O}:ready`)).toBe(true);
    expect(storage.data.has(`progresspending:${O}:sera_ready`)).toBe(true);
  });

  it('a readiness kept without its messages (an earlier build): its replay is answered done only once both are saved', async () => {
    const O = commandeId(4);
    const { storage, post, code } = await ouvrir(O);
    expect((await post('/accept', { code, orderId: O })).status).toBe(200);
    const defi = 'srch-1b4e28ba-2fa1-41d2-883f-0016d3cca427';
    const conf = confirmation(O, defi);
    await storage.put({
      [`challenge:${O}`]: { challenge: defi, expiresAt: new Date(T + 600_000).toISOString(), consumedAt: new Date(T).toISOString() },
      [`ready:${O}`]: { confirmation: conf, confirmedAt: new Date(T).toISOString() },
    });
    storage.refuse = true;
    imprime.length = 0;

    const r = await post('/ready', { code, confirmation: conf });
    expect(r.status).toBe(503);
    expect(r.json).toEqual(NON_SAUVE);
    expect(storage.data.has(`progressoutbox:${O}:ready`)).toBe(false);
    expect(storage.data.has(`progressoutbox:${O}:sera_ready`)).toBe(false);
    uneLigneNonSauvee(O);

    storage.refuse = false;
    const encore = await post('/ready', { code, confirmation: conf });
    expect(encore.json).toMatchObject({ ok: true, status: 'already_ready' });
    expect(storage.data.get(`progressoutbox:${O}:ready`)).toMatchObject({ status: 'pending' });
    expect(storage.data.get(`progressoutbox:${O}:sera_ready`)).toMatchObject({ status: 'pending', target: 'sera' });
  });
});

describe('a refusal is answered done only once its message to Shop+ is saved — it is the buyer’s refund road', () => {
  it('« Je ne peux pas fournir »: a write that fails keeps no refusal and answers 503 not_saved; the next press refuses and saves the message once', async () => {
    const O = commandeId(5);
    const { storage, post, code } = await ouvrir(O);
    const avant = rangees(storage, O);
    storage.refuse = true;
    imprime.length = 0;

    const r = await post('/refuse', { code, orderId: O });
    expect(r.status).toBe(503);
    expect(r.json).toEqual(NON_SAUVE);
    expect(rangees(storage, O), 'nothing of the act is kept').toEqual(avant);
    uneLigneNonSauvee(O);

    storage.refuse = false;
    const encore = await post('/refuse', { code, orderId: O });
    expect(encore.json).toMatchObject({ ok: true, status: 'refused' });
    expect(storage.data.get(`progressoutbox:${O}:rejected`)).toMatchObject({ status: 'pending', event: { name: 'fulfillment.rejected.v1' } });
  });

  it('« Annuler et rembourser »: a write that fails keeps no cancellation and answers 503 not_saved; the next press cancels and saves the message once', async () => {
    const O = commandeId(6);
    const { storage, post } = await ouvrir(O);
    const avant = rangees(storage, O);
    storage.refuse = true;
    imprime.length = 0;

    const r = await post('/order/annuler', { orderId: O });
    expect(r.status).toBe(503);
    expect(r.json).toEqual(NON_SAUVE);
    expect(rangees(storage, O), 'nothing of the act is kept').toEqual(avant);
    uneLigneNonSauvee(O);

    storage.refuse = false;
    const encore = await post('/order/annuler', { orderId: O });
    expect(encore.json).toMatchObject({ ok: true, status: 'annulee' });
    expect(storage.data.get(`refus:${O}`)).toMatchObject({ par: 'fondateur' });
    expect(storage.data.get(`progressoutbox:${O}:rejected`)).toMatchObject({ status: 'pending', event: { name: 'fulfillment.rejected.v1' } });
  });

  it('a refusal kept without its message (an earlier build): the supplier’s and the founder’s replays are answered done only once it is saved', async () => {
    for (const [n, faire] of [
      [7, (post: Awaited<ReturnType<typeof ouvrir>>['post'], code: string, O: string) => post('/refuse', { code, orderId: O })],
      [8, (post: Awaited<ReturnType<typeof ouvrir>>['post'], _code: string, O: string) => post('/order/annuler', { orderId: O })],
    ] as const) {
      const O = commandeId(n);
      const { storage, post, code } = await ouvrir(O);
      await storage.put(`refus:${O}`, { orderId: O, supplierId: SUPPLIER, refusedAt: new Date(T).toISOString() });
      storage.refuse = true;
      imprime.length = 0;

      const r = await faire(post, code, O);
      expect(r.status).toBe(503);
      expect(r.json).toEqual(NON_SAUVE);
      expect(storage.data.has(`progressoutbox:${O}:rejected`)).toBe(false);
      uneLigneNonSauvee(O);

      storage.refuse = false;
      const encore = await faire(post, code, O);
      expect(encore.json).toMatchObject({ ok: true, status: 'already_refused' });
      expect(storage.data.get(`progressoutbox:${O}:rejected`)).toMatchObject({ status: 'pending' });
    }
  });
});

describe('controls: with every write taken, the acts answer as before', () => {
  it('accept, its replay, « prêt » and its replay, a refusal and a cancellation answer exactly what they answered before', async () => {
    const O = commandeId(9);
    const { post, code } = await ouvrir(O);
    expect((await post('/accept', { code, orderId: O })).json).toEqual({ ok: true, status: 'accepted', acceptedAt: new Date(T).toISOString() });
    expect((await post('/accept', { code, orderId: O })).json).toEqual({ ok: true, status: 'already_accepted', acceptedAt: new Date(T).toISOString() });
    const defi = (await post('/ready/challenge', { code, orderId: O })).json as { challenge: string };
    const conf = confirmation(O, defi.challenge);
    expect((await post('/ready', { code, confirmation: conf })).json).toEqual({ ok: true, status: 'ready', confirmedAt: new Date(T).toISOString() });
    expect((await post('/ready', { code, confirmation: conf })).json).toEqual({ ok: true, status: 'already_ready', confirmedAt: new Date(T).toISOString() });

    const R = commandeId(10);
    const refus = await ouvrir(R);
    expect((await refus.post('/refuse', { code: refus.code, orderId: R })).json).toEqual({ ok: true, status: 'refused', refusedAt: new Date(T).toISOString() });
    const A = commandeId(11);
    const annul = await ouvrir(A);
    expect((await annul.post('/order/annuler', { orderId: A })).json).toEqual({ ok: true, status: 'annulee', refusedAt: new Date(T).toISOString() });
    expect(lignes().filter((l) => l['msg'] === 'outbox_enqueue_failed'), 'nothing failed, nothing said').toEqual([]);
  });
});

describe('DEUX-FILES-1 — a round of sends whose own write fails', () => {
  it('the other neighbour’s line still ends its work, and the failure is passed on: the platform runs the round again', async () => {
    const O = commandeId(12);
    const { storage, post, code } = await ouvrir(O);
    expect((await post('/accept', { code, orderId: O })).status).toBe(200);
    const defi = (await post('/ready/challenge', { code, orderId: O })).json as { challenge: string };
    expect((await post('/ready', { code, confirmation: confirmation(O, defi.challenge) })).status).toBe(200);

    // Séra answers « no » after a moment; Shop+ is not configured here, so its tries fail at once.
    vi.stubGlobal('fetch', async () => {
      await new Promise((r) => { setTimeout(r, 30); });
      return new Response('{}', { status: 503 });
    });
    storage.cible = `progressoutbox:${O}:accepted`;
    storage.refuse = true;
    await expect(tourner(storage)).rejects.toThrow(MESSAGE);
    expect(storage.data.get(`progressoutbox:${O}:sera_ready`), 'Séra’s line was not cut short').toMatchObject({ attempts: 1 });
    expect(storage.data.get(`progressoutbox:${O}:accepted`)).toMatchObject({ status: 'pending', attempts: 0 });

    storage.refuse = false;
    await tourner(storage);
    expect(storage.data.get(`progressoutbox:${O}:accepted`)).toMatchObject({ status: 'pending', attempts: 1 });
    expect(storage.data.get(`progressoutbox:${O}:ready`)).toMatchObject({ status: 'pending', attempts: 1 });
  });
});
