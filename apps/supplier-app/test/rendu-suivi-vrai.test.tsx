import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Linking } from './doubles/react-native';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { carteAvecLieu, confierArrive } from './confier-nav';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — SUIVI-VRAI-1: AN ORDER SAYS WHERE IT REALLY IS ═══
 *
 * The moment he gave an order to a rider it read « En route », its page « En
 * route avec Issa », while nobody had answered and the parcel had not left the
 * supplier. A course nobody answered came back to « Prêt à livrer » by itself,
 * and nothing had said it might. On the page that tells him to call the
 * supplier, the rider or the buyer there was no number to call; a sale without
 * a name showed its technical product number; a parcel back at its supplier
 * still counted its waiting time; and « La cliente sera remboursée. » stayed
 * after the refund was confirmed.
 *
 * ⚠ CONTRACT-CERTIFIED: Séra's board in the forms its own suite records
 * (`rendu.tsx` refuses any other). An offered course is
 * `active_unacknowledged` with the end of the rider's five minutes in
 * `ackDeadline`; `acknowledged` is his yes; a course whose parcel nobody holds
 * has a « ramassage » stop in its rider's manifest, and custody's word on the
 * order beside it: `ailleurs` (another holder), `coursier` (this rider) or
 * `inconnue` (custody has not said). A parcel this rider takes back has a
 * « retour » stop and no other. Another rider, with his own number and course,
 * stands first on the board. The refund's four states are Shop+'s own
 * (`order-do.ts` remboursementPourOperateur).
 *
 * The book's `refuseePorteAt` is written for every course that failed at the
 * door — she refused, was not there, could not be found — and says no reason:
 * the console never says she refused.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const O = 'ord-quote-8ef5bb44-41fd-4f73-b751-92db27a7f877';
const APPELE = '+226 70 11 22 33';
const T = '2026-12-24T08:00:00.000Z';

const PROPOSEE = 'Proposée au coursier';
const RAMASSAGE = 'Ramassage à venir';
const ATTENTE = "En attente d'un coursier";
const EN_ROUTE_AVEC = 'En route avec Issa';
const OFFRE =
  'Proposée à Issa. Sa réponse est attendue avant 8 h 05, heure de Ouagadougou. Sans réponse, la commande revient dans « Prêt à livrer ».';
const ACCEPTEE = 'Issa a accepté la course. Le colis est encore chez le fournisseur.';
const REVENU_PORTE = "La cliente n'a pas reçu le colis. Il est revenu chez le fournisseur.";
const REVENU = 'Le colis est revenu chez le fournisseur.';
const REVIENT = "La cliente n'a pas reçu le colis. Séra le ramène au fournisseur.";
const PILULE_RETOUR = 'Revient au fournisseur';
/** Any word that says the parcel is not hers, or comes back. */
const PAS_RECU = /pas reçu|refusé à la porte|ramène|revenu chez|Revient au/;
const NOTER = 'Noter : j’ai appelé';
const PAS_DE_NUMERO = 'Pas de numéro pour ce fournisseur. Ajoutez-le ci-dessous.';

type Marques = Record<string, string>;
type Remb = { etat: 'en_cours' | 'fait' | 'rien' } | { etat: 'bloque'; raison: string } | null;

const PRETE: Marques = { acceptedAt: '2026-12-24T07:10:00.000Z', readyAt: '2026-12-24T07:40:00.000Z' };

const ligne = (marques: Marques, nom: string) => ({
  orderId: O, productVersionId: 'pv-7c1e90aa', productName: nom, productPhotoRef: '', offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY', paidAt: '2026-12-24T07:00:00.000Z', zoneTo: 'Zogona', sellerBasePrice: 9_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-24T07:00:01.000Z', fulfillment: marques,
});
const chezShop = (remboursement: Remb, phone: string) => ({
  ok: true, exists: true, orderId: O, createdAt: '2026-12-24T07:00:00.000Z',
  // Once she is refunded her number is no longer given.
  ...(remboursement?.etat === 'fait'
    ? { state: 'refunded', contact: null, contactMasque: true }
    : { state: 'confirmed', contact: { phone, quartier: 'Zogona', repere: "À l'échangeur, portail vert" } }),
  productVersionId: 'pv-7c1e90aa', zoneTo: 'Zogona', remboursement,
  // A refund the provider refused always carries its alert, and names its parcel.
  ...(remboursement?.etat === 'bloque'
    ? { aVerifier: { coupees: 0, elements: [{ classe: 'provider_refused_refund', le: T }] }, colis: { packageId: 'pkg-1', orderIds: [O] } }
    : { aVerifier: null, colis: null }),
  refusParAcheteuse: false, signalement: null,
});
const vendue = {
  ok: true, exists: true, orderId: O, state: 'confirmed', createdAt: '2026-12-24T07:00:00.000Z', productVersionId: 'pv-7c1e90aa', zoneTo: 'Zogona',
  split: {
    sellerBasePrice: 9_000, sellerFundedCommission: 0, resellerMarkup: 3_000, deliveryFee: 1_000, productSubtotal: 12_000, buyerTotal: 13_000,
    sellerPlatformFee: 0, sellerNet: 9_000, resellerPlatformFee: 0, resellerNet: 3_000,
  },
  livree: true, obligations: [],
};
const issa = (phoneAlias: string) => ({
  riderId: 'r-1', displayName: 'Issa', phoneAlias, certified: true, assignable: false,
  privacyAck: { ackAt: '2026-12-24T07:00:00.000Z', noticeVersion: 'privacy-notice.v1' },
  shift: { status: 'on_shift', startedAt: '2026-12-24T07:00:05.000Z', confirmedBy: 'server' },
});
/** Another rider on another order, before Issa everywhere on the board. */
const AUTRE = 'ord-quote-1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const moussa = { ...issa('+226 76 99 88 77'), riderId: 'r-9', displayName: 'Moussa' };
const affectation = (status: string, ackDeadline = '2026-12-24T08:05:00.000Z', n = '1', orderId = O) => ({
  ackDeadline, assignedAt: T, assignmentId: `asg-${n}`, correlationId: `corr-${n}`, dispatcherId: 'fondateur',
  lease: { riderId: `r-${n}`, taskId: `t-${n}`, version: 1 }, orderId, riderId: `r-${n}`, status, taskId: `t-${n}`,
});
type Garde = 'ailleurs' | 'coursier' | 'retour' | 'inconnue';
/** A rider's manifest as Séra derives it, by custody's word on the order he has. */
const manifeste = (garde: Garde, n = '1', orderId = O) => {
  const arret = (kind: string) => ({ stopId: `${kind}-asg-${n}`, kind, assignmentId: `asg-${n}`, taskId: `t-${n}`, orderId });
  const enMain = garde === 'coursier' || garde === 'retour';
  const stops = garde === 'retour' ? [arret('retour')] : enMain ? [arret('livraison')] : [arret('ramassage'), arret('livraison')];
  return {
    [`r-${n}`]: {
      id: `man-r-${n}`, riderId: `r-${n}`, version: 1, orderedStops: stops.map((s) => s.stopId),
      custodyInventory: enMain ? [`pkg-${n}`] : [], status: 'active', stops, currentStop: stops[0]!,
      custodyReadings: [{ orderId, reading: enMain ? 'coursier' : garde, asOf: garde === 'inconnue' ? null : T }],
    },
  };
};
const FENETRE = { start: '2026-12-24T09:00:00.000Z', end: '2026-12-24T15:00:00.000Z' };
const LIEU = { zone: 'Zogona', landmark: "À l'échangeur, portail vert", directions: '', maskedRelay: '' };

function monde(init: {
  marques?: Marques;
  nom?: string;
  /** Shop+ says it was delivered (her code was accepted), whatever the book holds yet. */
  livree?: boolean;
  /** Séra's course on this order: none, waiting in the queue, or with Issa. */
  course?: 'file' | { status: string; garde: Garde; avant?: string };
  remboursement?: Remb;
  /** Shop+ gives no answer to his read of her orders. */
  shopMuet?: boolean;
  telFournisseur?: string;
  telCoursier?: string;
  telCliente?: string;
  carte?: boolean;
}): Route[] {
  const c = init.course;
  return [
    (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [ligne(init.marques ?? PRETE, init.nom ?? 'Pagne wax')] } } : null),
    (p) => (p === '/fulfillment/supplier-contacts'
      ? { status: 200, json: { ok: true, contacts: init.carte === false ? [] : [{ ...carteAvecLieu('sup-1'), name: 'Awa Tissus', phone: init.telFournisseur ?? '70 44 55 66' }] } }
      : null),
    (p) => (p === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
    (p) => (p.endsWith('/gains') ? { status: 200, json: { ok: true, gains: init.livree === true ? [vendue] : [] } } : null),
    (p) => (p.endsWith('/dlq') ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
    (p) => (!p.endsWith('/dispatch') ? null
      : init.shopMuet === true ? { status: 503, json: { error: 'unavailable' } }
      : { status: 200, json: { ok: true, orders: [chezShop(init.remboursement ?? null, init.telCliente ?? '70000000')] } }),
    (p) => (p !== '/ops/board' ? null : {
      status: 200,
      json: {
        ok: true,
        board: {
          queued: c === 'file' ? [{ taskId: 't-1', orderId: O, admittedAt: T, window: FENETRE, location: LIEU }] : [],
          riders: [moussa, issa(init.telCoursier ?? APPELE)],
          assignments: [affectation('acknowledged', undefined, '9', AUTRE), ...(typeof c === 'object' ? [affectation(c.status, c.avant)] : [])],
          aReprogrammer: [], enDeuxiemePassage: [],
          manifestes: { ...manifeste('coursier', '9', AUTRE), ...(typeof c === 'object' ? manifeste(c.garde) : {}) },
          finDeService: {}, colisEnCourse: {},
        },
      },
    }),
  ];
}

async function liste(init: Parameters<typeof monde>[0]): Promise<Screen> {
  wire(monde(init));
  const s = await mountEcran(<SCommandesReel />);
  await s.settle();
  return s;
}
/** His tap on the order's row; its own page opens and its later part has come. */
async function page(s: Screen, rangee = 'Pagne wax · Zogona'): Promise<void> {
  await s.press(rangee);
  await confierArrive(s);
  await s.settle();
}
const ecran = (s: Screen): string => `On screen: ${JSON.stringify(s.texts())}`;
/** How many times these exact words are on the screen (a tab may say them once too). */
const fois = (s: Screen, mots: string): number => s.texts().filter((x) => x === mots).length;

describe('SUIVI-VRAI-1 — an order says where it really is', () => {
  beforeEach(() => {
    wiredEnv();
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
    storage({ 'boutik.operateur.cle': 'cle-carnet', 'boutik.livraisons.cle': 'cle-c', 'boutik.coursiers.cle': 'cle-sera' });
    Linking.opened.length = 0;
  });
  afterEach(() => {
    delete (globalThis as { fetch?: unknown }).fetch;
    delete (globalThis as { localStorage?: unknown }).localStorage;
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  });

  describe('a course the rider has not answered', () => {
    it('the row and the page say it is offered, until when, and what happens without an answer', async () => {
      const s = await liste({ course: { status: 'active_unacknowledged', garde: 'ailleurs' } });
      expect(s.shows(PROPOSEE), ecran(s)).toBe(true);
      expect(fois(s, 'En route'), 'only the tab says « En route »').toBe(1);
      await page(s);
      expect(s.shows(PROPOSEE), ecran(s)).toBe(true);
      expect(s.shows(OFFRE), ecran(s)).toBe(true);
      expect(s.shows('En route avec'), 'nobody has it on the road').toBe(false);
      s.unmount();
    });

    it('an end Séra did not say, or one nobody can read, is not invented: the page says to whom, and what happens without an answer', async () => {
      const s = await liste({ course: { status: 'active_unacknowledged', garde: 'ailleurs', avant: 'bientôt' } });
      await page(s);
      expect(s.shows('Proposée à Issa.'), ecran(s)).toBe(true);
      expect(s.shows('Sans réponse, la commande revient dans « Prêt à livrer ».')).toBe(true);
      expect(s.shows('attendue avant')).toBe(false);
      s.unmount();
    });
  });

  it('accepted, the parcel still at its supplier: « Ramassage à venir », and the page says where the parcel is', async () => {
    const s = await liste({ course: { status: 'acknowledged', garde: 'ailleurs' } });
    expect(s.shows(RAMASSAGE), ecran(s)).toBe(true);
    expect(fois(s, 'En route')).toBe(1);
    await page(s);
    expect(s.shows(RAMASSAGE)).toBe(true);
    expect(s.shows(ACCEPTEE), ecran(s)).toBe(true);
    expect(s.shows('En route avec')).toBe(false);
    s.unmount();
  });

  it('control — the rider holds the parcel, or custody has not said who does: « En route », as before, never a guess', async () => {
    for (const garde of ['coursier', 'inconnue'] as const) {
      const s = await liste({ course: { status: 'acknowledged', garde } });
      expect(fois(s, 'En route'), `${garde}: the tab and the row`).toBe(2);
      expect(s.shows(RAMASSAGE), garde).toBe(false);
      await page(s);
      expect(s.shows(EN_ROUTE_AVEC), ecran(s)).toBe(true);
      expect(s.shows('encore chez le fournisseur'), garde).toBe(false);
      s.unmount();
    }
  });

  it("control — the supplier confirmed the rider's code: his own book says the parcel left, whatever Séra's board still shows", async () => {
    const s = await liste({
      marques: { ...PRETE, handedOverAt: '2026-12-24T08:20:00.000Z' },
      course: { status: 'acknowledged', garde: 'ailleurs' },
    });
    expect(fois(s, 'En route')).toBe(2);
    expect(s.shows(RAMASSAGE)).toBe(false);
    await page(s);
    expect(s.shows(EN_ROUTE_AVEC), ecran(s)).toBe(true);
    s.unmount();
  });

  it('a ready order whose course waits for a rider says so; one with no course yet stays « Prête »', async () => {
    const s = await liste({ course: 'file' });
    expect(s.shows(ATTENTE), ecran(s)).toBe(true);
    expect(fois(s, 'Prête'), 'the pill, not the day it was ready').toBe(0);
    await page(s);
    expect(s.shows(ATTENTE)).toBe(true);
    s.unmount();

    const sans = await liste({});
    expect(fois(sans, 'Prête'), ecran(sans)).toBe(1);
    expect(sans.shows(ATTENTE)).toBe(false);
    sans.unmount();
  });

  describe('the numbers to call are where he needs them', () => {
    it('on a course under way: the rider, the supplier and the buyer, each dialled as his phone dials', async () => {
      const s = await liste({ course: { status: 'acknowledged', garde: 'coursier' } });
      await page(s);
      await s.press('Appeler Issa');
      await s.press('Appeler Awa Tissus');
      await s.press('Appeler la cliente');
      expect(Linking.opened).toEqual(['tel:+22670112233', 'tel:70445566', 'tel:70000000']);
      s.unmount();
    });

    it('on a ready order: the supplier and the buyer; no rider has it, so none is offered', async () => {
      const s = await liste({});
      await page(s);
      await s.press('Appeler Awa Tissus');
      await s.press('Appeler la cliente');
      expect(Linking.opened).toEqual(['tel:70445566', 'tel:70000000']);
      expect(s.canPress('Appeler Issa')).toBe(false);
      s.unmount();
    });

    it('a text that is not one number offers no call: the button would dial nothing', async () => {
      const s = await liste({
        course: { status: 'acknowledged', garde: 'coursier' }, telCoursier: 'demander à Séra', telFournisseur: '70 11 22 33 / 76 44 55 66', telCliente: '70 00 / 71',
      });
      await page(s);
      expect(s.canPress('Appeler Issa'), ecran(s)).toBe(false);
      expect(s.canPress('Appeler Awa Tissus')).toBe(false);
      expect(s.canPress('Appeler la cliente')).toBe(false);
      s.unmount();
    });

    it('an order waiting on its supplier, whose card holds a text that is not one number: no call, why, and the field to correct it', async () => {
      for (const telFournisseur of ['70 11 22 33 / 76 44 55 66', 'demander Awa']) {
        const s = await liste({ marques: {}, telFournisseur });
        await page(s);
        expect(s.canPress('Appeler Awa Tissus'), ecran(s)).toBe(false);
        expect(s.shows('Ce numéro ne peut pas être appelé. Écrivez un seul numéro, sans autre mot, ci-dessous.'), ecran(s)).toBe(true);
        expect(s.shows(PAS_DE_NUMERO), 'he did write something').toBe(false);
        await s.type('70 44 55 66', 'Numéro de téléphone');
        expect(s.canPress('Enregistrer la fiche')).toBe(true);
        s.unmount();
      }
    });

    it('control — a card with no number at all still says so, and one with the country code is dialled whole', async () => {
      const sans = await liste({ marques: {}, telFournisseur: '' });
      await page(sans);
      expect(sans.shows(PAS_DE_NUMERO), ecran(sans)).toBe(true);
      sans.unmount();
      const avec = await liste({ marques: {}, telFournisseur: '226 70 44 55 66' });
      await page(avec);
      await avec.press('Appeler Awa Tissus');
      expect(Linking.opened).toEqual(['tel:+22670445566']);
      expect(avec.shows('Fiche du fournisseur'), 'nothing to correct').toBe(false);
      avec.unmount();
    });

    it('a delivered order: the parcel left its supplier for good, so no call to them is offered', async () => {
      const s = await liste({ marques: { ...PRETE, handedOverAt: '2026-12-24T08:20:00.000Z', deliveredAt: '2026-12-24T09:20:00.000Z' }, livree: true });
      await page(s);
      expect(s.canPress('Appeler la cliente'), ecran(s)).toBe(true);
      expect(s.canPress('Appeler Awa Tissus')).toBe(false);
      s.unmount();
    });

    it('an order still with its supplier keeps its one call to the supplier, and gains the buyer’s', async () => {
      const s = await liste({ marques: {} });
      await page(s);
      expect(fois(s, 'Appeler Awa Tissus'), ecran(s)).toBe(1);
      await s.press('Appeler la cliente');
      expect(Linking.opened).toEqual(['tel:70000000']);
      s.unmount();
    });
  });

  it('a sale recorded without a name shows its quartier, never its technical number', async () => {
    const s = await liste({ nom: '' });
    expect(s.shows('Zogona'), ecran(s)).toBe(true);
    expect(s.shows('pv-7c1e90aa')).toBe(false);
    await page(s, 'Zogona');
    expect(s.shows('Zogona')).toBe(true);
    expect(s.shows('pv-7c1e90aa'), ecran(s)).toBe(false);
    s.unmount();
  });

  describe('an order that has ended says how, and waits for no one', () => {
    const REMISE: Marques = { ...PRETE, handedOverAt: '2026-12-24T08:20:00.000Z' };
    const incidents = async (init: Parameters<typeof monde>[0]): Promise<Screen> => {
      const s = await liste(init);
      await s.press('Incidents');
      return s;
    };

    it('not received, and back at its supplier: both facts, never a refusal nobody wrote, no waiting time, no call to note', async () => {
      const s = await incidents({
        marques: { ...REMISE, refuseePorteAt: '2026-12-24T10:00:00.000Z', returnedAt: '2026-12-24T11:00:00.000Z' },
        remboursement: null,
      });
      expect(s.shows(REVENU_PORTE), ecran(s)).toBe(true);
      await page(s);
      expect(s.shows(REVENU_PORTE), ecran(s)).toBe(true);
      expect(s.shows('En attente depuis')).toBe(false);
      expect(s.canPress(NOTER)).toBe(false);
      s.unmount();
    });

    it('back at its supplier with no word from the door: that alone is said', async () => {
      const s = await incidents({ marques: { ...REMISE, returnedAt: '2026-12-24T11:00:00.000Z' } });
      expect(fois(s, REVENU), ecran(s)).toBe(1);
      expect(s.shows('pas reçu')).toBe(false);
      await page(s);
      expect(s.shows('En attente depuis')).toBe(false);
      expect(s.canPress(NOTER)).toBe(false);
      s.unmount();
    });

    it('still on its way back: said once on its page, and on its row', async () => {
      const s = await liste({ marques: { ...REMISE, refuseePorteAt: '2026-12-24T10:00:00.000Z' }, course: { status: 'acknowledged', garde: 'coursier' } });
      expect(fois(s, REVIENT), ecran(s)).toBe(1);
      await page(s);
      expect(fois(s, REVIENT), ecran(s)).toBe(1);
      expect(s.shows('En route avec'), 'and never, beside it, that it is on its way to her').toBe(false);
      expect(s.canPress('Appeler Issa'), 'he still has the parcel').toBe(true);
      s.unmount();
    });

    it('sent back by him, before his book hears of it: Séra’s round already says it comes back, and so do the row and the page', async () => {
      const s = await liste({ marques: REMISE, course: { status: 'acknowledged', garde: 'retour' } });
      expect(s.shows(PILULE_RETOUR), ecran(s)).toBe(true);
      expect(fois(s, 'En route'), 'the tab alone').toBe(1);
      expect(fois(s, REVIENT), ecran(s)).toBe(1);
      await page(s);
      expect(s.shows(PILULE_RETOUR), ecran(s)).toBe(true);
      expect(fois(s, REVIENT), ecran(s)).toBe(1);
      expect(s.shows('En route avec')).toBe(false);
      await s.press('Appeler Issa');
      expect(Linking.opened).toEqual([`tel:${APPELE.replace(/ /g, '')}`]);
      s.unmount();
    });

    it('its refund already under way, the parcel still with its rider: « Incidents » offers the call to that rider, and to the supplier', async () => {
      const s = await incidents({
        marques: { ...REMISE, refuseePorteAt: '2026-12-24T10:00:00.000Z' }, remboursement: { etat: 'en_cours' },
        course: { status: 'acknowledged', garde: 'retour' },
      });
      await page(s);
      expect(fois(s, REVIENT), ecran(s)).toBe(1);
      await s.press('Appeler Issa');
      await s.press('Appeler Awa Tissus');
      expect(Linking.opened).toEqual([`tel:${APPELE.replace(/ /g, '')}`, 'tel:70445566']);
      s.unmount();
    });

    it('failed at the door, then delivered after all: nothing still says it is coming back, in his book’s words or in Shop+’s', async () => {
      const porte = { ...REMISE, refuseePorteAt: '2026-12-24T10:00:00.000Z' };
      for (const init of [{ marques: { ...porte, deliveredAt: '2026-12-24T10:20:00.000Z' } }, { marques: porte, livree: true }]) {
        const s = await liste(init);
        expect(fois(s, 'Livrée'), ecran(s)).toBe(1);
        expect(s.texts().filter((x) => PAS_RECU.test(x)), ecran(s)).toEqual([]);
        await page(s);
        expect(s.texts().filter((x) => PAS_RECU.test(x)), ecran(s)).toEqual([]);
        s.unmount();
      }
    });

    it('delivered after all, then refunded: it sits in « Incidents », and nothing there says it is coming back', async () => {
      const s = await incidents({
        marques: { ...REMISE, refuseePorteAt: '2026-12-24T10:00:00.000Z', deliveredAt: '2026-12-24T10:20:00.000Z' },
        remboursement: { etat: 'en_cours' },
      });
      expect(s.shows('Remboursement en cours'), ecran(s)).toBe(true);
      expect(s.texts().filter((x) => PAS_RECU.test(x)), ecran(s)).toEqual([]);
      await page(s);
      expect(s.texts().filter((x) => PAS_RECU.test(x)), ecran(s)).toEqual([]);
      s.unmount();
    });

    it('cancelled by him after a rider sealed the parcel: the page says where the parcel is, and offers that rider’s number while he has it', async () => {
      const annulee: Marques = { ...PRETE, refusedAt: '2026-12-24T08:30:00.000Z', refusPar: 'fondateur' };
      const debut = 'Vous avez annulé cette commande. La cliente sera remboursée.';
      const cas: readonly [string, Marques, Garde | null, string, boolean][] = [
        ['the rider still has it', annulee, 'coursier', `${debut} Un coursier a encore le colis.`, true],
        ['on its way back', annulee, 'retour', `${debut} Séra ramène le colis au fournisseur.`, true],
        ['back', { ...annulee, returnedAt: '2026-12-24T11:00:00.000Z' }, null, `${debut} Le colis est revenu chez le fournisseur.`, false],
        ['it never left its supplier', annulee, 'ailleurs', debut, true],
        ['custody has not said', annulee, 'inconnue', debut, true],
        ['no rider has it', annulee, null, debut, false],
      ];
      for (const [quoi, marques, garde, phrase, appel] of cas) {
        const s = await incidents({ marques, remboursement: { etat: 'en_cours' }, ...(garde === null ? {} : { course: { status: 'acknowledged', garde } }) });
        expect(fois(s, phrase), `${quoi} — ${ecran(s)}`).toBe(1);
        await page(s);
        expect(fois(s, phrase), `${quoi} — ${ecran(s)}`).toBe(1);
        expect(s.canPress('Appeler Issa'), quoi).toBe(appel);
        s.unmount();
      }
    });

    it('an order refunded while it was ready no longer counts its waiting time nor asks to note a call', async () => {
      const s = await incidents({ remboursement: { etat: 'en_cours' } });
      await page(s);
      expect(s.shows('En attente depuis'), ecran(s)).toBe(false);
      expect(s.canPress(NOTER)).toBe(false);
      s.unmount();
    });

    it('control — an order still waiting on its supplier counts its time and offers to note the call', async () => {
      const s = await liste({ marques: {} });
      await page(s);
      expect(s.shows('En attente depuis'), ecran(s)).toBe(true);
      expect(s.canPress(NOTER)).toBe(true);
      s.unmount();
    });
  });

  describe('the refund is said as it stands today', () => {
    const ANNULEE: Marques = { ...PRETE, refusedAt: '2026-12-24T07:50:00.000Z', refusPar: 'fondateur' };
    const RAMASSAGE_REFUSE: Marques = { ...PRETE, pickupRefusedAt: '2026-12-24T08:30:00.000Z' };
    const PERDUE: Marques = { ...PRETE, handedOverAt: '2026-12-24T08:20:00.000Z', lostAt: '2026-12-24T10:00:00.000Z' };
    const cas: readonly [string, Marques, string][] = [
      ['he cancelled it', ANNULEE, 'Vous avez annulé cette commande.'],
      ['the rider did not take it', RAMASSAGE_REFUSE, "Le coursier n'a pas pris le colis. La commande est annulée."],
      ['Séra lost it', PERDUE, 'Séra a déclaré ce colis perdu.'],
    ];
    for (const [quoi, marques, debut] of cas) {
      it(`${quoi}, and Shop+ could not be read: nothing is said of her refund`, async () => {
        for (const cles of [{ 'boutik.livraisons.cle': 'cle-c' }, {}]) {
          storage({ 'boutik.operateur.cle': 'cle-carnet', 'boutik.coursiers.cle': 'cle-sera', ...cles });
          const s = await liste({ marques, shopMuet: true });
          await s.press('Incidents');
          expect(fois(s, debut), `${JSON.stringify(cles)} — ${ecran(s)}`).toBe(1);
          await page(s);
          expect(fois(s, debut), `${JSON.stringify(cles)} — ${ecran(s)}`).toBe(1);
          expect(s.texts().filter((x) => /La cliente (sera|est) remboursée/.test(x)), ecran(s)).toEqual([]);
          s.unmount();
        }
      });

      it(`${quoi}: « sera » until Shop+ confirms it, « est » once done, nothing when nothing was paid`, async () => {
        const suites: readonly [Remb, string][] = [
          [null, `${debut} La cliente sera remboursée.`],
          [{ etat: 'en_cours' }, `${debut} La cliente sera remboursée.`],
          [{ etat: 'fait' }, `${debut} La cliente est remboursée.`],
          [{ etat: 'rien' }, debut],
        ];
        for (const [remboursement, phrase] of suites) {
          const s = await liste({ marques, remboursement });
          await s.press('Incidents');
          expect(fois(s, phrase), `${JSON.stringify(remboursement)} — ${ecran(s)}`).toBe(1);
          await page(s);
          expect(fois(s, phrase), `${JSON.stringify(remboursement)} — ${ecran(s)}`).toBe(1);
          s.unmount();
        }
      });
    }

    it('blocked: why, first, and never « sera remboursée »', async () => {
      const s = await liste({ marques: ANNULEE, remboursement: { etat: 'bloque', raison: 'refus_du_prestataire' } });
      await s.press('Incidents');
      expect(s.shows('Le service de paiement a refusé de rembourser la cliente.'), ecran(s)).toBe(true);
      expect(s.shows('sera remboursée')).toBe(false);
      s.unmount();
    });
  });
});
