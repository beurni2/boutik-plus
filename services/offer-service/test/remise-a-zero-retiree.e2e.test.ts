import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, describe, expect, it } from 'vitest';
import { admettre } from './admettre.js';

/**
 * The fresh start is over (founder's card 2026-12-13, « Yes, remove them »):
 * the erase door, its run and its driver are gone. Asked of the REAL bundle
 * under workerd: even with the old one-run key set on the Worker, the door's
 * address answers exactly what an address that never existed answers, from
 * outside and inside both books, with every key the Worker knows; the offer
 * and the supplier stay.
 */

const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const COMPAT = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'))?.[1];
if (COMPAT === undefined) throw new Error('wrangler.toml has no compatibility_date');
const LIMIT = 90_000;

const ANCIENNE = 'test-retiree-ancienne-cle-b';
const OPS = 'test-ops-retiree-kkkkkkkkkkkkkkkkkkkkkk';
const CLES = {
  FULFILLMENT_WRITE_SECRET: 'test-write-retiree-wwwwwwwwwwwwwwwwwwww',
  SUPPLY_READ_SECRET: 'test-read-retiree-rrrrrrrrrrrrrrrrrrrrrr',
  RESTAURATION_CLE: 'test-restauration-retiree-ssssssssssssss',
};
const ACTIONS = ['effacer', 'redemarrer', 'lire'] as const;
const OFFER_ID = 'offre-retiree';
const PV = 'pv-retiree';
const SEED = {
  commandId: 'seed-retiree',
  offerId: OFFER_ID,
  product: {
    id: PV, supplierId: 'F-0001', version: 1, name: 'Pagne tissé (retirée)', productCode: 'FASO-RTR1', facts: {},
    category: 'fashion_bags_fabrics', zone: 'Gounghin', moderationState: 'approved', status: 'active', supplyMode: 'SELLER_HELD',
  },
  draft: {
    productVersionId: PV, basePrice: 9_000, resellerCommission: 900, eligibleVariants: [], zones: [],
    effective: '2026-07-10T00:00:00.000Z', expiry: '2027-06-30T00:00:00.000Z',
  },
  available: 4,
  asOf: '2026-11-20T08:00:00.000Z',
};

const cfg = unstable_readConfig({ config: TOML });
const SQLITE = new Set((cfg.migrations ?? []).flatMap((m) => m.new_sqlite_classes ?? []));
const LIAISONS = cfg.durable_objects.bindings.filter((b) => SQLITE.has(b.class_name));

const persist = mkdtempSync(join(tmpdir(), 'offres-retiree-'));
const mf = new Miniflare({
  modules: true,
  scriptPath: 'dist/worker/worker.mjs',
  compatibilityDate: COMPAT,
  durableObjects: Object.fromEntries(LIAISONS.map((b) => [b.name, { className: b.class_name, useSQLite: true }])),
  durableObjectsPersist: persist,
  bindings: { ...CLES, FULFILLMENT_OPS_SECRET: OPS, REMISE_A_ZERO_CLE: ANCIENNE },
});
afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
}, LIMIT);

const fondateur = { Authorization: `Bearer ${OPS}`, 'Content-Type': 'application/json' };
async function appel(methode: string, chemin: string, entetes: Record<string, string>, corps?: unknown): Promise<{ status: number; text: string }> {
  const res = await mf.dispatchFetch(`http://o${chemin}`, { method: methode, headers: entetes, ...(corps !== undefined ? { body: JSON.stringify(corps) } : {}) });
  return { status: res.status, text: await res.text() };
}

async function contenu(): Promise<{ offres: number; fournisseurs: number }> {
  const inv = await appel('GET', '/offers/inventaire', fondateur);
  const carnet = await appel('GET', '/fulfillment/supplier-codes', fondateur);
  expect(inv.status, inv.text).toBe(200);
  expect(carnet.status, carnet.text).toBe(200);
  return { offres: (JSON.parse(inv.text) as { items: unknown[] }).items.length, fournisseurs: (JSON.parse(carnet.text) as { codes: unknown[] }).codes.length };
}

describe('the fresh-start door is gone from offer-service', () => {
  it(
    'with the old key still set, its address answers as an address that never existed, outside and inside both books, and nothing is emptied',
    async () => {
      await mf.ready;
      expect((await admettre(mf, OPS, 'Awa Ouédraogo')).supplierId).toBe('F-0001');
      const offre = await appel('POST', '/offers', fondateur, SEED);
      expect(offre.status, offre.text).toBe(200);
      const avant = await contenu();
      expect(avant).toStrictEqual({ offres: 1, fournisseurs: 1 });

      for (const cle of [ANCIENNE, OPS, ...Object.values(CLES)]) {
        const entetes = { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' };
        for (const liaison of LIAISONS) {
          const ns = await mf.getDurableObjectNamespace(liaison.name);
          const id = ns.idFromName('livre').toString();
          for (const action of ACTIONS) {
            const corps = { classe: liaison.name, id, action };
            expect(await appel('POST', '/ops/remise-a-zero', entetes, corps), `${liaison.name} ${action}`).toStrictEqual(
              await appel('POST', '/ops/porte-qui-n-a-jamais-existe', entetes, corps),
            );
          }
        }
        for (const action of ACTIONS) {
          expect(await appel('POST', `/__remise-a-zero/${action}`, entetes), `/__remise-a-zero/${action}`).toStrictEqual(
            await appel('POST', `/__porte-qui-n-a-jamais-existe/${action}`, entetes),
          );
        }
      }

      // Inside: each book is asked at the path the Worker used to forward, beside a path no book ever knew.
      for (const liaison of LIAISONS) {
        const ns = await mf.getDurableObjectNamespace(liaison.name);
        const objet = ns.get(ns.idFromName(liaison.name === 'FULFILLMENT' ? 'paid-orders' : OFFER_ID));
        for (const action of ACTIONS) {
          const a = await objet.fetch(`http://o/__remise-a-zero/${action}`, { method: 'POST' });
          const b = await objet.fetch(`http://o/__porte-qui-n-a-jamais-existe/${action}`, { method: 'POST' });
          expect({ status: a.status, text: await a.text() }, `${liaison.name} ${action}`).toStrictEqual({ status: b.status, text: await b.text() });
        }
      }

      expect(await contenu(), 'the offer and the supplier are still there').toStrictEqual(avant);
    },
    LIMIT,
  );

  it('its run and its driver are gone from the repository', () => {
    expect(existsSync(join(ROOT, '.github', 'workflows', 'remise-a-zero.yml'))).toBe(false);
    expect(existsSync(join(ROOT, 'scripts', 'remise-a-zero.mjs'))).toBe(false);
  });
});
