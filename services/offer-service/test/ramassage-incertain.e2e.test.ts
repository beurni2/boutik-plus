import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { PickupStateAskV1Schema } from '@platform/contracts';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { portePret } from './sera-pret.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ RAMASSAGE-INCERTAIN-1 — A CHECK AT THE STALL WHOSE ANSWER WAS LOST ═══
 *
 * The founder's rule (choice E): « when Séra's answer is lost, the order is
 * marked as unsure. Before a cancel after « prêt » goes through, the book asks
 * Séra whether the rider's code was accepted; if Séra says yes or cannot
 * answer, the cancel is refused. »
 *
 * Before: the supplier typed the rider's code, Séra accepted it, the rider
 * left with the parcel — and the answer never came back. The book read
 * « not handed over », so the founder's cancel went through and the buyer was
 * refunded for a parcel already on the road.
 *
 * The real offer Worker under Miniflare. Outcomes are asked of the Worker's
 * own stored rows (read with it stopped), of the supplier's own list, and of
 * what reached Shop+'s door — never of the answer alone.
 *
 * ⚠ THE DOUBLE'S BOUNDS.
 * `POST /intake/ramassage/verify` is CONTRACT-CERTIFIED to Séra's pickup-check
 * door, the same bounds as ramassage-verify.e2e.test.ts: Bearer must be the
 * intake secret or 401; string command_id/orderId/code or 400; always
 * `{ok:true, verdict}`, « confirmé » when the said code is the course's.
 * `POST /intake/ramassage/etat` takes the canon's own ask (message 11,
 * `PickupStateAskV1`, canon 3.43.0): the double parses the body with the
 * canon's schema, as Séra's door does, or 400 — Bearer the intake secret or
 * 401; the answer `{ok:true, verdict:'confirme'|'non_confirme'}`, the canon's
 * own answer shape. Séra's door and its recorded answers are not in a
 * released Séra yet: when they are, this double is certified against them.
 * Both doors can also answer 503, answer garbage, keep silent, or hold their
 * answer until the test releases it — the ways an answer gets lost or late.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'ramassage-incertain-'));
const OPS = 'test-fulfillment-ops-secret-incertain';
const INTAKE = 'test-fulfillment-write-secret-incertain';
const PROGRESS = 'test-progress-write-secret-incertain';
const SERA_SECRET = 'test-sera-intake-secret-incertain';
const T0 = '2026-12-14T08:00:00.000Z';
const PV = 'pv-incertain-1';
const CODE_COURSE = 'R4M-7QX';
const FAUX_CODE = 'AAA-AAA';
const norm = (c: string): string => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

// A parcel of two for the first walk, one of two for the last, and an order on its own for each other walk.
const A1 = 'ord-ri-a1';
const A2 = 'ord-ri-a2';
const COLIS_A = { packageId: 'col-ri-a', orderIds: [A1, A2] };
const B1 = 'ord-ri-b1';
const B2 = 'ord-ri-b2';
const COLIS_B = { packageId: 'col-ri-b', orderIds: [B1, B2] };
const [S2, S3, S4, S5, S6, S7, S8, S9] = [2, 3, 4, 5, 6, 7, 8, 9].map((n) => `ord-ri-s${n}`) as [string, string, string, string, string, string, string, string];

type Reponse = { status: number; body: unknown } | 'silence';
interface Tenu { readonly orderId: string; repondre(r: Reponse): void }
const NON: Reponse = { status: 200, body: { ok: true, verdict: 'non_confirme' } };
const PERDUE: Reponse = { status: 503, body: { ok: false } };

let verifyMode: 'ok' | 'down' | 'silent' | 'tenu' = 'ok';
let etatMode: 'confirme' | 'non_confirme' | 'down' | 'garbage' | 'silent' | 'tenu' = 'non_confirme';
const verifyTenus: Tenu[] = [];
const etatTenus: Tenu[] = [];
/** Every état ask the double received, verbatim. */
const etatPosts: { auth: string | null; body: string }[] = [];
const versShop: { name: string; orderId: string }[] = [];
let seraServer: Server;
let seraBase = '';
let mf: Miniflare | undefined;
let code = '';

function envoyer(res: ServerResponse, r: Reponse): void {
  if (r === 'silence') return;
  try {
    res.writeHead(r.status, { 'Content-Type': 'application/json' });
    res.end(typeof r.body === 'string' ? r.body : JSON.stringify(r.body));
  } catch { /* the book already gave up on it */ }
}

function makeMf(wired: boolean): Miniflare {
  return new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: persist,
    bindings: {
      FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, PROGRESS_WRITE_SECRET: PROGRESS,
      ...(wired ? { SERA_INTAKE_BASE: seraBase, SERA_INTAKE_SECRET: SERA_SECRET } : {}),
    },
    serviceBindings: {
      MEDIA_PHOTO: gardePhotos,
      STOREFRONT: async (request: Request) => {
        const corps = (await request.json().catch(() => null)) as { name?: string; payload?: { orderId?: string } } | null;
        versShop.push({ name: corps?.name ?? '', orderId: corps?.payload?.orderId ?? '' });
        return Response.json({ ok: true, status: 'recorded' });
      },
    },
  });
}

async function appel(path: string, body: unknown, cle: string) {
  const res = await mf!.dispatchFetch(`http://o${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}

const verifier = (orderId: string, dit: string) => appel('/fulfillment/ramassage/verify', { orderId, codeRamassage: dit }, code);
const annuler = (orderId: string) => appel('/fulfillment/order/annuler', { orderId }, OPS);
const etatsPour = (orderId: string): number => etatPosts.filter((p) => (JSON.parse(p.body) as { orderId?: string }).orderId === orderId).length;
const rejetsPour = (orderId: string): number => versShop.filter((m) => m.name === 'fulfillment.rejected.v1' && m.orderId === orderId).length;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function arrives(liste: readonly unknown[], n: number): Promise<void> {
  for (let i = 0; i < 200 && liste.length < n; i += 1) await pause(25);
  expect(liste.length, 'the ask never reached Séra').toBe(n);
}

/** HIS own list, as his phone reads it. */
async function saLigne(orderId: string): Promise<Record<string, unknown>> {
  const res = await mf!.dispatchFetch('http://o/fulfillment/mine', { headers: { Authorization: `Bearer ${code}` } });
  const corps = (await res.json()) as { orders?: Record<string, unknown>[] };
  const ligne = (corps.orders ?? []).find((o) => o['orderId'] === orderId);
  expect(ligne, `${orderId} is missing from his list`).toBeDefined();
  return (ligne!['fulfillment'] ?? {}) as Record<string, unknown>;
}

const paye = (orderId: string, pkg?: typeof COLIS_A) => ({
  name: 'order.confirmed.v1',
  envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
  payload: {
    orderId, productVersionId: PV, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 8_000,
    ...(pkg !== undefined ? { package: pkg } : {}),
  },
});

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
function rangees(dir: string): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const f of fichiersSous(dir).filter((x) => x.endsWith('.sqlite') && !x.includes('metadata'))) {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
      if (db.prepare("select 1 from sqlite_master where type = 'table' and name = '_cf_KV'").get() === undefined) continue;
      for (const r of db.prepare('select key, value from _cf_KV').all() as unknown as { key: string; value: Uint8Array }[]) {
        out.set(r.key, deserialize(Buffer.from(r.value)));
      }
    } finally {
      db.close();
    }
  }
  return out;
}

beforeAll(async () => {
  const porte = portePret();
  seraServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const isStr = (v: unknown): v is string => typeof v === 'string' && v !== '';
      let parsed: Record<string, unknown> | null = null;
      try { parsed = JSON.parse(body) as Record<string, unknown>; } catch { /* malformed */ }

      if (req.url === '/intake/ramassage/verify') {
        if (verifyMode === 'silent') return;
        if (verifyMode === 'down') return envoyer(res, PERDUE);
        if (req.headers['authorization'] !== `Bearer ${SERA_SECRET}`) return envoyer(res, { status: 401, body: { error: 'unauthorized' } });
        if (parsed === null || !isStr(parsed['command_id']) || !isStr(parsed['orderId']) || !isStr(parsed['code'])) {
          return envoyer(res, { status: 400, body: { ok: false, reason: 'malformed' } });
        }
        if (verifyMode === 'tenu') {
          verifyTenus.push({ orderId: parsed['orderId'], repondre: (r) => envoyer(res, r) });
          return;
        }
        const verdict = norm(parsed['code']) === norm(CODE_COURSE) ? 'confirme' : 'non_confirme';
        return envoyer(res, { status: 200, body: { ok: true, verdict } });
      }

      if (req.url === '/intake/ramassage/etat') {
        etatPosts.push({ auth: req.headers['authorization'] ?? null, body });
        if (etatMode === 'silent') return;
        if (etatMode === 'down') return envoyer(res, PERDUE);
        if (etatMode === 'garbage') return envoyer(res, { status: 200, body: '<html>not json</html>' });
        if (req.headers['authorization'] !== `Bearer ${SERA_SECRET}`) return envoyer(res, { status: 401, body: { error: 'unauthorized' } });
        const demande = PickupStateAskV1Schema.safeParse(parsed);
        if (!demande.success) return envoyer(res, { status: 400, body: { ok: false, reason: 'malformed' } });
        if (etatMode === 'tenu') {
          etatTenus.push({ orderId: demande.data.orderId, repondre: (r) => envoyer(res, r) });
          return;
        }
        return envoyer(res, { status: 200, body: { ok: true, verdict: etatMode } });
      }

      // Séra's « prêt » door answers as the shared stand-in does; its other doors get a plain success.
      const r = req.url === '/intake/readiness' ? porte(body) : { status: 200, body: { ok: true } };
      envoyer(res, r);
    });
  });
  await new Promise<void>((resolve) => seraServer.listen(0, '127.0.0.1', resolve));
  seraBase = `http://127.0.0.1:${(seraServer.address() as AddressInfo).port}`;
  mf = makeMf(true);

  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  code = admis.code;
  const offre = await appel('/offers', {
    commandId: 'seed-incertain-1',
    offerId: 'offer-incertain-1',
    product: {
      id: PV, supplierId: admis.supplierId, version: 1, name: 'Pagne tissé (ramassage)', productCode: 'RI-1', facts: {},
      category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
    },
    draft: {
      productVersionId: PV, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
      effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
    },
    available: 40,
    assets: PHOTOS,
    asOf: T0,
  }, OPS);
  expect(offre.status, offre.text).toBe(200);

  const commandes: [string, typeof COLIS_A | undefined][] = [
    [A1, COLIS_A], [A2, COLIS_A], [B1, COLIS_B], [B2, COLIS_B],
    ...[S2, S3, S4, S5, S6, S7, S8, S9].map((s) => [s, undefined] as [string, undefined]),
  ];
  for (const [o, pkg] of commandes) {
    const r = await appel('/fulfillment/order-confirmed', paye(o, pkg), INTAKE);
    expect(r.status, r.text).toBe(200);
    expect((await appel('/fulfillment/accept', { orderId: o }, code)).json['ok'], o).toBe(true);
  }
  // « Prêt »: one challenge per parcel, one per order on its own.
  for (const groupe of [[A1, A2], [B1, B2], ...[S2, S3, S4, S5, S6, S7, S8, S9].map((s) => [s])]) {
    const ch = await appel('/fulfillment/ready/challenge', { orderId: groupe[0] }, code);
    expect(ch.json['ok'], ch.text).toBe(true);
    for (const o of groupe) {
      const r = await appel('/fulfillment/ready', {
        orderId: o, photoRef: { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'a'.repeat(64), mimeType: 'image/jpeg' },
        readinessChallenge: ch.json['challenge'], qty: 1, variant: PV, availableConfirmed: true, at: T0,
      }, code);
      expect(r.json['status'], `${o}: ${r.text}`).toBe('ready');
    }
  }
}, 90_000);

afterAll(async () => {
  await mf?.dispose();
  seraServer.closeAllConnections();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  rmSync(persist, { recursive: true, force: true });
});

describe('RAMASSAGE-INCERTAIN-1 — a lost answer at the stall keeps the parcel safe from a cancel', () => {
  it('the answer is lost on the way back, Séra says the code WAS accepted: the cancel is refused and the whole parcel reads handed over', async () => {
    verifyMode = 'silent';
    const perdu = await verifier(A1, CODE_COURSE);
    verifyMode = 'ok';
    expect(perdu.status, perdu.text).toBe(503);
    expect(perdu.json).toEqual({ ok: false, reason: 'sera_unreachable' });

    // The founder cancels the OTHER article of the parcel: the check on A1 marked both.
    etatMode = 'confirme';
    const r = await annuler(A2);
    expect(r.status, r.text).toBe(409);
    expect(r.json).toEqual({ ok: false, reason: 'remis_au_coursier' });
    expect(etatsPour(A2), 'Séra was asked once about this order').toBe(1);
    const demande = etatPosts.at(-1)!;
    expect(demande.auth).toBe(`Bearer ${SERA_SECRET}`);
    expect(JSON.parse(demande.body)).toEqual({ orderId: A2 });
    expect(PickupStateAskV1Schema.safeParse(JSON.parse(demande.body)).success, 'the canon’s own ask').toBe(true);

    for (const o of [A1, A2]) {
      const f = await saLigne(o);
      expect(f['handedOverAt'], `${o} must read « en route »`).toEqual(expect.any(String));
      expect(f['refusedAt'], `${o} was cancelled`).toBeUndefined();
    }
  }, 40_000);

  it('the answer is lost, Séra says the code was NOT accepted: the cancel goes through and Shop+ hears the refusal', async () => {
    verifyMode = 'down';
    expect((await verifier(S2, CODE_COURSE)).json).toEqual({ ok: false, reason: 'sera_unreachable' });
    verifyMode = 'ok';

    etatMode = 'non_confirme';
    const r = await annuler(S2);
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ ok: true, status: 'annulee' });
    expect(etatsPour(S2)).toBe(1);
    for (let i = 0; i < 100 && rejetsPour(S2) === 0; i += 1) await pause(100);
    expect(rejetsPour(S2), 'Shop+ never heard the refusal').toBe(1);
    expect((await saLigne(S2))['refusedAt']).toEqual(expect.any(String));
  });

  it('Séra cannot be heard — down, garbage, silent past 10 s: ramassage_incertain every time, nothing written, and the next try asks again', async () => {
    verifyMode = 'down';
    expect((await verifier(S3, CODE_COURSE)).status).toBe(503);
    verifyMode = 'ok';

    let demandes = 0;
    for (const mode of ['down', 'garbage'] as const) {
      etatMode = mode;
      const r = await annuler(S3);
      expect(r.status, `${mode}: ${r.text}`).toBe(409);
      expect(r.json, mode).toEqual({ ok: false, reason: 'ramassage_incertain' });
      demandes += 1;
      expect(etatsPour(S3), `${mode}: the mark stayed, so Séra is asked again`).toBe(demandes);
    }

    etatMode = 'silent';
    const debut = Date.now();
    const r = await Promise.race([annuler(S3), pause(20_000).then(() => null)]);
    const duree = Date.now() - debut;
    etatMode = 'non_confirme';
    expect(r, 'no answer within 20 s: the founder would be left waiting').not.toBeNull();
    expect(r!.status).toBe(409);
    expect(r!.json).toEqual({ ok: false, reason: 'ramassage_incertain' });
    expect(duree, 'the book waited its 10 s before giving up').toBeGreaterThanOrEqual(9_500);
    expect(etatsPour(S3)).toBe(demandes + 1);

    const f = await saLigne(S3);
    expect(f['refusedAt'], 'a cancel was written').toBeUndefined();
    expect(f['handedOverAt'], 'a handover was invented').toBeUndefined();
    expect(rejetsPour(S3), 'Shop+ was told of a refund').toBe(0);
  }, 60_000);

  it('a wrong code typed after a lost check does not clear the earlier mark: the parcel stays protected', async () => {
    verifyMode = 'down';
    expect((await verifier(S4, CODE_COURSE)).status).toBe(503);
    verifyMode = 'ok';
    expect((await verifier(S4, FAUX_CODE)).json).toEqual({ ok: true, verdict: 'non_confirme' });

    etatMode = 'confirme';
    const r = await annuler(S4);
    etatMode = 'non_confirme';
    expect(etatsPour(S4), 'the earlier mark was cleared by the wrong code').toBe(1);
    expect(r.status, r.text).toBe(409);
    expect(r.json).toEqual({ ok: false, reason: 'remis_au_coursier' });
    expect((await saLigne(S4))['handedOverAt']).toEqual(expect.any(String));
  });

  it('a check that says « non » with nothing lost before it leaves no mark: the cancel goes through without asking Séra', async () => {
    expect((await verifier(S5, FAUX_CODE)).json).toEqual({ ok: true, verdict: 'non_confirme' });
    const avant = etatPosts.length;
    const r = await annuler(S5);
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ ok: true, status: 'annulee' });
    expect(etatPosts.length, 'Séra was asked with no mark standing').toBe(avant);
  });

  it('the right code after a lost check hands the parcel over and lifts the mark', async () => {
    verifyMode = 'down';
    expect((await verifier(S6, CODE_COURSE)).status).toBe(503);
    verifyMode = 'ok';
    expect((await verifier(S6, CODE_COURSE)).json).toEqual({ ok: true, verdict: 'confirme' });
    expect((await saLigne(S6))['handedOverAt']).toEqual(expect.any(String));
    // the store, read at the end, holds no mark for it
  });

  it('while Séra is asked, the code at the stall is confirmed: Séra’s late « non » cannot cancel a parcel the rider now holds', async () => {
    verifyMode = 'down';
    expect((await verifier(S7, CODE_COURSE)).status).toBe(503);
    verifyMode = 'ok';

    etatMode = 'tenu';
    const enCours = annuler(S7);
    await arrives(etatTenus, 1);
    // The book takes the stall check while the cancel waits on Séra.
    expect((await verifier(S7, CODE_COURSE)).json).toEqual({ ok: true, verdict: 'confirme' });
    etatTenus.shift()!.repondre(NON);
    const r = await enCours;
    etatMode = 'non_confirme';
    expect(r.status, r.text).toBe(409);
    expect(r.json).toEqual({ ok: false, reason: 'remis_au_coursier' });
    const f = await saLigne(S7);
    expect(f['handedOverAt']).toEqual(expect.any(String));
    expect(f['refusedAt'], 'the cancel was written over a handed-over parcel').toBeUndefined();
  });

  it('while Séra is asked, a new check starts at the stall: the cancel answers verification_en_cours; that check’s « non » leaves the old mark', async () => {
    verifyMode = 'down';
    expect((await verifier(S8, CODE_COURSE)).status).toBe(503);

    etatMode = 'tenu';
    const enCours = annuler(S8);
    await arrives(etatTenus, 1);
    verifyMode = 'tenu';
    const verification = verifier(S8, FAUX_CODE);
    await arrives(verifyTenus, 1);
    etatTenus.shift()!.repondre(NON);
    const r = await enCours;
    expect(r.status, r.text).toBe(409);
    expect(r.json).toEqual({ ok: false, reason: 'verification_en_cours' });
    expect((await saLigne(S8))['refusedAt'], 'the cancel was written while a check was out').toBeUndefined();

    verifyTenus.shift()!.repondre(NON);
    expect((await verification).json).toEqual({ ok: true, verdict: 'non_confirme' });
    verifyMode = 'ok';

    etatMode = 'non_confirme';
    const ensuite = await annuler(S8);
    expect(etatsPour(S8), 'the mark of the lost check stayed, so Séra is asked again').toBe(2);
    expect(ensuite.status, ensuite.text).toBe(200);
    expect(ensuite.json).toMatchObject({ ok: true, status: 'annulee' });
  });

  it('two cancels while Séra is asked: one writes the refusal, the other reads it — one instant, one refusal', async () => {
    verifyMode = 'down';
    expect((await verifier(S9, CODE_COURSE)).status).toBe(503);
    verifyMode = 'ok';

    etatMode = 'tenu';
    const un = annuler(S9);
    const deux = annuler(S9);
    await arrives(etatTenus, 2);
    etatTenus.shift()!.repondre(NON);
    etatTenus.shift()!.repondre(NON);
    const [r1, r2] = await Promise.all([un, deux]);
    etatMode = 'non_confirme';
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect([r1.json['status'], r2.json['status']].sort()).toEqual(['already_refused', 'annulee']);
    expect(r1.json['refusedAt'], 'two different refusal instants').toBe(r2.json['refusedAt']);
    expect((await saLigne(S9))['refusedAt']).toBe(r1.json['refusedAt']);
  });

  it('two checks on one parcel: the first says « non » while the second is still out, then the second’s answer is lost — the mark stays', async () => {
    verifyMode = 'tenu';
    const premiere = verifier(B1, FAUX_CODE);
    await arrives(verifyTenus, 1);
    const seconde = verifier(B2, CODE_COURSE);
    await arrives(verifyTenus, 2);
    verifyTenus.shift()!.repondre(NON);
    expect((await premiere).json).toEqual({ ok: true, verdict: 'non_confirme' });
    verifyTenus.shift()!.repondre(PERDUE);
    expect((await seconde).json).toEqual({ ok: false, reason: 'sera_unreachable' });
    verifyMode = 'ok';

    etatMode = 'confirme';
    const r = await annuler(B1);
    etatMode = 'non_confirme';
    expect(etatsPour(B1), 'the first « non » lifted a mark the second check still needed').toBe(1);
    expect(r.status, r.text).toBe(409);
    expect(r.json).toEqual({ ok: false, reason: 'remis_au_coursier' });
    for (const o of [B1, B2]) expect((await saLigne(o))['handedOverAt'], o).toEqual(expect.any(String));
  });

  it('Séra’s address taken out of the settings after a lost check: the cancel is still refused, and nobody is asked', async () => {
    await mf!.dispose();
    mf = makeMf(false);
    const avant = etatPosts.length;
    const r = await annuler(S3);
    expect(r.status, r.text).toBe(409);
    expect(r.json).toEqual({ ok: false, reason: 'ramassage_incertain' });
    expect(etatPosts.length).toBe(avant);
  });

  it('ASK THE STORE: the marks stand exactly where an answer is still missing, and nothing was cancelled that the rider holds', async () => {
    await mf!.dispose();
    mf = undefined;
    const lus = rangees(persist);
    const marque = (o: string) => lus.get(`ramassageincertain:${o}`);

    // Still unsure: Séra could never say.
    expect(marque(S3)).toEqual({ orderId: S3, depuis: expect.any(String) });
    expect(lus.has(`refus:${S3}`)).toBe(false);
    expect(lus.has(`progressoutbox:${S3}:rejected`), 'a refund message was filed').toBe(false);
    expect(lus.has(`handover:${S3}`)).toBe(false);

    // Settled: no mark left anywhere else.
    for (const o of [A1, A2, B1, B2, S2, S4, S5, S6, S7, S8, S9]) expect(marque(o), o).toBeUndefined();

    // Handed over on Séra's word — the whole parcel, never cancelled.
    for (const o of [A1, A2, B1, B2, S4, S6, S7]) {
      expect(lus.get(`handover:${o}`), o).toMatchObject({ orderId: o });
      expect(lus.has(`refus:${o}`), o).toBe(false);
      expect(lus.has(`progressoutbox:${o}:rejected`), o).toBe(false);
    }
    // Cancelled on Séra's « non », or with nothing unsure: refunded, the message filed.
    for (const o of [S2, S5, S8, S9]) {
      expect(lus.get(`refus:${o}`), o).toMatchObject({ orderId: o, par: 'fondateur' });
      expect(lus.get(`progressoutbox:${o}:rejected`), o).toMatchObject({ event: { name: 'fulfillment.rejected.v1' } });
      expect(lus.has(`handover:${o}`), o).toBe(false);
    }
    for (const o of [A1, A2, B1, B2, S3, S4, S6, S7]) expect(rejetsPour(o), `Shop+ was told ${o} was refunded`).toBe(0);
  });
});
