import React from 'react';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { miniflareDuDepot } from './bundle-voisin';
import { admettre } from './admettre';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { t } from '../src/i18n';
import { gardePhotos } from '../../../services/offer-service/test/doubles/garde-photos';

/**
 * ═══ RENDU-RÉEL + THE SEAM — PLAFONDS-PORTES-1: the supplier's screen when
 * his address is past the ceiling ═══
 *
 * His console, mounted whole, every call of his app going to the BUILT offer
 * Worker in miniflare, with miniflare's own rate limiter bound under the name
 * the offer wrangler.toml declares (read by wrangler itself) at a ceiling a
 * walk can cross. Each of his calls carries one fixed caller address, as the
 * edge would stamp it.
 *
 * What a refusal by the ceiling must never do to him: blank the tree, tell
 * him his code is wrong, send him back to the code door, or forget his code.
 * What it must leave: « Réessayer » on his orders read and « Vérifier le
 * code » on the pickup check, both pressable, and both reaching the next step
 * once the minute has passed. The outcome is asked of the LEDGER (the
 * founder's board read) and of what the Séra stand-in received, never of the
 * screen alone.
 *
 * MINIFLARE'S LIMITER IS A FIXED WINDOW on the wall clock where the
 * platform's slides. So the walk never relies on luck: it starts with
 * MARGE_MS or more left in its minute, waits for the next minute before each
 * retry, and checks at the end of each step that the minute did not change
 * under it.
 *
 * Only native boundaries are doubled, and `globalThis.fetch` is the one
 * replaced: it routes his app's calls to the real Worker. No app code is
 * stubbed. The Séra stand-in holds the bounds of Séra's real pickup door,
 * as `services/offer-service/test/ramassage-verify.e2e.test.ts` states them:
 * the intake Bearer or 401, string command_id/orderId/code or 400, else
 * `{ ok: true, verdict }`, case and separators forgiven on the code. No
 * recorded answer of that door exists in `@platform/recorded-answers`, so
 * those stated bounds are its certification.
 *
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance.
 */

const OFFER_DIR = fileURLToPath(new URL('../../../services/offer-service/', import.meta.url));
const OFFER_BUNDLE = join(OFFER_DIR, 'dist/worker/worker.mjs');
type Ratelimit = { name: string; namespace_id: string };
const wrangler = createRequire(join(OFFER_DIR, 'package.json'))('wrangler') as {
  unstable_readConfig(o: { config: string }): { compatibility_date?: string; ratelimits?: Ratelimit[] };
};
const config = wrangler.unstable_readConfig({ config: join(OFFER_DIR, 'wrangler.toml') });
const bloc = (config.ratelimits ?? []).find((r) => r.namespace_id === '2001');
if (bloc === undefined) throw new Error('the offer wrangler.toml declares no ceiling with namespace_id 2001');
const NOM = bloc.name;

const Miniflare = miniflareDuDepot();
type Livre = InstanceType<typeof Miniflare>;

const OPS = 'seam-ops-secret-plafond-kkkkkkkk';
const FULFILL = 'seam-fulfillment-write-plafond';
const SERA_INTAKE = 'seam-sera-intake-plafond';
const T0 = '2026-12-02T08:00:00.000Z';
const SUPPLIER = 'F-0001'; // the number the book gives at the first admission
const PV = 'pv-rendu-plafond';
const ORDER = 'ord-rendu-plafond';
const CODE_COURSIER = 'KVN-38M';
const CLE_CODE = 'boutik.fournisseur.code';

/** The ceiling the walk crosses: small, so a minute holds the whole step. */
const PLAFOND = 4;
const PERIODE_MS = 60_000;
const MARGE_MS = 15_000;

/** Documentation addresses (RFC 5737): his phone, and the seeding hand. */
const ELLE = '203.0.113.60';
const SEMIS = '192.0.2.60';

const dirs: string[] = [];
const previous = globalThis.fetch;
/** Every call his app made to the book, with the status the Worker answered. */
const appels: { method: string; path: string; status: number }[] = [];
/** Any host his app called besides the book — a finding, never a silent pass. */
const inattendus: string[] = [];
/** Every pickup check Séra's door received. */
const seraRecu: string[] = [];

let sera!: Server;
let seraBase = '';
let livre!: Livre;
let code = '';

const norme = (v: string): string => v.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The test's own hand on the book — seeding and reading the ledger, never his app's road. */
async function livreAppel(method: 'GET' | 'POST', path: string, body: unknown, auth: string, ip = SEMIS) {
  const res = await livre.dispatchFetch(`http://offer${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: auth, 'CF-Connecting-IP': ip },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}

/** His code, his product, one paid order he accepted and made ready — a coursier is coming. */
async function scene(): Promise<string> {
  const admis = await admettre(livre, 'http://offer', OPS, 'Awa Ouédraogo');
  expect(admis.supplierId).toBe(SUPPLIER);
  const sien = admis.code;
  const s = await livreAppel('POST', '/offers', {
    commandId: 'seed-rendu-plafond', offerId: 'offer-rendu-plafond',
    product: {
      id: PV, supplierId: SUPPLIER, version: 1, name: 'Bazin riche', productCode: 'RP-PLAFOND-1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 9_000, resellerCommission: 900, eligibleVariants: [], zones: [],
      effective: '2026-07-01T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 10,
    asOf: T0,
  }, `Bearer ${OPS}`);
  expect(s.status, s.text).toBe(200);
  const paye = await livreAppel('POST', '/fulfillment/order-confirmed', {
    name: 'order.confirmed.v1',
    envelope: {
      command_id: `ord-confirm-${ORDER}`, correlation_id: `corr-${ORDER}`,
      aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1',
    },
    payload: {
      orderId: ORDER, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
      paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 9_000,
    },
  }, `Bearer ${FULFILL}`);
  expect(paye.status, paye.text).toBe(200);
  const acc = await livreAppel('POST', '/fulfillment/accept', { orderId: ORDER }, `Bearer ${sien}`);
  expect(acc.status, acc.text).toBe(200);
  const ch = await livreAppel('POST', '/fulfillment/ready/challenge', { orderId: ORDER }, `Bearer ${sien}`);
  expect(ch.status, ch.text).toBe(200);
  const ready = await livreAppel('POST', '/fulfillment/ready', {
    orderId: ORDER,
    photoRef: { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'e'.repeat(64), mimeType: 'image/jpeg' },
    readinessChallenge: ch.json['challenge'], qty: 1, variant: PV, availableConfirmed: true, at: new Date().toISOString(),
  }, `Bearer ${sien}`);
  expect(ready.status, ready.text).toBe(200);
  return sien;
}

/** THE LEDGER: the order's marks on the founder's board, read with his key. */
async function marques(): Promise<Record<string, unknown>> {
  const r = await livreAppel('GET', '/fulfillment/orders', null, `Bearer ${OPS}`);
  expect(r.status, r.text).toBe(200);
  const ligne = (r.json['orders'] as Record<string, unknown>[]).find((o) => o['orderId'] === ORDER);
  expect(ligne, `${ORDER} is not in the book`).toBeDefined();
  return (ligne!['fulfillment'] as Record<string, unknown> | undefined) ?? {};
}

/**
 * Spend what is left of his address's minute, from his address, with his
 * code, until the Worker refuses — the statuses seen, in order.
 */
async function epuiser(): Promise<number[]> {
  const vus: number[] = [];
  for (let i = 0; i <= PLAFOND; i += 1) {
    const r = await livreAppel('GET', '/fulfillment/mine', null, `Bearer ${code}`, ELLE);
    vus.push(r.status);
    if (r.status === 429) break;
  }
  return vus;
}

const fenetre = (): number => Math.floor(Date.now() / PERIODE_MS);
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A minute with MARGE_MS or more left in it. */
async function minuteFraiche(): Promise<number> {
  const reste = PERIODE_MS - (Date.now() % PERIODE_MS);
  if (reste < MARGE_MS) await dormir(reste + 50);
  return fenetre();
}
/** The start of the next minute. */
async function minuteSuivante(): Promise<number> {
  await dormir(PERIODE_MS - (Date.now() % PERIODE_MS) + 50);
  return fenetre();
}

/** Real I/O runs outside React's microtasks: wait, inside act, until it lands. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

const statutsDe = (path: string): number[] => appels.filter((a) => a.path === path).map((a) => a.status);

beforeAll(async () => {
  if (!existsSync(OFFER_BUNDLE)) throw new Error(`no offer bundle at ${OFFER_BUNDLE} — pretest builds it`);
  sera = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const reponse = (status: number, json: unknown): void => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      // The readiness outbox shares this base: answered so its retries stay quiet.
      if (req.url !== '/intake/ramassage/verify') return reponse(200, { ok: true, applied: true });
      seraRecu.push(body);
      if (req.headers['authorization'] !== `Bearer ${SERA_INTAKE}`) return reponse(401, { error: 'unauthorized' });
      let p: Record<string, unknown> | null = null;
      try { p = JSON.parse(body) as Record<string, unknown>; } catch { /* malformed */ }
      const chaine = (v: unknown): v is string => typeof v === 'string' && v !== '';
      if (p === null || !chaine(p['command_id']) || !chaine(p['orderId']) || !chaine(p['code'])) {
        return reponse(400, { ok: false, reason: 'malformed' });
      }
      const verdict = p['orderId'] === ORDER && norme(p['code']) === norme(CODE_COURSIER) ? 'confirme' : 'non_confirme';
      return reponse(200, { ok: true, verdict });
    });
  });
  await new Promise<void>((resolve) => sera.listen(0, '127.0.0.1', resolve));
  seraBase = `http://127.0.0.1:${(sera.address() as AddressInfo).port}`;

  const d = mkdtempSync(join(tmpdir(), 'rendu-plafond-'));
  dirs.push(d);
  livre = new Miniflare({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
    compatibilityDate: config.compatibility_date,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: d,
    bindings: {
      FULFILLMENT_OPS_SECRET: OPS,
      FULFILLMENT_WRITE_SECRET: FULFILL,
      SERA_INTAKE_BASE: seraBase,
      SERA_INTAKE_SECRET: SERA_INTAKE,
    },
    ratelimits: { [NOM]: { namespace_id: bloc.namespace_id, simple: { limit: PLAFOND, period: 60 } } },
    // PHOTO-PORTE-2 — media's claim door, as the certified stand-in answers it: « prêt » claims its photo first.
    serviceBindings: { MEDIA_PHOTO: gardePhotos },
  });
  code = await scene();
}, 60_000);

afterAll(async () => {
  await livre?.dispose();
  sera?.closeAllConnections();
  await new Promise<void>((resolve) => (sera === undefined ? resolve() : sera.close(() => resolve())));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

beforeEach(() => {
  wiredEnv();
  appels.length = 0;
  inattendus.length = 0;
  // ONLY globalThis.fetch is replaced: his app's own ports call it, and each
  // call reaches the real Worker from his one address.
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.host !== 'offer.test') {
      inattendus.push(u.host);
      throw new TypeError(`no route to ${u.host}`);
    }
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
    headers['cf-connecting-ip'] = ELLE;
    const res = await livre.dispatchFetch(`http://offer${u.pathname}${u.search}`, { ...init, headers } as never);
    appels.push({ method: init?.method ?? 'GET', path: u.pathname, status: res.status });
    return res;
  }) as unknown as typeof globalThis.fetch;
});

afterEach(() => {
  vi.useRealTimers();
  globalThis.fetch = previous;
});

describe('PLAFONDS-PORTES-1 — past the ceiling, his screen keeps him in and gives him a way on', () => {
  it('his orders read and « Vérifier le code », each refused by the ceiling: the tree stands, no wrong-code sentence, his code kept, the retry pressable — and after the minute each reaches its next step, asked of the ledger', async () => {
    // The minute refresh stays still: every read below is one he asked for.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const store = storage({ [CLE_CODE]: code });

    // ── 1. His orders read, past the ceiling ──
    const w1 = await minuteFraiche();
    const epuise = await epuiser();
    expect(epuise.at(-1), `his address was never refused past ${PLAFOND} asks: ${JSON.stringify(epuise)}`).toBe(429);

    const screen = await mountEcran(<FournisseurApp />);
    await screen.press(t('fournisseur.onglet_commandes'));
    await attendre(screen, () => statutsDe('/fulfillment/mine').length > 0 && screen.shows(t('fournisseur.echec')), 'the refused orders read');
    // Two reads: Accueil's (the page opens there), then Commandes'. Both meet the ceiling.
    expect(statutsDe('/fulfillment/mine'), 'his orders read met the ceiling').toEqual([429, 429]);
    expect(screen.shows(t('fournisseur.code_refuse')), 'a ceiling is not a wrong code').toBe(false);
    expect(screen.shows(t('fournisseur.porte_titre')), 'he stays off the code door').toBe(false);
    expect(screen.canPress(t('fournisseur.code_ressaisir')), 'he is not asked to type his code again').toBe(false);
    expect(store.get(CLE_CODE), 'his code is kept').toBe(code);
    expect(screen.canPress(t('fournisseur.reessayer')), '« Réessayer » is there and pressable').toBe(true);
    expect(fenetre(), 'the step crossed a minute boundary: its counts are not one window’s').toBe(w1);

    // ── 2. The next minute: « Réessayer » reaches his list ──
    const w2 = await minuteSuivante();
    await screen.press(t('fournisseur.reessayer'));
    await screen.laisserPoser();
    await screen.laisserPoser();
    await attendre(screen, () => screen.canPress(t('ramassage.verifier')), 'his ready order, after « Réessayer »');
    expect(statutsDe('/fulfillment/mine'), 'the retry read the book').toEqual([429, 429, 200]);
    expect(screen.shows(t('fournisseur.echec'))).toBe(false);
    expect(screen.shows(t('fournisseur.etape_prete')), 'his order is on screen, ready').toBe(true);

    // ── 3. « Vérifier le code », past the ceiling ──
    const encore = await epuiser();
    expect(encore.at(-1), `his address was not refused again in this minute: ${JSON.stringify(encore)}`).toBe(429);
    await screen.type(CODE_COURSIER, t('ramassage.placeholder'));
    await screen.press(t('ramassage.verifier'));
    await attendre(screen, () => screen.shows(t('ramassage.echec_reseau')), 'the « try again » sentence on the pickup check');
    expect(statutsDe('/fulfillment/ramassage/verify'), 'the pickup check met the ceiling').toEqual([429]);
    expect(screen.shows(t('ramassage.non_confirme')), 'a ceiling is never « do not hand it over »').toBe(false);
    expect(screen.shows(t('fournisseur.code_refuse')), 'a ceiling is not a wrong code').toBe(false);
    expect(screen.shows(t('fournisseur.porte_titre')), 'he stays off the code door').toBe(false);
    expect(store.get(CLE_CODE), 'his code is kept').toBe(code);
    expect(screen.canPress(t('ramassage.verifier')), '« Vérifier le code » is there and pressable').toBe(true);
    expect(seraRecu, 'ASK SÉRA: no pickup check crossed past the ceiling').toEqual([]);
    expect((await marques())['handedOverAt'], 'ASK THE LEDGER: nothing marked past the ceiling').toBeUndefined();
    expect(fenetre(), 'the step crossed a minute boundary: its counts are not one window’s').toBe(w2);

    // ── 4. The next minute: the same press reaches Séra's verdict ──
    const w3 = await minuteSuivante();
    await screen.press(t('ramassage.verifier'));
    await attendre(screen, () => screen.shows(t('ramassage.confirme')), 'the confirmed pickup');
    expect(statutsDe('/fulfillment/ramassage/verify')).toEqual([429, 200]);
    expect(seraRecu.length, 'ASK SÉRA: one pickup check, the one within the ceiling').toBe(1);
    expect((await marques())['handedOverAt'], 'ASK THE LEDGER: the colis left his hands').toEqual(expect.any(String));
    expect(screen.shows(t('ramassage.echec_reseau'))).toBe(false);
    expect(fenetre(), 'the step crossed a minute boundary').toBe(w3);
    expect(inattendus, 'nothing but the book was asked').toEqual([]);
    screen.unmount();
  }, 300_000);
});
