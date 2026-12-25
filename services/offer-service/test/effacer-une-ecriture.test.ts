import { describe, expect, it } from 'vitest';
import { FulfillmentDO } from '../worker/fulfillment-do.js';
import { StockageCompteur } from './doubles/stockage-compteur.js';
import { admettreAuCarnet } from './admettre.js';

/**
 * « SUPPRIMER DÉFINITIVEMENT » ERASES THE REGISTRY ROW, THE CONTACT CARD AND
 * THE PAGE THAT STOPPED (ECRAN-ARRETE-1) IN ONE WRITE.
 *
 * If they were written apart and the second write were lost, the registry row
 * would be gone and the others kept: every later erase answers `inconnu`, and
 * nothing can reach the card again; the stopped page would stay on the
 * founder's console with only a number. So the erase names the three keys in
 * ONE delete, and a refused delete leaves the three rows exactly as they were,
 * for the next press.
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
const ECRAN = `ecran:${SUPPLIER}`;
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
  const admis = await admettreAuCarnet(book, 'Fournisseur Test');
  expect(admis.supplierId).toBe(SUPPLIER);
  expect((await post('/supplier-contact', { supplierId: SUPPLIER, name: 'Fournisseur Test', phone: '00 00 00 09' })).json).toEqual({ ok: true, status: 'saved' });
  expect((await post('/ecran-arrete', { code: admis.code, erreur: 'TypeError', ou: [] })).json).toEqual({ ok: true });
  const restent = () => [LIGNE, CARTE, ECRAN].filter((cle) => storage.data.has(cle));
  expect(restent(), 'the three rows exist before the erase').toEqual([LIGNE, CARTE, ECRAN]);
  return { storage, post, restent };
}

describe('the erase removes the registry row, the contact card and the page that stopped in one write', () => {
  it('one delete names the three keys; no other delete names any of them', async () => {
    const { storage, post, restent } = await ouvrir();
    expect((await post('/code/effacer', { supplierId: SUPPLIER })).json).toEqual({ ok: true, status: 'efface' });
    const lesTrois = storage.effacements.filter((cles) => [LIGNE, CARTE, ECRAN].some((cle) => cles.includes(cle)));
    expect(lesTrois).toEqual([[LIGNE, CARTE, ECRAN]]);
    expect(restent(), 'ASK THE STORAGE: the three rows are gone').toEqual([]);
  });

  it('a refused write keeps the three rows; the next press erases them', async () => {
    const { storage, post, restent } = await ouvrir();
    storage.refuse = true;
    await expect(post('/code/effacer', { supplierId: SUPPLIER })).rejects.toThrow(MESSAGE);
    expect(restent(), 'ASK THE STORAGE: nothing of the erase is kept').toEqual([LIGNE, CARTE, ECRAN]);

    storage.refuse = false;
    expect((await post('/code/effacer', { supplierId: SUPPLIER })).json, 'the next press still finds him').toEqual({ ok: true, status: 'efface' });
    expect(restent(), 'ASK THE STORAGE: the three rows are gone').toEqual([]);
  });
});
