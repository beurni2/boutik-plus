import React from 'react';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { ongletRestrictions } from './livraisons-nav';
import { SERA, miniflareDuDepot } from './bundle-voisin';
import { SOperations, type ZoneConsole } from '../src/operations/screen';

/**
 * ═══ RENDU-RÉEL × SEAM — ACTUALISER-VRAI-1: his console left open, on the REAL Séra and order service ═══
 *
 * The founder leaves « Livraisons » open. Meanwhile, from another device, on
 * the services' own doors: a course is given to Séra, a rider signs up, a code
 * is taken away, a restriction is written. One minute later every tab must say
 * what Séra's BOOK says, from the desk's own reads: one board for the whole
 * desk, one list of riders, one of codes, one of restrictions. Then the road
 * is cut for a minute, and comes back. On « Fournisseurs », « Actualiser la
 * liste » must bring a supplier admitted from the other device.
 *
 * Séra's own logistics Worker and this repo's built offer Worker answer; only
 * `globalThis.fetch` is routed, and only the minute's clock is moved by hand.
 * Séra's custody Worker is not in this walk: no parcel is carried here.
 *
 * ⚠ Séra's bundle lives in its own repo: skipped, with the reason in the title,
 * where no clone sits beside this one; older than its source, it is refused.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const OFFER_BUNDLE = fileURLToPath(new URL('../../../services/offer-service/dist/worker/worker.mjs', import.meta.url));
const compat = (): string => {
  const toml = readFileSync(fileURLToPath(new URL('../../../services/offer-service/wrangler.toml', import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error('offer-service wrangler.toml has no compatibility_date');
  return found[1]!;
};
const Miniflare = miniflareDuDepot();
type Mf = InstanceType<typeof Miniflare>;
type Json = Record<string, unknown>;

const OPS = 'test-ops-actualiser-vrai-walk-boutik';
const FULFILL = 'test-fulfillment-write-actualiser-vrai';
const CLE_SERA = 'test-sera-ops-actualiser-vrai-walk';
const INTAKE = 'test-sera-intake-actualiser-vrai-walk';
const SERA_BASE = 'http://sera.test';
/** The services judge every date by their own clock, so the walk's follow it. */
const dans = (heures: number): string => new Date(Date.now() + heures * 3_600_000).toISOString();
const LOC = { zone: 'Zogona, Ouagadougou', landmark: "À l'échangeur", directions: '', maskedRelay: '' };

const AUTO = 'La page se met à jour toute seule, chaque minute.';
const PAS_A_JOUR = "La liste n'a pas pu être mise à jour. Elle a peut-être changé depuis.";

let sera!: Mf;
let offre!: Mf;
const dirs: string[] = [];
const dossier = (tag: string): string => {
  const d = mkdtempSync(join(tmpdir(), `actualiser-vrai-${tag}-`));
  dirs.push(d);
  return d;
};
/** Every call the console made to Séra, and how Séra answered it. */
let versSera: string[] = [];
let seraCoupee = false;

/** NOT A FAKE: every call is ROUTED to the real Worker its host names. */
const routee = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const u = new URL(String(input));
  if (u.host === 'offer.test') return offre.dispatchFetch(`http://offer${u.pathname}${u.search}`, init as never);
  if (u.host !== 'sera.test') throw new Error(`the console called a host it has no business calling: ${u.host}`);
  if (seraCoupee) throw new TypeError('Failed to fetch');
  const res = await sera.dispatchFetch(u.toString(), init as never);
  versSera.push(`${init?.method ?? 'GET'} ${u.pathname} ${res.status}`);
  return res;
};

/** The other device, on the service's own door. */
async function demander(mf: Mf, url: string, cle: string, body?: unknown): Promise<Json> {
  const res = await mf.dispatchFetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  expect(res.status, `${url}: ${text}`).toBe(200);
  return JSON.parse(text) as Json;
}
const versLogistique = (path: string, body?: unknown, cle = CLE_SERA): Promise<Json> => demander(sera, `${SERA_BASE}${path}`, cle, body);
async function course(orderId: string): Promise<void> {
  await versLogistique('/intake/funding', { orderId, status: 'funded', paymentMode: 'FULL_PREPAY', asOf: dans(-1) }, INTAKE);
  await versLogistique('/intake/readiness', { orderId, ready: true, asOf: dans(-1), supplierRef: 'supplier-actualiser-vrai' }, INTAKE);
  await versLogistique('/ops/task', { command_id: `t-${orderId}`, orderId, location: LOC, window: { start: dans(0), end: dans(8) } });
}
const inscrire = (riderId: string, displayName: string): Promise<Json> => versLogistique('/ops/riders', { riderId, displayName, phoneAlias: `alias-${riderId}` });
async function admettre(nom: string): Promise<string> {
  const r = await demander(offre, 'http://offer/fulfillment/supplier-code', OPS, { nom, commandId: `cmd-${nom}` });
  return String(r['supplierId']);
}

const bureau = (zone: ZoneConsole): React.ReactElement => (
  <SOperations zone={zone} opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />
);
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 400 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}
async function uneMinute(): Promise<void> {
  await act(async () => { vi.advanceTimersByTime(60_000); });
}
const onglets = (s: Screen): string => [
  ...new Set(s.tree.root.findAll((n) => n.props['accessibilityRole'] === 'tab').map((n) => String(n.props['accessibilityLabel'] ?? ''))),
].join(' | ');

beforeAll(async () => {
  if (!existsSync(OFFER_BUNDLE)) throw new Error(`no bundle at ${OFFER_BUNDLE} — pretest builds it`);
  if (SERA.raisonSaut !== null) return;
  SERA.exigerAJour();
  offre = new Miniflare({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
    compatibilityDate: compat(),
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: dossier('offre'),
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: FULFILL },
  });
  sera = new Miniflare({
    modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
    durableObjects: { LOGISTICS: 'LogisticsDO' },
    durableObjectsPersist: dossier('sera'),
    bindings: { SERA_OPS_SECRET: CLE_SERA, SERA_INTAKE_SECRET: INTAKE },
  });
}, 120_000);
afterAll(async () => {
  await Promise.all([sera?.dispose(), offre?.dispose()]);
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  storage({ 'boutik.operateur.cle': OPS, 'boutik.coursiers.cle': CLE_SERA });
  versSera = [];
  seraCoupee = false;
  (globalThis as { fetch: unknown }).fetch = routee;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

describe.skipIf(SERA.raisonSaut !== null)(SERA.titre('his console left open, on the REAL Séra logistics and offer Workers'), () => {
  it('« Livraisons » says within the minute what Séra’s book says, from one board; a minute without Séra takes nothing away; « Actualiser la liste » brings the new supplier on « Fournisseurs »', async () => {
    await inscrire('rider-awa', 'Awa');
    await versLogistique('/ops/rider-code/mint', { riderId: 'rider-awa' });
    await course('ord-premier');
    const fatou = await admettre('Fatou Sawadogo');

    const s = await mountEcran(bureau('coursiers'));
    await attendre(s, () => onglets(s).includes('Courses, 1') && onglets(s).includes('Coursiers, 1'), 'the desk read Séra');
    expect(s.shows(AUTO)).toBe(true);
    await ongletRestrictions(s);
    await attendre(s, () => s.canPress('Fatou Sawadogo'), 'the choices');
    expect(s.canPress('Retirer'), 'no restriction yet').toBe(false);

    // The other device, on the services' own doors.
    await course('ord-second');
    await inscrire('rider-issa', 'Issa');
    await versLogistique('/ops/rider-code/revoke', { riderId: 'rider-awa' });
    await versLogistique('/ops/riders/exclusions', { riderId: 'rider-awa', supplierId: fatou, exclu: true });
    // ASK THE BOOK first: what the desk must say is what Séra holds.
    const board = (await versLogistique('/ops/board'))['board'] as { queued: { orderId: string }[]; riders: unknown[] };
    expect(board.queued.map((q) => q.orderId).sort()).toEqual(['ord-premier', 'ord-second']);
    expect(board.riders).toHaveLength(2);
    expect((await versLogistique('/ops/rider-codes'))['codes']).toEqual([]);

    versSera = [];
    await uneMinute();
    await attendre(s, () => s.shows('Awa ne porte jamais pour Fatou Sawadogo') && s.canPress('Issa'), 'the restriction and the new rider');
    await attendre(s, () => onglets(s).includes('Courses, 2') && onglets(s).includes('Coursiers, 2'), 'the tabs follow');
    expect([...versSera].sort(), 'one read of each, all answered').toEqual([
      'GET /ops/board 200', 'GET /ops/rider-codes 200', 'GET /ops/riders 200', 'GET /ops/riders/exclusions 200',
    ]);
    await s.press('Coursiers');
    expect(s.texts().filter((x) => x === 'Pas de code'), 'Awa’s code is gone at the book, and Issa has none yet').toHaveLength(2);
    await s.press('Courses');
    expect(s.canPress('ord-second')).toBe(true);

    // The road to Séra is cut for a minute.
    seraCoupee = true;
    await uneMinute();
    await attendre(s, () => s.shows(PAS_A_JOUR), 'the list said to be old');
    expect(s.canPress('ord-premier') && s.canPress('ord-second'), 'nothing is taken away').toBe(true);
    seraCoupee = false;
    await course('ord-troisieme');
    await uneMinute();
    await attendre(s, () => s.canPress('ord-troisieme'), 'and right again');
    expect(s.shows(PAS_A_JOUR)).toBe(false);
    expect(onglets(s)).toContain('Courses, 3');

    // « Fournisseurs »: his own order service, when he asks.
    await s.rerender(bureau('fournisseurs'));
    await attendre(s, () => s.canPress('Fatou Sawadogo'), 'his suppliers');
    expect(s.shows(AUTO)).toBe(false);
    await admettre('Moussa Traoré');
    await s.press('Actualiser la liste');
    await attendre(s, () => s.canPress('Moussa Traoré'), 'the supplier admitted from the other device');
    s.unmount();
  }, 90_000);
});
