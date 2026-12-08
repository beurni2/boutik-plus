import { describe, expect, it } from 'vitest';
import { FulfillmentDO } from '../worker/fulfillment-do.js';
import { StockageCompteur } from './doubles/stockage-compteur.js';
import { admettreAuCarnet } from './admettre.js';

/**
 * « SUPPRIMER DÉFINITIVEMENT » ERASES THE REGISTRY ROW AND THE CONTACT CARD IN
 * ONE WRITE.
 *
 * If the two were written apart and the second write were lost, the row would
 * be gone and the card kept: every later erase answers `inconnu`, and nothing
 * can reach the card again. So the erase names both keys in ONE delete, and a
 * refused delete leaves both rows exactly as they were, for the next press.
 *
 * workerd cannot be made to fail a write, so this drives the REAL
 * `FulfillmentDO` over the counting storage double (its bounds are at its top),
 * with `delete` refusing BEFORE it removes anything, as a refused multi-key
 * delete does on the platform. The routes' behaviour on real workerd is proven
 * in effacer-vraiment.e2e.test.ts. Every name and number here is a test value.
 */

const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const LIGNE = `suppliercode:${SUPPLIER}`;
const CARTE = `suppliercontact:${SUPPLIER}`;
const MESSAGE = 'sentinelle-ecriture-refusee';

/** Records every delete; refuses (removing nothing) any delete naming the card while `refuse` is true. */
class EffacementRefuse extends StockageCompteur {
  refuse = false;
  readonly effacements: string[][] = [];
  override async delete(keyOrKeys: string | string[]): Promise<boolean | number> {
    const cles = typeof keyOrKeys === 'string' ? [keyOrKeys] : [...keyOrKeys];
    this.effacements.push(cles);
    if (this.refuse && cles.includes(CARTE)) throw new Error(MESSAGE);
    return super.delete(keyOrKeys);
  }
}

async function ouvrir() {
  const storage = new EffacementRefuse();
  const book = new FulfillmentDO({ storage } as unknown as DurableObjectState);
  const post = async (path: string, body: unknown) => {
    const r = await book.fetch(new Request(`https://do${path}`, { method: 'POST', body: JSON.stringify(body) }));
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  expect((await admettreAuCarnet(book, 'Fournisseur Test')).supplierId).toBe(SUPPLIER);
  expect((await post('/supplier-contact', { supplierId: SUPPLIER, name: 'Fournisseur Test', phone: '00 00 00 09' })).json).toEqual({ ok: true, status: 'saved' });
  expect(storage.data.has(LIGNE) && storage.data.has(CARTE), 'both rows exist before the erase').toBe(true);
  return { storage, post };
}

describe('the erase removes the registry row and the contact card in one write', () => {
  it('one delete names both keys; no other delete names either', async () => {
    const { storage, post } = await ouvrir();
    expect((await post('/code/effacer', { supplierId: SUPPLIER })).json).toEqual({ ok: true, status: 'efface' });
    const lesDeux = storage.effacements.filter((cles) => cles.includes(LIGNE) || cles.includes(CARTE));
    expect(lesDeux).toEqual([[LIGNE, CARTE]]);
    expect(storage.data.has(LIGNE) || storage.data.has(CARTE), 'ASK THE STORAGE: both rows are gone').toBe(false);
  });

  it('a refused write keeps both rows; the next press erases both', async () => {
    const { storage, post } = await ouvrir();
    storage.refuse = true;
    await expect(post('/code/effacer', { supplierId: SUPPLIER })).rejects.toThrow(MESSAGE);
    expect({ ligne: storage.data.has(LIGNE), carte: storage.data.has(CARTE) }, 'ASK THE STORAGE: nothing of the erase is kept').toEqual({ ligne: true, carte: true });

    storage.refuse = false;
    expect((await post('/code/effacer', { supplierId: SUPPLIER })).json, 'the next press still finds him').toEqual({ ok: true, status: 'efface' });
    expect({ ligne: storage.data.has(LIGNE), carte: storage.data.has(CARTE) }, 'ASK THE STORAGE: both rows are gone').toEqual({ ligne: false, carte: false });
  });
});
