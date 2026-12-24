import type { CommandeRow, ProduitRow, ReadyResult } from './service';
import { previewSellerNet } from '../supply/preview';
import { fenetreVente } from '../supply/produits-view';

/**
 * READINESS-WIRE-1b-ii — every decision the fournisseur screen renders, PURE
 * (the produits-real pattern, fourth application). The 5-second test for its
 * owner — a supplier, mid-literacy, hot phone: « which of my orders need my
 * hands right now? » One primary action per card, dictated by the TRUE state:
 * accept it, or ready it, or nothing (it is done as far as the platform can
 * prove).
 */

export type FournisseurRead =
  | { readonly kind: 'loading' }
  | { readonly kind: 'not_configured' }
  | { readonly kind: 'bad_code' }
  /** `horsLigne`: the phone had no network when the read could not leave. */
  | { readonly kind: 'failed'; readonly horsLigne?: true }
  | { readonly kind: 'ok'; readonly rows: readonly CommandeRow[] };

/** The card's one primary action follows the order's true state. */
export type EtapeCommande =
  /** Paid, not yet accepted — « Accepter la commande » is the action. */
  | 'a_accepter'
  /** Accepted, not yet readied — « Produit prêt » (photo) is the action. */
  | 'a_preparer'
  /** Readiness confirmed with evidence — the colis waits for the coursier,
   *  and the ramassage check is the one act left on this card. */
  | 'prete'
  /**
   * BOUTIK-SUIVI (founder, 2026-08-09) — his own ramassage check CONFIRMED,
   * so the colis left his hands: « the product leaves from commandes screen
   * to that en route screen ». Nothing to do; the road is Séra's now.
   */
  | 'en_route'
  /** Séra delivered it and the fact reached us: « livré et terminé ». */
  | 'livree'
  /**
   * RETOUR-VIVANT-1 (Séra SE6.2) — the buyer refused and the coursier brought
   * the colis BACK; his own confirmed RETURN code marks it. Terminal, like
   * livrée: nothing to do, the colis is in his hands again. It sits in the
   * « Livré et terminé » archive with its own sentence — the zone's meaning
   * is « done as far as the platform can prove », and a return is done.
   */
  | 'retournee'
  /**
   * REMBOURSEMENT-2 — HE refused it (« je ne peux pas fournir »): terminal,
   * nothing to do, the buyer is refunded. In the archive with its own
   * sentence, like a return.
   */
  | 'refusee'
  /**
   * REMBOURSABLE-1 (AUDIT-B+2 F-02) — the FOUNDER cancelled it (« Annuler et
   * rembourser »). Terminal like his own refusal, with its own sentence: he
   * never reads « vous avez refusé » about an act he did not do.
   */
  | 'annulee'
  /**
   * REMBOURSABLE-1 (AUDIT-B+2 F-08) — the rider REFUSED the colis at pickup.
   * Terminal: the order is cancelled, the buyer refunded, the colis stays with
   * him — so no « en route », and no return code to type (it never left).
   */
  | 'ramassage_refuse'
  /**
   * Founder choice 4 — Séra declared the parcel lost. Terminal: the buyer is
   * refunded, nothing is taken from him, and there is nothing for him to do.
   */
  | 'perdue';

/**
 * BOUTIK-SUIVI — the three screens the founder asked for, as data. A zone is
 * a FILTER over the one list, never a second read: the same `/fulfillment/mine`
 * answer feeds all three, so a row cannot appear in two places or vanish
 * between them.
 */
export type ZoneCommandes = 'commandes' | 'en_route' | 'livrees';

const ZONE_DE: Record<EtapeCommande, ZoneCommandes> = {
  a_accepter: 'commandes',
  a_preparer: 'commandes',
  prete: 'commandes',
  en_route: 'en_route',
  livree: 'livrees',
  retournee: 'livrees',
  refusee: 'livrees',
  annulee: 'livrees',
  ramassage_refuse: 'livrees',
  perdue: 'livrees',
};

/** Each zone's own empty sentence — « rien à faire » and « rien en route »
 *  are different facts, and a supplier reads the difference. */
const ZONE_VIDE: Record<ZoneCommandes, string> = {
  commandes: 'fournisseur.vide',
  en_route: 'fournisseur.vide_en_route',
  livrees: 'fournisseur.vide_livrees',
};

/**
 * ⚠ AND « NOTHING TO DO » IS NOT « NO ORDERS » (verifier, 2026-08-10). The
 * Commandes screen kept one sentence — « Aucune commande pour l'instant. Dès
 * qu'un client paie, elle apparaît ici. » — which became a lie the moment his
 * orders merely MOVED to the two new screens: he has commandes, they are on
 * the road. An empty zone over a non-empty book says so.
 */
const ZONE_VIDE_MAIS_ACTIF: Partial<Record<ZoneCommandes, string>> = {
  commandes: 'fournisseur.vide_a_faire',
};

export interface CommandeVue extends CommandeRow {
  readonly etape: EtapeCommande;
}

/**
 * COLIS-FOURNISSEUR-1 — what his screen shows: one card per order alone, and
 * ONE card per colis (founder ruling 2026-09-23; B6.2 as amended: « made
 * ready in ONE act — one photo, one confirmation per order under it »). A
 * colis's step is its LEAST advanced article that he did not refuse: the
 * card asks for the next act the bag still needs, and an article refused
 * inside it stays listed there with its own line.
 */
export type CarteFournisseur =
  | { readonly kind: 'commande'; readonly commande: CommandeVue }
  | {
      readonly kind: 'colis';
      readonly packageId: string;
      readonly etape: EtapeCommande;
      readonly articles: readonly CommandeVue[];
    };

export type FournisseurVue =
  | { readonly kind: 'loading'; readonly message: string }
  | { readonly kind: 'not_configured'; readonly message: string }
  | { readonly kind: 'bad_code'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'empty'; readonly message: string }
  | {
      readonly kind: 'liste';
      /** Orders needing the supplier's HANDS first (à accepter, then à
       *  préparer, oldest paid first inside each) — then the done ones,
       *  newest first: the work stays above the archive. */
      readonly commandes: readonly CommandeVue[];
      /** COLIS-FOURNISSEUR-1 — the same rows, as the cards he sees: an order
       *  alone is its own card, a colis is ONE card holding its articles. */
      readonly cartes: readonly CarteFournisseur[];
      /** How many need an act — the screen's honest headline number (a
       *  colis is one act for him, so it counts once). */
      readonly aFaire: number;
    };

/**
 * The order's true state, read from the marks the book keeps — never from
 * anything this app remembers. LATEST MARK WINS, in the road's own order:
 * delivered beats handed-over beats ready beats accepted.
 */
export function etapeOf(row: CommandeRow): EtapeCommande {
  // His refusal — or the founder's cancel — ends the order before any road
  // began (both close at « prêt »).
  if (row.fulfillment?.refusedAt !== undefined) return row.fulfillment.refusPar === 'fondateur' ? 'annulee' : 'refusee';
  // The rider's refusal at pickup ends it AFTER his handover check: it outranks
  // the handover, or the card would say the rider has the colis forever.
  if (row.fulfillment?.pickupRefusedAt !== undefined) return 'ramassage_refuse';
  // Séra's declaration ends the road it was on: never « en route » again.
  if (row.fulfillment?.lostAt !== undefined) return 'perdue';
  if (row.fulfillment?.deliveredAt !== undefined) return 'livree';
  // A return ends the road after the handover, as a delivery does: the
  // colis is back in his hands, and « en route » would be a lie.
  if (row.fulfillment?.returnedAt !== undefined) return 'retournee';
  // RETOUR-RAYON-1 — refused at the buyer's door, it left his hands even when
  // he never confirmed the pickup: « en route » back to him, where his return
  // code is asked for (and is what puts the unit back on sale).
  if (row.fulfillment?.handedOverAt !== undefined || row.fulfillment?.refuseePorteAt !== undefined) return 'en_route';
  if (row.fulfillment?.readyAt !== undefined) return 'prete';
  if (row.fulfillment?.acceptedAt !== undefined) return 'a_preparer';
  return 'a_accepter';
}

/**
 * RETOUR-RAYON-1 (verifier MAJOR) — a colis on the road whose every article
 * still on it was refused at the buyer's door is coming BACK: « Séra s'occupe
 * de la livraison » would be untrue of it.
 */
export function colisRevient(articles: readonly CommandeVue[]): boolean {
  const surLaRoute = articles.filter((a) => a.etape === 'en_route');
  return surLaRoute.length > 0 && surLaRoute.every((a) => a.fulfillment?.refuseePorteAt !== undefined);
}

/**
 * RETOUR-RAYON-1 (founder ruling 2026-09-28: « back on sale when supplier
 * confirms it ») — the one sentence for where a refused unit stands on its way
 * back to sale, or null when nothing goes back (a fault that never sends it
 * home, or an order never refused at the door).
 */
export function phraseRemise(row: CommandeRow): string | null {
  const r = row.fulfillment?.remiseEnVente;
  return r === 'au_retour' ? 'fournisseur.remise_au_retour'
    : r === 'en_cours' ? 'fournisseur.remise_en_cours'
      : r === 'faite' ? 'fournisseur.remise_faite'
        : null;
}

/**
 * FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-09) — the payment way (« Tout est payé » /
 * « Reste à payer à la porte ») is a fact about an order STILL MOVING. On a
 * delivered one nothing is left to pay, and on a refused or returned one « tout
 * est payé » would sit beside « le client sera remboursé ». His price is shown
 * on its own line at every stage; this line only while the order moves.
 */
export function modeVisible(etape: EtapeCommande): boolean {
  return etape === 'a_accepter' || etape === 'a_preparer' || etape === 'prete' || etape === 'en_route';
}

const ETAPE_RANK: Record<EtapeCommande, number> = {
  a_accepter: 0, a_preparer: 1, prete: 2, en_route: 3, livree: 4, retournee: 4, refusee: 4, annulee: 4, ramassage_refuse: 4, perdue: 4,
};

/** Rows that need no act read as an archive — newest first. */
const ARCHIVE: readonly EtapeCommande[] = ['prete', 'en_route', 'livree', 'retournee', 'refusee', 'annulee', 'ramassage_refuse', 'perdue'];

/** REMBOURSABLE-1 — the steps that end an article OFF the road (his refusal,
 *  the founder's cancel, the rider's refusal at pickup): a colis's step is read
 *  from its other articles, and each of these keeps its own line on the card. */
export const HORS_ROUTE: readonly EtapeCommande[] = ['refusee', 'annulee', 'ramassage_refuse'];

/** COLIS-FOURNISSEUR-1 — the colis's one step: its least advanced article he
 *  did not refuse (a delivered bag with one article home reads « revenu »). */
export function etapeDuColis(articles: readonly CommandeVue[]): EtapeCommande {
  const vivants = articles.filter((a) => !HORS_ROUTE.includes(a.etape));
  if (vivants.length === 0) {
    // Nothing left on the road: the bag says how it ended — the rider's
    // refusal first (it is the one that happened to the colis itself).
    if (articles.some((a) => a.etape === 'ramassage_refuse')) return 'ramassage_refuse';
    if (articles.some((a) => a.etape === 'annulee')) return 'annulee';
    return 'refusee';
  }
  const min = Math.min(...vivants.map((a) => ETAPE_RANK[a.etape]));
  const au = vivants.filter((a) => ETAPE_RANK[a.etape] === min).map((a) => a.etape);
  if (min === ETAPE_RANK.livree) {
    // A bag Séra declared lost says so, never « livré ».
    if (vivants.some((a) => a.etape === 'perdue')) return 'perdue';
    return vivants.some((a) => a.etape === 'retournee') ? 'retournee' : 'livree';
  }
  return au[0]!;
}

/** COLIS-FOURNISSEUR-1 — the articles « Accepter le colis » accepts. */
export function aAccepterDuColis(articles: readonly CommandeVue[]): string[] {
  return articles.filter((a) => a.etape === 'a_accepter').map((a) => a.orderId);
}

/**
 * S-08/T10 — a colis the book holds HALF accepted: how many of the articles
 * still in play it holds as accepted, out of how many. Read from the book's
 * marks only, so the card never claims an acceptance the book did not make;
 * null when none or all are.
 */
export function acceptesDuColis(articles: readonly CommandeVue[]): { readonly a: number; readonly m: number } | null {
  const vivants = articles.filter((x) => !HORS_ROUTE.includes(x.etape));
  const a = vivants.filter((x) => x.etape !== 'a_accepter').length;
  return a > 0 && a < vivants.length ? { a, m: vivants.length } : null;
}

/**
 * S-22 — the day a finished order ended, in the words of HOW it ended, read
 * from the row's own mark for that end (the founder's cancel and his own
 * refusal share `refusedAt`; `etapeOf` already told them apart).
 */
export function finDe(row: CommandeVue): { readonly cle: string; readonly iso: string } | null {
  const f = row.fulfillment;
  const [cle, iso]: readonly [string | null, string | undefined] =
    row.etape === 'livree' ? ['fournisseur.livre_le', f?.deliveredAt]
    : row.etape === 'retournee' ? ['fournisseur.revenu_le', f?.returnedAt]
    : row.etape === 'refusee' ? ['fournisseur.refuse_le', f?.refusedAt]
    : row.etape === 'annulee' ? ['fournisseur.annule_le', f?.refusedAt]
    : row.etape === 'ramassage_refuse' ? ['fournisseur.pas_pris_le', f?.pickupRefusedAt]
    : row.etape === 'perdue' ? ['fournisseur.perdu_le', f?.lostAt]
    : [null, undefined];
  return cle === null || iso === undefined ? null : { cle, iso };
}

/** A colis ended when the last of its articles ended the way its card says. */
export function finDeCarte(c: CarteFournisseur): { readonly cle: string; readonly iso: string } | null {
  if (c.kind === 'commande') return finDe(c.commande);
  const fins = c.articles.filter((a) => a.etape === c.etape).map(finDe).filter((x) => x !== null);
  return fins.sort((x, y) => (x.iso < y.iso ? 1 : -1))[0] ?? null;
}

/** The rows as his cards: a colis's articles gathered on one card, in the
 *  order the package lists them. */
function cartesDe(rows: readonly CommandeVue[]): CarteFournisseur[] {
  const cartes: CarteFournisseur[] = [];
  const vus = new Set<string>();
  for (const c of rows) {
    if (c.colis === undefined) {
      cartes.push({ kind: 'commande', commande: c });
      continue;
    }
    if (vus.has(c.colis.packageId)) continue;
    vus.add(c.colis.packageId);
    const ordre = c.colis.orderIds;
    const articles = rows
      .filter((r) => r.colis?.packageId === c.colis!.packageId)
      .sort((a, b) => ordre.indexOf(a.orderId) - ordre.indexOf(b.orderId));
    cartes.push({ kind: 'colis', packageId: c.colis.packageId, etape: etapeDuColis(articles), articles });
  }
  return cartes;
}

/** A finished order (« Historique »). The first page of her list carries every
 *  order still moving, so a remembered moving row that a fresh first page no
 *  longer carries is out of date; only finished ones are worth keeping. */
export const ligneFinie = (row: CommandeRow): boolean => ZONE_DE[etapeOf(row)] === 'livrees';

export const etapeDeCarte = (c: CarteFournisseur): EtapeCommande => (c.kind === 'colis' ? c.etape : c.commande.etape);
const paidAtDeCarte = (c: CarteFournisseur): string =>
  c.kind === 'colis' ? c.articles.map((a) => a.paidAt).sort()[0] ?? '' : c.commande.paidAt;

export function fournisseurVue(read: FournisseurRead, zone: ZoneCommandes = 'commandes'): FournisseurVue {
  if (read.kind === 'loading') return { kind: 'loading', message: 'fournisseur.chargement' };
  if (read.kind === 'not_configured') return { kind: 'not_configured', message: 'fournisseur.non_configure' };
  if (read.kind === 'bad_code') return { kind: 'bad_code', message: 'fournisseur.code_refuse' };
  if (read.kind === 'failed') return { kind: 'failed', message: read.horsLigne ? 'fournisseur.hors_ligne_vide' : 'fournisseur.echec' };
  const cartes = cartesDe(read.rows.map((r) => ({ ...r, etape: etapeOf(r) })))
    .filter((c) => ZONE_DE[etapeDeCarte(c)] === zone)
    .sort((a, b) => {
      const ea = etapeDeCarte(a);
      const eb = etapeDeCarte(b);
      if (ETAPE_RANK[ea] !== ETAPE_RANK[eb]) return ETAPE_RANK[ea] - ETAPE_RANK[eb];
      // inside the work: oldest paid first (the longest-waiting buyer wins);
      // inside the done: newest first (the archive reads backwards).
      const pa = paidAtDeCarte(a);
      const pb = paidAtDeCarte(b);
      return ARCHIVE.includes(ea) ? (pa < pb ? 1 : -1) : (pa < pb ? -1 : 1);
    });
  const commandes = cartes.flatMap((c) => (c.kind === 'colis' ? c.articles : [c.commande]));
  // EMPTY IS PER ZONE (BOUTIK-SUIVI): « aucune commande » on a screen whose
  // orders have all moved on would be a lie about the book, not about the
  // zone — each screen says what IT is missing.
  if (commandes.length === 0) {
    const actif = read.rows.length > 0 ? ZONE_VIDE_MAIS_ACTIF[zone] : undefined;
    return { kind: 'empty', message: actif ?? ZONE_VIDE[zone] };
  }
  return {
    kind: 'liste',
    commandes,
    cartes,
    aFaire: cartes.filter((c) => !ARCHIVE.includes(etapeDeCarte(c))).length,
  };
}

/**
 * BOUTIK-R2 « Accueil » (founder card 2026-12-13: the supplier page opens on
 * it) — the four counts and the next parcels, read from the SAME list the
 * Commandes screen shows, so the two can never disagree. A parcel counts
 * once. « Retours » are the parcels on the road that are coming back to her.
 */
export interface AccueilVue {
  readonly aAccepter: number;
  readonly aPreparer: number;
  readonly aRemettre: number;
  readonly retours: number;
  /** Work first (in the Commandes order), then the returns. */
  readonly prochaines: readonly { readonly carte: CarteFournisseur; readonly zone: 'commandes' | 'en_route' }[];
}

export const revientCarte = (c: CarteFournisseur): boolean =>
  c.kind === 'colis' ? colisRevient(c.articles) : c.commande.fulfillment?.refuseePorteAt !== undefined;

export function accueilVue(read: FournisseurRead): AccueilVue | null {
  if (read.kind !== 'ok') return null;
  const travail = fournisseurVue(read, 'commandes');
  const route = fournisseurVue(read, 'en_route');
  const cartes = travail.kind === 'liste' ? travail.cartes : [];
  const retours = (route.kind === 'liste' ? route.cartes : []).filter(revientCarte);
  const nb = (e: EtapeCommande): number => cartes.filter((c) => etapeDeCarte(c) === e).length;
  return {
    aAccepter: nb('a_accepter'),
    aPreparer: nb('a_preparer'),
    aRemettre: nb('prete'),
    retours: retours.length,
    prochaines: [
      ...cartes.map((carte) => ({ carte, zone: 'commandes' as const })),
      ...retours.map((carte) => ({ carte, zone: 'en_route' as const })),
    ],
  };
}

/* ───────────── the « Produit prêt » flow, as a pure reducer ───────────── */

/**
 * The flow is Law-7 honest at every step: nothing is ever shown as done
 * before the book says so, and every server refusal keeps its own name —
 * because each one asks a DIFFERENT act of the supplier (expired → simply
 * try again, fresh challenge fetched silently; terms mismatch → call the
 * founder; already ready → nothing, it worked).
 */
export type PretUi =
  | { readonly etat: 'repos' }
  /** The photo is chosen and shown; « Envoyer la preuve » is armed. */
  | { readonly etat: 'photo_choisie'; readonly orderId: string; readonly previewUri: string }
  /** Challenge + upload + confirmation in flight — one spinner, one sentence. */
  | { readonly etat: 'envoi'; readonly orderId: string }
  /**
   * FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-22) — a refusal that another tap can
   * cure KEEPS the photo he chose (`previewUri`): the card goes on showing it
   * with « Envoyer la preuve » armed, so « Réessayez » and « Appuyez à nouveau
   * sur Envoyer la preuve » name a button that is on screen. A refusal no
   * retry can cure (terms mismatch, not his order) drops it, as before.
   */
  | { readonly etat: 'refus'; readonly orderId: string; readonly messageKey: string; readonly previewUri?: string };

export const PRET_REPOS: PretUi = { etat: 'repos' };

/** One flow at a time: choosing a photo while another order sends is ignored. */
export function pretChoisir(ui: PretUi, orderId: string, previewUri: string): PretUi | null {
  if (ui.etat === 'envoi') return null;
  return { etat: 'photo_choisie', orderId, previewUri };
}

export function pretEnvoyer(ui: PretUi): PretUi | null {
  if (ui.etat === 'repos' || pretPhotoEnMain(ui) === null) return null;
  return { etat: 'envoi', orderId: ui.orderId };
}

/** The photo the card still holds, ready to send — chosen, or kept through a
 *  refusal a retry can cure (F-22). `null` means « Choisir la photo » is the act. */
export function pretPhotoEnMain(ui: PretUi): string | null {
  if (ui.etat === 'photo_choisie') return ui.previewUri;
  if (ui.etat === 'refus') return ui.previewUri ?? null;
  return null;
}

/**
 * FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-21) — the photo he picked could not be
 * opened (a format this phone cannot decode, or bytes the privacy strip
 * cannot prove clean): its own sentence on HIS card, never a silent dead tap.
 * `null` while another card is sending, so a refusal on card B can never
 * overwrite card A's send in flight.
 */
export function pretPhotoRefusee(ui: PretUi, orderId: string, messageKey: string): PretUi | null {
  if (ui.etat === 'envoi') return null;
  return { etat: 'refus', orderId, messageKey };
}

export type PretIssue =
  | { readonly ui: PretUi; readonly then: 'refresh' }
  | { readonly ui: PretUi; readonly then: 'bad_code' }
  | { readonly ui: PretUi; readonly then: 'none' };

/** Every refusal, its own sentence — the mapping the tests pin. */
export function pretRefusKey(reason: Exclude<Exclude<ReadyResult, { ok: true }>['reason'], 'annulee'>): string {
  switch (reason) {
    case 'challenge_expired':
    case 'challenge_missing_or_mismatched':
    case 'challenge_already_used':
      return 'fournisseur.pret_defi_perime';
    case 'locked_terms_mismatch':
      return 'fournisseur.pret_termes';
    case 'not_accepted':
      return 'fournisseur.pret_pas_acceptee';
    case 'already_ready':
      return 'fournisseur.pret_deja';
    case 'not_yours_or_unknown':
    case 'not_canonical_or_foreign_secret':
      return 'fournisseur.pret_impossible';
    // PREUVE-PRETE-1 (F-39) — the door did not find an uploaded photo; the
    // next send uploads it afresh, so it is the photo sentence and a retry
    case 'photo_not_uploaded':
      return 'fournisseur.pret_photo_echec';
    case 'bad_code':
    case 'unreachable':
      return 'fournisseur.pret_echec';
  }
}

/** The refusals another send can cure — the photo stays in his hand (F-22). */
const PRET_RETENTABLE: readonly string[] = [
  'photo_echec', 'photo_not_uploaded', 'unreachable', 'challenge_expired', 'challenge_missing_or_mismatched', 'challenge_already_used',
];

export function pretIssue(
  orderId: string,
  result: ReadyResult | { readonly ok: false; readonly reason: 'photo_echec' },
  previewUri?: string,
): PretIssue {
  if ('ok' in result && result.ok) return { ui: PRET_REPOS, then: 'refresh' };
  if (result.reason === 'bad_code') return { ui: PRET_REPOS, then: 'bad_code' };
  if (result.reason === 'already_ready') return { ui: PRET_REPOS, then: 'refresh' }; // it IS ready — show the truth
  // Boutik+ cancelled it: the re-read turns the card into the cancelled one, never a retry.
  if (result.reason === 'annulee') return { ui: PRET_REPOS, then: 'refresh' };
  const garde = previewUri !== undefined && PRET_RETENTABLE.includes(result.reason) ? { previewUri } : {};
  if (result.reason === 'photo_echec') {
    return { ui: { etat: 'refus', orderId, messageKey: 'fournisseur.pret_photo_echec', ...garde }, then: 'none' };
  }
  return { ui: { etat: 'refus', orderId, messageKey: pretRefusKey(result.reason), ...garde }, then: 'none' };
}


/* ───────────── LISTER-POUR-1c — « Mes produits », pure ───────────── */

/**
 * The founder lists; the supplier WATCHES. This view can express no edit —
 * not as a hidden button, but structurally: there is no action in the shape.
 * Every state is named; « we could not read your products » and « you have no
 * products yet » are different sentences (the honest-states law).
 */
export type ProduitsRead =
  | { readonly kind: 'loading' }
  | { readonly kind: 'not_configured' }
  | { readonly kind: 'bad_code' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ok'; readonly rows: readonly ProduitRow[] };

export interface ProduitVue extends ProduitRow {
  /** The one status sentence under the name: live, or WHY not — the wire's
   *  own reason mapped to his words, never re-derived locally. */
  readonly etatKey: string;
  /** STOCK-VRAI-1 (F-12) — the date `etatKey` or `jusquKey` carries, '' when none. */
  readonly etatDate: string;
  /** STOCK-VRAI-1 (F-12) — « En ligne jusqu'au … » under a live product; null otherwise. */
  readonly jusqu: string | null;
  /** RECOIT-PAR-VENTE-1 — what one sale leaves him; null when it cannot be told. */
  readonly recoit: RecoitVente | null;
}

/** RECOIT-PAR-VENTE-1 — price − commission − fee = net, each term the canon's own. */
export interface RecoitVente {
  readonly commission: number;
  readonly frais: number;
  readonly net: number;
}

export type ProduitsVue =
  | { readonly kind: 'loading'; readonly message: string }
  | { readonly kind: 'not_configured'; readonly message: string }
  | { readonly kind: 'bad_code'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'empty'; readonly message: string }
  | { readonly kind: 'liste'; readonly produits: readonly ProduitVue[]; readonly enLigne: number };

/** Each wire reason, its own sentence — pinned one by one in the tests. */
export function produitEtatKey(reason: ProduitRow['hiddenReason']): string {
  switch (reason) {
    case undefined:
      return 'fournisseur.produit_en_ligne';
    case 'product_not_active':
    case 'offer_not_active':
    // a reason this app does not know yet: the plain fact, never a cause it cannot name
    case 'raison_inconnue':
      return 'fournisseur.produit_retire';
    case 'product_not_approved':
      return 'fournisseur.produit_en_attente';
    case 'offer_not_effective':
      return 'fournisseur.produit_pas_encore';
    // PAS DE PHOTO, PAS EN VENTE — the founder's team adds the photo, so the
    // sentence names who, and asks nothing of him.
    case 'no_photo':
      return 'fournisseur.produit_sans_photo';
    // FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-07) — STOCK-JOURNAL-1's freeze. The
    // cause only: the founder confirms stock, so there is no act to ask of him.
    case 'stock_unconfirmed':
      return 'fournisseur.produit_stock_gele';
    // Shop+ leaves out any product whose name looks like a phone number.
    case 'looks_like_phone':
      return 'fournisseur.produit_nom_numero';
    // ARRET-CATEGORIE-1 — the whole category, never a fault of this product:
    // the sentence names who stopped it, and asks nothing of him.
    case 'category_stopped':
      return 'fournisseur.produit_categorie_arretee';
  }
}

/**
 * STOCK-VRAI-1 (AUDIT-B+2 F-12) — the state sentence, with the side of its year
 * when the window is why it is hidden and the row carries the dates. The same
 * pure rule as his founder's fiche (`fenetreVente`).
 */
export function produitEtat(row: ProduitRow, nowMs: number): { readonly etatKey: string; readonly etatDate: string; readonly jusqu: string | null } {
  const f = fenetreVente(row, nowMs);
  if (f?.kind === 'finie') return { etatKey: 'fournisseur.produit_fenetre_finie', etatDate: f.date, jusqu: null };
  if (f?.kind === 'pas_encore') return { etatKey: 'fournisseur.produit_fenetre_pas_encore', etatDate: f.date, jusqu: null };
  return { etatKey: produitEtatKey(row.hiddenReason), etatDate: '', jusqu: f?.kind === 'en_ligne' ? f.date : null };
}

/**
 * RECOIT-PAR-VENTE-1 (Boutik+ Build-Spec B+4: the supplier « sees `sellerNet`
 * and receivable examples using the 5.4 waterfall ») — reckoned by the canon's
 * waterfall, through the same call the founder's listing form makes.
 *
 * Null, and only his price is said, when the commission did not arrive, when
 * the price is negative (the canon throws on it, and a throw here would blank
 * his whole page), and when nothing would be left: that product is off sale.
 */
export function recoitParVente({ basePrice, resellerCommission }: ProduitRow): RecoitVente | null {
  if (resellerCommission === undefined || basePrice < 0) return null;
  const { sellerPlatformFeeFcfa: frais, sellerNetFcfa: net } = previewSellerNet(basePrice, resellerCommission);
  return net > 0 ? { commission: resellerCommission, frais, net } : null;
}

export function produitsVue(read: ProduitsRead, nowMs: number = Date.now()): ProduitsVue {
  if (read.kind === 'loading') return { kind: 'loading', message: 'fournisseur.chargement' };
  if (read.kind === 'not_configured') return { kind: 'not_configured', message: 'fournisseur.non_configure' };
  if (read.kind === 'bad_code') return { kind: 'bad_code', message: 'fournisseur.code_refuse' };
  if (read.kind === 'failed') return { kind: 'failed', message: 'fournisseur.echec' };
  if (read.rows.length === 0) return { kind: 'empty', message: 'fournisseur.produits_vide' };
  // LIVE FIRST (what earns money now), then the marked ones — each still
  // shown, each with its reason: « SHOW THEM, MARKED » is the standing ruling
  // this list inherits from the founder's own produits screen.
  const produits = read.rows
    .map((r) => ({ ...r, ...produitEtat(r, nowMs), recoit: recoitParVente(r) }))
    .sort((a, b) => {
      const av = a.hiddenReason === undefined ? 0 : 1;
      const bv = b.hiddenReason === undefined ? 0 : 1;
      if (av !== bv) return av - bv;
      return a.name.localeCompare(b.name, 'fr');
    });
  return {
    kind: 'liste',
    produits,
    enLigne: produits.filter((p) => p.hiddenReason === undefined).length,
  };
}
