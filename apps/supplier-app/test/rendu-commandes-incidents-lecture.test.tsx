import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Wire } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — « INCIDENTS » KNOWS THREE STATES: NO KEY, NOT READ, READ ═══
 *
 * The incidents come from the fund's claims book, read with the fund key the
 * founder typed once in « Fonds ». Three states, each said as it is:
 *   · no key on this device — the existing line asks him to open « Fonds »;
 *   · the key is there but the read did not answer (the service down, or no
 *     network) — the tab says the incidents could not be read
 *     (`commandes.incidents_illisibles`), never « Aucun incident signalé »,
 *     never asks again for the key he already gave; and while the incidents
 *     are unknown, « Terminées » holds back the delivered orders (one of them
 *     may carry an incident) and says the same line; the minute re-read
 *     brings them back;
 *   · the key was refused — it is cleared, and the existing line asks for it.
 *
 * Only `fetch`, the browser storage and the interval clock are doubled.
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS = 'boutik.operateur.cle';
const FONDS = 'boutik.fonds.cle';
const REFRESH_EVERY_MS = 60_000;
const BASE = {
  productPhotoRef: '', offerVersion: 'ov-9', paymentMode: 'FULL_PREPAY', zoneTo: 'Patte d’Oie',
  sellerBasePrice: 12_000, supplierId: 'sup-9', supplierResolved: true, registeredAt: '2026-11-02T07:00:01.000Z',
  paidAt: '2026-11-02T07:00:00.000Z',
};
const LIVREE = {
  ...BASE, orderId: 'v1', productVersionId: 'pv-v1', productName: 'Boubou brodé',
  fulfillment: { acceptedAt: '2026-11-02T07:10:00.000Z', readyAt: '2026-11-02T07:30:00.000Z', handedOverAt: '2026-11-02T08:00:00.000Z', deliveredAt: '2026-11-02T09:00:00.000Z' },
};
const RECLAMATION = {
  claim: { orderId: 'v1', reason: 'non_conforme', amount: 12000, faultClass: 'seller', evidenceBundleId: 'ev-v1', state: 'opened' },
  openedAt: '2026-11-02T12:00:00.000Z', refundRequired: true, advanced: [],
};

type Mode = 'ok' | 'aucune' | '503' | 'net' | '401';
let mode: Mode = 'ok';
const ops: Route[] = [
  (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [LIVREE] } } : null),
  (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  (p) => (p === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
];
const fonds: Route = (p, _b, q) => {
  if (p !== '/claims') return null;
  if (mode === '503') return { status: 503, json: { error: 'unavailable' } };
  if (mode === '401') return { status: 401, json: { error: 'unauthorized' } };
  if (mode === 'aucune') return { status: 200, json: { claims: [], nextBefore: null } };
  return q.get('part') === 'open' ? { status: 200, json: { claims: [RECLAMATION], nextBefore: null } } : { status: 200, json: { claims: [], nextBefore: null } };
};

/** The wire, plus no network at the fund's host while `mode` is `net` (what a browser fetch does: it rejects). */
function installer(): Wire {
  const w = wire([...ops, fonds]);
  const inner = (globalThis as { fetch: (i: string, n?: RequestInit) => Promise<Response> }).fetch;
  (globalThis as { fetch: unknown }).fetch = async (i: string, n?: RequestInit) => {
    if (mode === 'net' && new URL(i, 'http://x').origin === 'http://fonds.test') {
      w.calls.push({ path: new URL(i).pathname, method: 'GET', body: null, headers: {} });
      throw new TypeError('Failed to fetch');
    }
    return inner(i, n);
  };
  return w;
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
  mode = 'ok';
});

describe('the fund key is on this device, and the incidents cannot be read', () => {
  for (const m of ['503', 'net'] as const) {
    it(`${m === '503' ? 'the service is down' : 'no network to the service'}: never « none », never the key again, and « Terminées » holds back the delivered order`, async () => {
      mode = m;
      const cles = storage({ [OPS]: 'cle-ops', [FONDS]: 'cle-fonds' });
      const w = installer();
      const s = await mountEcran(<SCommandesReel />);
      await s.settle();
      await s.settle();
      expect(w.calls.some((c) => c.path === '/claims'), 'the claims read was never called').toBe(true);
      // « Tous », where he lands (BOUTIK-R2 phase 3a), holds it back too, and says why.
      expect(s.shows('Boubou brodé'), 'a delivered order shown under « Tous » while its incidents are unknown').toBe(false);
      expect(s.shows(t('commandes.incidents_illisibles'))).toBe(true);
      await s.press('Incidents');
      expect(s.shows(t('commandes.vide_incidents')), `said there is no incident. On screen: ${JSON.stringify(s.texts())}`).toBe(false);
      expect(s.shows(t('commandes.incidents_pas_relie')), 'asked again for the key already given').toBe(false);
      await s.press('Terminées');
      expect(s.shows('Boubou brodé'), 'a delivered order filed as finished while its incidents are unknown').toBe(false);
      expect(s.shows(t('commandes.vide_terminees')), 'said no order was delivered').toBe(false);
      expect(cles.get(FONDS), 'the key he gave was dropped').toBe('cle-fonds');
      // The line it says (words on the founder's card): both segments.
      expect(s.shows(t('commandes.incidents_illisibles'))).toBe(true);
      await s.press('Incidents');
      expect(s.shows(t('commandes.incidents_illisibles'))).toBe(true);
      s.unmount();
    });
  }

  it('the minute re-read finds the service back: the order is an incident, and not « Terminées »', async () => {
    mode = '503';
    storage({ [OPS]: 'cle-ops', [FONDS]: 'cle-fonds' });
    installer();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    mode = 'ok';
    await act(async () => {
      vi.advanceTimersByTime(REFRESH_EVERY_MS);
    });
    await s.settle();
    await s.settle();
    await s.press('Incidents');
    expect(s.shows('Boubou brodé'), JSON.stringify(s.texts())).toBe(true);
    await s.press('Terminées');
    expect(s.shows('Boubou brodé')).toBe(false);
    s.unmount();
  });
});

describe('the fund key is on this device, and its read has not answered yet', () => {
  it('« Terminées » holds the delivered order back and « Incidents » never asks for the key; once the read lands, both are as before', async () => {
    mode = 'aucune';
    storage({ [OPS]: 'cle-ops', [FONDS]: 'cle-fonds' });
    const w = installer();
    // The fund's first answer is held: computed when asked, given when let go.
    const inner = (globalThis as { fetch: (i: string, n?: RequestInit) => Promise<Response> }).fetch;
    let lacher: () => void = () => {};
    const tenue = new Promise<void>((r) => {
      lacher = r;
    });
    let tenues = 0;
    (globalThis as { fetch: unknown }).fetch = async (i: string, n?: RequestInit) => {
      const reponse = inner(i, n);
      if (new URL(i, 'http://x').origin === 'http://fonds.test' && tenues === 0) {
        tenues += 1;
        await tenue;
      }
      return reponse;
    };
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.settle();
    expect(w.calls.some((c) => c.path === '/claims'), 'the claims read never left').toBe(true);
    // « Tous », where he lands (BOUTIK-R2 phase 3a): held back, the read said under way.
    expect(s.shows('Boubou brodé'), 'a delivered order shown under « Tous » before its incidents were read').toBe(false);
    expect(s.shows(t('commandes.incidents_chargement'))).toBe(true);
    await s.press('Terminées');
    expect(s.shows('Boubou brodé'), `a delivered order filed as finished before its incidents were read. On screen: ${JSON.stringify(s.texts())}`).toBe(false);
    expect(s.shows(t('commandes.vide_terminees')), 'said no order was delivered').toBe(false);
    await s.press('Incidents');
    expect(s.shows(t('commandes.incidents_pas_relie')), 'asked for the key already given').toBe(false);
    expect(s.shows(t('commandes.vide_incidents')), 'said there is no incident').toBe(false);
    expect(s.shows(t('commandes.incidents_chargement')), 'the read under way is not said').toBe(true);

    lacher();
    await s.settle();
    await s.settle();
    expect(s.shows(t('commandes.vide_incidents')), JSON.stringify(s.texts())).toBe(true);
    expect(s.shows(t('commandes.incidents_chargement'))).toBe(false);
    await s.press('Terminées');
    expect(s.shows('Boubou brodé'), 'the delivered order never came back').toBe(true);
    await s.press('Tous');
    expect(s.shows('Boubou brodé'), 'the delivered order never came back to « Tous »').toBe(true);
    s.unmount();
  });
});

describe('an order\'s page while its incidents are unknown (BOUTIK-R2 phase 3a)', () => {
  /** Handed to a rider, then delivered while he looks at its page. */
  const EN_ROUTE = {
    ...LIVREE,
    fulfillment: { acceptedAt: '2026-11-02T07:10:00.000Z', readyAt: '2026-11-02T07:30:00.000Z', handedOverAt: '2026-11-02T08:00:00.000Z' },
  };
  for (const [m, dit] of [['503', 'illisibles'], ['aucune', 'lus']] as const) {
    it(`incidents ${dit}: the page follows its order to delivered, and says « complete » only when the incidents are read`, async () => {
      mode = m;
      storage({ [OPS]: 'cle-ops', [FONDS]: 'cle-fonds' });
      let livree = false;
      wire([
        (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [livree ? LIVREE : EN_ROUTE] } } : null),
        ...ops.slice(1),
        fonds,
      ]);
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const s = await mountEcran(<SCommandesReel />);
      await s.settle();
      await s.settle();
      // On « Tous » the row's own « En route » chip sits inside its row: the tab is the first.
      await s.press('En route', 0);
      await s.press('Boubou brodé');
      expect(s.canPress('Retour'), 'the page opened').toBe(true);

      livree = true;
      await act(async () => {
        vi.advanceTimersByTime(REFRESH_EVERY_MS);
      });
      await s.settle();
      await s.settle();
      expect(s.canPress('Retour'), 'the page closed').toBe(true);
      expect(s.shows('Livrée'), `the page did not follow its order. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
      if (dit === 'illisibles') {
        expect(s.shows(t('commandes.livree_banner')), 'told complete while its incidents are unknown').toBe(false);
        expect(s.shows(t('commandes.incidents_illisibles'))).toBe(true);
      } else {
        expect(s.shows(t('commandes.livree_banner')), 'the incidents are read: complete is the truth').toBe(true);
        expect(s.shows(t('commandes.incidents_illisibles'))).toBe(false);
      }
      s.unmount();
    });
  }

  it('while the incidents are unread, the counts that may still move are not given', async () => {
    mode = '503';
    storage({ [OPS]: 'cle-ops', [FONDS]: 'cle-fonds' });
    installer();
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.settle();
    const noms = s.tree.root
      .findAll((n) => n.props['accessibilityRole'] === 'tab' && typeof n.props['accessibilityLabel'] === 'string')
      .map((n) => String(n.props['accessibilityLabel']));
    for (const nom of ['Tous', 'Terminées', 'Incidents']) expect(noms, nom).toContain(nom);
    expect(noms).toContain('Prêt à livrer, 0');
    s.unmount();
  });
});

describe('the fund key was refused', () => {
  it('the key is cleared, and the existing line asks for it', async () => {
    mode = '401';
    const cles = storage({ [OPS]: 'cle-ops', [FONDS]: 'cle-fonds' });
    installer();
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.settle();
    expect(cles.has(FONDS), 'a refused key was kept').toBe(false);
    await s.press('Incidents');
    expect(s.shows(t('commandes.incidents_pas_relie')), JSON.stringify(s.texts())).toBe(true);
    s.unmount();
  });
});

describe('control — the incidents are read', () => {
  it('the contested delivered order is an incident, not « Terminées »', async () => {
    storage({ [OPS]: 'cle-ops', [FONDS]: 'cle-fonds' });
    installer();
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.settle();
    await s.press('Incidents');
    expect(s.shows('Boubou brodé')).toBe(true);
    expect(s.shows(t('commandes.incidents_pas_relie'))).toBe(false);
    await s.press('Terminées');
    expect(s.shows('Boubou brodé')).toBe(false);
    s.unmount();
  });
});
