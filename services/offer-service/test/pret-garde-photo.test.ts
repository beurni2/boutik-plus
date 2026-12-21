import { describe, expect, it } from 'vitest';
import { FulfillmentDO, garderLesPhotos, type MediaPhoto } from '../worker/fulfillment-do.js';
import { StockageCompteur } from './doubles/stockage-compteur.js';
import { gardePhotos } from './doubles/garde-photos.js';
import { admettreAuCarnet } from './admettre.js';

/**
 * PHOTO-PROVISOIRE-1 — « prêt » claims its photo BEFORE it stores it.
 *
 * A photo the supplier sends through his door is provisional at media until a
 * write here claims it; one never claimed goes to the hidden bin after 30
 * days. So the one way this slice could lose a used photo is a readiness
 * stored without its claim. The claim is a call out of the book, and the book
 * takes other acts while it waits: so the claim comes first, and every check
 * that decides « prêt » is made after it.
 *
 * Drives the REAL `FulfillmentDO` over the counting storage double (bounds at
 * its top); media is the claim stand-in of `doubles/garde-photos.ts` (certified
 * against the real door in `photo-porte.e2e.test.ts`), wrapped to record and
 * to hold its answer. No app code is stubbed. The same act on workerd against
 * the real media bundle is in `photo-porte.e2e.test.ts`.
 */

const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PHOTO = 'media/3c9e1f20-5a6b-4c7d-8e9f-a0b1c2d3e4f5';
const NON_SAUVE = { ok: false, reason: 'not_saved' };

const commandeId = (n: number): string => `ord-quote-5e471e11-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Media as the book sees it: every claim it was asked, and an answer it can hold back. */
class Media implements MediaPhoto {
  readonly demandes: string[][] = [];
  /** While set, an asked claim waits for it before it answers. */
  enAttente: Promise<void> | null = null;
  /** Resolved each time a claim is asked: the moment the book is waiting on media. */
  private signal: () => void = () => {};
  demandee = new Promise<void>((ok) => { this.signal = ok; });
  /** Called as the claim is asked, before media answers. */
  pendant: () => void = () => {};

  async fetch(request: Request): Promise<Response> {
    const lu = (await request.clone().json().catch(() => null)) as { refs?: string[] } | null;
    this.demandes.push(lu?.refs ?? []);
    this.pendant();
    this.signal();
    if (this.enAttente !== null) await this.enAttente;
    return gardePhotos(request);
  }
}

async function ouvrir(orderId: string, env: { MEDIA_PHOTO?: MediaPhoto }) {
  const storage = new StockageCompteur();
  const book = new FulfillmentDO({ storage } as unknown as DurableObjectState, env);
  const post = async (path: string, body: unknown) => {
    const r = await book.fetch(new Request(`https://do${path}`, { method: 'POST', body: JSON.stringify(body) }));
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  const admis = await admettreAuCarnet(book, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  const now = new Date().toISOString();
  await storage.put(`order:${orderId}`, {
    orderId, productVersionId: 'pv-garde', offerVersion: '1', paymentMode: 'A', paidAt: now, zoneTo: 'Gounghin',
    sellerBasePrice: 5_000, productName: 'Pagne tissé', supplierId: SUPPLIER, supplierResolved: true,
    correlationId: 'corr-de-shop-plus', registeredAt: now,
  });
  expect((await post('/accept', { code: admis.code, orderId })).status).toBe(200);
  const defi = (await post('/ready/challenge', { code: admis.code, orderId })).json['challenge'] as string;
  expect(typeof defi).toBe('string');
  return { storage, post, code: admis.code, defi };
}

const confirmation = (orderId: string, challenge: string, ref = PHOTO, mimeType = 'image/jpeg') => ({
  orderId,
  photoRef: { ref, sha256: 'a'.repeat(64), mimeType },
  readinessChallenge: challenge,
  qty: 1,
  variant: 'pv-garde',
  availableConfirmed: true,
  at: new Date().toISOString(),
});

/** Every stored row about this order, as the book holds it. */
const rangees = (storage: StockageCompteur, orderId: string): Record<string, unknown> =>
  Object.fromEntries([...storage.data].filter(([k]) => k.includes(orderId)));

describe('PHOTO-PROVISOIRE-1 — « prêt » claims its photo before it stores it', () => {
  it('media is asked to keep the photo while nothing of the act is written; the readiness is stored after media’s yes', async () => {
    const O = commandeId(1);
    const media = new Media();
    const { storage, post, code, defi } = await ouvrir(O, { MEDIA_PHOTO: media });
    const vu: boolean[] = [];
    media.pendant = () => vu.push(storage.data.has(`ready:${O}`) || storage.data.has(`progressoutbox:${O}:ready`));

    const r = await post('/ready', { code, confirmation: confirmation(O, defi) });
    expect(r.json).toMatchObject({ ok: true, status: 'ready' });
    expect(media.demandes, 'one claim, naming the photo').toEqual([[PHOTO]]);
    expect(vu, 'when media was asked, no readiness and no message were written yet').toEqual([false]);
    expect((storage.data.get(`ready:${O}`) as { confirmation: { photoRef: { ref: string } } }).confirmation.photoRef.ref).toBe(PHOTO);
  });

  it('the book takes other acts while media is asked: a cancel that lands meanwhile wins, and « prêt » writes nothing', async () => {
    const O = commandeId(2);
    const media = new Media();
    let lacher: () => void = () => {};
    media.enAttente = new Promise<void>((ok) => { lacher = ok; });
    const { storage, post, code, defi } = await ouvrir(O, { MEDIA_PHOTO: media });

    const pret = post('/ready', { code, confirmation: confirmation(O, defi) });
    const premier = await Promise.race([media.demandee.then(() => 'media'), pret.then(() => 'fini')]);
    expect(premier, '« prêt » waits on media before it decides').toBe('media');
    const annule = await post('/order/annuler', { orderId: O });
    expect(annule.json, 'the founder’s cancel goes through while « prêt » waits on media').toMatchObject({ ok: true, status: 'annulee' });
    lacher();

    const r = await pret;
    expect([r.status, r.json], 'decided after the claim: the order is refused now').toEqual([409, { ok: false, reason: 'refusee' }]);
    expect(storage.data.has(`ready:${O}`), 'no readiness on a cancelled order').toBe(false);
    expect(storage.data.has(`progressoutbox:${O}:ready`)).toBe(false);
    expect(storage.data.get(`challenge:${O}`), 'its challenge unused').not.toHaveProperty('consumedAt');
  });

  for (const [nom, media] of [
    ['no binding', undefined],
    ['media answers 500', { fetch: async () => Response.json({ error: 'boom' }, { status: 500 }) }],
    ['media throws', { fetch: async () => { throw new Error('binding down'); } }],
    ['media answers 200 without its yes', { fetch: async () => Response.json({ ok: false }) }],
    ['media answers 200 that is not JSON', { fetch: async () => new Response('oui') }],
    ['media refuses the claim', { fetch: async () => Response.json({ error: 'malformed' }, { status: 400 }) }],
  ] as const) {
    it(`${nom}: « prêt » keeps nothing and answers 503 not_saved; the next press, media back, is ready`, async () => {
      const O = commandeId(3);
      const env: { MEDIA_PHOTO?: MediaPhoto } = media === undefined ? {} : { MEDIA_PHOTO: media };
      const { storage, post, code, defi } = await ouvrir(O, env);
      const avant = rangees(storage, O);

      const r = await post('/ready', { code, confirmation: confirmation(O, defi) });
      expect([r.status, r.json]).toEqual([503, NON_SAUVE]);
      expect(rangees(storage, O), 'no readiness, the challenge unused, no message').toEqual(avant);

      const revenu = new Media();
      env.MEDIA_PHOTO = revenu;
      const encore = await post('/ready', { code, confirmation: confirmation(O, defi) });
      expect(encore.json).toMatchObject({ ok: true, status: 'ready' });
      expect(revenu.demandes).toEqual([[PHOTO]]);
    });
  }

  it('no claim where nothing will be stored: a replay, a second act on a ready order, a code that opens nothing, an order not his, a refused order, a photo media never minted, a confirmation that is not canon', async () => {
    const O = commandeId(4);
    const media = new Media();
    const { storage, post, code, defi } = await ouvrir(O, { MEDIA_PHOTO: media });
    const conf = confirmation(O, defi);
    expect((await post('/ready', { code, confirmation: conf })).json).toMatchObject({ ok: true, status: 'ready' });
    expect(media.demandes).toHaveLength(1);

    expect((await post('/ready', { code, confirmation: conf })).json, 'the replay').toMatchObject({ ok: true, status: 'already_ready' });
    expect((await post('/ready', { code, confirmation: { ...conf, readinessChallenge: 'srch-autre' } })).json).toEqual({ ok: false, reason: 'already_ready' });
    expect((await post('/ready', { code: 'BK-PAS-UN-CODE', confirmation: conf })).status).toBe(401);
    expect((await post('/ready', { confirmation: conf })).status).toBe(401);

    // An order this supplier does not hold.
    const P = commandeId(5);
    await storage.put(`order:${P}`, { ...(storage.data.get(`order:${O}`) as object), orderId: P, supplierId: 'F-0099' });
    expect((await post('/ready', { code, confirmation: confirmation(P, defi) })).status).toBe(404);

    // A refused order.
    const Q = commandeId(6);
    await storage.put(`order:${Q}`, { ...(storage.data.get(`order:${O}`) as object), orderId: Q });
    await storage.put(`refus:${Q}`, { orderId: Q, supplierId: SUPPLIER, refusedAt: new Date().toISOString() });
    expect((await post('/ready', { code, confirmation: confirmation(Q, defi) })).json).toEqual({ ok: false, reason: 'refusee' });

    // A photo media never minted, and one that is not an image.
    const R = commandeId(7);
    await storage.put(`order:${R}`, { ...(storage.data.get(`order:${O}`) as object), orderId: R });
    expect((await post('/ready', { code, confirmation: confirmation(R, defi, `media/readiness/${R}`) })).json).toEqual({ ok: false, reason: 'photo_not_uploaded' });
    expect((await post('/ready', { code, confirmation: confirmation(R, defi, PHOTO, 'video/mp4') })).json).toEqual({ ok: false, reason: 'photo_not_uploaded' });
    expect((await post('/ready', { code, confirmation: { ...confirmation(R, defi), qty: 'un' } })).status).toBe(400);

    expect(media.demandes, 'not one claim more than the act that stored its photo').toHaveLength(1);
  });
});

describe('PHOTO-PROVISOIRE-1 — the claim itself', () => {
  const refs = (n: number): string[] => Array.from({ length: n }, (_, i) => `media/3c9e1f20-5a6b-4c7d-8e9f-${String(i).padStart(12, '0')}`);

  it('nothing to claim needs no media at all', async () => {
    expect(await garderLesPhotos(undefined, [])).toBe(true);
  });

  it('45 photos go in claims of at most 20, in order; all kept is true', async () => {
    const media = new Media();
    expect(await garderLesPhotos(media, refs(45))).toBe(true);
    expect(media.demandes.map((d) => d.length)).toEqual([20, 20, 5]);
    expect(media.demandes.flat()).toEqual(refs(45));
  });

  it('a claim media does not keep stops there: false, and the rest is never asked', async () => {
    const vus: number[] = [];
    let n = 0;
    const media: MediaPhoto = {
      fetch: async (request) => {
        vus.push(((await request.clone().json()) as { refs: string[] }).refs.length);
        n += 1;
        return n === 2 ? Response.json({ error: 'boom' }, { status: 500 }) : gardePhotos(request);
      },
    };
    expect(await garderLesPhotos(media, refs(45))).toBe(false);
    expect(vus).toEqual([20, 20]);
  });
});
