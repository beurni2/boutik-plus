import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PORTES_FONDATEUR } from './portes-fondateur.js';
import { portePret } from './sera-pret.js';

/**
 * ═══ PLAFONDS-PORTES-1 — THE SUPPLIER'S DOORS HAVE ONE CEILING PER ADDRESS,
 * ASKED BEFORE THE ORDER BOOK ═══
 *
 * The real combined Worker (dist/worker/worker.mjs) on workerd, with
 * miniflare's OWN rate limiter bound under the name wrangler.toml declares —
 * read from the file by wrangler itself, so a name the Worker does not read
 * fails here — at a small ceiling a walk can cross. What must be true:
 *
 *   · within the ceiling his thirteen doors answer as they always did; past it
 *     each answers `429 too_many_requests` with a `Retry-After` and the CORS
 *     a browser needs to read it;
 *   · past the ceiling NOTHING reaches the book: an accept and a refusal asked
 *     there are absent from the founder's board read (the ledger), and Séra's
 *     door never hears a pickup or return check — asked of the books, never
 *     of the answer alone;
 *   · another address is served in the same minute; an IPv6 caller is one
 *     caller per /48;
 *   · every ask on the founder's key doors — right key, wrong key or none —
 *     is counted per address on HIS OWN count, at the same ceiling: past it
 *     each of his doors answers 429 and the book hears nothing; her count and
 *     his never spend each other;
 *   · the machine doors are never counted;
 *   · with no binding at all, every door stays open (fail open, by law).
 *
 * MINIFLARE'S LIMITER IS A FIXED WINDOW aligned on the wall clock (its
 * object clears every bucket when `floor(now / period)` changes) where the
 * platform's slides. Each walk below needs well under a second; it starts
 * only with MARGE_MS or more left in its minute, and checks at its end that
 * the minute did not change under it, so a crossed boundary fails by name.
 *
 * The Séra stand-in holds the bounds of Séra's real doors
 * (`/intake/ramassage/verify`, `/intake/retour/verify`, pinned by that
 * repo's seam e2e and by `ramassage-verify.e2e.test.ts` here): the intake
 * Bearer or 401, string command_id/orderId/code or 400, else a verdict.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const OPS = 'test-ops-plafond-0025-kkkkkkkkkk';
const INTAKE = 'test-intake-plafond-0025';
const SUPPLY = 'test-supply-plafond-0025';
const SERA = 'test-sera-plafond-0025';
const T0 = '2026-12-02T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission, on each fresh book
const PV = 'pv-plafond-001';
const ORDER_ACC = 'ord-plafond-acc';
const ORDER_REF = 'ord-plafond-ref';
const ORDER_RAM = 'ord-plafond-ram';
const ORDER_AILLEURS = 'ord-plafond-ailleurs';
const ORDER_CTRL = 'ord-plafond-ctrl';

/** The ceiling the walks cross — small, so a walk is a handful of asks. */
const PLAFOND = 4;
const PERIODE_MS = 60_000;
const MARGE_MS = 15_000;
const LIMITE = 60_000;

/** Documentation addresses (RFC 5737 / 3849): one per walk, so no walk spends another's count. */
const SEMIS = '192.0.2.1';
const ELLE = '203.0.113.10';
const AILLEURS = '198.51.100.20';
const INCONNUS = '203.0.113.30';
const CONTROLE = '203.0.113.40';
const TOUT = '203.0.113.70';
const V6_A = '2001:db8:7:7::1';
const V6_B = '2001:db8:7:7:ffff::2';
/** Another /64 of the same /48: the same caller. */
const V6_AUTRE_64 = '2001:db8:7:8::1';
/** The next /48: another caller. */
const V6_AUTRE = '2001:db8:8:7::1';
const FONDATEUR_FAUX = '203.0.113.80';
const FONDATEUR_BON = '203.0.113.81';
const FONDATEUR_AILLEURS = '198.51.100.81';
const FAUSSE = 'test-ops-plafond-fausse-0025-b36-padding';

const config = unstable_readConfig({ config: TOML });
const bloc = (config.ratelimits ?? []).find((r) => r.namespace_id === '2001');
if (bloc === undefined) throw new Error('wrangler.toml declares no ceiling with namespace_id 2001');
const NOM = bloc.name;

/** Every check Séra's doors received, by door. */
const seraRecu: { door: string; body: string }[] = [];
let sera: Server;
let seraBase = '';

beforeAll(async () => {
  const porte = portePret();
  sera = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const reponse = (status: number, json: unknown): void => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (req.url !== '/intake/ramassage/verify' && req.url !== '/intake/retour/verify') {
        // Séra's « prêt » door answers as the shared stand-in does; its other doors get a plain success.
        const r = req.url === '/intake/readiness' ? porte(body) : { status: 200, body: { ok: true } };
        reponse(r.status, r.body);
        return;
      }
      seraRecu.push({ door: req.url, body });
      if (req.headers['authorization'] !== `Bearer ${SERA}`) return reponse(401, { error: 'unauthorized' });
      let p: Record<string, unknown> | null = null;
      try { p = JSON.parse(body) as Record<string, unknown>; } catch { /* malformed */ }
      const chaine = (v: unknown): v is string => typeof v === 'string' && v !== '';
      if (p === null || !chaine(p['command_id']) || !chaine(p['orderId']) || !chaine(p['code'])) {
        return reponse(400, { ok: false, reason: 'malformed' });
      }
      // No code here is ever the right one: a verdict that moves nothing.
      reponse(200, { ok: true, verdict: 'non_confirme' });
    });
  });
  await new Promise<void>((resolve) => sera.listen(0, '127.0.0.1', resolve));
  seraBase = `http://127.0.0.1:${(sera.address() as AddressInfo).port}`;
});

const dossiers: string[] = [];
const ouvrir = (avecPlafond: boolean): Miniflare => {
  const d = mkdtempSync(join(tmpdir(), 'plafond-portes-'));
  dossiers.push(d);
  return new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    compatibilityDate: config.compatibility_date,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: d,
    bindings: {
      FULFILLMENT_OPS_SECRET: OPS,
      FULFILLMENT_WRITE_SECRET: INTAKE,
      SUPPLY_READ_SECRET: SUPPLY,
      SERA_INTAKE_BASE: seraBase,
      SERA_INTAKE_SECRET: SERA,
    },
    ...(avecPlafond ? { ratelimits: { [NOM]: { namespace_id: bloc.namespace_id, simple: { limit: PLAFOND, period: 60 } } } } : {}),
  });
};

let mf: Miniflare;
let ouvert: Miniflare;
let code = '';

afterAll(async () => {
  await mf?.dispose();
  await ouvert?.dispose();
  sera.closeAllConnections();
  await new Promise<void>((resolve) => sera.close(() => resolve()));
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});

interface Reponse {
  readonly status: number;
  readonly json: Record<string, unknown>;
  readonly retryAfter: string | null;
  readonly cors: string | null;
}

async function appel(
  m: Miniflare,
  ip: string,
  method: string,
  path: string,
  o: { bearer?: string; body?: unknown } = {},
): Promise<Reponse> {
  const res = await m.dispatchFetch(`http://o${path}`, {
    method,
    headers: {
      'CF-Connecting-IP': ip,
      ...(o.bearer !== undefined ? { Authorization: `Bearer ${o.bearer}` } : {}),
      ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
  return { status: res.status, json, retryAfter: res.headers.get('Retry-After'), cors: res.headers.get('Access-Control-Allow-Origin') };
}

const confirmer = (m: Miniflare, ip: string, orderId: string) =>
  appel(m, ip, 'POST', '/fulfillment/order-confirmed', {
    bearer: INTAKE,
    body: {
      name: 'order.confirmed.v1',
      envelope: {
        command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`,
        aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1',
      },
      payload: {
        orderId, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
        paidAt: T0, zoneTo: 'Gounghin, Ouagadougou', sellerBasePrice: 8_000,
      },
    },
  });

/** His code, his product, his paid orders — through the founder's and Shop+'s doors only. */
async function semer(m: Miniflare): Promise<string> {
  const admis = await admettre(m, OPS, 'Awa Ouédraogo');
  if (admis.supplierId !== SUPPLIER) throw new Error(`admission gave ${admis.supplierId}`);
  const offre = await appel(m, SEMIS, 'POST', '/offers', {
    bearer: OPS,
    body: {
      commandId: 'seed-plafond-1',
      offerId: 'offer-plafond-1',
      product: {
        id: PV, supplierId: SUPPLIER, version: 1, name: 'Pagne tissé (plafond)',
        productCode: 'FASO-0025', facts: {}, category: 'fashion_bags_fabrics',
        zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: PV, basePrice: 8_000, resellerCommission: 800,
        eligibleVariants: [], zones: [],
        effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
      },
      available: 10,
      asOf: T0,
    },
  });
  if (offre.status !== 200) throw new Error(`seed offer: ${JSON.stringify(offre)}`);
  for (const id of [ORDER_ACC, ORDER_REF, ORDER_RAM, ORDER_AILLEURS]) {
    const c = await confirmer(m, SEMIS, id);
    if (c.status !== 200) throw new Error(`seed ${id}: ${JSON.stringify(c)}`);
  }
  return admis.code;
}

/** An address of its own for each of the suite's own founder reads, so they never spend a walk's count. */
let lecteurs = 0;
const lecteur = (): string => `192.0.2.${String(100 + (lecteurs += 1))}`;

/** The founder's board read: the ledger's own word on each order's marks. */
async function marques(orderId: string): Promise<Record<string, unknown>> {
  const b = await appel(mf, lecteur(), 'GET', '/fulfillment/orders', { bearer: OPS });
  const row = (b.json['orders'] as Record<string, unknown>[] | undefined)?.find((o) => o['orderId'] === orderId);
  if (row === undefined) throw new Error(`the board does not list ${orderId}: ${JSON.stringify(b)}`);
  return (row['fulfillment'] as Record<string, unknown> | undefined) ?? {};
}

const fenetre = (): number => Math.floor(Date.now() / PERIODE_MS);
/** A minute with at least MARGE_MS left in it: waits out the end of this one if needed. */
async function fenetreFraiche(): Promise<number> {
  const reste = PERIODE_MS - (Date.now() % PERIODE_MS);
  if (reste < MARGE_MS) await new Promise((r) => setTimeout(r, reste + 50));
  return fenetre();
}

/** A refusal as the browser reads it: what it says, when to come back, and whether the page may read it. */
const vu = (r: Reponse) => ({ status: r.status, corps: r.json, retryAfter: r.retryAfter, cors: r.cors });
const REFUS = { status: 429, corps: { ok: false, reason: 'too_many_requests' }, retryAfter: '60', cors: '*' };

/** Her thirteen doors, by method and path: the only asks the ceiling may count (SONNERIE-1 added the three that make her phone ring, ECRAN-ARRETE-1 the one a stopped page speaks through). */
const SES_PORTES = [
  'GET /fulfillment/mine', 'GET /offers/mine',
  'POST /fulfillment/accept', 'POST /fulfillment/refuse', 'POST /fulfillment/ready/challenge', 'POST /fulfillment/ready',
  'POST /fulfillment/ramassage/verify', 'POST /fulfillment/retour/verify', 'POST /fulfillment/media',
  'GET /fulfillment/sonnerie', 'POST /fulfillment/sonnerie', 'POST /fulfillment/sonnerie/arreter', 'POST /fulfillment/ecran-arrete',
];

/**
 * Every route the Worker answers, from its OWN table (`ROUTES` in
 * worker/index.ts, « every route this Worker answers, by its template »),
 * read from its source — so a route added there is knocked here without
 * anyone remembering to — and its templated route with a real id in place.
 */
function routesDuWorker(): string[] {
  const source = readFileSync(fileURLToPath(new URL('../worker/index.ts', import.meta.url)), 'utf8');
  const table = /const ROUTES = new Set\(\[([\s\S]*?)\]\);/.exec(source);
  if (table === null) throw new Error('worker/index.ts has no ROUTES table');
  const chemins = [...table[1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
  const gabarits = [...source.matchAll(/'(\/[a-z-]+\/:id)'/g)].map((m) => m[1]!.replace(':id', PV));
  if (gabarits.length === 0) throw new Error('worker/index.ts names no templated route');
  return [...chemins, ...gabarits];
}

describe('PLAFONDS-PORTES-1 — the ceiling wrangler declares is the one the Worker reads', () => {
  it('wrangler reads ONE ceiling for the supplier doors: its name, its own namespace, 300 a minute', () => {
    expect(config.ratelimits).toEqual([
      { name: 'LIMITE_FOURNISSEURS', namespace_id: '2001', simple: { limit: 300, period: 60 } },
    ]);
  });
});

describe('PLAFONDS-PORTES-1 — the supplier doors meet one ceiling per address, before the order book', () => {
  beforeAll(async () => {
    mf = ouvrir(true);
    code = await semer(mf);
  }, LIMITE);

  it('past the ceiling each of his thirteen doors answers 429 by name; the ledger and Séra hear none of them; another address is served in the same minute', async () => {
    const debut = await fenetreFraiche();
    const dans: number[] = [];
    for (let i = 0; i < PLAFOND; i += 1) dans.push((await appel(mf, ELLE, 'GET', '/fulfillment/mine', { bearer: code })).status);

    const seraAvant = seraRecu.length;
    const auDela = {
      commandes: vu(await appel(mf, ELLE, 'GET', '/fulfillment/mine', { bearer: code })),
      produits: vu(await appel(mf, ELLE, 'GET', '/offers/mine', { bearer: code })),
      accepter: vu(await appel(mf, ELLE, 'POST', '/fulfillment/accept', { bearer: code, body: { orderId: ORDER_ACC } })),
      refuser: vu(await appel(mf, ELLE, 'POST', '/fulfillment/refuse', { bearer: code, body: { orderId: ORDER_REF } })),
      defi: vu(await appel(mf, ELLE, 'POST', '/fulfillment/ready/challenge', { bearer: code, body: { orderId: ORDER_RAM } })),
      pret: vu(await appel(mf, ELLE, 'POST', '/fulfillment/ready', { bearer: code, body: { orderId: ORDER_RAM } })),
      ramassage: vu(await appel(mf, ELLE, 'POST', '/fulfillment/ramassage/verify', { bearer: code, body: { orderId: ORDER_RAM, codeRamassage: 'AAA-111' } })),
      retour: vu(await appel(mf, ELLE, 'POST', '/fulfillment/retour/verify', { bearer: code, body: { orderId: ORDER_RAM, codeRetour: 'BBB-222' } })),
      photo: vu(await appel(mf, ELLE, 'POST', '/fulfillment/media', { bearer: code, body: { photo: 'octets' } })),
      cleSonnerie: vu(await appel(mf, ELLE, 'GET', '/fulfillment/sonnerie', { bearer: code })),
      sonnerie: vu(await appel(mf, ELLE, 'POST', '/fulfillment/sonnerie', { bearer: code, body: { endpoint: 'https://fcm.googleapis.com/a', cle: 'k' } })),
      silence: vu(await appel(mf, ELLE, 'POST', '/fulfillment/sonnerie/arreter', { bearer: code, body: { endpoint: 'https://fcm.googleapis.com/a' } })),
      ecran: vu(await appel(mf, ELLE, 'POST', '/fulfillment/ecran-arrete', { bearer: code, body: { erreur: 'Error', ou: [] } })),
    };
    const seraEntendu = seraRecu.length - seraAvant;
    const acceptee = (await marques(ORDER_ACC))['acceptedAt'] !== undefined;
    const refusee = (await marques(ORDER_REF))['refusedAt'] !== undefined;

    const ailleurs = {
      commandes: (await appel(mf, AILLEURS, 'GET', '/fulfillment/mine', { bearer: code })).status,
      accepter: (await appel(mf, AILLEURS, 'POST', '/fulfillment/accept', { bearer: code, body: { orderId: ORDER_AILLEURS } })).status,
    };
    const accepteeAilleurs = (await marques(ORDER_AILLEURS))['acceptedAt'] !== undefined;
    const encoreRefusee = (await appel(mf, ELLE, 'GET', '/fulfillment/mine', { bearer: code })).status;

    expect(fenetre(), 'the walk crossed a minute boundary: its counts are not one window’s').toBe(debut);
    expect({ dans, auDela, seraEntendu, acceptee, refusee, ailleurs, accepteeAilleurs, encoreRefusee }).toEqual({
      dans: Array<number>(PLAFOND).fill(200),
      auDela: {
        commandes: REFUS, produits: REFUS, accepter: REFUS, refuser: REFUS,
        defi: REFUS, pret: REFUS, ramassage: REFUS, retour: REFUS, photo: REFUS,
        cleSonnerie: REFUS, sonnerie: REFUS, silence: REFUS, ecran: REFUS,
      },
      seraEntendu: 0,
      acceptee: false,
      refusee: false,
      ailleurs: { commandes: 200, accepter: 200 },
      accepteeAilleurs: true,
      encoreRefusee: 429,
    });
  }, LIMITE);

  it('made-up codes from one address: within the ceiling the book refuses them 401 as before; every one past it is 429', async () => {
    const debut = await fenetreFraiche();
    const statuts: number[] = [];
    for (let i = 0; i < PLAFOND + 6; i += 1) {
      statuts.push((await appel(mf, INCONNUS, 'GET', '/fulfillment/mine', { bearer: `BF-AAAA-AAAA-AAAA-AA${String(10 + i)}` })).status);
    }
    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect(statuts).toEqual([...Array<number>(PLAFOND).fill(401), ...Array<number>(6).fill(429)]);
  }, LIMITE);

  it('an IPv6 caller is one caller per /48: another address of the same /64, and another /64 of the same /48, share the count; the next /48 does not', async () => {
    const debut = await fenetreFraiche();
    const premier: number[] = [];
    for (let i = 0; i < PLAFOND; i += 1) premier.push((await appel(mf, V6_A, 'GET', '/fulfillment/mine', { bearer: code })).status);
    const memeBloc = (await appel(mf, V6_B, 'GET', '/fulfillment/mine', { bearer: code })).status;
    const autre64 = (await appel(mf, V6_AUTRE_64, 'GET', '/fulfillment/mine', { bearer: code })).status;
    const autreBloc = (await appel(mf, V6_AUTRE, 'GET', '/fulfillment/mine', { bearer: code })).status;
    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect({ premier, memeBloc, autre64, autreBloc }).toEqual({ premier: Array<number>(PLAFOND).fill(200), memeBloc: 429, autre64: 429, autreBloc: 200 });
  }, LIMITE);

  it('from an address past her ceiling, the founder’s doors and the machine doors answer as before — her count is not his, and the machine doors are never counted', async () => {
    const debut = await fenetreFraiche();
    for (let i = 0; i < PLAFOND; i += 1) await appel(mf, CONTROLE, 'GET', '/fulfillment/mine', { bearer: code });
    const epuise = (await appel(mf, CONTROLE, 'GET', '/fulfillment/mine', { bearer: code })).status;

    const fondateur = {
      tableau: (await appel(mf, CONTROLE, 'GET', '/fulfillment/orders', { bearer: OPS })).status,
      codes: (await appel(mf, CONTROLE, 'GET', '/fulfillment/supplier-codes', { bearer: OPS })).status,
      inventaire: (await appel(mf, CONTROLE, 'GET', '/offers/inventaire', { bearer: OPS })).status,
      nouveauCode: (await appel(mf, CONTROLE, 'POST', '/fulfillment/supplier-code', { bearer: OPS, body: { nom: 'Fatou Sawadogo' } })).status,
    };
    const machine = {
      commandePayee: (await confirmer(mf, CONTROLE, ORDER_CTRL)).status,
      offres: (await appel(mf, CONTROLE, 'GET', '/supply-projections', { bearer: SUPPLY })).status,
      reservation: vu(await appel(mf, CONTROLE, 'POST', '/fulfillment/stock-hold', { bearer: INTAKE, body: {} })),
    };
    const preflight = (await mf.dispatchFetch('http://o/fulfillment/mine', { method: 'OPTIONS', headers: { 'CF-Connecting-IP': CONTROLE } })).status;
    const sante = (await appel(mf, CONTROLE, 'GET', '/health')).status;

    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect({ epuise, fondateur, machine, preflight, sante }).toEqual({
      epuise: 429,
      fondateur: { tableau: 200, codes: 200, inventaire: 200, nouveauCode: 200 },
      machine: {
        commandePayee: 200,
        offres: 200,
        // its own refusal, from its own handler: it was never stopped at the ceiling
        reservation: { status: 400, corps: { error: 'malformed', param: 'productVersionId' }, retryAfter: null, cors: '*' },
      },
      preflight: 204,
      sante: 200,
    });
  }, LIMITE);

  it('over EVERY route in the Worker’s own table, by GET and by POST, from an address past the ceiling: exactly her thirteen doors answer 429, and every other route answers as it does from a fresh address', async () => {
    const routes = routesDuWorker();
    for (const porte of SES_PORTES) expect(routes, `${porte} is not in the route table read`).toContain(porte.split(' ')[1]);
    expect(routes.length, 'the route table read is too short to be the table').toBeGreaterThan(SES_PORTES.length * 4);

    const debut = await fenetreFraiche();
    for (let i = 0; i < PLAFOND; i += 1) await appel(mf, TOUT, 'GET', '/fulfillment/mine', { bearer: code });
    const epuise = (await appel(mf, TOUT, 'GET', '/fulfillment/mine', { bearer: code })).status;

    // No credential and no body: every door answers with its own first word.
    // The fresh side asks from its own /48 each time, so nothing it asks is ever counted twice.
    // The spent side asks each route from an address of its own, spent on HER count first:
    // the founder's doors keep their own count, which one address walking every route would spend.
    const depuisEpuisee: Record<string, number> = {};
    const depuisNeuve: Record<string, number> = {};
    const depensees: number[] = [];
    let n = 0;
    for (const chemin of routes) {
      for (const methode of ['GET', 'POST']) {
        n += 1;
        const epuisee = `2001:db8:${(0xb00 + n).toString(16)}::1`;
        for (let i = 0; i < PLAFOND; i += 1) await appel(mf, epuisee, 'GET', '/fulfillment/mine', { bearer: code });
        depensees.push((await appel(mf, epuisee, 'GET', '/fulfillment/mine', { bearer: code })).status);
        depuisEpuisee[`${methode} ${chemin}`] = (await appel(mf, epuisee, methode, chemin)).status;
        depuisNeuve[`${methode} ${chemin}`] = (await appel(mf, `2001:db8:${(0xa00 + n).toString(16)}::1`, methode, chemin)).status;
      }
    }
    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect(new Set(depensees), 'a spent-side address was not past her ceiling').toEqual(new Set([429]));

    const horsSiennes = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).filter(([k]) => !SES_PORTES.includes(k)));
    expect(Object.values(horsSiennes(depuisNeuve)), 'a fresh address was refused: the baseline would prove nothing').not.toContain(429);
    expect({
      epuise,
      refusees: Object.keys(depuisEpuisee).filter((k) => depuisEpuisee[k] === 429).sort(),
      autres: horsSiennes(depuisEpuisee),
    }).toEqual({
      epuise: 429,
      refusees: [...SES_PORTES].sort(),
      autres: horsSiennes(depuisNeuve),
    });
  }, LIMITE);

  it('every ask on his key’s doors is counted per address, wrong key or right: past the ceiling his right key meets 429 too, and the book gives no number', async () => {
    /** The book's own list of the numbers it has given. */
    const numeros = async (): Promise<string[]> => {
      const r = await appel(mf, lecteur(), 'GET', '/fulfillment/supplier-codes', { bearer: OPS });
      if (r.status !== 200) throw new Error(`supplier codes: ${JSON.stringify(r)}`);
      return ((r.json['codes'] ?? []) as { supplierId: string }[]).map((c) => c.supplierId).sort();
    };
    const avant = await numeros();
    const debut = await fenetreFraiche();
    const faux: number[] = [];
    for (let i = 0; i < PLAFOND; i += 1) faux.push((await appel(mf, FONDATEUR_FAUX, 'GET', '/fulfillment/orders', { bearer: FAUSSE })).status);
    const fauxPuisBon = vu(await appel(mf, FONDATEUR_FAUX, 'GET', '/fulfillment/orders', { bearer: OPS }));

    const bon: number[] = [];
    for (let i = 0; i < PLAFOND; i += 1) bon.push((await appel(mf, FONDATEUR_BON, 'GET', '/fulfillment/supplier-codes', { bearer: OPS })).status);
    const admission = vu(await appel(mf, FONDATEUR_BON, 'POST', '/fulfillment/supplier-code', { bearer: OPS, body: { nom: 'Mariam Kaboré' } }));
    const bonPuisFaux = vu(await appel(mf, FONDATEUR_BON, 'GET', '/fulfillment/orders', { bearer: FAUSSE }));
    // Her count is not his: her doors still answer her from his spent address.
    const sesPortes = (await appel(mf, FONDATEUR_BON, 'GET', '/fulfillment/mine', { bearer: code })).status;
    const ailleurs = (await appel(mf, FONDATEUR_AILLEURS, 'GET', '/fulfillment/orders', { bearer: OPS })).status;
    const apres = await numeros();

    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect(avant.length, 'the book read before the walk is empty: it would prove nothing').toBeGreaterThan(0);
    expect({ faux, fauxPuisBon, bon, admission, bonPuisFaux, sesPortes, ailleurs, apres }).toEqual({
      faux: Array<number>(PLAFOND).fill(401),
      fauxPuisBon: REFUS,
      bon: Array<number>(PLAFOND).fill(200),
      admission: REFUS,
      bonPuisFaux: REFUS,
      sesPortes: 200,
      ailleurs: 200,
      // the book's own word: the admission asked past the ceiling gave no number
      apres: avant,
    });
  }, LIMITE);

  it('past his count, EVERY door his key opens answers 429 with his right key; from a fresh address each answers its own word', async () => {
    const debut = await fenetreFraiche();
    const epuisee = '203.0.113.82';
    for (let i = 0; i < PLAFOND; i += 1) await appel(mf, epuisee, 'GET', '/fulfillment/orders', { bearer: FAUSSE });
    const depuisEpuisee: Record<string, unknown> = {};
    const depuisNeuve: Record<string, number> = {};
    let n = 0;
    for (const porte of PORTES_FONDATEUR) {
      const [methode, chemin] = porte.split(' ') as [string, string];
      n += 1;
      depuisEpuisee[porte] = vu(await appel(mf, epuisee, methode, chemin, { bearer: OPS }));
      // A wrong key on the fresh side: each door's own refusal, and nothing in the book moves.
      depuisNeuve[porte] = (await appel(mf, `2001:db8:${(0xc00 + n).toString(16)}::1`, methode, chemin, { bearer: FAUSSE })).status;
    }
    expect(fenetre(), 'the walk crossed a minute boundary').toBe(debut);
    expect({ depuisEpuisee, depuisNeuve }).toEqual({
      depuisEpuisee: Object.fromEntries(PORTES_FONDATEUR.map((p) => [p, REFUS])),
      depuisNeuve: Object.fromEntries(PORTES_FONDATEUR.map((p) => [p, 401])),
    });
  }, LIMITE);
});

describe('PLAFONDS-PORTES-1 — with no ceiling bound, the doors stay open (fail open)', () => {
  it('300 made-up codes from one address are all refused 401 by the book, never 429', async () => {
    ouvert = ouvrir(false);
    await semer(ouvert);
    const statuts = new Set<number>();
    for (let i = 0; i < 300; i += 1) {
      statuts.add((await appel(ouvert, INCONNUS, 'GET', '/fulfillment/mine', { bearer: `BF-BBBB-BBBB-BBBB-B${String(100 + i)}` })).status);
    }
    expect([...statuts]).toEqual([401]);
  }, LIMITE);
});
