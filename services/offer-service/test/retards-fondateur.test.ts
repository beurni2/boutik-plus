import { describe, expect, it } from 'vitest';
import { FulfillmentDO } from '../worker/fulfillment-do.js';
import { StockageCompteur } from './doubles/stockage-compteur.js';

/**
 * MESSAGES-SHOP-ECHELLE — THE FOUNDER'S ALERTS READ THE WAITING LIST, NEVER THE WHOLE BOOK.
 *
 * `GET /retards` lists the messages still waiting past the hour: at most 50,
 * oldest first, and how many there are in all. It reads the pointers the walk
 * keeps beside every waiting message, and only the rows they name. A book
 * keeps every delivered message for ever (first-wins depends on it), so a
 * read that walked it would grow with every sale ever made.
 *
 * The REAL `FulfillmentDO` over the counting storage double (its bounds are
 * written at the top of `doubles/stockage-compteur.ts`). Rows are planted the
 * way the book writes them — a waiting row and its pointer side by side; what
 * the door answers on the real Worker is proven in fils-messages.e2e.test.ts.
 */

const HEURE = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

function livre(livres: number): { storage: StockageCompteur; book: FulfillmentDO; listes: (string | undefined)[]; now: number } {
  const storage = new StockageCompteur();
  const now = Date.now();
  const enAttente = (orderId: string, fait: string, il: number): void => {
    storage.data.set(`progressoutbox:${orderId}:${fait}`, {
      status: 'pending', event: { name: 'fulfillment.accepted.v1', payload: { orderId } }, attempts: 4,
      nextAttemptAt: now + HEURE, reason: 'refused_by_consumer', firstAttemptAt: now - il,
    });
    storage.data.set(`progresspending:${orderId}:${fait}`, 1);
  };
  // 60 late « accepté » (the oldest has the highest number), 5 waiting for less than the hour.
  for (let i = 0; i < 60; i += 1) enAttente(`ord-r-${String(i).padStart(3, '0')}`, 'accepted', 2 * HEURE + i * MINUTE);
  for (let i = 0; i < 5; i += 1) enAttente(`ord-tot-${i}`, 'accepted', 30 * MINUTE);
  // The counter's own leg is not a message the board names: never listed.
  enAttente('ord-rayon', 'rayon', 5 * HEURE);
  // The oldest late order was cancelled by the founder; one that is not listed was too.
  storage.data.set('refus:ord-r-059', { orderId: 'ord-r-059', supplierId: 'F-0001', refusedAt: 'x', par: 'fondateur' });
  storage.data.set('refus:ord-r-000', { orderId: 'ord-r-000', supplierId: 'F-0001', refusedAt: 'x', par: 'fondateur' });
  // What the book keeps for ever: delivered messages, no pointer.
  for (let i = 0; i < livres; i += 1) {
    storage.data.set(`progressoutbox:ord-d-${i}:accepted`, { status: 'delivered', event: {}, attempts: 1 });
  }
  const listes: (string | undefined)[] = [];
  const lister = storage.list.bind(storage);
  storage.list = (async (opts?: { prefix?: string }) => {
    listes.push(opts?.prefix);
    return lister(opts);
  }) as typeof storage.list;
  return { storage, book: new FulfillmentDO({ storage } as unknown as DurableObjectState), listes, now };
}

type Entree = { orderId: string; to: string; fact: string; since: string; retrying: boolean; refusPar?: string };

describe('GET /retards — his alerts', () => {
  it('at most 50 listed, oldest first, the total counting all; the founder’s own cancel named on its line', async () => {
    const { book, now } = livre(0);
    const res = await book.fetch(new Request('https://do/retards'));
    expect(res.status).toBe(200);
    const corps = (await res.json()) as { retards: Entree[]; total: number };
    expect(corps.total, 'the late messages, all of them').toBe(60);
    expect(corps.retards).toHaveLength(50);
    const ids = corps.retards.map((e) => e.orderId);
    expect(ids, 'oldest first: the 50 oldest of 60').toEqual(Array.from({ length: 50 }, (_, k) => `ord-r-${String(59 - k).padStart(3, '0')}`));
    expect(corps.retards[0]).toEqual({
      orderId: 'ord-r-059', to: 'shop-plus', fact: 'accepted', since: new Date(now - 2 * HEURE - 59 * MINUTE).toISOString(), retrying: true, refusPar: 'fondateur',
    });
    expect(corps.retards.filter((e) => e.refusPar !== undefined).map((e) => e.orderId)).toEqual(['ord-r-059']);
    expect(corps.retards.some((e) => e.orderId === 'ord-rayon' || e.orderId.startsWith('ord-tot-'))).toBe(false);
  });

  it('it reads the waiting list and the rows it names, never the whole book: the same cost with 0 or 3 000 delivered messages kept', async () => {
    const vide = livre(0);
    await vide.book.fetch(new Request('https://do/retards'));
    const plein = livre(3_000);
    await plein.book.fetch(new Request('https://do/retards'));
    expect(plein.listes, 'what it listed').toEqual(['progresspending:']);
    expect(plein.storage.rowsRead, `${plein.storage.rowsRead} rows read over 3 000 delivered messages, ${vide.storage.rowsRead} over none`).toBe(vide.storage.rowsRead);
    // 66 pointers listed, the 65 rows they name for the board's facts, the refusals of the 50 listed.
    expect(plein.storage.rowsRead).toBeLessThanOrEqual(66 + 65 + 50);
  });
});
