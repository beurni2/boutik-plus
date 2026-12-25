/**
 * READINESS-WIRE-1b-ii — the FOURNISSEUR surface's one outbound port.
 *
 * FOUNDER RULING (2026-08-02): suppliers' webapps are fulfillment-only —
 * accept commandes, upload the readiness photo proof, follow until delivery.
 * This module is the WHOLE of what their surface can say to the platform, and
 * the personal code (1b-i) is the WHOLE of its credential: presented as
 * Bearer, identity derived server-side, never claimed here.
 *
 * ═══ THE CODE LIVES IN THEIR BROWSER, NEVER IN THE BUNDLE ═══
 * Exactly the operator-console discipline: no `EXPO_PUBLIC_*` carries any
 * code; it is typed once at the door and persisted in the supplier's own
 * localStorage. And this bundle carries NO offers write key — the fournisseur
 * export never receives it, and the artifact gate proves its absence.
 *
 * UNSET RESOLVES TO NOTHING, NEVER TO DEMO — the standing law of this app's
 * outbound ports.
 */

import type { MediaRefInput } from '../supply/assets';
import { fetchBorne, LECTURE_MS, RELAIS_MS } from '../reseau';

/** Mirrors the /mine ALLOWLIST (offer-service fulfillment-do.ts) — nothing
 *  else ever arrives, and the reader drops anything malformed. */
export interface CommandeRow {
  readonly orderId: string;
  readonly productName: string;
  readonly productVersionId: string;
  readonly offerVersion: string;
  readonly paymentMode: string;
  readonly paidAt: string;
  readonly sellerBasePrice: number;
  /**
   * The book's marks, in road order. BOUTIK-SUIVI (founder, 2026-08-09) adds
   * the last two: `handedOverAt` is HIS confirmed ramassage check (the colis
   * left his hands → « En route »), `deliveredAt` is Séra's delivery as it
   * reached this book (→ « Livré et terminé »). Neither is ever asserted by
   * this app.
   */
  readonly fulfillment?: {
    readonly acceptedAt?: string;
    readonly readyAt?: string;
    readonly handedOverAt?: string;
    readonly deliveredAt?: string;
    /** RETOUR-VIVANT-1 — HIS confirmed RETURN code: the refused colis came
     *  back into his hands (→ the archive, « colis revenu »). */
    readonly returnedAt?: string;
    /** REMBOURSEMENT-2 — HIS refusal: « je ne peux pas fournir » (→ the
     *  archive; the buyer is refunded). */
    readonly refusedAt?: string;
    /** REMBOURSABLE-1 (F-02) — the refusal was the FOUNDER's cancellation,
     *  not his: the card says Boutik+ did it. Read only beside `refusedAt`. */
    readonly refusPar?: 'fondateur';
    /** REMBOURSABLE-1 (F-08) — the rider refused the colis at pickup: the
     *  order is over and the colis never left his hands (→ the archive). */
    readonly pickupRefusedAt?: string;
    /** RETOUR-RAYON-1 — the buyer refused it at her door: it left his hands
     *  and the rider brings it back (→ « En route », with the return check). */
    readonly refuseePorteAt?: string;
    /** RETOUR-RAYON-1 — only for a refused unit that goes back on sale: it
     *  waits for his return code, is on its way back to sale, or is back. */
    readonly remiseEnVente?: 'au_retour' | 'en_cours' | 'faite';
    /** Founder choice 4 — Séra declared the parcel lost (→ the archive). His
     *  own read carries this mark alone on such an order. */
    readonly lostAt?: string;
  };
  /**
   * COLIS-FOURNISSEUR-1 — the colis this order travels in (one buyer, one
   * address, all HIS): the package's id and every order in it. His screen
   * shows them as ONE card, made ready in ONE act. Absent on an order alone.
   */
  readonly colis?: { readonly packageId: string; readonly orderIds: readonly string[] };
}

export type MineResult =
  /** `next`: older FINISHED orders remain — the cursor that asks for them. */
  | { readonly ok: true; readonly orders: readonly CommandeRow[]; readonly next?: string }
  /** `bad_code`: the door refused — its own sentence, distinct from the road
   *  being down; the screen returns to the code door. */
  | { readonly ok: false; readonly reason: 'bad_code' | 'unreachable' | 'hors_ligne' };

/** The phone's own word that it has no network, read when a request could not even leave. */
const sansReseau = (): boolean => (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false;

/**
 * LISTER-POUR-1c — ONE of his products, as `GET /offers/mine` serves it
 * (offer-service supplier-list.ts, the founder-ruled PRODUITS-READ-1 shape,
 * scoped by the identity his CODE derives — never by anything this app says).
 * READ-ONLY BY CONSTRUCTION: this port exposes no write for it, and the
 * service refuses a personal code on every offer write anyway (1a pins it).
 */
export interface ProduitRow {
  readonly offerId: string;
  readonly productVersionId: string;
  readonly name: string;
  readonly category: string;
  readonly basePrice: number;
  /** RECOIT-PAR-VENTE-1 — the reseller's commission his price pays for, the
   *  offer's own figure. Absent when the wire did not say it as a whole amount:
   *  what one sale leaves him is then not said either, never guessed. */
  readonly resellerCommission?: number;
  readonly available: number;
  readonly assetRefs: readonly string[];
  /**
   * VIDEO-PARTOUT (founder order 2026-08-03: « Put the video as well on the
   * supplier surface »). It ALREADY arrived on this wire — `/offers/mine` runs
   * the same `buildSupplierList` projection as the founder's own list — so this
   * field only stops discarding it. Absent ⇒ the product has no clip.
   */
  readonly videoRef?: string;
  readonly variantsNote?: string;
  /** ABSENT means live to resellers right now; present names WHY it is not —
   *  the refusal ladder's own reason, never a local re-derivation.
   *  `raison_inconnue` is this app's own word for a reason it does not know
   *  yet (a newer Worker's rung): hidden, cause unnamed — never live. */
  readonly hiddenReason?: 'product_not_active' | 'product_not_approved' | 'offer_not_active' | 'category_stopped' | 'offer_not_effective' | 'no_photo' | 'stock_unconfirmed' | 'looks_like_phone' | 'raison_inconnue';
  /** STOCK-VRAI-1 (AUDIT-B+2 F-12) — the sale window as the stored offer holds
   *  it; absent from an older Worker or unreadable (no date is then said). */
  readonly effective?: string;
  readonly expiry?: string;
}

export type ProduitsResult =
  /** CATALOGUE-PAGES-1 — `incomplet`: the page cap ended the sweep with pages
   *  still standing; the rows are real, the list is declared partial. */
  | { readonly ok: true; readonly produits: readonly ProduitRow[]; readonly incomplet?: boolean }
  | { readonly ok: false; readonly reason: 'bad_code' | 'unreachable' };

export type ActResult =
  | { readonly ok: true }
  /** `annulee` — the order was already cancelled (the founder's « Annuler et
   *  rembourser »): nothing to retry, his list must be read again. */
  | { readonly ok: false; readonly reason: 'bad_code' | 'not_yours_or_unknown' | 'annulee' | 'unreachable' };

/** REMBOURSEMENT-2 — his refusal answers `refused` (or `already_refused`),
 *  or `already_ready` once the colis is on Séra's road. */
export type RefusResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'bad_code' | 'not_yours_or_unknown' | 'already_ready' | 'unreachable' };

export type ChallengeResult =
  | { readonly ok: true; readonly challenge: string; readonly expiresAt: string }
  | { readonly ok: false; readonly reason: 'bad_code' | 'not_accepted' | 'already_ready' | 'not_yours_or_unknown' | 'annulee' | 'unreachable' };

/** The named server refusals « Produit prêt » can answer — surfaced, never
 *  collapsed into a generic failure (each asks a DIFFERENT act of the
 *  supplier: re-fetch a challenge vs call the founder vs retry). */
export type ReadyRefusal =
  | 'not_canonical_or_foreign_secret'
  | 'not_accepted'
  | 'challenge_missing_or_mismatched'
  | 'challenge_expired'
  | 'challenge_already_used'
  | 'locked_terms_mismatch'
  | 'already_ready'
  | 'not_yours_or_unknown'
  | 'photo_not_uploaded';

export type ReadyResult =
  | { readonly ok: true; readonly status: 'ready' | 'already_ready'; readonly confirmedAt: string }
  | { readonly ok: false; readonly reason: 'bad_code' | 'unreachable' | 'annulee' | ReadyRefusal };

/**
 * RAMASSAGE (founder, 2026-08-09) — the pickup check, on the SUPPLIER's own
 * surface: the coursier says the code his app shows, the supplier types it,
 * Séra judges it behind the Worker. The verdict names the act; everything
 * that is not a verdict is a refusal, never dressed as one.
 */
export type RamassageResult =
  | { readonly ok: true; readonly verdict: 'confirme' | 'non_confirme' }
  | { readonly ok: false; readonly reason: 'bad_code' | 'not_yours_or_unknown' | 'unreachable' }
  /** Founder choice 3 (batch 21) — Boutik+ cancelled this order: its parcel goes to no rider. */
  | { readonly ok: false; readonly reason: 'annulee' };

/** RETOUR-VIVANT-1 — the return check answers in the ramassage's exact
 *  vocabulary: a verdict names the act, everything else is a refusal. */
export type RetourResult = Exclude<RamassageResult, { readonly reason: 'annulee' }>;

/** SONNERIE-1 — why the book did not take a phone. `echec`: no answer, or one that names nothing he can act on. */
export type SonnerieRefus = 'bad_code' | 'cle_changee' | 'trop_de_telephones' | 'service_inconnu' | 'echec';
export type SonnerieResult = { readonly ok: true } | { readonly ok: false; readonly reason: SonnerieRefus };
export type CleResult = { readonly ok: true; readonly cle: string } | { readonly ok: false; readonly reason: SonnerieRefus };

/** ECRAN-ARRETE-1 — what a stopped page says of itself: the error's name, and `file:line:column` in the page's own code. */
export interface ArretEcran {
  readonly erreur: string;
  readonly ou: readonly string[];
}

export interface FournisseurServicePort {
  /** One page of his orders: the first (no cursor) carries every order still
   *  on the road; a cursor asks for the older finished ones after it. */
  listMine(code: string, cursor?: string): Promise<MineResult>;
  /** LISTER-POUR-1c — his own products, same door, same Bearer. */
  listProduits(code: string): Promise<ProduitsResult>;
  accept(code: string, orderId: string): Promise<ActResult>;
  /** REMBOURSEMENT-2 — « Je ne peux pas fournir », before « prêt » only. */
  refuser(code: string, orderId: string): Promise<RefusResult>;
  challenge(code: string, orderId: string): Promise<ChallengeResult>;
  /** The typed code travels as `codeRamassage` — `code` is the Bearer's name
   *  on this wire, and the two must never be confusable. */
  verifierRamassage(code: string, orderId: string, codeRamassage: string): Promise<RamassageResult>;
  /** RETOUR-VIVANT-1 — the coursier's RETURN code, typed by the supplier
   *  when a refused colis comes back; travels as `codeRetour`, same door
   *  discipline as the ramassage check. */
  verifierRetour(code: string, orderId: string, codeRetour: string): Promise<RetourResult>;
  /** The strict canon confirmation travels whole; the Worker re-parses it. */
  ready(code: string, confirmation: {
    orderId: string;
    photoRef: MediaRefInput;
    readinessChallenge: string;
    qty: number;
    variant: string;
    availableConfirmed: boolean;
    at: string;
  }): Promise<ReadyResult>;
  /** SONNERIE-1 — the public key his phone subscribes with, to be rung by the book. */
  cleSonnerie(code: string): Promise<CleResult>;
  poserSonnerie(code: string, endpoint: string, cle: string): Promise<SonnerieResult>;
  /** True once the book says it forgot this phone. */
  arreterSonnerie(code: string, endpoint: string): Promise<boolean>;
  /** ECRAN-ARRETE-1 — true once the book has it. */
  direArret(code: string, arret: ArretEcran): Promise<boolean>;
}

const READY_REFUSALS: readonly ReadyRefusal[] = [
  'not_canonical_or_foreign_secret', 'not_accepted', 'challenge_missing_or_mismatched',
  'challenge_expired', 'challenge_already_used', 'locked_terms_mismatch',
  'already_ready', 'not_yours_or_unknown', 'photo_not_uploaded',
];

/**
 * FOURNISSEUR-VRAI-1 (verifier minor 5) — a header carries Latin-1 only. A
 * phone's long dash « – » in the typed code made `fetch` THROW, so he read
 * « Impossible de joindre le service » forever and was never sent back to the
 * door. Anything outside printable ASCII travels as « - »; the server's own
 * reading of the code (it ignores separators) decides the rest.
 */
/** One page of the platform's catalogue (his are filtered from it server-side). */
const PAGE_PRODUITS = 40;
const PAGES_MAX_PRODUITS = 25;

export const enTete = (code: string): string => `Bearer ${code.replace(/[^\x20-\x7E]/g, '-')}`;

export function resolveFournisseurService(): FournisseurServicePort | null {
  const base = process.env.EXPO_PUBLIC_OFFER_BASE;
  if (base === undefined || base === '') return null;
  const trimmed = base.replace(/\/$/, '');

  const post = async (path: string, code: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> } | null> => {
    try {
      const res = await fetchBorne(`${trimmed}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: enTete(code) },
        body: JSON.stringify(body),
      }, path.endsWith('/verify') ? RELAIS_MS : LECTURE_MS);
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: res.status, json };
    } catch {
      return null;
    }
  };

  return {
    async listMine(code: string, cursor?: string): Promise<MineResult> {
      let res: Response;
      try {
        res = await fetchBorne(`${trimmed}/fulfillment/mine${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`, {
          headers: { Accept: 'application/json', Authorization: enTete(code) },
        }, LECTURE_MS);
      } catch {
        // Her network, not the service: the page says so in her words.
        return { ok: false, reason: sansReseau() ? 'hors_ligne' : 'unreachable' };
      }
      if (res.status === 401) return { ok: false, reason: 'bad_code' };
      if (!res.ok) return { ok: false, reason: 'unreachable' };
      const body = (await res.json().catch(() => null)) as { ok?: boolean; orders?: unknown; next?: unknown } | null;
      if (body?.ok !== true || !Array.isArray(body.orders)) return { ok: false, reason: 'unreachable' };
      const orders: CommandeRow[] = [];
      for (const raw of body.orders) {
        const row = readCommandeRow(raw);
        if (row !== null) orders.push(row);
      }
      // An older Worker sends no `next`: its one answer is the whole list.
      return typeof body.next === 'string' && body.next !== '' ? { ok: true, orders, next: body.next } : { ok: true, orders };
    },

    /**
     * CATALOGUE-PAGES-1 (AUDIT-B+2 F-05) — a page at a time: one request for
     * the whole catalogue failed near 50 products on the platform. Whole or
     * nothing, like every paged read here; an older Worker answers everything
     * with no `next`.
     */
    async listProduits(code: string): Promise<ProduitsResult> {
      let produits: ProduitRow[] = [];
      let cursor: string | undefined;
      let reprise = false;
      for (let tour = 0; tour < PAGES_MAX_PRODUITS; tour += 1) {
        let res: Response;
        try {
          res = await fetchBorne(
            `${trimmed}/offers/mine?limit=${PAGE_PRODUITS}${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
            { headers: { Accept: 'application/json', Authorization: enTete(code) } },
            LECTURE_MS,
          );
        } catch {
          return { ok: false, reason: 'unreachable' };
        }
        if (res.status === 401) return { ok: false, reason: 'bad_code' };
        // A product deleted between two pages took the cursor with it: read
        // the list once more from the start, never guess where it resumes.
        if (res.status === 409 && !reprise) {
          reprise = true;
          produits = [];
          cursor = undefined;
          continue;
        }
        if (!res.ok) return { ok: false, reason: 'unreachable' };
        const body = (await res.json().catch(() => null)) as { items?: unknown; next?: unknown } | null;
        if (body === null || !Array.isArray(body.items)) return { ok: false, reason: 'unreachable' };
        for (const raw of body.items) {
          const row = readProduitRow(raw);
          if (row !== null) produits.push(row);
        }
        if (typeof body.next !== 'string' || body.next === '') return { ok: true, produits };
        cursor = body.next;
      }
      return { ok: true, produits, incomplet: true };
    },

    async accept(code: string, orderId: string): Promise<ActResult> {
      const res = await post('/fulfillment/accept', code, { orderId });
      if (res === null) return { ok: false, reason: 'unreachable' };
      if (res.status === 401) return { ok: false, reason: 'bad_code' };
      if (res.status === 404) return { ok: false, reason: 'not_yours_or_unknown' };
      if (res.status === 409 && res.json['reason'] === 'refusee') return { ok: false, reason: 'annulee' };
      if (res.json['ok'] !== true) return { ok: false, reason: 'unreachable' };
      return { ok: true };
    },

    async refuser(code: string, orderId: string): Promise<RefusResult> {
      const res = await post('/fulfillment/refuse', code, { orderId });
      if (res === null) return { ok: false, reason: 'unreachable' };
      if (res.status === 401) return { ok: false, reason: 'bad_code' };
      if (res.status === 404) return { ok: false, reason: 'not_yours_or_unknown' };
      if (res.json['reason'] === 'already_ready') return { ok: false, reason: 'already_ready' };
      const status = res.json['status'];
      if (res.json['ok'] === true && (status === 'refused' || status === 'already_refused')) return { ok: true };
      return { ok: false, reason: 'unreachable' };
    },

    async challenge(code: string, orderId: string): Promise<ChallengeResult> {
      const res = await post('/fulfillment/ready/challenge', code, { orderId });
      if (res === null) return { ok: false, reason: 'unreachable' };
      if (res.status === 401) return { ok: false, reason: 'bad_code' };
      if (res.status === 404) return { ok: false, reason: 'not_yours_or_unknown' };
      // Boutik+ cancelled it after his list was read: never « réessayez ».
      if (res.status === 409 && res.json['reason'] === 'refusee') return { ok: false, reason: 'annulee' };
      const reason = res.json['reason'];
      if (reason === 'not_accepted' || reason === 'already_ready') return { ok: false, reason };
      const challenge = res.json['challenge'];
      const expiresAt = res.json['expiresAt'];
      if (res.json['ok'] !== true || typeof challenge !== 'string' || typeof expiresAt !== 'string') {
        return { ok: false, reason: 'unreachable' };
      }
      return { ok: true, challenge, expiresAt };
    },

    async verifierRamassage(code: string, orderId: string, codeRamassage: string): Promise<RamassageResult> {
      const res = await post('/fulfillment/ramassage/verify', code, { orderId, codeRamassage });
      if (res === null) return { ok: false, reason: 'unreachable' };
      if (res.status === 401) return { ok: false, reason: 'bad_code' };
      if (res.status === 404) return { ok: false, reason: 'not_yours_or_unknown' };
      if (res.status === 409 && res.json['reason'] === 'refusee') return { ok: false, reason: 'annulee' };
      const verdict = res.json['verdict'];
      if (res.json['ok'] === true && (verdict === 'confirme' || verdict === 'non_confirme')) {
        return { ok: true, verdict };
      }
      // `sera_unreachable` and every malformed answer land here: try again is
      // the only honest sentence — a verdict is never invented client-side.
      return { ok: false, reason: 'unreachable' };
    },

    async verifierRetour(code: string, orderId: string, codeRetour: string): Promise<RetourResult> {
      const res = await post('/fulfillment/retour/verify', code, { orderId, codeRetour });
      if (res === null) return { ok: false, reason: 'unreachable' };
      if (res.status === 401) return { ok: false, reason: 'bad_code' };
      if (res.status === 404) return { ok: false, reason: 'not_yours_or_unknown' };
      const verdict = res.json['verdict'];
      if (res.json['ok'] === true && (verdict === 'confirme' || verdict === 'non_confirme')) {
        return { ok: true, verdict };
      }
      return { ok: false, reason: 'unreachable' };
    },

    async ready(code, confirmation): Promise<ReadyResult> {
      const res = await post('/fulfillment/ready', code, confirmation);
      if (res === null) return { ok: false, reason: 'unreachable' };
      if (res.status === 401) return { ok: false, reason: 'bad_code' };
      if (res.status === 409 && res.json['reason'] === 'refusee') return { ok: false, reason: 'annulee' };
      const status = res.json['status'];
      const confirmedAt = res.json['confirmedAt'];
      if (res.json['ok'] === true && (status === 'ready' || status === 'already_ready') && typeof confirmedAt === 'string') {
        return { ok: true, status, confirmedAt };
      }
      const reason = res.json['reason'];
      if (typeof reason === 'string' && (READY_REFUSALS as readonly string[]).includes(reason)) {
        return { ok: false, reason: reason as ReadyRefusal };
      }
      return { ok: false, reason: 'unreachable' };
    },

    async cleSonnerie(code: string): Promise<CleResult> {
      try {
        const res = await fetchBorne(`${trimmed}/fulfillment/sonnerie`, {
          headers: { Accept: 'application/json', Authorization: enTete(code) },
        }, LECTURE_MS);
        if (res.status === 401) return { ok: false, reason: 'bad_code' };
        const { cle } = (await res.json()) as { cle?: unknown };
        return typeof cle === 'string' ? { ok: true, cle } : { ok: false, reason: 'echec' };
      } catch {
        return { ok: false, reason: 'echec' };
      }
    },

    async poserSonnerie(code: string, endpoint: string, cle: string): Promise<SonnerieResult> {
      const res = await post('/fulfillment/sonnerie', code, { endpoint, cle });
      if (res?.json['ok'] === true) return { ok: true };
      if (res?.status === 401) return { ok: false, reason: 'bad_code' };
      const reason = res?.json['reason'];
      return { ok: false, reason: reason === 'cle_changee' || reason === 'trop_de_telephones' || reason === 'service_inconnu' ? reason : 'echec' };
    },

    async arreterSonnerie(code: string, endpoint: string): Promise<boolean> {
      return (await post('/fulfillment/sonnerie/arreter', code, { endpoint }))?.json['ok'] === true;
    },

    async direArret(code: string, arret: ArretEcran): Promise<boolean> {
      try {
        const res = await fetchBorne(`${trimmed}/fulfillment/ecran-arrete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: enTete(code) },
          body: JSON.stringify(arret),
          // « Recharger » is under the thumb: the browser finishes this for a page already gone.
          keepalive: true,
        }, LECTURE_MS);
        return res.ok;
      } catch {
        return false;
      }
    },
  };
}

/** Every reason the ladder can send (`projection.ts` ProjectionRefusal). A
 *  reason missing here USED TO DROP the row — how a frozen product vanished from his
 *  list while it was only paused (AUDIT-B+2 F-07). */
const HIDDEN_REASONS = ['product_not_active', 'product_not_approved', 'offer_not_active', 'category_stopped', 'offer_not_effective', 'no_photo', 'stock_unconfirmed', 'looks_like_phone'] as const;

/** Strict, like `readCommandeRow`: a malformed row is DROPPED WHOLE — a
 *  product with an unreadable price must not render a wrong one. */
function readProduitRow(value: unknown): ProduitRow | null {
  if (value === null || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  const ok =
    typeof r['offerId'] === 'string' && r['offerId'] !== '' &&
    typeof r['productVersionId'] === 'string' && r['productVersionId'] !== '' &&
    typeof r['name'] === 'string' && r['name'] !== '' &&
    typeof r['category'] === 'string' &&
    typeof r['basePrice'] === 'number' && Number.isSafeInteger(r['basePrice']) &&
    typeof r['available'] === 'number' && Number.isSafeInteger(r['available']) &&
    Array.isArray(r['assetRefs']) && (r['assetRefs'] as unknown[]).every((a) => typeof a === 'string') &&
    (r['variantsNote'] === undefined || typeof r['variantsNote'] === 'string');
  if (!ok) return null;
  return {
    offerId: r['offerId'] as string,
    productVersionId: r['productVersionId'] as string,
    name: r['name'] as string,
    category: r['category'] as string,
    basePrice: r['basePrice'] as number,
    // Never a reason to drop his product from his own list.
    ...(typeof r['resellerCommission'] === 'number' && Number.isSafeInteger(r['resellerCommission']) && r['resellerCommission'] >= 0
      ? { resellerCommission: r['resellerCommission'] }
      : {}),
    available: r['available'] as number,
    assetRefs: r['assetRefs'] as readonly string[],
    // Boundary-validated like every other field: a non-string or a blank is NO
    // clip, never a key that exists with nothing behind it.
    ...(typeof r['videoRef'] === 'string' && r['videoRef'] !== '' ? { videoRef: r['videoRef'] } : {}),
    ...(r['variantsNote'] === undefined ? {} : { variantsNote: r['variantsNote'] as string }),
    // A reason this app does not know KEEPS the row, hidden: dropping it
    // hid his product from him, and reading it as live told him it was on sale.
    ...(r['hiddenReason'] === undefined
      ? {}
      : {
          hiddenReason: (HIDDEN_REASONS as readonly unknown[]).includes(r['hiddenReason'])
            ? (r['hiddenReason'] as Exclude<ProduitRow['hiddenReason'], undefined>)
            : 'raison_inconnue',
        }),
    ...(typeof r['effective'] === 'string' && Number.isFinite(Date.parse(r['effective'])) ? { effective: r['effective'] } : {}),
    ...(typeof r['expiry'] === 'string' && Number.isFinite(Date.parse(r['expiry'])) ? { expiry: r['expiry'] } : {}),
  };
}

function readCommandeRow(value: unknown): CommandeRow | null {
  if (value === null || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  const ok =
    typeof r['orderId'] === 'string' && r['orderId'] !== '' &&
    typeof r['productName'] === 'string' &&
    typeof r['productVersionId'] === 'string' &&
    typeof r['offerVersion'] === 'string' &&
    typeof r['paymentMode'] === 'string' &&
    typeof r['paidAt'] === 'string' &&
    // FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-26) — `zoneTo` is no longer read, nor
    // required: the buyer's zone left his screen on 2026-09-02 and now leaves
    // his wire. Not requiring it FIRST is what lets the server stop sending
    // it without emptying every supplier's list.
    typeof r['sellerBasePrice'] === 'number' && Number.isSafeInteger(r['sellerBasePrice']);
  if (!ok) return null;
  // A MALFORMED fulfillment mark drops the WHOLE ROW (verifier N4): demoting
  // it to « no mark » would re-render a live « Accepter » button on an order
  // the book already holds as accepted — a half-formed line asking for a
  // duplicate act. Same strictness as every other malformed field.
  const f = r['fulfillment'];
  let fulfillment: CommandeRow['fulfillment'];
  if (f !== undefined) {
    if (f === null || typeof f !== 'object') return null;
    const fr = f as Record<string, unknown>;
    const validIso = (v: unknown): v is string => typeof v === 'string' && v !== '' && !Number.isNaN(Date.parse(v));
    // BOUTIK-SUIVI — the same strictness across all FOUR marks: a malformed
    // one drops the WHOLE row. A row demoted to « no handover » would re-arm
    // the ramassage check over a colis already gone (verifier N4's law, now
    // guarding two more fields).
    const marks = ['acceptedAt', 'readyAt', 'handedOverAt', 'deliveredAt', 'returnedAt', 'refusedAt', 'pickupRefusedAt', 'refuseePorteAt', 'lostAt'] as const;
    const lus: Partial<Record<(typeof marks)[number], string>> = {};
    for (const m of marks) {
      if (fr[m] === undefined) continue;
      if (!validIso(fr[m])) return null;
      lus[m] = fr[m];
    }
    if (Object.keys(lus).length === 0) return null;
    // Who refused: an unknown value reads as HIS refusal — the card it gives
    // asks for nothing, so no act can be re-armed by a word we do not know.
    // RETOUR-RAYON-1 — a word we do not know adds no sentence; it re-arms no act.
    const remise = fr['remiseEnVente'];
    fulfillment = {
      ...lus,
      ...(lus.refusedAt !== undefined && fr['refusPar'] === 'fondateur' ? { refusPar: 'fondateur' as const } : {}),
      ...(remise === 'au_retour' || remise === 'en_cours' || remise === 'faite' ? { remiseEnVente: remise } : {}),
    };
  }
  // COLIS-FOURNISSEUR-1 — the same strictness: a malformed package drops the
  // WHOLE row, never a half-formed card asking for an act on a guessed bag.
  const c = r['colis'];
  let colis: CommandeRow['colis'];
  if (c !== undefined) {
    if (c === null || typeof c !== 'object') return null;
    const cr = c as Record<string, unknown>;
    const ids = cr['orderIds'];
    if (
      typeof cr['packageId'] !== 'string' || cr['packageId'] === '' ||
      !Array.isArray(ids) || ids.length < 2 || ids.length > 10 ||
      !ids.every((id) => typeof id === 'string' && id !== '') ||
      new Set(ids).size !== ids.length || !ids.includes(r['orderId'])
    ) {
      return null;
    }
    colis = { packageId: cr['packageId'], orderIds: ids as string[] };
  }
  return {
    orderId: r['orderId'] as string,
    productName: r['productName'] as string,
    productVersionId: r['productVersionId'] as string,
    offerVersion: r['offerVersion'] as string,
    paymentMode: r['paymentMode'] as string,
    paidAt: r['paidAt'] as string,
    sellerBasePrice: r['sellerBasePrice'] as number,
    ...(fulfillment !== undefined ? { fulfillment } : {}),
    ...(colis !== undefined ? { colis } : {}),
  };
}

/* ─────────────── the supplier's code, on THEIR device only ─────────────── */

const CODE_STORAGE = 'boutik.fournisseur.code';
/** SONNERIE-1 — kept while this phone rings for the code above: the public key it subscribed with. */
const SONNERIE_STORAGE = 'boutik.fournisseur.sonnerie';

const lireGarde = (cle: string): string | null => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const v = localStorage.getItem(cle);
    return v !== null && v !== '' ? v : null;
  } catch {
    return null;
  }
};

const garder = (cle: string, valeur: string): void => {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(cle, valeur);
  } catch {
    // storage refused (private mode) — the session keeps the code in memory only.
  }
};

const oublier = (cle: string): void => {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(cle);
  } catch {
    // nothing to clear
  }
};

export const readStoredCode = (): string | null => lireGarde(CODE_STORAGE);

export function storeCode(code: string): void {
  // Another code than the one kept: this phone does not ring for the newcomer until he asks.
  if (readStoredCode() !== code) oublierSonnerie();
  garder(CODE_STORAGE, code);
}

export function clearStoredCode(): void {
  oublier(CODE_STORAGE);
  oublierSonnerie();
}

export const lireSonnerie = (): string | null => lireGarde(SONNERIE_STORAGE);
export const garderSonnerie = (cle: string): void => garder(SONNERIE_STORAGE, cle);
export const oublierSonnerie = (): void => oublier(SONNERIE_STORAGE);

type FenetreStockage = {
  addEventListener?(type: 'storage', f: (e: { readonly key: string | null }) => void): void;
  removeEventListener?(type: 'storage', f: (e: { readonly key: string | null }) => void): void;
};

/**
 * DECONNEXION-PARTOUT — her page may be open in two tabs. When another tab of
 * this browser changes the kept code (she signed out there, or someone came in
 * with another code), the browser tells this tab with a `storage` event — a
 * `null` key when that tab cleared the whole storage. A phone app has no such
 * window, and hears nothing. Returns the cleanup of the effect that listens.
 */
export function ecouterCodeAilleurs(surChangement: () => void): () => void {
  const w = (globalThis as { window?: FenetreStockage }).window;
  const f = (e: { readonly key: string | null }): void => {
    if (e.key === null || e.key === CODE_STORAGE) surChangement();
  };
  w?.addEventListener?.('storage', f);
  return () => w?.removeEventListener?.('storage', f);
}
