import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';

/**
 * ═══ REMISE-A-ZERO — THE FRESH START empties both books of offer-service,
 *     behind its own one-run key ═══
 *
 * The founder's card (2026-12-10 16:43 UTC, « All three apps and the fund
 * desk »): every Boutik+ book is erased once, the paid-order book included.
 *
 * The real combined Worker (`dist/worker/worker.mjs`, built by `pretest`) on
 * workerd, both Durable Objects bound as SQLite exactly as wrangler.toml
 * declares them. Nothing is stubbed. Data is written through the service's
 * own routes (a supplier admitted, an offer published), and « it is gone » is
 * asked of the service's own reads: the founder's inventory, the offer's
 * journal, the supplier registry — and the next admission is numbered
 * F-0001 again.
 *
 * Then end to end: the workflow's own driver (scripts/remise-a-zero.mjs) run
 * as a process against this Worker, with Cloudflare's object list played by a
 * local stand-in. THE STAND-IN'S BOUNDS: it answers only the three reads the
 * driver makes, in the shapes Cloudflare documents (`success`, `result`, and
 * `result_info.cursor` for the object list, paged one object at a time). The
 * objects it lists for a class are the ones miniflare has written on disk for
 * that class (every object ever reached, as Cloudflare lists them), and it
 * says an object « holds data » exactly when that class's book, read through
 * the service's own routes, still holds something: the offer book when the
 * inventory or the seeded offer's journal answers one; the paid-order book
 * when the registry lists a supplier. It never claims anything about
 * Cloudflare's timing.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DRIVER = join(ROOT, 'scripts', 'remise-a-zero.mjs');
const WORKFLOW = join(ROOT, '.github', 'workflows', 'remise-a-zero.yml');
const COMPAT = ((): string => {
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'));
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();
const LIMIT = 120_000;

const CLE = 'test-remise-cle-b26-une-seule-run';
const CLE_JUMELLE = 'test-remise-cle-b26-jumelle-refusee';
const OPS = 'test-ops-remise-b26-kkkkkkkkkkkkkkkkkk';
const READ = 'test-lecture-remise-b26';
const INTAKE = 'test-intake-remise-b26';
const RESTAURATION = 'test-restauration-cle-b26';
const AUTRE = 'test-autre-cle-b26';
const ZERO = '00000000-00000000-00000000-00000000000000000000000000000000';

const SUPPLIER = 'F-0001';
const OFFER_ID = 'offre-remise-b26';
const PV = 'pv-remise-b26';
const BOOK = 'paid-orders';
const SEED = {
  commandId: 'seed-remise-b26',
  offerId: OFFER_ID,
  product: {
    id: PV, supplierId: SUPPLIER, version: 1, name: 'Pagne tissé (remise)', productCode: 'FASO-RAZ1', facts: {},
    category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: PV, basePrice: 9_000, resellerCommission: 900, eligibleVariants: [], zones: [],
    effective: '2026-07-10T00:00:00.000Z', expiry: '2027-06-30T00:00:00.000Z',
  },
  available: 4,
  asOf: '2026-11-20T08:00:00.000Z',
};

/* ─────────────────── what wrangler.toml declares, read from the file ─────────────────── */

const cfg = unstable_readConfig({ config: TOML });
const SQLITE = new Set((cfg.migrations ?? []).flatMap((m) => m.new_sqlite_classes ?? []));
const LIAISONS = cfg.durable_objects.bindings.filter((b) => SQLITE.has(b.class_name));
const DURABLES = Object.fromEntries(LIAISONS.map((b) => [b.name, { className: b.class_name, useSQLite: true }]));

/* ─────────────────────────────── the harness ─────────────────────────────── */

interface Banc { readonly mf: Miniflare; readonly persist: string }
const ouverts: Banc[] = [];
const serveurs: Server[] = [];
afterAll(async () => {
  for (const s of serveurs) s.close();
  for (const o of ouverts.splice(0)) {
    await o.mf.dispose();
    rmSync(o.persist, { recursive: true, force: true });
  }
}, LIMIT);

function ouvrir(cle: string | null = CLE): Banc {
  const persist = mkdtempSync(join(tmpdir(), 'remise-offres-'));
  const bindings: Record<string, string> = {
    FULFILLMENT_OPS_SECRET: OPS, SUPPLY_READ_SECRET: READ, FULFILLMENT_WRITE_SECRET: INTAKE,
    RESTAURATION_CLE: RESTAURATION, REMISE_A_ZERO_CLE_NEXT: CLE_JUMELLE,
  };
  if (cle !== null) bindings['REMISE_A_ZERO_CLE'] = cle;
  const mf = new Miniflare({ modules: true, scriptPath: SCRIPT, compatibilityDate: COMPAT, durableObjects: DURABLES, durableObjectsPersist: persist, bindings });
  const banc = { mf, persist };
  ouverts.push(banc);
  return banc;
}

/** Every object miniflare has written for a class: one `<id>.sqlite` per object ever reached. */
function objetsSurDisque(b: Banc, classe: string): string[] {
  let noms: string[];
  try {
    noms = readdirSync(join(b.persist, `-${classe}`));
  } catch {
    return [];
  }
  return noms.flatMap((n) => /^([0-9a-f]{64})\.sqlite$/.exec(n)?.[1] ?? []).sort();
}
const tousLesObjets = (b: Banc): string[] => LIAISONS.flatMap((l) => objetsSurDisque(b, l.class_name));

interface Reponse { status: number; text: string; json: Record<string, unknown> }
async function appel(b: Banc, methode: string, chemin: string, entetes: Record<string, string> = {}, corps?: string): Promise<Reponse> {
  const res = await b.mf.dispatchFetch(`http://o${chemin}`, { method: methode, headers: entetes, ...(corps !== undefined ? { body: corps } : {}) });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // not JSON
  }
  return { status: res.status, text, json };
}
const vu = (r: Reponse): string => `${r.status} ${r.text}`;

/** The door, as the driver calls it. `cle: null` sends no Authorization. */
function porte(b: Banc, corps: unknown, cle: string | null = CLE, methode = 'POST'): Promise<Reponse> {
  const entetes: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cle !== null) entetes['Authorization'] = `Bearer ${cle}`;
  return appel(b, methode, '/ops/remise-a-zero', entetes, methode === 'GET' || methode === 'HEAD' ? undefined : JSON.stringify(corps));
}

const fondateur = { Authorization: `Bearer ${OPS}`, 'Content-Type': 'application/json' };
async function remplir(b: Banc): Promise<void> {
  const admis = await admettre(b.mf, OPS, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  const offre = await appel(b, 'POST', '/offers', fondateur, JSON.stringify(SEED));
  expect(offre.status, offre.text).toBe(200);
}

/** What the two books hold, asked of the service's own reads. */
async function contenu(b: Banc): Promise<{ offres: number; journal: number; fournisseurs: number }> {
  const inv = await appel(b, 'GET', '/offers/inventaire', fondateur);
  const journal = await appel(b, 'GET', `/offers/journal?offerId=${OFFER_ID}`, fondateur);
  const carnet = await appel(b, 'GET', '/fulfillment/supplier-codes', fondateur);
  expect(inv.status, inv.text).toBe(200);
  expect([200, 404], journal.text).toContain(journal.status);
  expect(carnet.status, carnet.text).toBe(200);
  return {
    offres: (inv.json['items'] as unknown[]).length,
    journal: journal.status === 200 ? (journal.json['rows'] as unknown[]).length : 0,
    fournisseurs: (carnet.json['codes'] as unknown[]).length,
  };
}
const VIDE = { offres: 0, journal: 0, fournisseurs: 0 };

async function idDe(b: Banc, liaison: string, nom: string): Promise<string> {
  const ns = await b.mf.getDurableObjectNamespace(liaison);
  return ns.idFromName(nom).toString();
}

const REFUS = '401 {"error":"unauthorized"}';
const INTROUVABLE = '404 {"ok":false,"raison":"introuvable"}';
const empreinte = (classe: string, id: string): string => createHash('sha256').update(`${classe}:${id}`, 'utf8').digest('hex');
const invalide = (champ: string): string => `400 ${JSON.stringify({ ok: false, raison: 'champ_invalide', champ })}`;

/* ═══════════════════════════ the class list ═══════════════════════════ */

describe('the door names exactly the SQLite books of wrangler.toml, both of them, and so does the workflow', () => {
  it('worker/remise-a-zero.ts, wrangler.toml and the workflow’s offer-service step agree', async () => {
    const { CLASSES_REMISE } = await import('../worker/remise-a-zero.js');
    const declares = Object.fromEntries(LIAISONS.map((b) => [b.name, b.class_name]));
    expect(Object.keys(declares).sort()).toEqual(['FULFILLMENT', 'OFFER']);
    expect([...CLASSES_REMISE].sort()).toEqual(Object.keys(declares).sort());
    const m = /WORKER_SCRIPT: offer-service\n\s+CLASSES: '(\{[^']+\})'/.exec(readFileSync(WORKFLOW, 'utf8'));
    expect(m, 'the workflow’s offer-service step names its classes').not.toBeNull();
    expect(JSON.parse(m![1]!)).toEqual(declares);
  });
});

/* ═══════════════════════════ (1) the key ═══════════════════════════ */

describe('401 — the one key of the run, closed when unset, never a twin, and nothing is reached', () => {
  it(
    'no key, a wrong one, an empty one, the twin, and every other key the Worker knows are refused; the books keep everything',
    async () => {
      const b = ouvrir();
      await remplir(b);
      const avant = await contenu(b);
      expect(avant).toEqual({ offres: 1, journal: 1, fournisseurs: 1 });
      const cibles = [['OFFER', await idDe(b, 'OFFER', OFFER_ID)], ['FULFILLMENT', await idDe(b, 'FULFILLMENT', BOOK)]] as const;
      for (const [classe, id] of cibles) {
        for (const action of ['effacer', 'redemarrer']) {
          for (const cle of [null, AUTRE, '', CLE_JUMELLE, OPS, READ, INTAKE, RESTAURATION, `${CLE}x`]) {
            expect(vu(await porte(b, { classe, id, action }, cle)), `${classe} ${action} ${String(cle)}`).toBe(REFUS);
          }
          const corps = JSON.stringify({ classe, id, action });
          expect(vu(await appel(b, 'POST', '/ops/remise-a-zero', { Authorization: CLE }, corps))).toBe(REFUS);
          expect(vu(await appel(b, 'POST', '/ops/remise-a-zero', { Authorization: `Basic ${CLE}` }, corps))).toBe(REFUS);
        }
      }
      // The ledger, through its own reads: nothing moved.
      expect(await contenu(b)).toEqual(avant);
    },
    LIMIT,
  );

  it(
    'with REMISE_A_ZERO_CLE unset or empty, every key is refused — the twin set — and no object is ever reached',
    async () => {
      for (const cle of [null, '']) {
        const b = ouvrir(cle);
        const id = await idDe(b, 'OFFER', OFFER_ID);
        for (const essai of [null, '', CLE, CLE_JUMELLE, OPS, RESTAURATION]) {
          for (const classe of ['OFFER', 'FULFILLMENT']) {
            expect(vu(await porte(b, { classe, id, action: 'effacer' }, essai)), `${String(cle)} ${String(essai)}`).toBe(REFUS);
          }
        }
        expect(tousLesObjets(b), 'no object was reached').toEqual([]);
      }
    },
    LIMIT,
  );
});

/* ═══════════════════════════ (2) the prefix ═══════════════════════════ */

describe('404 — from outside, any path holding /__remise-a-zero/ is refused before every key and route', () => {
  it(
    'with each key the Worker knows, sent plainly or percent-encoded, nothing is reached',
    async () => {
      const b = ouvrir();
      const chemins = [
        '/__remise-a-zero/effacer', '/__remise-a-zero/redemarrer', '/offers/__remise-a-zero/effacer',
        '/fulfillment/orders/__remise-a-zero/effacer', '/x/%5F%5Fremise-a-zero/effacer', '/x/__remise-a-zero%2Feffacer',
      ];
      for (const chemin of chemins) {
        for (const cle of [CLE, OPS, READ, INTAKE, RESTAURATION]) {
          for (const methode of ['POST', 'GET']) {
            const r = await appel(b, methode, chemin, { Authorization: `Bearer ${cle}` }, methode === 'POST' ? '{}' : undefined);
            expect(vu(r), `${methode} ${chemin} ${cle}`).toBe(INTROUVABLE);
          }
        }
      }
      expect(tousLesObjets(b), 'no object was reached').toEqual([]);
    },
    LIMIT,
  );
});

/* ═══════════════════════════ (3) each 400 ═══════════════════════════ */

describe('405 and 400 — only POST, and every field checked by name before any object is touched', () => {
  it(
    'each refusal names its field, and the books keep everything',
    async () => {
      const b = ouvrir();
      await remplir(b);
      const avant = await contenu(b);
      const offre = await idDe(b, 'OFFER', OFFER_ID);
      const livre = await idDe(b, 'FULFILLMENT', BOOK);
      for (const methode of ['GET', 'PUT', 'DELETE']) {
        const r = await b.mf.dispatchFetch('http://o/ops/remise-a-zero', { method: methode, headers: { Authorization: `Bearer ${CLE}` } });
        expect(r.status, methode).toBe(405);
        expect(r.headers.get('Allow')).toBe('POST');
        await r.arrayBuffer();
      }
      const brut = (corps: string): Promise<Reponse> =>
        appel(b, 'POST', '/ops/remise-a-zero', { Authorization: `Bearer ${CLE}`, 'Content-Type': 'application/json' }, corps);
      for (const corps of ['pas du json', '[]', 'null', '"effacer"', '42', '']) {
        expect(vu(await brut(corps)), corps).toBe('400 {"ok":false,"raison":"corps_invalide"}');
      }
      expect(vu(await porte(b, {}))).toBe(invalide('classe'));
      for (const classe of ['offer', 'OfferDO', 'MEDIA_AUDIO', 'LIMITE_FOURNISSEURS', 'constructor', '__proto__', '', 42]) {
        expect(vu(await porte(b, { classe, id: offre, action: 'effacer' })), String(classe)).toBe(invalide('classe'));
      }
      for (const id of [undefined, '', OFFER_ID, offre.toUpperCase(), `${offre}0`, offre.slice(1), 42, 'f'.repeat(64)]) {
        expect(vu(await porte(b, { classe: 'OFFER', id, action: 'effacer' })), String(id)).toBe(invalide('id'));
      }
      // An id the other namespace made: the runtime refuses it for this one.
      expect(vu(await porte(b, { classe: 'OFFER', id: livre, action: 'effacer' }))).toBe(invalide('id'));
      expect(vu(await porte(b, { classe: 'FULFILLMENT', id: offre, action: 'effacer' }))).toBe(invalide('id'));
      for (const action of [undefined, '', 'restaurer', 'EFFACER', 'regarder', 42]) {
        expect(vu(await porte(b, { classe: 'OFFER', id: offre, action })), String(action)).toBe(invalide('action'));
      }
      expect(vu(await porte(b, { classe: 'OFFER', id: offre, action: 'effacer', nom: OFFER_ID }))).toBe(
        '400 {"ok":false,"raison":"champ_inconnu","champ":"nom"}',
      );
      expect(await contenu(b)).toEqual(avant);
    },
    LIMIT,
  );
});

/* ═══════════════════════════ (4) each class is emptied ═══════════════════════════ */

describe('effacer then redemarrer empties every object of both books', () => {
  it(
    'the offer, its journal and the supplier registry are gone; the next supplier is F-0001 again',
    async () => {
      const b = ouvrir();
      await remplir(b);
      expect(await contenu(b)).toEqual({ offres: 1, journal: 1, fournisseurs: 1 });
      const objets = LIAISONS.flatMap((l) => objetsSurDisque(b, l.class_name).map((id) => [l.name, id] as const));
      expect(objets.filter(([c]) => c === 'OFFER').length, 'the offer book holds several objects').toBeGreaterThan(1);
      expect(objets.filter(([c]) => c === 'FULFILLMENT').length).toBe(1);
      for (const [classe, id] of objets) {
        expect(vu(await porte(b, { classe, id, action: 'effacer' })), `${classe} effacer`).toBe(
          // Local storage answers the zero bookmark; Cloudflare's names the moment just before.
          `200 ${JSON.stringify({ ok: true, efface: true, avant: ZERO, empreinte: empreinte(classe, id) })}`,
        );
        expect(vu(await porte(b, { classe, id, action: 'redemarrer' })), `${classe} redemarrer`).toBe(
          `202 ${JSON.stringify({ ok: true, redemarre: true, empreinte: empreinte(classe, id) })}`,
        );
      }
      expect(await contenu(b)).toEqual(VIDE);
      const sonde = await appel(b, 'GET', `/supply-projection/${PV}`, { Authorization: `Bearer ${READ}` });
      expect(sonde.status, sonde.text).not.toBe(200);
      // A fresh book numbers its first supplier as its first.
      expect((await admettre(b.mf, OPS, 'Premier vrai fournisseur')).supplierId).toBe('F-0001');
    },
    LIMIT,
  );

  it(
    'emptying only the paid-order book leaves the offer book whole, until its own objects are emptied',
    async () => {
      const b = ouvrir();
      await remplir(b);
      const livre = await idDe(b, 'FULFILLMENT', BOOK);
      expect((await porte(b, { classe: 'FULFILLMENT', id: livre, action: 'effacer' })).status).toBe(200);
      expect((await porte(b, { classe: 'FULFILLMENT', id: livre, action: 'redemarrer' })).status).toBe(202);
      expect(await contenu(b)).toEqual({ offres: 1, journal: 1, fournisseurs: 0 });
      for (const id of objetsSurDisque(b, 'OfferDO')) {
        expect((await porte(b, { classe: 'OFFER', id, action: 'effacer' })).status).toBe(200);
      }
      expect(await contenu(b)).toEqual(VIDE);
    },
    LIMIT,
  );
});

/* ═══════════════════════════ (5) end to end: the workflow's driver ═══════════════════════════ */

interface Stand { url: string; comptes: number; lectures: string[] }

/** Cloudflare's three reads, as the driver makes them (see the bounds above). */
async function standIn(b: Banc): Promise<Stand> {
  const stand: Stand = { url: '', comptes: 1, lectures: [] };
  const NS: Record<string, string> = { 'ns-offer': 'OfferDO', 'ns-fulfillment': 'FulfillmentDO' };
  const serveur = createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? '/', 'http://x');
      stand.lectures.push(u.pathname);
      const send = (corps: unknown, status = 200): void => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(corps));
      };
      if (req.headers.authorization !== 'Bearer test-cf-token') return send({ success: false, errors: [{ code: 10000 }] }, 403);
      if (u.pathname === '/accounts') return send({ success: true, result: Array.from({ length: stand.comptes }, (_, i) => ({ id: `acct${i}` })) });
      if (u.pathname === '/accounts/acct0/workers/durable_objects/namespaces') {
        return send({
          success: true,
          result: [
            { id: 'ns-offer', name: 'offer-service_OfferDO', script: 'offer-service', class: 'OfferDO' },
            { id: 'ns-fulfillment', name: 'offer-service_FulfillmentDO', script: 'offer-service', class: 'FulfillmentDO' },
            // Another Worker with a class of the same name: never this run's.
            { id: 'ns-autre', name: 'autre_OfferDO', script: 'offer-service-essai', class: 'OfferDO' },
          ],
        });
      }
      const m = /^\/accounts\/acct0\/workers\/durable_objects\/namespaces\/(ns-offer|ns-fulfillment)\/objects$/.exec(u.pathname);
      if (m !== null) {
        const classe = NS[m[1]!]!;
        const c = await contenu(b);
        const plein = classe === 'OfferDO' ? c.offres > 0 || c.journal > 0 : c.fournisseurs > 0;
        const ids = objetsSurDisque(b, classe);
        const at = Number(u.searchParams.get('cursor') ?? '0');
        const page = ids.slice(at, at + 1).map((id) => ({ id, hasStoredData: plein }));
        return send({ success: true, result: page, result_info: { count: page.length, cursor: at + 1 < ids.length ? String(at + 1) : '' } });
      }
      return send({ success: false, errors: [{ code: 7003 }] }, 404);
    })();
  });
  serveurs.push(serveur);
  await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', () => r()));
  const addr = serveur.address();
  if (addr === null || typeof addr === 'string') throw new Error('no address');
  stand.url = `http://127.0.0.1:${addr.port}`;
  return stand;
}

function conduire(action: string, env: Record<string, string>): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [DRIVER, action], { env: { PATH: process.env['PATH'] ?? '', ...env } });
    let out = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (out += c.toString()));
    child.on('close', (code) => resolve({ code: code ?? -1, out }));
  });
}

const CLASSES_WORKFLOW = '{"OFFER":"OfferDO","FULFILLMENT":"FulfillmentDO"}';

describe('end to end: the workflow’s driver empties both live books through the door', () => {
  it(
    'compter changes nothing; effacer empties both books and counts them empty; a second effacer is safe',
    async () => {
      const b = ouvrir();
      await remplir(b);
      const nOffres = objetsSurDisque(b, 'OfferDO').length;
      const stand = await standIn(b);
      const url = (await b.mf.ready).toString().replace(/\/$/, '');
      const env = { CLOUDFLARE_API_TOKEN: 'test-cf-token', CF_API_BASE: stand.url, WORKER_SCRIPT: 'offer-service', CLASSES: CLASSES_WORKFLOW };

      const compter = await conduire('compter', env);
      expect(compter.code, compter.out).toBe(0);
      expect(compter.out).toContain(`offer-service · OFFER before: ${nOffres} objects, ${nOffres} holding data`);
      expect(compter.out).toContain('offer-service · FULFILLMENT before: 1 objects, 1 holding data');
      expect(await contenu(b), 'compter changed nothing').toEqual({ offres: 1, journal: 1, fournisseurs: 1 });

      const effacer = await conduire('effacer', { ...env, BASE: url, CLE });
      expect(effacer.code, effacer.out).toBe(0);
      expect(effacer.out).toContain(`OFFER: ${nOffres} of ${nOffres} objects emptied and restarted`);
      expect(effacer.out).toContain('FULFILLMENT: 1 of 1 objects emptied and restarted');
      expect(effacer.out).toContain('FULFILLMENT after: 1 objects, 0 holding data');
      expect(effacer.out).toContain('offer-service: empty.');
      for (const id of tousLesObjets(b)) expect(effacer.out, 'no object id is printed').not.toContain(id);
      // Asked of the books, not of the driver.
      expect(await contenu(b)).toEqual(VIDE);
      expect(stand.lectures.some((p) => p.includes('ns-autre')), 'the other Worker’s objects were never listed').toBe(false);

      const encore = await conduire('effacer', { ...env, BASE: url, CLE });
      expect(encore.code, encore.out).toBe(0);
      expect(await contenu(b)).toEqual(VIDE);
      expect((await admettre(b.mf, OPS, 'Premier vrai fournisseur')).supplierId).toBe('F-0001');
    },
    LIMIT,
  );

  it(
    'a wrong door key, a key that reaches two accounts, a missing book or no key stop the run before anything is emptied',
    async () => {
      const b = ouvrir();
      await remplir(b);
      const stand = await standIn(b);
      const url = (await b.mf.ready).toString().replace(/\/$/, '');
      const env = { CLOUDFLARE_API_TOKEN: 'test-cf-token', CF_API_BASE: stand.url, WORKER_SCRIPT: 'offer-service', CLASSES: CLASSES_WORKFLOW, BASE: url };

      const mauvaise = await conduire('effacer', { ...env, CLE: OPS, ATTENTE_PORTE_MS: '0' });
      expect(mauvaise.code).toBe(1);
      expect(mauvaise.out).toContain('the door still answers 401');

      stand.comptes = 2;
      const deux = await conduire('effacer', { ...env, CLE });
      expect(deux.code).toBe(1);
      expect(deux.out).toContain('more than one Cloudflare account');
      stand.comptes = 1;

      const absent = await conduire('effacer', { ...env, CLE, WORKER_SCRIPT: 'autre-service' });
      expect(absent.code).toBe(1);
      expect(absent.out).toContain('was found 0 times');

      const sansCle = await conduire('effacer', { ...env, CLE: '' });
      expect(sansCle.code).toBe(1);
      expect(await contenu(b), 'nothing was emptied').toEqual({ offres: 1, journal: 1, fournisseurs: 1 });
    },
    LIMIT,
  );
});
