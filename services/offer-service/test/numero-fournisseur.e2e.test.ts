import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * ═══ THE SUPPLIER NUMBER HAS THE CANON'S SHAPE, OR NO CODE IS MADE ═══
 *
 * The supplier number travels to Séra, and the canon's `SupplierRefSchema`
 * allows only letters without accents, digits and dashes. The founder's mint
 * door now refuses any other number by name (400 `supplier_ref_shape`),
 * checked on the value EXACTLY as sent — the server trims nothing, so a
 * number with a space at either end is refused too. The broken-request
 * refusals before it are unchanged (`malformed`). Since founder choice 2
 * (batch 21) Boutik+ gives the numbers itself: a well-shaped number gets a
 * code only once the book has given it.
 *
 * The real offer Worker under Miniflare. The outcome is asked of the Worker's
 * own stored rows, read with it stopped — never taken from the answer alone.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'numero-fournisseur-'));
const OPS = 'test-fulfillment-ops-secret-numero';
const BON = 'F-0012';
/** The first number the book gives on an empty book. */
const DONNE = 'F-0001';
const REFUSES = ['F 0012', 'F-0012 ', ' F-0012', 'F_0012', 'É-1'] as const;

let mf: Miniflare | undefined = new Miniflare({
  modules: true,
  scriptPath: SCRIPT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS },
});
afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function frapper(corps: string) {
  const res = await mf!.dispatchFetch('http://o/fulfillment/supplier-code', {
    method: 'POST',
    headers: { Authorization: `Bearer ${OPS}`, 'Content-Type': 'application/json' },
    body: corps,
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const creer = (supplierId: unknown) => frapper(JSON.stringify({ supplierId }));

/* ── the Worker's own rows, read with it stopped (the effacer-vraiment reader) ── */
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
type RangeeKV = { key: string; value: Uint8Array };
/** Every stored row whose key starts with `prefixe`, decoded as the runtime wrote it. */
function rangeesSous(dir: string, prefixe: string): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const f of fichiersSous(dir).filter((x) => x.endsWith('.sqlite') && !x.includes('metadata'))) {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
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

describe('the founder mints a supplier code: only a number of the canon shape gets one', () => {
  it.each(REFUSES)('« %s » is refused by name: 400 supplier_ref_shape, no code', async (numero) => {
    const r = await creer(numero);
    expect(r.status, r.text).toBe(400);
    expect(r.json).toEqual({ ok: false, reason: 'supplier_ref_shape' });
  });

  it('a broken request is still « malformed », exactly as before (empty included)', async () => {
    for (const corps of [JSON.stringify({ supplierId: '' }), JSON.stringify({ supplierId: BON, note: 'x' }), JSON.stringify({ supplierId: 12 }), 'pas du json', 'null']) {
      const r = await frapper(corps);
      expect(r.status, corps).toBe(400);
      expect(r.json, corps).toEqual({ ok: false, reason: 'malformed' });
    }
  });

  it('« F-0012 », typed and never given, gets nothing (404 inconnu); the number the book gave at admission gets its code', async () => {
    const tape = await creer(BON);
    expect(tape.status, tape.text).toBe(404);
    expect(tape.json).toEqual({ ok: false, reason: 'inconnu' });
    const admis = await frapper(JSON.stringify({ nom: 'Awa Ouédraogo' }));
    expect(admis.status, admis.text).toBe(200);
    expect(admis.json['supplierId']).toBe(DONNE);
    const r = await creer(DONNE);
    expect(r.status, r.text).toBe(200);
    expect(r.json['ok']).toBe(true);
    expect(r.json['supplierId']).toBe(DONNE);
    expect(typeof r.json['code']).toBe('string');
  });

  it('ASK THE STORE: one code row, for the number given alone — none for a typed number or any refused one', async () => {
    const liste = await mf!.dispatchFetch('http://o/fulfillment/supplier-codes', { headers: { Authorization: `Bearer ${OPS}` } });
    expect(liste.status).toBe(200);
    const ids = ((await liste.json()) as { codes: { supplierId: string }[] }).codes.map((c) => c.supplierId);
    expect(ids).toEqual([DONNE]);

    await mf!.dispose();
    mf = undefined;
    const pointeurs = rangeesSous(persist, 'suppliercode:');
    expect([...pointeurs.keys()]).toEqual([`suppliercode:${DONNE}`]);
    const empreintes = [...rangeesSous(persist, 'codehash:').values()] as { supplierId: string }[];
    expect(empreintes.map((e) => e.supplierId)).toEqual([DONNE]);
  });
});
