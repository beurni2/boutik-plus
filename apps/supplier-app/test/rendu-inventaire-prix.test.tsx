import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SProduitsReal } from '../src/v2/produits-real';
import { initialState } from '../src/v2/machine';
import { resolveOperationsService } from '../src/operations/service';

/**
 * ═══ RENDU-RÉEL — A PRODUCT ROW WITHOUT ITS PRICES IS NOT SHOWN AS « 0 FCFA » ═══
 *
 * The standing law of every read on this console: a row the book never wrote
 * whole is DROPPED, never rendered half-formed. The inventory read (the one his
 * ops key makes, `GET /offers/inventaire`) must hold it for the two money
 * fields too: a product whose base price or commission is not a number is not
 * a product at 0 FCFA, and must not reach his list — exactly as the scoped
 * list (`/offers?supplierId=`) already refuses it.
 *
 * Proven twice: at the port (what `listInventaire` hands the screen) and on
 * the mounted « Produits » screen (what he actually sees). Only
 * `globalThis.fetch` is faked; the fake checks his key as the real route does.
 */

const OPS_KEY = 'cle-ops';
const MOI = 'supplier-founder-001';

const entier = {
  offerId: 'offer-entier',
  productVersionId: 'pv-entier',
  name: 'Bazin entier',
  category: 'fashion_bags_fabrics',
  basePrice: 10_000,
  resellerCommission: 1_000,
  available: 5,
  assetRefs: [],
  supplierId: MOI,
};

/** The same product, with one money field changed (or removed when `undefined`). */
const sans = (nom: string, champ: 'basePrice' | 'resellerCommission', valeur: unknown) => {
  const r: Record<string, unknown> = { ...entier, offerId: `offer-${nom}`, productVersionId: `pv-${nom}`, name: nom };
  if (valeur === undefined) delete r[champ];
  else r[champ] = valeur;
  return r;
};

function inventaire(items: readonly Record<string, unknown>[]): Route[] {
  return [
    (path, _b, _s, headers) => {
      if (path !== '/offers/inventaire') return null;
      if (headers['authorization'] !== `Bearer ${OPS_KEY}`) return { status: 401, json: { error: 'unauthorized' } };
      return { status: 200, json: { asOf: '2026-12-08T08:00:00.000Z', items: items as never } };
    },
    (path) =>
      path === '/fulfillment/supplier-codes'
        ? { status: 200, json: { ok: true, codes: [{ supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }] } }
        : null,
  ];
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_OFFER_BASE'] = 'http://offer.test';
  storage({ 'boutik.operateur.cle': OPS_KEY });
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

const CAS = {
  'base price': [sans('Sac sans prix', 'basePrice', undefined), sans('Sac prix en texte', 'basePrice', '10000')],
  commission: [sans('Pagne sans commission', 'resellerCommission', undefined), sans('Pagne commission nulle', 'resellerCommission', null)],
} as const;

describe('a row the book never wrote whole is dropped — the money fields included', () => {
  for (const [champ, demis] of Object.entries(CAS)) {
    it(`the port: a row whose ${champ} is not a number never reaches the screen`, async () => {
      wire(inventaire([entier, ...demis]));
      const ops = resolveOperationsService();
      expect(ops, 'no operations client').not.toBeNull();
      const inv = await ops!.listInventaire(OPS_KEY);
      expect(inv.ok).toBe(true);
      expect(inv.ok ? inv.rows.map((r) => r.name) : [], 'a half-written row was handed to the screen').toEqual(['Bazin entier']);
    });

    it(`the screen: a product whose ${champ} is not a number is not listed; the whole one is`, async () => {
      wire(inventaire([entier, ...demis]));
      const cache = { current: { rows: null, asOf: null } };
      const screen = await mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />);
      expect(screen.shows('Bazin entier'), 'the whole product must be listed').toBe(true);
      for (const d of demis) {
        expect(screen.shows(String(d['name'])), `« ${String(d['name'])} » is listed without its ${champ}`).toBe(false);
      }
      screen.unmount();
    });
  }
});
