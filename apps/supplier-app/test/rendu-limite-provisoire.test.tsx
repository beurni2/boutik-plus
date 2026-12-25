import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SOperations } from '../src/operations/screen';
import { bureauParametres, onglet } from './parametres-nav';

/**
 * ═══ RENDU-RÉEL — his switch: one order at a time for suppliers not yet checked ═══
 *
 * On his console, one card says whether the limit is on, in plain words, with
 * the one act that turns it the other way. BOUTIK-R2 phase 4c (pack F-81): the
 * card lives in Paramètres › « Limite provisoire », and the act asks once —
 * the new state said, « Confirmer ce changement » or « Annuler » — before
 * anything is sent. The confirmation sends `{actif}` alone on his key and the
 * card says what the book answered — never what it hoped. A lost answer says
 * so and leaves the switch as the book last said, pressable again. A switch
 * the book could not be asked about claims nothing.
 *
 * CONTRACT-CERTIFIED to the book (`services/offer-service`,
 * `test/une-commande-a-la-fois.e2e.test.ts` proves it on real workerd): GET
 * answers `{ok, actif}`; POST `{actif: boolean}` alone answers
 * `{ok, actif, at}`; his key only. Appearance is NOT claimed here.
 */

const OPS = 'cle-ops-limite';
const OPS_SLOT = 'boutik.operateur.cle';
const LIGNE = 'Une commande à la fois pour les fournisseurs pas encore vérifiés';
const ACTIF = `${LIGNE} : activé.`;
const INACTIF = `${LIGNE} : désactivé.`;
const ECHEC = 'Pas de réponse claire : le changement est peut-être passé. Voici le réglage lu à l’instant.';
const LECTURE_ECHEC = 'Impossible de lire ce réglage. Réessayez.';
const OU_VOIR = 'Ceux que vous avez vérifiés portent « Vérifié par vous » dans Fournisseurs.';
const CONFIRMER = 'Confirmer ce changement';
const SERA_ACTIF = 'Après ce changement, ce réglage sera activé.';
const SERA_INACTIF = 'Après ce changement, ce réglage sera désactivé.';

const autour: Route[] = [
  (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
];

/** The switch as the book keeps it; `perdre` loses the next N answers to a turn
 *  (`apresEcriture`: the book turned first, then the answer was lost). */
function interrupteur(o: { actif?: boolean; perdre?: number; apresEcriture?: boolean; lectureEnPanne?: boolean } = {}): { route: Route; etat: { actif: boolean; lectureEnPanne: boolean; cle: string } } {
  const etat = { actif: o.actif ?? false, lectureEnPanne: o.lectureEnPanne ?? false, cle: OPS };
  let perdre = o.perdre ?? 0;
  return {
    etat,
    route: (path, body, _s, headers) => {
      if (path !== '/fulfillment/limite-provisoire') return null;
      if (headers['authorization'] !== `Bearer ${etat.cle}`) return { status: 401, json: { error: 'unauthorized' } };
      if (body === null) return etat.lectureEnPanne ? { status: 503, json: { ok: false } } : { status: 200, json: { ok: true, actif: etat.actif } };
      if (typeof body['actif'] !== 'boolean' || Object.keys(body).length !== 1) return { status: 400, json: { ok: false, reason: 'malformed' } };
      if (perdre > 0) {
        perdre -= 1;
        if (o.apresEcriture === true) etat.actif = body['actif'];
        return { status: 503, json: { ok: false } };
      }
      etat.actif = body['actif'];
      return { status: 200, json: { ok: true, actif: etat.actif, at: '2026-12-07T09:00:00.000Z' } };
    },
  };
}

async function monter() {
  const screen = await mountEcran(<SOperations zone="parametres" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
  await bureauParametres(screen);
  await onglet(screen, 'Limite provisoire');
  return screen;
}
/** His press, then his yes to the question it asks. */
async function tourner(screen: Awaited<ReturnType<typeof monter>>, acte: 'Activer' | 'Désactiver'): Promise<void> {
  await screen.press(acte);
  await screen.press(CONFIRMER);
  await screen.settle();
}
const tours = (w: ReturnType<typeof wire>) => w.calls.filter((c) => c.path === '/fulfillment/limite-provisoire' && c.method === 'POST');

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('the one-order-at-a-time switch on his console', () => {
  it('says it is off and offers « Activer »; asked once, the yes turns it on with his key; then « Désactiver » turns it off again', async () => {
    const s = interrupteur();
    const w = wire([s.route, ...autour]);
    const screen = await monter();
    expect(screen.shows(INACTIF), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Désactiver')).toBe(false);

    // The first press only asks: the new state said, nothing sent.
    await screen.press('Activer');
    expect(screen.shows(SERA_ACTIF), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(OU_VOIR), 'where he sees who is checked, before he confirms').toBe(true);
    expect(screen.canPress(CONFIRMER)).toBe(true);
    expect(tours(w), 'the question sent nothing').toHaveLength(0);
    // « Annuler » goes back, still nothing sent.
    await screen.press('Annuler');
    expect(screen.canPress(CONFIRMER)).toBe(false);
    expect(screen.canPress('Activer')).toBe(true);
    expect(tours(w)).toHaveLength(0);

    await tourner(screen, 'Activer');
    expect(tours(w)).toHaveLength(1);
    expect(tours(w)[0]!.body).toEqual({ actif: true });
    expect(tours(w)[0]!.headers['authorization']).toBe(`Bearer ${OPS}`);
    expect(s.etat.actif).toBe(true);
    expect(screen.shows(ACTIF), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Activer')).toBe(false);

    await screen.press('Désactiver');
    expect(screen.shows(SERA_INACTIF), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press(CONFIRMER);
    await screen.settle();
    expect(tours(w)[1]!.body).toEqual({ actif: false });
    expect(screen.shows(INACTIF)).toBe(true);
    expect(screen.canPress('Activer'), 'the tree survived both turns').toBe(true);
    screen.unmount();
  });

  it('a lost answer says the change may have passed, reads the book again, and the card says what it says: still off, « Activer » presses again', async () => {
    const s = interrupteur({ perdre: 1 });
    const w = wire([s.route, ...autour]);
    const screen = await monter();
    const lus = () => w.calls.filter((c) => c.path === '/fulfillment/limite-provisoire' && c.method === 'GET').length;
    const avant = lus();
    await tourner(screen, 'Activer');
    expect(tours(w)).toHaveLength(1);
    expect(lus(), 'the book is read again after a lost answer').toBe(avant + 1);
    expect(screen.shows(ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(INACTIF), 'a turn the book never confirmed was claimed').toBe(true);
    expect(screen.shows(ACTIF)).toBe(false);
    expect(screen.canPress('Activer')).toBe(true);
    await tourner(screen, 'Activer');
    expect(screen.shows(ACTIF)).toBe(true);
    expect(screen.shows(ECHEC)).toBe(false);
    screen.unmount();
  });

  it('a lost answer after the book DID turn: the re-read says « activé » — the card never claims the old state', async () => {
    const s = interrupteur({ perdre: 1, apresEcriture: true });
    wire([s.route, ...autour]);
    const screen = await monter();
    await tourner(screen, 'Activer');
    expect(s.etat.actif, 'precondition: the book turned').toBe(true);
    expect(screen.shows(ACTIF), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(INACTIF)).toBe(false);
    expect(screen.shows(ECHEC)).toBe(true);
    expect(screen.canPress('Désactiver')).toBe(true);
    screen.unmount();
  });

  it('his key refused on « Confirmer »: the board says so with its way back, and the card claims no state and offers no turn', async () => {
    const s = interrupteur();
    wire([s.route, ...autour]);
    const screen = await monter();
    expect(screen.canPress('Activer')).toBe(true);
    s.etat.cle = 'une-autre-cle'; // turned on the Boutik+ side after the card was read
    await tourner(screen, 'Activer');
    expect(screen.shows("Cette clé n'a pas été acceptée. Vérifiez-la et saisissez-la à nouveau."), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Saisir la clé à nouveau')).toBe(true);
    expect(screen.shows(INACTIF) || screen.shows(ACTIF), 'no state claimed under a refused key').toBe(false);
    expect(screen.canPress('Activer') || screen.canPress('Désactiver')).toBe(false);
    screen.unmount();
  });

  it('when the book cannot be asked, the card claims neither on nor off, offers no turn, and « Réessayer » asks again', async () => {
    const s = interrupteur({ lectureEnPanne: true });
    wire([s.route, ...autour]);
    const screen = await monter();
    expect(screen.shows(LECTURE_ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ACTIF)).toBe(false);
    expect(screen.shows(INACTIF)).toBe(false);
    expect(screen.canPress('Activer')).toBe(false);
    expect(screen.canPress('Désactiver')).toBe(false);
    s.etat.lectureEnPanne = false;
    await screen.press('Réessayer');
    await screen.settle();
    expect(screen.shows(INACTIF), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Activer')).toBe(true);
    screen.unmount();
  });
});
