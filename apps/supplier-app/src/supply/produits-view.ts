import type { HiddenReason, SupplierOfferRow } from './service';
import { t } from '../i18n';

/**
 * WHAT PRODUITS SHOWS, decided PURELY (PRODUITS-READ-1).
 *
 * WHY THIS IS A FUNCTION AND NOT JSX BRANCHES: the founder's condition on this
 * slice is that `produits.vide` and `produits.lecture_echec` must never be
 * reachable from the same state — a failed read must NEVER say « vous n'avez pas
 * encore de produit », because that is a claim about his shop derived from a
 * fact about the network.
 *
 * My first attempt asserted that with source-position checks, and a planted
 * fall-through defect walked straight past them — structure again, not
 * substance. So the decision lives here, where a test can put a state IN and
 * read the sentence OUT.
 */

/** What the read seam knows. */
export type ProduitsRead =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly rows: readonly SupplierOfferRow[] }
  | { readonly kind: 'failed' }
  | { readonly kind: 'not_configured' }
  /** CLE-FONDATEUR-1 — wired, but no operator key typed on this device. */
  | { readonly kind: 'sans_cle' }
  /** The service refused the key on this device (401) — never « réseau ». */
  | { readonly kind: 'cle_refusee' };

/** What the screen renders. `message` is a catalog KEY — never a literal. */
export type ProduitsView =
  | { readonly kind: 'loading'; readonly message: 'produits.chargement' }
  | { readonly kind: 'not_configured'; readonly message: 'produits.non_configure' }
  | { readonly kind: 'sans_cle'; readonly message: 'produits.sans_cle' }
  | { readonly kind: 'cle_refusee'; readonly message: 'produits.cle_refusee' }
  | {
      readonly kind: 'failed';
      readonly message: 'produits.lecture_echec';
      /** A previously-read list, or null. NEVER shown unlabelled. */
      readonly staleRows: readonly SupplierOfferRow[] | null;
      /** The label that must accompany `staleRows` whenever it is non-null. */
      readonly staleMessage: 'produits.lecture_echec_cache' | null;
    }
  | { readonly kind: 'empty'; readonly message: 'produits.vide' }
  | { readonly kind: 'list'; readonly rows: readonly SupplierOfferRow[] };

/**
 * THE ONE DECISION. `cached` is the in-memory list from an earlier successful
 * read in this process — never persisted, because a list of offers that no
 * longer exist is a fabrication with a timestamp.
 */
export function produitsView(read: ProduitsRead, cached: readonly SupplierOfferRow[] | null): ProduitsView {
  switch (read.kind) {
    case 'not_configured':
      return { kind: 'not_configured', message: 'produits.non_configure' };
    case 'sans_cle':
      return { kind: 'sans_cle', message: 'produits.sans_cle' };
    case 'cle_refusee':
      // A refused key is a fact about the KEY: it never says « vide », and a
      // cached list is not offered as if the key had worked.
      return { kind: 'cle_refusee', message: 'produits.cle_refusee' };
    case 'loading':
      return { kind: 'loading', message: 'produits.chargement' };
    case 'failed':
      // A FAILURE IS A FAILURE, whatever is cached. It never becomes `empty`.
      return {
        kind: 'failed',
        message: 'produits.lecture_echec',
        staleRows: cached,
        staleMessage: cached === null ? null : 'produits.lecture_echec_cache',
      };
    case 'ok':
      // Only a SUCCESSFUL read may say his shop is empty.
      return read.rows.length === 0 ? { kind: 'empty', message: 'produits.vide' } : { kind: 'list', rows: read.rows };
  }
}

export type { HiddenReason };

/**
 * WHY RESELLERS DO NOT SEE THIS OFFER — the sentence, chosen PURELY.
 *
 * CORRECTED after a verifier finding: the first version mapped
 * `offer_not_effective` to « Cette offre a dépassé sa date », **which is false
 * for half of its own trigger.** `projection.ts` refuses with that one reason
 * for BOTH `now < effective` AND `now > expiry`, and the near end is not
 * hypothetical — `authoring.ts` backdates `effective` by
 * `CLOCK_SKEW_ALLOWANCE_DAYS` precisely because a phone whose clock runs fast
 * writes an `effective` in the future. A seller on a 3-days-fast phone would
 * have been told his minutes-old product had "passed its date".
 *
 * The wire gives one reason, so this sentence says the one thing that is TRUE of
 * both halves: resellers are not seeing it. STOCK-VRAI-1 — the row now carries
 * `effective`/`expiry`, and `fenetreVente` below says which half; this sentence
 * stays for the case the device clock cannot tell.
 */
export function hiddenSentence(reason: HiddenReason): string {
  switch (reason) {
    case 'offer_not_effective':
      // TRUE whether the window has passed or has not yet opened. States the
      // fact, offers nothing — there is no renewal path to offer.
      return 'produits.hors_fenetre';
    case 'product_not_active':
    case 'product_not_approved':
    case 'offer_not_active':
      return 'produits.retiree';
    case 'stock_unconfirmed':
      // STOCK-JOURNAL-1 — frozen for want of a confirmation. The sentence
      // names the cause AND the way back, because there IS one this time.
      return 'produits.stock_gele';
    case 'no_photo':
      // PAS DE PHOTO, PAS EN VENTE — the cause, and that a photo brings it back.
      return 'produits.pas_de_photo';
    case 'looks_like_phone':
      return 'produits.nom_numero';
    case 'category_stopped':
      // ARRET-CATEGORIE-1 — his own act, and the page where he takes it back.
      return 'produits.categorie_arretee';
    default:
      // Any text the inventory road carries that this console does not know:
      // the one fact true of every hidden offer —
      // resellers are not seeing it. Never undefined: t() throws on a miss.
      return 'produits.hors_fenetre';
  }
}

/**
 * STOCK-JOURNAL-1 — WHAT THE FICHE SAYS ABOUT THE COUNT'S TRUTH, chosen purely.
 *
 * Three states, never collapsed: nobody has ever vouched (a pre-slice offer —
 * shown, not frozen), someone vouched on a date (the ordinary state), or the
 * vouching is too old and Shop+ has stopped selling (`hiddenReason` says so —
 * the ladder's own word, not a local re-derivation of « too old »).
 */
export type StockEtat =
  | { readonly kind: 'jamais'; readonly message: 'produits.stock_jamais_confirme' }
  | { readonly kind: 'confirme'; readonly message: 'produits.stock_confirme_le'; readonly date: string }
  | { readonly kind: 'gele'; readonly message: 'produits.stock_confirme_le'; readonly date: string };

export function stockEtat(row: Pick<SupplierOfferRow, 'stockConfirmedAt' | 'hiddenReason'>): StockEtat {
  if (row.stockConfirmedAt === undefined) return { kind: 'jamais', message: 'produits.stock_jamais_confirme' };
  const date = dateCourte(row.stockConfirmedAt);
  if (row.hiddenReason === 'stock_unconfirmed') return { kind: 'gele', message: 'produits.stock_confirme_le', date };
  return { kind: 'confirme', message: 'produits.stock_confirme_le', date };
}

/** `17/09/2026` — the day, in his browser's own time zone. Deterministic, no Intl. */
export function dateCourte(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/**
 * The end « Prolonger d'un an » would give, by the offer service's own rule
 * (`decideProlonger`): one year after the current end, or after now when that
 * end has passed. A preview on this phone's clock; the service's answer, shown
 * once it lands, is the date that counts. Null when the row has no end.
 */
export const UN_AN_MS = 365 * 24 * 60 * 60 * 1000;
export function finApresProlonger(expiry: string | undefined, maintenantMs: number): string | null {
  const fin = expiry === undefined ? Number.NaN : Date.parse(expiry);
  if (Number.isNaN(fin)) return null;
  return new Date(Math.max(maintenantMs, fin) + UN_AN_MS).toISOString();
}

/**
 * STOCK-VRAI-1 (AUDIT-B+2 F-12) — THE SALE WINDOW, IN WORDS, chosen purely.
 * The founder ratified the one-year window on condition that the end becomes
 * visible and renewable; the row now carries both ends of it.
 *
 *   · live (no hidden reason) → « En ligne jusqu'au {fin} »;
 *   · hidden BECAUSE of the window → which side of it: the year is over, or
 *     the opening has not come yet — told apart on this device's clock, and
 *     `null` when that clock cannot tell (the generic sentence then stands);
 *   · hidden for any other reason, or no date on the row → `null`.
 */
export type FenetreVente =
  | { readonly kind: 'en_ligne'; readonly date: string }
  | { readonly kind: 'finie'; readonly date: string }
  | { readonly kind: 'pas_encore'; readonly date: string };

export function fenetreVente(
  row: { readonly hiddenReason?: string; readonly effective?: string; readonly expiry?: string },
  nowMs: number,
): FenetreVente | null {
  if (row.expiry === undefined || Number.isNaN(Date.parse(row.expiry))) return null;
  if (row.hiddenReason === undefined) return { kind: 'en_ligne', date: dateCourte(row.expiry) };
  if (row.hiddenReason !== 'offer_not_effective') return null;
  if (Date.parse(row.expiry) <= nowMs) return { kind: 'finie', date: dateCourte(row.expiry) };
  if (row.effective !== undefined && Date.parse(row.effective) > nowMs) return { kind: 'pas_encore', date: dateCourte(row.effective) };
  return null;
}

/**
 * A hidden offer's one sentence, as a catalog key and the date it carries:
 * the window's side when the row and the clock can tell it, the reason's own
 * sentence otherwise. The list tile and the fiche both read it, so they cannot
 * disagree about the same product.
 */
export function phraseCachee(
  row: { readonly hiddenReason: HiddenReason; readonly effective?: string; readonly expiry?: string },
  nowMs: number,
): { readonly key: string; readonly date: string } {
  const f = fenetreVente(row, nowMs);
  if (f?.kind === 'finie') return { key: 'produits.fenetre_finie', date: f.date };
  if (f?.kind === 'pas_encore') return { key: 'produits.fenetre_pas_encore', date: f.date };
  return { key: hiddenSentence(row.hiddenReason), date: '' };
}

/**
 * THE TYPED COUNT, read purely: a whole number, zero or more. `null` is the
 * refusal — the screen says « écrivez un nombre entier » and sends nothing.
 * Spaces are tolerated (« 1 200 » is how a hand writes it); anything else is not.
 */
export function lireQuantite(saisie: string): number | null {
  const clean = saisie.replace(/\s+/g, '');
  if (!/^\d{1,6}$/.test(clean)) return null;
  return Number(clean);
}

/**
 * WHAT THE TILE SHOWS WHERE A PHOTOGRAPH GOES. Three different facts, and the
 * first two were collapsed into one sentence (verifier finding): « Sans photo »
 * was also what an app with an UNSET `EXPO_PUBLIC_MEDIA_BASE` said about a
 * product that HAS photographs. An absence claimed on the strength of a missing
 * config is the same family as the demo glyph this slice removed.
 */
export type PhotoSlot =
  | { readonly kind: 'photo'; readonly uri: string }
  | { readonly kind: 'none'; readonly message: 'produits.sans_photo' }
  | { readonly kind: 'unavailable'; readonly message: 'produits.photo_non_configure' };

/**
 * PHOTO-À-TRAITER — ONE media ref to a renderable url, or null.
 *
 * The thumbnail's counterpart to `photoSlot`, and deliberately two-state where
 * that one is three: an order row at 54px has no room for the sentence that
 * distinguishes « he uploaded none » from « we cannot fetch it », so both
 * collapse to « no picture here » and the row renders as it always has. The
 * three-state explanation stays where it can be read — the product tile.
 */
export function photoUri(ref: string, mediaBase: string | null): string | null {
  // Trimmed for the DECISION and for the URL alike (verifier MINOR): deciding
  // on one string and interpolating another is how ` media/x` ships a url with
  // a space in it.
  const clean = ref.trim();
  if (mediaBase === null || clean === '') return null;
  // THUMB-PRODUIT-1 (founder 2026-08-11 — « fix the full size photograph »):
  // ASK FOR THE VIGNETTE. `?v=thumb` answers the 320 px derivative when one was
  // stored, and FALLS BACK to the photograph itself when none was — so this is
  // safe on every ref that predates the vignette door, which is all of them
  // until his next listing. It is appended HERE, at the one place a 54 px row
  // builds its url, and deliberately NOT in `photoSlot`: the product tile and
  // the fiche gallery show the photograph large, where a 320 px file would look
  // exactly like the cheap software this project is not.
  return `${mediaBase}/${clean}?v=thumb`;
}

export function photoSlot(assetRefs: readonly string[], mediaBase: string | null): PhotoSlot {
  const ref = assetRefs[0];
  // No refs is an honest absence WHATEVER the config: he uploaded none.
  if (ref === undefined || ref.trim() === '') return { kind: 'none', message: 'produits.sans_photo' };
  // He HAS photographs and we cannot fetch them — never call that "sans photo".
  if (mediaBase === null) return { kind: 'unavailable', message: 'produits.photo_non_configure' };
  return { kind: 'photo', uri: `${mediaBase}/${ref}` };
}

/**
 * THE FICHE'S PHOTO GALLERY (founder device ruling 2026-07-26: tap a product,
 * see ALL its photographs). Pure — refs in, labelled URIs out.
 *
 * `assetRefs` is WIRE ORDER by construction: [heroSquare, heroVertical, proof,
 * ...detail]. The labels follow that order and never guess: a list longer than
 * three numbers its details, a list shorter simply has fewer photographs. The
 * master is excluded UPSTREAM by `wireAssetRefs`; the guard here is
 * belt-and-braces so a service regression cannot render a private ref.
 */
export interface GalleryPhoto {
  readonly label: string;
  readonly uri: string;
}
/**
 * THE VERTICAL HERO IS NOT LISTED (founder order 2026-08-03: « there is 2 hero
 * cards on photos, Hero and Hero (vertical) remove one »).
 *
 * He was looking at ONE PHOTOGRAPH SHOWN TWICE. His Studio flow takes a single
 * hero shot and `crops.ts` renders two centred crops of it — square and 4:5 —
 * because canon's `ProductAssets` requires `heroSquare` AND `heroVertical`. So
 * the gallery listed the same picture under two labels, which reads as a
 * duplicate because it IS one.
 *
 * WHAT THIS CHANGES AND WHAT IT DELIBERATELY DOES NOT: this is a LISTING rule
 * on one screen. **The vertical crop is still captured, still uploaded, still
 * on the wire, still in `ProductAssets`** — Shop+'s surfaces may render it, and
 * removing it would be a `contracts/` change, which is not mine to make. He
 * asked to stop seeing two cards; he did not ask to stop producing the asset,
 * and the two are very different acts.
 *
 * THE INDEX IS SAFE, not a guess: canon's schema is strict — masterRef,
 * heroSquare, heroVertical and proof are all REQUIRED, so a published product
 * has either NO refs or the full wire order `[heroSquare, heroVertical, proof,
 * …detail]`. There is no partial `ProductAssets`, so position 1 is the vertical
 * hero whenever position 1 exists at all.
 */
const HERO_VERTICAL_INDEX = 1;
const GALLERY_LABELS = ['publier.role_hero', 'publier.role_preuve'] as const;
export function galleryPhotos(assetRefs: readonly string[], mediaBase: string | null): readonly GalleryPhoto[] {
  if (mediaBase === null) return [];
  return assetRefs
    .filter((ref) => ref.trim() !== '' && !ref.startsWith('private/'))
    .filter((_ref, i) => i !== HERO_VERTICAL_INDEX)
    .map((ref, i) => ({
      label: i < GALLERY_LABELS.length ? t(GALLERY_LABELS[i]!) : t('produits.photo_detail_n').replace('{n}', String(i - GALLERY_LABELS.length + 1)),
      uri: `${mediaBase}/${ref}`,
    }));
}
