import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { installerDocument, retirerDocument } from './doubles/document';
import { bureauRevendeuses, pageRevendeuse } from './revendeuses-nav';
import { SCommandesReel } from '../src/commandes/screen';
import { SOperations } from '../src/operations/screen';
import { rafraichirQuandVisible } from '../src/ui/rafraichir';

/**
 * ═══ RENDU-RÉEL — CROISSANCE-2: long lists draw fifty lines at a time, and the minute waits for the last read ═══
 *
 * Commandes and the resellers' accounts drew every line the book holds, all at
 * once: a long book made the console slow to open on the phones it is meant
 * for. They now draw fifty, then fifty more with each « Voir la suite »; a new
 * tab starts at fifty again, and a line he opened is still drawn when he comes
 * back to the list.
 *
 * The minute refresh started a read every minute even while the last one was
 * still on its way: on a slow line the reads piled up. A minute that comes
 * while a read is on its way now starts none, and so does the moment the tab
 * comes back in front of him.
 *
 * Only host boundaries are doubled: `fetch` (through `wire`), the browser
 * storage, and the browser `document` (bounds at the top of `doubles/document.ts`).
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS = 'cle-ops';
const CLE_C = 'cle-c-croissance';
const SUITE = 'Voir la suite';

/** Order i: paid at minute i, so the book's newest-first order is 120 → 1. */
const ordre = (i: number) => {
  const n = String(i).padStart(3, '0');
  const paye = new Date(Date.UTC(2026, 10, 1, 6, i)).toISOString();
  return {
    orderId: `ord-${n}`, productVersionId: `pv-${n}`, productName: `Article ${n}`,
    productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
    paidAt: paye, zoneTo: 'Gounghin', sellerBasePrice: 10_000,
    supplierId: 'sup-1', supplierResolved: true, registeredAt: paye,
  };
};
const CENT_VINGT = Array.from({ length: 120 }, (_, i) => ordre(i + 1));

const carnet = (ordres: readonly ReturnType<typeof ordre>[]): Route[] => [
  (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: ordres as never } } : null),
  (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
];

/** The orders drawn on his list: one line each, named by its own reference. */
const lignesCommandes = (s: Screen): string[] => s.texts().filter((x) => /^ord-\d{3}$/.test(x));

async function minute(screen: Screen): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  await screen.settle();
}

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  vi.useRealTimers();
  retirerDocument();
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});

describe('CROISSANCE-2 — Commandes draws fifty lines, then fifty more', () => {
  it('120 orders: 50 drawn → « Voir la suite » → 100 → 120, and the button is gone', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    wire(carnet(CENT_VINGT));
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    expect(lignesCommandes(s), `On screen: ${JSON.stringify(s.texts().slice(0, 12))}`).toHaveLength(50);
    expect(lignesCommandes(s)[0], 'newest first, as before').toBe('ord-120');
    expect(s.canPress(SUITE)).toBe(true);

    await s.press(SUITE);
    expect(lignesCommandes(s)).toHaveLength(100);
    expect(s.shows('ord-021')).toBe(true);
    expect(s.shows('ord-020')).toBe(false);

    await s.press(SUITE);
    expect(lignesCommandes(s)).toHaveLength(120);
    expect(s.shows('ord-001')).toBe(true);
    expect(s.shows(SUITE), 'nothing left to draw: no button').toBe(false);
    s.unmount();
  });

  it('a line he opened is still drawn when he comes back; a new tab starts at 50 again', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    wire(carnet(CENT_VINGT));
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press(SUITE);
    // ord-030 is the 91st line: drawn only after « Voir la suite ».
    await s.press('ord-030');
    await s.settle();
    expect(s.shows('Retour'), `his order's page opened. On screen: ${JSON.stringify(s.texts().slice(0, 10))}`).toBe(true);
    await s.press('Retour');
    await s.settle();
    expect(lignesCommandes(s), 'back on the list: the lines he had opened up are still there').toHaveLength(100);
    expect(s.shows('ord-030')).toBe(true);

    await s.press('À accepter');
    await s.press('Tous');
    expect(lignesCommandes(s), 'a new tab starts at fifty again').toHaveLength(50);
    expect(s.shows('ord-030')).toBe(false);
    expect(s.canPress(SUITE)).toBe(true);
    s.unmount();
  });

  it('an order another room asked him to see, deep in the book: its page first, and back on the list it is drawn', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    wire(carnet(CENT_VINGT));
    const s = await mountEcran(<SCommandesReel ouvrir="ord-010" />);
    await s.settle();
    expect(s.shows('Article 010 · Gounghin'), `On screen: ${JSON.stringify(s.texts().slice(0, 10))}`).toBe(true);
    await s.press('Retour');
    await s.settle();
    expect(s.shows('ord-010'), 'the 111th line is reachable without a search').toBe(true);
    expect(s.canPress(SUITE), 'and the rest of the book is still one press away').toBe(true);
    s.unmount();
  });
});

/* ─────────────────────────── the resellers' accounts ─────────────────────────── */

const compte = (i: number) => {
  const n = String(i).padStart(4, '0');
  return {
    accessCodePending: false, accessCodeRevelable: false, accountId: `rs-${n}`,
    createdAt: '2026-12-01T08:00:00.000Z', email: `rs-${n}@exemple.bf`, name: `Revendeuse ${n}`,
    phone: '+22670112233', state: 'active',
  };
};

const bureauShop = (comptes: readonly ReturnType<typeof compte>[]): Route[] => [
  (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
  (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  (p) => (p === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
  (p) => (p === '/reseller/accounts' ? { status: 200, json: { ok: true, accounts: comptes as never } } : null),
  (p) => (p === '/reseller/suivi' ? { status: 200, json: { ok: true, total: 0, lignes: [] } } : null),
];

const lignesComptes = (s: Screen): string[] => s.texts().filter((x) => /^rs-\d{4} · /.test(x));

describe('CROISSANCE-2 — the resellers\' accounts draw fifty lines, then fifty more', () => {
  beforeEach(() => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    storage({ 'boutik.operateur.cle': OPS, 'boutik.livraisons.cle': CLE_C });
  });

  it('120 accounts in one read: 50 → 100 → 120 and the button gone; her page and back keeps them; a tab starts at 50', async () => {
    const w = wire(bureauShop(Array.from({ length: 120 }, (_, i) => compte(i + 1))));
    const s = await mountEcran(<SOperations zone="revendeuses" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await bureauRevendeuses(s);
    await s.settle();
    expect(w.calls.filter((c) => c.path === '/reseller/accounts'), 'the list still comes from Shop+ in one read').toHaveLength(1);
    expect(lignesComptes(s), `On screen: ${JSON.stringify(s.texts().slice(0, 12))}`).toHaveLength(50);

    await s.press(SUITE);
    expect(lignesComptes(s)).toHaveLength(100);
    await pageRevendeuse(s, 'Revendeuse 0090');
    await s.settle();
    expect(s.shows('Retour'), `her page opened. On screen: ${JSON.stringify(s.texts().slice(0, 10))}`).toBe(true);
    await s.press('Retour');
    await s.settle();
    expect(lignesComptes(s), 'back on the list: the lines he had opened up are still there').toHaveLength(100);
    expect(s.shows('Revendeuse 0090')).toBe(true);

    await s.press(SUITE);
    expect(lignesComptes(s)).toHaveLength(120);
    expect(s.shows(SUITE)).toBe(false);

    await s.press('Ventes');
    await s.press('Comptes');
    expect(lignesComptes(s), 'a new tab starts at fifty again').toHaveLength(50);
    expect(w.calls.filter((c) => c.path === '/reseller/accounts')).toHaveLength(1);
    s.unmount();
  });
});

/* ─────────────────────────── the minute waits for the last read ─────────────────────────── */

describe('CROISSANCE-2 — a minute that comes while the last read is on its way starts none', () => {
  it('the helper: a pending read skips every tick and the visible-again read; once it ends, the next minute reads', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const doc = installerDocument();
    let lectures = 0;
    let finir: () => void = () => {};
    const arreter = rafraichirQuandVisible(() => {
      lectures += 1;
      return new Promise<void>((r) => { finir = r; });
    }, 60_000);

    vi.advanceTimersByTime(60_000);
    expect(lectures).toBe(1);
    vi.advanceTimersByTime(3 * 60_000);
    expect(lectures, 'three minutes while it is on its way: no new read').toBe(1);
    doc.cacher();
    doc.montrer();
    expect(lectures, 'back in front of him while it is on its way: no new read either').toBe(1);

    finir();
    await vi.advanceTimersByTimeAsync(0);
    vi.advanceTimersByTime(60_000);
    expect(lectures, 'the read ended: the next minute reads').toBe(2);
    arreter();
  });

  it('a read that is not a promise keeps the old rhythm: every minute', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let lectures = 0;
    const arreter = rafraichirQuandVisible(() => { lectures += 1; }, 60_000);
    vi.advanceTimersByTime(3 * 60_000);
    expect(lectures).toBe(3);
    arreter();
  });

  it('Commandes: a slow read holds the minute — two minutes pass with one read on its way, and the list reads again once it lands', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    installerDocument();
    storage({ 'boutik.operateur.cle': OPS });
    const w = wire(carnet([ordre(1), ordre(2)]));
    const repondre = globalThis.fetch;
    let lent = false;
    let lacher: () => void = () => {};
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (lent && new URL(url, 'http://x').pathname === '/fulfillment/orders') {
        lent = false;
        await new Promise<void>((r) => { lacher = r; });
      }
      return repondre(url, init);
    }) as unknown as typeof globalThis.fetch;
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    const lus = (): number => w.calls.filter((c) => c.path === '/fulfillment/orders').length;
    expect(lus()).toBe(1);

    lent = true;
    await minute(s);
    expect(lus(), 'the minute read has started').toBe(1);
    await minute(s);
    await minute(s);
    expect(lus(), 'two more minutes while it is on its way: no read piled on it').toBe(1);

    await act(async () => { lacher(); });
    await s.settle();
    expect(lus(), 'the slow read landed').toBe(2);
    await minute(s);
    expect(lus(), 'and the next minute reads again').toBe(3);
    expect(s.shows('Article 002 · Gounghin')).toBe(true);
    s.unmount();
  });
});
