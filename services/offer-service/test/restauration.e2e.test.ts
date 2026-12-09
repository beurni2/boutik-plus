import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';

/**
 * ═══ RESTAURATION-1 — the offer book can be brought back to an earlier
 *     moment, behind the founder's one-run key; the paid-order book is
 *     refused by name ═══
 *
 * Execution Contract §7.4 (l.144): « point-in-time recovery · … · restore
 * drills · Durable Object recovery · … A backup never restored in a drill does
 * not count. » §8 item 6 (l.155): « Restore has been tested in a drill. »
 *
 * The real combined Worker (`dist/worker/worker.mjs`, built by `pretest`) on
 * workerd, both Durable Objects bound as SQLite exactly as wrangler.toml
 * declares them (`new_sqlite_classes`). Nothing is stubbed: the door, the two
 * classes and the storage API are the runtime's own. On this Miniflare
 * (4.20260708.1), as measured by the sibling builds of this same spec:
 * `getCurrentBookmark()` answers the zero bookmark on an object's FIRST look
 * and then counts that object's looks (+1 each; a restart and a refused call
 * do not move it); `getBookmarkForTime` and `onNextSessionRestoreBookmark`
 * throw « This Durable Object's storage back-end does not implement
 * point-in-time recovery. »; `abort()` makes the caller's call reject and
 * leaves the stored data in place. So locally a restore can only ever be
 * REFUSED (501): a green here never claims a restore succeeded.
 *
 * « The object was not reached » is asked of the ledger twice over: the seeded
 * offer and the supplier registry are read back through their own routes,
 * byte for byte; and each object's bookmark is read from inside before and
 * after, pinned to EXACTLY one look more — any refused call that reached a
 * look on that object, by any road, shows as a second one.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const COMPAT = ((): string => {
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'));
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();

/** The one key of one run, and the twin name that must open nothing. */
const CLE = 'test-restauration-cle-b13-une-seule';
const CLE_JUMELLE = 'test-restauration-cle-b13-jumelle-refusee';
const OPS = 'test-ops-restauration-b13-kkkkkk';
const READ = 'test-lecture-restauration-b13';
const INTAKE = 'test-intake-restauration-b13';
const ZERO = '00000000-00000000-00000000-00000000000000000000000000000000';
const MARQUE = '0000007b-0000b26e-00001538-0c3e87bb37b3db5cc52eedb93cd3b96b';
/** A name that must never reach a log line. */
const NOM_SENTINELLE = 'qxnom-sentinelle-restauration-b13';

const T0 = '2026-11-20T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const OFFER_ID = 'offre-restauration-b13';
const PV = 'pv-restauration-b13';
const BOOK = 'paid-orders';
const SEED = {
  commandId: 'seed-restauration-b13',
  offerId: OFFER_ID,
  product: {
    id: PV, supplierId: SUPPLIER, version: 1, name: 'Pagne tissé (restauration)', productCode: 'FASO-RST1', facts: {},
    category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: PV, basePrice: 9_000, resellerCommission: 900, eligibleVariants: [], zones: [],
    effective: '2026-07-10T00:00:00.000Z', expiry: '2027-06-30T00:00:00.000Z',
  },
  available: 4,
  asOf: T0,
};

/* ─────────────────── what wrangler.toml declares, read from the file ─────────────────── */

const cfg = unstable_readConfig({ config: TOML });
const SQLITE = new Set((cfg.migrations ?? []).flatMap((m) => m.new_sqlite_classes ?? []));
const LIAISONS = cfg.durable_objects.bindings.filter((b) => SQLITE.has(b.class_name));
const DURABLES = Object.fromEntries(LIAISONS.map((b) => [b.name, { className: b.class_name, useSQLite: true }]));
/** The books the door never reaches, each with its reason (the founder's choice, batch 9, 2026-11-28). */
const HORS_PORTE: Record<string, string> = {
  FULFILLMENT: 'a rewind forgets paid orders that Boutik+ then can neither prepare nor refund, and brings back refused orders, cut codes and erased suppliers',
};
/** The books the door reaches: the SQLite bindings of wrangler.toml, minus those left out. */
const LIVRES = LIAISONS.map((b) => b.name).filter((n) => !Object.keys(HORS_PORTE).includes(n));
/** Every binding of this Worker that is not a Durable Object, and every key it reads. */
const AUTRES_LIAISONS = [...(cfg.services ?? []).map((s) => s.binding), ...Object.keys(cfg.vars ?? {})];
const NOMS_DE_CLES = [
  'RESTAURATION_CLE', 'FULFILLMENT_OPS_SECRET', 'FULFILLMENT_WRITE_SECRET', 'SUPPLY_READ_SECRET',
  'PROGRESS_WRITE_SECRET', 'SERA_INTAKE_SECRET', 'VERIFIED_SUPPLIERS',
];

/* ─────────────────────────────── the harness ─────────────────────────────── */

const ouverts: { mf: Miniflare; persist: string }[] = [];
const recus: string[] = [];

function ouvrir(bindings: Record<string, string>, sans: string[] = [], capter = false): Miniflare {
  const persist = mkdtempSync(join(tmpdir(), 'restauration-offres-'));
  const durableObjects = Object.fromEntries(Object.entries(DURABLES).filter(([n]) => !sans.includes(n)));
  const mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    compatibilityDate: COMPAT,
    durableObjects,
    durableObjectsPersist: persist,
    bindings,
    ...(capter ? { handleStructuredLogs: ({ message }: { message: string }) => { recus.push(message); } } : {}),
  });
  ouverts.push({ mf, persist });
  return mf;
}
afterAll(async () => {
  for (const o of ouverts.splice(0)) {
    await o.mf.dispose();
    rmSync(o.persist, { recursive: true, force: true });
  }
});

function safeJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}
interface Reponse { status: number; text: string; json: Record<string, unknown> }

async function appel(mf: Miniflare, methode: string, chemin: string, entetes: Record<string, string> = {}, corps?: string): Promise<Reponse> {
  const res = await mf.dispatchFetch(`http://o${chemin}`, { method: methode, headers: entetes, ...(corps !== undefined ? { body: corps } : {}) });
  const text = await res.text();
  return { status: res.status, text, json: safeJson(text) };
}

/** The door, as the founder's run calls it. */
function porte(mf: Miniflare, corps: unknown, cle: string | null = CLE, cid?: string): Promise<Reponse> {
  const entetes: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cle !== null) entetes['Authorization'] = `Bearer ${cle}`;
  if (cid !== undefined) entetes['x-correlation-id'] = cid;
  return appel(mf, 'POST', '/ops/restauration', entetes, typeof corps === 'string' ? corps : JSON.stringify(corps));
}

/** The object side, called from inside the runtime (the positive control). */
async function interieur(mf: Miniflare, liaison: string, nom: string, action: string, corps: unknown = {}, methode = 'POST'): Promise<Reponse> {
  const ns = await mf.getDurableObjectNamespace(liaison);
  const res = await ns.get(ns.idFromName(nom)).fetch(`https://do/__restauration/${action}`, {
    method: methode,
    ...(methode === 'POST' ? { body: JSON.stringify(corps) } : {}),
  });
  const text = await res.text();
  return { status: res.status, text, json: safeJson(text) };
}

const REFUS = '401 {"error":"unauthorized"}';
const INTROUVABLE = '404 {"ok":false,"raison":"introuvable"}';
const INDISPONIBLE = '501 {"ok":false,"raison":"restauration_indisponible"}';
const vu = (r: Reponse): string => `${r.status} ${r.text}`;
const invalide = (champ: string): string => `400 ${JSON.stringify({ ok: false, raison: 'champ_invalide', champ })}`;
const zero = `200 ${JSON.stringify({ ok: true, maintenant: ZERO })}`;
/** The door names the object it reached by the SHA-256 of « <classe>:<nom> », never by the name. */
const empreinte = (classe: string, nom: string): string => createHash('sha256').update(`${classe}:${nom}`, 'utf8').digest('hex');
const zeroPorte = (classe: string, nom: string): string =>
  `200 ${JSON.stringify({ ok: true, maintenant: ZERO, empreinte: empreinte(classe, nom) })}`;
const redemarrePorte = (classe: string, nom: string): string =>
  `202 ${JSON.stringify({ ok: true, redemarre: true, empreinte: empreinte(classe, nom) })}`;

/** An object's bookmark, read from inside (one look more on its count). */
async function lecture(m: Miniflare, liaison: string, nom: string): Promise<string> {
  const r = await interieur(m, liaison, nom, 'regarder');
  expect(vu(r), `${liaison} ${nom}`).toMatch(/^200 /);
  return String(r.json['maintenant']);
}
/** The bookmark one look later: its second field counts the object's looks. */
function apresUneLecture(marque: string): string {
  const [a, b, ...reste] = marque.split('-');
  return [a, (parseInt(b!, 16) + 1).toString(16).padStart(8, '0'), ...reste].join('-');
}
/** The four objects the seeded offer lives in: its entry, its pointer, the index, and the book. */
const SUIVIS: readonly [string, string][] = [['OFFER', OFFER_ID], ['OFFER', `pv:${PV}`], ['OFFER', 'index'], ['FULFILLMENT', BOOK]];
async function lectures(m: Miniflare): Promise<string[]> {
  const out: string[] = [];
  for (const [liaison, nom] of SUIVIS) out.push(await lecture(m, liaison, nom));
  return out;
}

/* ─────────────────────────── the main Worker and its ledger ─────────────────────────── */

let mf: Miniflare;
const fondateur = { Authorization: `Bearer ${OPS}`, 'Content-Type': 'application/json' };
/** The seeded offer and the supplier registry, as their own routes answer them. */
let ficheAvant = '';
let carnetAvant = '';
const laFiche = async (): Promise<string> => {
  const r = await appel(mf, 'GET', `/offers/journal?offerId=${OFFER_ID}`, fondateur);
  expect(r.status, r.text).toBe(200);
  return r.text;
};
const leCarnet = async (): Promise<string> => {
  const r = await appel(mf, 'GET', '/fulfillment/supplier-codes', fondateur);
  expect(r.status, r.text).toBe(200);
  return r.text;
};

beforeAll(async () => {
  mf = ouvrir(
    { RESTAURATION_CLE: CLE, RESTAURATION_CLE_NEXT: CLE_JUMELLE, FULFILLMENT_OPS_SECRET: OPS, SUPPLY_READ_SECRET: READ, FULFILLMENT_WRITE_SECRET: INTAKE },
    [],
    true,
  );
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  if (admis.supplierId !== SUPPLIER) throw new Error(`setup: admission gave ${admis.supplierId}`);
  const offre = await appel(mf, 'POST', '/offers', fondateur, JSON.stringify(SEED));
  if (offre.status !== 200) throw new Error(`setup: offer ${offre.status} ${offre.text}`);
  ficheAvant = await laFiche();
  carnetAvant = await leCarnet();
  expect(ficheAvant).toContain(OFFER_ID);
  expect(carnetAvant).toContain(SUPPLIER);
}, 60_000);

/* ═══════════════════════════ the class list ═══════════════════════════ */

describe('the door reaches the offer book only, and wrangler.toml is the list', () => {
  it('the list in index.ts is exactly the SQLite bindings of wrangler.toml minus the book left out, named with its reason', () => {
    expect(LIAISONS.map((b) => b.name).sort()).toEqual(['FULFILLMENT', 'OFFER']);
    expect(Object.keys(HORS_PORTE)).toEqual(['FULFILLMENT']);
    expect(LIVRES).toEqual(['OFFER']);
    const src = readFileSync(fileURLToPath(new URL('../worker/index.ts', import.meta.url)), 'utf8');
    const m = /const CLASSES_RESTAURATION\b[^=]*=\s*\[([^\]]*)\]/.exec(src);
    expect(m, 'worker/index.ts declares CLASSES_RESTAURATION').not.toBeNull();
    const liste = [...m![1]!.matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]!);
    expect(liste).toEqual(LIVRES);
    for (const exclu of Object.keys(HORS_PORTE)) expect(liste, exclu).not.toContain(exclu);
    expect([...liste, ...Object.keys(HORS_PORTE)].sort()).toEqual(LIAISONS.map((b) => b.name).sort());
  });

  it('the book left out, every other binding, every key name and every inherited name is refused 400 classe', async () => {
    expect(AUTRES_LIAISONS.length).toBeGreaterThan(0);
    expect(AUTRES_LIAISONS).toContain('MEDIA_AUDIO');
    const refusees = [...Object.keys(HORS_PORTE), ...AUTRES_LIAISONS, ...NOMS_DE_CLES, 'constructor', '__proto__', 'toString', 'hasOwnProperty', 'offer', 'Fulfillment', 'OfferDO', ''];
    for (const classe of refusees) {
      expect(vu(await porte(mf, { classe, nom: OFFER_ID, action: 'regarder' })), classe).toBe(invalide('classe'));
    }
    expect(vu(await porte(mf, { classe: 42, nom: OFFER_ID, action: 'regarder' }))).toBe(invalide('classe'));
    expect(vu(await porte(mf, { nom: OFFER_ID, action: 'regarder' }))).toBe(invalide('classe'));
  });
});

describe('the paid-order book is never rewound on this road', () => {
  it('FULFILLMENT through the door, with the right key, is 400 classe for every act, and the book is not reached', async () => {
    const neuf = 'restauration-livre-hors-porte';
    const hier = new Date(Date.now() - 86_400_000).toISOString();
    const avant = await lecture(mf, 'FULFILLMENT', BOOK);
    for (const nom of [BOOK, neuf]) {
      for (const corps of [
        { classe: 'FULFILLMENT', nom, action: 'regarder' },
        { classe: 'FULFILLMENT', nom, action: 'regarder', instant: hier },
        { classe: 'FULFILLMENT', nom, action: 'restaurer', marque: MARQUE },
        { classe: 'FULFILLMENT', nom, action: 'redemarrer' },
      ]) {
        // Reached, a look would answer 200 or 501, a rewind 501, a restart 202: never 400.
        expect(vu(await porte(mf, corps)), `${nom} ${corps.action}`).toBe(invalide('classe'));
      }
    }
    // The ledger, read through miniflare's own binding: the book had no look but ours,
    // and an object no call has looked at answers its very first look.
    expect(await lecture(mf, 'FULFILLMENT', BOOK)).toBe(apresUneLecture(avant));
    expect(vu(await interieur(mf, 'FULFILLMENT', neuf, 'regarder'))).toBe(zero);
    expect(await leCarnet()).toBe(carnetAvant);
    // The control: the same key and the same name reach the offer book.
    expect(vu(await porte(mf, { classe: 'OFFER', nom: neuf, action: 'regarder' }))).toBe(zeroPorte('OFFER', neuf));
  });
});

/* ═══════════════════════════ (1) the key ═══════════════════════════ */

describe('401 — the one key of the run, closed when unset, never a twin', () => {
  it('no key, a wrong key, an empty one, the twin name, the founder’s key and another scheme are all refused, and nothing is reached', async () => {
    const avant = await lectures(mf);
    for (const [liaison, nom] of SUIVIS) {
      for (const action of ['regarder', 'redemarrer']) {
        const corps = { classe: liaison, nom, action };
        for (const cle of [null, 'pas-la-cle', '', CLE_JUMELLE, OPS, READ, INTAKE]) {
          expect(vu(await porte(mf, corps, cle)), `${liaison} ${action} ${String(cle)}`).toBe(REFUS);
        }
        expect(vu(await appel(mf, 'POST', '/ops/restauration', { Authorization: CLE }, JSON.stringify(corps)))).toBe(REFUS);
        expect(vu(await appel(mf, 'POST', '/ops/restauration', { Authorization: `Basic ${CLE}` }, JSON.stringify(corps)))).toBe(REFUS);
        expect(vu(await appel(mf, 'POST', '/ops/restauration', { Authorization: `Bearer ${CLE}x` }, JSON.stringify(corps)))).toBe(REFUS);
      }
      expect(vu(await porte(mf, { classe: liaison, nom, action: 'restaurer', marque: MARQUE }, 'pas-la-cle'))).toBe(REFUS);
    }
    expect(vu(await appel(mf, 'GET', '/ops/restauration', { Authorization: `Bearer ${CLE}` }))).toBe(REFUS);
    // The ledger: each object had no look but ours since `avant`.
    expect(await lectures(mf)).toEqual(avant.map(apresUneLecture));
    expect(await laFiche()).toBe(ficheAvant);
    expect(await leCarnet()).toBe(carnetAvant);
    // The control: the right key reaches the same objects of the offer book, each as
    // its next look; the paid-order book is then refused by name.
    const maintenant = await lectures(mf);
    for (const [i, [liaison, nom]] of SUIVIS.entries()) {
      const ouverte = await porte(mf, { classe: liaison, nom, action: 'regarder' });
      const attendu = LIVRES.includes(liaison)
        ? `200 ${JSON.stringify({ ok: true, maintenant: apresUneLecture(maintenant[i]!), empreinte: empreinte(liaison, nom) })}`
        : invalide('classe');
      expect(vu(ouverte), `${liaison} ${nom}`).toBe(attendu);
    }
  });

  it('with RESTAURATION_CLE unset, every call is 401 — the twin name set or not — while the object side stands', async () => {
    const sansCle = ouvrir({ RESTAURATION_CLE_NEXT: CLE_JUMELLE, FULFILLMENT_OPS_SECRET: OPS });
    // Every SQLite book, the one left out too: the key is checked first.
    for (const { name: liaison } of LIAISONS) {
      const corps = { classe: liaison, nom: 'restauration-sans-cle', action: 'regarder' };
      for (const cle of [null, '', 'undefined', 'null', CLE, CLE_JUMELLE, OPS]) {
        expect(vu(await porte(sansCle, corps, cle)), `${liaison} ${String(cle)}`).toBe(REFUS);
      }
      expect(vu(await appel(sansCle, 'POST', '/ops/restauration', { Authorization: 'Bearer' }, JSON.stringify(corps)))).toBe(REFUS);
      expect(vu(await appel(sansCle, 'POST', '/ops/restauration', { Authorization: 'Bearer ' }, JSON.stringify(corps)))).toBe(REFUS);
      // The control: the refusal is the door's — the object side is there, and was not reached.
      expect(vu(await interieur(sansCle, liaison, 'restauration-sans-cle', 'regarder')), liaison).toBe(zero);
    }
    const vide = ouvrir({ RESTAURATION_CLE: '', FULFILLMENT_OPS_SECRET: OPS });
    for (const cle of [null, '', CLE]) {
      expect(vu(await porte(vide, { classe: 'OFFER', nom: 'restauration-cle-vide', action: 'regarder' }, cle)), String(cle)).toBe(REFUS);
    }
    expect(vu(await interieur(vide, 'OFFER', 'restauration-cle-vide', 'regarder'))).toBe(zero);
  });
});

/* ═══════════════════════════ (2) each 400 ═══════════════════════════ */

describe('400 — every field is checked, by name, before any object is touched', () => {
  const base = { classe: 'OFFER', nom: OFFER_ID, action: 'regarder' } as const;
  const jours = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString();
  const secondes = (n: number): string => new Date(Date.now() + n * 1000).toISOString();
  const hierA24h = `${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}T24:00:00Z`;

  it('a body that is not a JSON object, a field not in the list, and each field in turn — none of them reaches the object', async () => {
    const avant = await lectures(mf);
    for (const corps of ['pas du json', '[]', 'null', '"regarder"', '42', '', 'true']) {
      expect(vu(await porte(mf, corps)), corps).toBe('400 {"ok":false,"raison":"corps_invalide"}');
    }
    expect(vu(await porte(mf, { ...base, cle: CLE }))).toBe('400 {"ok":false,"raison":"champ_inconnu","champ":"cle"}');
    expect(vu(await porte(mf, { ...base, worker: 'offer-service' }))).toBe('400 {"ok":false,"raison":"champ_inconnu","champ":"worker"}');
    for (const nom of [undefined, '', 42, null, [OFFER_ID], 'x'.repeat(201)]) {
      expect(vu(await porte(mf, { ...base, nom })), String(nom).slice(0, 12)).toBe(invalide('nom'));
    }
    for (const action of [undefined, '', 'supprimer', 'REGARDER', 'regarder ', 42]) {
      expect(vu(await porte(mf, { ...base, action })), String(action)).toBe(invalide('action'));
    }
    // An instant: a full UTC moment the calendar has, at most 60 s ahead, at most 30 days back, with regarder only.
    for (const instant of ['hier', '2026-11-27', '2026-11-27T10:00:00', '2026-13-40T00:00:00Z', '2026-02-30T00:00:00Z', hierA24h, 42, '', null, secondes(120), jours(31)]) {
      expect(vu(await porte(mf, { ...base, instant })), String(instant)).toBe(invalide('instant'));
    }
    expect(vu(await porte(mf, { ...base, action: 'restaurer', marque: MARQUE, instant: jours(1) }))).toBe(invalide('instant'));
    expect(vu(await porte(mf, { ...base, action: 'redemarrer', instant: jours(1) }))).toBe(invalide('instant'));
    // A bookmark: required with restaurer, in its shape, refused with the two others.
    for (const marque of [undefined, '', 'X000007b-0000b26e-00001538-0c3e87bb37b3db5cc52eedb93cd3b96b', MARQUE.toUpperCase(), `${MARQUE}0`, MARQUE.slice(1), 42, null]) {
      expect(vu(await porte(mf, { ...base, action: 'restaurer', marque })), String(marque).slice(0, 10)).toBe(invalide('marque'));
    }
    expect(vu(await porte(mf, { ...base, marque: MARQUE }))).toBe(invalide('marque'));
    expect(vu(await porte(mf, { ...base, action: 'redemarrer', marque: MARQUE }))).toBe(invalide('marque'));
    // The ledger: none of the four objects had a look but ours, and the data did not move.
    expect(await lectures(mf)).toEqual(avant.map(apresUneLecture));
    expect(await laFiche()).toBe(ficheAvant);
    expect(await leCarnet()).toBe(carnetAvant);
  });

  it('inside every bound, the call reaches the real API: 200 characters of name, an instant 30 s ahead or 29 days back', async () => {
    const autre = { classe: 'OFFER', nom: 'restauration-controle-400', action: 'regarder' };
    expect(vu(await porte(mf, { ...autre, nom: 'x'.repeat(200) }))).toBe(zeroPorte('OFFER', 'x'.repeat(200)));
    expect(vu(await porte(mf, { ...autre, instant: secondes(30) }))).toBe(INDISPONIBLE);
    expect(vu(await porte(mf, { ...autre, instant: jours(29) }))).toBe(INDISPONIBLE);
    expect(vu(await porte(mf, { ...autre, instant: `${jours(2).slice(0, 19)}Z` }))).toBe(INDISPONIBLE);
  });
});

/* ═══════════════════════════ (3) each class is really wired ═══════════════════════════ */

describe('the offer book answers its own bookmark through the door, and both books from inside', () => {
  it('regarder with no instant → 200 and the zero bookmark, for the book the door reaches', async () => {
    for (const classe of LIVRES) {
      const nom = `restauration-essai-${classe.toLowerCase()}`;
      expect(vu(await porte(mf, { classe, nom, action: 'regarder' })), classe).toBe(zeroPorte(classe, nom));
    }
  });

  it('regarder with an instant, and restaurer → 501 restauration_indisponible: the real API was reached and refused', async () => {
    const hier = new Date(Date.now() - 86_400_000).toISOString();
    for (const classe of LIVRES) {
      const nom = `restauration-essai-${classe.toLowerCase()}`;
      expect(vu(await porte(mf, { classe, nom, action: 'regarder', instant: hier })), classe).toBe(INDISPONIBLE);
      expect(vu(await porte(mf, { classe, nom, action: 'restaurer', marque: MARQUE })), classe).toBe(INDISPONIBLE);
    }
  });

  it('redemarrer → 202 for the offer book and each of its seeded objects, and the offer and the registry are still there afterwards', async () => {
    for (const classe of LIVRES) {
      const nom = `restauration-essai-${classe.toLowerCase()}`;
      expect(vu(await porte(mf, { classe, nom, action: 'redemarrer' })), classe).toBe(redemarrePorte(classe, nom));
    }
    const avant = await lectures(mf);
    for (const [liaison, nom] of SUIVIS.filter(([l]) => LIVRES.includes(l))) {
      expect(vu(await porte(mf, { classe: liaison, nom, action: 'redemarrer' })), `${liaison} ${nom}`).toBe(redemarrePorte(liaison, nom));
    }
    // The ledger, through their own routes: as they were.
    expect(await laFiche()).toBe(ficheAvant);
    expect(await leCarnet()).toBe(carnetAvant);
    // A restart does not move the count: one look more, ours.
    expect(await lectures(mf)).toEqual(avant.map(apresUneLecture));
  });

  it('both classes carry the object side, the paid-order book too, called through miniflare\'s own binding: regarder, the honest refusals, the restart, and nothing else under the prefix', async () => {
    expect(LIAISONS.map((b) => b.name).sort()).toEqual([...LIVRES, ...Object.keys(HORS_PORTE)].sort());
    for (const { name: liaison } of LIAISONS) {
      const nom = `restauration-interieur-${liaison.toLowerCase()}`;
      expect(vu(await interieur(mf, liaison, nom, 'regarder')), liaison).toBe(zero);
      expect(vu(await interieur(mf, liaison, nom, 'regarder', { instant: T0 })), liaison).toBe(INDISPONIBLE);
      expect(vu(await interieur(mf, liaison, nom, 'restaurer', { marque: MARQUE })), liaison).toBe(INDISPONIBLE);
      expect(vu(await interieur(mf, liaison, nom, 'autre')), liaison).toBe(INTROUVABLE);
      expect(vu(await interieur(mf, liaison, nom, '')), liaison).toBe(INTROUVABLE);
      expect(vu(await interieur(mf, liaison, nom, 'regarder', {}, 'GET')), liaison).toBe(INTROUVABLE);
      const ns = await mf.getDurableObjectNamespace(liaison);
      await expect(
        ns.get(ns.idFromName(nom)).fetch('https://do/__restauration/redemarrer', { method: 'POST', body: '{}' }),
        `${liaison} redemarrer never answers normally`,
      ).rejects.toThrow();
      // The object came back: its next look answers.
      expect(vu(await interieur(mf, liaison, nom, 'regarder')), liaison).toMatch(/^200 \{"ok":true,"maintenant":"[0-9a-f-]+"\}$/);
    }
  });

  it('a book whose binding is absent on this Worker is named unavailable before any object, never thrown', async () => {
    const sansLivre = ouvrir({ RESTAURATION_CLE: CLE, FULFILLMENT_OPS_SECRET: OPS }, ['OFFER']);
    expect(vu(await porte(sansLivre, { classe: 'OFFER', nom: 'index', action: 'regarder' }))).toBe('503 {"ok":false,"raison":"classe_indisponible"}');
    expect(vu(await porte(sansLivre, { classe: 'OFFER', nom: 'index', action: 'restaurer', marque: MARQUE }))).toBe('503 {"ok":false,"raison":"classe_indisponible"}');
    // The book left out is refused by name before that, bound or not.
    expect(vu(await porte(sansLivre, { classe: 'FULFILLMENT', nom: BOOK, action: 'regarder' }))).toBe(invalide('classe'));
    // The control: with its binding there, the same call reaches the offer book.
    expect(vu(await porte(mf, { classe: 'OFFER', nom: 'restauration-sans-livre', action: 'regarder' }))).toBe(zeroPorte('OFFER', 'restauration-sans-livre'));
  });
});

/* ═══════════════════════════ (4) no road from outside to the object side ═══════════════════════════ */

describe('a path holding /__restauration/ anywhere is 404 before every key and route, through every family', () => {
  it('direct, dot-segment, encoded, behind a bad escape, and under each route family that reaches an object — 404, and no object reached', async () => {
    const lit = { Authorization: `Bearer ${READ}` };
    const ecrit = { Authorization: `Bearer ${INTAKE}`, 'Content-Type': 'application/json' };
    const cle = { Authorization: `Bearer ${CLE}`, 'Content-Type': 'application/json' };
    const code = { Authorization: 'Bearer BF-CODE-INCONNU', 'Content-Type': 'application/json' };
    const vers: [string, string, Record<string, string>, unknown?][] = [
      // direct, and the door's own prefix (a door that strips it would forward the rest)
      ['POST', '/__restauration/regarder', {}, {}],
      ['POST', '/__restauration/regarder', cle, {}],
      ['POST', '/__restauration/redemarrer', cle, {}],
      ['POST', '/__restauration/restaurer', cle, { marque: MARQUE }],
      ['GET', '/__restauration/regarder', {}],
      ['OPTIONS', '/__restauration/regarder', {}],
      ['POST', '/ops/__restauration/regarder', cle, {}],
      ['POST', '/ops/restauration/__restauration/regarder', cle, {}],
      // dot-segment and encoded
      ['POST', '/offers/../__restauration/regarder', fondateur, {}],
      ['POST', '/offers/%2E%2E/__restauration/regarder', fondateur, {}],
      ['POST', '/%5F%5Frestauration/regarder', fondateur, {}],
      ['POST', '/__restauration%2Fregarder', fondateur, {}],
      ['POST', `/offers/${encodeURIComponent('/__restauration/regarder')}`, fondateur, {}],
      ['GET', `/supply-projection/${encodeURIComponent('/__restauration/regarder')}`, lit],
      ['GET', `/supply-projection/${encodeURIComponent(PV)}%2F__restauration%2Fregarder`, lit],
      // one escape that will not decode must not hide the prefix in another segment
      ['GET', '/supply-projection/%FF/%2F__restauration%2Fregarder', lit],
      ['POST', '/offers/%FF/%2F__restauration%2Fregarder', fondateur, {}],
      ['POST', '/fulfillment/%FF/x/%2F__restauration%2Fregarder', ecrit, {}],
      // the supply reads, Shop+'s intakes, the founder's doors, the supplier's doors, the pass-throughs
      ['GET', '/supply-projection/__restauration/regarder', lit],
      ['GET', '/supply-projections/__restauration/regarder', lit],
      ['POST', '/supply-grouping/__restauration/regarder', lit, {}],
      ['POST', '/fulfillment/order-confirmed/__restauration/regarder', ecrit, {}],
      ['POST', '/fulfillment/stock-hold/__restauration/regarder', ecrit, {}],
      ['POST', '/fulfillment/delivered/__restauration/regarder', ecrit, {}],
      ['GET', '/fulfillment/orders/__restauration/regarder', fondateur],
      ['POST', '/fulfillment/supplier-code/__restauration/regarder', fondateur, {}],
      ['POST', '/fulfillment/order/annuler/__restauration/regarder', fondateur, {}],
      ['GET', '/offers/inventaire/__restauration/regarder', fondateur],
      ['GET', '/offers/journal/__restauration/regarder', fondateur],
      ['POST', '/offers/stock/__restauration/regarder', fondateur, {}],
      ['GET', '/fulfillment/mine/__restauration/regarder', code],
      ['POST', '/fulfillment/accept/__restauration/regarder', code, {}],
      ['GET', '/offers/mine/__restauration/regarder', code],
      ['POST', '/offers/__restauration/regarder', fondateur, {}],
      ['GET', '/offers/__restauration/regarder', fondateur],
      ['POST', '/offers/assets/__restauration/regarder', fondateur, {}],
      ['POST', '/offers/delete/__restauration/regarder', fondateur, {}],
      ['POST', '/offers/brut/__restauration/regarder', fondateur, {}],
      ['GET', '/health/__restauration/regarder', {}],
    ];
    const avant = await lectures(mf);
    for (const [methode, chemin, entetes, corps] of vers) {
      const r = await appel(mf, methode, chemin, entetes, corps === undefined ? undefined : JSON.stringify(corps));
      expect(vu(r), `${methode} ${chemin}`).toBe(INTROUVABLE);
    }
    // The ledger: no object had a look but ours since `avant`, and the data did not move.
    expect(await lectures(mf)).toEqual(avant.map(apresUneLecture));
    expect(await laFiche()).toBe(ficheAvant);
    expect(await leCarnet()).toBe(carnetAvant);
  }, 60_000);
});

describe('a path with a bad escape and no /__restauration/ keeps the answer it had before the guard', () => {
  it('each is answered by its own route, exactly as measured on this Worker at c682bc9', async () => {
    const lit = { Authorization: `Bearer ${READ}` };
    const attendus: [string, string, Record<string, string>, string][] = [
      ['GET', '/supply-projection/%FF', lit, '404 {"service":"offer-service","status":"not_found","reason":"unknown_product_version"}'],
      ['GET', '/supply-projection/%FF/x', lit, '404 {"service":"offer-service","status":"not_found"}'],
      ['GET', '/offers/journal?offerId=%FF', fondateur, '404 {"error":"not_found"}'],
      ['GET', '/%FF', {}, '404 {"service":"offer-service","status":"not_found"}'],
      ['POST', '/offers/%FF', fondateur, '404 {"service":"offer-service","status":"not_found"}'],
    ];
    for (const [methode, chemin, entetes, attendu] of attendus) {
      const r = await appel(mf, methode, chemin, entetes, methode === 'POST' ? '{}' : undefined);
      expect(vu(r), `${methode} ${chemin}`).toBe(attendu);
    }
  });
});

/* ═══════════════════════════ (5) the log line ═══════════════════════════ */

type Ligne = Record<string, unknown>;
function lignes(): Ligne[] {
  return recus.flatMap((m) => {
    try {
      const v = JSON.parse(m) as unknown;
      return v !== null && typeof v === 'object' && !Array.isArray(v) ? [v as Ligne] : [];
    } catch {
      return [];
    }
  });
}
async function lignesDe(cid: string): Promise<Ligne[]> {
  const fin = Date.now() + 6_000;
  while (!lignes().some((l) => l['correlation_id'] === cid) && Date.now() < fin) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => setTimeout(r, 200));
  return lignes().filter((l) => l['correlation_id'] === cid);
}

describe('the door writes one line: its route, its classe, its action and its status — never the name, never the key', () => {
  it('a reached book, a refused restore, a restart, a refused key and a refused field each say what they may', async () => {
    await porte(mf, { classe: 'OFFER', nom: NOM_SENTINELLE, action: 'regarder' }, CLE, 'cid-rst-b13-0001');
    const [vue, ...autresVue] = await lignesDe('cid-rst-b13-0001');
    expect(autresVue).toEqual([]);
    const e = empreinte('OFFER', NOM_SENTINELLE);
    expect(vue).toMatchObject({ level: 'info', msg: 'request', route: '/ops/restauration', method: 'POST', status: 200, classe: 'OFFER', action: 'regarder', empreinte: e });

    await porte(mf, { classe: 'OFFER', nom: NOM_SENTINELLE, action: 'restaurer', marque: MARQUE }, CLE, 'cid-rst-b13-0002');
    const [indispo] = await lignesDe('cid-rst-b13-0002');
    expect(indispo).toMatchObject({ level: 'error', route: '/ops/restauration', status: 501, classe: 'OFFER', action: 'restaurer', empreinte: e });

    await porte(mf, { classe: 'OFFER', nom: NOM_SENTINELLE, action: 'redemarrer' }, CLE, 'cid-rst-b13-0003');
    const [redemarre] = await lignesDe('cid-rst-b13-0003');
    expect(redemarre).toMatchObject({ level: 'info', route: '/ops/restauration', status: 202, classe: 'OFFER', action: 'redemarrer', empreinte: e });

    await porte(mf, { classe: 'OFFER', nom: NOM_SENTINELLE, action: 'regarder' }, 'pas-la-cle', 'cid-rst-b13-0004');
    const [refus] = await lignesDe('cid-rst-b13-0004');
    expect(refus).toMatchObject({ level: 'warn', route: '/ops/restauration', status: 401 });
    expect(refus).not.toHaveProperty('classe');
    expect(refus).not.toHaveProperty('action');
    expect(refus).not.toHaveProperty('empreinte');

    await porte(mf, { classe: 'OFFER', nom: '', action: 'regarder' }, CLE, 'cid-rst-b13-0005');
    const [champ] = await lignesDe('cid-rst-b13-0005');
    expect(champ).toMatchObject({ route: '/ops/restauration', status: 400 });
    expect(champ).not.toHaveProperty('classe');
    expect(champ).not.toHaveProperty('action');
    expect(champ).not.toHaveProperty('empreinte');

    await appel(mf, 'POST', `/offers/${NOM_SENTINELLE}/__restauration/regarder`, { 'x-correlation-id': 'cid-rst-b13-0006' }, '{}');
    const [garde] = await lignesDe('cid-rst-b13-0006');
    expect(garde).toMatchObject({ route: 'unmatched', status: 404 });

    const permis = ['ts', 'level', 'correlation_id', 'service', 'msg', 'route', 'method', 'status', 'durationMs', 'classe', 'action', 'empreinte'];
    for (const l of [vue, indispo, redemarre, refus, champ, garde]) {
      expect(l).toBeDefined();
      expect(Object.keys(l!).filter((k) => !permis.includes(k))).toEqual([]);
    }
    // Nothing the runtime wrote, on any line, carries the name or the key.
    expect(recus.length).toBeGreaterThan(0);
    expect(recus.filter((m) => m.includes(NOM_SENTINELLE))).toEqual([]);
    expect(recus.filter((m) => m.includes(CLE))).toEqual([]);
  }, 60_000);
});
