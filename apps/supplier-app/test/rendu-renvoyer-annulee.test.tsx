import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { SAlertesSera } from '../src/alertes/section';
import { ouvrirAlerte, retour } from './console-nav';
import { livreLeviers, rider, type Annulee, type LivreLeviers } from './leviers-sera-double';
import { livreLogistique, type LivreDouble } from './alertes-porte-double';

/**
 * ═══ RENDU-RÉEL — « Renvoyer au vendeur » on a cancelled order's sealed parcel ═══
 *
 * The order was cancelled after a rider sealed its parcel: Séra raises
 * « Commande annulée, mais un coursier a déjà le colis » on Opérations. That
 * parcel is on no desk of missed deliveries, so the way home is offered on
 * the alert itself, as the same act as on the riders desk: asked first with
 * what it means for the money, « Annuler » sends nothing, « Oui, renvoyer »
 * calls Séra's door with his Séra key. Séra sends it home with no door
 * payment and no fee — its answer names no outcome — and the alert says what
 * was decided until his « J'ai vu » closes it.
 *
 * BOUTIK-R2 phase 5b (pack F-84): the alert opens on its own page in
 * « Incidents », and the way home is offered there.
 *
 * The real alerts section is mounted and pressed, under a host that holds
 * which page is open as the Incidents room does; only `fetch` and the
 * browser storage are doubled.
 * The stand-in is judged against the canon's recordings (3.40.0) by the harness.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE = 'cle-sera-test';
const MINUTE = 60_000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TITRE = 'Commande annulée, mais un coursier a déjà le colis';
const AUTRE_TITRE = 'Code de la cliente bloqué';
const RENVOYER = 'Renvoyer au vendeur';
const QUESTION = 'Renvoyer ce colis au vendeur ?';
const ARGENT = 'Le colis retourne au vendeur. Aucun frais pour la cliente. Le coursier le voit sur son téléphone.';
const OUI = 'Oui, renvoyer';
const ANNULER = 'Annuler';
const VU = "J'ai vu";
const REFUSE = 'Séra a refusé ce retour. Relisez le tableau.';
const GARDE_MUETTE = "Le service de garde n'a pas répondu. Réessayez.";
const REFUS_AUTRE = 'Séra a refusé. Relisez le tableau.';
const ABSENCE = "Séra n'a pas encore reçu l'absence. Relisez dans un instant.";

const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();
const AT = iso(-60 * MINUTE);

const alerte = (scenario: string, orderId: string, depuisMinutes = 30) => ({ id: `${scenario}:${orderId}`, scenario, orderId, since: iso(-depuisMinutes * MINUTE) });

function brancher(annulees: readonly Annulee[], lignes = annulees.map((a) => alerte('order_cancelled_after_seal', a.orderId))): { livre: LivreLeviers; alertes: LivreDouble } {
  const livre = livreLeviers({ cle: CLE, at: AT, riders: [rider('rider-awa', 'Awa', AT)], annulees });
  const alertes = livreLogistique(SERA_BASE, CLE, lignes);
  wire([alertes.route, ...livre.routes]);
  return { livre, alertes };
}

async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
}

/** The room's hold on the open page, nothing more. */
function Salle() {
  const [page, setPage] = React.useState<string | null>(null);
  return <SAlertesSera page={page} onPage={setPage} onRetour={() => setPage(null)} visible onVoirCommande={() => undefined} />;
}

/** The list, then the cancelled parcel's alert opened on its page. */
async function ouvrir(): Promise<Screen> {
  const s = await mountEcran(<Salle />);
  await attendre(s, () => s.shows(TITRE), 'the alert on screen');
  await ouvrirAlerte(s, TITRE);
  return s;
}

/** Press « Renvoyer au vendeur » and wait for its question: the act is loaded on that first press. */
async function demander(s: Screen): Promise<void> {
  await s.press(RENVOYER);
  await attendre(s, () => s.shows(QUESTION), 'the question asked');
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  storage({ 'boutik.coursiers.cle': CLE });
});
afterEach(() => {
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Renvoyer au vendeur » on the alert of a cancelled order whose parcel a rider holds', () => {
  it('offered on that alert only; asked first with what it means for the money, « Annuler » sends nothing; « Oui, renvoyer » sends it home in Séra\'s book with his key, the decision is said, and « J\'ai vu » closes the alert', async () => {
    const { livre, alertes } = brancher([{ orderId: 'ord-annulee' }], [
      alerte('order_cancelled_after_seal', 'ord-annulee'),
      // Raised later, so listed under the cancelled parcel's alert.
      alerte('drop_code_locked', 'ord-code', 20),
    ]);
    const s = await mountEcran(<Salle />);
    await attendre(s, () => s.shows(TITRE) && s.shows(AUTRE_TITRE), 'both alerts listed');
    expect(s.shows(RENVOYER), 'the list carries no act').toBe(false);
    await ouvrirAlerte(s, AUTRE_TITRE);
    expect(s.shows(RENVOYER), 'no way home on another alert’s page').toBe(false);
    await retour(s);
    await ouvrirAlerte(s, TITRE);
    expect(s.texts().filter((x) => x === RENVOYER), 'the way home on the cancelled parcel’s alert only').toHaveLength(1);
    expect(s.shows('Appelez le coursier : le colis doit revenir chez le vendeur.')).toBe(true);

    await demander(s);
    expect(s.shows('ord-annulee'), 'which order').toBe(true);
    expect(s.shows(ARGENT), 'what it means for the money').toBe(true);
    expect(livre.appels, 'nothing is sent at the first press').toEqual([]);
    await s.press(ANNULER);
    expect(s.shows(QUESTION), 'the question leaves').toBe(false);
    expect(livre.appels, '« Annuler » sends nothing').toEqual([]);
    expect(s.canPress(RENVOYER), 'the way home is still offered').toBe(true);

    await demander(s);
    await s.press(OUI);
    await attendre(s, () => s.shows('ord-annulee — Retour décidé. Le coursier ramène le colis au vendeur.'), 'Séra\'s decision said');
    expect(livre.appels).toHaveLength(1);
    expect(livre.appels[0]!.auth, 'his Séra key').toBe(`Bearer ${CLE}`);
    expect(livre.appels[0]!.body).toEqual({ command_id: livre.appels[0]!.body['command_id'], orderId: 'ord-annulee' });
    expect(String(livre.appels[0]!.body['command_id'])).toMatch(UUID_V4);
    expect(livre.renvoyes(), 'ASK THE BOOK: its way home decided').toEqual(['ord-annulee']);
    expect(s.canPress(RENVOYER), 'decided: no second way home offered').toBe(false);
    expect(s.texts().some((x) => /refus/i.test(x)), 'no refusal is said: she cancelled, nobody refused').toBe(false);
    expect(s.shows(TITRE), 'the alert stays until he says he saw it').toBe(true);

    expect(s.texts().filter((x) => x === VU), 'one « J\'ai vu »: its page’s').toHaveLength(1);
    await s.press(VU);
    await attendre(s, () => !s.shows(TITRE), 'the alert closed');
    expect(alertes.ouvertes(), 'ASK THE BOOK: closed by his « J\'ai vu »').toEqual(['drop_code_locked:ord-code']);
    expect(s.shows(AUTRE_TITRE), 'the other alert stays').toBe(true);
    s.unmount();
  }, 20_000);

  it('a bag: Séra says what goes home and what had already ended, one line each, under the decision', async () => {
    const { livre } = brancher([{
      orderId: 'ord-sac-1',
      colis: { renvoyes: ['ord-sac-1', 'ord-sac-2'], termines: [{ orderId: 'ord-sac-3', fin: 'livree' }] },
    }]);
    const s = await ouvrir();
    await demander(s);
    await s.press(OUI);
    await attendre(s, () => s.shows('ord-sac-1 — Retour décidé pour les articles encore chez le coursier.'), 'Séra\'s decision said');
    expect(s.shows('ord-sac-1 — Part chez le vendeur.')).toBe(true);
    expect(s.shows('ord-sac-2 — Part chez le vendeur.')).toBe(true);
    expect(s.shows('ord-sac-3 — Déjà livré. Il reste chez la cliente.')).toBe(true);
    expect(livre.renvoyes(), 'ASK THE BOOK').toEqual(['ord-sac-1']);
    expect(s.canPress(VU), 'the alert can still be closed').toBe(true);
    s.unmount();
  }, 20_000);

  it('Séra\'s custody answers are said in the desk\'s words, nothing is decided, and the retry is the same act', async () => {
    const { livre } = brancher([{ orderId: 'ord-annulee' }]);
    const s = await ouvrir();
    livre.refuser('renvoyer', 409, 'custody_refused', 'refused');
    await demander(s);
    await s.press(OUI);
    await attendre(s, () => s.shows(REFUSE), 'the custody refusal said');
    expect(livre.renvoyes(), 'ASK THE BOOK: nothing decided').toEqual([]);
    expect(s.canPress(RENVOYER), 'the way to try again').toBe(true);

    livre.refuser('renvoyer', 503, 'custody_non_relie');
    await demander(s);
    await s.press(OUI);
    await attendre(s, () => s.shows(GARDE_MUETTE), 'custody not linked, said');
    expect(livre.renvoyes()).toEqual([]);

    await demander(s);
    await s.press(OUI);
    await attendre(s, () => s.shows('ord-annulee — Retour décidé. Le coursier ramène le colis au vendeur.'), 'the retry landing');
    const ids = livre.appels.map((a) => a.body['command_id']);
    expect(ids, 'three presses on one parcel, ONE act').toEqual([ids[0], ids[0], ids[0]]);
    expect(livre.renvoyes(), 'ASK THE BOOK').toEqual(['ord-annulee']);
    s.unmount();
  }, 20_000);

  it('Séra\'s 409 course_non_reprogrammee on this road: « Séra a refusé », nothing is said as decided, and both ways out stay', async () => {
    const { livre } = brancher([{ orderId: 'ord-annulee' }]);
    const s = await ouvrir();
    livre.refuser('renvoyer', 409, 'course_non_reprogrammee');
    await demander(s);
    await s.press(OUI);
    await attendre(s, () => s.shows(REFUS_AUTRE), 'Séra\'s refusal said');
    // This parcel is on no desk of missed deliveries: the desk's sentence for that refusal would be untrue here.
    expect(s.shows(ABSENCE), 'the riders desk\'s sentence for this refusal').toBe(false);
    expect(s.texts().some((x) => x.includes('Retour décidé')), 'nothing said as decided').toBe(false);
    expect(livre.appels).toHaveLength(1);
    expect(livre.renvoyes(), 'ASK THE BOOK: nothing decided').toEqual([]);
    expect(s.canPress(RENVOYER), 'the way to try again').toBe(true);
    expect(s.canPress(VU), 'the alert can still be closed').toBe(true);
    s.unmount();
  }, 20_000);
});
