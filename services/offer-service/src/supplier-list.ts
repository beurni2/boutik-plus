import type { OfferEntry } from './offer-core.js';
import { looksLikeContactNumber } from '@platform/contracts';
import { buildSupplyProjection, wireAssetRefs, type ProjectionRefusal, type SupplyProjection } from './projection.js';
import { estRetireAcces } from './retrait-acces.js';

/**
 * THE SUPPLIER-FACING LIST (PRODUITS-READ-1, founder rulings 2026-07-25).
 *
 * A DIFFERENT AUDIENCE FROM THE SUPPLY WIRE, and that is the whole reason this
 * file exists rather than another branch inside `supply-endpoint.ts`:
 *   · `/supply-projection*` answers SHOP+ — a service, over `SUPPLY_READ_SECRET`,
 *     carrying reseller-facing cost data. The app must never hold that key.
 *   · this answers A SUPPLIER about the offers he NAMES, over the shared write
 *     key that already ships in his bundle.
 *
 * **THE SCOPE IS A FILTER, NOT AN AUTHORIZATION — and the difference is not
 * cosmetic** (verifier finding, demonstrated against real workerd). The caller
 * supplies `supplierId`; nothing binds it to the credential. So ANY holder of
 * the bundle-shipped write key can read ANY supplier's `basePrice` and
 * `resellerCommission` by naming their id, and `supplier-founder-001` is a
 * guessable template. `worker/index.ts` says this same class of data on
 * `/supply-projections` must be gated **more** carefully, by a secret that never
 * leaves two Workers — so the two routes disagree about how sensitive it is.
 *
 * **RESIDUAL TODAY: NIL — there is exactly one supplier. THE DAY THERE ARE TWO
 * IT IS REAL, and it is journaled as an OPEN hazard, not a closed one.** The
 * credential reuse is a founder ruling and stands; what is corrected here is the
 * CLAIM, which previously read "reading his own offers is strictly less
 * sensitive than creating them". The route does not enforce "his own".
 *
 * ONE ROTATION KILLS BOTH PUBLISHING AND THE PRODUCT LIST. Correct for a
 * bundle-shipped key — a leak should close both doors — written down here and in
 * JOURNAL.md so the next rotation does not surprise anyone with a blank tab.
 */

/** What a supplier sees for ONE of his offers. */
export interface SupplierOfferRow {
  readonly offerId: string;
  readonly productVersionId: string;
  readonly name: string;
  readonly category: string;
  readonly basePrice: number;
  readonly resellerCommission: number;
  readonly available: number;
  /**
   * The product's photographs, in WIRE ORDER (hero first, master excluded) —
   * derived by the SAME `wireAssetRefs` the supply projection uses, so the app
   * and Shop+ can never disagree about which image is the hero. `[]` is the
   * honest empty for an offer published without photographs.
   */
  readonly assetRefs: readonly string[];
  /**
   * VIDEO-PARTOUT (founder order 2026-08-03: the clip shows « on produits from
   * my boutik+ as well ») — the ≤ 6 s clip's BARE ref, from the same stored
   * assets the photographs come from. Absent when the product has none.
   *
   * IT IS ALSO THE ANSWER TO « DID MY CLIP RIDE? » — the question that cost a
   * long hunt when no surface anywhere could show it. His own list is where he
   * looks first, so it is where the truth belongs.
   */
  readonly videoRef?: string;
  /** His variants, HIS TYPED WORDS, verbatim. Absent when he typed none. */
  readonly variantsNote?: string;
  /**
   * WHY SHOP+ IS NOT SHOWING THIS, when it is not — the refusal ladder's OWN
   * reason, not a local re-derivation. Absent means the ladder passes and the
   * offer is live to resellers right now.
   *
   * THIS FIELD IS THE POINT OF THE ROUTE'S HONESTY (founder ruling: "SHOW THEM,
   * MARKED"). The admin list reads durable entries DIRECTLY, so without this an
   * offer past its expiry would appear here as live while the vitrine had
   * already dropped it — a fresh instance of the silent-disappearance family,
   * created by this very read. Deriving it from `buildSupplyProjection` rather
   * than from a local `now > expiry` is what stops the two drifting: one ladder,
   * one home.
   */
  readonly hiddenReason?: ProjectionRefusal | 'looks_like_phone';
  /**
   * STOCK-JOURNAL-1 — when a human last vouched for this stock (server
   * clock). ABSENT on an entry that predates the slice: the console says
   * « jamais confirmé » and offers the act; it is not frozen (see the entry
   * field's note). Present, the console says the date and — past the window
   * — `hiddenReason: 'stock_unconfirmed'` rides beside it.
   */
  readonly stockConfirmedAt?: string;
  /**
   * STOCK-VRAI-1 (AUDIT-B+2 F-12) — the offer's sale window, verbatim from the
   * stored canon offer: when it opens and when it closes. The ladder above
   * already reads them; carrying them lets his screens say « En ligne jusqu'au
   * … », and say WHICH side of the window a hidden offer is on.
   */
  readonly effective: string;
  readonly expiry: string;
}

/** The envelope — same `{asOf, items}` shape and SERVE clock as the supply collection. */
export interface SupplierOfferList {
  /** The SERVE clock (the asOf reversal, founder ruling 2026-07-24), never a write time. */
  readonly asOf: string;
  readonly items: readonly SupplierOfferRow[];
}

/**
 * Build one supplier's list. PURE — entries in, rows out.
 *
 * SCOPED BY CONSTRUCTION: only entries whose `product.supplierId` matches are
 * returned. The route refuses a MISSING scope rather than calling this with a
 * wildcard, because the index (`IndexRow`) carries no supplierId and so a
 * scope-less list would be every supplier's offers — correct today only because
 * there is one supplier, which is exactly the kind of fact that changes.
 */
/**
 * ═══ INVENTAIRE-COMPLET (founder report, 2026-08-11, with a screenshot) ═══
 *
 * « these 3 products was deleted from boutik+ and does not exist anymore there,
 * but they are still present in opportunites on shop+. »
 *
 * THEY WERE NEVER DELETED — they became UNREACHABLE, which looked the same from
 * his side and is worse. His Produits tab can only ask for `?supplierId=…`, and
 * the ids it asks for come from the ACTIVE-CODE ROSTER
 * (`GET /fulfillment/supplier-codes`). So the moment a supplier's code is
 * revoked — or a product was listed for an id that never held one — that
 * product falls out of every read his screen can make: invisible in Boutik+,
 * undeletable from Boutik+, and still served to Shop+'s Opportunités forever,
 * because `/supply-projections` walks the INDEX and the index does not care who
 * holds a code.
 *
 * THE ROSTER WAS THE WRONG SOURCE OF TRUTH for « what exists ». A code is a
 * DOOR (it lets a supplier in); the index is the INVENTORY. This builder answers
 * the inventory question — every offer, each tagged with whose it is — so his
 * screen can show and delete a product whose supplier is long gone.
 *
 * IT IS THE FOUNDER'S READ AND NOBODY ELSE'S: the route that calls it is gated
 * on `FULFILLMENT_OPS_SECRET`, the credential that already opens his paid-order
 * book, never the bundled write key. Unscoped supply is his to see because he
 * is the platform; it is not a capability any app carries.
 */
export function buildFullInventory(entries: readonly OfferEntry[], nowIso: string, dueMs?: number, arretees?: ReadonlySet<string>): {
  readonly asOf: string;
  readonly items: readonly (SupplierOfferRow & { readonly supplierId: string })[];
} {
  const items: (SupplierOfferRow & { supplierId: string })[] = [];
  for (const entry of entries) {
    const one = buildSupplierList(entry.product.supplierId, [entry], nowIso, dueMs, arretees).items[0];
    // ONE BUILDER, not two: the row shape comes from the same function the
    // scoped list uses, so the two reads can never disagree about a product.
    if (one !== undefined) items.push({ ...one, supplierId: entry.product.supplierId });
  }
  return { asOf: nowIso, items };
}

/**
 * Shop+ leaves out of its shops a product whose typed text holds something
 * shaped like a phone number (canon `looksLikeContactNumber`), judged on every
 * string of the record it reads except the references nobody types. The same
 * judgement here, on the same record, so his screens never call it « en ligne ».
 */
const REFERENCES = new Set(['productVersionId', 'offerVersion', 'videoRef']);
const ressembleNumero = (projection: SupplyProjection): boolean =>
  Object.entries(projection).some(([k, v]) => !REFERENCES.has(k) && typeof v === 'string' && looksLikeContactNumber(v));

export function buildSupplierList(
  supplierId: string,
  entries: readonly OfferEntry[],
  nowIso: string,
  /** STOCK-JOURNAL-1 — the reconfirmation window (the composition root's
   *  knob); omitted ⇒ the constant. Passed to the SAME ladder the wire runs. */
  dueMs?: number,
  /** ARRET-CATEGORIE-1 — the categories the founder has stopped, for the same ladder. */
  arretees?: ReadonlySet<string>,
): SupplierOfferList {
  const items: SupplierOfferRow[] = [];
  for (const entry of entries) {
    if (entry.product.supplierId !== supplierId) continue;
    // RETRAIT-ACCÈS (founder 2026-08-11: « their products and their chip on
    // boutik+ gets removed as well when they have been cut access »). Dropped
    // HERE, in the one builder both his reads share, so the list and the
    // inventory can never disagree — and the chip row, which is derived from
    // who owns visible products, empties itself with no screen-side rule.
    //
    // HIDING IS SAFE ONLY BECAUSE THE SAME ACT TOOK THEM OFF SALE: they are
    // gone from Shop+ too, so an invisible product here is not a product still
    // being sold — which was the entire harm in the INVENTAIRE-COMPLET report.
    if (estRetireAcces(entry)) continue;
    const built = buildSupplyProjection(entry.product, entry.offer, entry.available, nowIso, entry.assets, undefined, {
      confirmedAt: entry.stockConfirmedAt,
      ...(dueMs !== undefined ? { dueMs } : {}),
    }, arretees);
    const row: SupplierOfferRow = {
      offerId: entry.offerId,
      productVersionId: entry.product.id,
      name: entry.product.name,
      category: entry.product.category,
      basePrice: entry.offer.basePrice,
      resellerCommission: entry.offer.resellerCommission,
      available: entry.available,
      assetRefs: wireAssetRefs(entry.assets),
      // The stored assets are the one truth; no re-derivation, no second rule.
      ...(entry.assets?.video !== undefined ? { videoRef: entry.assets.video.ref } : {}),
      ...(entry.variantsNote === undefined ? {} : { variantsNote: entry.variantsNote }),
      ...(!built.ok ? { hiddenReason: built.reason } : ressembleNumero(built.projection) ? { hiddenReason: 'looks_like_phone' as const } : {}),
      ...(entry.stockConfirmedAt === undefined ? {} : { stockConfirmedAt: entry.stockConfirmedAt }),
      effective: entry.offer.effective,
      expiry: entry.offer.expiry,
    };
    items.push(row);
  }
  return { asOf: nowIso, items };
}
