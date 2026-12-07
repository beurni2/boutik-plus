import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';

/**
 * ═══ « SUPPRIMER DÉFINITIVEMENT » TAKES THE SUPPLIER'S CONTACT CARD WITH HIM ═══
 *
 * The founder keeps a card per supplier (a name and a phone) for his Commandes
 * tab. Erasing a supplier who left erases that card in the same write as his
 * registry row, so his name and number stop reaching the console, and the act
 * still cannot half-happen. Another supplier's card is not touched.
 *
 * The real offer Worker under Miniflare, through the founder's own routes. The
 * outcome is asked of the console's list AND of the Worker's own stored rows,
 * read with the Worker stopped — never taken from the erase's answer alone.
 * Every name and number here is a test value.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'effacer-vraiment-'));
const OPS = 'test-fulfillment-ops-secret-effacer';
// The numbers the book gives, in admission order (asserted at admission).
const PARTI = 'F-0001';
const RESTE = 'F-0002';
const CARTE_PARTI = { supplierId: PARTI, name: 'Fournisseur Test Un', phone: '00 00 00 01' };
const CARTE_RESTE = { supplierId: RESTE, name: 'Fournisseur Test Deux', phone: '00 00 00 02' };

let mf: Miniflare | undefined = new Miniflare({
  modules: true,
  scriptPath: SCRIPT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  durableObjectsPersist: persist,
  bindings: {
    OFFER_WRITE_SECRET: 'test-offer-write-secret-effacer',
    FULFILLMENT_WRITE_SECRET: 'test-fulfillment-write-secret-effacer',
    FULFILLMENT_OPS_SECRET: OPS,
  },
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
const idsListes = async (): Promise<string[]> => {
  const res = await ops('GET', '/fulfillment/supplier-contacts');
  expect(res.status, res.text).toBe(200);
  return ((res.json['contacts'] ?? []) as { supplierId: string }[]).map((c) => c.supplierId);
};

/* ── the Worker's own rows, read with it stopped (the reveil-pendant-tournee reader) ── */
function fichiersSous(dir: string): string[] {
  const trouves: string[] = [];
  const marcher = (d: string): void => {
    for (const nom of readdirSync(d)) {
      const p = join(d, nom);
      if (statSync(p).isDirectory()) marcher(p);
      else trouves.push(p);
    }
  };
  marcher(dir);
  return trouves;
}
const magasins = (dir: string): string[] => fichiersSous(dir).filter((f) => f.endsWith('.sqlite') && !f.includes('metadata'));
type RangeeKV = { key: string; value: Uint8Array };
/** Every stored row whose key starts with `prefixe`, decoded as the runtime wrote it. */
function rangeesSous(dir: string, prefixe: string): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const f of magasins(dir)) {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
      // An object that never wrote a row (here, the empty catalogue) has no table at all.
      if (db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() === undefined) continue;
      for (const r of db.prepare('select key, value from _cf_KV').all() as unknown as RangeeKV[]) {
        if (r.key.startsWith(prefixe)) out.set(r.key, deserialize(Buffer.from(r.value)));
      }
    } finally {
      db.close();
    }
  }
  return out;
}

describe('erasing a supplier who left erases his contact card in the same write', () => {
  it('his card leaves the console’s list and the stored rows; another supplier’s card stays', async () => {
    for (const carte of [CARTE_PARTI, CARTE_RESTE]) {
      expect((await admettre(mf!, OPS, carte.name)).supplierId).toBe(carte.supplierId);
    }
    for (const carte of [CARTE_PARTI, CARTE_RESTE]) {
      const saved = await ops('POST', '/fulfillment/supplier-contact', carte);
      expect(saved.status, saved.text).toBe(200);
    }
    expect((await idsListes()).sort(), 'both cards are on the console before the erase').toEqual([PARTI, RESTE]);

    // The erase is a second step after « couper l'accès », as on his screen.
    expect((await ops('POST', '/fulfillment/supplier-code/revoke', { supplierId: PARTI })).status).toBe(200);
    const efface = await ops('POST', '/fulfillment/supplier/effacer', { supplierId: PARTI });
    expect({ status: efface.status, corps: efface.json }, 'the erase answers as it always has')
      .toEqual({ status: 200, corps: { ok: true, supplierId: PARTI, supprimes: 0, refs: [] } });

    const apres = await idsListes();
    // A second erase of the same supplier answers as before: he is unknown.
    const encore = await ops('POST', '/fulfillment/supplier/effacer', { supplierId: PARTI });
    expect({ status: encore.status, reason: encore.json['reason'] }).toEqual({ status: 404, reason: 'inconnu' });

    await mf!.dispose();
    mf = undefined;
    const cartes = rangeesSous(persist, 'suppliercontact:');
    const registre = rangeesSous(persist, 'suppliercode:');

    expect.soft(apres, 'the console no longer lists his card; the other card is still there').toEqual([RESTE]);
    expect(registre.has(`suppliercode:${PARTI}`), 'his registry row is gone').toBe(false);
    expect(registre.has(`suppliercode:${RESTE}`), 'the other supplier is untouched').toBe(true);
    expect([...cartes.keys()], 'ASK THE STORE: no card row is left for him').toEqual([`suppliercontact:${RESTE}`]);
    expect(cartes.get(`suppliercontact:${RESTE}`), 'the other card is stored exactly as saved').toEqual(CARTE_RESTE);
  });
});
