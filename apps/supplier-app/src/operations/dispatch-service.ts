/**
 * BC-1c — the founder's client to the Shop+ DISPATCH read
 * (`GET /checkout/dispatch`, BC-1a; founder-approved proposal 2026-08-02).
 *
 * ═══ ONE CONSOLE, TWO DOORS, TWO KEYS ═══
 * The board's key (FULFILLMENT_OPS_SECRET, « value B ») opens the Boutik+
 * paid-order book. THIS key (CHECKOUT_OPS_SECRET, « value C ») opens buyer
 * contact on the SHOP+ Worker — a different Worker, a different capability,
 * deliberately never one credential. Same discipline as the board's key: NO
 * `EXPO_PUBLIC_*` carries it; typed once at its own door, persisted only in
 * the founder's browser. An attacker with the public bundle holds nothing.
 *
 * The BASE is config, not a credential: `EXPO_PUBLIC_SHOP_CHECKOUT_BASE`
 * (the Shop+ storefront Worker's URL), inlined at bundle time like its
 * siblings. UNSET RESOLVES TO NOTHING, NEVER TO DEMO.
 */

import { fetchBorne } from '../reseau';

/** Mirrors OrderDO's /entry/dispatch ALLOWLIST projection — nothing else
 *  arrives, and the reader drops anything malformed. */
export interface LivraisonRow {
  readonly orderId: string;
  readonly state: string;
  readonly createdAt: string;
  readonly contact: {
    readonly phone: string;
    /** GEO-ACHAT-2 — may be '' on the phone-only road: Shop+ admits an empty
     *  quartier only when a pin rides beside it, so an empty one here always
     *  has her position next door. */
    readonly quartier: string;
    readonly repere: string;
    /** REPERE-AUDIO-REEL — the buyer's voice note, as the opaque media ref
     *  Shop+ stored at order create. Absent when she typed instead of spoke. */
    readonly audioRef?: string;
    /** GEO-ACHAT-1/2 — the buyer's own confirmed GPS pin, Shop+'s exact
     *  stored bytes. Never displayed on this console (CONFIER-AUTO removed
     *  the section); it rides the Séra brief by itself as {lat, lng} —
     *  accuracy is capture metadata and stays behind at the compose. */
    readonly pin?: { readonly lat: number; readonly lng: number; readonly accuracy?: number };
  } | null;
  readonly productVersionId: string;
  readonly zoneTo: string;
  /** REMBOURSEMENT-2 — the buyer's refund, as Shop+ judges it: its state and,
   *  when it cannot finish by itself, why. Absent from a Worker built before
   *  it, and when nothing is refunded. */
  readonly remboursement?: RemboursementOperateur;
  /** What the founder must check on this order, as Shop+'s order object
   *  recorded it. Absent when there is nothing (or from an older Worker). */
  readonly aVerifier?: AVerifier;
  /** CONTACT-MASQUE — TRUE when Shop+ held this finished order's contact back (`contact`
   *  is then null). Shop+ sends the key only as `true`; anything else reads as
   *  not held back, and never drops the row. */
  readonly contactMasque?: true;
  /** Founder choice 16 — TRUE only when Séra recorded this order as refused by
   *  the buyer at her door, as Shop+ passes it on. Absent (an older Shop+) or
   *  anything but `true` reads as not, so « Signaler » never shows on it. */
  readonly refusParAcheteuse?: true;
  /** The bag this order travelled in, as Shop+ knows it: one doorstep, one fault. */
  readonly colis?: { readonly packageId: string; readonly orderIds: readonly string[] };
  /** Choice 14 — the fault already recorded for this order's bag, and on which article. */
  readonly signalement?: { readonly orderId: string; readonly reason: string };
}

/** Every alert class a Shop+ order object can record, by its own name. */
export const CLASSES_ALERTE = [
  'stuck_paiement',
  'stuck_fournisseur',
  'stuck_remboursement',
  'stuck_paiement_porte',
  'stuck_paiement_echoue',
  'genuine_webhook_after_local_failure',
  'conflicting_provider_confirmation',
  'webhook_names_foreign_charge',
  'provider_amount_contradicts_quote',
  'door_confirmation_without_door_pending_order',
  'webhook_names_foreign_refund',
  'provider_refund_contradicts_request',
  'conflicting_provider_refund',
  'refusal_fact_unreadable',
  'provider_refused_refund',
  'eligibility_before_funded_legs',
  'eligibility_after_refund',
  'reservation_held_after_payment_failure',
  'confirmed_without_funded_checkout_leg',
  'escrow_without_paid_order',
  'door_projection_diverges_from_escrow',
  'obligations_on_refunded_order',
  'obligations_without_confirmed_order',
  'obligations_while_door_leg_due',
  'obligation_diverges_from_quote',
  'provider_charge_unmatched_in_ledger',
  'provider_amount_diverges_from_ledger',
  'ledger_leg_unmatched_at_provider',
  'refunded_order_leg_unrefunded',
  'stuck_financement_sera',
  'stuck_code_sera',
] as const;
/** `autre` is any class this console does not know yet: kept, never dropped. */
export type ClasseAlerte = (typeof CLASSES_ALERTE)[number] | 'autre';

export interface ElementAVerifier {
  readonly classe: ClasseAlerte;
  /** The alert's time, Shop+'s one ISO format; absent when it was unreadable. */
  readonly le?: string;
}
export interface AVerifier {
  readonly elements: readonly ElementAVerifier[];
  /** Alerts the order's record could not keep (its cap). */
  readonly coupees: number;
}

const CONNUES: ReadonlySet<string> = new Set(CLASSES_ALERTE);
const ISO_SHOP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const AUTRE: ElementAVerifier = { classe: 'autre' };

/** Strict, but never at the row's cost: a field that cannot be read is still
 *  something to check, so it becomes « another alert » — the refund status and
 *  the phone beside it are never dropped for it. `undefined` = nothing. */
function lireAVerifier(v: unknown): AVerifier | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) return { elements: [AUTRE], coupees: 0 };
  const r = v as Record<string, unknown>;
  const elements: ElementAVerifier[] = [];
  if (Array.isArray(r['elements'])) {
    for (const e of r['elements']) {
      if (e === null || typeof e !== 'object' || typeof (e as Record<string, unknown>)['classe'] !== 'string') {
        elements.push(AUTRE);
        continue;
      }
      const brut = (e as Record<string, unknown>)['classe'] as string;
      const le = (e as Record<string, unknown>)['le'];
      elements.push({
        classe: CONNUES.has(brut) ? (brut as ClasseAlerte) : 'autre',
        ...(typeof le === 'string' && ISO_SHOP.test(le) ? { le } : {}),
      });
    }
  } else {
    elements.push(AUTRE);
  }
  const c = r['coupees'];
  const coupeesLisible = typeof c === 'number' && Number.isSafeInteger(c) && c >= 0;
  if (!coupeesLisible) elements.push(AUTRE);
  const coupees = coupeesLisible ? c : 0;
  return elements.length === 0 && coupees === 0 ? undefined : { elements, coupees };
}

export type RemboursementOperateur =
  | { readonly etat: 'en_cours' | 'fait' | 'rien' }
  | { readonly etat: 'bloque'; readonly raison: 'refus_illisible' | 'refus_du_prestataire' | 'sans_confirmation' };

/** A refund status is one of Shop+'s own words, or the row is not read at all
 *  (same law as the pin: a malformed field drops the whole row, never a
 *  half-read one). `null`/absent is « nothing refunded ». */
function lireRemboursement(v: unknown): RemboursementOperateur | null | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  if (r['etat'] === 'en_cours' || r['etat'] === 'fait' || r['etat'] === 'rien') return { etat: r['etat'] };
  if (r['etat'] === 'bloque' && (r['raison'] === 'refus_illisible' || r['raison'] === 'refus_du_prestataire' || r['raison'] === 'sans_confirmation')) {
    return { etat: 'bloque', raison: r['raison'] };
  }
  return null;
}

export type LivraisonsResult =
  /** DISPATCH-PAGES-1 — `incomplet` TRUE means the page cap ended the sweep
   *  with a `next` still standing: the rows shown are real and newest-first,
   *  but the list is declared partial (B3's law: a short list is never served
   *  as a complete one). At the cap that is 1 000 orders.
   *  LIGNES-ILLISIBLES — `illisibles`: the rows this read could not read and
   *  set aside (0 when none); a screen says they are missing. */
  | { readonly ok: true; readonly rows: readonly LivraisonRow[]; readonly incomplet: boolean; readonly illisibles: number }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' };

export type DlqCompteResult =
  | { readonly ok: true; readonly n: number }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' };

export interface DispatchServicePort {
  listLivraisons(cleC: string): Promise<LivraisonsResult>;
  /** How many refused payment messages wait to be read — Shop+'s count only
   *  (`/checkout/dlq?compte=1`), never the bodies. */
  compterDlq(cleC: string): Promise<DlqCompteResult>;
}

/**
 * DISPATCH-PAGES-1 (AUDIT-SHOP-1 slice b) — the Shop+ Worker now serves these
 * two reads in PAGES (the whole-list fan-out 500'd the platform's subrequest
 * budget at ≈49 lifetime orders), answering `next` while rows remain. This
 * console follows the cursor — one HTTP request per page, each within budget,
 * each under its own DISPATCH_TIMEOUT_MS — and aggregates WHOLE-OR-NOTHING:
 * a page that fails mid-sweep fails the read (a half list dressed as the
 * board would hide real deliveries below the fold). An OLDER Worker ignores
 * the query and answers everything with no `next`: one round trip, done.
 */
export const PAGE_LIVRAISONS = 40;
export const PAGES_MAX = 25;

/**
 * THE WAIT IS BOUNDED, AND THAT IS A HONESTY PROPERTY, NOT A PERFORMANCE ONE
 * (founder-found, 2026-08-02: he typed his key and the section sat on
 * « Lecture des livraisons… » with nothing behind it).
 *
 * This read crosses to ANOTHER Worker, through a browser, over a Ouaga link.
 * A request that never answers leaves an unbounded promise, and an unbounded
 * promise leaves the screen claiming « we are reading » forever — a sentence
 * that becomes false the moment it stops being true, with no way for the
 * screen to ever learn that. Bounded, the same act ends in a NAMED failure he
 * can act on (« Réessayez »). Twelve seconds: long enough for a slow 2G
 * round-trip, short enough that nobody stares at a lie.
 */
export const DISPATCH_TIMEOUT_MS = 12_000;

/** SUIVI-PAGES-1 — each page reads up to ~38 sales; 25 pages ≈ 950. */
export const PAGES_MAX_SUIVI = 25;

export function resolveDispatchService(): DispatchServicePort | null {
  const base = process.env.EXPO_PUBLIC_SHOP_CHECKOUT_BASE;
  if (base === undefined || base === '') return null;
  const trimmed = base.replace(/\/+$/, '');
  return {
    async listLivraisons(cleC: string): Promise<LivraisonsResult> {
      const rows: LivraisonRow[] = [];
      let illisibles = 0;
      let cursor: string | undefined;
      for (let tour = 0; tour < PAGES_MAX; tour += 1) {
        let res: Response;
        try {
          res = await fetchBorne(
            `${trimmed}/checkout/dispatch?limit=${PAGE_LIVRAISONS}${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
            {
              headers: { Accept: 'application/json', Authorization: `Bearer ${cleC}` },
            },
            DISPATCH_TIMEOUT_MS,
          );
        } catch {
          // a refused connection, a blocked CORS answer, or OUR OWN abort — all
          // the same honest sentence: we could not read, try again. Mid-sweep
          // too: rows already fetched are NOT served as the board.
          return { ok: false, reason: 'unreachable' };
        }
        if (res.status === 401) return { ok: false, reason: 'bad_key' };
        if (!res.ok) return { ok: false, reason: 'unreachable' };
        const body = (await res.json().catch(() => null)) as { ok?: boolean; orders?: unknown; next?: unknown } | null;
        if (body?.ok !== true || !Array.isArray(body.orders)) return { ok: false, reason: 'unreachable' };
        for (const raw of body.orders) {
          const row = readLivraisonRow(raw);
          if (row !== null) rows.push(row);
          else illisibles += 1;
        }
        if (typeof body.next !== 'string' || body.next === '') return { ok: true, rows, incomplet: false, illisibles };
        cursor = body.next;
      }
      // the cap ended the sweep with a next still standing — DECLARED partial
      return { ok: true, rows, incomplet: true, illisibles };
    },
    async compterDlq(cleC: string): Promise<DlqCompteResult> {
      let res: Response;
      try {
        res = await fetchBorne(
          `${trimmed}/checkout/dlq?compte=1`,
          { headers: { Accept: 'application/json', Authorization: `Bearer ${cleC}` } },
          DISPATCH_TIMEOUT_MS,
        );
      } catch {
        return { ok: false, reason: 'unreachable' };
      }
      if (res.status === 401) return { ok: false, reason: 'bad_key' };
      if (!res.ok) return { ok: false, reason: 'unreachable' };
      const body = (await res.json().catch(() => null)) as { ok?: unknown; held?: unknown } | null;
      // A count that cannot be read is never shown as « 0 ».
      if (body?.ok !== true || typeof body.held !== 'number' || !Number.isSafeInteger(body.held) || body.held < 0) {
        return { ok: false, reason: 'unreachable' };
      }
      return { ok: true, n: body.held };
    },
  };
}

/** GEO-ACHAT-2 — the pin's strict shape, mirrored from Shop+'s own stored
 *  bounds (exactly {lat, lng, accuracy?}; lat/lng on the globe, accuracy in
 *  [0, 100 000] m). `undefined` = absent (lawful), a valid object = the pin,
 *  `null` = MALFORMED — the caller drops the whole row. */
function lirePinContact(value: unknown): { lat: number; lng: number; accuracy?: number } | undefined | null {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  for (const key of Object.keys(p)) {
    if (key !== 'lat' && key !== 'lng' && key !== 'accuracy') return null;
  }
  const lat = p['lat'];
  const lng = p['lng'];
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  if (typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180) return null;
  const accuracy = p['accuracy'];
  if (accuracy !== undefined) {
    if (typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100_000) return null;
    return { lat, lng, accuracy };
  }
  return { lat, lng };
}

/** Strict rows, the console's standing law: whole or nothing. A malformed
 *  CONTACT drops the row too — a half phone number dispatched to a rider is
 *  worse than a row that says to check the order. */
function readLivraisonRow(value: unknown): LivraisonRow | null {
  if (value === null || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  if (typeof r['orderId'] !== 'string' || r['orderId'] === '') return null;
  if (typeof r['state'] !== 'string' || r['state'] === '') return null;
  if (typeof r['createdAt'] !== 'string' || Number.isNaN(Date.parse(r['createdAt']))) return null;
  if (typeof r['productVersionId'] !== 'string') return null;
  if (typeof r['zoneTo'] !== 'string') return null;
  let contact: LivraisonRow['contact'] = null;
  const c = r['contact'];
  if (c !== null && c !== undefined) {
    if (typeof c !== 'object') return null;
    const cr = c as Record<string, unknown>;
    if (typeof cr['phone'] !== 'string' || cr['phone'] === '') return null;
    // GEO-ACHAT-2 — an EMPTY quartier is a lawful contact now (the phone-only
    // road); Shop+ only stores one beside a pin, so nothing is lost here.
    if (typeof cr['quartier'] !== 'string') return null;
    if (typeof cr['repere'] !== 'string') return null;
    // REPERE-AUDIO-REEL — the voice note's ref, optional; a PRESENT ref that
    // is not the media service's own opaque shape drops the row like any
    // other malformed contact field (whole or nothing — Shop+ validated this
    // strictly at store time, so malformed here means corruption, not style).
    const audioRef = cr['audioRef'];
    if (audioRef !== undefined && (typeof audioRef !== 'string' || !/^media\/[0-9a-f-]{36}$/.test(audioRef))) {
      return null;
    }
    // GEO-ACHAT-2 — her pin, optional, held to Shop+'s exact stored bounds;
    // a PRESENT pin that fails them drops the row (whole or nothing — a
    // wrong coordinate handed to the founder is worse than a missing row).
    const pin = lirePinContact(cr['pin']);
    if (pin === null) return null;
    contact = {
      phone: cr['phone'],
      quartier: cr['quartier'],
      repere: cr['repere'],
      ...(typeof audioRef === 'string' ? { audioRef } : {}),
      ...(pin !== undefined ? { pin } : {}),
    };
  }
  const remboursement = lireRemboursement(r['remboursement']);
  if (remboursement === null) return null;
  const aVerifier = lireAVerifier(r['aVerifier']);
  // The doorstep's fields are read for « Signaler » only: one that does not
  // read is absent, which offers no fault — never a dropped order.
  const colis = r['colis'] as { packageId?: unknown; orderIds?: unknown } | null | undefined;
  const colisLu = colis !== null && typeof colis === 'object' && typeof colis.packageId === 'string' && colis.packageId !== '' &&
    Array.isArray(colis.orderIds) && colis.orderIds.every((id) => typeof id === 'string' && id !== '')
    ? { packageId: colis.packageId, orderIds: colis.orderIds as string[] }
    : undefined;
  const sig = r['signalement'] as { orderId?: unknown; reason?: unknown } | null | undefined;
  const signalement = sig !== null && typeof sig === 'object' && typeof sig.orderId === 'string' && sig.orderId !== '' &&
    typeof sig.reason === 'string' && sig.reason !== ''
    ? { orderId: sig.orderId, reason: sig.reason }
    : undefined;
  return {
    orderId: r['orderId'],
    state: r['state'],
    createdAt: r['createdAt'],
    contact,
    productVersionId: r['productVersionId'],
    zoneTo: r['zoneTo'],
    ...(remboursement !== undefined ? { remboursement } : {}),
    ...(aVerifier !== undefined ? { aVerifier } : {}),
    ...(r['contactMasque'] === true ? { contactMasque: true as const } : {}),
    ...(r['refusParAcheteuse'] === true ? { refusParAcheteuse: true as const } : {}),
    ...(colisLu !== undefined ? { colis: colisLu } : {}),
    ...(signalement !== undefined ? { signalement } : {}),
  };
}

/* ────────────── the founder's SECOND key, on HIS device only ────────────── */

const CLE_C_STORAGE = 'boutik.livraisons.cle';

export function readStoredCleC(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const v = localStorage.getItem(CLE_C_STORAGE);
    return v !== null && v !== '' ? v : null;
  } catch {
    return null;
  }
}

export function storeCleC(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CLE_C_STORAGE, key);
  } catch {
    // storage refused (private mode) — the session keeps the key in memory only.
  }
}

export function clearStoredCleC(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(CLE_C_STORAGE);
  } catch {
    // nothing to clear
  }
}

/* ─────────── SP6.3 — recording ONE doorstep refusal (§6.4), key C ─────────── */

/**
 * §6.4's classification vocabulary, in the order the founder should meet it.
 *
 * ORDINARY FIRST, GRAVE LAST, and that ordering is a design decision rather
 * than a list: the everyday reasons a delivery fails in Ouagadougou — she was
 * out, the address could not be found, she did not have the money that day —
 * sit at the top where a tired operator taps without thinking. « Abus répété »
 * and « Fraude » are the two that end her access to the door, so they sit apart
 * at the bottom where nobody reaches them by accident.
 *
 * `conformity_mismatch` IS ON THIS LIST and must stay on it. When the article
 * was wrong, that is OUR failure and the ladder must record it as such —
 * §6.4 never counts it against her (asserted in `commerce-core`). Leaving it
 * off would push an honest operator to pick « elle a changé d'avis » for a
 * refusal she was entitled to, which is exactly how a buyer ends up punished
 * for our mistake.
 */
export type MotifRefus =
  | 'honest_absence'
  | 'unusable_location'
  | 'insufficient_balance'
  | 'change_of_mind'
  | 'conformity_mismatch'
  | 'repeated_abuse'
  | 'fraud';

/** The two that END her access to the door. Declared apart because the screen
 *  places them apart, and because « last » must not be a coincidence of how
 *  someone happened to type the list. */
export const MOTIFS_GRAVES: readonly MotifRefus[] = ['repeated_abuse', 'fraud'];

/** The everyday ones, in the order a tired thumb should meet them. */
export const MOTIFS_ORDINAIRES: readonly MotifRefus[] = [
  'honest_absence',
  'unusable_location',
  'insufficient_balance',
  'change_of_mind',
  'conformity_mismatch',
];

/** ORDINARY, then GRAVE — composed, so the two blocks cannot interleave. */
export const MOTIFS_REFUS: readonly MotifRefus[] = [...MOTIFS_ORDINAIRES, ...MOTIFS_GRAVES];

/** Where the screen opens its gap. Derived, so it can never point at the
 *  wrong row after someone reorders the list. */
export const PREMIER_GRAVE: MotifRefus = MOTIFS_GRAVES[0]!;

/** The catalog key for one reason — strings never inline (Ten Laws #6). */
export function libelleMotif(motif: MotifRefus): string {
  return `refus.${motif}`;
}

export type RefusResult =
  | { readonly ok: true }
  /** REFUS-IDEMPOTENCE-1 — this order already carries a note, and the reason
   *  just chosen is a DIFFERENT one. Its own outcome because the console must
   *  not call it « pas de réponse »: nothing was lost, something was refused,
   *  and the operator needs to know which. */
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' | 'sans_contact' | 'deja_note' | 'deja_sac' | 'pas_refus_acheteuse' };

/** Founder choice 16 — « Annuler ce signalement »: cancelled (or nothing left to cancel), or not. */
export type AnnulationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' };

/**
 * RESTAURATION-TRACE-3 — « Renvoyer à Séra ». Shop+'s answers, each read for
 * what it is: the order is already on its way, nothing has reached Séra yet,
 * the parcel was lost, or Shop+ does not know the order. Anything else is
 * « no answer », and a retry with the SAME commandId cannot send it twice
 * (Shop+ keeps the first answer under that id).
 */
export type RenvoiSeraResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'deja_en_route' | 'rien_a_renvoyer' | 'livraison_finie' | 'inconnue' | 'bad_key' | 'unreachable' };

/**
 * Record one refusal against the buyer of ONE ORDER.
 *
 * THE BUYER IS NOT A PARAMETER, and that is the point: the Shop+ route reads
 * her number off the order itself, server-side. This client cannot name her
 * even if it wanted to — a console typo can pick the wrong ORDER (visible on
 * screen, and correctable) but can never reach a stranger's history.
 */
export interface RefusServicePort {
  signalerRefus(cleC: string, orderId: string, motif: MotifRefus): Promise<RefusResult>;
  /** Take back the fault recorded on THIS article of the bag (the one the row's `signalement` names). */
  annulerSignalement(cleC: string, orderId: string): Promise<AnnulationResult>;
  renvoyerASera(cleC: string, orderId: string, commandId: string): Promise<RenvoiSeraResult>;
}

export function resolveRefusService(): RefusServicePort | null {
  const base = process.env.EXPO_PUBLIC_SHOP_CHECKOUT_BASE;
  if (base === undefined || base === '') return null;
  const trimmed = base.replace(/\/+$/, '');
  return {
    async signalerRefus(cleC: string, orderId: string, motif: MotifRefus): Promise<RefusResult> {
      // The same bound the dispatch read carries, for the same reason: a write
      // that never answers leaves the screen claiming « un instant » forever.
      let res: Response;
      try {
        res = await fetchBorne(`${trimmed}/checkout/dispatch/${encodeURIComponent(orderId)}/refusal`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cleC}`,
          },
          // EXACTLY ONE FIELD. The route's allowlist refuses anything else BY
          // NAME — including a `phone`, which is the whole point of its shape.
          body: JSON.stringify({ reason: motif }),
        }, DISPATCH_TIMEOUT_MS);
      } catch {
        return { ok: false, reason: 'unreachable' };
      }
      if (res.status === 401) return { ok: false, reason: 'bad_key' };
      // Choices 14 and 16 — Shop+'s two named answers about the doorstep: a fault
      // already recorded for this bag, and an order Séra did not record as
      // refused by her. Each is said; neither is « no answer ».
      if (res.status === 409 || res.status === 422) {
        const raison = ((await res.json().catch(() => null)) as { reason?: unknown } | null)?.reason;
        if (res.status === 409 && raison === 'already_recorded_for_package') return { ok: false, reason: 'deja_sac' };
        if (res.status === 422 && raison === 'not_refused_by_buyer') return { ok: false, reason: 'pas_refus_acheteuse' };
      }
      // 422 IS THE ROUTE'S « THIS ORDER HAS NO USABLE NUMBER » — both of its
      // reasons (`no_contact_on_order`, `phone_not_keyable`) mean the same
      // thing to a console: there is nobody to key a ladder to, retrying will
      // not change that, and saying « your network » about it would be false.
      if (res.status === 422) return { ok: false, reason: 'sans_contact' };
      // REFUS-IDEMPOTENCE-1 — 409 is « this order already has a note, and it
      // says something else ». Falling through to `unreachable` would tell him
      // to check his network about a call the server answered deliberately.
      //
      // A REPLAY OF THE SAME REASON IS NOT HERE, and never will be: the route
      // answers it 200 with the first decision, so a retry after a dropped
      // response lands on the success branch below — which is the entire point
      // of the key, and why this client does not special-case it.
      if (res.status === 409) return { ok: false, reason: 'deja_note' };
      if (!res.ok) return { ok: false, reason: 'unreachable' };
      return { ok: true };
    },

    async annulerSignalement(cleC: string, orderId: string): Promise<AnnulationResult> {
      let res: Response;
      try {
        res = await fetchBorne(`${trimmed}/checkout/dispatch/${encodeURIComponent(orderId)}/refusal/cancel`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${cleC}` },
          body: JSON.stringify({}),
        }, DISPATCH_TIMEOUT_MS);
      } catch {
        return { ok: false, reason: 'unreachable' };
      }
      if (res.status === 401) return { ok: false, reason: 'bad_key' };
      const corps = (await res.json().catch(() => null)) as { ok?: unknown; cancelled?: unknown; reason?: unknown } | null;
      // Cancelled now, or a replay of a cancel already done (`replay: true`):
      // the same truth. `cancelled` names the reason that was taken back.
      if (res.status === 200 && corps?.ok === true && typeof corps.cancelled === 'string') return { ok: true };
      // Nothing recorded any more: already taken back.
      if (res.status === 404 && corps?.reason === 'nothing_recorded') return { ok: true };
      return { ok: false, reason: 'unreachable' };
    },

    async renvoyerASera(cleC: string, orderId: string, commandId: string): Promise<RenvoiSeraResult> {
      let res: Response;
      try {
        res = await fetchBorne(`${trimmed}/checkout/dispatch/${encodeURIComponent(orderId)}/resend-sera`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cleC}`,
          },
          // EXACTLY ONE FIELD: the route refuses any other by name.
          body: JSON.stringify({ commandId }),
        }, DISPATCH_TIMEOUT_MS);
      } catch {
        return { ok: false, reason: 'unreachable' };
      }
      if (res.status === 202) return { ok: true };
      if (res.status === 401) return { ok: false, reason: 'bad_key' };
      if (res.status !== 409 && res.status !== 404) return { ok: false, reason: 'unreachable' };
      const corps = (await res.json().catch(() => null)) as { reason?: unknown; ending?: unknown } | null;
      // Only the route's own words are read: a 404 from anywhere else, or a
      // reason this console does not know, is not a sentence it may say.
      if (res.status === 404) return corps?.reason === 'not_found' ? { ok: false, reason: 'inconnue' } : { ok: false, reason: 'unreachable' };
      if (corps?.reason === 'already_pending') return { ok: false, reason: 'deja_en_route' };
      if (corps?.reason === 'nothing_delivered') return { ok: false, reason: 'rien_a_renvoyer' };
      // « le colis a été perdu » is said only when Shop+ says that ending.
      if (corps?.reason === 'delivery_ended' && corps.ending === 'colis_perdu') return { ok: false, reason: 'livraison_finie' };
      return { ok: false, reason: 'unreachable' };
    },
  };
}

/* ───── RB-3 — the GAINS read: frozen money splits, Shop+ Worker, key C ───── */

/**
 * FOUNDER DIRECTION 2026-08-08: « the gains tab […] the successful orders
 * completed with the money share well explained between supplier, reseller,
 * and fees and which rider delivered ».
 *
 * Every figure in a row is a byte of the order's IMMUTABLE Quote, frozen at
 * checkout and served by the Shop+ Worker (`GET /checkout/gains`) — this
 * client copies fields and NEVER derives one franc from another (Ten Laws #1:
 * the split reconciles at the source; #2: no app computes another domain's
 * amounts). The Worker itself refuses to serve any split canon's
 * `assertQuoteReconciles` rejects, so a row that arrives here reconciles.
 */

/** The ten frozen figures. ALL integer FCFA ≥ 0, or the row is dropped. */
export interface GainSplit {
  readonly sellerBasePrice: number;
  readonly sellerFundedCommission: number;
  readonly resellerMarkup: number;
  readonly deliveryFee: number;
  readonly productSubtotal: number;
  readonly buyerTotal: number;
  readonly sellerPlatformFee: number;
  readonly sellerNet: number;
  readonly resellerPlatformFee: number;
  readonly resellerNet: number;
}

export interface GainRow {
  readonly orderId: string;
  readonly createdAt: string;
  readonly productVersionId: string;
  readonly zoneTo: string;
  readonly split: GainSplit;
  /**
   * SE-LIVE-5 — Séra validated the delivery and the settlement records were
   * folded from the frozen quote. Absent on the wire (older Workers) reads
   * FALSE: an order is never called delivered by default.
   */
  readonly livree: boolean;
}

export type GainsResult =
  /** DISPATCH-PAGES-1 — same declared-partial law as `LivraisonsResult`, and
   *  the same count of rows set aside (LIGNES-ILLISIBLES). */
  | { readonly ok: true; readonly rows: readonly GainRow[]; readonly incomplet: boolean; readonly illisibles: number }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' };

export interface GainsServicePort {
  listGains(cleC: string): Promise<GainsResult>;
}

const SPLIT_CHAMPS: readonly (keyof GainSplit)[] = [
  'sellerBasePrice',
  'sellerFundedCommission',
  'resellerMarkup',
  'deliveryFee',
  'productSubtotal',
  'buyerTotal',
  'sellerPlatformFee',
  'sellerNet',
  'resellerPlatformFee',
  'resellerNet',
];

/** Whole or nothing — the console's standing law. A split missing ONE figure
 *  is dropped entirely: a money card with a hole where « part du
 *  fournisseur » should be is worse than a row that says to check later. */
function readGainRow(value: unknown): GainRow | null {
  if (value === null || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  if (typeof r['orderId'] !== 'string' || r['orderId'] === '') return null;
  if (typeof r['createdAt'] !== 'string' || Number.isNaN(Date.parse(r['createdAt']))) return null;
  if (typeof r['productVersionId'] !== 'string') return null;
  if (typeof r['zoneTo'] !== 'string') return null;
  const s = r['split'];
  if (s === null || typeof s !== 'object') return null;
  const sr = s as Record<string, unknown>;
  const split: Partial<Record<keyof GainSplit, number>> = {};
  for (const champ of SPLIT_CHAMPS) {
    const v = sr[champ];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return null;
    split[champ] = v;
  }
  return {
    orderId: r['orderId'],
    createdAt: r['createdAt'],
    productVersionId: r['productVersionId'],
    zoneTo: r['zoneTo'],
    split: split as GainSplit,
    livree: r['livree'] === true,
  };
}

export function resolveGainsService(): GainsServicePort | null {
  const base = process.env.EXPO_PUBLIC_SHOP_CHECKOUT_BASE;
  if (base === undefined || base === '') return null;
  const trimmed = base.replace(/\/+$/, '');
  return {
    async listGains(cleC: string): Promise<GainsResult> {
      // DISPATCH-PAGES-1 — the cursor walks the ORDER INDEX, so a page can be
      // empty of confirmed orders and still carry `next`: « no gains on this
      // page » is not « no more pages ».
      const rows: GainRow[] = [];
      let illisibles = 0;
      let cursor: string | undefined;
      for (let tour = 0; tour < PAGES_MAX; tour += 1) {
        let res: Response;
        try {
          res = await fetchBorne(
            `${trimmed}/checkout/gains?limit=${PAGE_LIVRAISONS}${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
            {
              headers: { Accept: 'application/json', Authorization: `Bearer ${cleC}` },
            },
            DISPATCH_TIMEOUT_MS,
          );
        } catch {
          return { ok: false, reason: 'unreachable' };
        }
        if (res.status === 401) return { ok: false, reason: 'bad_key' };
        if (!res.ok) return { ok: false, reason: 'unreachable' };
        const body = (await res.json().catch(() => null)) as { ok?: boolean; gains?: unknown; next?: unknown } | null;
        if (body?.ok !== true || !Array.isArray(body.gains)) return { ok: false, reason: 'unreachable' };
        for (const raw of body.gains) {
          const row = readGainRow(raw);
          if (row !== null) rows.push(row);
          else illisibles += 1;
        }
        if (typeof body.next !== 'string' || body.next === '') return { ok: true, rows, incomplet: false, illisibles };
        cursor = body.next;
      }
      return { ok: true, rows, incomplet: true, illisibles };
    },
  };
}

/* ── RESELLER-ACCOUNTS-1c — the account roster + suivi, Shop+ Worker, key C ── */

/**
 * FOUNDER ORDER, 2026-08-04: « on the console i can see the list of all
 * resellers and can decide to pause their access » + « a leaderboard where i
 * can monitor reseller's activities, their sales, their gains ».
 *
 * A row is the Worker's `AccountView` — name, contact, state, whether a code
 * handout is in flight. NO credential field exists on this wire by
 * construction (pinned server-side on raw bytes).
 */
export type EtatCompte = 'pending_access' | 'active' | 'paused';

export interface CompteRow {
  readonly accountId: string;
  readonly name: string;
  readonly email: string;
  readonly phone: string;
  readonly state: EtatCompte;
  readonly createdAt: string;
  readonly accessCodePending: boolean;
  /** CODE-REVU: « Voir le code » can answer for the pending admission code. */
  readonly accessCodeRevelable: boolean;
}

/** One suivi line: an EXACT COUNT and a summed net copied off frozen quotes —
 *  never a score, never a rank (deterministic-only; the sort is the count). */
export interface SuiviLigne {
  readonly accountId: string;
  readonly name: string;
  readonly state: string;
  readonly ventes: number;
  readonly netFcfa: number;
  readonly incomplet: boolean;
  /** AUDIT-B+2 F-71 — the confirmed sales whose commission §6.5 holds (under
   *  review, or kept by a violation): on her book's `Held` rung, so never in
   *  `ventes` nor `netFcfa`. Absent when there is none. */
  readonly misesDeCote?: { readonly n: number; readonly netFcfa: number };
}

export type ComptesResult =
  | { readonly ok: true; readonly comptes: readonly CompteRow[] }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' };

export type CompteActeResult =
  | { readonly ok: true; readonly state?: string }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' | 'wrong_state' | 'not_found' };

export type CodeAccesResult =
  | { readonly ok: true; readonly accountId: string; readonly code: string }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' | 'not_pending' | 'not_found' };

export type SuiviResult =
  /** SUIVI-PAGES-1 — `total`: how many accounts the roster holds, when the
   *  service said so; fewer lines than that means the read was cut short. */
  | { readonly ok: true; readonly lignes: readonly SuiviLigne[]; readonly total?: number }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' };

export type CodeAccesRevealResult =
  | { readonly ok: true; readonly accountId: string; readonly code: string }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' | 'no_code' | 'code_anterieur' | 'not_found' };

/** COMPTE-CLIENTE-2 — the one-time recovery code for a Shop+ BUYER's number:
 *  the code and when it stops working, nothing about her. */
export type CodeRecuperationResult =
  | { readonly ok: true; readonly code: string; readonly expiresAt: string }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' | 'no_account' | 'bad_phone' };

/** MOT-DE-PASSE-REVENDEUSE-1 — the one-time code for ONE seller's account,
 *  from the only answer that will ever show it. */
export type CodeOubliResult =
  | { readonly ok: true; readonly code: string }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' | 'not_found' };

/** ARRET-COMMANDES-CONSOLE-1 — what keeps new orders back at Shop+: his button,
 *  by the time he pressed it (null when it is not on), and a setting of Shop+'s
 *  own, which his button cannot lift. */
export type ArretCommandesResult =
  | { readonly ok: true; readonly depuis: string | null; readonly reglage: boolean }
  | { readonly ok: false; readonly reason: 'bad_key' | 'unreachable' };

export interface ComptesServicePort {
  /** Reads the stop of every new order, or turns it with `stopped`: Shop+
   *  answers what its buyers meet now, either way. */
  arretCommandes(cleC: string, stopped?: boolean): Promise<ArretCommandesResult>;
  /** COMPTE-CLIENTE-2 — a buyer forgot her password, or her number was taken:
   *  he mints a code for the NUMBER and gives it by calling that number. */
  codeRecuperationCliente(cleC: string, phone: string): Promise<CodeRecuperationResult>;
  listComptes(cleC: string): Promise<ComptesResult>;
  codeAcces(cleC: string, accountId: string): Promise<CodeAccesResult>;
  /** CODE-REVU — reread the UNCONSUMED admission code (spent = gone). */
  revoirCodeAcces(cleC: string, accountId: string): Promise<CodeAccesRevealResult>;
  /** A seller forgot her password: a code for her account, whatever its state,
   *  that he gives by calling the number on it. A new one replaces the last. */
  codeOubli(cleC: string, accountId: string): Promise<CodeOubliResult>;
  pause(cleC: string, accountId: string): Promise<CompteActeResult>;
  resume(cleC: string, accountId: string): Promise<CompteActeResult>;
  listSuivi(cleC: string): Promise<SuiviResult>;
}

const ETATS_COMPTE: readonly string[] = ['pending_access', 'active', 'paused'];

function readCompteRow(raw: unknown): CompteRow | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r['accountId'] !== 'string' || r['accountId'] === '') return null;
  if (typeof r['name'] !== 'string' || r['name'] === '') return null;
  if (typeof r['email'] !== 'string') return null;
  if (typeof r['phone'] !== 'string') return null;
  if (typeof r['state'] !== 'string' || !ETATS_COMPTE.includes(r['state'])) return null;
  if (typeof r['createdAt'] !== 'string') return null;
  return {
    accountId: r['accountId'], name: r['name'], email: r['email'], phone: r['phone'],
    state: r['state'] as EtatCompte, createdAt: r['createdAt'],
    accessCodePending: r['accessCodePending'] === true,
    accessCodeRevelable: r['accessCodeRevelable'] === true,
  };
}

function readSuiviLigne(raw: unknown): SuiviLigne | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r['accountId'] !== 'string' || r['accountId'] === '') return null;
  if (typeof r['name'] !== 'string') return null;
  if (typeof r['state'] !== 'string') return null;
  if (typeof r['ventes'] !== 'number' || !Number.isInteger(r['ventes']) || r['ventes'] < 0) return null;
  if (typeof r['netFcfa'] !== 'number' || !Number.isInteger(r['netFcfa']) || r['netFcfa'] < 0) return null;
  const ret = r['misesDeCote'];
  const misesDeCote =
    ret !== null && typeof ret === 'object' &&
    Number.isInteger((ret as Record<string, unknown>)['n']) && ((ret as Record<string, number>)['n'] ?? 0) > 0 &&
    Number.isInteger((ret as Record<string, unknown>)['netFcfa']) && ((ret as Record<string, number>)['netFcfa'] ?? -1) >= 0
      ? { n: (ret as Record<string, number>)['n']!, netFcfa: (ret as Record<string, number>)['netFcfa']! }
      : undefined;
  return {
    accountId: r['accountId'], name: r['name'], state: r['state'],
    ventes: r['ventes'], netFcfa: r['netFcfa'], incomplet: r['incomplet'] === true,
    ...(misesDeCote !== undefined ? { misesDeCote } : {}),
  };
}

/** Two parts of one account's row, from two pages, summed — the held part too. */
function sommeMisesDeCote(a: SuiviLigne['misesDeCote'], b: SuiviLigne['misesDeCote']): SuiviLigne['misesDeCote'] {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return { n: a.n + b.n, netFcfa: a.netFcfa + b.netFcfa };
}

export function resolveComptesService(): ComptesServicePort | null {
  const base = process.env.EXPO_PUBLIC_SHOP_CHECKOUT_BASE;
  if (base === undefined || base === '') return null;
  const trimmed = base.replace(/\/+$/, '');

  async function appel(chemin: string, cleC: string, init: RequestInit = {}) {
    try {
      const res = await fetchBorne(`${trimmed}${chemin}`, {
        ...init,
        headers: {
          Accept: 'application/json',
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          Authorization: `Bearer ${cleC}`,
        },
      }, DISPATCH_TIMEOUT_MS);
      return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
    } catch {
      return null;
    }
  }

  const acte = async (chemin: string, cleC: string, accountId: string): Promise<CompteActeResult> => {
    const res = await appel(chemin, cleC, { method: 'POST', body: JSON.stringify({ accountId }) });
    if (res === null) return { ok: false, reason: 'unreachable' };
    if (res.status === 401) return { ok: false, reason: 'bad_key' };
    if (res.status === 404) return { ok: false, reason: 'not_found' };
    // wrong_state is HONEST, not a failure to hide: pausing a pending account,
    // resuming an active one — the book said no, and the row must re-read.
    if (res.status === 409) return { ok: false, reason: 'wrong_state' };
    if (res.body?.['ok'] !== true) return { ok: false, reason: 'unreachable' };
    return { ok: true, ...(typeof res.body['state'] === 'string' ? { state: res.body['state'] } : {}) };
  };

  return {
    async arretCommandes(cleC: string, stopped?: boolean): Promise<ArretCommandesResult> {
      const res = await appel('/checkout/arret', cleC, stopped === undefined ? {} : { method: 'POST', body: JSON.stringify({ stopped }) });
      if (res?.status === 401) return { ok: false, reason: 'bad_key' };
      const { ok, stopped: arrete, byButton, byCommandLine, since } = (res?.status === 200 ? res.body : null) ?? {};
      // `stopped` is what a buyer meets. When neither stop explains it, or his
      // own names no time, this console does not know: it guesses neither way.
      if (ok !== true || typeof byButton !== 'boolean' || typeof byCommandLine !== 'boolean' || arrete !== (byButton || byCommandLine)) {
        return { ok: false, reason: 'unreachable' };
      }
      if (!byButton) return { ok: true, depuis: null, reglage: byCommandLine };
      if (typeof since !== 'string' || !ISO_SHOP.test(since)) return { ok: false, reason: 'unreachable' };
      return { ok: true, depuis: since, reglage: byCommandLine };
    },

    async codeRecuperationCliente(cleC: string, phone: string): Promise<CodeRecuperationResult> {
      const res = await appel('/buyer/accounts/recovery-code', cleC, { method: 'POST', body: JSON.stringify({ phone }) });
      if (res === null) return { ok: false, reason: 'unreachable' };
      if (res.status === 401) return { ok: false, reason: 'bad_key' };
      if (res.status === 404 && res.body?.['reason'] === 'no_account') return { ok: false, reason: 'no_account' };
      if (res.status === 400) return { ok: false, reason: 'bad_phone' };
      const code = res.body?.['code'];
      const expiresAt = res.body?.['expiresAt'];
      if (res.body?.['ok'] !== true || typeof code !== 'string' || typeof expiresAt !== 'string') return { ok: false, reason: 'unreachable' };
      return { ok: true, code, expiresAt };
    },

    async listComptes(cleC: string): Promise<ComptesResult> {
      const res = await appel('/reseller/accounts', cleC);
      if (res === null) return { ok: false, reason: 'unreachable' };
      if (res.status === 401) return { ok: false, reason: 'bad_key' };
      if (res.body?.['ok'] !== true || !Array.isArray(res.body['accounts'])) return { ok: false, reason: 'unreachable' };
      const comptes: CompteRow[] = [];
      for (const raw of res.body['accounts']) {
        const row = readCompteRow(raw);
        if (row !== null) comptes.push(row);
      }
      return { ok: true, comptes };
    },

    async codeAcces(cleC: string, accountId: string): Promise<CodeAccesResult> {
      const res = await appel('/reseller/accounts/access-code', cleC, {
        method: 'POST',
        body: JSON.stringify({ accountId }),
      });
      if (res === null) return { ok: false, reason: 'unreachable' };
      if (res.status === 401) return { ok: false, reason: 'bad_key' };
      if (res.status === 404) return { ok: false, reason: 'not_found' };
      if (res.status === 409) return { ok: false, reason: 'not_pending' };
      const code = res.body?.['code'];
      const id = res.body?.['accountId'];
      if (res.body?.['ok'] !== true || typeof code !== 'string' || typeof id !== 'string') {
        return { ok: false, reason: 'unreachable' };
      }
      return { ok: true, accountId: id, code };
    },

    async revoirCodeAcces(cleC: string, accountId: string): Promise<CodeAccesRevealResult> {
      const res = await appel('/reseller/accounts/access-code/reveal', cleC, {
        method: 'POST',
        body: JSON.stringify({ accountId }),
      });
      if (res === null) return { ok: false, reason: 'unreachable' };
      if (res.status === 401) return { ok: false, reason: 'bad_key' };
      if (res.status === 404 || res.status === 409) {
        const raison = res.body !== null && typeof res.body === 'object' ? (res.body as Record<string, unknown>)['reason'] : null;
        return {
          ok: false,
          reason: raison === 'no_code' || raison === 'code_anterieur' || raison === 'not_found' ? raison : 'unreachable',
        };
      }
      const code = res.body?.['code'];
      const id = res.body?.['accountId'];
      if (res.body?.['ok'] !== true || typeof code !== 'string' || typeof id !== 'string') {
        return { ok: false, reason: 'unreachable' };
      }
      return { ok: true, accountId: id, code };
    },

    async codeOubli(cleC: string, accountId: string): Promise<CodeOubliResult> {
      const res = await appel('/reseller/accounts/recovery-code', cleC, { method: 'POST', body: JSON.stringify({ accountId }) });
      if (res?.status === 401) return { ok: false, reason: 'bad_key' };
      if (res?.status === 404) return { ok: false, reason: 'not_found' };
      const code = res?.body?.['code'];
      // It opens the account it names: said for hers, or not at all.
      if (res?.body?.['ok'] !== true || res.body['accountId'] !== accountId || typeof code !== 'string') return { ok: false, reason: 'unreachable' };
      return { ok: true, code };
    },

    pause: (cleC, accountId) => acte('/reseller/accounts/pause', cleC, accountId),
    resume: (cleC, accountId) => acte('/reseller/accounts/resume', cleC, accountId),

    /**
     * SUIVI-PAGES-1 (AUDIT-B+2 F-72) — the board a page at a time. Each page
     * is a PART: an account's lines are summed across pages, and one the page
     * cap left unfinished is DECLARED partial, never counted as whole. An
     * older Worker ignores `paged` and answers the whole board at once.
     */
    async listSuivi(cleC: string): Promise<SuiviResult> {
      const parCompte = new Map<string, SuiviLigne>();
      const aSuivre = new Set<string>();
      /** Accounts already read to their last sale. The service orders active
       *  accounts first, so one paused between two pages moves behind the
       *  cursor and is served again whole (the slice's verifier, MAJOR 1):
       *  summing it twice would double her count and her net. */
      const finis = new Set<string>();
      let total: number | undefined;
      let cursor: string | undefined;
      let reprise = false;
      const fin = (coupe: boolean): SuiviResult => {
        const lignes = [...parCompte.values()].map((l) => (coupe && aSuivre.has(l.accountId) ? { ...l, incomplet: true } : l));
        // THE ORDER IS AN EXACT COUNT, DESCENDING — deterministic and explainable
        // in one sentence, per the reputation law's own precedent. Ties break by
        // net then id so the board never reshuffles between reads. A PARTIAL
        // row is never ranked against whole ones: it goes last (F-72).
        lignes.sort((a, b) =>
          Number(a.incomplet) - Number(b.incomplet) || b.ventes - a.ventes || b.netFcfa - a.netFcfa || (a.accountId < b.accountId ? -1 : 1));
        return { ok: true, lignes, ...(total !== undefined ? { total } : {}) };
      };
      for (let tour = 0; tour < PAGES_MAX_SUIVI; tour += 1) {
        const res = await appel(`/reseller/suivi?paged=1${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`, cleC);
        if (res === null) return { ok: false, reason: 'unreachable' };
        if (res.status === 401) return { ok: false, reason: 'bad_key' };
        // Her account left the roster between two pages: read again from the start.
        if (res.status === 409 && res.body?.['reason'] === 'curseur_perdu' && !reprise) {
          reprise = true;
          parCompte.clear();
          aSuivre.clear();
          finis.clear();
          cursor = undefined;
          continue;
        }
        if (res.body?.['ok'] !== true || !Array.isArray(res.body['lignes'])) return { ok: false, reason: 'unreachable' };
        for (const raw of res.body['lignes']) {
          const l = readSuiviLigne(raw);
          if (l === null || finis.has(l.accountId)) continue;
          const deja = parCompte.get(l.accountId);
          const misesDeCote = deja === undefined ? l.misesDeCote : sommeMisesDeCote(deja.misesDeCote, l.misesDeCote);
          parCompte.set(l.accountId, deja === undefined ? l : {
            ...deja, ventes: deja.ventes + l.ventes, netFcfa: deja.netFcfa + l.netFcfa, incomplet: deja.incomplet || l.incomplet,
            ...(misesDeCote !== undefined ? { misesDeCote } : {}),
          });
          if ((raw as Record<string, unknown>)['suite'] === true) aSuivre.add(l.accountId);
          else {
            aSuivre.delete(l.accountId);
            finis.add(l.accountId);
          }
        }
        const t = res.body['total'];
        if (typeof t === 'number' && Number.isInteger(t) && t >= 0) total = t;
        const next = res.body['next'];
        if (typeof next !== 'string' || next === '') return fin(false);
        cursor = next;
      }
      return fin(true);
    },
  };
}
