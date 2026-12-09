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
