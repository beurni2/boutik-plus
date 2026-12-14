import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SOperations } from '../src/operations/screen';

/**
 * ═══ RENDU-RÉEL — his switch: one order at a time for suppliers not yet checked ═══
 *
 * On his console, one card says whether the limit is on, in plain words, with
 * the one act that turns it the other way. The press sends `{actif}` alone on
 * his key and the card says what the book answered — never what it hoped. A
 * lost answer says so and leaves the switch as the book last said, pressable
 * again. A switch the book could not be asked about claims nothing.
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
const ECHEC = "Le changement n'est pas passé. Réessayez.";
const LECTURE_ECHEC = 'Impossible de lire ce réglage. Réessayez.';

const autour: Route[] = [
  (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
];

/** The switch as the book keeps it; `perdre` loses the next N answers to a turn. */
function interrupteur(o: { actif?: boolean; perdre?: number; lectureEnPanne?: boolean } = {}): { route: Route; etat: { actif: boolean; lectureEnPanne: boolean } } {
  const etat = { actif: o.actif ?? false, lectureEnPanne: o.lectureEnPanne ?? false };
  let perdre = o.perdre ?? 0;
  return {
    etat,
    route: (path, body, _s, headers) => {
      if (path !== '/fulfillment/limite-provisoire') return null;
      if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
      if (body === null) return etat.lectureEnPanne ? { status: 503, json: { ok: false } } : { status: 200, json: { ok: true, actif: etat.actif } };
      if (typeof body['actif'] !== 'boolean' || Object.keys(body).length !== 1) return { status: 400, json: { ok: false, reason: 'malformed' } };
      if (perdre > 0) {
        perdre -= 1;
        return { status: 503, json: { ok: false } };
      }
      etat.actif = body['actif'];
      return { status: 200, json: { ok: true, actif: etat.actif, at: '2026-12-07T09:00:00.000Z' } };
    },
  };
}

const monter = () => mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} />);
const tours = (w: ReturnType<typeof wire>) => w.calls.filter((c) => c.path === '/fulfillment/limite-provisoire' && c.method === 'POST');

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('the one-order-at-a-time switch on his console', () => {
  it('says it is off and offers « Activer »; one press turns it on with his key; then « Désactiver » turns it off again', async () => {
    const s = interrupteur();
    const w = wire([s.route, ...autour]);
    const screen = await monter();
    expect(screen.shows(INACTIF), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Désactiver')).toBe(false);

    await screen.press('Activer');
    await screen.settle();
    expect(tours(w)).toHaveLength(1);
    expect(tours(w)[0]!.body).toEqual({ actif: true });
    expect(tours(w)[0]!.headers['authorization']).toBe(`Bearer ${OPS}`);
    expect(s.etat.actif).toBe(true);
    expect(screen.shows(ACTIF), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Activer')).toBe(false);

    await screen.press('Désactiver');
    await screen.settle();
    expect(tours(w)[1]!.body).toEqual({ actif: false });
    expect(screen.shows(INACTIF)).toBe(true);
    expect(screen.canPress('Activer'), 'the tree survived both turns').toBe(true);
    screen.unmount();
  });

  it('a lost answer says so; the card still says what the book last said, and « Activer » presses again', async () => {
    const s = interrupteur({ perdre: 1 });
    const w = wire([s.route, ...autour]);
    const screen = await monter();
    await screen.press('Activer');
    await screen.settle();
    expect(tours(w)).toHaveLength(1);
    expect(screen.shows(ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(INACTIF), 'a turn the book never confirmed was claimed').toBe(true);
    expect(screen.shows(ACTIF)).toBe(false);
    expect(screen.canPress('Activer')).toBe(true);
    await screen.press('Activer');
    await screen.settle();
    expect(screen.shows(ACTIF)).toBe(true);
    expect(screen.shows(ECHEC)).toBe(false);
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
