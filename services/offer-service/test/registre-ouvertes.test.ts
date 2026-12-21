import { describe, expect, it } from 'vitest';
import { FulfillmentDO } from '../worker/fulfillment-do.js';
import { StockageCompteur } from './doubles/stockage-compteur.js';
import { admettreAuCarnet } from './admettre.js';

/**
 * THE SUPPLIER LIST COUNTS EACH SUPPLIER'S OPEN ORDERS WITHOUT READING THE
 * WHOLE BOOK EACH TIME.
 *
 * « Opérations » and « Produits » both read the supplier list (`/codes`), and
 * each row says how many of his paid orders are still open. That count is now
 * kept by the book in memory: built at a list read, and dropped at every write
 * to an order or to a mark that ends one, so the next read builds it again. A
 * later list read with no such write between costs the supplier rows, whatever
 * the number of orders ever paid.
 *
 * The REAL `FulfillmentDO` over the counting storage double (its bounds are
 * written at the top of `doubles/stockage-compteur.ts`): rows read are the
 * double's model of the meter, and what is asserted is what the cost grows
 * with.
 */

const FOURNISSEURS = 20;

async function livre(n: number): Promise<{ storage: StockageCompteur; book: FulfillmentDO }> {
  const storage = new StockageCompteur();
  const book = new FulfillmentDO({ storage } as unknown as DurableObjectState);
  // The founder admits each supplier by name; the book gives the number.
  const ids: string[] = [];
  for (let s = 0; s < FOURNISSEURS; s += 1) ids.push((await admettreAuCarnet(book, `Fournisseur ${s}`)).supplierId);
  for (let i = 0; i < n; i += 1) {
    const orderId = `ord-${String(i).padStart(6, '0')}`;
    const supplierId = ids[i % FOURNISSEURS]!;
    const r = await book.fetch(new Request('https://do/register', {
      method: 'POST',
      body: JSON.stringify({
        orderId, productVersionId: 'pv', offerVersion: 'v', paymentMode: 'FULL_PREPAY', paidAt: '2026-12-01T00:00:00.000Z',
        zoneTo: 'z', sellerBasePrice: 5_000, productName: 'p', supplierId, supplierResolved: true, correlationId: 'c', registeredAt: 'r',
      }),
    }));
    expect(r.status).toBe(200);
    // every other order is over: delivered
    if (i % 2 === 1) {
      const d = await book.fetch(new Request('https://do/delivered', { method: 'POST', body: JSON.stringify({ orderId, deliveredAt: '2026-12-02T00:00:00.000Z' }) }));
      expect(d.status).toBe(200);
    }
  }
  return { storage, book };
}

type Ligne = { supplierId: string; commandesOuvertes: number };
async function registre(book: FulfillmentDO): Promise<Ligne[]> {
  const res = await book.fetch(new Request('https://do/codes'));
  expect(res.status).toBe(200);
  return ((await res.json()) as { codes: Ligne[] }).codes;
}

describe('the supplier list read', () => {
  for (const n of [200, 2_000]) {
    it(`${n} orders paid, half of them over: after the first read, a list read costs the same whatever the book holds`, async () => {
      const { storage, book } = await livre(n);
      const premiere = await registre(book);
      expect(premiere.map((l) => l.commandesOuvertes)).toEqual(Array.from({ length: FOURNISSEURS }, (_, s) => (s % 2 === 0 ? n / FOURNISSEURS : 0)));
      storage.rowsRead = 0;
      const seconde = await registre(book);
      expect(seconde).toEqual(premiere);
      expect(storage.rowsRead, `a list read over ${n} orders read ${storage.rowsRead} rows`).toBeLessThanOrEqual(2 * FOURNISSEURS);
    });
  }

  it('an order that ends or a new one paid between two reads: the next read counts it', async () => {
    const { book } = await livre(200);
    const premiere = await registre(book);
    const [s0, s1] = [premiere[0]!, premiere[1]!];
    expect([s0.commandesOuvertes, s1.commandesOuvertes]).toEqual([10, 0]);

    const d = await book.fetch(new Request('https://do/delivered', { method: 'POST', body: JSON.stringify({ orderId: 'ord-000000', deliveredAt: '2026-12-03T00:00:00.000Z' }) }));
    expect(d.status).toBe(200);
    const apresLivraison = await registre(book);
    expect(apresLivraison.find((l) => l.supplierId === s0.supplierId)?.commandesOuvertes, 'a delivered order still counted open').toBe(9);

    const r = await book.fetch(new Request('https://do/register', {
      method: 'POST',
      body: JSON.stringify({
        orderId: 'ord-nouvelle', productVersionId: 'pv', offerVersion: 'v', paymentMode: 'FULL_PREPAY', paidAt: '2026-12-03T00:00:00.000Z',
        zoneTo: 'z', sellerBasePrice: 5_000, productName: 'p', supplierId: s1.supplierId, supplierResolved: true, correlationId: 'c', registeredAt: 'r',
      }),
    }));
    expect(r.status).toBe(200);
    const apresVente = await registre(book);
    expect(apresVente.find((l) => l.supplierId === s1.supplierId)?.commandesOuvertes, 'a new paid order not counted').toBe(1);
  });
});

/**
 * OUVERTES-COURANTES — the founder: « keep a running count. » The book keeps,
 * in memory, its open orders and their supplier, built once in the object's
 * life. After that, a write that names orders or a mark ending one re-reads
 * THOSE orders by key, so a list read after any act never lists the book again.
 */
describe('OUVERTES-COURANTES — after the first count, an act re-reads only the orders it names', () => {
  it('across accept, refuse, the founder’s cancel, delivery, return, pickup refusal, loss, facts told twice and an order retired: the numbers stay right, and no list read after the first lists an order or an end mark', async () => {
    const storage = new StockageCompteur();
    const lus: (string | undefined)[] = [];
    const lister = storage.list.bind(storage);
    storage.list = (async (opts?: { prefix?: string }) => {
      lus.push(opts?.prefix);
      return lister(opts);
    }) as typeof storage.list;
    const book = new FulfillmentDO({ storage } as unknown as DurableObjectState, {
      SERA_INTAKE_BASE: 'https://sera.test', SERA_INTAKE_SECRET: 'test-sera-ouvertes-secret',
    });
    // Séra's return check, at the network edge: « confirmé » for the code he says.
    const vrai = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://sera.test/intake/retour/verify') return Response.json({ ok: true, verdict: 'confirme' });
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch;
    try {
      const a = await admettreAuCarnet(book, 'Awa Ouédraogo');
      const b = await admettreAuCarnet(book, 'Fatou Sawadogo');
      const acte = async (chemin: string, corps: Record<string, unknown>): Promise<void> => {
        const r = await book.fetch(new Request(`https://do${chemin}`, { method: 'POST', body: JSON.stringify(corps) }));
        expect(r.status, `${chemin} ${JSON.stringify(corps)}: ${await r.clone().text()}`).toBe(200);
      };
      const payee = (orderId: string, supplierId: string) => acte('/register', {
        orderId, productVersionId: 'pv', offerVersion: 'v', paymentMode: 'FULL_PREPAY', paidAt: '2026-12-01T00:00:00.000Z',
        zoneTo: 'z', sellerBasePrice: 5_000, productName: 'p', supplierId, supplierResolved: true, correlationId: 'c', registeredAt: 'r',
      });
      for (let i = 1; i <= 7; i += 1) await payee(`ord-a${i}`, a.supplierId);
      for (let i = 1; i <= 2; i += 1) await payee(`ord-b${i}`, b.supplierId);

      const FERMANTS = ['order:', 'refus:', 'livraison:', 'retour:', 'ramassagerefus:', 'perdu:'];
      const compte = async (): Promise<[number, number, (string | undefined)[]]> => {
        lus.length = 0;
        const lignes = await registre(book);
        const n = (s: string) => lignes.find((l) => l.supplierId === s)?.commandesOuvertes;
        return [n(a.supplierId)!, n(b.supplierId)!, lus.filter((p) => p !== undefined && FERMANTS.some((f) => p.startsWith(f)))];
      };

      const [a0, b0, premiere] = await compte();
      expect([a0, b0]).toEqual([7, 2]);
      expect(premiere, 'the first count builds the set: it lists the orders once').toContain('order:');

      const etapes: [string, () => Promise<void>, number, number][] = [
        ['accept', () => acte('/accept', { code: a.code, orderId: 'ord-a1' }), 7, 2],
        ['his refusal', () => acte('/refuse', { code: a.code, orderId: 'ord-a2' }), 6, 2],
        ['the founder’s cancel', () => acte('/order/annuler', { orderId: 'ord-a3' }), 5, 2],
        ['delivery', () => acte('/delivered', { orderId: 'ord-a4', deliveredAt: '2026-12-02T00:00:00.000Z' }), 4, 2],
        ['return', () => acte('/retour/verify', { code: a.code, orderId: 'ord-a5', codeRetour: 'R3T-0UR' }), 3, 2],
        ['pickup refusal', () => acte('/pickup-refused', { orderId: 'ord-a6', at: '2026-12-02T00:00:00.000Z' }), 2, 2],
        ['loss', () => acte('/perdu', { orderId: 'ord-a7', lostAt: '2026-12-02T00:00:00.000Z' }), 1, 2],
        ['a new paid order', () => payee('ord-b3', b.supplierId), 1, 3],
        ['her refusal', () => acte('/refuse', { code: b.code, orderId: 'ord-b1' }), 1, 2],
        // Told twice: Shop+ delivers at least once, Séra's facts come again, a tap is repeated.
        ['a payment told again', () => payee('ord-b2', b.supplierId), 1, 2],
        ['a delivery told again', () => acte('/delivered', { orderId: 'ord-a4', deliveredAt: '2026-12-02T00:00:00.000Z' }), 1, 2],
        ['her refusal pressed again', () => acte('/refuse', { code: b.code, orderId: 'ord-b1' }), 1, 2],
        ['a loss told again', () => acte('/perdu', { orderId: 'ord-a7', lostAt: '2026-12-02T00:00:00.000Z' }), 1, 2],
        // Erased: an ended order leaves the book; the same order paid again is open again.
        ['an ended order retired', () => acte('/order/retirer', { orderId: 'ord-a4' }), 1, 2],
        ['the retired order paid again', () => payee('ord-a4', a.supplierId), 2, 2],
      ];
      for (const [nom, faire, attenduA, attenduB] of etapes) {
        await faire();
        storage.rowsRead = 0;
        const [na, nb, listes] = await compte();
        expect([na, nb], `after ${nom}`).toEqual([attenduA, attenduB]);
        expect(listes, `after ${nom}, the count listed the book again`).toEqual([]);
        expect(storage.rowsRead, `after ${nom}: ${storage.rowsRead} rows read`).toBeLessThanOrEqual(2 + 6 * 2);
      }
    } finally {
      globalThis.fetch = vrai;
    }
  });
});
