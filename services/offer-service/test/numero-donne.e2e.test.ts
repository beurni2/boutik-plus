import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize, serialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, describe, expect, it } from 'vitest';
import { portePret } from './sera-pret.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ BOUTIK+ GIVES THE SUPPLIER NUMBER; THE NAME STAYS WITH THE FOUNDER ═══
 *
 * The founder admits a supplier by the name he types. The book gives the next
 * number itself (F-0001, F-0002… on an empty book; on his, after the highest
 * one already in use). A number is never given twice, even after a cut and an
 * erase. The typed name lives on the supplier's contact card only — his own
 * address book — and never becomes a key, a code row, or a byte of what leaves
 * for Séra. A typed number nobody was given gets nothing. Numbers already in
 * use stay as they are: « Changer son code » and « Redonner un code » still
 * name them.
 *
 * The real offer Worker under Miniflare. Outcomes are asked of the lists he
 * reads, of what reached Séra's door, and of the Worker's own stored rows read
 * with it stopped. The rows a previous release left behind (a number above
 * the count, an id written before numbers) are put in the stored book with
 * the Worker stopped, exactly as that release would have left them.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'numero-donne-'));
const OPS = 'test-fulfillment-ops-secret-donne';
const INTAKE = 'test-fulfillment-write-secret-donne';
const SERA_SECRET = 'test-sera-intake-secret-donne';
const SERA_BASE = 'http://sera.test';

const AWA = 'Awa Ouédraogo';
const ISSA = 'Issa Kaboré';
const MARIAM = 'Mariam Sawadogo';
const FATOU = 'Fatou Zongo';
const SALIF = 'Salif Compaoré';
/** Pieces of every name: none may sit anywhere but on a contact card. */
const MORCEAUX = ['Awa', 'Ouédraogo', 'Issa', 'Kaboré', 'Mariam', 'Sawadogo', 'Fatou', 'Zongo', 'Salif', 'Compaoré'];

const versSera: { url: string; body: string }[] = [];
/** Séra's « prêt » door: the shared stand-in (only Séra is reachable from this test). */
const porte = portePret();

const demarrer = (): Miniflare =>
  new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
    durableObjectsPersist: persist,
    bindings: {
      FULFILLMENT_OPS_SECRET: OPS,
      FULFILLMENT_WRITE_SECRET: INTAKE,
      SERA_INTAKE_BASE: SERA_BASE,
      SERA_INTAKE_SECRET: SERA_SECRET,
    },
    outboundService: async (request: Request) => {
      const body = await request.text();
      versSera.push({ url: request.url, body });
      const r = porte(body);
      return Response.json(r.body, { status: r.status });
    },
  });

let mf: Miniflare | undefined = demarrer();
afterAll(async () => {
  await mf?.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function appel(path: string, body?: unknown, cle: string = OPS) {
  const res = await mf!.dispatchFetch(`http://o${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const admettre = (nom: string) => appel('/fulfillment/supplier-code', { nom });
const reCode = (supplierId: string) => appel('/fulfillment/supplier-code', { supplierId });
const numeros = async (): Promise<string[]> => {
  const r = await appel('/fulfillment/supplier-codes');
  expect(r.status, r.text).toBe(200);
  return (r.json['codes'] as { supplierId: string }[]).map((c) => c.supplierId);
};
const carte = async (supplierId: string) => {
  const r = await appel('/fulfillment/supplier-contacts');
  expect(r.status, r.text).toBe(200);
  return (r.json['contacts'] as { supplierId: string; name: string; phone: string }[]).find((c) => c.supplierId === supplierId);
};

/* ── the Worker's own rows, with it stopped ── */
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
const magasins = (dir: string): string[] => fichiersSous(dir).filter((x) => x.endsWith('.sqlite') && !x.includes('metadata'));
type RangeeKV = { key: string; value: Uint8Array };
function toutesLesRangees(dir: string): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const f of magasins(dir)) {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
      if (db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() === undefined) continue;
      for (const r of db.prepare('select key, value from _cf_KV').all() as unknown as RangeeKV[]) {
        out.set(`${f}#${r.key}`, deserialize(Buffer.from(r.value)));
      }
    } finally {
      db.close();
    }
  }
  return out;
}
/** The order book is the store holding the code rows: the previous release's rows go there. */
function laisserCommeAvant(dir: string, rangees: Record<string, unknown>): void {
  const livres = magasins(dir).filter((f) => {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
      if (db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() === undefined) return false;
      return db.prepare("select 1 from _cf_KV where key like 'suppliercode:%'").get() !== undefined;
    } finally {
      db.close();
    }
  });
  expect(livres, 'exactly one stored book holds the code rows').toHaveLength(1);
  const db = new DatabaseSync(livres[0]!);
  try {
    const ecrire = db.prepare('insert into _cf_KV (key, value) values (?, ?)');
    for (const [cle, valeur] of Object.entries(rangees)) ecrire.run(cle, serialize(valeur));
  } finally {
    db.close();
  }
}

describe('the founder admits a supplier by name; Boutik+ gives the number', () => {
  let premierCode = '';
  let salif = { supplierId: '', code: '' };

  it('his first admission gets F-0001 and a code; the name he typed is on the contact card, never the number', async () => {
    const r = await admettre(AWA);
    expect(r.status, r.text).toBe(200);
    expect(r.json['ok']).toBe(true);
    expect(r.json['supplierId']).toBe('F-0001');
    expect(r.json['code']).toEqual(expect.any(String));
    premierCode = r.json['code'] as string;
    expect(await carte('F-0001')).toEqual({ supplierId: 'F-0001', name: AWA, phone: '' });
    expect(await numeros()).toEqual(['F-0001']);
  });

  it('the next admission gets the next number', async () => {
    const r = await admettre(ISSA);
    expect(r.status, r.text).toBe(200);
    expect(r.json['supplierId']).toBe('F-0002');
    expect(await carte('F-0002')).toMatchObject({ name: ISSA });
  });

  it('an empty name, a name too long for his card, or a name sent beside a number: 400 malformed, and no number is spent', async () => {
    for (const corps of [{ nom: '' }, { nom: '   ' }, { nom: 'x'.repeat(121) }, { nom: AWA, supplierId: 'F-0009' }, { nom: 12 }]) {
      const r = await appel('/fulfillment/supplier-code', corps);
      expect(r.status, JSON.stringify(corps)).toBe(400);
      expect(r.json, JSON.stringify(corps)).toEqual({ ok: false, reason: 'malformed' });
    }
    const r = await admettre(MARIAM);
    expect(r.status, r.text).toBe(200);
    expect(r.json['supplierId'], 'a refused request spent a number').toBe('F-0003');
  });

  it('a number nobody was given gets nothing: 404 inconnu, no code row', async () => {
    for (const typed of ['F-0099', 'F-0004', 'supplier-awa']) {
      const r = await reCode(typed);
      expect(r.status, `${typed}: ${r.text}`).toBe(404);
      expect(r.json).toEqual({ ok: false, reason: 'inconnu' });
    }
    expect(await numeros()).toEqual(['F-0001', 'F-0002', 'F-0003']);
  });

  it('« Changer son code » on a number in use: the same number, a new code, and the old code opens nothing', async () => {
    const r = await reCode('F-0001');
    expect(r.status, r.text).toBe(200);
    expect(r.json['supplierId']).toBe('F-0001');
    expect(r.json['code']).toEqual(expect.any(String));
    expect(r.json['code']).not.toBe(premierCode);
    expect((await appel('/fulfillment/mine', undefined, premierCode)).status, 'the old code still opens his door').toBe(401);
    expect((await appel('/fulfillment/mine', undefined, r.json['code'] as string)).status).toBe(200);
  });

  it('the highest number, cut then erased, is never given again: the next admission gets F-0004', async () => {
    expect((await appel('/fulfillment/supplier-code/revoke', { supplierId: 'F-0003' })).status).toBe(200);
    const efface = await appel('/fulfillment/supplier/effacer', { supplierId: 'F-0003' });
    expect(efface.status, efface.text).toBe(200);
    expect(await numeros()).toEqual(['F-0001', 'F-0002']);
    expect((await reCode('F-0003')).json, 'an erased number came back').toEqual({ ok: false, reason: 'inconnu' });
    const r = await admettre(FATOU);
    expect(r.status, r.text).toBe(200);
    expect(r.json['supplierId'], 'an erased number was given again').toBe('F-0004');
  });

  it('a cut supplier keeps his number: « Redonner un code » gives it back', async () => {
    expect((await appel('/fulfillment/supplier-code/revoke', { supplierId: 'F-0002' })).status).toBe(200);
    const r = await reCode('F-0002');
    expect(r.status, r.text).toBe(200);
    expect(r.json['supplierId']).toBe('F-0002');
  });

  it('numbers the previous release left stay, and the next number passes the highest one in use', async () => {
    await mf!.dispose();
    mf = undefined;
    laisserCommeAvant(persist, {
      'suppliercode:F-0012': { mintedAt: '2026-11-02T08:00:00.000Z', revokedAt: '2026-11-20T08:00:00.000Z' },
      'suppliercode:supplier-aicha-002': { mintedAt: '2026-08-02T08:00:00.000Z', revokedAt: '2026-09-01T08:00:00.000Z' },
    });
    mf = demarrer();
    const r = await admettre(SALIF);
    expect(r.status, r.text).toBe(200);
    expect(r.json['supplierId']).toBe('F-0013');
    salif = { supplierId: r.json['supplierId'] as string, code: r.json['code'] as string };
    const ancien = await reCode('supplier-aicha-002');
    expect(ancien.status, `an id in use before numbers lost its way back: ${ancien.text}`).toBe(200);
    expect(ancien.json['supplierId']).toBe('supplier-aicha-002');
  });

  it('the readiness fact that leaves for Séra names the number he was given and carries no byte of his name', async () => {
    expect(salif.supplierId, 'he was never admitted by name').toBe('F-0013');
    const code = salif.code;
    const PV = 'pv-donne-1';
    const cree = await appel('/offers', {
      commandId: 'seed-donne-1',
      offerId: 'offer-donne-1',
      product: {
        id: PV, supplierId: salif.supplierId, version: 1, name: 'Pagne tissé', productCode: 'FASO-D01', facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: PV, basePrice: 10_000, resellerCommission: 1_000, eligibleVariants: [], zones: [],
        effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
      },
      available: 3,
      asOf: '2026-12-01T08:00:00.000Z',
    });
    expect(cree.status, cree.text).toBe(200);
    const orderId = 'ord-donne-1';
    const intake = await appel('/fulfillment/order-confirmed', {
      name: 'order.confirmed.v1',
      envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: '2026-12-01T08:00:00.000Z', version: 'v1' },
      payload: { orderId, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: '2026-12-01T08:00:00.000Z', zoneTo: 'Gounghin', sellerBasePrice: 10_000 },
    }, INTAKE);
    expect(intake.status, intake.text).toBe(200);
    expect((await appel('/fulfillment/accept', { orderId }, code)).status).toBe(200);
    const defi = await appel('/fulfillment/ready/challenge', { orderId }, code);
    expect(defi.status, defi.text).toBe(200);
    const pret = await appel('/fulfillment/ready', {
      orderId, photoRef: { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'b'.repeat(64), mimeType: 'image/jpeg' },
      readinessChallenge: defi.json['challenge'], qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString(),
    }, code);
    expect(pret.status, pret.text).toBe(200);
    for (let i = 0; i < 80 && !versSera.some((v) => v.url === `${SERA_BASE}/intake/readiness`); i += 1) await new Promise((r) => setTimeout(r, 100));
    const fait = versSera.find((v) => v.url === `${SERA_BASE}/intake/readiness`);
    expect(fait, 'the readiness fact never left for Séra').toBeDefined();
    expect((JSON.parse(fait!.body) as { supplierRef?: unknown }).supplierRef).toBe(salif.supplierId);
    for (const v of versSera) for (const m of MORCEAUX) expect(v.body.includes(m), `« ${m} » left for ${v.url}`).toBe(false);
  });

  it('ASK THE STORE: code rows are keyed by the numbers given; a name lives only on its contact card', async () => {
    await mf!.dispose();
    mf = undefined;
    const rangees = toutesLesRangees(persist);
    const cle = (k: string): string => k.slice(k.indexOf('#') + 1);
    const codeRows = [...rangees.keys()].map(cle).filter((k) => k.startsWith('suppliercode:')).sort();
    expect(codeRows).toEqual([
      'suppliercode:F-0001', 'suppliercode:F-0002', 'suppliercode:F-0004', 'suppliercode:F-0012', 'suppliercode:F-0013',
      'suppliercode:supplier-aicha-002',
    ]);
    for (const [k, v] of rangees) {
      const texte = `${cle(k)} ${JSON.stringify(v)}`;
      const porte = MORCEAUX.filter((m) => texte.includes(m));
      if (porte.length > 0) expect(cle(k), `« ${porte.join(', ')} » is held outside a contact card`).toMatch(/^suppliercontact:F-\d{4}$/);
    }
    const cartes = [...rangees.keys()].map(cle).filter((k) => k.startsWith('suppliercontact:')).sort();
    expect(cartes, 'the erased supplier kept his card').toEqual([
      'suppliercontact:F-0001', 'suppliercontact:F-0002', 'suppliercontact:F-0004', 'suppliercontact:F-0013',
    ]);
  });
});
