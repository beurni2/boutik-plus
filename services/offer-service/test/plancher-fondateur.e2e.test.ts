import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PORTES_FONDATEUR, gardesDuWorker } from './portes-fondateur.js';

/**
 * THE FOUNDER'S KEY HAS A FLOOR OF 32 CHARACTERS — on the real combined Worker
 * (dist/worker/worker.mjs) on workerd.
 *
 * A configured FULFILLMENT_OPS_SECRET (or its _NEXT) shorter than 32
 * characters counts as no key at all: every door his key opens answers
 * exactly — status, body, headers — as it does on a Worker where the key is
 * not set, even to a caller who presents that short value. A key of 32 opens.
 * And the book is asked, never the answer alone: an admission asked with a
 * short key gave no number.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const COURTE = 'test-ops-plancher-courte-b36-'.padEnd(31, 'k');
const JUSTE = 'test-ops-plancher-juste-b36-'.padEnd(32, 'j');
const LONGUE = 'test-ops-plancher-longue-b36-'.padEnd(40, 'l');
const LIMITE = 60_000;

const dossiers: string[] = [];
const ouvrir = (cles: { FULFILLMENT_OPS_SECRET?: string; FULFILLMENT_OPS_SECRET_NEXT?: string }): Miniflare => {
  const d = mkdtempSync(join(tmpdir(), 'plancher-fondateur-'));
  dossiers.push(d);
  return new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: d,
    bindings: { ...cles },
  });
};

let nonPosee!: Miniflare;
let courte!: Miniflare;
let suivanteCourte!: Miniflare;
let juste!: Miniflare;
let courteEtLongue!: Miniflare;

beforeAll(async () => {
  nonPosee = ouvrir({});
  courte = ouvrir({ FULFILLMENT_OPS_SECRET: COURTE });
  suivanteCourte = ouvrir({ FULFILLMENT_OPS_SECRET_NEXT: COURTE });
  juste = ouvrir({ FULFILLMENT_OPS_SECRET: JUSTE });
  courteEtLongue = ouvrir({ FULFILLMENT_OPS_SECRET: COURTE, FULFILLMENT_OPS_SECRET_NEXT: LONGUE });
  await Promise.all([nonPosee.ready, courte.ready, suivanteCourte.ready, juste.ready, courteEtLongue.ready]);
}, LIMITE);
afterAll(async () => {
  for (const m of [nonPosee, courte, suivanteCourte, juste, courteEtLongue]) await m?.dispose();
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});

/** The whole answer as a browser sees it: status, body and the headers it reads. */
async function reponse(m: Miniflare, porte: string, cle: string | null, corps?: unknown) {
  const [method, path] = porte.split(' ') as [string, string];
  const res = await m.dispatchFetch(`http://o${path}`, {
    method,
    headers: {
      ...(cle === null ? {} : { Authorization: `Bearer ${cle}` }),
      ...(corps === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
  });
  return {
    status: res.status,
    corps: await res.text(),
    cors: res.headers.get('Access-Control-Allow-Origin'),
    type: res.headers.get('Content-Type'),
  };
}

const NON = { status: 401, corps: JSON.stringify({ error: 'unauthorized' }), cors: '*', type: 'application/json' };

describe('the founder’s key has a floor of 32 characters', () => {
  it('the keys this suite configures are what their names say', () => {
    expect([COURTE.length, JUSTE.length, LONGUE.length]).toEqual([31, 32, 40]);
  });

  it('every place in the Worker that opens a door on his key goes through the one founder gate', () => {
    expect(gardesDuWorker()).toEqual({ parLaPorte: 23, enDirect: 1 });
  });

  it('a key of 31 characters — as the key or as its next value — opens no door, even to the caller who presents exactly it: each door answers byte for byte as with no key set', async () => {
    const vu: Record<string, unknown> = {};
    const attendu: Record<string, unknown> = {};
    for (const porte of PORTES_FONDATEUR) {
      const sansCle = await reponse(nonPosee, porte, COURTE);
      vu[porte] = {
        courte: await reponse(courte, porte, COURTE),
        suivanteCourte: await reponse(suivanteCourte, porte, COURTE),
        rien: await reponse(courte, porte, null),
      };
      attendu[porte] = { courte: sansCle, suivanteCourte: sansCle, rien: await reponse(nonPosee, porte, null) };
      // The baseline is the refusal itself, never two matching successes.
      expect(sansCle, porte).toEqual(NON);
    }
    expect(vu).toEqual(attendu);
  }, LIMITE);

  it('a key of exactly 32 characters opens every door; one character fewer opens none', async () => {
    const statuts: Record<string, { juste: number; moinsUn: number }> = {};
    for (const porte of PORTES_FONDATEUR) {
      statuts[porte] = {
        juste: (await reponse(juste, porte, JUSTE)).status,
        moinsUn: (await reponse(juste, porte, JUSTE.slice(0, -1))).status,
      };
    }
    expect(Object.entries(statuts).filter(([, s]) => s.juste === 401).map(([p]) => p), 'a 32-character key was refused').toEqual([]);
    expect(Object.values(statuts).map((s) => s.moinsUn)).toEqual(PORTES_FONDATEUR.map(() => 401));
  }, LIMITE);

  it('beside a short key, the long next value opens; an admission asked with the short key gives no number — asked of the book', async () => {
    const parCourte = await reponse(courteEtLongue, 'POST /fulfillment/supplier-code', COURTE, { nom: 'Mariam Kaboré' });
    const lireCodes = async (): Promise<string[]> => {
      const r = await reponse(courteEtLongue, 'GET /fulfillment/supplier-codes', LONGUE);
      expect(r.status, r.corps).toBe(200);
      return ((JSON.parse(r.corps) as { codes?: { supplierId: string }[] }).codes ?? []).map((c) => c.supplierId);
    };
    const apresCourte = await lireCodes();
    const parLongue = await reponse(courteEtLongue, 'POST /fulfillment/supplier-code', LONGUE, { nom: 'Mariam Kaboré' });
    const apresLongue = await lireCodes();
    expect({ parCourte, apresCourte, parLongue: parLongue.status, apresLongue }).toEqual({
      parCourte: NON,
      apresCourte: [],
      parLongue: 200,
      apresLongue: ['F-0001'],
    });
  }, LIMITE);
});
