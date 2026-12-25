import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { carteAvecLieu, confierArrive } from './confier-nav';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — COURSE-REPRISE-1: AN ORDER « EN ROUTE » THAT NO RIDER HAS ═══
 *
 * The supplier's confirmed code writes the handover in the order book, and the
 * order reads « En route ». When the course is then taken back at Séra from
 * anywhere but this console, that handover stays: the order waits « En route »
 * with no rider, its supplier has no box for the next rider's code, and its
 * page had no way to give it to anyone. Its page now says that Séra has no
 * rider for it, with the same act as the riders desk. The founder reaches the
 * next step: the order in « Prêt à livrer », its course created again and a
 * rider to choose.
 *
 * ⚠ CONTRACT-CERTIFIED:
 *   · Séra's door `/ops/course/coursier-absent` acts by order, also with no
 *     live course (sera `services/logistics-service/worker/logistics-do.ts`);
 *     nothing checked is 409 `pickup_not_verified`, a sealed parcel 409
 *     `custody_begun`. `rendu.tsx` refuses any answer Séra's suite never
 *     recorded.
 *   · his book's door `/fulfillment/order/coursier-absent` clears the handover
 *     of every living article of the parcel and names them (boutik-plus
 *     `services/offer-service/test/coursier-absent.e2e.test.ts`, real workerd).
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SANS = "Séra n'a plus de coursier pour cette commande.";
const BOUTON = 'Le coursier ne revient pas';
const CONFIRMER =
  "Faites-le seulement si le colis est encore chez le fournisseur. Sa vérification est annulée, et le prochain coursier reçoit un nouveau code d'enlèvement.";
const RESTE = "Il reste une étape : noter dans votre carnet que le colis n'est pas parti.";
const ECHEC = "Ça n'a pas marché. Réessayez.";
const CHEZ_LUI = 'Le coursier a déjà pris le colis chez le vendeur, la course reste donc avec lui.';
const PORTE = 'Entrez votre clé Séra.';
const ENCOURS = 'Reprise en cours…';
const repris = (ids: string): string =>
  `Course reprise : ${ids}. Elle revient dans « Prêt à livrer », vous pouvez la confier à un autre coursier.`;

const CLE_SERA = 'boutik.coursiers.cle';
const ABSENT = '/ops/course/coursier-absent';
const CARNET = '/fulfillment/order/coursier-absent';
const REMIS_A = '2026-12-24T09:00:00.000Z';
const TOUTES_LES_CLES = { 'boutik.operateur.cle': 'cle-carnet', 'boutik.livraisons.cle': 'cle-c', [CLE_SERA]: 'cle-sera' };

const ligne = (orderId: string, produit: string, remis: boolean, plus: Record<string, unknown> = {}, marques: Record<string, unknown> = {}) => ({
  orderId, productVersionId: `pv-${orderId}`, productName: produit, productPhotoRef: '', offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY', paidAt: '2026-12-24T07:00:00.000Z', zoneTo: 'Ouagadougou', sellerBasePrice: 9_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-24T07:00:01.000Z', ...plus,
  fulfillment: {
    acceptedAt: '2026-12-24T07:10:00.000Z', readyAt: '2026-12-24T07:40:00.000Z',
    ...(remis ? { handedOverAt: REMIS_A } : {}), ...marques,
  },
});
const shop = (orderId: string) => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: '2026-12-24T07:00:00.000Z',
  contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: "À l'échangeur, portail vert" },
  productVersionId: `pv-${orderId}`, zoneTo: 'Ouagadougou', remboursement: null, aVerifier: null,
  refusParAcheteuse: false, colis: null, signalement: null,
});
/** Séra's recorded forms, as rendu-commandes-colis writes them. */
const ISSA = {
  riderId: 'r-1', displayName: 'Issa', phoneAlias: 'alias-issa', certified: true, assignable: true,
  privacyAck: { ackAt: '2026-12-24T07:00:00.000Z', noticeVersion: 'privacy-notice.v1' },
  shift: { status: 'on_shift', startedAt: '2026-12-24T07:00:05.000Z', confirmedBy: 'server' },
};
const FENETRE = { start: '2026-12-24T09:00:00.000Z', end: '2026-12-24T15:00:00.000Z' };
const LIEU = { zone: 'Ouagadougou', landmark: "À l'échangeur, portail vert", directions: '', maskedRelay: '' };
const affectation = (orderId: string) => ({
  ackDeadline: '2026-12-24T08:05:00.000Z', assignedAt: '2026-12-24T08:00:00.000Z', assignmentId: `asg-${orderId}`,
  correlationId: `corr-${orderId}`, dispatcherId: 'fondateur', lease: { riderId: 'r-1', taskId: `task-${orderId}`, version: 1 },
  orderId, riderId: 'r-1', status: 'acknowledged', taskId: `task-${orderId}`,
});

type Sera = 'annule' | 'pickup_not_verified' | 'custody_begun' | 'perdue' | 'cle_refusee';
/** His book's refusal by name, and its sentence. */
const PARTI = "Séra a repris la course. Dans le carnet, le colis a déjà quitté le fournisseur : rien n'y est effacé.";

/**
 * The three services, stateful as the real ones: Séra's act answers in turn;
 * the book lets go of the handover only when its door is asked and answers;
 * the course comes back to the queue when he creates it again.
 */
function monde(init: {
  ordres: readonly string[];
  colis?: boolean;
  /** Orders a rider has on Séra's board. */
  confiees?: readonly string[];
  sera?: readonly Sera[];
  carnet?: readonly ('ok' | 'panne' | 'past_stall')[];
  marques?: Record<string, unknown>;
  tableau?: (n: number) => 'ok' | 'panne';
  commandes?: () => 'ok' | 'panne';
}) {
  const etat = { remis: new Set(init.ordres), confiees: new Set(init.confiees ?? []), admise: false, lectures: 0 };
  const sera = [...(init.sera ?? [])];
  const carnet = [...(init.carnet ?? [])];
  const plus = init.colis === true ? { colis: { packageId: 'pkg-1', orderIds: [...init.ordres] } } : {};
  const routes: Route[] = [
    (p) => (p === '/fulfillment/orders' && init.commandes?.() === 'panne' ? { status: 503, json: {} } : null),
    (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: init.ordres.map((o, i) => ligne(o, `Pagne ${i + 1}`, etat.remis.has(o), plus, init.marques)) } } : null),
    (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [carteAvecLieu('sup-1')] } } : null),
    (p) => (p === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
    (p) => (p.endsWith('/gains') ? { status: 200, json: { ok: true, gains: [] } } : null),
    (p) => (p.endsWith('/dlq') ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
    (p) => (p.endsWith('/dispatch') ? { status: 200, json: { ok: true, orders: init.ordres.map(shop) } } : null),
    (p) => {
      if (p !== '/ops/board') return null;
      etat.lectures += 1;
      if ((init.tableau?.(etat.lectures) ?? 'ok') === 'panne') return { status: 503, json: {} };
      return {
        status: 200,
        json: {
          ok: true,
          board: {
            queued: etat.admise ? [{ taskId: 't-1', orderId: init.ordres[0]!, admittedAt: '2026-12-24T09:30:00.000Z', window: FENETRE, location: LIEU }] : [],
            riders: [ISSA],
            assignments: [...etat.confiees].map(affectation),
            aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {},
          },
        },
      };
    },
    (p, body) => {
      if (p !== ABSENT) return null;
      if (typeof body?.['command_id'] !== 'string' || typeof body?.['orderId'] !== 'string') return { status: 400, json: { ok: false, reason: 'malformed' } };
      const orderId = body['orderId'];
      const r = sera.shift() ?? 'annule';
      if (r === 'perdue') throw new TypeError('Failed to fetch');
      if (r === 'cle_refusee') return { status: 401, json: { error: 'unauthorized' } };
      if (r === 'custody_begun') return { status: 409, json: { ok: false, reason: 'custody_begun', orderIds: [orderId] } };
      if (r === 'pickup_not_verified') return { status: 409, json: { ok: false, reason: 'pickup_not_verified' } };
      return { status: 200, json: { ok: true, status: 'annule', orderIds: [orderId] } };
    },
    (p, body) => {
      if (p !== CARNET) return null;
      if (typeof body?.['orderId'] !== 'string' || Object.keys(body).length !== 1) return { status: 400, json: { ok: false, reason: 'malformed' } };
      const c = carnet.shift() ?? 'ok';
      if (c === 'panne') return { status: 503, json: {} };
      if (c === 'past_stall') return { status: 409, json: { ok: false, reason: 'past_stall' } };
      const rendus = init.colis === true ? [...init.ordres] : [body['orderId']];
      for (const o of rendus) etat.remis.delete(o);
      return { status: 200, json: { ok: true, orderIds: rendus } };
    },
    (p, body) => {
      if (p !== '/ops/task') return null;
      if (typeof body?.['command_id'] !== 'string' || body?.['orderId'] !== init.ordres[0]) return { status: 400, json: { ok: false, reason: 'malformed' } };
      etat.admise = true;
      return { status: 200, json: { ok: true, admitted: true, duplicate: false, taskId: 't-1' } };
    },
    (p, body) => {
      if (p !== '/ops/assign') return null;
      if (typeof body?.['command_id'] !== 'string' || body?.['taskId'] !== 't-1' || body?.['riderId'] !== 'r-1') return { status: 400, json: { ok: false, reason: 'malformed' } };
      etat.admise = false;
      for (const o of init.ordres) etat.confiees.add(o);
      return {
        status: 200,
        json: {
          ok: true, duplicate: false, assignment: { ...affectation(init.ordres[0]!), status: 'active_unacknowledged' },
          lease: { correlationId: 'corr-1', eligibilityCheckedAt: REMIS_A, expiresAt: REMIS_A, grantedAt: REMIS_A, riderId: 'r-1', status: 'active', taskId: 't-1', version: 1 },
        },
      };
    },
  ];
  return { routes, etat };
}

/** His taps: « En route », then the order's row; its own page opens and its later part has come. */
async function pageEnRoute(produit = 'Pagne 1'): Promise<Screen> {
  const s = await mountEcran(<SCommandesReel />);
  await s.settle();
  await s.press('En route', 0); // the tab; every row on the road says it too
  await s.press(`${produit} · Ouagadougou`);
  await confierArrive(s);
  await s.settle();
  return s;
}
async function faire(s: Screen): Promise<void> {
  await s.press(BOUTON);
  await s.press(BOUTON);
  await s.settle();
}
const appels = (w: { calls: readonly { path: string }[] }, chemin: string): number => w.calls.filter((c) => c.path === chemin).length;

describe('COURSE-REPRISE-1 — an order « En route » that Séra has no rider for', () => {
  beforeEach(() => {
    wiredEnv();
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
    storage(TOUTES_LES_CLES);
  });
  afterEach(() => {
    delete (globalThis as { fetch?: unknown }).fetch;
    delete (globalThis as { localStorage?: unknown }).localStorage;
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  });

  it('its page says Séra has no rider for it; the first tap only asks; the second asks Séra then his book, and he reaches the next step: « Prêt à livrer », the course created again, a rider to choose', async () => {
    const m = monde({ ordres: ['ord-seul'] });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    expect(s.shows(SANS), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(BOUTON)).toBe(true);
    expect(s.canPress('Créer la course'), 'it still reads « En route »').toBe(false);

    await s.press(BOUTON);
    expect(s.shows(CONFIRMER), 'the first tap asks').toBe(true);
    expect(appels(w, ABSENT), 'and sends nothing').toBe(0);
    await s.press(BOUTON);
    await s.settle();
    const absent = w.calls.filter((c) => c.path === ABSENT);
    expect(absent.map((c) => c.body?.['orderId'])).toEqual(['ord-seul']);
    expect(absent[0]!.headers['authorization']).toBe('Bearer cle-sera');
    const livre = w.calls.filter((c) => c.path === CARNET);
    expect(livre.map((c) => c.body)).toEqual([{ orderId: 'ord-seul' }]);
    expect(livre[0]!.headers['authorization'], 'his book, on his console key').toBe('Bearer cle-carnet');
    expect(w.calls.findIndex((c) => c.path === ABSENT)).toBeLessThan(w.calls.findIndex((c) => c.path === CARNET));

    await confierArrive(s);
    expect(s.shows(repris('ord-seul')), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(SANS)).toBe(false);
    expect(s.canPress(BOUTON)).toBe(false);
    await s.press('Créer la course');
    await s.settle();
    expect(s.canPress('Confier à Issa'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    // The road goes on: given to Issa, the page names him and the old sentence leaves.
    await s.press('Confier à Issa');
    await s.settle();
    expect(s.shows('En route avec Issa'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Course reprise')).toBe(false);
    expect(s.shows(SANS)).toBe(false);
    s.unmount();
  });

  it('his book refuses by name after Séra\'s yes: the page says that name, and nothing more is offered on it', async () => {
    const m = monde({ ordres: ['ord-parti'], carnet: ['past_stall'] });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    await faire(s);
    expect(s.shows(PARTI), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Course reprise')).toBe(false);
    expect(s.shows(RESTE)).toBe(false);
    expect(s.canPress(BOUTON)).toBe(false);
    expect(s.canPress('Réessayer')).toBe(false);
    expect(appels(w, CARNET)).toBe(1);
    s.unmount();
  });

  it('his book is slow to answer: the page says the course is being taken back, with nothing to tap twice, then that it is done', async () => {
    const m = monde({ ordres: ['ord-lent'] });
    wire(m.routes);
    const reseau = globalThis.fetch;
    let lacher!: () => void;
    const feuVert = new Promise<void>((r) => (lacher = r));
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (new URL(input, 'http://boutik.test').pathname === CARNET) await feuVert;
      return reseau(input, init);
    };
    const s = await pageEnRoute();
    await faire(s);
    expect(s.shows(ENCOURS), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(BOUTON)).toBe(false);
    expect(s.canPress('Réessayer')).toBe(false);
    expect(s.shows('Course reprise')).toBe(false);
    lacher();
    await s.settle();
    await s.settle();
    await confierArrive(s);
    expect(s.shows(repris('ord-lent')), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(ENCOURS)).toBe(false);
    s.unmount();
  });

  it('the course is taken back, and the list cannot be read right after: the page still says it is done, with nothing left to press or to wait for', async () => {
    let carnetMuet = false;
    const m = monde({ ordres: ['ord-fait'], commandes: () => (carnetMuet ? 'panne' : 'ok') });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    carnetMuet = true;
    await faire(s);
    expect(appels(w, CARNET)).toBe(1);
    expect(s.shows(repris('ord-fait')), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(BOUTON)).toBe(false);
    expect(s.shows(SANS)).toBe(false);
    expect(s.shows(ENCOURS)).toBe(false);
    s.unmount();
  });

  it('nothing was checked at the supplier: his book alone still held the parcel as handed over, and it lets go', async () => {
    const m = monde({ ordres: ['ord-code'], sera: ['pickup_not_verified'] });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    await faire(s);
    expect(w.calls.filter((c) => c.path === CARNET).map((c) => c.body)).toEqual([{ orderId: 'ord-code' }]);
    await confierArrive(s);
    expect(s.shows(repris('ord-code')), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress('Créer la course')).toBe(true);
    s.unmount();
  });

  it('a parcel of two articles, opened on the second one: Séra and his book are asked for the parcel, both articles are named and both are « Prêt à livrer »', async () => {
    const m = monde({ ordres: ['ord-c1', 'ord-c2'], colis: true });
    const w = wire(m.routes);
    const s = await pageEnRoute('Pagne 2');
    await faire(s);
    expect(w.calls.filter((c) => c.path === ABSENT).map((c) => c.body?.['orderId']), 'one act for the parcel').toEqual(['ord-c1']);
    expect(w.calls.filter((c) => c.path === CARNET).map((c) => c.body)).toEqual([{ orderId: 'ord-c1' }]);
    await confierArrive(s);
    expect(s.shows('Course reprise'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press('Retour');
    await s.press('Prêt à livrer');
    expect(s.shows('Pagne 1 · Ouagadougou')).toBe(true);
    expect(s.shows('Pagne 2 · Ouagadougou')).toBe(true);
    s.unmount();
  });

  it('never offered: a rider has it; Séra could not be read; no Séra key on this device; the buyer refused it at her door', async () => {
    const cas: readonly { nom: string; m: ReturnType<typeof monde>; cles?: Record<string, string>; dit?: string }[] = [
      { nom: 'a rider has it', m: monde({ ordres: ['ord-x'], confiees: ['ord-x'] }), dit: 'Issa' },
      { nom: 'Séra could not be read', m: monde({ ordres: ['ord-x'], tableau: () => 'panne' }) },
      { nom: 'no Séra key', m: monde({ ordres: ['ord-x'] }), cles: { 'boutik.operateur.cle': 'cle-carnet', 'boutik.livraisons.cle': 'cle-c' } },
      { nom: 'refused at her door', m: monde({ ordres: ['ord-x'], marques: { refuseePorteAt: '2026-12-24T10:00:00.000Z' } }) },
    ];
    for (const c of cas) {
      storage(c.cles ?? TOUTES_LES_CLES);
      wire(c.m.routes);
      const s = await pageEnRoute();
      expect(s.shows('La cliente'), `${c.nom}: the page is open. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
      if (c.dit !== undefined) expect(s.shows(c.dit), c.nom).toBe(true);
      expect(s.shows(SANS), `${c.nom}. On screen: ${JSON.stringify(s.texts())}`).toBe(false);
      expect(s.canPress(BOUTON), c.nom).toBe(false);
      s.unmount();
    }
  });

  it('the rider already sealed the parcel: the page says where it is and what to do, the act leaves, and his book keeps the handover', async () => {
    const m = monde({ ordres: ['ord-pris'], sera: ['custody_begun'] });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    await faire(s);
    expect(s.shows(CHEZ_LUI), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(SANS)).toBe(false);
    expect(s.canPress(BOUTON)).toBe(false);
    expect(appels(w, CARNET)).toBe(0);
    s.unmount();
  });

  it('another rider got it while the page was open: Séra\'s board is read before the act, nothing is sent, and the page names that rider', async () => {
    const m = monde({ ordres: ['ord-pris'] });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    m.etat.confiees.add('ord-pris');
    await faire(s);
    expect(appels(w, ABSENT), 'the new rider\'s own check is never cancelled').toBe(0);
    expect(appels(w, CARNET), 'nor his handover').toBe(0);
    expect(s.shows('En route avec Issa'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(SANS)).toBe(false);
    expect(s.canPress(BOUTON)).toBe(false);
    s.unmount();
  });

  it('another rider got it, and the page could not read Séra again right after: nothing was sent, and the act is still there to press', async () => {
    let lectures = 0;
    const m = monde({ ordres: ['ord-pris'], tableau: () => (++lectures === 3 ? 'panne' : 'ok') });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    m.etat.confiees.add('ord-pris');
    await faire(s);
    expect(lectures, 'the page read Séra again').toBe(3);
    expect(appels(w, ABSENT)).toBe(0);
    expect(s.canPress(BOUTON), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    s.unmount();
  });

  it('Séra cannot be read at the act: nothing is sent, it says so, and the retry goes through', async () => {
    let muette = false;
    const m = monde({ ordres: ['ord-muet'], tableau: () => (muette ? 'panne' : 'ok') });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    muette = true;
    await faire(s);
    expect(s.shows(ECHEC), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(appels(w, ABSENT)).toBe(0);
    expect(appels(w, CARNET)).toBe(0);
    muette = false;
    await faire(s);
    await confierArrive(s);
    expect(s.shows(repris('ord-muet')), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    s.unmount();
  });

  it('Séra\'s answer is lost: it says so, and the retry is the same act, so Séra never cancels twice', async () => {
    const m = monde({ ordres: ['ord-perdu'], sera: ['perdue', 'annule'] });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    await faire(s);
    expect(s.shows(ECHEC), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(appels(w, CARNET), 'Séra has not said yes').toBe(0);
    await faire(s);
    const ids = w.calls.filter((c) => c.path === ABSENT).map((c) => c.body?.['command_id']);
    expect(ids).toHaveLength(2);
    expect(ids[1], 'the same act again').toBe(ids[0]);
    await confierArrive(s);
    expect(s.shows(repris('ord-perdu')), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    s.unmount();
  });

  it('Séra said yes and his book did not answer: what is left is said, « Réessayer » asks his book alone, then the order is « Prêt à livrer »', async () => {
    const m = monde({ ordres: ['ord-livre'], carnet: ['panne', 'ok'] });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    await faire(s);
    expect(s.shows(RESTE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Course reprise')).toBe(false);
    expect(s.canPress(BOUTON), 'Séra is not asked again').toBe(false);
    await s.press('Réessayer');
    await s.settle();
    expect(appels(w, ABSENT)).toBe(1);
    expect(appels(w, CARNET)).toBe(2);
    await confierArrive(s);
    expect(s.shows(repris('ord-livre')), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress('Créer la course')).toBe(true);
    s.unmount();
  });

  it('Séra refuses the key at the act: the page asks for it there, nothing is cleared, and with the right key the act goes through', async () => {
    const m = monde({ ordres: ['ord-cle'], sera: ['cle_refusee', 'annule'] });
    const w = wire(m.routes);
    const s = await pageEnRoute();
    await faire(s);
    expect(s.shows(PORTE), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Cette clé ne fonctionne pas.'), 'and why').toBe(true);
    expect((globalThis as unknown as { localStorage: Storage }).localStorage.getItem(CLE_SERA), 'the refused key is forgotten').toBeNull();
    expect(appels(w, CARNET)).toBe(0);
    await s.type('cle-sera-neuve', 'Collez la clé');
    await s.press('Ouvrir');
    await s.settle();
    expect(s.shows('Cette clé ne fonctionne pas.')).toBe(false);
    await faire(s);
    expect(w.calls.filter((c) => c.path === ABSENT).at(-1)!.headers['authorization']).toBe('Bearer cle-sera-neuve');
    await confierArrive(s);
    expect(s.shows(repris('ord-cle')), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    s.unmount();
  });
});
