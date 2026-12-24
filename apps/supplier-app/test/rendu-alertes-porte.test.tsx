import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { ouvrir, ouvrirAlerte, retour } from './console-nav';
import { AppV2 } from '../src/v2/AppV2';
import { quandOuaga } from '../src/sos/view';
import { livreLogistique, vueLogistique, type LivreDouble } from './alertes-porte-double';
import { court } from './nom-court';

/**
 * ═══ RENDU-RÉEL — the founder is told when a buyer paid at the door and the
 * parcel will still not be hers ═══
 *
 * Séra's alert book carries two door-payment alerts: she paid at the door and
 * then changed her mind, or her door payment was confirmed once the parcel
 * would no longer be delivered. Each shows on Opérations like Séra's other
 * alerts: what happened, which order, since when, what becomes of what she
 * paid at the door — and no step he cannot take from this console. « J'ai
 * vu » closes it in Séra's book, and only Séra's answer takes it away.
 * BOUTIK-R2 phase 5b (pack F-74, F-84): the alert is a row in « Incidents »
 * (what, which order, since when); what it says and « J'ai vu » are on its
 * own page, which goes back to the list once Séra has closed it.
 *
 * The real console root is mounted and pressed; only `globalThis.fetch` is
 * faked. Séra's base answers through `alertes-porte-double.ts` (certified to
 * logistics there, and against the real Worker in `rendu-alertes.e2e`); Boutik+'s
 * own services go to the harness's routes, unrouted.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE_SERA = 'boutik.coursiers.cle';
const CLE_OPS = 'boutik.operateur.cle';
const OPS = 'cle-sera-du-fondateur';
const MINUTE = 60_000;

const MASTHEAD = 'La page se met à jour toute seule, chaque minute.';
const PERDU = 'Colis perdu en route';
const VU = "J'ai vu";
const ILLISIBLE = "Les alertes Séra n'ont pas pu être lues. La console réessaie toute seule.";
const PAS_CONFIRME = "Séra n'a pas confirmé. L'alerte reste là. Réessayez.";
const VUE_NOTEE = 'Séra a noté que vous avez vu l’alerte. Elle est maintenant dans les alertes déjà vues.';
const SUITE = 'Créez sa course dans Commandes, puis confiez-la à un coursier.';

const TITRE_AVIS = "Colis payé à la porte, puis la cliente a changé d'avis";
const ARGENT_AVIS = "Si le colis repart, elle sera remboursée de ce qu'elle a payé à la porte pour cette commande.";
const TITRE_NON_LIVRE = 'Colis payé à la porte, mais il ne sera pas livré';
const ARGENT_NON_LIVRE = "La cliente sera remboursée de ce qu'elle a payé à la porte pour cette commande.";
const depuisAvis = (since: string) => `Refus noté par Séra ${quandOuaga(since, new Date())}, heure de Ouagadougou.`;
const depuisNonLivre = (since: string) => `Séra a appris ce paiement ${quandOuaga(since, new Date())}, heure de Ouagadougou.`;

const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();

/** Séra's book at its base; every other request goes to the harness's routes. */
function brancher(lignes: readonly Record<string, unknown>[]): LivreDouble {
  wire([]);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  const livre = livreLogistique(SERA_BASE, OPS, lignes);
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> =>
    new URL(input).origin === new URL(SERA_BASE).origin ? livre.repondre(input, init) : viaWire(input, init);
  return livre;
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  (globalThis as { window?: unknown }).window = { location: { hash: '#operateur' } };
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { window?: unknown }).window;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

async function ouvrirOperations(): Promise<Screen> {
  storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: OPS });
  const screen = await mountEcran(<AppV2 />);
  // The shell boots on a real ¾ s timer before the Dock shows.
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  await ouvrir(screen, 'Incidents');
  await attendre(screen, () => screen.shows(PERDU), 'Opérations reached');
  return screen;
}

const rang = (screen: Screen, fragment: string): number => screen.texts().findIndex((t) => t.includes(fragment));
const combien = (screen: Screen, phrase: string): number => screen.texts().filter((t) => t === phrase).length;

/** Every tab of the console, each reached and still itself; back on Opérations at the end. */
async function partout(screen: Screen): Promise<void> {
  const lieux: [string, () => boolean][] = [
    ["Vue d'ensemble", () => screen.canPress('Vendre un nouveau produit')],
    ['Catalogue', () => screen.canPress('Lister un produit — gratuit')],
    ['Commandes', () => screen.shows('La liste n’est pas arrivée.')],
    ['Finances', () => screen.canPress('Ventes payées') && screen.texts().filter((x) => x === 'Finances').length >= 2], // the choice AND the page's own title
    ['Incidents', () => screen.shows(PERDU)],
  ];
  for (const [onglet, ici] of lieux) {
    await ouvrir(screen, onglet);
    await attendre(screen, ici, `« ${onglet} » reached and itself`);
  }
}

/** The row is first under the masthead, above « Colis perdu en route », and says no Séra word. */
function carteEnTete(screen: Screen, titre: string): void {
  expect(rang(screen, MASTHEAD)).toBeGreaterThanOrEqual(0);
  expect(rang(screen, titre), 'under the masthead').toBeGreaterThan(rang(screen, MASTHEAD));
  expect(rang(screen, titre), 'above « Colis perdu en route »').toBeLessThan(rang(screen, PERDU));
  for (const brut of ['door_paid_then_refused', 'door_paid_but_course_refused', 'change_of_mind']) {
    expect(screen.texts().some((t) => t.includes(brut)), `« ${brut} » never on screen`).toBe(false);
  }
}

describe('the two door-payment alerts on Opérations, closed with « J\'ai vu »', () => {
  it('R1 — she paid at the door, then changed her mind: the alert, its order, since when, what becomes of her door payment; « J\'ai vu » closes that alert in the book and it leaves', async () => {
    const O = 'ord-porte-avis';
    const since = iso(-25 * MINUTE);
    const vue = vueLogistique('door_paid_then_refused', O, since);
    const livre = brancher([vue]);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows(TITRE_AVIS), 'the alert on screen');
    expect(screen.shows(`Commande ${court(O)}`), 'which order, on its row').toBe(true);
    expect(screen.shows(depuisAvis(since)), 'since when, on the Ouagadougou clock').toBe(true);
    expect(screen.shows(ILLISIBLE), 'read, not skipped').toBe(false);
    carteEnTete(screen, TITRE_AVIS);
    expect(screen.canPress(VU), 'the row carries no act: « J\'ai vu » is on its page').toBe(false);

    await ouvrirAlerte(screen, TITRE_AVIS);
    expect(screen.shows(`Commande ${court(O)}`), 'which order, on its page').toBe(true);
    expect(screen.shows(depuisAvis(since))).toBe(true);
    expect(screen.shows(ARGENT_AVIS), 'what becomes of her door payment').toBe(true);
    expect(screen.shows(SUITE), 'no step he cannot take').toBe(false);
    expect(screen.canPress(VU), '« J\'ai vu » present and pressable').toBe(true);

    await screen.press(VU);
    await attendre(screen, () => !screen.shows(TITRE_AVIS), 'the alert leaving on Séra\'s answer');
    expect(screen.shows(VUE_NOTEE), 'back on the list, which says what happened').toBe(true);
    expect(livre.acks, 'ONE close, for that alert, as the founder, on his Séra key').toEqual([{ id: vue.id, by: 'founder', auth: `Bearer ${OPS}` }]);
    expect(livre.ouvertes(), 'ASK THE BOOK: closed').toEqual([]);
    expect(screen.shows(ARGENT_AVIS), 'its lines leave with it').toBe(false);
    expect(screen.shows(PERDU), 'the tree survived the press').toBe(true);
    await partout(screen);
    expect(screen.shows(TITRE_AVIS), 'back on Opérations, a closed alert does not return').toBe(false);
    screen.unmount();
  }, 20_000);

  it('R2 — her door payment confirmed once the parcel would not be delivered: the alert, its order, since when, her door payment comes back; a lost close says « Réessayez », the retry closes it in the book', async () => {
    const O = 'ord-porte-non-livre';
    const since = iso(-40 * MINUTE);
    const vue = vueLogistique('door_paid_but_course_refused', O, since);
    const livre = brancher([vue]);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows(TITRE_NON_LIVRE), 'the alert on screen');
    expect(screen.shows(`Commande ${court(O)}`), 'which order').toBe(true);
    expect(screen.shows(depuisNonLivre(since)), 'since when, on the Ouagadougou clock').toBe(true);
    expect(screen.shows(ILLISIBLE), 'read, not skipped').toBe(false);
    carteEnTete(screen, TITRE_NON_LIVRE);
    await ouvrirAlerte(screen, TITRE_NON_LIVRE);
    expect(screen.shows(ARGENT_NON_LIVRE), 'her door payment comes back').toBe(true);
    expect(screen.shows(SUITE), 'no step he cannot take').toBe(false);

    livre.couperAck(true);
    await screen.press(VU);
    await attendre(screen, () => screen.shows(PAS_CONFIRME), 'the « Réessayez » sentence');
    expect(screen.shows(TITRE_NON_LIVRE), 'a lost close never takes the alert away').toBe(true);
    expect(screen.canPress(VU), 'and the button is there to try again').toBe(true);
    expect(livre.ouvertes(), 'ASK THE BOOK: still open').toEqual([vue.id]);

    livre.couperAck(false);
    await screen.press(VU);
    await attendre(screen, () => !screen.shows(TITRE_NON_LIVRE), 'the alert leaving on the retry');
    expect(livre.acks.map((a) => a.id), 'both closes named that alert').toEqual([vue.id, vue.id]);
    expect(livre.acks.every((a) => a.by === 'founder' && a.auth === `Bearer ${OPS}`)).toBe(true);
    expect(livre.ouvertes(), 'ASK THE BOOK: closed').toEqual([]);
    expect(screen.shows(PAS_CONFIRME), 'the failure sentence leaves with the alert').toBe(false);
    await partout(screen);
    screen.unmount();
  }, 20_000);

  it('both at once, oldest first, each closed on its own press: the other stays until it is closed', async () => {
    const A = vueLogistique('door_paid_then_refused', 'ord-porte-a', iso(-50 * MINUTE));
    const B = vueLogistique('door_paid_but_course_refused', 'ord-porte-b', iso(-10 * MINUTE));
    const livre = brancher([B, A]);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows(TITRE_AVIS) && screen.shows(TITRE_NON_LIVRE), 'both alerts on screen');
    expect(rang(screen, TITRE_AVIS), 'Séra\'s order, oldest first').toBeLessThan(rang(screen, TITRE_NON_LIVRE));
    expect(combien(screen, ARGENT_AVIS), 'what each says is on its own page').toBe(0);

    await ouvrirAlerte(screen, TITRE_NON_LIVRE);
    expect(combien(screen, ARGENT_NON_LIVRE), 'its page, and only its page').toBe(1);
    expect(screen.shows(ARGENT_AVIS)).toBe(false);
    await screen.press(VU);
    await attendre(screen, () => !screen.shows(TITRE_NON_LIVRE), 'the second alert leaving');
    expect(livre.acks.map((a) => a.id), 'the press closed the alert of its page').toEqual([B.id]);
    expect(screen.shows(TITRE_AVIS), 'the other stays').toBe(true);
    await ouvrirAlerte(screen, TITRE_AVIS);
    expect(combien(screen, ARGENT_AVIS)).toBe(1);
    await screen.press(VU);
    await attendre(screen, () => !screen.shows(TITRE_AVIS), 'the first alert leaving');
    expect(livre.ouvertes(), 'ASK THE BOOK: nothing open').toEqual([]);
    screen.unmount();
  }, 20_000);
});

describe('controls: what was true before stays true', () => {
  it('the three alerts the console already knew read exactly as before, and no door-payment line rides on them', async () => {
    const maintenant = (): Date => new Date();
    const pretDepuis = iso(-61 * MINUTE);
    const gardeDepuis = iso(-5 * MINUTE);
    const preuveDepuis = iso(-31 * MINUTE);
    brancher([
      { id: `ready_package_no_task:ord-pret:${pretDepuis}`, scenario: 'ready_package_no_task', orderId: 'ord-pret', since: pretDepuis },
      { id: 'impossible_custody:ord-garde', scenario: 'impossible_custody', orderId: 'ord-garde', packageId: 'pkg-ord-garde', taskId: 'task-ord-garde', since: gardeDepuis, detail: 'chain_tampered' },
      { id: 'evidence_not_validated_aging:ord-preuve', scenario: 'evidence_not_validated_aging', orderId: 'ord-preuve', taskId: 'task-ord-preuve', since: preuveDepuis },
    ]);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows('Colis prêt, sans course') && screen.shows('Suivi du colis à vérifier') && screen.shows('Preuve de livraison pas encore validée'), 'the three alerts');
    expect(screen.shows(`En attente d'une course depuis ${quandOuaga(pretDepuis, maintenant())}, heure de Ouagadougou.`)).toBe(true);
    expect(screen.shows(`Vu par Séra ${quandOuaga(gardeDepuis, maintenant())}, heure de Ouagadougou.`)).toBe(true);
    expect(screen.shows(`Preuve reçue par Séra ${quandOuaga(preuveDepuis, maintenant())}, heure de Ouagadougou.`)).toBe(true);
    expect(screen.shows(ILLISIBLE), 'every entry read').toBe(false);
    const aucuneLignePorte = (): void => {
      for (const ligne of [ARGENT_AVIS, ARGENT_NON_LIVRE, TITRE_AVIS, TITRE_NON_LIVRE]) {
        expect(screen.texts().some((t) => t.includes(ligne)), `« ${ligne} » not on this alert`).toBe(false);
      }
    };
    aucuneLignePorte();
    // Each page: the ready parcel alone has a next step.
    await ouvrirAlerte(screen, 'Colis prêt, sans course');
    expect(combien(screen, SUITE), 'the ready parcel has its next step').toBe(1);
    aucuneLignePorte();
    await retour(screen);
    await ouvrirAlerte(screen, 'Suivi du colis à vérifier');
    expect(screen.shows('La chaîne de contrôle du colis a été changée après coup.')).toBe(true);
    expect(combien(screen, SUITE)).toBe(0);
    aucuneLignePorte();
    await retour(screen);
    await ouvrirAlerte(screen, 'Preuve de livraison pas encore validée');
    expect(combien(screen, SUITE)).toBe(0);
    aucuneLignePorte();
    screen.unmount();
  }, 20_000);

  it('a scenario the console still does not know — near names of the new ones included — is said as unread, never shown, never silently dropped', async () => {
    const since = iso(-5 * MINUTE);
    brancher([
      { id: 'un_probleme_nouveau:ord-9', scenario: 'un_probleme_nouveau', orderId: 'ord-9', since },
      { id: 'door_paid:ord-10', scenario: 'door_paid', orderId: 'ord-10', since },
      { id: 'DOOR_PAID_THEN_REFUSED:ord-11', scenario: 'DOOR_PAID_THEN_REFUSED', orderId: 'ord-11', since },
      { id: 'door_paid_but_course_refused_v2:ord-12', scenario: 'door_paid_but_course_refused_v2', orderId: 'ord-12', since },
    ]);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows(ILLISIBLE), 'the « could not be read » sentence');
    expect(screen.canPress(VU), 'no alert it did not read, so nothing to close').toBe(false);
    expect(screen.texts().some((t) => /ord-(9|10|11|12)\b/.test(t)), 'nothing of an unread entry is guessed').toBe(false);
    for (const titre of [TITRE_AVIS, TITRE_NON_LIVRE]) expect(screen.shows(titre)).toBe(false);
    screen.unmount();
  }, 20_000);

  it('« J\'ai vu » lost on the network still says « Réessayez » on an alert the console already knew, and the retry still closes it', async () => {
    const depuis = iso(-61 * MINUTE);
    const id = `ready_package_no_task:ord-pret-2:${depuis}`;
    const livre = brancher([{ id, scenario: 'ready_package_no_task', orderId: 'ord-pret-2', since: depuis }]);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows('Colis prêt, sans course'), 'the alert');
    await ouvrirAlerte(screen, 'Colis prêt, sans course');
    livre.couperAck(true);
    await screen.press(VU);
    await attendre(screen, () => screen.shows(PAS_CONFIRME), 'the « Réessayez » sentence');
    expect(screen.shows('Colis prêt, sans course')).toBe(true);
    livre.couperAck(false);
    await screen.press(VU);
    await attendre(screen, () => !screen.shows('Colis prêt, sans course'), 'the alert leaving on the retry');
    expect(livre.ouvertes()).toEqual([]);
    screen.unmount();
  }, 20_000);
});

describe('the double answers as Séra\'s book does, never kinder (its certification against itself)', () => {
  const A = vueLogistique('door_paid_then_refused', 'ord-a', '2026-12-01T10:00:00.000Z');
  const B = vueLogistique('door_paid_but_course_refused', 'ord-b', '2026-12-01T09:00:00.000Z');
  const C = vueLogistique('door_paid_but_course_refused', 'ord-c', '2026-12-01T09:00:00.000Z');
  const lire = (l: LivreDouble, cle = OPS) => l.repondre(`${SERA_BASE}/ops/alertes`, { method: 'GET', headers: { Authorization: `Bearer ${cle}` } });
  const fermer = (l: LivreDouble, corps: unknown, cle = OPS) =>
    l.repondre(`${SERA_BASE}/ops/alertes/ack`, { method: 'POST', headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' }, body: JSON.stringify(corps) });

  it('a line is the founder\'s view only: id « scenario:order », scenario, orderId, since — no detail, no orderIds, no amount', () => {
    expect(A).toEqual({ id: 'door_paid_then_refused:ord-a', scenario: 'door_paid_then_refused', orderId: 'ord-a', since: '2026-12-01T10:00:00.000Z' });
    expect(Object.keys(B).sort()).toEqual(['id', 'orderId', 'scenario', 'since']);
  });

  it('the list: 200 { ok, alertes }, open only, oldest first, ties by id', async () => {
    const l = livreLogistique(SERA_BASE, OPS, [A, C, B]);
    const r = await lire(l);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, alertes: [B, C, A] });
    expect(l.lectures()).toBe(1);
  });

  it('the close: 200 with the alert and who closed it; again, the first answer as a duplicate; then it is no longer listed', async () => {
    const l = livreLogistique(SERA_BASE, OPS, [A, B]);
    const r1 = await fermer(l, { id: A.id, by: 'founder' });
    expect(r1.status).toBe(200);
    const c1 = (await r1.json()) as { ok: boolean; duplicate: boolean; alerte: Record<string, unknown> };
    expect(c1).toEqual({ ok: true, duplicate: false, alerte: { ...A, acknowledgedAt: expect.any(String), acknowledgedBy: 'founder' } });
    expect(Number.isNaN(Date.parse(String(c1.alerte['acknowledgedAt'])))).toBe(false);
    const r2 = await fermer(l, { id: A.id, by: 'quelqu-un-d-autre' });
    expect(await r2.json(), 'a second close answers the first, unchanged').toEqual({ ok: true, duplicate: true, alerte: c1.alerte });
    expect(await (await lire(l)).json()).toEqual({ ok: true, alertes: [B] });
    expect(l.ouvertes()).toEqual([B.id]);
  });

  it('refusals by name: an id the book does not hold is 404 alerte_inconnue; a body it cannot read is 400 malformed; any other key is the one 401', async () => {
    const l = livreLogistique(SERA_BASE, OPS, [A]);
    const inconnue = await fermer(l, { id: 'door_paid_then_refused:ord-zz', by: 'founder' });
    expect([inconnue.status, await inconnue.json()]).toEqual([404, { ok: false, reason: 'alerte_inconnue' }]);
    const sansPar = await fermer(l, { id: A.id });
    expect([sansPar.status, await sansPar.json()]).toEqual([400, { ok: false, reason: 'malformed' }]);
    const autreCleLue = await lire(l, 'une-cle-que-sera-refuse');
    expect([autreCleLue.status, await autreCleLue.json()]).toEqual([401, { error: 'unauthorized' }]);
    const autreCleFerme = await fermer(l, { id: A.id, by: 'founder' }, 'une-cle-que-sera-refuse');
    expect([autreCleFerme.status, await autreCleFerme.json()]).toEqual([401, { error: 'unauthorized' }]);
    expect(l.ouvertes(), 'nothing refused closed anything').toEqual([A.id]);
  });

  it('every other door at Séra\'s base, and a cut close, are network faults: never an answer kinder than the door', async () => {
    const l = livreLogistique(SERA_BASE, OPS, [A]);
    await expect(l.repondre(`${SERA_BASE}/ops/sos`, { method: 'GET', headers: { Authorization: `Bearer ${OPS}` } })).rejects.toThrow('Failed to fetch');
    l.couperAck(true);
    await expect(fermer(l, { id: A.id, by: 'founder' })).rejects.toThrow('Failed to fetch');
    expect(l.ouvertes(), 'a close lost before the book closes nothing').toEqual([A.id]);
  });
});
