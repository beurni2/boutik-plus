import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { ouvrir } from './console-nav';
import { AppV2 } from '../src/v2/AppV2';
import { SZoneIncidents } from '../src/incidents/zone';
import { LigneAlertesOuvertes } from '../src/alertes/ligne';
import { ALERTES_RELECTURE_MS } from '../src/alertes/service';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — MESSAGES-EN-RETARD: the late messages, in one place ═══
 *
 * His founder's story: a message his acts left for Shop+ or Séra (« accepté »,
 * « prêt », a refusal, his own cancel) and still not taken after an hour was
 * said on that order's own page only: to find one he had to open the orders
 * one by one. Now the book lists them for him: « Incidents » has « Messages en
 * retard », each under its order in the words its order page says, with
 * « Voir la commande »; and the line above every page counts them, with
 * « Voir dans Incidents ».
 *
 * The book's read (`GET /fulfillment/retards`, his operator key) answers in
 * the form the work order gives: `{ retards, total }`, oldest first, fifty
 * listed at most, `total` counting them all. Only `fetch` and the browser's
 * storage are doubled.
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS_SLOT = 'boutik.operateur.cle';
const SERA_SLOT = 'boutik.coursiers.cle';
const CLE = 'cle-ops';
const MINUTE = 60_000;

const TITRE = t('incidents.retards_titre');
const SOUS = t('incidents.retards_sous');
const VIDE = t('incidents.retards_vide');
const ECHEC = t('incidents.retards_echec');
const LIGNE_UN = t('incidents.ligne_retard_un');
const ligneN = (n: number): string => t('incidents.ligne_retards_n').replace('{n}', String(n));
const plus = (n: number): string => t('incidents.retards_plus').replace('{n}', String(n));
const FIN_PLUS = t('incidents.retards_plus').split('{n}')[1] ?? '';
const VOIR_INCIDENTS = t('incidents.voir');
const VOIR_COMMANDE = t('finances.voir_commande');
/** The words before the time, as the order page says each message. */
const debut = (cle: string): string => t(cle).split('{quand}')[0] ?? '';
const ACCEPTE = debut('commandes.retard_storefront_accepte');
const REFUS = debut('commandes.retard_storefront_refus');
const ANNULATION = debut('commandes.retard_storefront_annulation');
const SERA_PRET = debut('commandes.retard_sera_pret');
const REESSAIE = t('commandes.retard_reessaie');
const ARRETE = t('commandes.retard_arrete');

const ilYa = (ms: number): string => new Date(Date.now() - ms).toISOString();
const R1 = { orderId: 'ord-1', to: 'shop-plus', fact: 'accepted', since: ilYa(3 * 60 * MINUTE), retrying: true };
const R2 = { orderId: 'ord-2', to: 'shop-plus', fact: 'rejected', since: ilYa(2 * 60 * MINUTE), retrying: false, refusPar: 'fondateur' };
const R3 = { orderId: 'ord-3', to: 'sera', fact: 'ready', since: ilYa(90 * MINUTE), retrying: true };

type Reponse = { status: number; json: Record<string, unknown> };
const liste = (retards: readonly object[], total = retards.length): Reponse => ({ status: 200, json: { retards: retards as never, total } });
const PANNE: Reponse = { status: 503, json: { error: 'indisponible' } };
const REFUSEE: Reponse = { status: 401, json: { error: 'unauthorized' } };

/** The book's late-message read, on his key only; `poser` changes what it answers next. */
function porteRetards(premiere: Reponse): { route: Route; poser: (r: Reponse) => void } {
  let courante = premiere;
  return {
    route: (p, _b, _s, h) => {
      if (p !== '/fulfillment/retards') return null;
      return h['authorization'] === `Bearer ${CLE}` ? courante : REFUSEE;
    },
    poser: (r) => { courante = r; },
  };
}

/** His book, for Commandes: ord-1 carries the late « accepté » its page says. */
const T0 = '2026-12-03T08:00:00.000Z';
const commande = (orderId: string, productName: string, extra: Record<string, unknown> = {}) => ({
  orderId, productVersionId: `pv-${orderId}`, productName, productPhotoRef: '', offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY', paidAt: T0, zoneTo: 'Gounghin', sellerBasePrice: 9_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: T0, ...extra,
});
const livre: Route[] = [
  (p) => (p === '/fulfillment/orders'
    ? { status: 200, json: { ok: true, orders: [
      commande('ord-1', 'Sac en cuir', { undelivered: [{ to: 'shop-plus', fact: 'accepted', since: R1.since, retrying: true }] }),
      commande('ord-2', 'Bazin riche'),
    ] as never } }
    : null),
  (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  (p) => (p === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
  (p) => (p === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
];

const lectures = (w: ReturnType<typeof wire>): string[] =>
  w.calls.filter((c) => c.path === '/fulfillment/retards').map((c) => c.headers['authorization'] ?? '');
const commencePar = (s: Screen, phrase: string): number => s.texts().filter((x) => x.startsWith(phrase)).length;

/** Each phrase found after the one before it, in the screen's order. */
function enOrdre(s: Screen, phrases: readonly string[]): boolean {
  const textes = s.texts();
  let i = -1;
  for (const p of phrases) {
    const j = textes.findIndex((x, k) => k > i && x.startsWith(p));
    if (j < 0) return false;
    i = j;
  }
  return true;
}

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** Lets an answer already on its way land before a walk checks what stayed. */
async function laisser(screen: Screen): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
}

async function console_(): Promise<Screen> {
  const screen = await mountEcran(<AppV2 />);
  // The shell boots on a real ¾ s timer before the Dock shows.
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  return screen;
}

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

describe('MESSAGES-EN-RETARD — « Messages en retard » in Incidents', () => {
  it('through his console: each late message under its order, in its order page’s words; « Voir la commande » opens that order', async () => {
    storage({ [OPS_SLOT]: CLE });
    const w = wire([porteRetards(liste([R1, R2, R3])).route, ...livre]);
    const s = await console_();
    await ouvrir(s, 'Incidents');
    await attendre(s, () => s.shows('Commande ord-3'), 'the late messages listed');

    expect(lectures(w).length > 0 && lectures(w).every((a) => a === `Bearer ${CLE}`), 'read on his operator key').toBe(true);
    expect(enOrdre(s, [
      TITRE, SOUS,
      'Commande ord-1', ACCEPTE, REESSAIE,
      'Commande ord-2', ANNULATION, ARRETE,
      'Commande ord-3', SERA_PRET, REESSAIE,
    ]), `in the book's order, each in its order page's words: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(commencePar(s, REFUS), 'his own cancel is said as his cancel, never as the supplier’s refusal').toBe(0);
    expect(commencePar(s, ARRETE), 'only the message Shop+ set aside says it is no longer sent').toBe(1);
    expect(s.texts().some((x) => x.endsWith(FIN_PLUS)), 'all of them listed: no « Et … autres »').toBe(false);

    await s.press(VOIR_COMMANDE, 0);
    await attendre(s, () => s.shows('Sac en cuir'), 'Commandes opened ord-1');
    expect(s.shows('Bazin riche'), 'the page is the order, not the list').toBe(false);
    expect(commencePar(s, ACCEPTE) > 0, 'its page says the same message').toBe(true);
    expect(s.canPress('Retour'), 'and its way back to the list').toBe(true);
    s.unmount();
  }, 30_000);

  it('fifty at most are listed: the book’s count says how many more, after them', async () => {
    storage({ [OPS_SLOT]: CLE });
    wire([porteRetards(liste([R1, R2], 5)).route]);
    const s = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(s, () => s.shows(plus(3)), '« Et 3 autres »');
    expect(enOrdre(s, ['Commande ord-1', 'Commande ord-2', plus(3)]), JSON.stringify(s.texts())).toBe(true);
    expect(s.shows('Commande ord-3')).toBe(false);
    s.unmount();
  }, 20_000);

  it('nothing late: said plainly, with no order to open', async () => {
    storage({ [OPS_SLOT]: CLE });
    wire([porteRetards(liste([])).route]);
    const s = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(s, () => s.shows(VIDE), 'the empty sentence');
    expect(s.shows(TITRE)).toBe(true);
    expect(s.canPress(VOIR_COMMANDE)).toBe(false);
    expect(s.shows(ECHEC)).toBe(false);
    s.unmount();
  }, 20_000);

  it('a read that fails says so and claims nothing — the book down, an answer it cannot read, a refused key — and « Réessayer » reads again', async () => {
    for (const panne of [PANNE, liste([{ ...R1, since: 'pas une date' }]), liste([R1, R2], 1), REFUSEE]) {
      const appareil = storage({ [OPS_SLOT]: CLE });
      const porte = porteRetards(panne);
      const w = wire([porte.route]);
      const s = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
      await attendre(s, () => s.shows(ECHEC), `the failed read said for ${JSON.stringify(panne)}`);
      expect(s.shows(VIDE) || s.shows('Commande ord-1'), 'a failed read is never « none », nor a shorter list').toBe(false);
      expect(appareil.get(OPS_SLOT), 'the room forgets no key').toBe(CLE);

      porte.poser(liste([R1]));
      await s.press('Réessayer');
      await attendre(s, () => s.shows('Commande ord-1'), 'read again on « Réessayer »');
      expect(lectures(w).length).toBe(2);
      expect(s.shows(ECHEC)).toBe(false);
      s.unmount();
    }
  }, 30_000);

  it('no operator key on this device: the room says nothing about late messages and asks the book nothing', async () => {
    storage({});
    const w = wire([porteRetards(liste([R1])).route]);
    const s = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await laisser(s);
    expect(lectures(w)).toEqual([]);
    expect(s.shows(TITRE) || s.shows(ECHEC)).toBe(false);
    s.unmount();
  }, 20_000);
});

describe('MESSAGES-EN-RETARD — the line above every page', () => {
  it('one late message: the line says it on every page with the menu, and « Voir dans Incidents » reaches the list', async () => {
    storage({ [OPS_SLOT]: CLE });
    wire([porteRetards(liste([R1])).route, ...livre]);
    const s = await console_();
    await attendre(s, () => s.shows(LIGNE_UN), 'the line on the overview');
    expect(s.shows('Commande ord-1'), 'the messages themselves stay in Incidents').toBe(false);
    await ouvrir(s, 'Commandes');
    await attendre(s, () => s.shows(LIGNE_UN) && s.shows('Sac en cuir'), 'the line on Commandes');

    await s.press(VOIR_INCIDENTS);
    await attendre(s, () => s.shows(TITRE) && s.shows('Commande ord-1'), 'the list in Incidents');
    expect(s.shows(LIGNE_UN), 'no line in the room itself').toBe(false);
    s.unmount();
  }, 30_000);

  it('three: the line counts the book’s total, not the lines it lists', async () => {
    storage({ [OPS_SLOT]: CLE });
    wire([porteRetards(liste([R1, R2, R3])).route]);
    let s = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(s, () => s.shows(ligneN(3)), 'the count of three');
    expect(s.shows(LIGNE_UN)).toBe(false);
    expect(s.canPress(VOIR_INCIDENTS)).toBe(true);
    s.unmount();

    wire([porteRetards(liste([R1, R2], 53)).route]);
    s = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(s, () => s.shows(ligneN(53)), 'the book’s count');
    s.unmount();
  }, 20_000);

  it('none late: the line says nothing and offers no way there', async () => {
    storage({ [OPS_SLOT]: CLE });
    const w = wire([porteRetards(liste([])).route]);
    const s = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(s, () => lectures(w).length > 0, 'the book read');
    await laisser(s);
    expect(s.texts()).toEqual([]);
    expect(s.canPress(VOIR_INCIDENTS)).toBe(false);
    s.unmount();
  }, 20_000);

  it('a failed read keeps what it said — the book down, an answer it cannot read, a refused key, and the line forgets no key; a real read of none takes it away', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const appareil = storage({ [OPS_SLOT]: CLE });
    const porte = porteRetards(liste([R1, R2]));
    const w = wire([porte.route]);
    const s = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(s, () => s.shows(ligneN(2)), 'the count');

    for (const panne of [PANNE, liste([{ ...R1, fact: 'perdu' }]), REFUSEE]) {
      porte.poser(panne);
      const avant = lectures(w).length;
      await act(async () => { vi.advanceTimersByTime(ALERTES_RELECTURE_MS); });
      await attendre(s, () => lectures(w).length > avant, 'read again at the minute');
      await laisser(s);
      expect(s.shows(ligneN(2)), `kept after ${JSON.stringify(panne)}`).toBe(true);
      expect(s.canPress(VOIR_INCIDENTS)).toBe(true);
    }
    expect(appareil.get(OPS_SLOT), 'the line forgets no key').toBe(CLE);

    porte.poser(liste([]));
    await act(async () => { vi.advanceTimersByTime(ALERTES_RELECTURE_MS); });
    await attendre(s, () => !s.shows(ligneN(2)), 'a real read of none');
    expect(s.canPress(VOIR_INCIDENTS)).toBe(false);
    s.unmount();
  }, 30_000);

  it('no operator key: nothing about late messages, nothing asked — and a key forgotten meanwhile takes the count away at the next minute', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    storage({});
    let w = wire([porteRetards(liste([R1])).route]);
    let s = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await laisser(s);
    expect(lectures(w)).toEqual([]);
    expect(s.texts()).toEqual([]);
    s.unmount();

    const appareil = storage({ [OPS_SLOT]: CLE });
    w = wire([porteRetards(liste([R1])).route]);
    s = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(s, () => s.shows(LIGNE_UN), 'the count');
    // « Oublier la clé sur cet appareil », in another window.
    appareil.delete(OPS_SLOT);
    await act(async () => { vi.advanceTimersByTime(ALERTES_RELECTURE_MS); });
    await attendre(s, () => !s.shows(LIGNE_UN), 'nothing said without his key');
    expect(lectures(w).length, 'and nothing asked').toBe(1);
    s.unmount();
  }, 30_000);

  it('with Séra’s alerts open too: both said, one way to Incidents', async () => {
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://sera.test';
    storage({ [OPS_SLOT]: CLE, [SERA_SLOT]: 'cle-sera' });
    const alerte = { id: 'ready_package_no_task:ord-pret', scenario: 'ready_package_no_task', orderId: 'ord-pret', since: ilYa(61 * MINUTE) };
    wire([
      porteRetards(liste([R1, R2])).route,
      (p, b) => (p === '/ops/alertes' && b === null ? { status: 200, json: { ok: true, alertes: [alerte] as never } } : null),
    ]);
    const s = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(s, () => s.shows(t('incidents.ligne_une')) && s.shows(ligneN(2)), 'both counts');
    expect(s.texts().filter((x) => x === VOIR_INCIDENTS).length, 'one way there').toBe(1);
    s.unmount();
  }, 20_000);
});
