import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  attendFournisseur,
  attenteDepuis,
  chercherCommandes,
  courseCommande,
  nomFournisseur,
  ongletsCommandes,
  phraseCourse,
  pilluleCommande,
  produitEtZone,
  raisonBlocage,
  raisonHorsCarnet,
  referenceCourte,
  segmenter,
  stadesParCommande,
  tonAttente,
  type CourseCommande,
} from '../src/commandes/view';
import { httpSeraDispatch, type BoardSera } from '../src/commandes/sera-service';
import { courseRows } from '../src/coursiers/service';
import type { LivraisonRow } from '../src/operations/dispatch-service';
import type { PaidOrderRow } from '../src/operations/service';

/**
 * RB-1 — the Commandes tab's pure decisions (founder direction 2026-08-08).
 */

const T0 = Date.parse('2026-08-08T12:00:00.000Z');

const order = (orderId: string, over: Partial<PaidOrderRow> = {}): PaidOrderRow => ({
  orderId,
  productVersionId: 'pv-1',
  productName: 'Bazin riche',
  productPhotoRef: '',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  paidAt: '2026-08-08T10:00:00.000Z',
  zoneTo: 'Gounghin, Ouagadougou',
  sellerBasePrice: 8_000,
  supplierId: 'supplier-a',
  supplierResolved: true,
  registeredAt: '2026-08-08T10:00:00.000Z',
  ...over,
});

describe('BOUTIK-FLOW — the five segments are a PARTITION of the whole road, incidents first', () => {
  const paid = order('ord-1');
  const ready = order('ord-2', { fulfillment: { readyAt: '2026-08-08T11:00:00.000Z' } });
  const claimedReady = order('ord-3', { fulfillment: { readyAt: '2026-08-08T11:00:00.000Z' } });
  const relayed = order('ord-4', { fulfillment: { readyAt: '2026-08-08T11:00:00.000Z' } });
  const delivered = order('ord-5', { fulfillment: { readyAt: '2026-08-08T11:00:00.000Z' } });

  it('paid → à traiter · ready → prêt à livrer · relayed → en route · delivered → terminées · claimed → incidents', () => {
    const s = segmenter(
      [paid, ready, claimedReady, relayed, delivered],
      new Set(['ord-3']),
      new Set(['ord-4']),
      new Set(['ord-5']),
    );
    expect(s.a_traiter.map((o) => o.orderId)).toEqual(['ord-1']);
    expect(s.pret.map((o) => o.orderId)).toEqual(['ord-2']);
    expect(s.en_route.map((o) => o.orderId)).toEqual(['ord-4']);
    expect(s.terminees.map((o) => o.orderId)).toEqual(['ord-5']);
    // A contested order must NEVER read as settled work — incidents wins.
    expect(s.incidents.map((o) => o.orderId)).toEqual(['ord-3']);
  });

  it('precedence holds on one order wearing every hat: claimed > delivered > en route > prêt', () => {
    const all = order('ord-all', { fulfillment: { readyAt: '2026-08-08T11:00:00.000Z' } });
    const claimed = segmenter([all], new Set(['ord-all']), new Set(['ord-all']), new Set(['ord-all']));
    expect(claimed.incidents.length).toBe(1);
    const done = segmenter([all], new Set(), new Set(['ord-all']), new Set(['ord-all']));
    expect(done.terminees.length).toBe(1);
    const carried = segmenter([all], new Set(), new Set(['ord-all']), new Set());
    expect(carried.en_route.length).toBe(1);
  });

  it('every order lands in exactly one segment; empty road facts degrade toward prêt, never invent', () => {
    const s = segmenter([paid, ready, claimedReady, relayed, delivered], new Set(['ord-3']), new Set(), new Set());
    expect(s.a_traiter.length + s.pret.length + s.en_route.length + s.terminees.length + s.incidents.length).toBe(5);
    // Without board/gains facts, relayed & delivered read as prêt — true-but-
    // colder; the confier door itself re-refuses a double relay.
    expect(s.pret.map((o) => o.orderId).sort()).toEqual(['ord-2', 'ord-4', 'ord-5']);
    expect(s.en_route.length).toBe(0);
    expect(s.terminees.length).toBe(0);
  });
});

describe('BOUTIK-R2 phase 3a — the pack\'s tabs are VIEWS of the same five stages, never a new state', () => {
  const nouvelle = order('ord-n');
  const acceptee = order('ord-a', { fulfillment: { acceptedAt: '2026-08-08T10:10:00.000Z' } });
  const prete = order('ord-p', { fulfillment: { acceptedAt: '2026-08-08T10:10:00.000Z', readyAt: '2026-08-08T11:00:00.000Z' } });
  const relayee = order('ord-r', { fulfillment: { readyAt: '2026-08-08T11:00:00.000Z' } });
  const livree = order('ord-l', { fulfillment: { readyAt: '2026-08-08T11:00:00.000Z' } });
  const reclamee = order('ord-c', { fulfillment: { readyAt: '2026-08-08T11:00:00.000Z' } });
  const s = segmenter([nouvelle, acceptee, prete, relayee, livree, reclamee], new Set(['ord-c']), new Set(['ord-r']), new Set(['ord-l']));
  const ids = (rows: readonly PaidOrderRow[]): string[] => rows.map((o) => o.orderId);

  it('« À accepter » and « En préparation » split « à traiter » by her acceptance alone, and together are all of it', () => {
    const v = ongletsCommandes(s);
    expect(ids(v.a_accepter)).toEqual(['ord-n']);
    expect(ids(v.preparation)).toEqual(['ord-a']);
    expect([...ids(v.a_accepter), ...ids(v.preparation)].sort()).toEqual(ids(s.a_traiter).sort());
    expect(ids(v.pret)).toEqual(['ord-p']);
    expect(ids(v.en_route)).toEqual(['ord-r']);
    expect(ids(v.terminees)).toEqual(['ord-l']);
    expect(ids(v.incidents)).toEqual(['ord-c']);
  });

  it('« Tous » is every order once, and each order\'s stage is the one its row is filed under', () => {
    const v = ongletsCommandes(s);
    expect(ids(v.tous).sort()).toEqual(['ord-a', 'ord-c', 'ord-l', 'ord-n', 'ord-p', 'ord-r']);
    const stades = stadesParCommande(s);
    expect(stades.get('ord-n')).toBe('a_traiter');
    expect(stades.get('ord-a')).toBe('a_traiter');
    expect(stades.get('ord-p')).toBe('pret');
    expect(stades.get('ord-r')).toBe('en_route');
    expect(stades.get('ord-l')).toBe('terminees');
    expect(stades.get('ord-c')).toBe('incidents');
    expect(stades.size).toBe(6);
  });
});

describe('the waiting clock speaks market French, largest honest unit only', () => {
  it('instant, minutes, hours, days', () => {
    const at = (iso: string) => attenteDepuis(iso, T0);
    expect(at('2026-08-08T11:59:40.000Z')).toBe('commandes.instant');
    expect(at('2026-08-08T11:15:00.000Z')).toBe('45 min');
    expect(at('2026-08-08T10:00:00.000Z')).toBe('2 heures');
    expect(at('2026-08-08T11:00:00.000Z')).toBe('1 heure');
    expect(at('2026-08-05T12:00:00.000Z')).toBe('3 jours');
    expect(at('not-a-date')).toBe('');
  });

  it('the tone escalates at 4 h and 24 h — stated urgency, never manufactured', () => {
    expect(tonAttente('2026-08-08T10:00:00.000Z', T0)).toBe('calme');
    expect(tonAttente('2026-08-08T02:00:00.000Z', T0)).toBe('appuye');
    expect(tonAttente('2026-08-06T02:00:00.000Z', T0)).toBe('fort');
  });
});

describe('the supplier’s name comes from HIS card, never invented', () => {
  it('a card names them; no card shows the true id and says the card is missing', () => {
    const contacts = [{ supplierId: 'supplier-a', name: 'Aïcha Ouédraogo', phone: '70 00 00 01' }];
    expect(nomFournisseur('supplier-a', contacts)).toEqual({
      nom: 'Aïcha Ouédraogo', telephone: '70 00 00 01', carteAbsente: false,
    });
    expect(nomFournisseur('supplier-b', contacts)).toEqual({
      nom: 'supplier-b', telephone: '', carteAbsente: true,
    });
  });
});

describe('one pill per row', () => {
  it('names the segment state, and « acceptée » only from the book’s own mark', () => {
    expect(pilluleCommande(order('o'), 'incidents').label).toBe('commandes.pill_incident');
    expect(pilluleCommande(order('o'), 'terminees').label).toBe('commandes.pill_livree');
    expect(pilluleCommande(order('o'), 'en_route').label).toBe('commandes.pill_en_route');
    expect(pilluleCommande(order('o'), 'pret').label).toBe('commandes.pill_prete');
    expect(pilluleCommande(order('o'), 'a_traiter').label).toBe('commandes.pill_attente');
    expect(
      pilluleCommande(order('o', { fulfillment: { acceptedAt: '2026-08-08T10:30:00.000Z' } }), 'a_traiter').label,
    ).toBe('commandes.pill_acceptee');
  });
});

describe('REMBOURSEMENT-2 — a refused or refunding order leaves every relay queue', () => {
  const refusee = order('ord-r', { fulfillment: { acceptedAt: '2026-08-08T10:10:00.000Z', refusedAt: '2026-08-08T10:20:00.000Z' } });
  const pretRemb = order('ord-p', { fulfillment: { readyAt: '2026-08-08T11:00:00.000Z' } });
  const routeRemb = order('ord-e', { fulfillment: { readyAt: '2026-08-08T11:00:00.000Z' } });
  const sain = order('ord-s');

  it('refused by the book or refunding by Shop+ → incidents, whatever stage it held; the rest untouched', () => {
    const s = segmenter([refusee, pretRemb, routeRemb, sain], new Set(), new Set(['ord-e']), new Set(), new Set(['ord-p', 'ord-e']));
    expect(s.incidents.map((o) => o.orderId)).toEqual(['ord-r', 'ord-p', 'ord-e']);
    expect(s.a_traiter.map((o) => o.orderId)).toEqual(['ord-s']);
    expect(s.pret).toEqual([]);
    expect(s.en_route).toEqual([]);
  });

  it('without the refund read, the book’s own refusal still moves it', () => {
    const s = segmenter([refusee, pretRemb], new Set(), new Set(), new Set());
    expect(s.incidents.map((o) => o.orderId)).toEqual(['ord-r']);
    expect(s.pret.map((o) => o.orderId)).toEqual(['ord-p']);
  });

  it('the pill names the refund first, loudest when blocked; the book’s refusal when there is no read', () => {
    expect(pilluleCommande(refusee, 'incidents', { etat: 'bloque', raison: 'sans_confirmation' })).toEqual({ label: 'commandes.pill_remb_bloque', ton: 'alerte' });
    expect(pilluleCommande(refusee, 'incidents', { etat: 'en_cours' })).toEqual({ label: 'commandes.pill_remb_en_cours', ton: 'attente' });
    expect(pilluleCommande(sain, 'incidents', { etat: 'fait' })).toEqual({ label: 'commandes.pill_rembourse', ton: 'ok' });
    expect(pilluleCommande(sain, 'incidents', { etat: 'rien' })).toEqual({ label: 'commandes.pill_rien_a_rembourser', ton: 'ok' });
    expect(pilluleCommande(refusee, 'incidents')).toEqual({ label: 'commandes.pill_refusee', ton: 'alerte' });
    expect(pilluleCommande(sain, 'incidents').label).toBe('commandes.pill_incident');
  });

  it('why a refund is blocked, one sentence per reason; nothing when it is not blocked', () => {
    expect(raisonBlocage({ etat: 'bloque', raison: 'refus_du_prestataire' })).toBe('commandes.remb_bloque_prestataire');
    expect(raisonBlocage({ etat: 'bloque', raison: 'sans_confirmation' })).toBe('commandes.remb_bloque_sans_confirmation');
    expect(raisonBlocage({ etat: 'bloque', raison: 'refus_illisible' })).toBe('commandes.remb_bloque_illisible');
    expect(raisonBlocage({ etat: 'en_cours' })).toBeNull();
    expect(raisonBlocage(undefined)).toBeNull();
  });
});

describe('COMMANDE-RETROUVEE-1 — the reference the buyer reads, and what one search finds', () => {
  const ligne = (orderId: string, over: Partial<LivraisonRow> = {}): LivraisonRow => ({
    orderId, state: 'confirmed', createdAt: '2026-08-08T10:00:00.000Z', contact: null, productVersionId: 'pv-1',
    zoneTo: 'Gounghin, Ouagadougou', ...over,
  });
  const cartes = [{ supplierId: 'supplier-a', name: 'Chez Aminata', phone: '70 11 22 33 / 76 44 55 66' }];
  const elle = order('ord-quote-8ef5bb44-41fd-4f73-b751-92db27a7f877');
  const lignes = new Map([[elle.orderId, ligne(elle.orderId, { contact: { phone: '78 90 12 34', quartier: 'Gounghin', repere: '' } })]]);
  const ids = (saisie: string, livraisons: ReadonlyMap<string, LivraisonRow> | null = lignes): string[] | null =>
    chercherCommandes(saisie, [elle], cartes, livraisons)?.commandes.map((o) => o.orderId) ?? null;

  it('the last six letters or digits of the number, in capitals — the founder’s own reported case', () => {
    expect(referenceCourte('ord-quote-8ef5bb44-41fd-4f73-b751-92db27a7f877')).toBe('A7F877');
    // dashes are not counted, and a number shorter than six is given whole
    expect(referenceCourte('ord-1a-2b3')).toBe('D1A2B3');
    expect(referenceCourte('o-1')).toBe('O1');
  });

  it('nothing typed is no search; a word nobody knows finds nothing — never the other way round', () => {
    expect(ids('')).toBeNull();
    expect(ids('   ')).toBeNull();
    expect(ids('inconnue')).toEqual([]);
    // « Réf. » alone, before she gives the letters, is not every order he has.
    expect(ids('Réf.')).toEqual([]);
    expect(ids('#')).toEqual([]);
    expect(ids('+226')).toEqual([]);
    // What is written in every order's number names none of them.
    expect(ids('quote')).toEqual([]);
    // Marks alone, seen or not, are not a word every order would hold.
    expect(ids('- ? …')).toEqual([]);
    expect(ids('\u200b\ufeff')).toBeNull();
  });

  it('three digits are not a phone number yet, four find one; seven are a whole number, and only then is the finished-order line said', () => {
    expect(ids('789')).toEqual([]);
    expect(ids('7890')).toEqual([elle.orderId]);
    // Six digits may be a reference, whole: « type her reference instead » would be wrong.
    for (const court of ['789', '7890', '789012', 'Réf. 789012']) expect(chercherCommandes(court, [elle], cartes, lignes)?.parNumero, court).toBe(false);
    for (const entier of ['7890123', '78 90 12 34', '+226 78 90 12 34', '(+226) 78 90 12 34']) expect(chercherCommandes(entier, [elle], cartes, lignes)?.parNumero, entier).toBe(true);
    expect(chercherCommandes('Chez Aminata', [elle], cartes, lignes)?.parNumero).toBe(false);
  });

  it('a word is found whatever apostrophe or dash is in it, on his side or in what he types', () => {
    const oie = order('ord-oie', { zoneTo: 'Patte d’Oie, Ouagadougou', productName: "Sac à main « L'Élégante »" });
    for (const tape of ["patte d'oie", 'patte d’oie', 'patte doie', 'Patte-d’Oie', "l'elegante", 'l’élégante', 'elegante - oie']) {
      expect(chercherCommandes(tape, [oie], cartes, null)?.commandes.map((o) => o.orderId), tape).toEqual(['ord-oie']);
    }
    expect(chercherCommandes('patte de canard', [oie], cartes, null)?.commandes).toEqual([]);
  });

  it('an order Shop+ flags outside his book is on his list: the words printed on its card find it; one nobody flagged, never', () => {
    const flaguee = ligne('ord-flaguee', { zoneTo: 'Karpala, Ouagadougou', aVerifier: { elements: [{ classe: 'stuck_paiement' }], coupees: 0 } });
    const calme = ligne('ord-calme', { zoneTo: 'Karpala, Ouagadougou' });
    const deux = new Map([flaguee, calme].map((r) => [r.orderId, r] as const));
    const hors = (tape: string): string[] | undefined => chercherCommandes(tape, [], cartes, deux)?.horsCarnet.map((r) => r.orderId);
    expect(hors('karpala')).toEqual(['ord-flaguee']);
    // What the card does not print is no word of it: its technical number, its supplier, its state.
    expect(hors('PV-1 karpala')).toEqual([]);
    expect(hors('aminata')).toEqual([]);
    expect(hors('confirmed')).toEqual([]);
  });

  it('before Shop+’s rows are read her number finds nothing, but the supplier’s still does — either of two on the card', () => {
    expect(ids('78 90 12 34', null)).toEqual([]);
    expect(ids('70112233', null)).toEqual([elle.orderId]);
    expect(ids('+22676445566', null)).toEqual([elle.orderId]);
    expect(chercherCommandes('A7F877', [elle], cartes, null)?.horsCarnet).toEqual([]);
  });

  it('an order both sides hold is listed once, in his book', () => {
    const r = chercherCommandes('A7F877', [elle], cartes, lignes);
    expect(r?.commandes.map((o) => o.orderId)).toEqual([elle.orderId]);
    expect(r?.horsCarnet).toEqual([]);
    expect(chercherCommandes('A7F877', [], cartes, lignes)?.horsCarnet.map((o) => o.orderId)).toEqual([elle.orderId]);
  });

  it('why Shop+ holds an order his book does not: her state’s own sentence, unless a refund or an alert says more', () => {
    const dit = (state: string, over: Partial<LivraisonRow> = {}): string => raisonHorsCarnet(ligne('ord-x', { state, ...over }));
    for (const s of ['quote_issued', 'reserved', 'payment_pending']) expect(dit(s), s).toBe('commandes.hors_pas_confirmee');
    expect(dit('payment_failed')).toBe('commandes.hors_echec');
    expect(dit('cancelled')).toBe('commandes.hors_annulee');
    for (const s of ['paid', 'confirmed']) expect(dit(s), s).toBe('commandes.hors_confirmee');
    // a state this console does not know is never guessed
    expect(dit('refunded')).toBe('commandes.a_verifier_hors_carnet');
    expect(dit('un_etat_nouveau')).toBe('commandes.a_verifier_hors_carnet');
    expect(dit('payment_failed', { remboursement: { etat: 'en_cours' } })).toBe('commandes.a_verifier_hors_carnet');
    expect(dit('payment_pending', { aVerifier: { elements: [{ classe: 'stuck_paiement' }], coupees: 0 } })).toBe('commandes.a_verifier_hors_carnet');
    // every sentence it can name is in the catalog
    const cles = new Set((JSON.parse(readFileSync(join(import.meta.dirname, '..', 'i18n/catalog.json'), 'utf8')) as { key: string }[]).map((e) => e.key));
    for (const s of ['payment_pending', 'payment_failed', 'cancelled', 'confirmed', 'refunded']) expect(cles.has(dit(s)), dit(s)).toBe(true);
  });
});

/**
 * SUIVI-VRAI-1 — « En route » was said from the moment he gave an order to a
 * rider. The board says more: whether that rider answered, and, by custody's
 * word, whether the parcel is still at its supplier's. Read here through the
 * console's own reader of Séra's board, in the shapes that board has.
 */
describe('SUIVI-VRAI-1 — where Séra’s course on an order stands', () => {
  const offre = (status: string) => ({
    ackDeadline: '2026-12-24T08:05:00.000Z', assignmentId: 'asg-1', orderId: 'ord-1', riderId: 'r-1', status, taskId: 't-1',
  });
  const arret = (kind: string, assignmentId = 'asg-1') => ({ stopId: `${kind}-${assignmentId}`, kind, assignmentId, taskId: 't-1', orderId: 'ord-1' });
  /** Another rider on another order stands first everywhere: nobody is called, or placed, in Issa's stead. */
  const autre = { riderId: 'r-9', displayName: 'Moussa', phoneAlias: '76 99 88 77' };
  const lecture = (reading: string, orderId = 'ord-1', controle = false) => ({
    orderId, reading, asOf: '2026-12-24T08:00:00.000Z', ...(controle ? { controleRamassage: { dwellSec: 40, withinTarget: true } } : {}),
  });
  const tableau = (b: { status?: string; stops?: unknown; readings?: unknown; queued?: boolean; tel?: unknown; partiel?: true }) => ({
    ok: true,
    board: {
      queued: b.queued === true ? [{ taskId: 't-1', orderId: 'ord-1' }] : [],
      riders: [autre, { riderId: 'r-1', displayName: 'Issa', phoneAlias: b.tel ?? ' 70 11 22 33 ' }],
      assignments: [{ ...offre('acknowledged'), assignmentId: 'asg-9', orderId: 'ord-9', riderId: 'r-9', taskId: 't-9' }, ...(b.status === undefined ? [] : [offre(b.status)])],
      manifestes: {
        'r-9': { stops: [arret('livraison', 'asg-9')], custodyReadings: [lecture('coursier', 'ord-9')] },
        'r-1': { stops: b.stops ?? [], custodyReadings: b.readings ?? [] },
      },
      ...(b.partiel === true ? { gardiensPartiel: true } : {}),
    },
  });
  const lire = async (b: Parameters<typeof tableau>[0]): Promise<BoardSera> => {
    const r = await httpSeraDispatch('http://sera.test', (async () => new Response(JSON.stringify(tableau(b)), { status: 200 })) as never).board('cle');
    if (r.kind !== 'ok') throw new Error('expected a board');
    return r.value;
  };
  const etape = async (b: Parameters<typeof tableau>[0], over: Partial<PaidOrderRow> = {}): Promise<string | undefined> =>
    courseCommande(order('ord-1', over), await lire(b))?.etape;
  const A_PRENDRE = { stops: [arret('ramassage'), arret('livraison')], readings: [lecture('ailleurs')] };
  const auBureau = (b: Parameters<typeof tableau>[0]) => courseRows(tableau(b)).find((c) => c.orderId === 'ord-1');

  it('offered until his yes reaches Séra — a yes given offline is pending, never done', async () => {
    for (const status of ['active_unacknowledged', 'ack_pending_offline']) {
      expect(await etape({ status, ...A_PRENDRE }), status).toBe('proposee');
      expect(auBureau({ status, ...A_PRENDRE })?.proposee, `${status}, on the riders desk`).toBe(true);
    }
    expect(auBureau({ status: 'acknowledged', ...A_PRENDRE })).toMatchObject({ coursierNom: 'Issa', coursierTel: '70 11 22 33' });
    expect(auBureau({ status: 'acknowledged', ...A_PRENDRE })).not.toHaveProperty('proposee');
  });

  it('« Ramassage à venir » needs all three: his stall stop ahead, custody placing the parcel elsewhere, and no check of it accepted', async () => {
    expect(await etape({ status: 'acknowledged', ...A_PRENDRE })).toBe('ramassage');
    const sinon: readonly [string, Parameters<typeof tableau>[0]][] = [
      ['he holds it', { stops: [arret('livraison')], readings: [lecture('coursier')] }],
      ['custody has not said', { stops: A_PRENDRE.stops, readings: [lecture('inconnue')] }],
      ['delivered a moment ago: checked at the stall, so not there any more', { stops: A_PRENDRE.stops, readings: [lecture('ailleurs', 'ord-1', true)] }],
      ['his stall stop is behind him: he already holds another article of the bag', { stops: [arret('livraison')], readings: A_PRENDRE.readings }],
      ['the stop is another course’s', { stops: [arret('ramassage', 'asg-9')], readings: A_PRENDRE.readings }],
      ['the reading is another order’s', { stops: A_PRENDRE.stops, readings: [lecture('ailleurs', 'ord-9')] }],
      ['Séra says part of custody’s words are only the last heard: « elsewhere » may be old', { ...A_PRENDRE, partiel: true }],
      ['nothing on this rider’s round', {}],
    ];
    for (const [cas, b] of sinon) expect(await etape({ status: 'acknowledged', ...b }), cas).toBe('route');
  });

  it('« Revient au fournisseur » is Séra’s word before the book’s: he has it, and the way back is the course’s one stop left', async () => {
    const EN_MAIN = [lecture('coursier')];
    for (const partiel of [{}, { partiel: true as const }]) {
      expect(await etape({ status: 'acknowledged', stops: [arret('retour')], readings: EN_MAIN, ...partiel })).toBe('retour');
    }
    const remise = { fulfillment: { readyAt: '2026-12-24T07:40:00.000Z', handedOverAt: '2026-12-24T08:20:00.000Z' } };
    expect(await etape({ status: 'acknowledged', stops: [arret('retour')], readings: EN_MAIN }, remise), 'over the book’s handover too').toBe('retour');
    const sinon: readonly [string, Parameters<typeof tableau>[0]][] = [
      ['a bag split at the door: which of its orders comes back is the book’s to say', { stops: [arret('livraison'), arret('retour')], readings: EN_MAIN }],
      ['the way back is another course’s', { stops: [arret('retour', 'asg-9'), arret('livraison')], readings: EN_MAIN }],
      ['this order is no longer with him: another article of the bag is', { stops: [arret('retour')], readings: [lecture('ailleurs', 'ord-1', true)] }],
      ['custody has not said', { stops: [arret('retour')], readings: [lecture('inconnue')] }],
    ];
    for (const [cas, b] of sinon) expect(await etape({ status: 'acknowledged', ...b }), cas).toBe('route');
  });

  it('« he has it in hand » is custody’s word alone, whatever the stage', async () => {
    const enMain = async (b: Parameters<typeof tableau>[0]) => courseCommande(order('ord-1'), await lire(b))?.enMain;
    expect(await enMain({ status: 'acknowledged', stops: [arret('livraison')], readings: [lecture('coursier')] })).toBe(true);
    expect(await enMain({ status: 'acknowledged', stops: [arret('retour')], readings: [lecture('coursier')] })).toBe(true);
    for (const b of [A_PRENDRE, { stops: A_PRENDRE.stops, readings: [lecture('inconnue')] }, {}]) expect(await enMain({ status: 'acknowledged', ...b })).toBe(false);
    expect(await enMain({ queued: true })).toBe(false);
  });

  it('a board whose lists are not lists reads as « route », never as a crash', async () => {
    expect(await etape({ status: 'acknowledged', stops: 'non', readings: 3 })).toBe('route');
    expect(await etape({ status: 'acknowledged', stops: [null, 7], readings: ['x', null] })).toBe('route');
  });

  it('his own book’s handover wins; a queued course waits for a rider; no course, or no board, says nothing', async () => {
    const remise = { fulfillment: { readyAt: '2026-12-24T07:40:00.000Z', handedOverAt: '2026-12-24T08:20:00.000Z' } };
    for (const status of ['active_unacknowledged', 'acknowledged']) expect(await etape({ status, ...A_PRENDRE }, remise), status).toBe('route');
    expect(await etape({ queued: true })).toBe('file');
    expect(await etape({})).toBeUndefined();
    expect(courseCommande(order('ord-1'), null)).toBeNull();
  });

  it('the rider’s number and the end of his five minutes come with it, and are « none » when Séra gives none', async () => {
    const dit = courseCommande(order('ord-1'), await lire({ status: 'active_unacknowledged', ...A_PRENDRE }));
    expect(dit).toEqual({ etape: 'proposee', enMain: false, telephone: '70 11 22 33', reponseAvant: '2026-12-24T08:05:00.000Z' });
    expect(courseCommande(order('ord-1'), await lire({ status: 'acknowledged', tel: '  ', ...A_PRENDRE }))?.telephone).toBe('');
  });

  it('the page’s sentence: to whom and until when on the Ouagadougou clock; no hour it cannot read; no name, no rider in it', () => {
    const c = (e: CourseCommande['etape'], reponseAvant = '2026-12-24T18:07:00.000Z') => ({ etape: e, enMain: false, telephone: '', reponseAvant });
    expect(phraseCourse(c('proposee'), 'Issa')).toContain('avant 18 h 07, heure de Ouagadougou');
    expect(phraseCourse(c('proposee', ''), 'Issa')).toBe('Proposée à Issa. Sans réponse, la commande revient dans « Prêt à livrer ».');
    expect(phraseCourse(c('ramassage'), 'Issa')).toBe('Issa a accepté la course. Le colis est encore chez le fournisseur.');
    expect(phraseCourse(c('route'), 'Issa')).toBe('En route avec Issa');
    expect(phraseCourse(null, 'Issa')).toBe('En route avec Issa');
    for (const e of ['proposee', 'ramassage', 'route'] as const) expect(phraseCourse(c(e), null), e).toBe('En route');
  });

  it('the pill follows the course only where the order is still on its way: a failure at the door and an ending keep their own', () => {
    const c = (etape: CourseCommande['etape']) => ({ etape, enMain: false, telephone: '', reponseAvant: '' });
    const pret = order('ord-1', { fulfillment: { readyAt: '2026-12-24T07:40:00.000Z' } });
    expect(pilluleCommande(pret, 'en_route', undefined, c('proposee')).label).toBe('commandes.pill_proposee');
    expect(pilluleCommande(pret, 'en_route', undefined, c('ramassage')).label).toBe('commandes.pill_ramassage');
    expect(pilluleCommande(pret, 'en_route', undefined, c('route')).label).toBe('commandes.pill_en_route');
    expect(pilluleCommande(pret, 'pret', undefined, c('file')).label).toBe('coursiers.course_attente');
    expect(pilluleCommande(pret, 'pret').label).toBe('commandes.pill_prete');
    const manquee = order('ord-1', { fulfillment: { refuseePorteAt: '2026-12-24T10:00:00.000Z' } });
    expect(pilluleCommande(manquee, 'en_route', undefined, c('ramassage')).label).toBe('commandes.pill_revient');
    expect(pilluleCommande(pret, 'en_route', undefined, c('retour')).label).toBe('commandes.pill_revient');
    for (const e of ['ramassage', 'retour'] as const) expect(pilluleCommande(pret, 'terminees', undefined, c(e)).label).toBe('commandes.pill_livree');
  });

  it('an order waits on its supplier until one mark or a refund says otherwise', () => {
    expect(attendFournisseur(order('ord-1'), undefined)).toBe(true);
    expect(attendFournisseur(order('ord-1', { fulfillment: { acceptedAt: '2026-12-24T07:10:00.000Z' } }), undefined)).toBe(true);
    for (const marque of ['readyAt', 'handedOverAt', 'deliveredAt', 'returnedAt', 'refuseePorteAt', 'refusedAt', 'pickupRefusedAt', 'lostAt']) {
      expect(attendFournisseur(order('ord-1', { fulfillment: { [marque]: '2026-12-24T09:00:00.000Z' } }), undefined), marque).toBe(false);
    }
    expect(attendFournisseur(order('ord-1'), { etat: 'en_cours' })).toBe(false);
  });

  it('what and where: whichever of the two there is, and nothing invented when there is neither', () => {
    expect(produitEtZone('Pagne wax', 'Zogona')).toBe('Pagne wax · Zogona');
    expect(produitEtZone('', 'Zogona')).toBe('Zogona');
    expect(produitEtZone('Pagne wax', '')).toBe('Pagne wax');
    expect(produitEtZone('', '')).toBe('');
  });
});

describe('[source-text checks] the tab’s discipline', () => {
  const screen = readFileSync(join(import.meta.dirname, '..', 'src/commandes/screen.tsx'), 'utf8');

  it('every commandes.* key the tab renders exists in the catalog', () => {
    const catalog = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', 'i18n/catalog.json'), 'utf8'),
    ) as { key: string }[];
    const keys = new Set(catalog.map((e) => e.key));
    const used = [...screen.matchAll(/t\('(commandes\.[a-z_.]+)'\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(20);
    for (const k of used) expect(keys.has(k), `${k} rendered but not in catalog`).toBe(true);
    // The tabs' names and empty sentences travel through a table, not a literal call.
    const onglets = [...screen.matchAll(/'(commandes\.(?:seg|vide)_[a-z_]+)'/g)].map((m) => m[1]!);
    expect(onglets.length).toBeGreaterThanOrEqual(14);
    for (const k of onglets) expect(keys.has(k), `${k} named for a tab but not in catalog`).toBe(true);
  });

  it('no demo import — unset resolves to nothing, never an invented order book', () => {
    expect(screen).not.toMatch(/from '\.\.\/demo/);
    expect(screen).toContain('resolveOperationsService()');
  });

  it('a refused ops key clears back to the door; a refused key C clears ITS OWN door, never the board’s', () => {
    expect(screen).toContain('clearStoredOpsKey();');
    expect(screen).toContain('clearStoredCleC();');
  });
});

describe('CONFIER-CARTE — the tile arithmetic under the map card', () => {
  const PIN = { lat: 12.371532, lng: -1.519931 };
  // The tiles come through Shop+'s relay at the dispatch base (a trailing
  // slash must not double the path).
  beforeEach(() => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test/';
  });
  afterEach(() => {
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  });

  it('without the Shop+ base no tile is asked of anyone — never a fallback to OpenStreetMap', async () => {
    const { tuilesPourVue, urlTuile, CARTE_ZOOM } = await import('../src/commandes/carte-pin');
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
    expect(urlTuile(CARTE_ZOOM, 32491, 30498)).toBeNull();
    expect(tuilesPourVue(PIN, CARTE_ZOOM)).toEqual([]);
  });

  it('covers the window (plus the drag ring) around the view centre with exactly the right tiles', async () => {
    const { tuilesPourVue, urlTuile, CARTE_ZOOM } = await import('../src/commandes/carte-pin');
    // The fixture pin, its world position computed OFF-LINE and pinned:
    // {12.371532, -1.519931} @ z16 → world (8317774.08, 7807519.75) →
    // centre tile 32491/30498; the ±215×±100 window plus ONE RING (the
    // buyer module's drag law) spans x 32489..32493 × y 30496..30499 —
    // twenty tiles. A wrong zoom, axis, sign, or a dropped ring goes red.
    const posees = tuilesPourVue(PIN, CARTE_ZOOM);
    const urls = posees.map((p) => p.url);
    expect(urls.length).toBe(20);
    expect(new Set(urls).size).toBe(20);
    for (let xt = 32489; xt <= 32493; xt += 1) {
      for (let yt = 30496; yt <= 30499; yt += 1) {
        expect(urls, `tile ${String(xt)}/${String(yt)} missing`).toContain(
          `http://shop.test/tiles/16/${String(xt)}/${String(yt)}.png`,
        );
      }
    }
    // The centre tile's top-left corner, relative to the pin at the centre.
    const centre = posees.find((p) => p.url.endsWith('/16/32491/30498.png'));
    expect(centre).toBeDefined();
    expect(Math.round(centre!.dx)).toBe(-78);
    expect(Math.round(centre!.dy)).toBe(-32);
    // A zoom step re-derives the whole grid: z17 doubles the world.
    expect(tuilesPourVue(PIN, 17).map((p) => p.url)).toContain('http://shop.test/tiles/17/64982/60996.png');
    // Off-globe rows do not exist; the antimeridian wraps.
    expect(urlTuile(CARTE_ZOOM, 0, -1)).toBeNull();
    expect(urlTuile(CARTE_ZOOM, Math.pow(2, CARTE_ZOOM), 0)).toBe('http://shop.test/tiles/16/0/0.png');
  });

  it('the pin is glued to the GROUND: its view offset is (0,0) at centre, and exactly the drag delta after a slide', async () => {
    const { posDansVue, centreApresGlisse, CARTE_ZOOM } = await import('../src/commandes/carte-pin');
    const surPlace = posDansVue(PIN, PIN, CARTE_ZOOM);
    expect(Math.abs(surPlace.dx)).toBeLessThan(1e-6);
    expect(Math.abs(surPlace.dy)).toBeLessThan(1e-6);
    // The commit's sign law (the buyer module's, verbatim): map dragged by
    // (-300, -60) ⇒ centre moved (+300, +60) east/south ⇒ the pin now sits
    // exactly (-300, -60) from the new centre. Round-trips to the pixel.
    const apres = centreApresGlisse(PIN, -300, -60, CARTE_ZOOM);
    const pos = posDansVue(PIN, apres, CARTE_ZOOM);
    expect(pos.dx).toBeCloseTo(-300, 6);
    expect(pos.dy).toBeCloseTo(-60, 6);
  });

  it('[source-text] the card is CAPPED, never the screen — the founder hit the uncapped banner once (2026-09-01)', () => {
    // Appearance is outside the walks' bound by law, so the photograph
    // idiom's cap is pinned here the way the fold's other disciplines are.
    const carte = readFileSync(join(import.meta.dirname, '..', 'src/commandes/carte-pin.tsx'), 'utf8');
    expect(carte).toContain('const CARTE_LARGEUR_MAX = 340;');
    expect(carte).toMatch(/width: '100%',\s*maxWidth: CARTE_LARGEUR_MAX,/);
  });
});

describe('RB-2 — [source-text checks] the dispatch fold’s discipline', () => {
  const confier = readFileSync(join(import.meta.dirname, '..', 'src/commandes/confier.tsx'), 'utf8');
  const sera = readFileSync(join(import.meta.dirname, '..', 'src/commandes/sera-service.ts'), 'utf8');

  it('every confier.* key rendered exists in the catalog', () => {
    const catalog = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', 'i18n/catalog.json'), 'utf8'),
    ) as { key: string }[];
    const keys = new Set(catalog.map((e) => e.key));
    const used = [...confier.matchAll(/t\('(confier\.[a-z_.]+)'\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(12);
    for (const k of used) expect(keys.has(k), `${k} rendered but not in catalog`).toBe(true);
  });

  it('Séra’s gate refusals reach the screen BY NAME, never flattened', () => {
    expect(confier).toContain("'funding_projection_stale'");
    expect(confier).toContain("'readiness_projection_stale'");
  });

  it('the task id is never chosen client-side, and both command ids are deterministic', () => {
    // The Worker refuses a caller-chosen taskId outright (SE-LIVE-2c blocker);
    // this port must never even try.
    expect(sera).not.toMatch(/taskId:.*crypto|taskId:.*uuid/i);
    expect(sera).toContain('cmd-boutik-tache-${orderId}');
    expect(sera).toContain('cmd-boutik-confier-${taskId}-${riderId}');
  });

  it('only ASSIGNABLE riders become buttons — absent is not assignable', () => {
    expect(sera).toContain("assignable: r['assignable'] === true");
    expect(confier).toContain('.filter((r) => r.assignable)');
  });

  it('RELAIS-REPRISE — a successful confier RECHARGES the screen, so the row moves to En route (verifier finding: this call site had no pin)', () => {
    // The fold announces the relay upward on the SUCCESS arm only…
    expect(confier).toContain('onConfiee?.();');
    // …and the screen wires that announcement to its own recharge, whose
    // refetch includes the Séra board — without this chain the relayed order
    // sits in « Prêt à livrer » offering the same rider again (the founder's
    // 2026-08-09 report).
    const screen = readFileSync(join(import.meta.dirname, '..', 'src/commandes/screen.tsx'), 'utf8');
    expect(screen).toContain('onConfiee={() => { setRepris(null); onChanged(); }}');
    // The recharge is QUIET when the book is already on screen — the move to
    // En route must never read as the screen flashing back to a loader.
    expect(screen).toContain("setRead((prev) => (prev.kind === 'ok' ? prev : { kind: 'chargement' }));");
  });

  it('COURSE-BRIEF — the relay CARRIES the repère audio and the proof photo (a port that is not called sends nothing)', () => {
    // FOUNDER ORDER 2026-08-09: « nowhere to listen the repère audio … it has
    // to carry as well the proof photos that the supplier sent ». Both facts
    // were already on this screen and neither crossed into Séra. The compose
    // call site is what makes that true, so it is what gets pinned.
    expect(confier).toContain('repereAudioRef: buyer.contact.audioRef');
    expect(confier).toContain('preuvePhotoRefs: [preuvePhotoRef]');
    // …and the screen feeds it the SAME proof it is rendering, not a second read.
    const screen = readFileSync(join(import.meta.dirname, '..', 'src/commandes/screen.tsx'), 'utf8');
    expect(screen).toContain("preuvePhotoRef={typeof preuve === 'object' ? preuve.photoRef.ref : null}");
    // An absent recording stays ABSENT on the wire — never '' standing in for
    // a voice note nobody made.
    expect(confier).toContain("buyer?.contact?.audioRef !== undefined");
  });

  it('the fold shares the Coursiers zone’s key slot — one Séra key, typed once', () => {
    expect(confier).toContain("readStoredCleCoursiers");
    expect(confier).toContain("clearStoredCleCoursiers");
    expect(confier).not.toContain('EXPO_PUBLIC_SERA_OPS');
  });
});

/**
 * VOIX-ÉTAT-2 (founder report 2026-08-09) — « the seconds are not counting ».
 * On the console the pause STATE was already honest (the label toggles), and
 * the clock did not exist at all: he could not tell a note that was running
 * from one stalled on a slow media fetch. Pinned at the call site because this
 * control is a React Native web component with no renderer in these tests.
 */
describe('VOIX-ÉTAT-2 — the repère player on Commandes shows where it is', () => {
  const screen = readFileSync(join(import.meta.dirname, '..', 'src', 'commandes', 'screen.tsx'), 'utf8');

  it('the position comes from the ELEMENT, never from a timer of our own', () => {
    expect(screen).toContain("audio.addEventListener('timeupdate', () => setSeconde(lecteur.current?.currentTime ?? 0))");
    expect(screen).toContain('currentTime: number;'); // the structural type had to grow it
    expect(screen, 'a self-driven clock would drift off the note').not.toContain('setInterval');
  });

  it('the clock renders in m:ss, and only once the note has actually run', () => {
    expect(screen).toContain('{lecture || seconde > 0 ? (');
    expect(screen).toContain('{dureeVoix(seconde)}');
  });

  it('every way playback ends resets the clock — ended, error, refused play', () => {
    expect(screen).toContain('const repos = (): void => { setLecture(false); setSeconde(0); };');
    expect(screen).toContain("audio.addEventListener('ended', repos)");
    expect(screen).toContain("audio.addEventListener('error', repos)");
    expect(screen).toContain('() => { setLecture(false); setSeconde(0); }');
  });

  it('PAUSE keeps the position — he can see where he stopped', () => {
    // Sliced to the BRANCH, not to a character count. The first cut took a
    // fixed 200 chars from the anchor and the nearest `setSeconde(0)` sat at
    // roughly +215 — so a few characters of unrelated edit would have flipped
    // this test either way (verifier, 2026-08-09).
    const depuis = screen.indexOf('if (lecture) {');
    expect(depuis, 'the pause branch anchor').toBeGreaterThan(-1);
    const fin = screen.indexOf('return;', depuis);
    expect(fin, 'the branch must end in an early return').toBeGreaterThan(depuis);
    const pause = screen.slice(depuis, fin);
    expect(pause).toContain('audio.pause();');
    expect(pause).toContain('setLecture(false);');
    expect(pause, 'resetting here would erase where he stopped').not.toContain('setSeconde(0)');
  });

  it('an EXTERNAL pause stops the claim too — audio focus lost, another tab', () => {
    // The other three players in the ecosystem all listen for `pause`; this one
    // did not, so a pause it had not asked for left « Pause » over silence.
    expect(screen).toContain("audio.addEventListener('pause', () => setLecture(false))");
  });
});
