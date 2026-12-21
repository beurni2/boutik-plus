import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ A SUPPLIER'S ONE PLACE IS HELD BY HIS ORDER'S LIVE HOLDS, AND BY NOTHING ELSE ═══
 *
 * Founder choice 1 (batch 21), behind his switch (OFF until he turns it on):
 * a supplier he has not checked may have one open order. When a buyer's
 * payment starts, the order takes his one place before a unit is set aside;
 * when the counter refuses, or the hold is given back, the place goes back.
 *
 * The same order may ask again (Shop+ retries). Its place is held under the
 * id of that order's hold live at the counter: a retry the counter refuses
 * leaves it there; a retry the counter accepts moves the hold to the new id,
 * and the place follows. Giving back that id frees the place at once — never
 * only when the hold's time runs out — and an id the counter has moved on
 * from frees nothing.
 *
 * The place's stored row has a new name. A row an older release wrote under
 * the old name is still honoured and still given back. (Nothing is written
 * under either name while the switch is off.)
 *
 * The real offer Worker under Miniflare. ONE STATED FACT is planted: one
 * test-only door on the book writes a place row under the old name, the way
 * an older release wrote it. The stored rows are read with the Worker stopped.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'place-provisoire-'));
const OPS = 'test-fulfillment-ops-secret-place';
const INTAKE = 'test-fulfillment-write-secret-place';
const READ = 'test-supply-read-secret-place';
const ANCIEN = 'retenueprovisoire:';
const NOUVEAU = 'placeprovisoire:';

const ENTREE = `
import worker, { FulfillmentDO, OfferDO } from './worker.mjs';
export { OfferDO };
export default worker;
export class CarnetAncien extends FulfillmentDO {
  async fetch(request) {
    if (new URL(request.url).pathname === '/test/place-ancienne') {
      const p = await request.json();
      await this.state.storage.put('${ANCIEN}' + p.supplierId, { orderId: p.orderId, reservationId: p.reservationId, expiresAt: p.expiresAt });
      return Response.json({ ok: true });
    }
    return super.fetch(request);
  }
}
`;

let mf: Miniflare | undefined = new Miniflare({
  modules: [
    { type: 'ESModule', path: 'entree.mjs', contents: ENTREE },
    { type: 'ESModule', path: 'worker.mjs', contents: readFileSync(SCRIPT, 'utf8') },
  ],
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'CarnetAncien' },
  serviceBindings: { MEDIA_PHOTO: gardePhotos },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, SUPPLY_READ_SECRET: READ },
});
afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function appel(method: 'GET' | 'POST', path: string, body: unknown, cle: string) {
  const res = await mf!.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cle}` },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const retenir = (pv: string, reservationId: string, orderId: string) =>
  appel('POST', '/fulfillment/stock-hold', { productVersionId: pv, reservationId, orderId }, INTAKE);
const rendre = (pv: string, reservationId: string) =>
  appel('POST', '/fulfillment/stock-hold/release', { productVersionId: pv, reservationId, reason: 'payment_failed' }, INTAKE);

/** Every stored row whose key starts with `prefixe`, decoded as the runtime wrote it, with the Worker stopped. */
function rangeesSous(dir: string, prefixe: string): Map<string, unknown> {
  const fichiers: string[] = [];
  const marcher = (d: string): void => {
    for (const nom of readdirSync(d)) {
      const p = join(d, nom);
      if (statSync(p).isDirectory()) marcher(p);
      else fichiers.push(p);
    }
  };
  marcher(dir);
  const out = new Map<string, unknown>();
  for (const f of fichiers.filter((x) => x.endsWith('.sqlite') && !x.includes('metadata'))) {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
      if (db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() === undefined) continue;
      for (const r of db.prepare('select key, value from _cf_KV').all() as unknown as { key: string; value: Uint8Array }[]) {
        if (r.key.startsWith(prefixe)) out.set(r.key, deserialize(Buffer.from(r.value)));
      }
    } finally {
      db.close();
    }
  }
  return out;
}

const fournisseurs: string[] = [];
beforeAll(async () => {
  for (const [i, nom] of ['Awa Ouédraogo', 'Issa Kaboré', 'Mariam Sawadogo', 'Salif Compaoré'].entries()) {
    const admis = await admettre(mf!, OPS, nom);
    fournisseurs.push(admis.supplierId);
    for (const [lettre, stock] of [['a', 5], ['b', 5]] as const) {
      const pv = `pv-place-${i}-${lettre}`;
      const r = await appel('POST', '/offers', {
        commandId: `seed-${pv}`, offerId: `offer-${pv}`,
        product: {
          id: pv, supplierId: admis.supplierId, version: 1, name: `Pagne ${pv}`, productCode: pv.toUpperCase(), facts: {},
          category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
        },
        draft: {
          productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
          effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
        },
        available: stock, assets: PHOTOS, asOf: new Date().toISOString(),
      }, OPS);
      expect(r.status, r.text).toBe(200);
    }
  }
  expect((await appel('POST', '/fulfillment/limite-provisoire', { actif: true }, OPS)).status).toBe(200);
}, 60_000);

/** His access, cut and given back by the founder's own acts: his products leave sale, then return. */
const couper = (supplierId: string) => appel('POST', '/fulfillment/supplier-code/revoke', { supplierId }, OPS);
const redonner = (supplierId: string) => appel('POST', '/fulfillment/supplier-code', { supplierId }, OPS);

describe('the same order asks again and the counter refuses', () => {
  it('while its first hold is live, the place stays his; once that hold is given back, the next order holds at once', async () => {
    const f = fournisseurs[0]!;
    expect((await retenir('pv-place-0-b', 'res-0-1', 'ord-0-x')).status).toBe(200);
    // His products leave sale: the counter refuses any NEW hold, and keeps the one set aside.
    expect((await couper(f)).status).toBe(200);
    const encore = await retenir('pv-place-0-b', 'res-0-2', 'ord-0-x');
    expect({ status: encore.status, error: encore.json['error'] }, `the counter must refuse a new hold off sale: ${encore.text}`)
      .toEqual({ status: 409, error: 'unavailable' });

    const pendant = await retenir('pv-place-0-a', 'res-0-3', 'ord-0-y');
    expect({ status: pendant.status, json: pendant.json }, `the first hold still lives: ${pendant.text}`)
      .toEqual({ status: 409, json: { error: 'one_open_order' } });

    // Her payment fails: Shop+ gives back the hold that is live at the counter.
    expect((await rendre('pv-place-0-b', 'res-0-1')).status).toBe(200);
    expect((await redonner(f)).status).toBe(200);
    const apres = await retenir('pv-place-0-a', 'res-0-3', 'ord-0-y');
    expect(apres.status, `the place outlived the order's last live hold: ${apres.text}`).toBe(200);
  });

  it('the counter moves the same order\'s hold to its new id: the place follows it, the old id frees nothing, the new one frees it', async () => {
    expect((await retenir('pv-place-1-b', 'res-1-1', 'ord-1-x')).status).toBe(200);
    expect((await retenir('pv-place-1-b', 'res-1-2', 'ord-1-x')).status).toBe(200);
    expect((await rendre('pv-place-1-b', 'res-1-1')).status).toBe(200);
    const pendant = await retenir('pv-place-1-a', 'res-1-3', 'ord-1-y');
    expect(pendant.status, `the hold live at the counter was forgotten: ${pendant.text}`).toBe(409);
    expect((await rendre('pv-place-1-b', 'res-1-2')).status).toBe(200);
    const apres = await retenir('pv-place-1-a', 'res-1-3', 'ord-1-y');
    expect(apres.status, `the place outlived the hold live at the counter: ${apres.text}`).toBe(200);
  });
});

describe('a new order whose hold the counter refuses', () => {
  it('gives the place back at once: the next order holds without waiting for any expiry', async () => {
    const f = fournisseurs[3]!;
    expect((await couper(f)).status).toBe(200);
    const refuse = await retenir('pv-place-3-b', 'res-3-1', 'ord-3-x');
    expect({ status: refuse.status, error: refuse.json['error'] }, refuse.text).toEqual({ status: 409, error: 'unavailable' });
    expect((await redonner(f)).status).toBe(200);
    const apres = await retenir('pv-place-3-a', 'res-3-2', 'ord-3-y');
    expect(apres.status, `a refused hold kept the place: ${apres.text}`).toBe(200);
  });
});

describe('a word from the counter about an id the place is not held under', () => {
  it('moves nothing: the place stays under its own id, and the id named frees nothing', async () => {
    // The place of the order above is held under res-3-2. The book is told,
    // on its own route, the way the Worker tells it, that a hold moved from an
    // id the place does not carry (a word that arrives after the place changed).
    const book = await mf!.getDurableObjectNamespace('FULFILLMENT');
    const stub = book.get(book.idFromName('paid-orders'));
    const suivre = await stub.fetch('https://do/limite-provisoire/suivre', {
      method: 'POST',
      body: JSON.stringify({ supplierId: fournisseurs[3], de: 'res-3-ailleurs', vers: 'res-3-vers', expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() }),
    });
    expect(suivre.status).toBe(200);
    expect((await rendre('pv-place-3-a', 'res-3-vers')).status).toBe(200);
    const autre = await retenir('pv-place-3-b', 'res-3-4', 'ord-3-z');
    expect({ status: autre.status, json: autre.json }, `the place moved to an id it was never held under: ${autre.text}`)
      .toEqual({ status: 409, json: { error: 'one_open_order' } });
  });
});

describe('a place row an older release wrote under the old name', () => {
  it('is still honoured, and still given back', async () => {
    const book = (await mf!.getDurableObjectNamespace('FULFILLMENT'));
    const stub = book.get(book.idFromName('paid-orders'));
    const pose = await stub.fetch('https://do/test/place-ancienne', {
      method: 'POST',
      body: JSON.stringify({ supplierId: fournisseurs[2], orderId: 'ord-2-ancien', reservationId: 'res-2-ancien', expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() }),
    });
    expect(pose.status).toBe(200);
    const pendant = await retenir('pv-place-2-b', 'res-2-1', 'ord-2-y');
    expect({ status: pendant.status, json: pendant.json }, pendant.text).toEqual({ status: 409, json: { error: 'one_open_order' } });
    expect((await rendre('pv-place-2-b', 'res-2-ancien')).status).toBe(200);
    const apres = await retenir('pv-place-2-b', 'res-2-1', 'ord-2-y');
    expect(apres.status, `the old row was never given back: ${apres.text}`).toBe(200);
  });

  it('ASK THE STORE: this release writes only the new name, and the old row is gone once given back', async () => {
    await mf!.dispose();
    mf = undefined;
    const nouveaux = rangeesSous(persist, NOUVEAU);
    const anciens = rangeesSous(persist, ANCIEN);
    expect([...anciens.keys()], 'a row under the old name').toEqual([]);
    expect([...nouveaux.keys()].sort(), 'the places held at the end, under the new name').toEqual(
      fournisseurs.map((f) => `${NOUVEAU}${f}`).sort(),
    );
  });
});
