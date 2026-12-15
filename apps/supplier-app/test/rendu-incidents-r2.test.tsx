import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { ouvrir, ouvrirAlerte, retour } from './console-nav';
import { installerHistorique, retirerHistorique } from './doubles/historique';
import { AppV2 } from '../src/v2/AppV2';
import { SZoneIncidents } from '../src/incidents/zone';
import { LigneAlertesOuvertes } from '../src/alertes/ligne';
import { ALERTES_RELECTURE_MS } from '../src/alertes/service';
import { t } from '../src/i18n';
import { poserActe } from '../src/colis-perdu/acte';
import { livreLogistique, type LivreDouble } from './alertes-porte-double';
import { livreHistorique, ouverte, vue } from './alertes-historique-double';

/**
 * ═══ RENDU-RÉEL — BOUTIK-R2 phase 5b: the « Incidents » room ═══
 *
 * Pack F-71 to F-78 and F-84. One room for what went wrong: the SOS sentence
 * (the riders' strip stays above every page), Séra's open alerts as rows,
 * each on its own page, the alerts already seen, « Colis perdu en route »,
 * and « À vérifier », what Shop+ flags on his orders. Every other room of
 * the desk keeps one line while Séra holds an alert open: how many, and
 * « Voir dans Incidents ».
 *
 * Walked on his real console (AppV2) and on the room itself, pressing the real
 * controls; only `fetch`, the browser's storage and (for Back) its history are
 * doubled. Séra's book is `alertes-porte-double.ts` (certified there and
 * against the real Worker in `rendu-alertes.e2e`); Shop+'s order rows are in
 * the recorded forms the harness judges every answer against, and the room's
 * read of them runs on the real Shop+ Worker in `rendu-incidents-r2.e2e`.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const SHOP_BASE = 'http://shop.test';
const CLE_SERA_SLOT = 'boutik.coursiers.cle';
const CLE_OPS_SLOT = 'boutik.operateur.cle';
const CLE_C_SLOT = 'boutik.livraisons.cle';
const OPS = 'cle-sera-du-fondateur';
const MINUTE = 60_000;

const SOS_HAUT = 'Les SOS des coursiers s’affichent en haut de chaque page, jusqu’à votre réponse.';
const ALERTES = 'Alertes Séra';
const PRET = 'Colis prêt, sans course';
const CODE = 'Code de la cliente bloqué';
const DEJA_VUES = 'Voir les alertes déjà vues';
const PERDU = 'Colis perdu en route';
const VERIFIER = 'À vérifier';
const UNE_A_VERIFIER = 'Une commande à vérifier';
const VOIR_VERIFIER = 'Voir les éléments à vérifier';
const DLQ_UN = 'Un message de paiement refusé à lire';
const SOURCE_SHOP = 'Signalé par Shop+.';
const SOURCE_SERA = 'Signalé par Séra.';
const BLOQUE_POURQUOI = "Le service de paiement n'a pas encore confirmé ce remboursement. Appelez le service de paiement avec ce numéro de commande.";
const BLOQUE_ALERTE = "Le remboursement a été demandé, mais le service de paiement ne l'a pas confirmé à temps.";
const VU = "J'ai vu";
const VUE_NOTEE = 'Séra a noté que vous avez vu l’alerte. Elle est maintenant dans les alertes déjà vues.';
const FERMEE = 'Cette alerte n’est plus ouverte chez Séra.';
const VU_SENS = 'Dire à Séra que vous avez vu l’alerte ne règle pas le problème lui-même.';
const LIGNE_UNE = 'Une alerte Séra est ouverte.';
const LIGNE_DEUX = '2 alertes Séra sont ouvertes.';
const VOIR_INCIDENTS = 'Voir dans Incidents';
const VERIF_LECTURE = 'Lecture chez Shop+…';
const VERIF_VIDE = 'Shop+ ne signale rien à vérifier.';
const VERIF_PARTIEL = 'La liste est très longue : certaines commandes ne sont pas affichées.';
const LIGNE_PARTIELLE = 'Des alertes Séra sont ouvertes. La console n’a pas pu toutes les lire.';
const SANS_CLE_SERA = 'Les alertes Séra ont besoin de la clé Séra. Tapez-la dans « Livraisons ».';
const ILLISIBLE = "Les alertes Séra n'ont pas pu être lues. La console réessaie toute seule.";
const PAS_RELIE = "Les alertes Séra ne peuvent pas s'afficher : cette console n'est pas reliée à Séra.";
/** A line the real Worker may send one day and this console cannot read: harsher than the door, never kinder. */
const INCONNUE = (orderId: string, since: string) => ({ id: `un_probleme_nouveau:${orderId}`, scenario: 'un_probleme_nouveau', orderId, since });
const VERIF_SANS_CLE = 'Pour voir ce que Shop+ signale, tapez d’abord la clé Shop+ dans Revendeuses.';
const VERIF_REFUSEE = 'Shop+ a refusé la clé. Tapez-la à nouveau dans Revendeuses.';
const VERIF_ECHEC = 'Shop+ n’a pas répondu. Réessayez.';

const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();
const PRET_LIGNE = { id: 'ready_package_no_task:ord-pret', scenario: 'ready_package_no_task', orderId: 'ord-pret', since: iso(-61 * MINUTE) };
const CODE_LIGNE = { id: 'drop_code_locked:ord-code', scenario: 'drop_code_locked', orderId: 'ord-code', since: iso(-20 * MINUTE) };

/* ── Shop+'s order rows, in the forms its door was recorded answering (as in rendu-finances-r2) ── */

type Remb = { etat: 'en_cours' } | { etat: 'bloque'; raison: 'sans_confirmation' } | null;
const ligneShop = (orderId: string, remboursement: Remb) => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: '2026-12-03T08:00:00.000Z',
  contact: { phone: '70123456', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
  productVersionId: `pv-${orderId}`, zoneTo: 'Gounghin', remboursement,
  aVerifier: remboursement?.etat === 'bloque'
    ? { coupees: 0, elements: [{ classe: 'stuck_remboursement', le: iso(-2 * 60 * MINUTE) }] }
    : null,
  refusParAcheteuse: false, colis: null, signalement: null,
});
const BLOQUEE = ligneShop('ord-bloquee', { etat: 'bloque', raison: 'sans_confirmation' });
const PROPRE = ligneShop('ord-propre', null);

/**
 * Shop+'s rows door; `etat` switches what it answers between presses. Not
 * answering is a network fault (`cabler`); a sweep cut short is every page
 * answering « next », as in rendu-commandes-rembourser (F-61).
 */
function porteDispatch(): { route: Route; etat: { rows: unknown[]; panne: 'aucune' | 'refus' | 'muette'; sansFin: boolean } } {
  const etat = { rows: [BLOQUEE, PROPRE] as unknown[], panne: 'aucune' as 'aucune' | 'refus' | 'muette', sansFin: false };
  const route: Route = (path, _b, search) => {
    if (path !== '/checkout/dispatch') return null;
    if (etat.panne === 'refus') return { status: 401, json: { error: 'unauthorized' } };
    const curseur = search.get('cursor');
    const suite = etat.sansFin ? { next: `p${Number(curseur?.slice(1) ?? '0') + 1}` } : {};
    return { status: 200, json: { ok: true, orders: (curseur === null ? etat.rows : []) as never, ...suite } };
  };
  return { route, etat };
}
const dlqUn: Route = (path, _b, search) =>
  path === '/checkout/dlq' && search.toString() === 'compte=1' ? { status: 200, json: { ok: true, held: 1, dropped: 0, oversize: 0 } } : null;

/* ── His book, for Commandes ── */

const BASE = {
  productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', zoneTo: 'Gounghin', sellerBasePrice: 9_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-03T08:00:01.000Z', paidAt: '2026-12-03T08:00:00.000Z',
};
const livreBoutik: Route[] = [
  (path) => (path === '/fulfillment/orders'
    ? { status: 200, json: { ok: true, orders: [
      { ...BASE, orderId: 'ord-bloquee', productVersionId: 'pv-ord-bloquee', productName: 'Sac en cuir' },
      { ...BASE, orderId: 'ord-propre', productVersionId: 'pv-ord-propre', productName: 'Bazin riche' },
    ] as never } }
    : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
  (path) => (path === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
  (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null),
];

/**
 * The harness's routes, with Séra's and Shop+'s other doors as network faults:
 * a door this walk does not serve is a door that did not answer, never a 404
 * the real door would not give (the harness refuses those).
 */
function cabler(routes: Route[], servis: readonly string[], coupe: (path: string) => boolean = () => false): ReturnType<typeof wire> {
  const fil = wire(routes);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(input);
    if ((u.origin === SERA_BASE || u.origin === SHOP_BASE) && (!servis.includes(u.pathname) || coupe(u.pathname))) throw new TypeError('Failed to fetch');
    return viaWire(input, init);
  };
  return fil;
}
const ALERTES_SERVIES = ['/ops/alertes', '/ops/alertes/ack'];
const SHOP_SERVI = ['/checkout/dispatch', '/checkout/dlq', '/checkout/gains'];

function brancher(lignes: readonly Record<string, unknown>[], dispatch = porteDispatch()): { livre: LivreDouble; dispatch: ReturnType<typeof porteDispatch> } {
  const livre = livreLogistique(SERA_BASE, OPS, lignes);
  cabler([livre.route, dispatch.route, dlqUn, ...livreBoutik], [...ALERTES_SERVIES, ...SHOP_SERVI]);
  return { livre, dispatch };
}

beforeEach(() => {
  // An open declaration outlives a mounted screen by design: each walk starts with none.
  poserActe(null);
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP_BASE;
  (globalThis as { window?: unknown }).window = { location: { hash: '#operateur' } };
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { window?: unknown }).window;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 120 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

async function console_(): Promise<Screen> {
  const screen = await mountEcran(<AppV2 />);
  // The shell boots on a real ¾ s timer before the Dock shows.
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  return screen;
}

const rang = (screen: Screen, phrase: string): number => screen.texts().indexOf(phrase);
const combien = (screen: Screen, phrase: string): number => screen.texts().filter((t) => t === phrase).length;

describe('the « Incidents » room, on his console', () => {
  it('in the pack’s order: the SOS sentence, Séra’s alerts as rows, the seen ones, lost parcels, then « À vérifier » with its count — and no count line in the room itself', async () => {
    storage({ [CLE_OPS_SLOT]: 'cle-ops', [CLE_SERA_SLOT]: OPS, [CLE_C_SLOT]: 'cle-c' });
    brancher([PRET_LIGNE, CODE_LIGNE]);
    const screen = await console_();
    await ouvrir(screen, 'Incidents');
    await attendre(screen, () => screen.shows(PRET) && screen.shows(UNE_A_VERIFIER), 'the room read Séra and Shop+');

    const ordre = [SOS_HAUT, ALERTES, PRET, CODE, DEJA_VUES, PERDU, VERIFIER, UNE_A_VERIFIER].map((p) => rang(screen, p));
    expect(ordre.every((i) => i >= 0), `each part present: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect([...ordre].sort((a, b) => a - b), 'in the pack’s order, oldest alert first').toEqual(ordre);
    expect(screen.shows(DLQ_UN), 'the refused payment message counted, as Shop+ gives it').toBe(true);
    expect(screen.shows(LIGNE_DEUX) || screen.shows(LIGNE_UNE), 'the count line is for the other rooms').toBe(false);
    expect(screen.canPress(VU), 'rows carry no act: each opens its page').toBe(false);
    expect(screen.canPress(VOIR_VERIFIER)).toBe(true);
    screen.unmount();
  }, 30_000);

  it('an alert opens its own page with what Séra says and « J’ai vu »; « Retour » goes back; « J’ai vu » closes it in Séra’s book and the list says so', async () => {
    storage({ [CLE_OPS_SLOT]: 'cle-ops', [CLE_SERA_SLOT]: OPS });
    const { livre } = brancher([PRET_LIGNE, CODE_LIGNE]);
    const screen = await console_();
    await ouvrir(screen, 'Incidents');
    await attendre(screen, () => screen.shows(PRET), 'the alerts listed');

    await ouvrirAlerte(screen, PRET);
    expect(screen.shows('Commande ord-pret')).toBe(true);
    expect(screen.shows('Créez sa course dans Commandes, puis confiez-la à un coursier.'), 'what to do next').toBe(true);
    expect(screen.shows(SOURCE_SERA)).toBe(true);
    expect(screen.shows(VU_SENS), 'seen is not solved, said beside the act').toBe(true);
    expect(screen.shows(CODE), 'the page is that alert alone').toBe(false);
    expect(screen.shows(PERDU) || screen.shows(VERIFIER), 'the other sections wait behind the page').toBe(false);

    await retour(screen);
    await attendre(screen, () => screen.shows(CODE) && screen.shows(PERDU), 'back on the list');
    expect(livre.acks, '« Retour » closes nothing').toEqual([]);

    await ouvrirAlerte(screen, PRET);
    await screen.press(VU);
    await attendre(screen, () => screen.shows(VUE_NOTEE), 'back on the list, which says Séra noted it');
    expect(livre.acks).toEqual([{ id: PRET_LIGNE.id, by: 'founder', auth: `Bearer ${OPS}` }]);
    expect(livre.ouvertes(), 'ASK THE BOOK').toEqual([CODE_LIGNE.id]);
    expect(screen.shows(PRET), 'gone from the list').toBe(false);
    expect(screen.shows(CODE), 'the other stays').toBe(true);

    // Opening another alert takes the sentence away: it was about the last one.
    await ouvrirAlerte(screen, CODE);
    await retour(screen);
    await attendre(screen, () => screen.shows(CODE), 'back on the list');
    expect(screen.shows(VUE_NOTEE)).toBe(false);
    screen.unmount();
  }, 30_000);

  it('an alert Séra closes while its page is open: at the next read the page closes by itself, and the list says it is no longer open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    storage({ [CLE_SERA_SLOT]: OPS });
    const { livre } = brancher([PRET_LIGNE]);
    const screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(PRET), 'the alert listed');
    await ouvrirAlerte(screen, PRET);

    // Closed from somewhere else: Séra's book no longer holds it open.
    const r = await livre.repondre(`${SERA_BASE}/ops/alertes/ack`, {
      method: 'POST', headers: { Authorization: `Bearer ${OPS}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: PRET_LIGNE.id, by: 'founder' }),
    });
    expect(r.status).toBe(200);
    expect(screen.canPress(VU), 'nothing changes before Séra is read again').toBe(true);
    await act(async () => { vi.advanceTimersByTime(ALERTES_RELECTURE_MS); });
    await attendre(screen, () => screen.shows(FERMEE), 'the page closed, and why');
    expect(screen.canPress(VU), 'no act left on an alert Séra closed').toBe(false);
    expect(screen.shows(PERDU), 'back on the list').toBe(true);
    expect(screen.shows(PRET)).toBe(false);
    screen.unmount();
  }, 30_000);

  it('the alerts already seen: a page of the room; a seen alert opens read-only; « Retour » twice brings the list back', async () => {
    storage({ [CLE_SERA_SLOT]: OPS });
    // Séra's whole book: one alert open, one he already saw.
    const livre = livreHistorique(OPS, [
      ouverte('ready_package_no_task', 'ord-pret', PRET_LIGNE.since),
      vue('drop_code_locked', 'ord-code', CODE_LIGNE.since, iso(-5 * MINUTE)),
    ]);
    cabler([livre.route], ALERTES_SERVIES);
    const screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(PRET), 'the open alert listed');
    expect(screen.shows(CODE), 'a seen alert is not an open one').toBe(false);

    await screen.press(DEJA_VUES);
    await attendre(screen, () => screen.shows('Alertes déjà vues') && screen.shows('Les plus récentes d’abord.'), 'the seen alerts page');
    expect(screen.shows(PRET), 'an open alert is never on this page').toBe(false);
    expect(screen.shows(PERDU) || screen.shows(VERIFIER), 'the page is the history alone').toBe(false);
    await attendre(screen, () => screen.canPress(CODE), 'the seen alert listed');
    await screen.press(CODE);
    await attendre(screen, () => screen.shows('Une alerte vue n’est pas forcément réglée.'), 'its read-only page');
    expect(screen.shows('Commande ord-code')).toBe(true);
    expect(screen.canPress(VU), 'seen once is enough: nothing to press but « Retour »').toBe(false);
    await retour(screen);
    await attendre(screen, () => screen.canPress(CODE) && screen.shows('Alertes déjà vues'), 'back on the seen alerts');
    await retour(screen);
    await attendre(screen, () => screen.shows(PRET) && screen.shows(PERDU), 'back on the room');
    screen.unmount();
  }, 30_000);

  it('the browser’s Back closes each page of the room — an alert, the seen ones, « À vérifier », a lost-parcel declaration — and never leaves the console', async () => {
    const nav = installerHistorique();
    try {
      storage({ [CLE_SERA_SLOT]: OPS, [CLE_C_SLOT]: 'cle-c' });
      const livre = livreLogistique(SERA_BASE, OPS, [PRET_LIGNE]);
      const d = porteDispatch();
      cabler([
        livre.route, d.route, dlqUn,
        (path) => (path === '/ops/board' ? { status: 200, json: plancheSansCourse() } : null),
      ], [...ALERTES_SERVIES, ...SHOP_SERVI, '/ops/board']);
      const screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
      await attendre(screen, () => screen.shows(PRET) && screen.canPress(VOIR_VERIFIER) && screen.canPress(DECLARER), 'the room read');
      const liste = (): boolean => screen.shows(PRET) && screen.shows(PERDU) && screen.canPress(VOIR_VERIFIER);
      const retourNavigateur = async (): Promise<void> => {
        nav.retour();
        await screen.settle();
        await screen.settle();
      };

      await ouvrirAlerte(screen, PRET);
      await retourNavigateur();
      await attendre(screen, liste, 'Back closed the alert’s page');

      await screen.press(DEJA_VUES);
      await attendre(screen, () => screen.shows('Alertes déjà vues'), 'the seen alerts page');
      await retourNavigateur();
      await attendre(screen, liste, 'Back closed the seen alerts');

      await screen.press(VOIR_VERIFIER);
      await attendre(screen, () => screen.canPress('Voir la commande'), 'the « À vérifier » page');
      await retourNavigateur();
      await attendre(screen, liste, 'Back closed « À vérifier »');

      await screen.press(DECLARER);
      await attendre(screen, () => screen.canPress('Annuler'), 'the declaration’s first page');
      expect(screen.shows(PRET), 'a declaration owns the room').toBe(false);
      await retourNavigateur();
      await attendre(screen, liste, 'Back closed the declaration');

      expect(nav.sorties, 'Back never left the console').toBe(0);
      expect(nav.traverseesMultiples).toBe(0);
      screen.unmount();
    } finally {
      retirerHistorique();
    }
  }, 30_000);
});

/* ── « Colis perdu en route » on a page of the room ── */

const DECLARER = 'Déclarer ce colis perdu';
const T = '2026-12-08T09:00:00.000Z';
const plancheSansCourse = () => ({
  ok: true,
  board: {
    queued: [],
    riders: [{
      riderId: 'r-awa', displayName: 'Awa', phoneAlias: '70 00 00 00', certified: true, assignable: false,
      shift: { status: 'on_shift', startedAt: T, confirmedBy: 'founder' }, privacyAck: { ackAt: T, noticeVersion: 'v1' },
    }],
    assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {},
    colisSansCourse: [{ orderId: 'ord-perdu', riderId: 'r-awa', packageId: 'pkg-perdu', asOf: T }],
  },
});

describe('« Colis perdu en route » in the room: each step on a page, and « Retour » leaves it', () => {
  it('« Déclarer ce colis perdu » opens the parcel’s page alone; « Retour » brings the whole room back, nothing sent', async () => {
    storage({ [CLE_SERA_SLOT]: OPS });
    const livre = livreLogistique(SERA_BASE, OPS, [PRET_LIGNE]);
    const envois: unknown[] = [];
    cabler([
      livre.route,
      (path) => (path === '/ops/board' ? { status: 200, json: plancheSansCourse() } : null),
      (path, body) => {
        if (path !== '/ops/colis/perdu') return null;
        envois.push(body);
        return { status: 200, json: { ok: true, status: 'declare' } };
      },
    ], [...ALERTES_SERVIES, '/ops/board', '/ops/colis/perdu']);
    const screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.canPress(DECLARER) && screen.shows(PRET), 'the parcel and the alert listed');
    await screen.press(DECLARER);
    await attendre(screen, () => screen.canPress('Annuler'), 'the declaration’s page');
    expect(screen.shows('Commande ord-perdu · chez Awa'), 'the parcel named at the head').toBe(true);
    expect(screen.shows(PRET) || screen.shows(ALERTES) || screen.shows(VERIFIER), 'the page is the declaration alone').toBe(false);
    expect(screen.texts()[0], 'its way back first').toBe('Retour');
    await retour(screen);
    await attendre(screen, () => screen.shows(PRET) && screen.canPress(DECLARER), 'back on the room');
    expect(envois, '« Retour » declares nothing').toEqual([]);
    screen.unmount();
  }, 30_000);
});

/* ── « À vérifier » (F-78) ── */

describe('« À vérifier »: what Shop+ flags on his orders, read on key C', () => {
  it('the count, then a page of the flagged orders: what to check and since when, the refund as Shop+ gives it, Shop+ as the source; a clean order is not there', async () => {
    storage({ [CLE_C_SLOT]: 'cle-c' });
    const d = porteDispatch();
    const fil = cabler([d.route, dlqUn], SHOP_SERVI);
    const voulues: string[] = [];
    const screen = await mountEcran(<SZoneIncidents onVoirCommande={(id) => voulues.push(id)} />);
    await attendre(screen, () => screen.shows(UNE_A_VERIFIER), 'the count');
    expect(fil.calls.filter((c) => c.path === '/checkout/dispatch').length, 'Shop+ read').toBeGreaterThan(0);
    expect(screen.shows(DLQ_UN)).toBe(true);
    expect(screen.shows('ord-bloquee'), 'the list waits for his press').toBe(false);

    await screen.press(VOIR_VERIFIER);
    await attendre(screen, () => screen.canPress('Voir la commande'), 'the page');
    expect(screen.shows('Ce que Shop+ signale sur vos commandes.')).toBe(true);
    const tx = screen.texts();
    const i = tx.indexOf('ord-bloquee');
    expect(i, 'the flagged order').toBeGreaterThan(0);
    expect(tx.slice(i + 1, i + 3), 'its two pills: what to check, and where its refund stands').toEqual(['À vérifier', 'Remboursement bloqué']);
    expect(tx[i + 3]?.startsWith(`${BLOQUE_ALERTE} · il y a `), `what to check, and since when: ${tx[i + 3]}`).toBe(true);
    expect(tx[i + 4], 'why the refund is blocked').toBe(BLOQUE_POURQUOI);
    expect(tx[i + 5]).toBe(SOURCE_SHOP);
    expect(screen.shows('ord-propre'), 'a clean order has nothing to check').toBe(false);
    expect(screen.shows(PERDU) || screen.shows(ALERTES), 'the page is « À vérifier » alone').toBe(false);

    await screen.press('Voir la commande');
    expect(voulues, 'Commandes is asked for THAT order').toEqual(['ord-bloquee']);
    screen.unmount();
  }, 30_000);

  it('through the whole console: Incidents → « À vérifier » → « Voir la commande » lands on that order in Commandes', async () => {
    storage({ [CLE_OPS_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
    brancher([]);
    const screen = await console_();
    await ouvrir(screen, 'Incidents');
    await attendre(screen, () => screen.canPress(VOIR_VERIFIER), 'the room read Shop+');
    await screen.press(VOIR_VERIFIER);
    await attendre(screen, () => screen.canPress('Voir la commande'), 'the page');
    await screen.press('Voir la commande');
    await attendre(screen, () => screen.shows('Sac en cuir'), 'Commandes opened the order');
    expect(screen.shows('Bazin riche'), 'the page is the order, not the list').toBe(false);
    expect(screen.canPress('Retour'), 'and its way back to the list').toBe(true);
    screen.unmount();
  }, 30_000);

  it('every state says itself: no key C (nothing asked), Shop+ not answering (« Réessayer » reads again), a partial sweep (no count claimed), nothing flagged', async () => {
    // Séra is not this walk's subject: a console not linked to it shows no other « Réessayer ».
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
    // No key C: nothing is asked of Shop+.
    storage({});
    const d = porteDispatch();
    let fil = cabler([d.route, dlqUn], SHOP_SERVI);
    let screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(VERIF_SANS_CLE), 'the « no key » sentence');
    expect(fil.calls.filter((c) => c.path.startsWith('/checkout/')), 'no key, no read').toEqual([]);
    expect(screen.canPress(VOIR_VERIFIER)).toBe(false);
    screen.unmount();

    // Shop+ not answering, then answering.
    storage({ [CLE_C_SLOT]: 'cle-c' });
    d.etat.panne = 'muette';
    fil = cabler([d.route, dlqUn], SHOP_SERVI, (path) => path === '/checkout/dispatch' && d.etat.panne === 'muette');
    screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(VERIF_ECHEC), 'the « not answering » sentence');
    expect(screen.shows(UNE_A_VERIFIER) || screen.shows(VERIF_VIDE), 'nothing claimed').toBe(false);
    d.etat.panne = 'aucune';
    await screen.press('Réessayer');
    await attendre(screen, () => screen.shows(UNE_A_VERIFIER), 'read again on « Réessayer »');
    screen.unmount();

    // A sweep cut short: what was read is listed, no count is claimed.
    d.etat.sansFin = true;
    fil = cabler([d.route, dlqUn], SHOP_SERVI);
    screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(VERIF_PARTIEL), 'the « not all sent » sentence');
    expect(fil.calls.filter((c) => c.path === '/checkout/dispatch').length, 'the sweep went to its cap').toBeGreaterThan(1);
    expect(screen.shows(UNE_A_VERIFIER), 'a partial sweep claims no count').toBe(false);
    await screen.press(VOIR_VERIFIER);
    await attendre(screen, () => screen.shows('ord-bloquee'), 'what was read, on the page');
    expect(screen.shows(VERIF_PARTIEL), 'said on the page too').toBe(true);
    screen.unmount();

    // Nothing flagged.
    d.etat.sansFin = false;
    d.etat.rows = [PROPRE];
    cabler([d.route, dlqUn], SHOP_SERVI);
    screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(VERIF_VIDE), 'the empty sentence');
    expect(screen.canPress(VOIR_VERIFIER), 'no page to open on nothing').toBe(false);
    screen.unmount();
  }, 30_000);

  it('a key C Shop+ refuses: said, and forgotten on this browser only if it is still the one refused', async () => {
    const d = porteDispatch();
    d.etat.panne = 'refus';
    const cles = storage({ [CLE_C_SLOT]: 'cle-c-refusee' });
    cabler([d.route, dlqUn], SHOP_SERVI);
    let screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(VERIF_REFUSEE), 'the « refused » sentence');
    expect(cles.has(CLE_C_SLOT), 'the refused key forgotten').toBe(false);
    screen.unmount();

    // A new key typed while the refusal was on its way stays.
    storage({ [CLE_C_SLOT]: 'cle-c-refusee' });
    cabler([d.route, dlqUn], SHOP_SERVI);
    const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
    let lacher: () => void = () => undefined;
    const porte = new Promise<void>((r) => { lacher = r; });
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (new URL(input).pathname === '/checkout/dispatch') await porte;
      return viaWire(input, init);
    };
    screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await screen.settle();
    localStorage.setItem(CLE_C_SLOT, 'cle-c-nouvelle');
    lacher();
    await attendre(screen, () => screen.shows(VERIF_REFUSEE), 'the refusal said');
    expect(localStorage.getItem(CLE_C_SLOT), 'the key typed meanwhile stays').toBe('cle-c-nouvelle');
    screen.unmount();
  }, 30_000);
});

/* ── The line above every page (his rulings of 2026-11-27/28 kept; his « agree », 2026-12-14) ── */

describe('one line above every page with the menu while Séra holds an alert open', () => {
  it('how many, on every page but Incidents, and « Voir dans Incidents » reaches the room; after « J’ai vu » the count follows; nothing open, no line', async () => {
    storage({ [CLE_OPS_SLOT]: 'cle-ops', [CLE_SERA_SLOT]: OPS });
    const { livre } = brancher([PRET_LIGNE, CODE_LIGNE]);
    const screen = await console_();
    // The overview, where the console opens: the line is already there.
    await attendre(screen, () => screen.shows(LIGNE_DEUX), 'the line on the overview');
    // (The overview is visited last: its own buttons share names with the menu's.)
    for (const page of ['Finances', 'Commandes', 'Catalogue', 'Fournisseurs', 'Revendeuses', 'Livraisons', 'Paramètres', "Vue d'ensemble"]) {
      await ouvrir(screen, page);
      await attendre(screen, () => screen.shows(LIGNE_DEUX), `the line on « ${page} »`);
      expect(combien(screen, LIGNE_DEUX), `once on « ${page} »`).toBe(1);
      expect(screen.shows(PRET), `the alerts themselves stay in Incidents, not on « ${page} »`).toBe(false);
      expect(screen.canPress(VOIR_INCIDENTS)).toBe(true);
    }
    // Not over the product form: « Voir dans Incidents » would close it with his work in it.
    await ouvrir(screen, 'Catalogue');
    await attendre(screen, () => screen.canPress(t('produits.lister')), 'the catalogue');
    await screen.press(t('produits.lister'));
    await attendre(screen, () => screen.shows(t('publier.titre')), 'the product form');
    expect(screen.shows(LIGNE_DEUX) || screen.canPress(VOIR_INCIDENTS), 'the line over the product form').toBe(false);
    await screen.press('Retour');
    await attendre(screen, () => screen.shows(LIGNE_DEUX), 'the line back on the catalogue');

    await screen.press(VOIR_INCIDENTS);
    await attendre(screen, () => screen.shows(PRET) && screen.shows(CODE), 'the Incidents room, with both alerts');
    expect(screen.shows(LIGNE_DEUX), 'no line in the room itself').toBe(false);
    await ouvrirAlerte(screen, PRET);
    await screen.press(VU);
    await attendre(screen, () => screen.shows(VUE_NOTEE), 'closed in the book');

    await ouvrir(screen, 'Fournisseurs');
    await attendre(screen, () => screen.shows(LIGNE_UNE), 'the count follows the book');
    expect(screen.shows(LIGNE_DEUX)).toBe(false);

    await screen.press(VOIR_INCIDENTS);
    await attendre(screen, () => screen.shows(CODE), 'the room');
    await ouvrirAlerte(screen, CODE);
    await screen.press(VU);
    await attendre(screen, () => screen.shows(VUE_NOTEE), 'closed in the book');
    expect(livre.ouvertes()).toEqual([]);
    await ouvrir(screen, 'Fournisseurs');
    await attendre(screen, () => screen.canPress('Ajouter un fournisseur'), 'Fournisseurs');
    expect(screen.shows(LIGNE_UNE) || screen.shows(VOIR_INCIDENTS), 'nothing open, no line').toBe(false);
    screen.unmount();
  }, 60_000);

  it('only on his console: a browser without his door — a Séra key left in it — shows no line and asks Séra nothing', async () => {
    // No operator key and no #operateur: a supplier's view of the same browser.
    (globalThis as { window?: unknown }).window = { location: { hash: '' } };
    storage({ [CLE_SERA_SLOT]: OPS });
    const { livre } = brancher([PRET_LIGNE, CODE_LIGNE]);
    const screen = await console_();
    await attendre(screen, () => screen.canPress('Vendre un nouveau produit'), 'the home');
    for (let i = 0; i < 10; i += 1) {
      await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
      await screen.settle();
    }
    expect(screen.shows(LIGNE_DEUX) || screen.canPress(VOIR_INCIDENTS), 'no line on a supplier\'s screen').toBe(false);
    expect(livre.lectures(), 'Séra\'s alert list is never asked from it').toBe(0);
    screen.unmount();
  }, 20_000);
});

/* ── What the review found, each walked (phase 5b, handled once) ── */

/** Séra's list as a route whose lines the walk changes between reads. */
function listeMobile(lignes: Record<string, unknown>[]): { route: Route; poser: (l: Record<string, unknown>[]) => void } {
  let courant = lignes;
  return {
    route: (path, body) => (path === '/ops/alertes' && body === null ? { status: 200, json: { ok: true, alertes: courant as never } } : null),
    poser: (l) => { courant = l; },
  };
}

describe('the line in the other rooms never loses an open alert without a word', () => {
  it('a Séra key refused after a good read: the count stays, the key is forgotten, and the line says the key is needed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const cles = storage({ [CLE_SERA_SLOT]: OPS });
    brancher([PRET_LIGNE, CODE_LIGNE]);
    const screen = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(screen, () => screen.shows(LIGNE_DEUX), 'the count');
    expect(screen.shows(SANS_CLE_SERA)).toBe(false);

    // The key on this browser is no longer the one Séra accepts.
    localStorage.setItem(CLE_SERA_SLOT, 'cle-sera-perimee');
    await act(async () => { vi.advanceTimersByTime(ALERTES_RELECTURE_MS); });
    await attendre(screen, () => screen.shows(SANS_CLE_SERA), 'the key said needed');
    expect(cles.has(CLE_SERA_SLOT), 'the refused key forgotten').toBe(false);
    expect(screen.shows(LIGNE_DEUX), 'what was read stays: Séra still holds them open').toBe(true);
    expect(screen.canPress(VOIR_INCIDENTS)).toBe(true);
    screen.unmount();
  }, 30_000);

  it('a list with a line this console cannot read claims no number — and still shows when it read none of them', async () => {
    storage({ [CLE_SERA_SLOT]: OPS });
    let liste = listeMobile([PRET_LIGNE, INCONNUE('ord-9', PRET_LIGNE.since)]);
    cabler([liste.route], ALERTES_SERVIES);
    let screen = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(screen, () => screen.shows(LIGNE_PARTIELLE), 'the partial line');
    expect(screen.shows(LIGNE_UNE), 'one read is not « one open »').toBe(false);
    expect(screen.canPress(VOIR_INCIDENTS)).toBe(true);
    screen.unmount();

    liste = listeMobile([INCONNUE('ord-9', PRET_LIGNE.since)]);
    cabler([liste.route], ALERTES_SERVIES);
    screen = await mountEcran(<LigneAlertesOuvertes onVoir={() => {}} />);
    await attendre(screen, () => screen.shows(LIGNE_PARTIELLE), 'the line, with nothing readable');
    expect(screen.canPress(VOIR_INCIDENTS)).toBe(true);
    screen.unmount();
  }, 30_000);
});

describe('the room’s pages, on a slow line and odd reads', () => {
  it('a « J’ai vu » that lands after he moved to another alert closes only its own alert, never the page in front of him', async () => {
    storage({ [CLE_SERA_SLOT]: OPS });
    const { livre } = brancher([PRET_LIGNE, CODE_LIGNE]);
    const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
    let lacher: () => void = () => undefined;
    const porte = new Promise<void>((r) => { lacher = r; });
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (new URL(input).pathname === '/ops/alertes/ack') await porte;
      return viaWire(input, init);
    };
    const screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(PRET) && screen.shows(CODE), 'both alerts listed');
    await ouvrirAlerte(screen, PRET);
    await screen.press(VU);
    await retour(screen);
    await attendre(screen, () => screen.shows(CODE) && screen.shows(PERDU), 'back on the list while the answer is on its way');
    await ouvrirAlerte(screen, CODE);

    lacher();
    await attendre(screen, () => livre.ouvertes().length === 1, 'the first alert closed in the book');
    await screen.settle();
    await screen.settle();
    expect(screen.shows('Commande ord-code'), 'his page stays in front of him').toBe(true);
    expect(screen.canPress(VU)).toBe(true);
    expect(screen.shows(VUE_NOTEE)).toBe(false);
    await retour(screen);
    await attendre(screen, () => screen.shows(CODE) && screen.shows(PERDU), 'the list');
    expect(screen.shows(PRET), 'the one he saw is gone').toBe(false);
    expect(livre.ouvertes()).toEqual([CODE_LIGNE.id]);
    screen.unmount();
  }, 30_000);

  it('an open page whose alert the next read could not understand closes on « could not be read », never on « no longer open »', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    storage({ [CLE_SERA_SLOT]: OPS });
    const liste = listeMobile([PRET_LIGNE, CODE_LIGNE]);
    cabler([liste.route], ALERTES_SERVIES);
    const screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(PRET), 'the alert listed');
    await ouvrirAlerte(screen, PRET);

    liste.poser([INCONNUE('ord-pret', PRET_LIGNE.since), CODE_LIGNE]);
    await act(async () => { vi.advanceTimersByTime(ALERTES_RELECTURE_MS); });
    await attendre(screen, () => screen.shows(PERDU) && screen.shows(ILLISIBLE), 'back on the list, which says it could not read everything');
    expect(screen.shows(FERMEE), 'never « closed » on a line it could not read').toBe(false);
    expect(screen.shows(CODE)).toBe(true);
    screen.unmount();
  }, 30_000);

  it('a console not linked to Séra: the room says so, and offers no page that could only fail', async () => {
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
    storage({});
    const screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.shows(PAS_RELIE), 'not linked, said');
    expect(screen.shows(DEJA_VUES), 'no way to a history it cannot read').toBe(false);
    screen.unmount();
  }, 30_000);

  it('the board’s own lines stay out of Incidents: no « Actualiser la liste », no board failure with its « Réessayer »', async () => {
    storage({ [CLE_OPS_SLOT]: 'cle-ops', [CLE_SERA_SLOT]: OPS });
    brancher([PRET_LIGNE]);
    let screen = await console_();
    await ouvrir(screen, 'Fournisseurs');
    await attendre(screen, () => screen.canPress('Actualiser la liste'), 'the board’s refresh in Fournisseurs');
    // « Voir dans Incidents » on the line: the menu's own « Incidents » would match it too.
    await screen.press(VOIR_INCIDENTS);
    await attendre(screen, () => screen.shows(PRET) && screen.shows(PERDU), 'the room');
    expect(screen.canPress('Actualiser la liste'), 'nothing of the board to refresh here').toBe(false);
    screen.unmount();

    // The orders' board not answering: said in Fournisseurs, not on Incidents' pages.
    brancher([PRET_LIGNE]);
    const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (new URL(input).pathname === '/fulfillment/orders') throw new TypeError('Failed to fetch');
      return viaWire(input, init);
    };
    const ECHEC_BOARD = "La lecture n'a pas abouti. Vos ventes restent enregistrées — réessayez dans un instant.";
    screen = await console_();
    await ouvrir(screen, 'Fournisseurs');
    await attendre(screen, () => screen.shows(ECHEC_BOARD) && screen.canPress(VOIR_INCIDENTS), 'the board’s failure in Fournisseurs');
    await screen.press(VOIR_INCIDENTS);
    await attendre(screen, () => screen.shows(PRET) && screen.shows(PERDU), 'the room');
    expect(screen.shows(ECHEC_BOARD), 'the board’s failure is not an incident').toBe(false);
    await ouvrirAlerte(screen, PRET);
    expect(screen.canPress('Réessayer'), 'one act on an alert’s page: « J’ai vu »').toBe(false);
    screen.unmount();
  }, 60_000);

  it('the browser’s Back while a declaration is on its way to Séra: held on the page, never out of the console; after the answer it closes the page', async () => {
    const nav = installerHistorique();
    try {
      storage({ [CLE_SERA_SLOT]: OPS });
      const livre = livreLogistique(SERA_BASE, OPS, [PRET_LIGNE]);
      const envois: unknown[] = [];
      cabler([
        livre.route,
        (path) => (path === '/ops/board' ? { status: 200, json: plancheSansCourse() } : null),
        (path, body) => {
          if (path !== '/ops/colis/perdu') return null;
          envois.push(body);
          return { status: 200, json: { ok: true, status: 'declare' } };
        },
      ], [...ALERTES_SERVIES, '/ops/board', '/ops/colis/perdu']);
      const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
      let lacher: () => void = () => undefined;
      const porte = new Promise<void>((r) => { lacher = r; });
      (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
        if (new URL(input).pathname === '/ops/colis/perdu') await porte;
        return viaWire(input, init);
      };
      const screen = await mountEcran(<SZoneIncidents onVoirCommande={() => {}} />);
      await attendre(screen, () => screen.canPress(DECLARER) && screen.shows(PRET), 'the room read');
      const retourNavigateur = async (): Promise<void> => {
        nav.retour();
        await screen.settle();
        await screen.settle();
      };
      await screen.press(DECLARER);
      await screen.type('15 000', 'Commande ord-perdu');
      await screen.press('Continuer');
      await screen.press('Oui, déclarer perdu');
      await attendre(screen, () => screen.shows('Envoi à Séra…'), 'on its way');

      await retourNavigateur();
      await retourNavigateur();
      expect(screen.shows('Envoi à Séra…'), 'held on the page while Séra is asked').toBe(true);
      expect(nav.sorties, 'Back never left the console').toBe(0);

      lacher();
      await attendre(screen, () => screen.shows("Séra a déclaré le colis perdu. L'acheteur sera remboursé en entier, et le coursier est libre."), 'Séra’s answer');
      expect(envois, 'sent once').toHaveLength(1);
      await retourNavigateur();
      await attendre(screen, () => screen.shows(PRET) && screen.shows(PERDU), 'Back closed the answered declaration');
      expect(nav.sorties, 'Back never left the console').toBe(0);
      screen.unmount();
    } finally {
      retirerHistorique();
    }
  }, 30_000);
});
