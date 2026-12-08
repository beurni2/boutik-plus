import { describe, expect, it } from 'vitest';
import offerRouter, { OfferDO } from '../worker/offer-do.js';
import { founderOneCreateCommand } from '../src/supply-endpoint.js';
import { etatCompteur } from './doubles/stockage-compteur.js';
import { PHOTOS } from './photos.js';

/**
 * THE RESELLER CATALOGUE IS READ IN BOUNDED LOTS, AND ONE PRODUCT THAT CANNOT
 * BE READ IS LEFT OUT — NEVER THE WHOLE FEED.
 *
 * Shop+ reads the whole catalogue in one request (`/supply-entries`) and waits
 * for it at most SUPPLY_READ_TIMEOUT_MS = 2 000 ms (shop-plus
 * services/storefront-service/src/delais.ts:22, used by
 * supply-collection.ts's `AbortSignal.timeout`). Past that wait every
 * reseller's feed is empty. So the products are read LOT_LECTURE at a time —
 * 20, the bound the order book already uses for its own parallel reads
 * (`PHOTO_LOOKUP_MAX`, worker/fulfillment-do.ts) — and a product whose read
 * fails is not in the answer: never served from an older copy, never the
 * reason the others are not served. (Shop+ reads a product the list does not
 * carry by its own single road; the list's silence is never its denial.)
 *
 * This drives the REAL router and REAL `OfferDO` instances over a namespace
 * double that only adds what a test needs to see: how many calls are in flight
 * at once, a fixed wait per call, and one object whose call is refused the way
 * Cloudflare refuses one (« Durable Object reset because its code was
 * updated »). Its bounds are those of `doubles/stockage-compteur.ts`.
 */

const SUPPLY_READ_TIMEOUT_MS = 2_000;
const LOT_LECTURE = 20;
const T0 = new Date(Date.now() - 60_000).toISOString();

class EspaceMesure {
  delaiMs = 0;
  enVol = 0;
  maxEnVol = 0;
  refuse: string | null = null;
  readonly instances = new Map<string, { fetch(r: Request): Promise<Response> }>();
  idFromName(name: string): { name: string } {
    return { name };
  }
  get(id: { name: string }): { fetch(r: Request): Promise<Response> } {
    return {
      fetch: async (r: Request): Promise<Response> => {
        const entree = new URL(r.url).pathname === '/entry';
        if (entree) {
          this.enVol += 1;
          this.maxEnVol = Math.max(this.maxEnVol, this.enVol);
        }
        try {
          if (entree && this.delaiMs > 0) await new Promise((res) => setTimeout(res, this.delaiMs));
          if (entree && this.refuse === id.name) throw new Error('Durable Object reset because its code was updated.');
          let inst = this.instances.get(id.name);
          if (inst === undefined) {
            inst = new OfferDO(etatCompteur() as unknown as DurableObjectState, {}) as unknown as { fetch(r: Request): Promise<Response> };
            this.instances.set(id.name, inst);
          }
          return await inst.fetch(r);
        } finally {
          if (entree) this.enVol -= 1;
        }
      },
    };
  }
}

function creer(i: number) {
  const base = founderOneCreateCommand(T0);
  const n = String(i).padStart(4, '0');
  const pv = `pv-${n}`;
  return {
    ...base, assets: PHOTOS, commandId: `cmd-${i}`, offerId: `offer-${n}`,
    product: { ...base.product, id: pv, name: `Produit ${i}` },
    draft: { ...base.draft, productVersionId: pv },
  };
}

async function monter(n: number): Promise<{ espace: EspaceMesure; env: { OFFER: EspaceMesure } }> {
  const espace = new EspaceMesure();
  const env = { OFFER: espace };
  for (let i = 0; i < n; i += 1) {
    const r = await offerRouter.fetch(
      new Request('https://do/offers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(creer(i)) }),
      env as never,
    );
    expect(r.status).toBe(200);
  }
  return { espace, env };
}

const lire = (env: unknown): Promise<Response> => offerRouter.fetch(new Request('https://do/supply-entries'), env as never);

describe('the reseller catalogue read', () => {
  it('one product whose read is refused is left out; every other product is served', async () => {
    const { espace, env } = await monter(20);
    espace.refuse = 'offer-0007';
    const res = await lire(env).catch((e: unknown) => new Response(String(e), { status: 599 }));
    expect(res.status, await res.clone().text()).toBe(200);
    const ids = ((await res.json()) as { offerId: string }[]).map((e) => e.offerId);
    expect(ids).toHaveLength(19);
    expect(ids).not.toContain('offer-0007');
  });

  it(`the products are read ${LOT_LECTURE} at a time — never one by one, never all at once`, async () => {
    const { espace, env } = await monter(45);
    espace.delaiMs = 5;
    const res = await lire(env);
    expect(res.status).toBe(200);
    expect(((await res.json()) as unknown[]).length).toBe(45);
    expect(espace.maxEnVol, 'calls in flight at once').toBe(LOT_LECTURE);
  });

  it(`450 products at 20 ms a read answer inside Shop+'s ${SUPPLY_READ_TIMEOUT_MS} ms wait`, async () => {
    const { espace, env } = await monter(450);
    espace.delaiMs = 20;
    const debut = Date.now();
    const res = await lire(env);
    const duree = Date.now() - debut;
    expect(res.status).toBe(200);
    expect(((await res.json()) as unknown[]).length).toBe(450);
    expect(duree, `the read took ${duree} ms`).toBeLessThan(SUPPLY_READ_TIMEOUT_MS);
  }, 60_000);
});
