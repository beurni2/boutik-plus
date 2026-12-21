import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';
import { portePret } from './sera-pret.js';
import { gardePhotos } from './doubles/garde-photos.js';

/**
 * ═══ « ANNULER ET REMBOURSER » AFTER « PRÊT »: ONE ARTICLE, OR A PARCEL OF SEVERAL ═══
 *
 * After « prêt », the founder's cancel works until the supplier hands the
 * parcel to a rider — for an order that is a parcel on its own, and for one
 * article of a parcel that holds several (founder choice 3, the bag). The
 * cancelled article takes the one-article road: a refusal row, one
 * `fulfillment.rejected.v1` for Shop+, its pickup check refused at the stall
 * without asking Séra. The rest of the parcel leaves as planned: the code at
 * the stall still hands it over, and the cancelled article stays behind.
 *
 * The real offer Worker under Miniflare. Outcomes are asked of the Worker's
 * own stored rows, read with it stopped, and of what reached Shop+'s door.
 *
 * ⚠ THE SÉRA DOUBLE IS CONTRACT-CERTIFIED to Séra's pickup-check door, the
 * same bounds as colis.e2e.test.ts: Bearer must be the intake secret or 401;
 * string command_id/orderId/code or 400; `{ok:true, verdict}`, « confirmé »
 * for any article of the parcel when the said code is the course's.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'annuler-colis-'));
const OPS = 'test-fulfillment-ops-secret-colis-pret';
const INTAKE = 'test-fulfillment-write-secret-colis-pret';
const PROGRESS = 'test-progress-write-secret-colis-pret';
const T0 = '2026-12-07T08:00:00.000Z';
const ORD1 = 'ord-colis-pret-1';
const ORD2 = 'ord-colis-pret-2';
const SEULE = 'ord-colis-pret-seule';
const COLIS = { packageId: 'col-pret-1', orderIds: [ORD1, ORD2] };
const SERA_SECRET = 'test-sera-intake-secret-colis-pret';
const CODE_COURSE = 'K7-P2Q';
const norm = (c: string): string => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

const versShop: { name: string; orderId: string }[] = [];
const seraDemande: string[] = [];
let seraServer: Server;
let seraBase = '';
let mf: Miniflare | undefined;
let code = '';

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

const paye = (orderId: string, pv: string, pkg?: typeof COLIS) => ({
  name: 'order.confirmed.v1',
  envelope: { command_id: `ord-confirm-${orderId}`, correlation_id: `corr-${orderId}`, aggregateVersion: 5, actor: 'shop-plus:order-emitter', serverTime: T0, version: 'v1' },
  payload: {
    orderId, productVersionId: pv, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 8_000,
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
      if (req.url !== '/intake/ramassage/verify') {
        // Séra's « prêt » door answers as the shared stand-in does; its other doors get a plain success.
        const r = req.url === '/intake/readiness' ? porte(Buffer.concat(chunks).toString('utf8')) : { status: 200, body: { ok: true } };
        res.writeHead(r.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(r.body));
        return;
      }
      if (req.headers['authorization'] !== `Bearer ${SERA_SECRET}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      let parsed: Record<string, unknown> | null = null;
      try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>; } catch { /* malformed */ }
      const isStr = (v: unknown): v is string => typeof v === 'string' && v !== '';
      if (parsed === null || !isStr(parsed['command_id']) || !isStr(parsed['orderId']) || !isStr(parsed['code'])) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, reason: 'malformed' }));
        return;
      }
      seraDemande.push(parsed['orderId']);
      const verdict = COLIS.orderIds.includes(parsed['orderId']) && norm(parsed['code']) === norm(CODE_COURSE) ? 'confirme' : 'non_confirme';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, verdict }));
    });
  });
  await new Promise<void>((resolve) => seraServer.listen(0, '127.0.0.1', resolve));
  seraBase = `http://127.0.0.1:${(seraServer.address() as AddressInfo).port}`;
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: persist,
    bindings: {
      FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, PROGRESS_WRITE_SECRET: PROGRESS,
      SERA_INTAKE_BASE: seraBase, SERA_INTAKE_SECRET: SERA_SECRET,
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
  const admis = await admettre(mf, OPS, 'Awa Ouédraogo');
  code = admis.code;
  for (const [pv, n] of [['pv-colis-pret-a', 'a'], ['pv-colis-pret-b', 'b'], ['pv-colis-pret-c', 'c']] as const) {
    const r = await appel('/offers', {
      commandId: `seed-colis-pret-${n}`,
      offerId: `offer-colis-pret-${n}`,
      product: {
        id: pv, supplierId: admis.supplierId, version: 1, name: `Pagne ${n}`, productCode: `CP-${n}`, facts: {},
        category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
      },
      draft: {
        productVersionId: pv, basePrice: 8_000, resellerCommission: 800, eligibleVariants: [], zones: [],
        effective: '2026-07-10T00:00:00.000Z', expiry: '2027-12-31T00:00:00.000Z',
      },
      available: 3,
      assets: PHOTOS,
      asOf: T0,
    }, OPS);
    expect(r.status, r.text).toBe(200);
  }
  for (const [o, pv, pkg] of [[ORD1, 'pv-colis-pret-a', COLIS], [ORD2, 'pv-colis-pret-b', COLIS], [SEULE, 'pv-colis-pret-c', undefined]] as const) {
    const r = await appel('/fulfillment/order-confirmed', paye(o, pv, pkg), INTAKE);
    expect(r.status, r.text).toBe(200);
    expect((await appel('/fulfillment/accept', { orderId: o }, code)).json['ok']).toBe(true);
  }
  // The parcel is made ready in one act: one challenge, one photo, both articles.
  const ch = await appel('/fulfillment/ready/challenge', { orderId: ORD1 }, code);
  expect(ch.json['ok'], ch.text).toBe(true);
  for (const [o, pv] of [[ORD1, 'pv-colis-pret-a'], [ORD2, 'pv-colis-pret-b']] as const) {
    const r = await appel('/fulfillment/ready', {
      orderId: o, photoRef: { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'a'.repeat(64), mimeType: 'image/jpeg' },
      readinessChallenge: ch.json['challenge'], qty: 1, variant: pv, availableConfirmed: true, at: T0,
    }, code);
    expect(r.json['status'], `${o}: ${r.text}`).toBe('ready');
  }
  const ch2 = await appel('/fulfillment/ready/challenge', { orderId: SEULE }, code);
  const r = await appel('/fulfillment/ready', {
    orderId: SEULE, photoRef: { ref: 'media/0f8fad5b-d9cb-469f-a165-70867728950e', sha256: 'b'.repeat(64), mimeType: 'image/jpeg' },
    readinessChallenge: ch2.json['challenge'], qty: 1, variant: 'pv-colis-pret-c', availableConfirmed: true, at: T0,
  }, code);
  expect(r.json['status'], r.text).toBe('ready');
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
  await new Promise<void>((resolve) => seraServer.close(() => resolve()));
  rmSync(persist, { recursive: true, force: true });
});

describe('the founder cancels after « prêt »', () => {
  it('one article of a ready parcel of two: cancelled, like an order on its own', async () => {
    const r = await appel('/fulfillment/order/annuler', { orderId: ORD1 }, OPS);
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ ok: true, status: 'annulee' });
    const encore = await appel('/fulfillment/order/annuler', { orderId: ORD1 }, OPS);
    expect(encore.json, 'a second tap announces nothing new').toMatchObject({ ok: true, status: 'already_refused' });
  });

  it('a ready order that is a parcel on its own: cancelled', async () => {
    const r = await appel('/fulfillment/order/annuler', { orderId: SEULE }, OPS);
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ ok: true, status: 'annulee' });
    for (let i = 0; i < 50 && versShop.filter((m) => m.name === 'fulfillment.rejected.v1').length < 2; i += 1) await new Promise((x) => setTimeout(x, 100));
    expect(versShop.filter((m) => m.name === 'fulfillment.rejected.v1').map((m) => m.orderId).sort()).toEqual([ORD1, SEULE].sort());
  });

  it('at the stall: the cancelled article is refused without asking Séra; the rest of the parcel leaves', async () => {
    const refusee = await appel('/fulfillment/ramassage/verify', { orderId: ORD1, codeRamassage: CODE_COURSE }, code);
    expect(refusee.status, refusee.text).toBe(409);
    expect(refusee.json).toEqual({ ok: false, reason: 'refusee' });
    expect(seraDemande, 'Séra was asked about the cancelled article').toEqual([]);
    const part = await appel('/fulfillment/ramassage/verify', { orderId: ORD2, codeRamassage: CODE_COURSE }, code);
    expect(part.json, part.text).toEqual({ ok: true, verdict: 'confirme' });
    expect(seraDemande).toEqual([ORD2]);
  });

  it('ASK THE STORE: the cancelled article is refunded and stays at the stall; the other one went with the rider', async () => {
    await mf!.dispose();
    mf = undefined;
    const lus = rangees(persist);
    expect(lus.get(`refus:${ORD1}`)).toMatchObject({ orderId: ORD1, par: 'fondateur' });
    expect(lus.get(`progressoutbox:${ORD1}:rejected`), 'the cancel message was never filed').toMatchObject({ event: { name: 'fulfillment.rejected.v1' } });
    expect(lus.has(`handover:${ORD1}`), 'the cancelled article was handed to the rider').toBe(false);
    expect(lus.has(`ready:${ORD2}`)).toBe(true);
    expect(lus.has(`refus:${ORD2}`), 'the rest of the parcel was cancelled too').toBe(false);
    expect(lus.has(`progressoutbox:${ORD2}:rejected`), 'a cancel message was filed for the rest of the parcel').toBe(false);
    expect(lus.get(`handover:${ORD2}`), 'the rest of the parcel never left').toMatchObject({ orderId: ORD2 });
    expect(lus.get(`refus:${SEULE}`)).toMatchObject({ orderId: SEULE, par: 'fondateur' });
    expect(lus.get(`progressoutbox:${SEULE}:rejected`), 'the cancel message was never filed').toMatchObject({ event: { name: 'fulfillment.rejected.v1' } });
    expect(versShop.filter((m) => m.name === 'fulfillment.rejected.v1' && m.orderId === ORD2), 'Shop+ was told the rest of the parcel was cancelled').toEqual([]);
  });
});
