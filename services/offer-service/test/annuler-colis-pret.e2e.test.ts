import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';
import { PHOTOS } from './photos.js';

/**
 * ═══ « ANNULER ET REMBOURSER » AFTER « PRÊT »: ONE ARTICLE, OR A PARCEL OF SEVERAL ═══
 *
 * After « prêt », the founder's cancel works for an order that is a parcel on
 * its own, until the supplier hands it to a rider. For an article of a parcel
 * that holds several, today's rule stays: 409 `already_ready`, and nothing is
 * written — no refusal row, no `fulfillment.rejected.v1` for Shop+. That case
 * completes in a later release.
 *
 * The real offer Worker under Miniflare. Outcomes are asked of the Worker's
 * own stored rows, read with it stopped, and of what reached Shop+'s door.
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

const versShop: { name: string; orderId: string }[] = [];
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
  mf = new Miniflare({
    modules: true,
    scriptPath: SCRIPT,
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: persist,
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: INTAKE, PROGRESS_WRITE_SECRET: PROGRESS },
    serviceBindings: {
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
  rmSync(persist, { recursive: true, force: true });
});

describe('the founder cancels after « prêt »', () => {
  it('an article of a ready parcel of two: 409 already_ready, on either article', async () => {
    for (const o of [ORD1, ORD2]) {
      const r = await appel('/fulfillment/order/annuler', { orderId: o }, OPS);
      expect(r.status, `${o}: ${r.text}`).toBe(409);
      expect(r.json, o).toEqual({ ok: false, reason: 'already_ready' });
    }
  });

  it('a ready order that is a parcel on its own: cancelled', async () => {
    const r = await appel('/fulfillment/order/annuler', { orderId: SEULE }, OPS);
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ ok: true, status: 'annulee' });
    for (let i = 0; i < 50 && !versShop.some((m) => m.name === 'fulfillment.rejected.v1'); i += 1) await new Promise((x) => setTimeout(x, 100));
    expect(versShop.filter((m) => m.name === 'fulfillment.rejected.v1').map((m) => m.orderId)).toEqual([SEULE]);
  });

  it('ASK THE STORE: no refusal row and no cancel message for the parcel\'s articles; both for the order on its own', async () => {
    await mf!.dispose();
    mf = undefined;
    const lus = rangees(persist);
    for (const o of [ORD1, ORD2]) {
      expect(lus.has(`ready:${o}`), `${o} is not ready`).toBe(true);
      expect(lus.has(`refus:${o}`), `a refusal row was written for ${o}`).toBe(false);
      expect(lus.has(`progressoutbox:${o}:rejected`), `a cancel message was filed for ${o}`).toBe(false);
    }
    expect(lus.get(`refus:${SEULE}`)).toMatchObject({ orderId: SEULE, par: 'fondateur' });
    expect(lus.get(`progressoutbox:${SEULE}:rejected`), 'the cancel message was never filed').toMatchObject({ event: { name: 'fulfillment.rejected.v1' } });
    expect(versShop.filter((m) => m.name === 'fulfillment.rejected.v1' && m.orderId !== SEULE), 'Shop+ was told a parcel article was cancelled').toEqual([]);
  });
});
