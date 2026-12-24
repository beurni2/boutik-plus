import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';

/**
 * ═══ A CONTACT CARD NEVER OUTLIVES ITS SUPPLIER ═══
 *
 * The founder keeps a card per supplier (a name and a phone). A card belongs
 * to a supplier the book knows: a card for a supplier the book does not know
 * is refused, so the console can never hold a phone number nothing can erase.
 * And a card an older release left behind with no supplier row is still
 * reached by « Supprimer définitivement »: the erase takes the card even when
 * the row is already gone. LIEU-GARDE-1: a card may also hold the shop's place;
 * saving the name or the number keeps it.
 *
 * The real offer Worker under Miniflare, through the founder's own routes.
 * ONE STATED FACT is planted: the book gets one test-only door that writes a
 * card row the way another release could leave it (an older one: a card with no
 * supplier row; the next one: a card with its place). Every other door is the
 * real book. The outcome is asked of
 * the console's list AND of the stored rows, read with the Worker stopped.
 * Every name and number here is a test value.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'carte-orpheline-'));
const OPS = 'test-fulfillment-ops-secret-carte-orpheline';
const ADMIS = 'F-0001'; // the number the book gives at the first admission
const INCONNU = 'F-0099'; // a number the book never gave
const ORPHELINE = { supplierId: 'F-0042', name: 'Fournisseur Test Ancien', phone: '00 00 00 42' };
/** A second left card, erased the way the console asks: a read-only step, then the erase step. */
const ORPHELINE_PAGES = { supplierId: 'F-0043', name: 'Fournisseur Test Ancien Deux', phone: '00 00 00 43' };

/** The real book, plus one door that writes a card the way another release left it. */
const ENTREE = `
import worker, { FulfillmentDO, OfferDO } from './worker.mjs';
export { OfferDO };
export default worker;
export class CarnetAncien extends FulfillmentDO {
  async fetch(request) {
    if (new URL(request.url).pathname === '/test/carte-laissee') {
      const carte = await request.json();
      await this.state.storage.put('suppliercontact:' + carte.supplierId, carte);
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
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS },
});
afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function ops(method: 'GET' | 'POST', path: string, body?: unknown) {
  const res = await mf!.dispatchFetch(`http://o${path}`, {
    method,
    headers: { Authorization: `Bearer ${OPS}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const cartesListees = async (): Promise<{ supplierId: string }[]> => {
  const res = await ops('GET', '/fulfillment/supplier-contacts');
  expect(res.status, res.text).toBe(200);
  return (res.json['contacts'] ?? []) as { supplierId: string }[];
};
const idsListes = async (): Promise<string[]> => (await cartesListees()).map((c) => c.supplierId).sort();

/** Leaves a card in the book's store, as another release did. */
async function laisser(carte: { supplierId: string }): Promise<void> {
  const ns = await mf!.getDurableObjectNamespace('FULFILLMENT');
  const pose = await ns.get(ns.idFromName('paid-orders')).fetch('https://do/test/carte-laissee', { method: 'POST', body: JSON.stringify(carte) });
  expect(pose.status).toBe(200);
}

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

beforeAll(async () => {
  expect((await admettre(mf!, OPS, 'Fournisseur Test Un')).supplierId).toBe(ADMIS);
  // The card an older release left: no supplier row behind it.
  for (const carte of [ORPHELINE, ORPHELINE_PAGES]) await laisser(carte);
});

describe('a contact card belongs to a supplier the book knows', () => {
  it('a card for a supplier the book never knew is refused, and nothing is stored', async () => {
    const r = await ops('POST', '/fulfillment/supplier-contact', { supplierId: INCONNU, name: 'Fournisseur Test Inconnu', phone: '00 00 00 99' });
    expect({ status: r.status, reason: r.json['reason'] }, r.text).toEqual({ status: 409, reason: 'inconnu' });
    expect(await idsListes(), 'the console lists no card for him').not.toContain(INCONNU);
  });

  it('a card for a supplier the book knows is still saved', async () => {
    const r = await ops('POST', '/fulfillment/supplier-contact', { supplierId: ADMIS, name: 'Fournisseur Test Un', phone: '00 00 00 01' });
    expect(r.status, r.text).toBe(200);
    expect(await idsListes()).toContain(ADMIS);
  });

  it('LIEU-GARDE-1 — a card that holds the shop\'s place, as the next release leaves it, keeps it when he saves the name or the number', async () => {
    const lieu = { pin: { lat: 12.3714, lng: -1.5197 }, zone: 'Gounghin', landmark: 'À côté de la pharmacie, portail bleu', directions: '', maskedRelay: '' };
    await laisser({ supplierId: ADMIS, name: 'Fournisseur Test Un', phone: '00 00 00 01', lieu } as { supplierId: string });
    const r = await ops('POST', '/fulfillment/supplier-contact', { supplierId: ADMIS, name: 'Fournisseur Test Un', phone: '00 00 00 11' });
    expect(r.status, r.text).toBe(200);
    expect((await cartesListees()).find((c) => c.supplierId === ADMIS)).toEqual({ supplierId: ADMIS, name: 'Fournisseur Test Un', phone: '00 00 00 11', lieu });
  });

  it('« Supprimer définitivement » reaches a card left with no supplier row: it answers as an erase, and the card leaves the list', async () => {
    expect(await idsListes(), 'the left card is on the console before the erase').toContain(ORPHELINE.supplierId);
    const efface = await ops('POST', '/fulfillment/supplier/effacer', { supplierId: ORPHELINE.supplierId });
    expect({ status: efface.status, corps: efface.json }, efface.text)
      .toEqual({ status: 200, corps: { ok: true, supplierId: ORPHELINE.supplierId, supprimes: 0, refs: [] } });
    expect(await idsListes()).not.toContain(ORPHELINE.supplierId);
    // Nothing is left: a second erase answers as for any unknown supplier.
    const encore = await ops('POST', '/fulfillment/supplier/effacer', { supplierId: ORPHELINE.supplierId });
    expect({ status: encore.status, reason: encore.json['reason'] }).toEqual({ status: 404, reason: 'inconnu' });
  });

  it('the console\'s two steps reach it too: the read-only step erases nothing, the erase step takes the card', async () => {
    const id = ORPHELINE_PAGES.supplierId;
    const verifie = await ops('POST', '/fulfillment/supplier/effacer', { supplierId: id, etape: 'verifier' });
    expect({ status: verifie.status, corps: verifie.json }, verifie.text).toEqual({ status: 200, corps: { ok: true, supplierId: id, verifie: true } });
    expect(await idsListes(), 'the read-only step erased nothing').toContain(id);
    const efface = await ops('POST', '/fulfillment/supplier/effacer', { supplierId: id, etape: 'effacer' });
    expect({ status: efface.status, corps: efface.json }, efface.text)
      .toEqual({ status: 200, corps: { ok: true, supplierId: id, supprimes: 0, refs: [], fini: true } });
    expect(await idsListes()).not.toContain(id);
  });

  it('ASK THE STORE: no card for the unknown supplier, none for the erased one; the known supplier keeps his', async () => {
    await mf!.dispose();
    mf = undefined;
    const cartes = rangeesSous(persist, 'suppliercontact:');
    expect([...cartes.keys()].sort()).toEqual([`suppliercontact:${ADMIS}`]);
  });
});
