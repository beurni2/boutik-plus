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
  // The release's own wake already walked the book once (MESSAGES-SHOP-ECHELLE):
  // what is measured here is every read after that one.
  storage.data.set('progresspending-bati', 'dev');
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
    expect(plein.listes, 'what it listed').toEqual(['progresspending:', 'ecran:']);
    expect(plein.storage.rowsRead, `${plein.storage.rowsRead} rows read over 3 000 delivered messages, ${vide.storage.rowsRead} over none`).toBe(vide.storage.rowsRead);
    // The release marker, 66 pointers listed, the 65 rows they name for the board's facts, the refusals of the 50 listed.
    expect(plein.storage.rowsRead).toBeLessThanOrEqual(1 + 66 + 65 + 50);
  });
});

/**
 * MESSAGES-SHOP-ECHELLE — A MESSAGE AN OLDER BUILD SET ASIDE IS ON HIS ALERTS
 * FROM THE FIRST READ OF A NEW RELEASE.
 *
 * Such a row has no pointer: the first wake of a new release walks the whole
 * book once and files it again. His alerts read the pointers only, so a read
 * before that wake missed what his board line already named « still tried ».
 * Now the read does that once-per-release walk itself when no wake has, and
 * wakes the walk so the row is tried at once.
 */
describe('GET /retards — the first read of a new release', () => {
  function ancienne(): { storage: StockageCompteur; book: FulfillmentDO; listes: (string | undefined)[]; premier: number } {
    const storage = new StockageCompteur();
    const premier = Date.now() - 2 * HEURE;
    storage.data.set('progresspending-bati', 'une-ancienne-release');
    // Set aside by an older build after Shop+ refused it, two hours ago: no pointer.
    storage.data.set('progressoutbox:ord-ancienne:accepted', {
      status: 'unsendable', reason: 'refused_by_consumer', attempts: 3, nextAttemptAt: 0, firstAttemptAt: premier,
      event: { name: 'fulfillment.accepted.v1', payload: { orderId: 'ord-ancienne' } },
    });
    const listes: (string | undefined)[] = [];
    const lister = storage.list.bind(storage);
    storage.list = (async (opts?: { prefix?: string }) => {
      listes.push(opts?.prefix);
      return lister(opts);
    }) as typeof storage.list;
    return { storage, book: new FulfillmentDO({ storage } as unknown as DurableObjectState), listes, premier };
  }

  it('before any wake: the message is listed, filed again with its pointer, and the walk is woken', async () => {
    const { storage, book, premier } = ancienne();
    const res = await book.fetch(new Request('https://do/retards'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      retards: [{ orderId: 'ord-ancienne', to: 'shop-plus', fact: 'accepted', since: new Date(premier).toISOString(), retrying: true }],
      total: 1,
      ecrans: [],
    });
    expect(storage.data.get('progressoutbox:ord-ancienne:accepted'), 'not filed again').toMatchObject({ status: 'pending', nextAttemptAt: 0 });
    expect(storage.data.get('progresspending:ord-ancienne:accepted'), 'no pointer').toBe(1);
    expect(storage.data.get('progresspending-bati'), 'the marker still names the older release').toBe('dev');
    expect(await storage.getAlarm(), 'the walk was not woken to try it').not.toBeNull();
  });

  it('once per release: the next read lists the waiting list only', async () => {
    const { book, listes } = ancienne();
    await book.fetch(new Request('https://do/retards'));
    expect(listes, 'the first read walks the book once').toContain('progressoutbox:');
    listes.length = 0;
    const res = await book.fetch(new Request('https://do/retards'));
    expect(((await res.json()) as { total: number }).total).toBe(1);
    expect(listes, 'a later read walked the book again').toEqual(['progresspending:', 'ecran:']);
  });
});
