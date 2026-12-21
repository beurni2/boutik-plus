import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SProduitsReal } from '../src/v2/produits-real';
import { initialState } from '../src/v2/machine';

/**
 * ═══ RENDU-RÉEL — CROISSANCE-2: HIS PRODUCTS LIST DRAWS 50 LINES AT A TIME ═══
 *
 * The console reads his whole inventory (up to 1 000 products, pages of 40)
 * and used to draw every line at once — on a modest phone, a screen that
 * freezes while it builds. Now it draws the first 50, and « Voir la suite »
 * adds 50 more; a new search or a new supplier choice starts at 50 again.
 * Three walks:
 *   · 120 products: 50 → 100 → 120, and « Voir la suite » is gone at the end;
 *   · with 100 drawn, a search that matches 99 draws 50 of them, and the rest
 *     is one « Voir la suite » away;
 *   · with 100 drawn under « Tous », choosing one supplier (60 products) draws
 *     50 of his, with « Voir la suite » for the last 10.
 *
 * Only host boundaries are doubled: `fetch` (through `wire`, answering the
 * inventory a page at a time as the real Worker does) and the browser storage
 * (his operator key). APPEARANCE: nothing — the walk counts the product names
 * he can read and the controls he can press, never how they look.
 */

const OPS = 'cle-ops-fondateur';
const OPS_SLOT = 'boutik.operateur.cle';
const MOI = 'supplier-founder-001';
const AUTRE = 'supplier-autre-002';
const SUITE = 'Voir la suite';

const ligne = (nom: string, supplierId: string, i: number) => ({
  offerId: `offer-${supplierId}-${String(i).padStart(3, '0')}`, productVersionId: `pv-${supplierId}-${i}`,
  name: `${nom} ${String(i).padStart(3, '0')}`, category: 'fashion_bags_fabrics', basePrice: 7_000,
  resellerCommission: 700, available: 9, assetRefs: [], supplierId,
});

/** The inventory, a page at a time: rows after the cursor, `next` while more remain. */
function inventaire(lignes: readonly ReturnType<typeof ligne>[]): Route[] {
  return [
    (path, _b, search) => {
      if (path !== '/offers/inventaire') return null;
      const demande = Number(search.get('limit') ?? lignes.length);
      const cursor = search.get('cursor');
      const start = cursor === null ? 0 : lignes.findIndex((r) => r.offerId === cursor) + 1;
      const page = lignes.slice(start, start + demande);
      const end = start + page.length;
      return {
        status: 200,
        json: { asOf: '2026-12-21T08:00:00.000Z', items: page as never, ...(end < lignes.length ? { next: page[page.length - 1]!.offerId } : {}) },
      };
    },
    (path) =>
      path === '/fulfillment/supplier-codes'
        ? { status: 200, json: { ok: true, codes: [...new Set(lignes.map((l) => l.supplierId))].map((supplierId) => ({ supplierId, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true })) } }
        : null,
  ];
}

/** The product names he can read, in order. */
const noms = (screen: Screen, nom: string): string[] => screen.texts().filter((t) => new RegExp(`^${nom} \\d{3}$`).test(t));

const monter = () =>
  mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={{ current: { rows: null, asOf: null } }} />);

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('CROISSANCE-2 — his products list draws 50 lines, and 50 more with each « Voir la suite »', () => {
  it('120 products: 50 → 100 → 120, and « Voir la suite » is gone once all are drawn', async () => {
    const lignes = Array.from({ length: 120 }, (_, i) => ligne('Pagne', MOI, i + 1));
    const w = wire(inventaire(lignes));
    const screen = await monter();
    expect(w.calls.filter((c) => c.path === '/offers/inventaire'), 'the whole inventory is read (pages of 40)').toHaveLength(3);
    expect(screen.shows('120 en ligne'), 'the count is the whole list, not the lines drawn').toBe(true);

    expect(noms(screen, 'Pagne'), `the first draw is the first 50. On screen: ${noms(screen, 'Pagne').length} lines`).toEqual(lignes.slice(0, 50).map((l) => l.name));
    expect(screen.canPress(SUITE), '« Voir la suite » is there while lines remain').toBe(true);

    await screen.press(SUITE);
    expect(noms(screen, 'Pagne'), 'one press: 50 more').toEqual(lignes.slice(0, 100).map((l) => l.name));
    expect(screen.canPress(SUITE)).toBe(true);

    await screen.press(SUITE);
    expect(noms(screen, 'Pagne'), 'second press: the last 20').toEqual(lignes.map((l) => l.name));
    expect(screen.shows(SUITE), '« Voir la suite » leaves once every line is drawn').toBe(false);

    // The next step is still his: the last line opens its product, and coming
    // back from it keeps his place in the list.
    await screen.press('Pagne 120');
    expect(screen.canPress('Retour'), `the product opened. On screen: ${JSON.stringify(screen.texts().slice(0, 12))}`).toBe(true);
    expect(screen.shows('120 en ligne'), 'the list is behind its product').toBe(false);
    await screen.press('Retour');
    expect(noms(screen, 'Pagne'), 'back on his list: still all 120 lines').toEqual(lignes.map((l) => l.name));
    expect(screen.shows(SUITE)).toBe(false);
    screen.unmount();
  });

  it('with 100 drawn, a new search starts at 50 again: 99 match, 50 drawn, the rest one press away', async () => {
    const lignes = Array.from({ length: 120 }, (_, i) => ligne('Pagne', MOI, i + 1));
    wire(inventaire(lignes));
    const screen = await monter();
    await screen.press(SUITE);
    expect(noms(screen, 'Pagne')).toHaveLength(100);

    await screen.type('Pagne 0', 'Rechercher');
    const trouves = lignes.filter((l) => l.name.startsWith('Pagne 0')).map((l) => l.name);
    expect(trouves).toHaveLength(99);
    expect(noms(screen, 'Pagne'), 'a new search draws its first 50').toEqual(trouves.slice(0, 50));
    expect(screen.canPress(SUITE)).toBe(true);

    await screen.press(SUITE);
    expect(noms(screen, 'Pagne'), 'one press: the other 49').toEqual(trouves);
    expect(screen.shows(SUITE)).toBe(false);

    // Clearing the search is a new search too: the whole list, from 50.
    await screen.press('Effacer');
    expect(noms(screen, 'Pagne'), 'cleared: the first 50 of the whole list').toEqual(lignes.slice(0, 50).map((l) => l.name));
    expect(screen.canPress(SUITE)).toBe(true);
    screen.unmount();
  });

  it('with 100 drawn under « Tous », choosing one supplier starts at 50 again: 50 of his 60, then the last 10', async () => {
    const siens = Array.from({ length: 60 }, (_, i) => ligne('Pagne', MOI, i + 1));
    const autres = Array.from({ length: 60 }, (_, i) => ligne('Bazin', AUTRE, i + 1));
    // His card for the other supplier names her chip (each row under « Tous » carries her id).
    wire([
      ...inventaire([...siens, ...autres]),
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [{ supplierId: AUTRE, name: 'Awa Tissus', phone: '' }] } } : null),
    ]);
    const screen = await monter();
    expect(noms(screen, 'Pagne').length + noms(screen, 'Bazin').length, '« Tous »: 50 of 120').toBe(50);
    await screen.press(SUITE);
    expect(noms(screen, 'Pagne').length + noms(screen, 'Bazin').length, '« Tous »: 100 of 120').toBe(100);

    await screen.press('Awa Tissus');
    expect(noms(screen, 'Pagne'), 'only that supplier\'s products').toEqual([]);
    expect(noms(screen, 'Bazin'), 'a new choice draws its first 50').toEqual(autres.slice(0, 50).map((l) => l.name));
    expect(screen.canPress(SUITE)).toBe(true);

    await screen.press(SUITE);
    expect(noms(screen, 'Bazin'), 'one press: the last 10').toEqual(autres.map((l) => l.name));
    expect(screen.shows(SUITE)).toBe(false);
    screen.unmount();
  });
});
