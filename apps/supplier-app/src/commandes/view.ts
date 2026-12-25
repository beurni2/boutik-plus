import type { AVerifier, ElementAVerifier, LivraisonRow, RemboursementOperateur } from '../operations/dispatch-service';
import { t as tr } from '../i18n';
import type { MessageEnRetard, PaidOrderRow, SupplierContact } from '../operations/service';
import type { BoardSera } from './sera-service';
import { sansReponse } from '../coursiers/service';
import { heureOuaga, quandOuaga } from '../sos/view';
import { dateCourte } from '../supply/produits-view';

/**
 * RB-1 — the Commandes tab's PURE decisions (founder direction 2026-08-08:
 * « if a buyer buys a product it comes on commandes… I see the À traiter,
 * Terminées and incident »). No DOM, no fetch, no clock of its own — `now` is
 * always an argument, so every duration on the screen is testable to the
 * minute. Strings are CATALOG KEYS.
 *
 * THE SEGMENTS ARE A PARTITION — the order's whole road, in the founder's own
 * stages (his order, 2026-08-09: « rename actual terminées to prêt à livrer,
 * another screen en route for product in transit, and another Terminées for
 * product delivered and all completed »). Precedence:
 *   · `incidents`  — the order has a protection-fund claim that is open, or
 *     among the 100 most recently closed: a signaled order is an incident
 *     FIRST, whatever its stage says, because the founder must never see a
 *     contested order filed as settled work. Its bound: a claim closed before
 *     the 100 most recent no longer files its order here.
 *   · `terminees`  — DELIVERED: Séra validated the drop and the settlement
 *     records folded (the gains read's own `livree`, never inferred).
 *   · `en_route`   — a LIVE Séra assignment carries it (the board's active
 *     set): relayed to a rider, not yet delivered.
 *   · `pret`       — the supplier confirmed « Produit prêt » (readyAt set):
 *     ready to relay — the confier act lives HERE.
 *   · `a_traiter`  — everything else: paid, waiting on the supplier.
 *
 * REMBOURSABLE-1 (AUDIT-B+2 F-61) — THE BOOK'S OWN MARKS DECIDE FIRST. Every
 * stage past « Prêt » used to come ONLY from other Workers' best-effort reads,
 * so a failed read filed a delivered or refused order back under « Prêt à
 * livrer » with « Créer la course » on it. The book now carries the handover,
 * the delivery, the return and the rider's refusal at pickup: a returned or
 * pickup-refused order is an incident, a delivered one is finished, a handed
 * over one is en route — with or without any other key on the device. The
 * other reads still ADD what only they know (a claim, a refund, a live
 * assignment the supplier has not confirmed yet).
 */

export type SegmentCommandes = 'a_traiter' | 'pret' | 'en_route' | 'terminees' | 'incidents';

export interface CommandesSegments {
  readonly a_traiter: readonly PaidOrderRow[];
  readonly pret: readonly PaidOrderRow[];
  readonly en_route: readonly PaidOrderRow[];
  readonly terminees: readonly PaidOrderRow[];
  readonly incidents: readonly PaidOrderRow[];
}

export function segmenter(
  orders: readonly PaidOrderRow[],
  claimedOrderIds: ReadonlySet<string>,
  /** OrderIds a live Séra assignment carries (board `assignments`). Absent
   *  keys (no Séra key typed, board unreachable) degrade rows to `pret` —
   *  true-but-colder, and the confier door re-refuses a double relay anyway. */
  enRouteOrderIds: ReadonlySet<string>,
  /** OrderIds whose gains row says `livree` — the settlement's own word. */
  livreeOrderIds: ReadonlySet<string>,
  /** REMBOURSEMENT-2 — orderIds Shop+ is refunding (the key-C row's own word). */
  rembourseesOrderIds: ReadonlySet<string> = new Set(),
): CommandesSegments {
  const a_traiter: PaidOrderRow[] = [];
  const pret: PaidOrderRow[] = [];
  const en_route: PaidOrderRow[] = [];
  const terminees: PaidOrderRow[] = [];
  const incidents: PaidOrderRow[] = [];
  for (const o of orders) {
    // REMBOURSEMENT-2 — refused by the supplier, or being refunded: the order
    // will not be delivered, and it must never sit in a queue that relays it.
    // Founder choice 4: a parcel Séra declared lost ends here too.
    const f = o.fulfillment;
    if (
      claimedOrderIds.has(o.orderId) || f?.refusedAt !== undefined || f?.pickupRefusedAt !== undefined ||
      f?.returnedAt !== undefined || f?.lostAt !== undefined || rembourseesOrderIds.has(o.orderId)
    ) {
      incidents.push(o);
    }
    else if (f?.deliveredAt !== undefined || livreeOrderIds.has(o.orderId)) terminees.push(o);
    // Refused at the buyer's door: on Séra's road back to the stall, never « prêt » again.
    else if (f?.handedOverAt !== undefined || f?.refuseePorteAt !== undefined || enRouteOrderIds.has(o.orderId)) en_route.push(o);
    else if (o.fulfillment?.readyAt !== undefined) pret.push(o);
    else a_traiter.push(o);
  }
  return { a_traiter, pret, en_route, terminees, incidents };
}

/**
 * BOUTIK-R2 phase 3a — the tabs the pack asks for (doc 11 F-20 to F-26), laid
 * over the SAME five stages: « À traiter » is shown as its two halves (the
 * supplier has not accepted yet / he accepted and the parcel is not ready),
 * and « Tous » lists every stage, the work first. A view of the book's own
 * marks, never a new order state: each order still sits in exactly one stage,
 * and a stage held back (« Terminées » while the incidents cannot be read)
 * stays held back in « Tous » too.
 */
export type OngletCommandes = 'tous' | 'a_accepter' | 'preparation' | 'pret' | 'en_route' | 'terminees' | 'incidents';

export function ongletsCommandes(s: CommandesSegments): Readonly<Record<OngletCommandes, readonly PaidOrderRow[]>> {
  return {
    tous: [...s.a_traiter, ...s.pret, ...s.en_route, ...s.terminees, ...s.incidents],
    a_accepter: s.a_traiter.filter((o) => o.fulfillment?.acceptedAt === undefined),
    preparation: s.a_traiter.filter((o) => o.fulfillment?.acceptedAt !== undefined),
    pret: s.pret,
    en_route: s.en_route,
    terminees: s.terminees,
    incidents: s.incidents,
  };
}

/** The stage each order sits in, whichever tab showed it: its row and its page act on that. */
export function stadesParCommande(s: CommandesSegments): ReadonlyMap<string, SegmentCommandes> {
  const m = new Map<string, SegmentCommandes>();
  for (const k of ['a_traiter', 'pret', 'en_route', 'terminees', 'incidents'] as const) {
    for (const o of s[k]) m.set(o.orderId, k);
  }
  return m;
}

/**
 * RETRAIT-PAYE-1 — the rows the sweep may offer: those whose road the BOOK
 * says has ended (delivered, back, refused at pickup, refused, or declared
 * lost by Séra). Only the
 * book's own marks, never another Worker's word the book would not accept. A
 * refused row is offered because this screen cannot see whether its notice
 * reached Shop+; the book still judges each one when the call lands.
 */
export function routeFinie(row: PaidOrderRow): boolean {
  const f = row.fulfillment;
  return (
    f?.deliveredAt !== undefined || f?.returnedAt !== undefined ||
    f?.pickupRefusedAt !== undefined || f?.refusedAt !== undefined || f?.lostAt !== undefined
  );
}

/**
 * « Depuis combien de temps ? » — the founder's first question on a waiting
 * order, in market French, largest honest unit only: a figure like
 * « 2 j 3 h » reads as a logline; « 2 jours » reads as a fact he can act on.
 * Sub-minute is « à l'instant » — a just-paid order is news, not a delay.
 */
export function attenteDepuis(paidAt: string, nowMs: number): string {
  const t = Date.parse(paidAt);
  if (Number.isNaN(t)) return '';
  const mins = Math.floor((nowMs - t) / 60_000);
  if (mins < 1) return 'commandes.instant';
  // Law 6 (F-91): the units read from the catalog, where the copy-lint sees them.
  if (mins < 60) return tr('commandes.attente_min').replace('{n}', String(mins));
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? tr('commandes.attente_heure') : tr('commandes.attente_heures').replace('{n}', String(hours));
  const days = Math.floor(hours / 24);
  return days === 1 ? tr('commandes.attente_jour') : tr('commandes.attente_jours').replace('{n}', String(days));
}

const RETARDS = {
  'sera:ready': 'commandes.retard_sera_pret',
  'shop-plus:accepted': 'commandes.retard_storefront_accepte',
  'shop-plus:ready': 'commandes.retard_storefront_pret',
  'shop-plus:rejected': 'commandes.retard_storefront_refus',
} as const;

/**
 * A message this order's acts left for Shop+ or Séra and still not taken
 * past one hour (the book decides the hour): to whom and which, since its
 * first send on the Ouagadougou clock, then whether Boutik+ still tries. A
 * pair the board has no words for says nothing.
 */
export function lignesRetard(row: PaidOrderRow, maintenant: Date): string[] {
  const annulee = row.fulfillment?.refusPar === 'fondateur';
  return (row.undelivered ?? []).flatMap((m) => lignesDUnRetard(m, annulee, maintenant));
}

/** One late message, in the order page's words. MESSAGES-EN-RETARD: Incidents lists them in the same words. */
export function lignesDUnRetard(m: MessageEnRetard, annulee: boolean, maintenant: Date): string[] {
  const paire = `${m.to}:${m.fact}`;
  // The refusal the founder made himself is his cancellation, not the supplier's refusal.
  const cle = paire === 'shop-plus:rejected' && annulee ? 'commandes.retard_storefront_annulation' : (RETARDS as Record<string, string>)[paire];
  const quand = quandOuaga(m.since, maintenant);
  if (cle === undefined || quand === '') return [];
  // Only Shop+ ever refuses a message for good: one to Séra is never set aside.
  const suite = m.retrying ? 'commandes.retard_reessaie' : m.to === 'shop-plus' ? 'commandes.retard_arrete' : null;
  return [tr(cle).replace('{quand}', quand), ...(suite !== null ? [tr(suite)] : [])];
}

/**
 * The day each stage was reached, only for the stages the book holds: what he
 * reads when a supplier or buyer asks « c'était quand ? ».
 */
export function datesEtapes(row: PaidOrderRow): string[] {
  const f = row.fulfillment;
  const etapes = [
    ['commandes.acceptee_le', f?.acceptedAt],
    ['commandes.prete_le', f?.readyAt],
    ['commandes.livree_le', f?.deliveredAt],
  ] as const;
  return etapes.flatMap(([cle, iso]) => {
    const jour = iso === undefined ? '' : dateCourte(iso);
    return jour === '' ? [] : [tr(cle).replace('{date}', jour)];
  });
}

/** The waiting tone: calm under 4 h, insistent under 24 h, loud beyond — the
 *  trust test says the screen states urgency, it never manufactures it. */
export function tonAttente(paidAt: string, nowMs: number): 'calme' | 'appuye' | 'fort' {
  const t = Date.parse(paidAt);
  if (Number.isNaN(t)) return 'calme';
  const hours = (nowMs - t) / 3_600_000;
  if (hours < 4) return 'calme';
  if (hours < 24) return 'appuye';
  return 'fort';
}

/**
 * THE SUPPLIER'S NAME, « very noticeably visible » (founder's words). The
 * founder-entered card names them; without a card the supplierId is shown —
 * true, never invented — with `carteAbsente` so the screen can invite him to
 * name them once, right there.
 */
export interface NomFournisseur {
  readonly nom: string;
  readonly telephone: string;
  readonly carteAbsente: boolean;
}

export function nomFournisseur(
  supplierId: string,
  contacts: readonly SupplierContact[],
): NomFournisseur {
  const card = contacts.find((c) => c.supplierId === supplierId);
  if (card === undefined) return { nom: supplierId, telephone: '', carteAbsente: true };
  return { nom: card.name, telephone: card.phone, carteAbsente: false };
}

/**
 * SUIVI-VRAI-1 — where Séra's course on this order stands. An order sat under
 * « En route » from the moment he gave it to a rider, answered or not,
 * collected or not: `file` waits for a rider, `proposee` for his answer,
 * `ramassage` for his pickup, `route` is what « En route » means, and `retour`
 * is the way back to the supplier, which Séra knows before the book does. The
 * book's own handover (the supplier confirmed the rider's code) is `route`
 * whatever the board still shows of the pickup. `null`: Séra was not read, or
 * has no course.
 */
export interface CourseCommande {
  readonly etape: 'file' | 'proposee' | 'ramassage' | 'route' | 'retour';
  /** Custody's word that the rider has the parcel in hand. */
  readonly enMain: boolean;
  /** The rider's number, '' when Séra gave none. */
  readonly telephone: string;
  /** Until when his answer is awaited, '' when Séra gave none. */
  readonly reponseAvant: string;
}

export function courseCommande(row: PaidOrderRow, board: BoardSera | null): CourseCommande | null {
  if (board === null) return null;
  const a = board.affectations.find((x) => x.orderId === row.orderId);
  if (a === undefined) return board.queued.some((q) => q.orderId === row.orderId) ? { etape: 'file', enMain: false, telephone: '', reponseAvant: '' } : null;
  return {
    etape:
      a.ou === 'retour' ? 'retour'
      : row.fulfillment?.handedOverAt !== undefined ? 'route'
      : sansReponse(a.status) ? 'proposee'
      : a.ou === 'boutique' ? 'ramassage'
      : 'route',
    enMain: a.ou === 'coursier' || a.ou === 'retour',
    telephone: board.riders.find((r) => r.riderId === a.riderId)?.telephone ?? '',
    reponseAvant: a.reponseAvant ?? '',
  };
}

/** What his page says of an order under « En route »: with whom, and what is still to come. */
export function phraseCourse(course: CourseCommande | null, coursier: string | null): string {
  if (coursier === null) return tr('commandes.pill_en_route');
  if (course?.etape === 'ramassage') return tr('commandes.ramassage_ligne').replace('{n}', coursier);
  if (course?.etape !== 'proposee') return `${tr('commandes.en_route_avec')} ${coursier}`;
  const avant = new Date(course.reponseAvant);
  return Number.isNaN(avant.getTime())
    ? tr('commandes.proposee_ligne_sans_heure').replace('{n}', coursier)
    : tr('commandes.proposee_ligne').replace('{n}', coursier).replace('{heure}', heureOuaga(avant));
}

/**
 * Does this parcel come back to its supplier? The book writes it for every
 * course that failed at the door, with no reason — she refused it, was not
 * there, could not be found — so nothing here says which. Séra's round says it
 * first when he sent it back himself.
 */
export const colisRevientAuFournisseur = (row: PaidOrderRow, course: CourseCommande | null): boolean =>
  row.fulfillment?.refuseePorteAt !== undefined || course?.etape === 'retour';

/**
 * Is this order still waiting on its supplier? Then, and only then, its page
 * counts its waiting time and offers to note a call to him.
 */
export function attendFournisseur(row: PaidOrderRow, remboursement: RemboursementOperateur | undefined): boolean {
  const f = row.fulfillment;
  return (
    remboursement === undefined && f?.readyAt === undefined && f?.handedOverAt === undefined && f?.deliveredAt === undefined &&
    f?.returnedAt === undefined && f?.refuseePorteAt === undefined && f?.refusedAt === undefined &&
    f?.pickupRefusedAt === undefined && f?.lostAt === undefined
  );
}

/** What and where, on one line. A sale recorded without a name says its quartier alone, never its technical number. */
export const produitEtZone = (productName: string, zoneTo: string): string => [productName, zoneTo].filter((x) => x !== '').join(' · ');

/** One pill per row — where the order stands, in one word he can read in sun. */
export function pilluleCommande(
  row: PaidOrderRow,
  segment: SegmentCommandes,
  remboursement?: RemboursementOperateur,
  course: CourseCommande | null = null,
): { readonly label: string; readonly ton: 'attente' | 'ok' | 'alerte' } {
  // REMBOURSEMENT-2 — a refund that cannot finish by itself is the loudest fact.
  if (remboursement?.etat === 'bloque') return { label: 'commandes.pill_remb_bloque', ton: 'alerte' };
  if (remboursement?.etat === 'en_cours') return { label: 'commandes.pill_remb_en_cours', ton: 'attente' };
  if (remboursement?.etat === 'fait') return { label: 'commandes.pill_rembourse', ton: 'ok' };
  if (remboursement?.etat === 'rien') return { label: 'commandes.pill_rien_a_rembourser', ton: 'ok' };
  // REMBOURSABLE-1 — who ended it, said in one word: HIS cancel is never the
  // supplier's refusal, and a pickup refusal is the rider's.
  if (row.fulfillment?.refusedAt !== undefined) {
    return { label: row.fulfillment.refusPar === 'fondateur' ? 'commandes.pill_annulee' : 'commandes.pill_refusee', ton: 'alerte' };
  }
  if (row.fulfillment?.pickupRefusedAt !== undefined) return { label: 'commandes.pill_ramassage_refuse', ton: 'alerte' };
  if (segment === 'incidents') return { label: 'commandes.pill_incident', ton: 'alerte' };
  if (segment === 'terminees') return { label: 'commandes.pill_livree', ton: 'ok' };
  if (segment === 'en_route') {
    if (colisRevientAuFournisseur(row, course)) return { label: 'commandes.pill_revient', ton: 'attente' };
    if (course?.etape === 'proposee') return { label: 'commandes.pill_proposee', ton: 'attente' };
    if (course?.etape === 'ramassage') return { label: 'commandes.pill_ramassage', ton: 'attente' };
    return { label: 'commandes.pill_en_route', ton: 'ok' };
  }
  if (segment === 'pret') return course?.etape === 'file' ? { label: 'coursiers.course_attente', ton: 'attente' } : { label: 'commandes.pill_prete', ton: 'ok' };
  return row.fulfillment?.acceptedAt !== undefined
    ? { label: 'commandes.pill_acceptee', ton: 'attente' }
    : { label: 'commandes.pill_attente', ton: 'attente' };
}

/**
 * The refund pill of an order the supplier's book does not hold (money the
 * provider took after its payment had failed, refunded by Shop+): the same word
 * and tone the book's own card gives that state, so one refund never reads under
 * two names. `null` when Shop+'s row carries no refund. A state, never a franc.
 */
export function pilluleRemboursement(
  r: RemboursementOperateur | undefined,
): { readonly label: string; readonly ton: 'attente' | 'ok' | 'alerte' } | null {
  if (r?.etat === 'bloque') return { label: 'commandes.pill_remb_bloque', ton: 'alerte' };
  if (r?.etat === 'en_cours') return { label: 'commandes.pill_remb_en_cours', ton: 'attente' };
  if (r?.etat === 'fait') return { label: 'commandes.pill_rembourse', ton: 'ok' };
  if (r?.etat === 'rien') return { label: 'commandes.pill_rien_a_rembourser', ton: 'ok' };
  return null;
}

/** REMBOURSEMENT-2 — why a refund is blocked, in his words (a catalog key). */
export function raisonBlocage(r: RemboursementOperateur | undefined): string | null {
  if (r?.etat !== 'bloque') return null;
  return r.raison === 'refus_du_prestataire'
    ? 'commandes.remb_bloque_prestataire'
    : r.raison === 'sans_confirmation'
      ? 'commandes.remb_bloque_sans_confirmation'
      : 'commandes.remb_bloque_illisible';
}

/**
 * « À vérifier » — the second pill, beside the one that says where the order
 * stands (never in its place: a blocked refund and an alert are two facts).
 * Absent when Shop+'s row says there is nothing to check.
 */
export function pilluleAVerifier(av: AVerifier | undefined): { readonly label: string; readonly ton: 'alerte' } | null {
  return av === undefined ? null : { label: 'commandes.pill_a_verifier', ton: 'alerte' };
}

/** One alert in his words, with how long ago it was raised when Shop+ gave a time. */
export function phraseAlerte(e: ElementAVerifier, nowMs: number): { readonly phrase: string; readonly quand: string | null } {
  const phrase = tr(`commandes.alerte_${e.classe}`);
  if (e.le === undefined) return { phrase, quand: null };
  const d = attenteDepuis(e.le, nowMs);
  if (d === '') return { phrase, quand: null };
  return { phrase, quand: d === 'commandes.instant' ? tr(d) : tr('commandes.a_verifier_il_y_a').replace('{d}', d) };
}

/** What the record's cap could not keep, said once under the items — with no
 *  number: a full record counts redeliveries again, so a figure could be false. */
export function phraseCoupees(coupees: number): string | null {
  return coupees > 0 ? tr('commandes.a_verifier_coupees') : null;
}

/**
 * The orders to check: every key-C row carrying alerts, counted once per order
 * whether it sits in the supplier's book or in the block above the segments.
 * `horsCarnet` keeps Shop+'s order for the rows the book does not hold yet.
 */
export function aVerifierCommandes(
  livraisons: ReadonlyMap<string, LivraisonRow>,
  bookOrderIds: ReadonlySet<string>,
): { readonly total: number; readonly horsCarnet: readonly LivraisonRow[] } {
  const avec = [...livraisons.values()].filter((r) => r.aVerifier !== undefined);
  return { total: avec.length, horsCarnet: avec.filter((r) => !bookOrderIds.has(r.orderId)) };
}

/**
 * COMMANDE-RETROUVEE-1 — an order as the buyer reads it out: « Réf. A7F877 »,
 * the last six letters or digits of its number, in capitals. Shop+'s own rule
 * (its buyer pages, `referenceCourte`), copied, so both sides say one word for
 * one order. Six characters are not unique: shown and searched with, never a key.
 */
export function referenceCourte(orderId: string): string {
  return orderId.replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase();
}

/** « Réf. A7F877 »: the order's name in every room of the console. */
export const reference = (orderId: string): string => tr('commandes.reference').replace('{ref}', referenceCourte(orderId));

/** Accents and capitals folded, as the Catalogue's search folds them. */
const plier = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Letters and digits only: a reference is read out in pairs, a number is pasted with its dashes, and « Patte d’Oie »
 *  is typed with the other apostrophe, or with none. */
const colle = (s: string): string => plier(s).replace(/[^a-z0-9]/g, '');
/** Marks nobody sees, that a phone puts around a number or a text it copies. */
const INVISIBLES = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

export interface CommandesTrouvees {
  readonly commandes: readonly PaidOrderRow[];
  /** Orders Shop+ holds that his book does not (unpaid, failed, or retired from it). */
  readonly horsCarnet: readonly LivraisonRow[];
  /** He typed a phone number, whole or nearly — a reference has six characters, and six digits may be one. */
  readonly parNumero: boolean;
}

/**
 * COMMANDE-RETROUVEE-1 — the orders one search finds, `null` when nothing is
 * typed. What a buyer can say is her reference or her phone; what he knows is
 * the supplier, the product or the quartier: every word he types must be in
 * them. An order out of his book answers to her reference or her phone alone,
 * so a search by place never fills with orders nobody paid; one Shop+ flags is
 * on his list already, and the quartier on its card finds it too.
 */
export function chercherCommandes(
  saisie: string,
  orders: readonly PaidOrderRow[],
  contacts: readonly SupplierContact[],
  /** The key-C rows, `null` while they are not read: they alone hold her phone. */
  livraisons: ReadonlyMap<string, LivraisonRow> | null,
): CommandesTrouvees | null {
  const texte = plier(saisie.replace(INVISIBLES, '').trim());
  if (texte === '') return null;
  // Her screens say « Numéro de commande : A7F877 » once she has ordered, « Réf. A7F877 » from then on.
  const ref = colle(texte.replace(/^(?:(?:numero de commande|ref(?:erence)?)[\s.:]+|#)/, ''));
  // Eight digits are a whole number here; the country code in front is not part of what is compared.
  const chiffres = /^[\d\s+().\u2010-\u2015\u2212-]+$/.test(texte)
    ? texte.replace(/^[\s(]*(?:\+|00)\s*226/, '').replace(/\D/g, '').slice(-8)
    : '';
  const mots = texte.split(/\s+/).map(colle).filter((m) => m !== '');
  /** Every word he typed is in these ones. */
  const parMots = (...connus: readonly string[]): boolean => {
    const connu = colle(connus.join(' '));
    return mots.length > 0 && mots.every((m) => connu.includes(m));
  };
  const parReference = (orderId: string): boolean =>
    ref !== '' && (colle(referenceCourte(orderId)).includes(ref) || (ref.length > 6 && colle(orderId).includes(ref)));
  const parTelephone = (tel: string | undefined): boolean => chiffres.length >= 4 && (tel ?? '').replace(/\D/g, '').includes(chiffres);
  const rows = [...(livraisons?.values() ?? [])];
  const commandes = orders.filter((o) => {
    const qui = nomFournisseur(o.supplierId, contacts);
    return (
      parReference(o.orderId) || parTelephone(qui.telephone) || parTelephone(livraisons?.get(o.orderId)?.contact?.phone) ||
      parMots(o.productName, qui.nom, o.supplierId, o.zoneTo)
    );
  });
  const carnet = new Set(orders.map((o) => o.orderId));
  return {
    commandes,
    horsCarnet: rows.filter((r) => !carnet.has(r.orderId) && (
      parReference(r.orderId) || parTelephone(r.contact?.phone) || (r.aVerifier !== undefined && parMots(r.zoneTo))
    )),
    parNumero: chiffres.length > 6,
  };
}

const HORS_CARNET: Readonly<Record<string, string>> = {
  quote_issued: 'commandes.hors_pas_confirmee',
  reserved: 'commandes.hors_pas_confirmee',
  payment_pending: 'commandes.hors_pas_confirmee',
  payment_failed: 'commandes.hors_echec',
  cancelled: 'commandes.hors_annulee',
  paid: 'commandes.hors_confirmee',
  confirmed: 'commandes.hors_confirmee',
};

/**
 * Why an order Shop+ holds is not in his book, in Shop+'s own state (a catalog
 * key). A refund or an alert already says more, and a state this console does
 * not know is not guessed: both keep the plain « not in the book ».
 */
export function raisonHorsCarnet(r: LivraisonRow): string {
  const dit = r.aVerifier === undefined && r.remboursement === undefined ? HORS_CARNET[r.state] : undefined;
  return dit ?? 'commandes.a_verifier_hors_carnet';
}
