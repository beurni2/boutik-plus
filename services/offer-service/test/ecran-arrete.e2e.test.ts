import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre, type Admis } from './admettre.js';

/**
 * ECRAN-ARRETE-1 — A SUPPLIER'S PAGE THAT STOPPED, ON THE FOUNDER'S ALERTS.
 *
 * On the real offer Worker, by its own doors: the page says it under the
 * supplier's code, the founder's alerts (`GET /fulfillment/retards`) show it
 * with the supplier's name and number, and « J'ai vu » takes away what he saw,
 * nothing that came after.
 *
 * The outcome is asked of that same read, which answers the whole of what is
 * kept. Every name and number here is a test value.
 */

const persist = mkdtempSync(join(tmpdir(), 'ecran-arrete-'));
const OPS = 'test-fulfillment-ops-secret-ecran-arrete';
const INTAKE = 'test-fulfillment-write-secret-ecran-arrete';
const ERREUR = { erreur: 'TypeError', ou: ['index-1a2b3c4d:12:3456', 'index-1a2b3c4d:98:7'] };

const mf = new Miniflare({
  modules: true,
  scriptPath: 'dist/worker/worker.mjs',
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE },
});
afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function appel(method: 'GET' | 'POST', path: string, cle: string | null, body?: unknown) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { ...(cle === null ? {} : { Authorization: `Bearer ${cle}` }), 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json, cors: res.headers.get('Access-Control-Allow-Origin') };
}

interface Ligne { supplierId: string; nom: string; telephone: string; fois: number; dernier: string; erreur: string; ou: string[] }
const arrets = async (): Promise<Ligne[]> => {
  const r = await appel('GET', '/fulfillment/retards', OPS);
  expect(r.status, r.text).toBe(200);
  return r.json['ecrans'] as Ligne[];
};
const dire = (code: string | null, quoi: unknown = ERREUR) => appel('POST', '/fulfillment/ecran-arrete', code, quoi);
const vu = (supplierId: unknown, dernier: unknown, cle: string | null = OPS) =>
  appel('POST', '/fulfillment/ecran-arrete/vu', cle, { supplierId, dernier });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

let awa: Admis;
let issa: Admis;
beforeAll(async () => {
  awa = await admettre(mf, OPS, 'Fournisseur Test Un');
  issa = await admettre(mf, OPS, 'Fournisseur Test Deux');
  const carte = await appel('POST', '/fulfillment/supplier-contact', OPS, { supplierId: awa.supplierId, name: 'Fournisseur Test Un', phone: '00 00 00 01' });
  expect(carte.status, carte.text).toBe(200);
});

describe('a supplier’s page that stopped is told to the founder', () => {
  it('no page stopped: his alerts say so, with nothing else moved', async () => {
    const r = await appel('GET', '/fulfillment/retards', OPS);
    expect({ status: r.status, corps: r.json }).toEqual({ status: 200, corps: { retards: [], total: 0, ecrans: [] } });
  });

  it('two stops are one line: who, their number, how many times, when the last one was, and what it was', async () => {
    const avant = Date.now();
    const r = await dire(awa.code);
    expect({ status: r.status, corps: r.json, cors: r.cors }, r.text).toEqual({ status: 200, corps: { ok: true }, cors: '*' });
    const [une, ...autres] = await arrets();
    expect(autres).toEqual([]);
    expect(une).toEqual({ supplierId: awa.supplierId, nom: 'Fournisseur Test Un', telephone: '00 00 00 01', fois: 1, dernier: une!.dernier, ...ERREUR });
    expect(Date.parse(une!.dernier), 'the book’s own clock').toBeGreaterThanOrEqual(avant);
    expect(Date.parse(une!.dernier)).toBeLessThanOrEqual(Date.now());

    await pause(5);
    const autre = { erreur: 'RangeError', ou: [] };
    expect((await dire(awa.code, autre)).status).toBe(200);
    const [deux, ...reste] = await arrets();
    expect(reste, 'one line per supplier').toEqual([]);
    expect(deux).toEqual({ ...une, dernier: deux!.dernier, fois: 2, ...autre });
    expect(Date.parse(deux!.dernier)).toBeGreaterThan(Date.parse(une!.dernier));
  });

  it('the one that stopped last comes first; a supplier with no number is there all the same', async () => {
    await pause(5);
    expect((await dire(issa.code)).status).toBe(200);
    expect((await arrets()).map((l) => [l.supplierId, l.nom, l.telephone])).toEqual([
      [issa.supplierId, 'Fournisseur Test Deux', ''],
      [awa.supplierId, 'Fournisseur Test Un', '00 00 00 01'],
    ]);
  });

  it('« Vous » has a code from his first listing and no card: his page’s stop is there by his number alone', async () => {
    const MOI = 'supplier-founder-001';
    const mise = await appel('POST', '/offers', OPS, {
      commandId: 'ecran-arrete-vous', offerId: 'offer-ecran-arrete-vous',
      product: {
        id: 'pv-ecran-arrete-vous', supplierId: MOI, version: 1, name: 'Bogolan teint', productCode: 'FASO-EA1', facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: 'pv-ecran-arrete-vous', basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
        effective: '2026-07-10T00:00:00.000Z', expiry: '2099-12-31T00:00:00.000Z',
      },
      available: 1,
      asOf: '2026-12-25T08:00:00.000Z',
    });
    expect(mise.json['status'], mise.text).toBe('created');
    const sien = (await appel('POST', '/fulfillment/supplier-code/reveal', OPS, { supplierId: MOI })).json['code'] as string;
    await pause(5);
    expect((await dire(sien)).status).toBe(200);
    const [mienne] = await arrets();
    expect(mienne).toEqual({ supplierId: MOI, nom: '', telephone: '', fois: 1, dernier: mienne!.dernier, ...ERREUR });
    expect((await vu(MOI, mienne!.dernier)).json).toEqual({ ok: true });
  });

  it('only a live code says it: none, an unknown one, the founder’s own key get the one 401, and nothing is kept', async () => {
    const avant = await arrets();
    for (const cle of [null, 'ZZZZ-ZZZZ-ZZZZ', OPS, INTAKE]) {
      const r = await dire(cle);
      expect({ status: r.status, corps: r.json }, String(cle)).toEqual({ status: 401, corps: { ok: false, reason: 'unauthorized' } });
    }
    expect(await arrets()).toEqual(avant);
  });

  it('a page says the error’s name and places in the code, and nothing else: whatever could carry a person’s data is refused', async () => {
    const avant = await arrets();
    const rien = await appel('POST', '/fulfillment/ecran-arrete', awa.code);
    expect({ status: rien.status, corps: rien.json }).toEqual({ status: 400, corps: { ok: false, reason: 'malformed' } });
    const mauvais: readonly [string, unknown][] = [
      ['not JSON', 'une phrase'],
      ['a list', []],
      ['no name', { ou: [] }],
      ['no place', { erreur: 'Error' }],
      ['the error’s own message beside', { ...ERREUR, message: 'Cannot read properties of undefined' }],
      ['a name that is a sentence', { ...ERREUR, erreur: 'Cannot read x' }],
      ['an empty name', { ...ERREUR, erreur: '' }],
      ['a name past 40 letters', { ...ERREUR, erreur: 'E'.repeat(41) }],
      ['a name that is a number', { ...ERREUR, erreur: 7 }],
      ['places in one text', { ...ERREUR, ou: 'index-1a2b3c4d:12:3456' }],
      ['six places', { ...ERREUR, ou: Array.from({ length: 6 }, () => 'index-1a2b3c4d:1:1') }],
      ['a place that is a number', { ...ERREUR, ou: [12] }],
      ['a place with an address', { ...ERREUR, ou: ['https://boutik-plus-fournisseur.pages.dev/?code=ABC:1:1'] }],
      ['a place with words', { ...ERREUR, ou: ['Awa Traore:1:1'] }],
      ['a place with no line', { ...ERREUR, ou: ['index-1a2b3c4d'] }],
      ['a place in two lines', { ...ERREUR, ou: ['index-1a2b3c4d:1:1\nAwa'] }],
      ['a file name past 60 letters', { ...ERREUR, ou: [`${'f'.repeat(61)}:1:1`] }],
      ['a line past 7 digits', { ...ERREUR, ou: ['index-1a2b3c4d:12345678:1'] }],
    ];
    for (const [quoi, corps] of mauvais) {
      const r = await dire(awa.code, corps);
      expect({ status: r.status, corps: r.json }, quoi).toEqual({ status: 400, corps: { ok: false, reason: 'malformed' } });
    }
    expect(await arrets()).toEqual(avant);
    // The bounds themselves are in: 40 letters, 5 places, 60 letters, 7 digits.
    const juste = { erreur: 'E'.repeat(40), ou: Array.from({ length: 5 }, () => `${'f'.repeat(60)}:1234567:1234567`) };
    const r = await dire(issa.code, juste);
    expect(r.status, r.text).toBe(200);
    expect((await arrets()).find((l) => l.supplierId === issa.supplierId)).toMatchObject(juste);
  });
});

describe('« J’ai vu » takes away what he saw, nothing that came after', () => {
  it('a page that stopped again since he read stays on his alerts; the line he read leaves, and a later stop starts a new count', async () => {
    const lue = (await arrets()).find((l) => l.supplierId === awa.supplierId)!;
    await pause(5);
    expect((await dire(awa.code)).status).toBe(200);
    const encore = await vu(awa.supplierId, lue.dernier);
    expect({ status: encore.status, corps: encore.json }).toEqual({ status: 409, corps: { ok: false, reason: 'autre_arret' } });
    const presente = (await arrets()).find((l) => l.supplierId === awa.supplierId)!;
    expect(presente.fois, 'the new stop is counted with the first ones').toBe(3);

    const r = await vu(awa.supplierId, presente.dernier);
    expect({ status: r.status, corps: r.json }, r.text).toEqual({ status: 200, corps: { ok: true } });
    expect((await arrets()).map((l) => l.supplierId), 'the other supplier’s line stays').toEqual([issa.supplierId]);
    // Pressed twice, or on a second screen: what he asked for is already so.
    expect((await vu(awa.supplierId, presente.dernier)).json).toEqual({ ok: true });

    await pause(5);
    expect((await dire(awa.code)).status).toBe(200);
    const neuve = (await arrets()).find((l) => l.supplierId === awa.supplierId)!;
    expect(neuve.fois).toBe(1);
  });

  it('his key alone, and the exact shape', async () => {
    const avant = await arrets();
    for (const cle of [null, 'mauvaise-cle', awa.code, INTAKE]) {
      const r = await vu(awa.supplierId, avant[0]!.dernier, cle);
      expect({ status: r.status, corps: r.json }, String(cle)).toEqual({ status: 401, corps: { error: 'unauthorized' } });
    }
    for (const corps of [undefined, {}, { supplierId: awa.supplierId }, { dernier: avant[0]!.dernier }, { supplierId: '', dernier: avant[0]!.dernier }, { supplierId: 7, dernier: avant[0]!.dernier }, { supplierId: awa.supplierId, dernier: 7 }, { supplierId: awa.supplierId, dernier: avant[0]!.dernier, tout: true }]) {
      const r = await appel('POST', '/fulfillment/ecran-arrete/vu', OPS, corps);
      expect({ status: r.status, corps: r.json }, JSON.stringify(corps)).toEqual({ status: 400, corps: { ok: false, reason: 'malformed' } });
    }
    expect(await arrets()).toEqual(avant);
  });
});

describe('a supplier who leaves', () => {
  it('cut: their code says nothing more, and the line waits for his « J’ai vu »; erased: it goes with them', async () => {
    const avant = await arrets();
    expect(avant.map((l) => l.supplierId).sort()).toEqual([awa.supplierId, issa.supplierId].sort());
    expect((await appel('POST', '/fulfillment/supplier-code/revoke', OPS, { supplierId: issa.supplierId })).json).toMatchObject({ ok: true, status: 'revoked' });
    expect((await dire(issa.code)).status).toBe(401);
    expect(await arrets()).toEqual(avant);

    const efface = await appel('POST', '/fulfillment/supplier/effacer', OPS, { supplierId: issa.supplierId });
    expect(efface.status, efface.text).toBe(200);
    expect((await arrets()).map((l) => l.supplierId)).toEqual([awa.supplierId]);
  });
});
