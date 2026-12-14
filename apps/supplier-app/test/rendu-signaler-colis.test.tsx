import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — ONE TRUE FAULT PER DOORSTEP: « Signaler » once per bag, only where she refused it ═══
 *
 * Founder choices 14 and 16. A buyer's fault is recorded only on an order
 * Séra recorded as refused BY HER at her door, and one refused doorstep (a
 * bag of several articles) is ONE fault. So on his « Commandes » Incidents:
 *   · « Signaler » shows once for the whole bag, and only where Shop+ says
 *     she refused it and nothing is recorded for that bag yet;
 *   · a row that does not say she refused it shows no « Signaler » at all
 *     (an older Shop+'s row, a form its door no longer gives, is proven on
 *     the port in `signaler-sac-port.test.ts`);
 *   · once a fault is recorded for the bag, the card says so and offers
 *     « Annuler ce signalement », one tap, for a fault recorded by mistake;
 *   · each answer of Shop+'s doors is said in his words, never folded into
 *     « pas de réponse ».
 *
 * Shop+ owns the fault book and the fact « refused by her » (Séra's, passed
 * on); this console owns the button. The rows are the key-C `/checkout/dispatch`
 * rows with the bag's fields; the refusal door and its cancel door are Shop+'s.
 *
 * ⚠ THE SHOP+ STAND-IN SAYS WHAT SHOP+'S BATCH 23 SHAPES SAY:
 * `refusParAcheteuse`, `colis`, `signalement` on each row; the refusal
 * door's `422 not_refused_by_buyer` and `409 already_recorded_for_package`;
 * `POST /checkout/dispatch/{orderId}/refusal/cancel`, which answers 200
 * `{ok, cancelled, orderId, record}` (plus `replay: true` on a replay) or 404
 * `nothing_recorded`. The harness holds every
 * Shop+ answer to the forms Shop+'s own suite recorded.
 *
 * Only `fetch` and storage are doubled. Bound: nothing here claims how
 * anything LOOKS.
 */

const OPS_KEY_SLOT = 'boutik.operateur.cle';
const CLE_C_SLOT = 'boutik.livraisons.cle';
const SAC = { packageId: 'pkg-porte-1', orderIds: ['c1', 'c2'] };

const SIGNALER = 'Signaler';
const ANNULER = 'Annuler ce signalement';
const CHANGE_AVIS = "Elle a changé d'avis";
const NOTE_COLIS = "Noté pour ce colis : Elle a changé d'avis.";
const DEJA_COLIS = 'Déjà noté pour ce colis.';
const PAS_REFUS = "Séra n'a pas noté de refus de la cliente sur cette commande. Rien n'a été noté.";
const ANNULE = 'Signalement annulé. Il ne compte plus contre elle.';
const ANNULER_ECHEC = 'Pas de réponse. Réessayez : annuler deux fois ne change rien.';
const SANS_CONTACT = "Pas de numéro utilisable sur cette commande. Rien n'a été noté.";
const DEJA = "Cette commande a déjà une note. Votre nouveau choix n'a rien changé.";

/** A book row (`/fulfillment/orders`): handed to the rider, then back. */
const livre = (orderId: string, productName: string, colis?: typeof SAC) => ({
  productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', zoneTo: 'Ouagadougou', sellerBasePrice: 9_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-02T07:00:01.000Z',
  orderId, productVersionId: `pv-${orderId}`, productName, paidAt: '2026-12-02T07:00:00.000Z',
  fulfillment: { acceptedAt: '2026-12-02T07:10:00.000Z', readyAt: '2026-12-02T07:40:00.000Z', handedOverAt: '2026-12-02T09:00:00.000Z' },
  ...(colis !== undefined ? { colis } : {}),
});

type Champs = { refusParAcheteuse: boolean; colis: typeof SAC | null; signalement: { orderId: string; reason: string } | null };
/** A key-C row: her refund under way puts the order in Incidents. */
const dispatch = (orderId: string, champs: Champs) => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: '2026-12-02T07:00:00.000Z',
  contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: "À l'échangeur, portail vert" },
  productVersionId: `pv-${orderId}`, zoneTo: 'Ouagadougou', remboursement: { etat: 'en_cours' }, aVerifier: null,
  ...champs,
});

type Annulation = { status: number; json: Record<string, unknown> } | 'coupe';
interface Monde {
  livre: Record<string, unknown>[];
  lignes: Record<string, unknown>[];
  refus?: { status: number; json: Record<string, unknown> };
  annulation?: Annulation;
}

function routes(m: Monde): Route[] {
  return [
    (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: m.livre as never } } : null),
    (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
    (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null),
    (path) => (path === '/checkout/dlq' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
    (path) => (path === '/checkout/dispatch' ? { status: 200, json: { ok: true, orders: m.lignes as never } } : null),
    (path) => (/^\/checkout\/dispatch\/[^/]+\/refusal$/.test(path) && m.refus !== undefined ? m.refus : null),
    (path) => {
      if (!/^\/checkout\/dispatch\/[^/]+\/refusal\/cancel$/.test(path) || m.annulation === undefined) return null;
      if (m.annulation === 'coupe') throw new TypeError('Failed to fetch');
      return m.annulation;
    },
  ];
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
  storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});

async function ouvrir(m: Monde, carte: string): Promise<{ screen: Screen; fil: ReturnType<typeof wire> }> {
  const fil = wire(routes(m));
  const screen = await mountEcran(<SCommandesReel />);
  await screen.settle();
  await screen.press('Incidents');
  await screen.settle();
  await screen.press(carte);
  await screen.settle();
  return { screen, fil };
}

const SAC_REFUSE = (): Monde => ({
  livre: [livre('c1', 'Pagne wax', SAC), livre('c2', 'Sac en cuir', SAC)],
  lignes: [
    dispatch('c1', { refusParAcheteuse: true, colis: SAC, signalement: null }),
    dispatch('c2', { refusParAcheteuse: true, colis: SAC, signalement: null }),
  ],
});

describe('« Signaler » shows once per bag, and only where she refused it', () => {
  it('the bag\'s first article offers it; its second article does not', async () => {
    const { screen } = await ouvrir(SAC_REFUSE(), 'Pagne wax');
    expect(screen.canPress(SIGNALER), `the bag offers no « Signaler ». On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press('Retour');
    await screen.press('Sac en cuir');
    await screen.settle();
    expect(screen.canPress(SIGNALER), 'the same doorstep offered a second « Signaler »').toBe(false);
    screen.unmount();
  });

  it('an order Séra did not record as refused by her offers none', async () => {
    const { screen } = await ouvrir({
      livre: [livre('s1', 'Robe brodée')],
      lignes: [dispatch('s1', { refusParAcheteuse: false, colis: null, signalement: null })],
    }, 'Robe brodée');
    expect(screen.canPress(SIGNALER), 'a fault offered against her for a refusal that was not hers').toBe(false);
    screen.unmount();
  });
});

describe('the refusal door\'s answers, each in his words', () => {
  const choisir = async (m: Monde): Promise<{ screen: Screen; fil: ReturnType<typeof wire> }> => {
    const o = await ouvrir(m, 'Pagne wax');
    await o.screen.press(SIGNALER);
    await o.screen.press(CHANGE_AVIS);
    await o.screen.settle();
    return o;
  };

  it('already recorded for this bag: « Déjà noté pour ce colis. », never « pas de réponse »', async () => {
    const { screen, fil } = await choisir({
      ...SAC_REFUSE(),
      refus: { status: 409, json: { ok: false, reason: 'already_recorded_for_package', recorded: 'change_of_mind', orderId: 'c2' } },
    });
    expect(fil.calls.filter((c) => c.path === '/checkout/dispatch/c1/refusal').map((c) => c.body)).toEqual([{ reason: 'change_of_mind' }]);
    expect(screen.shows(DEJA_COLIS), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(DEJA), 'said as a note on this one order').toBe(false);
    screen.unmount();
  });

  it('not refused by her, as Shop+ knows it: said so, and nothing recorded', async () => {
    const { screen } = await choisir({ ...SAC_REFUSE(), refus: { status: 422, json: { ok: false, reason: 'not_refused_by_buyer' } } });
    expect(screen.shows(PAS_REFUS), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(SANS_CONTACT), 'said as « no number »').toBe(false);
    screen.unmount();
  });

  it('the answers it already had keep their own words (no number; a different note on this order)', async () => {
    const sans = await choisir({ ...SAC_REFUSE(), refus: { status: 422, json: { ok: false, reason: 'no_contact_on_order' } } });
    expect(sans.screen.shows(SANS_CONTACT), `On screen: ${JSON.stringify(sans.screen.texts())}`).toBe(true);
    sans.screen.unmount();
    const deja = await choisir({ ...SAC_REFUSE(), refus: { status: 409, json: { ok: false, reason: 'already_recorded', recorded: 'change_of_mind' } } });
    expect(deja.screen.shows(DEJA), `On screen: ${JSON.stringify(deja.screen.texts())}`).toBe(true);
    deja.screen.unmount();
  });
});

describe('a fault recorded for the bag: said, and « Annuler ce signalement », one tap', () => {
  /** Her record as the refusal door's recorded answer gives it; the console reads nothing from it. */
  const RECORD = { state: 'allowed', buyerRefusalCount: 1, buyerRiskState: 'watch', requiredDeposit: 0, reason: 'change_of_mind' };
  const ANNULEE = { ok: true, cancelled: 'change_of_mind', orderId: 'c2', record: RECORD };
  const ENREGISTRE = (annulation: Annulation): Monde => ({
    livre: [livre('c1', 'Pagne wax', SAC), livre('c2', 'Sac en cuir', SAC)],
    lignes: [
      dispatch('c1', { refusParAcheteuse: true, colis: SAC, signalement: { orderId: 'c2', reason: 'change_of_mind' } }),
      dispatch('c2', { refusParAcheteuse: true, colis: SAC, signalement: { orderId: 'c2', reason: 'change_of_mind' } }),
    ],
    annulation,
  });

  it('the card says what was recorded, offers no second « Signaler », and one tap cancels it on the article that carries it', async () => {
    const { screen, fil } = await ouvrir(ENREGISTRE({ status: 200, json: ANNULEE }), 'Pagne wax');
    expect(screen.shows(NOTE_COLIS), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress(SIGNALER), 'a second « Signaler » beside a recorded fault').toBe(false);
    expect(screen.canPress(ANNULER)).toBe(true);
    await screen.press(ANNULER);
    await screen.settle();
    const appels = fil.calls.filter((c) => c.path.endsWith('/refusal/cancel'));
    expect(appels.map((c) => ({ path: c.path, method: c.method, body: c.body, cle: c.headers['authorization'] })))
      .toEqual([{ path: '/checkout/dispatch/c2/refusal/cancel', method: 'POST', body: {}, cle: 'Bearer cle-c' }]);
    expect(screen.shows(ANNULE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('the same cancel arriving twice (a replay): said as cancelled', async () => {
    // Shop+'s replay gives her record as it stands after the cancel: worked
    // out again from the faults still standing, so no fault's reason is on it.
    const REJOUEE = { ...ANNULEE, record: { state: 'allowed', buyerRefusalCount: 0, buyerRiskState: 'none', requiredDeposit: 0 }, replay: true };
    const { screen } = await ouvrir(ENREGISTRE({ status: 200, json: REJOUEE }), 'Pagne wax');
    await screen.press(ANNULER);
    await screen.settle();
    expect(screen.shows(ANNULE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('nothing recorded any more (already cancelled): said as cancelled', async () => {
    const { screen } = await ouvrir(ENREGISTRE({ status: 404, json: { ok: false, reason: 'nothing_recorded' } }), 'Pagne wax');
    await screen.press(ANNULER);
    await screen.settle();
    expect(screen.shows(ANNULE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  for (const [nom, annulation] of [
    ['an unknown order (or a Shop+ with no cancel door)', { status: 404, json: { ok: false, reason: 'not_found' } }],
    ['Shop+ down', { status: 503, json: { ok: false } }],
    ['no answer', 'coupe'],
  ] as const) {
    it(`${nom}: « pas de réponse », and the cancel is still there to try again`, async () => {
      const { screen } = await ouvrir(ENREGISTRE(annulation as Annulation), 'Pagne wax');
      await screen.press(ANNULER);
      await screen.settle();
      expect(screen.shows(ANNULER_ECHEC), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(ANNULE), 'said as cancelled').toBe(false);
      expect(screen.canPress(ANNULER), 'no way to try again').toBe(true);
      screen.unmount();
    });
  }

  it('a refused key C goes back to its door', async () => {
    const { screen } = await ouvrir(ENREGISTRE({ status: 401, json: { error: 'unauthorized' } }), 'Pagne wax');
    await screen.press(ANNULER);
    await screen.settle();
    expect(screen.shows(ANNULER_ECHEC), 'a refused key said as « pas de réponse »').toBe(false);
    // The key is cleared, so her refund (a key-C fact) no longer files the
    // bag under Incidents: the order's page stays on it as it moves back to
    // the road (BOUTIK-R2 phase 3a), and its door is there.
    expect(screen.shows('En route'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows("Cette clé n'est pas la bonne."), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Ouvrir'), 'no way back to type the key').toBe(true);
    // …and on the list it sits under « En route » (the tab comes before the rows).
    await screen.press('Retour');
    await screen.press('En route', 0);
    expect(screen.shows('Pagne wax')).toBe(true);
    screen.unmount();
  });
});

describe('he retires one article of a bag she refused: the article still on his screen carries « Signaler »', () => {
  it('the bag\'s first article retired, its second offers « Signaler », wired to Shop+ for that order', async () => {
    const revenu = (orderId: string, productName: string) => {
      const l = livre(orderId, productName, SAC);
      return { ...l, fulfillment: { ...l.fulfillment, returnedAt: '2026-12-02T12:00:00.000Z' } };
    };
    const m: Monde = {
      livre: [revenu('c1', 'Pagne wax'), revenu('c2', 'Sac en cuir')],
      lignes: SAC_REFUSE().lignes,
      refus: {
        status: 200,
        json: {
          ok: true, escalated: false, rung: 'first_fault_recorded',
          record: { state: 'allowed', buyerRefusalCount: 1, buyerRiskState: 'watch', requiredDeposit: 0, reason: 'change_of_mind' },
        },
      },
    };
    // The book's retire door, as the real one answers an order back in his
    // hands: it leaves the book, and the next read no longer holds it.
    const retirer: Route = (path, body) => {
      if (path !== '/fulfillment/order/retirer') return null;
      m.livre = m.livre.filter((o) => o['orderId'] !== body?.['orderId']);
      return { status: 200, json: { ok: true, status: 'retire', orderId: String(body?.['orderId']) } };
    };
    const fil = wire([retirer, ...routes(m)]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Incidents');
    await screen.settle();
    await screen.press('Pagne wax');
    await screen.settle();
    expect(screen.canPress(SIGNALER), `the bag offers no « Signaler ». On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.press('Retirer cette commande');
    await screen.press('Oui, retirer');
    await screen.settle();
    expect(fil.calls.filter((c) => c.path === '/fulfillment/order/retirer').map((c) => c.body)).toEqual([{ orderId: 'c1' }]);

    await screen.press('Sac en cuir');
    await screen.settle();
    expect(screen.canPress(SIGNALER), `the bag lost « Signaler » with the article he retired. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press(SIGNALER);
    await screen.press(CHANGE_AVIS);
    await screen.settle();
    expect(fil.calls.filter((c) => c.path.endsWith('/refusal')).map((c) => ({ path: c.path, body: c.body })))
      .toEqual([{ path: '/checkout/dispatch/c2/refusal', body: { reason: 'change_of_mind' } }]);
    expect(screen.shows("C'est noté."), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});
