import {
  CodeCheckAnswerV1Schema,
  CodeCheckAskV1Schema,
  DeliveryRefusedEventSchema,
  DeliveryValidatedEventSchema,
  FulfillmentAcceptedEventSchema,
  FulfillmentProgressPayloadSchema,
  FulfillmentReadyEventSchema,
  OrderConfirmedEventSchema,
  PackageLostEventSchema,
  PackageReadinessConfirmationSchema,
  PickupStateAskV1Schema,
  PickupTaskSchema,
  PlatformEventSchema,
  ReadinessMessageV1Schema,
  ReturnCheckAnswerV1Schema,
  SupplierRefSchema,
  type CodeCheckAskV1,
  type OrderConfirmedEvent,
  type PackageReadinessConfirmation,
  type PickupStateAskV1,
  type PickupTask,
  type ReadinessMessageV1,
} from '@platform/contracts';
import { createLogger, provenance } from '@boutik/observability';
import { restockOnRefusal } from '../src/offer-core.js';
import { FOUNDER_001_SUPPLIER_ID, OPAQUE_MEDIA_REF, SERVICE_NAME } from '../src/supply-endpoint.js';
import { resolveOfferStore, type OfferStore } from '../src/offer-store.js';
import { parseAttestedSuppliers } from '../src/attested-suppliers.js';
import offerRouter from './offer-do.js';
import { estRestauration, repondreRestauration } from './restauration.js';
import { fabriquerCle, lireAdresse, passePour, sonnerTelephone, telephoneDit, type CleSonnerie } from './sonnerie.js';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * FulfillmentDO — THE PAID-ORDER BOOK (ORDER-PAID-WIRE-1c). One singleton
 * instance (`idFromName(BOOK_NAME)`), durably holding every order Shop+ has
 * told this platform to prepare.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * This is the intake half of the founder-approved preparation wire: Shop+
 * emits `order.confirmed.v1` at-least-once, and THIS object absorbs it
 * FIRST-WINS on `orderId` — a redelivery (or a crafted later `paidAt`) can
 * never reset the record a supplier's preparation clock will be measured
 * against, the same law `FulfillmentBook.registerPaidOrder` already encodes
 * in the (not-yet-deployed) fulfillment-service package. The DO's input gate
 * makes first-wins STRUCTURAL: two concurrent redeliveries serialize through
 * one object.
 *
 * ═══ WHERE THE SUPPLIER COMES FROM — AND WHERE IT NEVER GOES ═══
 *
 * The wire carries NO supplier id, by founder ruling: the ROUTER resolves it
 * INTERNALLY (productVersionId → the offer store's own entry → `supplierId`)
 * before registering here. The stored record therefore knows its supplier —
 * it must, or no supplier board could ever exist — but that value leaves this
 * object only through the secret-gated ops read below. It is never echoed on
 * the intake response Shop+ sees.
 *
 * An UNRESOLVED supplier (the store had no entry for the pv — a real paid
 * order for a product this platform cannot find) is REGISTERED, not refused:
 * refusing would make Shop+ retry a delivery that can never improve, and
 * dropping it would hide a paid order from every human. It lands with
 * `supplierResolved: false`, which is precisely the kind of anomaly the
 * founder's console exists to surface.
 *
 * ═══ WHAT THIS OBJECT DOES NOT DO (scope, named) ═══
 *
 * NOTHING here touches money: `sellerBasePrice` is stored verbatim for
 * display to its own supplier, never recomputed, never summed (Ten Laws #2).
 */

export const BOOK_NAME = 'paid-orders';
const ORDER_PREFIX = 'order:';
const RELANCE_PREFIX = 'relance:';
const ACCEPT_PREFIX = 'accept:';
const CHALLENGE_PREFIX = 'challenge:';
const READY_PREFIX = 'ready:';
/** REMBOURSEMENT-2 — the supplier's refusal of a paid order, one row per order. */
const REFUS_PREFIX = 'refus:';
const CODEHASH_PREFIX = 'codehash:';
const SUPPLIERCODE_PREFIX = 'suppliercode:';
/**
 * BOUTIK-SUIVI (founder, 2026-08-09: « when rider's code is confirmed the
 * product leaves from commandes screen to that en route screen ») — the
 * moment the supplier's own two-party check CONFIRMED, so his colis left his
 * hands. FIRST-WINS, this Worker's clock, and never a claim: it is written
 * only after Séra itself answered `confirme` at the verify door.
 *
 * ⚠ THIS IS NOT CUSTODY. Séra's chain still begins at ITS verification + seal
 * (SE-I05); this row records what the SUPPLIER saw, for the supplier's own
 * three screens. Nothing here releases money or transfers custody.
 */
const HANDOVER_PREFIX = 'handover:';
/**
 * RETOUR-VIVANT-1 (Séra SE6.2, the supplier's half) — the coursier brings a
 * REFUSED colis back and says his RETURN code; the supplier types it here,
 * Séra's logistics book judges it, and a `confirme` is the supplier's
 * acceptance of the package back (it releases his own key onto the rider's
 * session; custody then moves on the rider's two-key act, never here). This
 * row records what the SUPPLIER confirmed, for his own screens — the
 * handover row's mirror image. Nothing here touches money or custody.
 */
const RETOUR_PREFIX = 'retour:';
/**
 * BOUTIK-SUIVI — Séra DELIVERED it (founder: « when the delivery is completed
 * and the product leaves en route to that screen »). Boutik+ never witnesses
 * a delivery and never asserts one: this row exists only because the fact
 * TRAVELLED here from the authority that proved it. Absent = still en route,
 * which is the honest reading of « we have not been told ».
 */
const LIVRAISON_PREFIX = 'livraison:';
/**
 * Founder choice 4 — Séra DECLARED THE PARCEL LOST (canon `package.lost.v1`,
 * relayed by Shop+ on the intake key). The supplier's order ends here: nothing
 * is taken from him and the buyer is refunded on Shop+'s side. Séra's instant,
 * first-wins — a fact that travelled here, never one this book witnessed.
 */
const PERDU_PREFIX = 'perdu:';
/**
 * REMBOURSABLE-1 (AUDIT-B+2 F-08) — the rider REFUSED the colis at pickup
 * (Séra's `delivery.refused.v1` with `rejection: 'pickup_refusal'`, relayed by
 * Shop+). The supplier typed the rider's code BEFORE handing over, so the
 * handover row already says « Remis au coursier »; without this row his card
 * said so forever. Séra's instant, first-wins — like the delivery row, this is
 * a fact that TRAVELLED here, never one this book witnessed.
 */
const PICKUP_REFUS_PREFIX = 'ramassagerefus:';
/**
 * RAMASSAGE-INCERTAIN-1 — a stall check whose answer never came back. Written
 * on every article of the parcel BEFORE Séra is asked, so an answer lost on
 * the way leaves it: the rider may have the parcel. Séra's answer settles it
 * (a « oui » hands the parcel over, a « non » to THIS check lifts what it
 * marked). While it stands, the founder's cancel asks Séra first.
 */
const INCERTAIN_PREFIX = 'ramassageincertain:';
/**
 * RETOUR-RAYON-1 (AUDIT-B+2 F-36, founder ruling 2026-09-28: « back on sale
 * when supplier confirms it ») — the buyer REFUSED the colis at her door
 * (Séra's `delivery.refused.v1`, any rejection but one at pickup, relayed by
 * Shop+): it left his hands and travels back in the rider's bag. `remettre`
 * is the fault-class policy's word (`restockOnRefusal`), taken when the fact
 * lands. The unit goes back on sale only once HE confirms the return code —
 * the rider's bag is not his shelf. Séra's instant, first-wins.
 */
const PORTE_REFUS_PREFIX = 'porterefus:';
/** RETOUR-RAYON-1 — the unit's return to sale rides the book's one keyed ladder. */
const rayonDe = (orderId: string): string => `${PROGRESS_OUTBOX_PREFIX}${orderId}:rayon`;
/** RB-1 — the founder's own contact card per supplier (name + phone), behind
 *  his ops key on both verbs. See the /supplier-contact handler for why this
 *  exists at all (founder decision 2026-08-08). */
const SUPPLIERCONTACT_PREFIX = 'suppliercontact:';
/**
 * The last supplier number this book GAVE (founder choice, batch 21: « Boutik+
 * gives the number »). Kept apart from the code rows so an erased supplier's
 * number is never given again: erasing deletes his row, never this count.
 */
const SUPPLIER_NUMBER_KEY = 'suppliernumber:dernier';
/**
 * One admission per command id: `admission:{commandId}` → the number that
 * tap was given, written with it. The same tap arriving again gets that
 * number back, never a second one. Only the number is kept here.
 */
const ADMISSION_PREFIX = 'admission:';
/**
 * Founder choice 1 (batch 21) — his switch for « one open order at a time »
 * for a supplier he has not checked yet. Absent reads OFF: it ships off.
 */
const LIMITE_PROVISOIRE_KEY = 'limiteprovisoire';
/**
 * The unit set aside for that supplier's one order while its buyer pays, one
 * row per supplier, under the id of that order's hold live at the counter.
 * Written under PLACE_PREFIX only; a row an older release wrote under
 * ANCIENNE_PLACE_PREFIX is still read, honoured and given back.
 */
const PLACE_PREFIX = 'placeprovisoire:';
const ANCIENNE_PLACE_PREFIX = 'retenueprovisoire:';
interface RetenueRecord {
  readonly orderId: string;
  readonly reservationId: string;
  readonly expiresAt: string;
}

/** LIEU-BOUTIQUE-1 — where the rider collects, in the canon's own words for the
 *  place of a pickup (§5.6 Location: a landmark, never a street address). */
const LieuSchema = PickupTaskSchema.shape.location;
type Lieu = PickupTask['location'];
/** Each of its texts: as long as the buyer's own repère at Shop+'s door. */
const LIEU_TEXTE_MAX = 200;

/** The place as Séra's door takes it (`ramassage.location` on a course), or null. */
function lireLieu(brut: unknown): Lieu | null {
  const lu = LieuSchema.safeParse(brut);
  if (!lu.success) return null;
  const { pin, zone, landmark, directions, maskedRelay } = lu.data;
  if ([zone, landmark, directions, maskedRelay].some((v) => v.length > LIEU_TEXTE_MAX)) return null;
  if (pin !== undefined && !(Math.abs(pin.lat) <= 90 && Math.abs(pin.lng) <= 180)) return null;
  return lu.data;
}

export interface SupplierContactRecord {
  readonly supplierId: string;
  readonly name: string;
  /** May be '' — a card with a name and no number is honest, not malformed. */
  readonly phone: string;
  /** Absent until the founder writes it. */
  readonly lieu?: Lieu;
}
/** READINESS-RETURN-1 — one outbox row per (order, fact). */
const PROGRESS_OUTBOX_PREFIX = 'progressoutbox:';

/**
 * ECRAN-ARRETE-1 — a supplier's page that stopped (« L'écran s'est arrêté »),
 * said by the page itself: one row per supplier, kept until the founder has
 * seen it. The page says an error's name and places in its own code, held to
 * these two shapes: the words of an error can carry what was on the screen.
 */
const ECRAN_PREFIX = 'ecran:';
const NOM_ERREUR = /^\w{1,40}$/;
/** `{file}:{line}:{column}`: enough to find the line again in that release's own build. */
const PLACE_DU_CODE = /^[\w-]{1,60}:\d{1,7}:\d{1,7}$/;
const PLACES_MAX = 5;
interface EcranArreteRecord {
  /** How many since the founder last looked, and when the last one was, by this book's clock. */
  readonly fois: number;
  readonly dernier: string;
  /** The last one's. */
  readonly erreur: string;
  readonly ou: readonly string[];
}

/**
 * SONNERIE-1 — A NEW ORDER RINGS ON THE SUPPLIER'S PHONE. Three rows, never an
 * outbox row: a release that does not know the ring would send one to Shop+.
 *   · `sonnerie:{supplierId}` — the phones that asked to be warned, and the code
 *     that opened them. A phone rings only while that code is the live one, so
 *     a code replaced, cut or erased silences it, whichever release did it;
 *   · `sonner:{supplierId}` — a ring waiting to leave: one per supplier, whatever
 *     the number of orders;
 *   · the key every ring is signed with (sonnerie.ts).
 */
const SONNERIE_PREFIX = 'sonnerie:';
const SONNER_PREFIX = 'sonner:';
const SONNERIE_CLE_KEY = 'sonneriecle';
const lignesSonnerie = (supplierId: string): string[] => [`${SONNERIE_PREFIX}${supplierId}`, `${SONNER_PREFIX}${supplierId}`];
interface TelephonesRecord {
  readonly codeHash: string;
  readonly adresses: readonly string[];
}
interface SonnerieRecord {
  /** The newest orders it rings for: when none is left to accept, nothing rings. */
  readonly commandes: readonly string[];
  /** Asked at, and due at (ms). */
  readonly depuis: number;
  readonly du: number;
  readonly essais: number;
  /** After a failed try: the phones that did not ring. Absent: every phone. */
  readonly restants?: readonly string[];
}
/** One supplier's phones ring together, and a Worker waits on at most six answers at once (ENVOIS_EN_VOL). */
const TELEPHONES_MAX = 6;
/** The articles of a parcel arrive one after the other: one ring for them all. */
const SONNERIE_GROUPE_MS = 10_000;
/** Past this a ring is old news: the founder's « À relancer maintenant » has shown the order for 50 minutes. */
const SONNERIE_ABANDON_MS = 60 * 60 * 1000;
/** The ring's own reads or writes failed: the next look. */
const SONNERIE_REPRISE_MS = 60_000;
const COMMANDES_SONNEES_MAX = 20;

/**
 * The shape Shop+ mints its order ids in (`ord-quote-<uuid>`). It is the only
 * order id a log line may carry: anything else could be a typed or hostile
 * value, and is never logged.
 */
export const ORDER_ID_MINTED = /^ord-quote-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** An error, as a log line may name it: its class, never its message. */
export const nomDErreur = (err: unknown): string => (err instanceof Error ? err.name : 'error');

/**
 * One fault, as one JSON line: fixed fields, the order only in its minted shape
 * (and then `corr-<orderId>` as the correlation id, else a fresh one) — never
 * an error message, never a body.
 */
function journalFaute(level: 'warn' | 'error', msg: string, orderId: string | undefined, fields: Record<string, unknown>): void {
  const montree = orderId !== undefined && ORDER_ID_MINTED.test(orderId);
  createLogger({ service: SERVICE_NAME, correlationId: montree ? `corr-${orderId}` : crypto.randomUUID() })[level](msg, {
    ...(montree ? { orderId } : {}),
    ...fields,
  });
}

/** One complaint of a refused canon parse, as much of it as a field name needs. */
type Ecart = {
  readonly code: string;
  readonly path: readonly PropertyKey[];
  readonly keys?: readonly string[];
  readonly errors?: readonly (readonly Ecart[])[];
};

/**
 * MESSAGES-PARTAGES — the first field a refused message got wrong, by its
 * NAME only, never its value, so the sender can see what to fix. Inside a
 * union the closest form speaks (the one with the fewest complaints); its
 * paths are relative to the union, hence the prefix.
 */
export function champRefuse(issues: readonly Ecart[], base: readonly PropertyKey[] = []): string {
  const premier = issues[0];
  if (premier === undefined) return base.map(String).join('.');
  const ici = [...base, ...premier.path];
  if (premier.code === 'invalid_union' && premier.errors !== undefined && premier.errors.length > 0) {
    return champRefuse(premier.errors.reduce((a, b) => (b.length < a.length ? b : a)), ici);
  }
  if (premier.code === 'unrecognized_keys' && premier.keys?.[0] !== undefined) {
    return [...ici, premier.keys[0]].map(String).join('.');
  }
  return ici.map(String).join('.');
}

/** A re-arm the platform refused: the row stays pending, and the line says so. */
const rearmEchoue = (orderId: string | undefined) => (err: unknown): void =>
  journalFaute('error', 'alarm_rearm_failed', orderId, { error: nomDErreur(err) });

/** The order an outbox row is about, read off its key `progressoutbox:{orderId}:{fact}`. */
const commandeDeLaCle = (key: string): string => key.slice(PROGRESS_OUTBOX_PREFIX.length, key.lastIndexOf(':'));

/** A leg with nothing to send through here (no binding, base or key) — told apart from no answer. */
const NON_CONFIGURE = 'not_configured' as const;

/** One message waiting in the book for another app, as the walk and the founder's board read it. */
type OutboxRow = {
  status: 'pending' | 'delivered' | 'unsendable';
  target?: string;
  event?: unknown;
  attempts: number;
  nextAttemptAt?: number;
  reason?: string;
  /** When its first try failed (ms), kept through the next tries: the board's « since ». */
  firstAttemptAt?: number;
};

/** What one message needs written beside its act, and whether the walk must wake for it now. */
type AEcrire = { readonly ecrits: Readonly<Record<string, unknown>>; readonly reveil: boolean };

/** An act whose messages could not be saved: nothing of it was kept, and the next press does it afresh. */
const pasSauve = (): Response => Response.json({ ok: false, reason: 'not_saved' }, { status: 503 });

/**
 * A message still not delivered past this shows on the founder's board line —
 * the hour the founder's alert scenarios use (assembly/E2-SCENARIOS.md:
 * « past 60min »).
 */
const RETARD_VISIBLE_MS = 60 * 60 * 1000;
/** MESSAGES-SHOP-ECHELLE — the founder's alerts list this many late messages at most, the oldest; their total is always given. */
const RETARDS_MAX = 50;
/**
 * CROISSANCE-1 (AUDIT-B+2 F-89 a) — ONE POINTER PER FACT STILL WAITING,
 * `progresspending:{orderId}:{fact}`, beside its outbox row. Every wake used to
 * list the WHOLE outbox — every fact ever delivered, which is never removed
 * (first-wins depends on it) — to find the few still pending: about three rows
 * read per lifetime order, every hour a fact was stuck.
 *
 * THE INVARIANT, one way only: a pending row ALWAYS has its pointer — written
 * in the SAME multi-key put that creates the row. A pointer may briefly outlive
 * its row's delivery (it is deleted just after); the wake reads the row, sees
 * it is not pending, and drops the pointer. A stale pointer costs one read; a
 * missing one would strand a readiness fact for good.
 */
const PROGRESS_PENDING_PREFIX = 'progresspending:';
/**
 * Holds the RELEASE whose sweep gave every waiting row its pointer. Keyed to
 * the release, not set once: a rollback to a build without pointers writes
 * pending rows that have none, and the next deploy's first wake finds them.
 * One full outbox walk per deploy is the whole price.
 */
const PROGRESS_PENDING_BUILT = 'progresspending-bati';
const pointeurDe = (outboxKey: string): string => PROGRESS_PENDING_PREFIX + outboxKey.slice(PROGRESS_OUTBOX_PREFIX.length);
/** DO storage takes at most 128 keys per multi-key get/put/delete. */
const STORAGE_BATCH_MAX = 128;
/** CROISSANCE-1 (F-89 c) — one page of the founder's board: its payload, its CPU and its photo join stay bounded. */
const ORDERS_PAGE_MAX = 100;
/** His own list's page of FINISHED orders — 40, the page Shop+'s sales and dispatch lists already use. */
const PAGE_COMMANDES = 40;

/** The list's own order — newest paid first, then the order id — so a cursor
 *  names a place in it that new orders never move. */
const plusRecente = (a: { paidAt: string; orderId: string }, b: { paidAt: string; orderId: string }): number =>
  a.paidAt !== b.paidAt ? (a.paidAt < b.paidAt ? 1 : -1) : a.orderId < b.orderId ? 1 : a.orderId > b.orderId ? -1 : 0;

/** `undefined`: no cursor (the first page) · `null`: not a cursor this list
 *  gave · else the place `paidAt|orderId` the previous page ended on. The
 *  place must be one this list can name: an instant that reads back as
 *  itself, then an order id of 1 to 256 characters — anything else would
 *  page from nowhere (an empty page, or the same page again). */
function lireCurseur(v: unknown): { paidAt: string; orderId: string } | null | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > 600) return null;
  const bar = v.indexOf('|');
  if (bar < 1) return null;
  const paidAt = v.slice(0, bar);
  const orderId = v.slice(bar + 1);
  if (orderId.length === 0 || orderId.length > 256) return null;
  const instant = Date.parse(paidAt);
  if (Number.isNaN(instant) || new Date(instant).toISOString() !== paidAt) return null;
  return { paidAt, orderId };
}

/**
 * HIS LIST, A PAGE AT A TIME. The first page carries every order still on the
 * road, whatever its age — those need his hands or his eyes — then the newest
 * finished ones; each later page, only older finished ones. A package is ONE
 * unit: it is on the road while any of its articles is, and the page edge never
 * cuts it (a page may run past 40 by the rest of the last package).
 */
function pageDeSesCommandes<T extends { orderId: string; paidAt: string; colis?: { packageId: string } }>(
  lignes: readonly T[],
  finie: (orderId: string) => boolean,
  apres: { paidAt: string; orderId: string } | undefined,
): { orders: T[]; next?: string } {
  const unites = new Map<string, T[]>();
  for (const l of lignes) {
    const cle = l.colis !== undefined ? `colis:${l.colis.packageId}` : `seule:${l.orderId}`;
    unites.set(cle, [...(unites.get(cle) ?? []), l]);
  }
  const orders: T[] = [];
  const finies: T[][] = [];
  for (const u of unites.values()) {
    if (u.every((l) => finie(l.orderId))) finies.push(u);
    else if (apres === undefined) orders.push(...u);
  }
  let pris = 0;
  let derniere: T | undefined;
  for (const u of finies) {
    const tete = u[0]!;
    if (apres !== undefined && plusRecente(tete, apres) <= 0) continue;
    if (pris >= PAGE_COMMANDES) return { orders, next: `${derniere!.paidAt}|${derniere!.orderId}` };
    orders.push(...u);
    pris += u.length;
    derniere = tete;
  }
  return { orders };
}

/**
 * An order with nothing left to happen on its road, read off the marks this
 * book keeps: his refusal or the founder's cancel, the rider's refusal at
 * pickup, the delivery — or his confirmed return once its unit is no longer
 * on its way back to the counter. Anything else is still on the road (a
 * parcel refused at the buyer's door travels back until he confirms it).
 */
function commandeFinie(marques: ReadonlyMap<string, unknown>, orderId: string): boolean {
  if (marques.has(`${REFUS_PREFIX}${orderId}`) || marques.has(`${PICKUP_REFUS_PREFIX}${orderId}`) || marques.has(`${LIVRAISON_PREFIX}${orderId}`)) return true;
  if (marques.has(`${PERDU_PREFIX}${orderId}`)) return true;
  return marques.has(`${RETOUR_PREFIX}${orderId}`) && (marques.get(rayonDe(orderId)) as { status?: string } | undefined)?.status !== 'pending';
}

/**
 * ETIQUETTE-FOURNISSEUR-1 — EACH ORDER FILED UNDER ITS SUPPLIER,
 * `commandefournisseur:{supplierId, escaped}:{orderId}`, beside the order
 * row, written in the SAME put that registers it. His refresh then lists his
 * labels and point-reads his orders: it no longer grows with anyone else's.
 * The supplier id is escaped (`%` then `:`) so no id can be a prefix of
 * another's label range (`a:` would otherwise also list `a:b`'s orders) — an
 * escape that cannot throw, whatever the id holds; `/mine` still checks every
 * record it reads is his.
 *
 * The order rows themselves are never rewritten. Labels for orders registered
 * before this slice — or by any build without labels, a rollback included —
 * are rebuilt each time this object starts (verifier MAJOR 1): every deploy and
 * every rollback restarts it, so a marker that could outlive a rollback is not
 * trusted. No read uses the labels before that rebuild has finished: it runs
 * first, inside the read that needs it.
 */
const ETIQUETTE_PREFIX = 'commandefournisseur:';
const etiquettesDe = (supplierId: string): string =>
  `${ETIQUETTE_PREFIX}${supplierId.replace(/%/g, '%25').replace(/:/g, '%3A')}:`;
const etiquetteDe = (supplierId: string, orderId: string): string => `${etiquettesDe(supplierId)}${orderId}`;

/**
 * At-least-once backoff for the return leg, mirroring the Shop+ emitter's
 * policy rather than inventing a second one: quick first retries for a
 * transient blip, then hourly so a long Shop+ outage cannot spin a Worker.
 */
function progressBackoffMs(attempts: number): number {
  const ladder = [1_000, 5_000, 30_000, 300_000, 1_800_000];
  return attempts - 1 < ladder.length ? ladder[attempts - 1]! : 3_600_000;
}

/**
 * Every call to Séra ends on this side's clock. A Séra that takes a request
 * and never answers would otherwise hold its line of the outbox (every order
 * behind waits in it), or hold a handover check after the phone that asked
 * has given up.
 *
 * Readiness: Shop+'s flusher ceiling. A call that runs out is one failed try
 * on the ladder above.
 */
const SERA_READINESS_TIMEOUT_MS = 10_000;
/**
 * Shop+'s progress door, on the same clock: a Shop+ that takes the message
 * and never answers would otherwise hold every order behind it in its own
 * line. A call that runs out is one failed try on the ladder.
 */
const STOREFRONT_PROGRESS_TIMEOUT_MS = SERA_READINESS_TIMEOUT_MS;

/**
 * DEUX-FILES-1 — one line per neighbour, and how many orders each serves at
 * once. A silent neighbour used to hold every message of the book, 10 s each,
 * the other neighbour's included. Three, two and one: a Worker may wait on at
 * most six answers at the same moment, and a seventh call would spend its 10 s
 * standing in the runtime's own queue.
 */
const ENVOIS_EN_VOL = { storefront: 3, sera: 2, rayon: 1 } as const;
type FileDeMessages = keyof typeof ENVOIS_EN_VOL;
/** One waiting message as its line holds it. */
type Envoi = { key: string; row: OutboxRow; due: number };
const plusTot = (envois: readonly Envoi[]): number => Math.min(...envois.map((e) => e.due));
const fileDe = (row: OutboxRow): FileDeMessages => (row.target === 'sera' || row.target === 'rayon' ? row.target : 'storefront');
/**
 * How long one round may keep STARTING sends. The alarm of an object never
 * runs beside itself, so a message written while a round is out waits for its
 * end: past this, what is left is due at once in the next round, which reads
 * the new message with it.
 */
const DEPARTS_MS = 2_000;
/**
 * The pickup check: the one-hop ceiling the phone gives a call to our own
 * Worker (12 s), which leaves the phone 13 s of its 25 s wait for the whole
 * check, so it reads « Séra injoignable » from this door before its own wait
 * runs out.
 */
const SERA_VERIFY_TIMEOUT_MS = 12_000;
/**
 * The return check waits longer. Once Séra has confirmed a return, the
 * rider's handover closes the course, and a retry after that hears « non
 * confirmé ». So this door keeps Séra's answer as long as it can, and still
 * answers before the phone's 25 s wait for the whole check runs out.
 */
const SERA_RETOUR_TIMEOUT_MS = 20_000;
/**
 * RAMASSAGE-INCERTAIN-1 — the founder's cancel asking Séra whether the
 * rider's code was accepted. His console waits 12 s for the cancel's whole
 * answer, and Séra's door waits up to about 4 s for its custody book before
 * it says it cannot tell: 6 s leaves room for the network and still answers
 * well inside the console's wait, so the console never says « nothing
 * changed » about a cancel that went through. Silent past it, the cancel is
 * refused `ramassage_incertain` and nothing is written.
 */
const SERA_ETAT_TIMEOUT_MS = 6_000;

/*
 * ═══════════════════════════════════════════════════════════════════════════
 * READINESS-WIRE-1b-i — THE PERSONAL CODE: each supplier's own door.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * FOUNDER RULING (2026-08-02, verbatim): « i do not want other suppliers
 * boutik+ webapp be able to list new products, only my webapp have that
 * capability, their webapp will be only able to accept commandes, upload
 * photo prove of readiness , and see all the follow up until product is
 * delivered » — approved implementation: « the personal code door ».
 *
 * The supplier fulfillment acts therefore leave the offers write key
 * entirely: the suppliers' bundle must not CARRY authoring capability, and a
 * shared key in that bundle would carry it. Instead the FOUNDER mints one
 * personal code per supplier (his ops credential gates the mint), hands it
 * over offline, and the code IS the identity: every act derives its
 * supplierId from the presented code server-side — no request body carries a
 * claimed supplierId anywhere in this flow any more, which retires 1a's
 * spoofing caveat instead of patching it.
 *
 * CODE DISCIPLINE:
 *  · minted from the OS CSPRNG (80 bits, base32, grouped for human handover:
 *    BF-XXXX-XXXX-XXXX-XXXX) — typeable once on a low-end phone, unguessable
 *    online at any rate;
 *  · stored ONLY as its SHA-256 — this object can prove a code, never leak
 *    one; the plaintext exists exactly twice: in the mint RESPONSE the
 *    founder reads once, and in the supplier's own browser;
 *  · ONE active code per supplier — re-minting replaces (the old code dies
 *    at that instant), which is also the revocation story: « cut them off »
 *    is one founder call away;
 *  · every refused code answers ONE uniform 401 — never an oracle for which
 *    codes exist.
 */

export interface SupplierCodeRecord {
  readonly supplierId: string;
  readonly mintedAt: string;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** RFC-4648-ish base32 (no padding) over CSPRNG bytes, grouped for handover. */
function mintSupplierCode(): string {
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bytes = crypto.getRandomValues(new Uint8Array(10)); // 80 bits
  let bits = 0;
  let acc = 0;
  let out = '';
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(acc >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return `BF-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}-${out.slice(12, 16)}`;
}

/**
 * FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-06) — the code as the person MEANT it. It is
 * typed once, by hand, on a phone whose keyboard capitalises the first letter
 * and lowers the rest, and may put spaces or nothing where the dashes were;
 * hashing the keystrokes as-is refused the right code as « pas le bon ».
 *
 * Capitals, then 0 → O (before the filter, or the 0 would be dropped; 0 is
 * never minted, O is), then only the minted alphabet survives. Sixteen letters,
 * or eighteen starting « BF », regroup to the minted form — the one the mint
 * hashed, so codes already given keep working. Anything else is returned
 * unchanged and meets the same uniform 401 as any other wrong code.
 */
function codeCanonique(presented: string): string {
  const lettres = presented.toUpperCase().replace(/0/g, 'O').replace(/[^A-Z2-7]/g, '');
  const corps = lettres.length === 18 && lettres.startsWith('BF') ? lettres.slice(2) : lettres;
  if (corps.length !== 16) return presented;
  return `BF-${corps.slice(0, 4)}-${corps.slice(4, 8)}-${corps.slice(8, 12)}-${corps.slice(12, 16)}`;
}

/**
 * CONSOLE-2 — THE OPERATOR'S CHASE LOG, AND WHAT IT DELIBERATELY IS NOT.
 *
 * The founder's ruling (2026-08-01): « after 10 mn if the another supplier get
 * a product sold but still not showing any sign of preparation I will notify
 * them offline myself. » A relance records THAT ACT — the operator phoned the
 * supplier at this instant — and nothing more.
 *
 * ═══ IT IS NOT READINESS. THIS SEPARATION IS LOAD-BEARING ═══
 *
 * The canon already owns « le produit est prêt »: B+6 / B6.2 —
 * `PackageReadinessConfirmation` (photo + the short-TTL
 * `sellerReadinessChallenge` + qty/variant/availability), and B+I-06: « A Séra
 * pickup MUST NOT be requested until fulfillment is accepted and the supplier
 * has confirmed package-ready. » Readiness is the SUPPLIER's evidenced act and
 * it GATES CUSTODY. A phone call by the operator is neither, so it is stored
 * under its own prefix, named for what it is, and can never be mistaken for —
 * or promoted into — readiness evidence. A console that could mark an order
 * « prêt » would be forging the dispatch gate; this one cannot express the
 * idea at all.
 *
 * Stored SEPARATELY from the record for a second reason: the paid-order record
 * is first-wins and byte-stable, the property the emitter's at-least-once
 * delivery leans on. Annotations never mutate it; they are merged at read.
 */
export interface RelanceMark {
  /** THIS Worker's clock when the relance was recorded — never a client's
   *  claim, the same law `paidAt` follows on the emitter side. */
  readonly at: string;
  /** How many times the operator has called about this order. */
  readonly count: number;
}

/*
 * ═══════════════════════════════════════════════════════════════════════════
 * READINESS-WIRE-1a — B6.1/B6.2 MADE DURABLE: acceptance, the challenge, and
 * « Produit prêt », on the same book the paid orders live in.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * SPEC AUTHORITY, quoted:
 *  · B+I-06: « A Séra pickup MUST NOT be requested until fulfillment is
 *    accepted and the supplier has confirmed package-ready (readiness
 *    evidence + dynamic readiness challenge). »
 *  · §5.6 PackageReadinessConfirmation — STRICT: « carries the
 *    sellerReadinessChallenge and NOTHING ELSE secret »; a buyerDropCode (or
 *    any undeclared key) in readiness evidence is a parse failure.
 *  · B6.2: « confirm package-ready with photo + sellerReadinessChallenge
 *    (short-TTL) + qty/variant/availability → only then enters the dispatch
 *    queue. »
 *
 * The SEMANTICS mirror `@boutik/fulfillment-service`'s FulfillmentBook — the
 * tested in-memory reference: acceptance LOCKS terms and is first-wins; the
 * challenge is short-TTL and SINGLE-USE; readiness demands the strict canon
 * confirmation, a live matching challenge, and the locked terms. A pin test
 * asserts this file's TTL equals the reference's.
 *
 * SAFEST DEFAULTS, FLAGGED (walking-skeleton scope, journalled):
 *  · Acceptance locks `variant = productVersionId` and `qty = 1` — the wire
 *    carries neither (founder-approved 7 fields) and today's spine sells one
 *    unit of one version. When variants/qty reach the order wire, acceptance
 *    starts locking the real values; the ready-time equality check is already
 *    the enforcement.
 *  · NO MONEY FIELD. The reference locks `sellerNetFcfa` copied from the
 *    Quote; this Worker never sees the Quote and MUST NOT recompute (B+I-05,
 *    Ten Laws #1/#2) — so the durable acceptance simply carries no amount.
 *
 * THE CHALLENGE MINT DRAWS FROM THE OS CSPRNG (`crypto.randomUUID`), never a
 * counter: the reference's `srch-<orderId>-<n>` was mock-grade — predictable
 * secrets are not secrets, and this one is one of the four the custody laws
 * name. The mint-path-entropy discipline applies to it in full.
 */

export const READINESS_CHALLENGE_TTL_MS = 10 * 60 * 1000; // pin-tested against @boutik/fulfillment-service

export interface FulfillmentAcceptanceRecord {
  readonly orderId: string;
  readonly supplierId: string;
  /** Locked at acceptance; readiness must repeat them exactly. */
  readonly variant: string;
  readonly qty: number;
  /** THIS Worker's clock — never a caller's claim. */
  readonly acceptedAt: string;
}

interface IssuedChallengeRecord {
  readonly challenge: string;
  readonly expiresAt: string;
  /** Single-use: set on consumption; a consumed challenge refuses forever. */
  readonly consumedAt?: string;
}

/** REMBOURSEMENT-2 — the supplier refused this paid order (B6.1 « Accept/reject »). */
interface RefusRecord {
  readonly orderId: string;
  readonly supplierId: string;
  /** THIS Worker's clock. */
  readonly refusedAt: string;
  /**
   * REMBOURSABLE-1 (AUDIT-B+2 F-02) — present when the FOUNDER cancelled the
   * order from his console (« Annuler et rembourser »), absent when the
   * supplier refused it himself. Boutik+'s own business: the canon fact Shop+
   * receives is the same `fulfillment.rejected.v1` either way, and this never
   * rides it. The screens read it so neither party is told « vous avez
   * refusé » about an act he did not do.
   */
  readonly par?: 'fondateur';
}

/** REMBOURSABLE-1 — the rider's refusal at pickup, one row per order. */
interface PickupRefusRecord {
  readonly orderId: string;
  /** Séra's instant, kept verbatim when it is a readable date; this Worker's
   *  clock otherwise (an unreadable date would drop the row from his screens). */
  readonly pickupRefusedAt: string;
}

/** BOUTIK-SUIVI — the confirmed handover, one row per order. */
interface HandoverRecord {
  readonly orderId: string;
  /** THIS Worker's clock at the moment Séra answered `confirme`. */
  readonly handedOverAt: string;
}

/** RAMASSAGE-INCERTAIN-1 — the unsure mark: which article, and since when (this Worker's clock). */
interface RamassageIncertainRecord {
  readonly orderId: string;
  readonly depuis: string;
}

/** RETOUR-RAYON-1 — the buyer's refusal at her door, one row per order. */
interface PorteRefusRecord {
  readonly orderId: string;
  /** Séra's instant when readable, this Worker's clock otherwise (as the pickup refusal). */
  readonly refuseePorteAt: string;
  readonly remettre: boolean;
}

/** RETOUR-VIVANT-1 — the confirmed return code, one row per order. */
interface RetourRecord {
  readonly orderId: string;
  /** THIS Worker's clock at the moment Séra answered `confirme` on the
   *  RETURN code — the supplier accepted the colis back. */
  readonly returnedAt: string;
}

/** BOUTIK-SUIVI — the delivery, as the authority that proved it told us. */
interface LivraisonRecord {
  readonly orderId: string;
  /** The PRODUCER's instant (Séra validated it; Shop+ relayed it), kept
   *  verbatim — unlike our own acts, this clock is not ours to mint. */
  readonly deliveredAt: string;
}

/** Founder choice 4 — the parcel Séra declared lost, as Shop+ relayed it. */
interface PerduRecord {
  readonly orderId: string;
  /** Séra's instant, kept verbatim (a readable date: refused at the door otherwise). */
  readonly lostAt: string;
}

interface ReadinessRecord {
  /** The canon confirmation VERBATIM — the evidence, as parsed. */
  readonly confirmation: PackageReadinessConfirmation;
  /** THIS Worker's receipt clock — the board's display time. The
   *  confirmation's own `at` is the supplier's claim and stays inside the
   *  evidence, never promoted (the emitter's paidAt law, third application). */
  readonly confirmedAt: string;
}

export interface PaidOrderRecord {
  readonly orderId: string;
  readonly productVersionId: string;
  readonly offerVersion: string;
  readonly paymentMode: string;
  readonly paidAt: string;
  readonly zoneTo: string;
  readonly sellerBasePrice: number;
  /** The product's display name, joined from the same internal entry as the
   *  supplier — so the founder's board passes the 5-second test without a
   *  second lookup. '' when the pv was unknown. Display only, never identity. */
  readonly productName: string;
  /** Resolved INTERNALLY by the router; '' when the pv was unknown. */
  readonly supplierId: string;
  readonly supplierResolved: boolean;
  readonly correlationId: string;
  /** This platform's own receipt time — when the book first saw the order. */
  readonly registeredAt: string;
  /** STOCK-VENDU-1b — the sale arrived on an EMPTY counter: money moved,
   *  stock did not exist. Optional — rows registered before the mark existed
   *  simply never carry it. */
  readonly oversold?: boolean;
  /**
   * COLIS-FOURNISSEUR-1 — the package this order travels in, exactly as the
   * paid-order wire named it (canon `OrderPackageSchema`): the package's id
   * and EVERY order in it, all of this one supplier. His card shows them as
   * ONE colis, made ready in ONE act (B6.2 as amended), handed over once.
   * Absent on an order that travels alone.
   */
  readonly colis?: { readonly packageId: string; readonly orderIds: readonly string[] };
}

/** The mark families the founder's board folds into each order row. */
const MARQUES_DU_CARNET = [
  RELANCE_PREFIX, ACCEPT_PREFIX, READY_PREFIX, REFUS_PREFIX,
  HANDOVER_PREFIX, LIVRAISON_PREFIX, RETOUR_PREFIX, PICKUP_REFUS_PREFIX, PORTE_REFUS_PREFIX, PERDU_PREFIX,
] as const;

/** The messages an order's acts leave, as the founder's board names them: row, to whom, which. The counter's own row is not a message. */
const MESSAGES_DU_CARNET = [
  ['accepted', 'shop-plus', 'accepted'],
  ['ready', 'shop-plus', 'ready'],
  ['rejected', 'shop-plus', 'rejected'],
  ['sera_ready', 'sera', 'ready'],
] as const;

/** When a message was meant to go, for a row written before rows kept their first failed try. */
function instantDuMessage(event: unknown): number | undefined {
  const e = event as { asOf?: unknown; payload?: { at?: unknown } } | null | undefined;
  const at = e?.payload?.at ?? e?.asOf;
  const ms = typeof at === 'string' ? Date.parse(at) : NaN;
  return Number.isNaN(ms) ? undefined : ms;
}

/**
 * A message another app has still not taken, past one hour: to whom, which,
 * since its first failed try, and whether the walk still tries it — null when
 * nothing is late. ONE builder for the board line and the founder's alerts
 * (MESSAGES-SHOP-ECHELLE), so the two name a message alike; the alerts read
 * the waiting list, which a release's first walk completes (the alerts run
 * that walk themselves when they come first).
 */
function messageEnRetard<To extends string>(m: OutboxRow | undefined, to: To, fact: string, now: number) {
  if (m === undefined || m.status === 'delivered') return null;
  const depuis = m.firstAttemptAt ?? instantDuMessage(m.event);
  if (depuis === undefined || now - depuis <= RETARD_VISIBLE_MS) return null;
  // Never set aside for good, so still tried: a readiness message to Séra, and
  // a message Shop+ refused — one an older build parked is re-filed by the next wake.
  return { to, fact, since: new Date(depuis).toISOString(), retrying: m.status === 'pending' || to === 'sera' || m.reason === 'refused_by_consumer' };
}

/**
 * One row of the founder's board — ONE builder for the whole-book read and a
 * page of it, so the two can never disagree. Merged at READ: the stored record
 * stays exactly the bytes the intake wrote (see RelanceMark). The fulfillment
 * mark carries the server clocks only; the evidence (photoRef, challenge) never
 * leaves this object through the list.
 */
function ligneDuCarnet(r: PaidOrderRecord, marques: ReadonlyMap<string, unknown>, now: number) {
  const mark = marques.get(`${RELANCE_PREFIX}${r.orderId}`) as RelanceMark | undefined;
  const accepted = marques.get(`${ACCEPT_PREFIX}${r.orderId}`) as FulfillmentAcceptanceRecord | undefined;
  const ready = marques.get(`${READY_PREFIX}${r.orderId}`) as ReadinessRecord | undefined;
  const handed = marques.get(`${HANDOVER_PREFIX}${r.orderId}`) as HandoverRecord | undefined;
  const livree = marques.get(`${LIVRAISON_PREFIX}${r.orderId}`) as LivraisonRecord | undefined;
  const retour = marques.get(`${RETOUR_PREFIX}${r.orderId}`) as RetourRecord | undefined;
  const pickup = marques.get(`${PICKUP_REFUS_PREFIX}${r.orderId}`) as PickupRefusRecord | undefined;
  const refusee = marques.get(`${REFUS_PREFIX}${r.orderId}`) as RefusRecord | undefined;
  const perdu = marques.get(`${PERDU_PREFIX}${r.orderId}`) as PerduRecord | undefined;
  const porte = marques.get(`${PORTE_REFUS_PREFIX}${r.orderId}`) as PorteRefusRecord | undefined;
  const f = {
    ...(accepted !== undefined ? { acceptedAt: accepted.acceptedAt } : {}),
    ...(ready !== undefined ? { readyAt: ready.confirmedAt } : {}),
    ...(handed !== undefined ? { handedOverAt: handed.handedOverAt } : {}),
    ...(livree !== undefined ? { deliveredAt: livree.deliveredAt } : {}),
    ...(retour !== undefined ? { returnedAt: retour.returnedAt } : {}),
    ...(pickup !== undefined ? { pickupRefusedAt: pickup.pickupRefusedAt } : {}),
    ...(refusee !== undefined ? { refusedAt: refusee.refusedAt } : {}),
    ...(refusee?.par === 'fondateur' ? { refusPar: 'fondateur' as const } : {}),
    ...(perdu !== undefined ? { lostAt: perdu.lostAt } : {}),
    // Refused at the buyer's door: on Séra's road back, never « prêt à livrer » again.
    ...(porte !== undefined ? { refuseePorteAt: porte.refuseePorteAt } : {}),
  };
  const fulfillment = Object.keys(f).length === 0 ? undefined : f;
  // Only when there is a late message, so a line with nothing late is the line it was.
  const undelivered = MESSAGES_DU_CARNET.flatMap(([fait, to, nom]) => {
    const ligne = messageEnRetard(marques.get(`${PROGRESS_OUTBOX_PREFIX}${r.orderId}:${fait}`) as OutboxRow | undefined, to, nom, now);
    return ligne === null ? [] : [ligne];
  });
  return {
    ...r,
    ...(mark !== undefined ? { relance: mark } : {}),
    ...(fulfillment !== undefined ? { fulfillment } : {}),
    ...(undelivered.length > 0 ? { undelivered } : {}),
  };
}

/** The marks that end an order's road, for the open count of the supplier list. */
const FINS_DE_ROUTE = [REFUS_PREFIX, LIVRAISON_PREFIX, RETOUR_PREFIX, PICKUP_REFUS_PREFIX, PERDU_PREFIX] as const;
const OUVRE_OU_FERME = [ORDER_PREFIX, ...FINS_DE_ROUTE] as const;

/**
 * The same object state, whose storage tells `change` which orders a write
 * names (an order row or a mark ending one) before the write goes, and `null`
 * before a write that may touch anything (deleteAll, a transaction). Every
 * write site, present and future, passes through here, so the open orders
 * kept in memory are read again exactly where a write may have moved them.
 */
function surveillerLesCommandes(state: DurableObjectState, change: (commandes: readonly string[] | null) => void): DurableObjectState {
  // Every key under these prefixes is the prefix and the order id, nothing after it.
  const nommees = (cles: unknown): string[] => {
    const liste = typeof cles === 'string' ? [cles] : Array.isArray(cles) ? cles : typeof cles === 'object' && cles !== null ? Object.keys(cles) : [];
    return liste.flatMap((k) => {
      const p = typeof k === 'string' ? OUVRE_OU_FERME.find((q) => k.startsWith(q)) : undefined;
      return p === undefined ? [] : [(k as string).slice(p.length)];
    });
  };
  const storage = new Proxy(state.storage, {
    get(cible, nom) {
      const v = Reflect.get(cible, nom) as unknown;
      if (typeof v !== 'function') return v;
      if (nom === 'put' || nom === 'delete') {
        return (...args: unknown[]) => {
          const commandes = nommees(args[0]);
          if (commandes.length > 0) change(commandes);
          return (v as (...a: unknown[]) => unknown).apply(cible, args);
        };
      }
      if (nom === 'deleteAll' || nom === 'transaction') {
        return (...args: unknown[]) => {
          change(null);
          return (v as (...a: unknown[]) => unknown).apply(cible, args);
        };
      }
      return (v as (...a: unknown[]) => unknown).bind(cible);
    },
  });
  return new Proxy(state, {
    get(cible, nom) {
      if (nom === 'storage') return storage;
      const v = Reflect.get(cible, nom) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(cible) : v;
    },
  });
}

export class FulfillmentDO {
  /** ETIQUETTE-FOURNISSEUR-1 — the labels were rebuilt since this object started. */
  private etiquettesVerifiees = false;
  /**
   * OUVERTES-COURANTES — the open orders and their supplier, as the supplier
   * list counts them. Built ONCE in the object's life, at the first list read
   * (the one full read). After that, a write naming orders or a mark ending
   * one files those orders in `aRelire` (see `surveillerLesCommandes`), and
   * the next list read reads exactly them again, by key: a list read costs
   * the supplier rows and the orders written since, whatever the book holds.
   * Dropped only before a write that may touch anything (deleteAll, a
   * transaction). In memory: a restarted object builds it again at its first read.
   */
  private ouvertes: Map<string, string> | null = null;
  private readonly aRelire = new Set<string>();
  private readonly state: DurableObjectState;
  /**
   * Batch 21 choice 3 — the articles whose stall check is waiting on Séra's
   * answer right now (a count per article: the supplier may tap twice). The
   * founder's cancel is refused while one is, so a parcel is never both
   * cancelled and handed to a rider. In memory on purpose: a check lives no
   * longer than its own request.
   */
  private readonly verificationsEnCours = new Map<string, number>();
  /**
   * RAMASSAGE-INCERTAIN-1 — for each article, how many stall checks that
   * could have handed it over lost their answer. A « non » answers only the
   * question it was asked: one that arrives after another check on the same
   * article lost its answer (a later typing, or Séra's word on a cancel asked
   * before that check) never lifts the mark that lost answer needs. In memory
   * on purpose, like the checks it counts: a restart ends every check.
   */
  private readonly reponsesPerdues = new Map<string, number>();

  constructor(
    state: DurableObjectState,
    private readonly env?: {
      readonly READINESS_TTL_MS?: string;
      /**
       * READINESS-RETURN-1 — the return leg's destination and credential.
       * `STOREFRONT` is the Shop+ service binding; `PROGRESS_WRITE_SECRET` is
       * its intake's own secret (a `wrangler secret`, never `[vars]`, never
       * bundled). EITHER ABSENT ⇒ nothing is delivered and the outbox keeps
       * retrying, which is the correct behaviour before the founder has set
       * both sides — never a silent drop, never a fabricated success.
       */
      readonly STOREFRONT?: { fetch(request: Request): Promise<Response> };
      readonly PROGRESS_WRITE_SECRET?: string;
      /**
       * SE-LIVE-2b — Séra's intake door. A plain HTTPS base (a var — the URL
       * is public) rather than a service binding, for the same reason Shop+'s
       * funding wire uses one: a binding to a Worker that does not exist yet
       * fails the DEPLOY, and the consumer's door ships first. Either absent
       * ⇒ the row stays pending and the ladder retries, so a Boutik+ deployed
       * ahead of Séra loses no readiness fact.
       */
      readonly SERA_INTAKE_BASE?: string;
      readonly SERA_INTAKE_SECRET?: string;
      /**
       * RETOUR-RAYON-1 — the offers' namespace, the same binding the
       * composition root composes its store from. Absent ⇒ a queued return
       * to sale stays pending and the ladder retries; never a fabricated one.
       */
      readonly OFFER?: DurableObjectNamespace;
      /**
       * PHOTO-PROVISOIRE-1 — media-service's `PhotoDepot` (service binding),
       * where « prêt » claims its photo before it stores it. Absent ⇒ no claim
       * can be made, and the act keeps nothing (`not_saved`).
       */
      readonly MEDIA_PHOTO?: MediaPhoto;
      /** VERIFIE-VU-1 — the suppliers he has checked, as `attested-suppliers.ts` reads them. */
      readonly VERIFIED_SUPPLIERS?: string;
    },
  ) {
    this.state = surveillerLesCommandes(state, (commandes) => {
      if (commandes === null) this.ouvertes = null;
      else for (const id of commandes) this.aRelire.add(id);
    });
  }

  /**
   * Open = not refused or cancelled, not delivered, not returned, not refused
   * at pickup, not lost. Storage reads only: the object's input gate holds
   * every other call while they are out, so no write lands inside the count.
   * The orders to read again are taken BEFORE the reads: a write that could
   * still land would file its orders for the next count, never be lost.
   */
  private async compterOuvertes(): Promise<ReadonlyMap<string, number>> {
    let ouvertes = this.ouvertes;
    if (ouvertes === null) {
      this.aRelire.clear();
      const orders = await this.state.storage.list<PaidOrderRecord>({ prefix: ORDER_PREFIX });
      const fermes = new Set<string>();
      for (const prefix of FINS_DE_ROUTE) {
        for (const key of (await this.state.storage.list({ prefix })).keys()) fermes.add(key.slice(prefix.length));
      }
      ouvertes = new Map<string, string>();
      for (const o of orders.values()) {
        if (o.supplierResolved && o.supplierId !== '' && !fermes.has(o.orderId)) ouvertes.set(o.orderId, o.supplierId);
      }
      this.ouvertes = ouvertes;
    } else if (this.aRelire.size > 0) {
      const ids = [...this.aRelire];
      this.aRelire.clear();
      const lus = await this.lireParCles(ids.flatMap((id) => [`${ORDER_PREFIX}${id}`, ...FINS_DE_ROUTE.map((p) => `${p}${id}`)]));
      for (const id of ids) {
        const o = lus.get(`${ORDER_PREFIX}${id}`) as PaidOrderRecord | undefined;
        if (o === undefined || !o.supplierResolved || o.supplierId === '' || FINS_DE_ROUTE.some((p) => lus.has(`${p}${id}`))) ouvertes.delete(id);
        else ouvertes.set(id, o.supplierId);
      }
    }
    const parFournisseur = new Map<string, number>();
    for (const supplierId of ouvertes.values()) parFournisseur.set(supplierId, (parFournisseur.get(supplierId) ?? 0) + 1);
    return parFournisseur;
  }

  /**
   * ═══ READINESS-RETURN-1 — THE RETURN LEG, Boutik+ → Shop+ ═══
   *
   * Founder-approved 2026-08-02. Two facts travel home so a reseller's
   * follow-up can continue past « payée »: the supplier ACCEPTED the order,
   * and the supplier confirmed PACKAGE-READY. Both already exist durably in
   * this object; until now neither left it.
   *
   * ONE OUTBOX ROW PER (order, fact) — deliberately NOT the single-row outbox
   * Shop+'s OrderDO uses. That one carries exactly one event per order; this
   * object emits two at different times, and a shared row would let the
   * second overwrite an undelivered first. Keyed rows also make redelivery
   * first-wins for free.
   *
   * The event is COMPOSED THROUGH CANON before it is stored, so a payload
   * canon would refuse can never sit in the outbox retrying forever.
   */
  /**
   * ═══ SE-LIVE-2b — THE READINESS FACT FOR SÉRA ═══
   *
   * Séra's dispatch gate (SE-I02) admits a task only for a « supplier-ready
   * (readiness confirmed) » order, and Séra never computes that truth (SE-I09
   * is its mirror: Séra consumes signals, it does not decide them). The
   * supplier's own confirmation, already durable on this object, is that
   * signal.
   *
   * It rides the SAME keyed outbox as the Shop+ progress rows — one row per
   * (order, fact), first-wins, per-row backoff — with a `target` field
   * choosing the destination (and this row never parked: see the walk), so
   * there is ONE delivery
   * ladder in this object rather than two that can drift apart. The body is
   * the canon readiness message (`ReadinessMessageV1`), not an event envelope:
   * `/intake/readiness` takes a FACT (`ready` + the instant it was confirmed), never a task and never a
   * package secret — `readinessChallenge` and every drop code stay here
   * (Ten Laws #3: buyerDropCode never travels in readiness evidence).
   */
  private async seraAEcrire(orderId: string, at: string): Promise<AEcrire> {
    const key = `${PROGRESS_OUTBOX_PREFIX}${orderId}:sera_ready`;
    const existing = await this.state.storage.get<OutboxRow>(key);
    if (existing !== undefined) {
      if (existing.status === 'delivered') return { ecrits: {}, reveil: false };
      /**
       * THE READINESS MESSAGE TO SÉRA IS NEVER SET ASIDE: no parcel moves
       * without it. A « prêt » pressed again sends a waiting one NOW, not at
       * its next rung, and one an older build set aside waits again. The
       * pointer is re-filed with it (CROISSANCE-1, verifier MINOR 6: a row
       * written by a build without pointers, under a release whose sweep
       * already ran — a same-version rollback — is found here).
       */
      return { ecrits: { [key]: { ...existing, status: 'pending', nextAttemptAt: 0 }, [pointeurDe(key)]: 1 }, reveil: true };
    }
    /**
     * VRAI-ROUTE (founder ruling 3, 2026-08-10) — WHO the package comes from
     * rides the fact, server to server: Séra's dispatch opens the custody
     * chain itself now, and a chain must name its supplier (SE-I05's record
     * answers disputes; a chain with no supplier answers nothing). This is
     * the ops-gated `supplierId`, spoken by this book to Séra's intake door
     * alone — never echoed to Shop+, never on a public read, and never a
     * code or a secret. Both call sites run after the ownership gate, so
     * the supplier is resolved; the guard keeps an anomalous record honest
     * (absent, not '' standing in for an identity nobody established).
     */
    const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
    return {
      ecrits: {
        [key]: {
          status: 'pending' as const,
          target: 'sera' as const,
          event: {
            orderId,
            ready: true,
            asOf: at,
            ...(order !== undefined && order.supplierResolved && order.supplierId !== ''
              ? { supplierRef: order.supplierId }
              : {}),
          } satisfies ReadinessMessageV1,
          attempts: 0,
          nextAttemptAt: 0,
        },
        // CROISSANCE-1 — the pointer lands in the SAME write as the row.
        [pointeurDe(key)]: 1,
      },
      reveil: true,
    };
  }

  private async progressAEcrire(kind: 'accepted' | 'ready' | 'rejected', orderId: string, at: string): Promise<AEcrire> {
    const name =
      kind === 'accepted' ? 'fulfillment.accepted.v1' : kind === 'ready' ? 'fulfillment.ready.v1' : 'fulfillment.rejected.v1';
    /**
     * REMBOURSEMENT-2 — canon lists `fulfillment.rejected.v1` without its
     * own artifact; its payload is the SAME canon progress payload as the
     * other two ({orderId, at}, strict), so it is composed through the
     * envelope schema AND that payload schema — Shop+'s door binds it the
     * same way on receipt.
     */
    const schema =
      kind === 'accepted'
        ? FulfillmentAcceptedEventSchema
        : kind === 'ready'
          ? FulfillmentReadyEventSchema
          : PlatformEventSchema.refine((e) => FulfillmentProgressPayloadSchema.safeParse(e.payload).success);
    const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
    const accepte = kind === 'rejected' ? await this.state.storage.get(`${ACCEPT_PREFIX}${orderId}`) : undefined;
    // Batch 21 choice 3: the founder may cancel after « prêt » — the third transition then.
    const prete = kind === 'rejected' ? await this.state.storage.get(`${READY_PREFIX}${orderId}`) : undefined;
    const composed = schema.safeParse({
      name,
      envelope: {
        command_id: `ful-${kind}-${orderId}`,
        /**
         * VERIFIER M2 — SHOP+'S OWN CORRELATION ID, carried off the paid-order
         * record where `order.confirmed.v1` left it. The first cut fabricated
         * `corr-${orderId}`, which made these the only two events in the
         * ecosystem that could not be joined to their transaction by the
         * correlation chain. The fallback is used only for a record this
         * object somehow lacks — never in the normal path.
         */
        correlation_id: order?.correlationId ?? `corr-${orderId}`,
        /** VERIFIER M3 — acceptance and readiness are two DISTINCT transitions
         *  of the same aggregate; declaring both version 1 said otherwise. */
        aggregateVersion: kind === 'accepted' ? 1 : kind === 'ready' ? 2 : prete !== undefined ? 3 : accepte !== undefined ? 2 : 1,
        actor: 'offer-service:fulfillment',
        serverTime: at,
        version: 'v1',
      },
      payload: { orderId, at },
    });
    const key = `${PROGRESS_OUTBOX_PREFIX}${orderId}:${kind}`;
    const existing = await this.state.storage.get<OutboxRow>(key);
    if (existing !== undefined) {
      /**
       * FIRST-WINS: a repeat act never re-announces. It RE-ARMS A STRANDED
       * ROW: a refused `setAlarm` would otherwise leave a pending row with no
       * scheduler, and only a later fact on this same object could ever
       * rescue it — which never comes for a supplier who accepts and never
       * confirms readiness. CROISSANCE-1 (verifier MINOR 6) — and re-files its
       * pointer, see the Séra message above.
       */
      if (existing.status !== 'pending') return { ecrits: {}, reveil: false };
      return { ecrits: { [pointeurDe(key)]: 1 }, reveil: (await this.state.storage.getAlarm()) === null };
    }
    const row = composed.success
      ? { status: 'pending' as const, event: composed.data, attempts: 0, nextAttemptAt: 0 }
      : { status: 'unsendable' as const, reason: 'not_canonical', attempts: 0, nextAttemptAt: 0 };
    // CROISSANCE-1 — a pending row and its pointer land in ONE write.
    return { ecrits: composed.success ? { [key]: row, [pointeurDe(key)]: 1 } : { [key]: row }, reveil: composed.success };
  }

  /**
   * AN ACT AND ITS MESSAGES ARE ONE WRITE. « Accepté », « prêt », his refusal
   * and the founder's cancellation each leave a message for another app, and
   * the act is answered done only once that message is saved. Whatever this
   * write cannot do — a read, the put — keeps NOTHING of the act: one line
   * says so and the door answers 503 `not_saved`, so the next press does the
   * act afresh (a « prêt » meets its challenge unused). A replay writes only
   * what its messages still need, under the same rule.
   */
  private async ecrireAvecMessages(
    orderId: string,
    outbox: 'storefront' | 'storefront+sera',
    acte: Readonly<Record<string, unknown>>,
    messages: readonly (readonly ['accepted' | 'ready' | 'rejected' | 'sera_ready', string])[],
  ): Promise<boolean> {
    let reveil = false;
    try {
      const ecrits: Record<string, unknown> = { ...acte };
      for (const [fait, at] of messages) {
        const m = fait === 'sera_ready' ? await this.seraAEcrire(orderId, at) : await this.progressAEcrire(fait, orderId, at);
        Object.assign(ecrits, m.ecrits);
        reveil = reveil || m.reveil;
      }
      if (Object.keys(ecrits).length > 0) await this.state.storage.put(ecrits);
    } catch (err) {
      journalFaute('error', 'outbox_enqueue_failed', orderId, { outbox, error: nomDErreur(err) });
      return false;
    }
    if (reveil) await this.state.storage.setAlarm(Date.now()).catch(rearmEchoue(orderId));
    return true;
  }

  /**
   * CROISSANCE-1 — rows written without a pointer (before this slice, or by
   * a rolled-back build) are found ONCE per release, by the old full walk;
   * the marker lands in the last write, so a wake that dies half-way sweeps
   * again. MESSAGES-SHOP-ECHELLE — the first wake runs it, or his alerts read
   * when it comes first; says whether it walked.
   */
  private async refilerUneFois(): Promise<boolean> {
    const release = provenance().release;
    if ((await this.state.storage.get(PROGRESS_PENDING_BUILT)) === release) return false;
    const tout = await this.state.storage.list<OutboxRow>({ prefix: PROGRESS_OUTBOX_PREFIX });
    const aEcrire: (readonly [string, unknown])[] = [];
    for (const [k, r] of tout) {
      if (r.status === 'pending') aEcrire.push([pointeurDe(k), 1]);
      // The readiness message to Séra is never set aside: one an older build
      // set aside waits again. Its pointer goes first, so a batch cut between
      // the two leaves a stale pointer, never a waiting row without one.
      // MESSAGES-SHOP-ECHELLE — so does a Shop+ message an older build set
      // aside on a refusal. One composed outside the canon at its birth
      // stays aside: it holds nothing to send.
      else if (r.status === 'unsendable' && (r.target === 'sera' || (r.target === undefined && r.reason === 'refused_by_consumer'))) {
        aEcrire.push([pointeurDe(k), 1], [k, { ...r, status: 'pending', nextAttemptAt: 0 }]);
      }
    }
    for (let i = 0; i < aEcrire.length; i += STORAGE_BATCH_MAX - 1) {
      await this.state.storage.put(Object.fromEntries(aEcrire.slice(i, i + STORAGE_BATCH_MAX - 1)));
    }
    await this.state.storage.put(PROGRESS_PENDING_BUILT, release);
    return true;
  }

  /** Drain the pending progress rows, one line per neighbour (a round starts
   *  sends for DEPARTS_MS, the next takes the rest). At-least-once with backoff, exactly
   *  like the Shop+ emitter — a non-2xx is UNDELIVERED and retried, so a
   *  producer bug shows up as a repeating refusal in both Workers' logs
   *  rather than a silent loss. */
  async alarm(): Promise<void> {
    await this.refilerUneFois();
    const pointeurs = [...(await this.state.storage.list({ prefix: PROGRESS_PENDING_PREFIX })).keys()];
    const cles = pointeurs.map((p) => PROGRESS_OUTBOX_PREFIX + p.slice(PROGRESS_PENDING_PREFIX.length));
    const rows = new Map<string, OutboxRow>();
    for (let i = 0; i < cles.length; i += STORAGE_BATCH_MAX) {
      for (const [k, v] of await this.state.storage.get<OutboxRow>(cles.slice(i, i + STORAGE_BATCH_MAX))) rows.set(k, v);
    }
    const perimes: string[] = [];
    const now = Date.now();
    let retryIn: number | null = null;
    const rappeler = (dans: number): void => {
      retryIn = retryIn === null ? dans : Math.min(retryIn, dans);
    };
    // One line per neighbour, and in it one entry per ORDER: an order's own
    // messages leave one after another, in their keys' order.
    const files = { storefront: new Map<string, Envoi[]>(), sera: new Map<string, Envoi[]>(), rayon: new Map<string, Envoi[]>() };
    for (const key of cles) {
      const row = rows.get(key);
      // A pointer whose fact is gone, delivered or parked no longer waits.
      if (row === undefined || row.status !== 'pending') {
        perimes.push(pointeurDe(key));
        continue;
      }
      if (row.event === undefined) continue;
      /**
       * VERIFIER M5 — EACH ROW WAITS ITS OWN TURN. Without a per-row due time
       * a row whose ladder says thirty minutes was re-attempted — and had its
       * attempt count burned — every time a sibling's one-second timer fired,
       * which is not the backoff this code claims to implement.
       */
      const due = row.nextAttemptAt ?? 0;
      if (due > now) {
        rappeler(due - now);
        continue;
      }
      const file = files[fileDe(row)];
      const orderId = commandeDeLaCle(key);
      const siens = file.get(orderId);
      if (siens === undefined) file.set(orderId, [{ key, row, due }]);
      else siens.push({ key, row, due });
    }
    const finDesDeparts = now + DEPARTS_MS;
    const servir = async (file: Envoi[][]): Promise<void> => {
      for (let envois = file.shift(); envois !== undefined; envois = file.shift()) {
        for (const envoi of envois) {
          if (Date.now() >= finDesDeparts) return rappeler(0);
          const issue = await this.envoyer(envoi.key, envoi.row, now);
          if (issue === 'perime') perimes.push(pointeurDe(envoi.key));
          else if (issue !== undefined) rappeler(issue);
        }
      }
    };
    const guichets: Promise<void>[] = [];
    for (const nom of ['storefront', 'sera', 'rayon'] as const) {
      // Longest due first: a message already tried waits behind those never
      // tried, or a silent neighbour's first few would take every round.
      const file = [...files[nom].values()].sort((a, b) => plusTot(a) - plusTot(b));
      for (let i = 0; i < ENVOIS_EN_VOL[nom]; i += 1) guichets.push(servir(file));
    }
    // Every line ends before a failure of the book itself is passed on: the
    // platform runs a failed alarm again, and never beside sends still out.
    const echec = (await Promise.allSettled(guichets)).find((g) => g.status === 'rejected');
    if (echec !== undefined) throw echec.reason;
    // AFTER the rows: a pointer is only ever dropped once its row says it no
    // longer waits (the invariant's safe direction).
    for (let i = 0; i < perimes.length; i += STORAGE_BATCH_MAX) {
      await this.state.storage.delete(perimes.slice(i, i + STORAGE_BATCH_MAX));
    }
    // SONNERIE-1 — last, and never a reason to run the wake again: whatever a
    // phone maker does, the messages between the apps have left.
    try {
      await this.sonner(rappeler);
    } catch (err) {
      journalFaute('error', 'sonnerie_echec', undefined, { error: nomDErreur(err) });
      rappeler(SONNERIE_REPRISE_MS);
    }
    if (retryIn !== null) {
      // A fact written while this walk was out asked for a wake of its own: the
      // nearer of that wake and this walk's next retry is the one booked.
      const voulu = Date.now() + retryIn;
      const deja = await this.state.storage.getAlarm().catch(() => null);
      if (deja === null || deja > voulu) await this.state.storage.setAlarm(voulu).catch(rearmEchoue(undefined));
    }
  }

  /** SONNERIE-1 — the ring a new order asks for, or nothing when none of its supplier's phones asked. */
  private async sonnerieAPoser(supplierId: string, orderId: string): Promise<SonnerieRecord | undefined> {
    const [telephones, attente] = lignesSonnerie(supplierId) as [string, string];
    const lus = await this.state.storage.get<unknown>([telephones, attente]);
    if (!lus.has(telephones)) return undefined;
    const deja = lus.get(attente) as SonnerieRecord | undefined;
    const commandes = [...(deja?.commandes ?? []), orderId].slice(-COMMANDES_SONNEES_MAX);
    // A ring not tried yet takes the order with it, at its own hour. One
    // already tried starts again: every phone rings for this order.
    if (deja !== undefined && deja.essais === 0) return { ...deja, commandes };
    const now = Date.now();
    return { commandes, depuis: now, du: now + SONNERIE_GROUPE_MS, essais: 0 };
  }

  /** The rings due, the longest due first, one supplier after another; a round starts them for DEPARTS_MS. */
  private async sonner(rappeler: (dans: number) => void): Promise<void> {
    const debut = Date.now();
    const attentes = [...(await this.state.storage.list<SonnerieRecord>({ prefix: SONNER_PREFIX }))].sort(([, a], [, b]) => a.du - b.du);
    for (const [cle, { du }] of attentes) {
      if (du > debut) rappeler(du - debut);
      else if (Date.now() - debut >= DEPARTS_MS) return rappeler(0);
      else {
        const dans = await this.sonnerChez(cle.slice(SONNER_PREFIX.length));
        if (dans !== undefined) rappeler(dans);
      }
    }
  }

  /** ONE try of one supplier's ring. Answers how long until the next, or nothing when none is needed. */
  private async sonnerChez(supplierId: string): Promise<number | undefined> {
    const [cleTelephones, cleAttente] = lignesSonnerie(supplierId) as [string, string];
    // Read here, not from the list: an order may have joined it while another supplier's phones rang.
    const row = await this.state.storage.get<SonnerieRecord>(cleAttente);
    if (row === undefined) return undefined;
    const tous = await this.telephonesDe(supplierId);
    const aSonner = row.restants === undefined ? tous : tous.filter((a) => row.restants!.includes(a));
    // « Nouvelle commande » must be true when it rings: it may be accepted or cancelled by now.
    const marques = [ACCEPT_PREFIX, ...FINS_DE_ROUTE];
    const lus = await this.lireParCles(row.commandes.flatMap((id) => [ORDER_PREFIX, ...marques].map((p) => `${p}${id}`)));
    const aAccepter = row.commandes.filter((id) => lus.has(`${ORDER_PREFIX}${id}`) && !marques.some((p) => lus.has(`${p}${id}`)));
    if (aSonner.length === 0 || aAccepter.length === 0) {
      await this.state.storage.delete(cleAttente);
      return undefined;
    }
    const publique = (await this.cleSonnerie()).publique;
    const passes: string[] = [];
    for (const adresse of aSonner) passes.push(await this.passe(adresse));
    const reponses = await Promise.all(aSonner.map((adresse, i) => sonnerTelephone(adresse, passes[i]!, publique)));

    // The book took other calls while the phones rang: what it holds now is judged, never the copy taken out.
    const ici = await this.state.storage.get<unknown>([cleTelephones, cleAttente]);
    const partis = aSonner.filter((_, i) => reponses[i] === 404 || reponses[i] === 410);
    const telephones = ici.get(cleTelephones) as TelephonesRecord | undefined;
    if (partis.length > 0 && telephones !== undefined) await this.garderTelephones(supplierId, telephones.codeHash, telephones.adresses.filter((a) => !partis.includes(a)));
    const attente = ici.get(cleAttente) as SonnerieRecord | undefined;
    if (attente === undefined) return undefined;
    const now = Date.now();
    // An order that arrived while they rang: a ring of its own, on every phone.
    const nouvelles = attente.commandes.filter((id) => !row.commandes.includes(id));
    if (nouvelles.length > 0) {
      await this.state.storage.put(cleAttente, { commandes: nouvelles, depuis: now, du: now + SONNERIE_GROUPE_MS, essais: 0 } satisfies SonnerieRecord);
      return SONNERIE_GROUPE_MS;
    }
    const muets = aSonner.flatMap((adresse, i) => {
      const status = reponses[i];
      return partis.includes(adresse) || (status !== undefined && status >= 200 && status < 300) ? [] : [{ adresse, status }];
    });
    const essais = row.essais + 1;
    const dans = progressBackoffMs(essais);
    const abandon = now + dans - row.depuis > SONNERIE_ABANDON_MS;
    for (const { adresse, status } of muets) {
      journalFaute(abandon ? 'error' : 'warn', abandon ? 'sonnerie_abandonnee' : 'sonnerie_sans_reponse', aAccepter.at(-1), {
        telephone: telephoneDit(adresse), attempts: essais, ...(status !== undefined ? { status } : { reason: 'no_answer' }),
      });
    }
    if (muets.length === 0 || abandon) {
      await this.state.storage.delete(cleAttente);
      return undefined;
    }
    await this.state.storage.put(cleAttente, { ...row, essais, du: now + dans, restants: muets.map((m) => m.adresse) } satisfies SonnerieRecord);
    return dans;
  }

  /** The phones that may ring for this supplier: those opened with the live code. Any others are forgotten here. */
  private async telephonesDe(supplierId: string): Promise<readonly string[]> {
    const lus = await this.state.storage.get<unknown>([`${SONNERIE_PREFIX}${supplierId}`, `${SUPPLIERCODE_PREFIX}${supplierId}`]);
    const telephones = lus.get(`${SONNERIE_PREFIX}${supplierId}`) as TelephonesRecord | undefined;
    if (telephones === undefined) return [];
    if (telephones.codeHash === (lus.get(`${SUPPLIERCODE_PREFIX}${supplierId}`) as { hash?: string } | undefined)?.hash) return telephones.adresses;
    await this.state.storage.delete(`${SONNERIE_PREFIX}${supplierId}`);
    return [];
  }

  private async garderTelephones(supplierId: string, codeHash: string, adresses: readonly string[]): Promise<void> {
    const cle = `${SONNERIE_PREFIX}${supplierId}`;
    if (adresses.length === 0) await this.state.storage.delete(cle);
    else await this.state.storage.put(cle, { codeHash, adresses } satisfies TelephonesRecord);
  }

  /** The book's key pair, made at the first need. */
  private async cleSonnerie(): Promise<CleSonnerie> {
    const deja = await this.state.storage.get<CleSonnerie>(SONNERIE_CLE_KEY);
    if (deja !== undefined) return deja;
    const neuve = await fabriquerCle();
    // Read again with nothing awaited before the write: two phones that ask together get one key.
    const gagnante = await this.state.storage.get<CleSonnerie>(SONNERIE_CLE_KEY);
    if (gagnante !== undefined) return gagnante;
    await this.state.storage.put(SONNERIE_CLE_KEY, neuve);
    return neuve;
  }

  private async passe(adresse: string): Promise<string> {
    const { jwt, aGarder } = await passePour(adresse, await this.cleSonnerie(), Date.now());
    if (aGarder !== undefined) await this.state.storage.put(SONNERIE_CLE_KEY, aGarder);
    return jwt;
  }

  /**
   * ONE try of one waiting message. Answers how long until its next try,
   * `perime` when it no longer waits, or nothing when it was written again
   * meanwhile and keeps the wake that write asked for.
   */
  private async envoyer(key: string, row: OutboxRow, now: number): Promise<number | 'perime' | undefined> {
    let delivered = false;
    let permanentRefusal = false;
    /** A consumer refusal (a 4xx that waiting cannot mend), recorded on the row whether it parks or not. */
    let refus = false;
    /** Its first failed try, kept through the next: the founder's board counts the hour from it.
     *  A row an older build left failing carries none: its fact's instant stands in, as on the board. */
    const premierEssai = row.firstAttemptAt ?? (row.attempts > 0 ? instantDuMessage(row.event) : undefined) ?? now;
    /**
     * SE-LIVE-2b — ONE LADDER, TWO DESTINATIONS. The row names its own
     * target; everything else (per-row due time, backoff, parking, the
     * first-wins key) is shared, so the two wires cannot drift apart.
     */
    const seraRow = row.target === 'sera';
    const rayonRow = row.target === 'rayon';
    /**
     * MESSAGES-PARTAGES — a readiness fact outside the canon shape is never
     * sent, and never set aside either: it waits on the ladder with its
     * reason `not_canonical`, one line per try, and the founder's board
     * names it past the hour. The walk moves on to the next row.
     */
    if (seraRow && !ReadinessMessageV1Schema.safeParse(row.event).success) {
      const attempts = row.attempts + 1;
      const next = progressBackoffMs(attempts);
      await this.state.storage.put(key, {
        ...row, reason: 'not_canonical', attempts, nextAttemptAt: Date.now() + next, firstAttemptAt: premierEssai,
      });
      journalFaute('error', 'outbox_undelivered', commandeDeLaCle(key), { outbox: 'sera', attempts, reason: 'not_canonical' });
      return next;
    }
    const sortie = seraRow
      ? await this.deliverToSera(row.event)
      : rayonRow
        ? await this.deliverToRayon(row.event)
        : await this.deliverToStorefront(row.event);
    // The book takes other calls while the message is out. An order retired
    // meanwhile took this row with it: nothing is written back for it. A row
    // changed meanwhile (« prêt » pressed again makes it due now) is not the
    // copy this try took out: it keeps what was written, and its own wake.
    const ici = await this.state.storage.get<OutboxRow>(key);
    if (ici === undefined) return 'perime';
    if (ici.attempts !== row.attempts || ici.nextAttemptAt !== row.nextAttemptAt || ici.status !== row.status) return undefined;
    const res = sortie === NON_CONFIGURE ? undefined : sortie;
    if (res !== undefined) {
      delivered = res.ok;
      /**
       * VERIFIER M4 — A PERMANENT REFUSAL IS PARKED, NOT RETRIED FOREVER.
       * A consumer 400 (`event_not_canonical`) or 404 (`unknown_order`) can
       * never improve by waiting, and the first cut retried both hourly for
       * ever with an unbounded attempt count. 401/408/429 are DELIBERATELY
       * excluded: an unset secret and a rate limit are exactly the cases
       * that DO improve on their own, and parking those would drop a real
       * fact. A parked row is visible in storage with its reason — an
       * operator can see it; nothing silently disappears.
       */
      if (res !== undefined && !res.ok && res.status >= 400 && res.status < 500 &&
          res.status !== 401 && res.status !== 408 && res.status !== 429) {
        refus = true;
        permanentRefusal = true;
      }
      /**
       * ⚠ THE SÉRA TARGET IS NEVER PARKED. The rule above was written for
       * the Shop+ intake, whose 400/404 genuinely cannot improve by waiting.
       * From Séra's base a 404 is a Worker not deployed yet or a typo'd host
       * (SE-LIVE-2b verifier MAJOR), and a 400 is a shape one side or the
       * other fixes with a deploy — while the order stays undispatchable
       * until this message arrives, and nothing else would ever send it
       * again. So every refusal is one failed try on the ladder, its reason
       * written on the waiting row, and the founder's board names it once
       * it is late.
       */
      if (seraRow) permanentRefusal = false;
      /**
       * REMBOURSEMENT-2 (verifier MAJOR) — A SUPPLIER'S REFUSAL IS NEVER
       * PARKED. It is the buyer's only road to her refund, and a Shop+ still
       * running a build that predates its door answers it 400: parked, it
       * would leave her unpaid for ever with nothing to revive it (a repeat
       * refusal finds the row and stops). The ladder keeps trying, hourly at
       * worst, until Shop+ takes it.
       * MESSAGES-SHOP-ECHELLE — nor is « accepté » or « prêt »: they are what
       * her order screen shows, and a Shop+ between two deploys answers them
       * 400 or 404 the same way. Every Shop+ refusal is one failed try, its
       * reason kept on the row, named on the founder's board and alerts once
       * it is late. Only the counter's own leg still parks: its 409 says
       * nothing will ever go back.
       */
      if (!rayonRow) permanentRefusal = false;
    }
    if (delivered) {
      await this.state.storage.put(key, { ...row, status: 'delivered', attempts: row.attempts + 1 });
      return 'perime';
    }
    // Not delivered: one line, the far side's status or why there was none.
    const outbox = seraRow ? 'sera' : rayonRow ? 'rayon' : 'storefront';
    const issue = res !== undefined ? { status: res.status } : { reason: sortie === NON_CONFIGURE ? NON_CONFIGURE : 'no_answer' };
    if (permanentRefusal) {
      await this.state.storage.put(key, {
        ...row, status: 'unsendable', reason: 'refused_by_consumer', attempts: row.attempts + 1, firstAttemptAt: premierEssai,
      });
      journalFaute('error', 'outbox_undelivered', commandeDeLaCle(key), { outbox, attempts: row.attempts + 1, ...issue, parked: true });
      return 'perime';
    }
    const attempts = row.attempts + 1;
    const next = progressBackoffMs(attempts);
    // The rung counts from the end of this try, not from the start of the
    // round: a try that waited out its 10 s limit would otherwise be due again
    // at once.
    await this.state.storage.put(key, {
      ...row, ...(refus ? { reason: 'refused_by_consumer' } : {}), attempts, nextAttemptAt: Date.now() + next, firstAttemptAt: premierEssai,
    });
    // A refused key or a leg never configured will not mend by waiting.
    const grave = res !== undefined ? res.status === 401 || res.status === 403 : sortie === NON_CONFIGURE;
    journalFaute(grave ? 'error' : 'warn', 'outbox_undelivered', commandeDeLaCle(key), { outbox, attempts, ...issue });
    return next;
  }

  /** The Shop+ leg — the service binding of READINESS-RETURN-1. `NON_CONFIGURE`
   *  means « not even attempted » (binding or secret absent) and `undefined`
   *  that the call threw or did not answer in time; neither is a refusal: the
   *  row stays pending and the ladder retries. */
  private async deliverToStorefront(event: unknown): Promise<Response | typeof NON_CONFIGURE | undefined> {
    const target = this.env?.STOREFRONT;
    const secret = this.env?.PROGRESS_WRITE_SECRET;
    if (target === undefined || secret === undefined || secret === '') return NON_CONFIGURE;
    return target
      .fetch(
        new Request('https://storefront/fulfillment/progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
          body: JSON.stringify(event),
          signal: AbortSignal.timeout(STOREFRONT_PROGRESS_TIMEOUT_MS),
        }),
      )
      .catch(() => undefined);
  }

  /** SE-LIVE-2b — the Séra leg. `NON_CONFIGURE`: the door is not wired here
   *  (base or secret unset). `undefined`: Séra could not be reached, or it did
   *  not answer in time. The walk counts either as one failed try. */
  private async deliverToSera(fact: unknown): Promise<Response | typeof NON_CONFIGURE | undefined> {
    const base = (this.env?.SERA_INTAKE_BASE ?? '').replace(/\/+$/, '');
    const secret = this.env?.SERA_INTAKE_SECRET ?? '';
    if (base === '' || secret === '') return NON_CONFIGURE;
    return fetch(`${base}/intake/readiness`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify(fact),
      signal: AbortSignal.timeout(SERA_READINESS_TIMEOUT_MS),
    }).catch(() => undefined);
  }

  /**
   * RETOUR-RAYON-1 — the counter leg: the offer's own restock door, through
   * the SAME router and store the composition root composes (one road to the
   * counter). That door adds one only for an order that consumed there, once
   * (its `rendu-` marker), so a replay never adds twice. `NON_CONFIGURE` = not
   * attempted (no binding): the row waits. An offer gone, or an order that
   * never took a unit there, answers 409 — nothing will ever go back, and the
   * ladder parks the row rather than retrying it forever.
   */
  private async deliverToRayon(event: unknown): Promise<Response | typeof NON_CONFIGURE> {
    const env = this.env;
    if (env?.OFFER === undefined) return NON_CONFIGURE;
    const orderId = (event as { orderId?: unknown } | null)?.orderId;
    if (typeof orderId !== 'string' || orderId === '') return Response.json({ ok: false }, { status: 400 });
    const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
    if (order === undefined) return Response.json({ ok: false, reason: 'unknown_order' }, { status: 409 });
    const store = resolveOfferStore({
      OFFER_DO: { fetch: (req: Request): Promise<Response> => offerRouter.fetch(req, env as unknown as Parameters<typeof offerRouter.fetch>[1]) },
    });
    try {
      const out = await store.restockAvailable(order.productVersionId, orderId);
      const fait = out.status === 'restocked' || out.status === 'idempotent';
      return Response.json({ ok: fait, status: out.status }, { status: fait ? 200 : 409 });
    } catch {
      return Response.json({ ok: false, reason: 'stock_unavailable' }, { status: 503 });
    }
  }

  /**
   * RETOUR-RAYON-1 — the row that puts one refused unit back on sale, on the
   * book's one ladder (per-row backoff, the pointer in the same write, the
   * first-wins key). Only its orderId travels: the product is read from the
   * order row when it is delivered.
   */
  private static rangeeRayon(orderId: string): Record<string, unknown> {
    const key = rayonDe(orderId);
    return {
      [key]: { status: 'pending' as const, target: 'rayon' as const, event: { orderId }, attempts: 0, nextAttemptAt: 0 },
      [pointeurDe(key)]: 1,
    };
  }

  /** The 10-minute canon TTL, and CANON IS THE CEILING BY CONSTRUCTION: the
   *  env knob exists so the e2e can prove expiry in milliseconds, and it can
   *  only SHORTEN the window — the verifier set it to 999999999999 and minted
   *  a challenge valid ~31 years, which would have silently weakened one of
   *  the four custody secrets on a single env typo. Clamped, that class of
   *  misconfiguration is unexpressible. Unset/unparseable → canon. */
  private readinessTtlMs(): number {
    const raw = this.env?.READINESS_TTL_MS;
    const n = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
    return Number.isSafeInteger(n) && n > 0 ? Math.min(n, READINESS_CHALLENGE_TTL_MS) : READINESS_CHALLENGE_TTL_MS;
  }

  /** Hash the presented code and look it up — a miss, a non-string, and a
   *  revoked code are all the SAME null (one uniform 401 upstream, never an
   *  oracle). No secret-dependent comparison exists: the hash is the key. */
  /**
   * COLIS-FOURNISSEUR-1 — the orders of this order's colis that are HIS: the
   * order itself first, then every other order the package names that this
   * book holds under the same supplier. A package is one supplier's by
   * construction; the ownership check is kept anyway, so a malformed wire
   * can never let one supplier's act mark another's order.
   */
  private async membresDuColis(order: PaidOrderRecord, supplierId: string): Promise<string[]> {
    const autres = (order.colis?.orderIds ?? []).filter((id) => id !== order.orderId);
    const miens: string[] = [order.orderId];
    for (const id of autres) {
      const r = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${id}`);
      if (r !== undefined && r.supplierResolved && r.supplierId === supplierId) miens.push(id);
    }
    return miens;
  }

  /**
   * COLIS-FOURNISSEUR-1 — what Séra's « oui » for this order would take from
   * his stall right now: the order itself and every other article of HIS
   * package that he made ready, none he refused. RAMASSAGE-INCERTAIN-1 — the
   * stall check marks exactly these as unsure when its answer may be lost: an
   * article still being prepared stays on the stall whatever Séra says.
   */
  private async partiraientAvec(order: PaidOrderRecord, supplierId: string): Promise<string[]> {
    const partent: string[] = [];
    for (const id of await this.membresDuColis(order, supplierId)) {
      if (id !== order.orderId && (await this.state.storage.get(`${READY_PREFIX}${id}`)) === undefined) continue;
      if ((await this.state.storage.get(`${REFUS_PREFIX}${id}`)) !== undefined) continue;
      partent.push(id);
    }
    return partent;
  }

  /**
   * Séra confirmed the rider's code at the stall. COLIS-FOURNISSEUR-1 — ONE
   * code for the whole colis: every article of HIS package that he made ready
   * (and did not refuse) leaves his hands with it, first-wins.
   * RAMASSAGE-INCERTAIN-1 — and the parcel's unsure marks go: the question
   * they kept open is answered. The stall check and the founder's cancel
   * (when Séra says the code was accepted) both write exactly this.
   */
  private async remisAuCoursier(order: PaidOrderRecord, supplierId: string): Promise<void> {
    const handedOverAt = new Date().toISOString();
    const membres = await this.membresDuColis(order, supplierId);
    for (const id of await this.partiraientAvec(order, supplierId)) {
      const key = `${HANDOVER_PREFIX}${id}`;
      if ((await this.state.storage.get<HandoverRecord>(key)) === undefined) {
        await this.state.storage.put(key, { orderId: id, handedOverAt } satisfies HandoverRecord);
      }
    }
    await this.state.storage.delete(membres.map((id) => `${INCERTAIN_PREFIX}${id}`));
  }

  /** RAMASSAGE-INCERTAIN-1 — marks these articles unsure, save those already; says which it marked. */
  private async marquerIncertains(ids: readonly string[]): Promise<string[]> {
    const deja = await this.lireParCles(ids.map((id) => `${INCERTAIN_PREFIX}${id}`));
    const marques = ids.filter((id) => !deja.has(`${INCERTAIN_PREFIX}${id}`));
    if (marques.length > 0) {
      const depuis = new Date().toISOString();
      await this.state.storage.put(Object.fromEntries(
        marques.map((id) => [`${INCERTAIN_PREFIX}${id}`, { orderId: id, depuis } satisfies RamassageIncertainRecord]),
      ));
    }
    return marques;
  }

  /**
   * RAMASSAGE-INCERTAIN-1 — a stall check's answer was lost: Séra may have
   * accepted the code, so all a « oui » would take NOW is unsure — an article
   * he made ready while the check was out included — and counted, so that no
   * « non » given to another question lifts its mark.
   */
  private async reponsePerdue(order: PaidOrderRecord, supplierId: string): Promise<void> {
    const partent = await this.partiraientAvec(order, supplierId);
    for (const id of partent) this.reponsesPerdues.set(id, (this.reponsesPerdues.get(id) ?? 0) + 1);
    await this.marquerIncertains(partent);
  }

  /**
   * RAMASSAGE-INCERTAIN-1 — Séra's word on whether the rider's code was
   * accepted for this order. Null when Séra cannot be asked or heard (no base
   * or secret, a throw, 6 s of silence, any answer that is not the canon
   * verdict — its own « I hold nothing for it » 404 and « custody cannot be
   * read » 503 included): never a guess at one. The ask is the canon's own (message 11,
   * checked before it leaves): one Séra would refuse is null, as Séra out of
   * reach is.
   */
  private async etatDuRamassage(orderId: string): Promise<'confirme' | 'non_confirme' | null> {
    const base = (this.env?.SERA_INTAKE_BASE ?? '').replace(/\/+$/, '');
    const secret = this.env?.SERA_INTAKE_SECRET ?? '';
    if (base === '' || secret === '') return null;
    const ask = { orderId } satisfies PickupStateAskV1;
    if (!PickupStateAskV1Schema.safeParse(ask).success) return null;
    try {
      const res = await fetch(`${base}/intake/ramassage/etat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
        body: JSON.stringify(ask),
        signal: AbortSignal.timeout(SERA_ETAT_TIMEOUT_MS),
      });
      const lu = CodeCheckAnswerV1Schema.safeParse(res.status === 200 ? await res.json().catch(() => null) : null);
      return lu.success ? lu.data.verdict : null;
    } catch {
      return null;
    }
  }

  /**
   * CROISSANCE-1 (AUDIT-B+2 F-89 c) — ONE PAGE OF THE FOUNDER'S BOARD. The
   * whole book used to leave in one answer every minute (1.1 MB at 2 000
   * orders, past the Free plan's CPU budget between 1 000 and 2 000). A page
   * walks the order rows in STORAGE order after the cursor (an orderId), and
   * reads each mark family only over that same range of keys — every mark key
   * is `{prefix}{orderId}`, so the range holds exactly this page's marks. A
   * sweep of every page reads what one whole-book read did, in pieces no
   * request can outgrow. Rows come in storage order; the console sorts.
   */
  private async pageDuCarnet(limitRaw: string, cursor: string | null): Promise<Response> {
    const n = Number(limitRaw);
    if (!Number.isInteger(n) || n < 1) return Response.json({ ok: false, reason: 'malformed', param: 'limit' }, { status: 400 });
    const taille = Math.min(n, ORDERS_PAGE_MAX);
    const lus = await this.state.storage.list<PaidOrderRecord>({
      prefix: ORDER_PREFIX,
      ...(cursor !== null && cursor !== '' ? { startAfter: `${ORDER_PREFIX}${cursor}` } : {}),
      limit: taille + 1, // one more, only to know whether a next page exists
    });
    const page = [...lus.values()].slice(0, taille);
    const marques = new Map<string, unknown>();
    if (page.length > 0) {
      const premier = page[0]!.orderId;
      const dernier = page[page.length - 1]!.orderId;
      for (const p of MARQUES_DU_CARNET) {
        // `\u0000` sorts before any other character: the end bound keeps the
        // last order's mark and nothing of an id that merely extends it.
        const range = await this.state.storage.list({ start: `${p}${premier}`, end: `${p}${dernier}\u0000` });
        for (const [k, v] of range) marques.set(k, v);
      }
      // The messages, `{prefix}{orderId}:{fact}`: the `:` breaks storage order
      // between an id and one that extends it (`a-b:` sorts before `a:`), so
      // the end bound is the highest `{orderId};` of the page — `;` follows `:`.
      const fin = page.reduce((max, r) => {
        const borne = `${PROGRESS_OUTBOX_PREFIX}${r.orderId};`;
        return borne > max ? borne : max;
      }, '');
      for (const [k, v] of await this.state.storage.list({ start: `${PROGRESS_OUTBOX_PREFIX}${premier}`, end: fin })) marques.set(k, v);
    }
    const now = Date.now();
    const orders = page.map((r) => ligneDuCarnet(r, marques, now));
    return Response.json(lus.size > taille ? { ok: true, orders, next: page[page.length - 1]!.orderId } : { ok: true, orders });
  }

  /** CROISSANCE-1 — point-read these keys, in batches the platform accepts. */
  private async lireParCles(cles: readonly string[]): Promise<Map<string, unknown>> {
    const out = new Map<string, unknown>();
    for (let i = 0; i < cles.length; i += STORAGE_BATCH_MAX) {
      for (const [k, v] of await this.state.storage.get<unknown>(cles.slice(i, i + STORAGE_BATCH_MAX))) out.set(k, v);
    }
    return out;
  }

  /** A supplier's one place: its row under the current name, else the row an older release wrote. */
  private async placeDe(supplierId: string): Promise<RetenueRecord | undefined> {
    const lus = await this.state.storage.get<RetenueRecord>([`${PLACE_PREFIX}${supplierId}`, `${ANCIENNE_PLACE_PREFIX}${supplierId}`]);
    return lus.get(`${PLACE_PREFIX}${supplierId}`) ?? lus.get(`${ANCIENNE_PLACE_PREFIX}${supplierId}`);
  }

  /**
   * ETIQUETTE-FOURNISSEUR-1 — the labels, rebuilt once per start of this object
   * to match the order rows exactly: every resolved order gets its label, and a
   * label with no matching order goes. One read of the book per start (each
   * deploy, rollback or wake after idle) — where every refresh used to read it.
   * The flag is set last, so a rebuild that dies half-way runs again.
   */
  private async etiquettesPretes(): Promise<void> {
    if (this.etiquettesVerifiees) return;
    const voulues = new Set<string>();
    for (const r of (await this.state.storage.list<PaidOrderRecord>({ prefix: ORDER_PREFIX })).values()) {
      if (r.supplierResolved && typeof r.supplierId === 'string' && r.supplierId !== '') voulues.add(etiquetteDe(r.supplierId, r.orderId));
    }
    const presentes = new Set((await this.state.storage.list({ prefix: ETIQUETTE_PREFIX })).keys());
    const aPoser = [...voulues].filter((k) => !presentes.has(k));
    const aOter = [...presentes].filter((k) => !voulues.has(k));
    for (let i = 0; i < aPoser.length; i += STORAGE_BATCH_MAX) {
      await this.state.storage.put(Object.fromEntries(aPoser.slice(i, i + STORAGE_BATCH_MAX).map((k) => [k, 1])));
    }
    for (let i = 0; i < aOter.length; i += STORAGE_BATCH_MAX) await this.state.storage.delete(aOter.slice(i, i + STORAGE_BATCH_MAX));
    this.etiquettesVerifiees = true;
  }

  /** His order ids, from his labels alone — in orderId order, as the whole-book list gave them. */
  private async commandesDe(supplierId: string): Promise<string[]> {
    await this.etiquettesPretes();
    const prefixe = etiquettesDe(supplierId);
    return [...(await this.state.storage.list({ prefix: prefixe })).keys()].map((k) => k.slice(prefixe.length));
  }

  /**
   * PHOTO-PROVISOIRE-1 — the photo a « prêt » would store, or null when the
   * act cannot store one: a code that opens nothing, a confirmation that is
   * not canon, an order not his or refused, one already ready (a replay was
   * claimed when it was first stored) or a photo media never minted. Reads
   * only, and each null is a refusal `/ready` gives on the same reads.
   */
  private async photoDuPret(envelope: Record<string, unknown> | null): Promise<string | null> {
    const resolved = await this.resolveCode(envelope?.['code']);
    const parsed = PackageReadinessConfirmationSchema.safeParse(envelope?.['confirmation']);
    if (resolved === null || !parsed.success) return null;
    const { orderId, photoRef } = parsed.data;
    const owned = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
    if (owned === undefined || !owned.supplierResolved || owned.supplierId !== resolved.supplierId) return null;
    if ((await this.state.storage.get(`${REFUS_PREFIX}${orderId}`)) !== undefined) return null;
    if ((await this.state.storage.get(`${READY_PREFIX}${orderId}`)) !== undefined) return null;
    return OPAQUE_MEDIA_REF.test(photoRef.ref) && photoRef.mimeType.startsWith('image/') ? photoRef.ref : null;
  }

  private async resolveCode(presented: unknown): Promise<SupplierCodeRecord | null> {
    if (typeof presented !== 'string' || presented === '') return null;
    const record = await this.state.storage.get<SupplierCodeRecord>(`${CODEHASH_PREFIX}${await sha256Hex(codeCanonique(presented))}`);
    return record ?? null;
  }

  async fetch(request: Request): Promise<Response> {
    if (estRestauration(request)) return repondreRestauration(request, this.state);
    const { pathname } = new URL(request.url);

    /** REGISTER, FIRST-WINS. A replay answers `duplicate` with the ORIGINAL
     *  record untouched — byte-for-byte the semantics the emitter's
     *  at-least-once delivery is counting on. */
    if (request.method === 'POST' && pathname === '/register') {
      const record = (await request.json().catch(() => null)) as PaidOrderRecord | null;
      if (record === null || typeof record.orderId !== 'string' || record.orderId === '') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const key = `${ORDER_PREFIX}${record.orderId}`;
      const existing = await this.state.storage.get<PaidOrderRecord>(key);
      if (existing !== undefined) {
        return Response.json({ ok: true, status: 'duplicate' });
      }
      const attribuee = record.supplierResolved && typeof record.supplierId === 'string' && record.supplierId !== '';
      const sonnerie = attribuee ? await this.sonnerieAPoser(record.supplierId, record.orderId) : undefined;
      // ETIQUETTE-FOURNISSEUR-1 — the order and its supplier's label land
      // together, and with them the ring it asks for (SONNERIE-1).
      await this.state.storage.put({
        [key]: record,
        ...(attribuee ? { [etiquetteDe(record.supplierId, record.orderId)]: 1 } : {}),
        ...(sonnerie !== undefined ? { [`${SONNER_PREFIX}${record.supplierId}`]: sonnerie } : {}),
      });
      if (sonnerie !== undefined) {
        const deja = await this.state.storage.getAlarm().catch(() => null);
        if (deja === null || deja > sonnerie.du) await this.state.storage.setAlarm(sonnerie.du).catch(rearmEchoue(record.orderId));
      }
      return Response.json({ ok: true, status: 'registered' });
    }

    /** STOCK-VENDU-1b — the refusal intake's INTERNAL join: which product a
     *  registered order sold. The row this book's own register wrote; 404 is
     *  the honest « never saw that order », which the intake answers 200 on
     *  (nothing to move — a wedge would park the wire forever). */
    if (request.method === 'POST' && pathname === '/order-of') {
      const body = (await request.json().catch(() => null)) as { orderId?: unknown } | null;
      const orderId = body?.orderId;
      if (typeof orderId !== 'string' || orderId === '') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (order === undefined) return Response.json({ ok: false, reason: 'unknown_order' }, { status: 404 });
      return Response.json({ ok: true, productVersionId: order.productVersionId });
    }

    /**
     * STOCK-VRAI-1 (AUDIT-B+2 F-03) — INTERNAL: his orders of ONE product whose
     * parcel is still in his hands — no handover, no refusal (his or the
     * founder's cancellation), no refusal at pickup, no delivery, no return.
     * The stock count subtracts them: they left the counter at payment and
     * leave the shelf only at pickup. Read through his labels, like `/mine`.
     */
    if (request.method === 'POST' && pathname === '/attente-ramassage') {
      const body = (await request.json().catch(() => null)) as { supplierId?: unknown; productVersionId?: unknown } | null;
      const supplierId = body?.supplierId;
      const pv = body?.productVersionId;
      if (typeof supplierId !== 'string' || supplierId === '' || typeof pv !== 'string' || pv === '') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const ids = await this.commandesDe(supplierId);
      const lus = await this.lireParCles(ids.map((id) => `${ORDER_PREFIX}${id}`));
      const siennes = ids.filter((id) => {
        const r = lus.get(`${ORDER_PREFIX}${id}`) as PaidOrderRecord | undefined;
        return r !== undefined && r.supplierResolved && r.supplierId === supplierId && r.productVersionId === pv;
      });
      const sorties = [HANDOVER_PREFIX, REFUS_PREFIX, PICKUP_REFUS_PREFIX, LIVRAISON_PREFIX, RETOUR_PREFIX, PORTE_REFUS_PREFIX];
      const marques = await this.lireParCles(siennes.flatMap((id) => sorties.map((p) => `${p}${id}`).concat(rayonDe(id))));
      return Response.json({
        ok: true,
        orderIds: siennes.filter(
          (id) =>
            !sorties.some((p) => marques.has(`${p}${id}`)) ||
            // RETOUR-RAYON-1 (verifier MINOR) — back in his hands, so in what he
            // counts, but not yet back on the counter: taken off like a waiting
            // parcel, or the credit landing after the count adds it twice. The
            // offer stops counting it the moment its `rendu-` is written.
            (marques.get(rayonDe(id)) as { status?: string } | undefined)?.status === 'pending',
        ),
      });
    }

    /**
     * INTERNAL — his orders of ONE product that are not finished (see
     * `commandeFinie`). The delete of a product asks this first: a paid order
     * still needs its product after payment — the stock count, a refused
     * unit's return to sale. Read through his labels, like `/mine`.
     */
    if (request.method === 'POST' && pathname === '/commandes-ouvertes') {
      const body = (await request.json().catch(() => null)) as { supplierId?: unknown; productVersionId?: unknown } | null;
      const supplierId = body?.supplierId;
      const pv = body?.productVersionId;
      if (typeof supplierId !== 'string' || supplierId === '' || typeof pv !== 'string' || pv === '') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const ids = await this.commandesDe(supplierId);
      const lus = await this.lireParCles(ids.map((id) => `${ORDER_PREFIX}${id}`));
      const siennes = ids.filter((id) => {
        const r = lus.get(`${ORDER_PREFIX}${id}`) as PaidOrderRecord | undefined;
        return r !== undefined && r.supplierResolved && r.supplierId === supplierId && r.productVersionId === pv;
      });
      const fins = [REFUS_PREFIX, PICKUP_REFUS_PREFIX, LIVRAISON_PREFIX, RETOUR_PREFIX, PERDU_PREFIX];
      const marques = await this.lireParCles(siennes.flatMap((id) => fins.map((p) => `${p}${id}`).concat(rayonDe(id))));
      return Response.json({ ok: true, orderIds: siennes.filter((id) => !commandeFinie(marques, id)) });
    }

    /**
     * MESSAGES-SHOP-ECHELLE — HIS ALERTS: every message still waiting past the
     * hour, each entry exactly its order's board line plus the order, and the
     * founder's own cancel named. Read from the waiting list (the pointers)
     * and only the rows they name: the book keeps every delivered message for
     * ever, and a read that walked it would grow with every sale. The router
     * gates it behind his key, like the board read below.
     *
     * ECRAN-ARRETE-1 — and the suppliers' pages that stopped, the last one
     * first, each with the name and the number he wrote on that supplier's card.
     */
    if (request.method === 'GET' && pathname === '/retards') {
      // A message an older build set aside has no pointer until this
      // release's walk files it again: read before the first wake, the list
      // would miss what his board line already names. The walk then tries it.
      if (await this.refilerUneFois()) await this.state.storage.setAlarm(Date.now()).catch(rearmEchoue(undefined));
      const now = Date.now();
      const faits = new Map<string, { to: 'shop-plus' | 'sera'; nom: string }>(MESSAGES_DU_CARNET.map(([fait, to, nom]) => [fait, { to, nom }]));
      const cles = [...(await this.state.storage.list({ prefix: PROGRESS_PENDING_PREFIX })).keys()]
        .map((p) => PROGRESS_OUTBOX_PREFIX + p.slice(PROGRESS_PENDING_PREFIX.length))
        .filter((k) => faits.has(k.slice(k.lastIndexOf(':') + 1)));
      const retards: ({ orderId: string } & NonNullable<ReturnType<typeof messageEnRetard>>)[] = [];
      for (const [k, m] of await this.lireParCles(cles)) {
        const { to, nom } = faits.get(k.slice(k.lastIndexOf(':') + 1))!;
        const ligne = messageEnRetard(m as OutboxRow, to, nom, now);
        if (ligne !== null) retards.push({ orderId: commandeDeLaCle(k), ...ligne });
      }
      retards.sort((a, b) => (a.since === b.since ? (a.orderId < b.orderId ? -1 : 1) : a.since < b.since ? -1 : 1));
      const listes = retards.slice(0, RETARDS_MAX);
      const refus = await this.lireParCles(listes.map((e) => `${REFUS_PREFIX}${e.orderId}`));
      const ecrans = [...(await this.state.storage.list<EcranArreteRecord>({ prefix: ECRAN_PREFIX }))]
        .map(([k, ecran]) => ({ supplierId: k.slice(ECRAN_PREFIX.length), ...ecran }))
        .sort((a, b) => (a.dernier < b.dernier ? 1 : -1));
      const cartes = await this.lireParCles(ecrans.map((e) => `${SUPPLIERCONTACT_PREFIX}${e.supplierId}`));
      return Response.json({
        retards: listes.map((e) =>
          (refus.get(`${REFUS_PREFIX}${e.orderId}`) as RefusRecord | undefined)?.par === 'fondateur' ? { ...e, refusPar: 'fondateur' as const } : e),
        total: retards.length,
        ecrans: ecrans.map((e) => {
          const carte = cartes.get(`${SUPPLIERCONTACT_PREFIX}${e.supplierId}`) as SupplierContactRecord | undefined;
          return { ...e, nom: carte?.name ?? '', telephone: carte?.phone ?? '' };
        }),
      });
    }

    /**
     * ECRAN-ARRETE-1 — « J'ai vu », for one supplier's page. He names the stop
     * he read: one that came after it stays, for he has not seen it. Nothing
     * left to take away is what he asked for.
     */
    if (request.method === 'POST' && pathname === '/ecran-arrete/vu') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      const dernier = body?.['dernier'];
      if (typeof supplierId !== 'string' || supplierId === '' || typeof dernier !== 'string' || Object.keys(body ?? {}).length !== 2) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const cle = `${ECRAN_PREFIX}${supplierId}`;
      const ecran = await this.state.storage.get<EcranArreteRecord>(cle);
      if (ecran !== undefined && ecran.dernier !== dernier) return Response.json({ ok: false, reason: 'autre_arret' }, { status: 409 });
      await this.state.storage.delete(cle);
      return Response.json({ ok: true });
    }

    /** THE OPS READ — every paid order, supplier ids included. The ROUTER
     *  gates this behind FULFILLMENT_OPS_SECRET — the founder's OWN credential
     *  (his console's login), never the intake secret Shop+ holds to deliver.
     *  Unbounded at pilot scale on purpose (the same reasoning as the offer
     *  store's list: a cursor today is speculative flexibility, an obligation
     *  forever). */
    if (request.method === 'GET' && pathname === '/orders') {
      const q = new URL(request.url).searchParams;
      if (q.has('limit')) return this.pageDuCarnet(q.get('limit')!, q.get('cursor'));
      const entries = await this.state.storage.list<PaidOrderRecord>({ prefix: ORDER_PREFIX });
      // REMBOURSABLE-1 (AUDIT-B+2 F-61) — the book's OWN road marks are here
      // too (handover, delivery, return, pickup refusal). His Commandes tab
      // used to learn « en route », « livrée » and « revenue » only from other
      // Workers' reads, and a failed read filed a finished order back under
      // « Prêt à livrer » with « Créer la course » on it.
      const marques = new Map<string, unknown>();
      for (const p of [...MARQUES_DU_CARNET, PROGRESS_OUTBOX_PREFIX]) {
        for (const [k, v] of await this.state.storage.list({ prefix: p })) marques.set(k, v);
      }
      const now = Date.now();
      const orders = [...entries.values()]
        .sort((a, b) => (a.paidAt < b.paidAt ? 1 : -1))
        .map((r) => ligneDuCarnet(r, marques, now));
      return Response.json({ ok: true, orders });
    }

    /** THE FOUNDER MINTS a personal code (ops-key-gated at the router). ONE
     *  active code per supplier: re-mint atomically replaces — the previous
     *  code dies at that instant, which is also revocation-by-rotation.
     *
     *  ⚠ FOUNDER RULING (2026-08-09): « make it so that i can tap and see
     *  again the code of a supplier already generated. » The plaintext is now
     *  KEPT on the founder-side pointer record so `/code/reveal` can show it
     *  back — a deliberate trade: these are supplier door codes (never money,
     *  never one of the four custody secrets), they live only behind his
     *  FULFILLMENT_OPS_SECRET, and the VERIFICATION path still matches on the
     *  hash alone. The supplier-facing allowlists (`/codes`, `/mine`, every
     *  order read) still never carry it. */
    if (request.method === 'POST' && pathname === '/code/mint') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const cles = body !== null && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : [];
      const admission = cles.length === 2 && cles.includes('nom') && cles.includes('commandId');
      if (cles.length !== 1 && !admission) return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });

      /**
       * FOUNDER CHOICE (batch 21) — HE ADMITS A SUPPLIER BY NAME; THE BOOK GIVES
       * THE NUMBER. `{nom}` alone: the next number after the highest ever
       * given — the count, and every `F-<digits>` row still here, cut ones
       * included — so no number is ever given twice. The name goes on his
       * contact card only (his address book, behind his key); it is never a
       * key, a code row, or a byte of what leaves for Séra. A refused request
       * spends no number.
       */
      if (cles[0] === 'nom' || admission) {
        const nom = typeof body?.['nom'] === 'string' ? body['nom'].trim() : '';
        if (nom === '' || nom.length > 120) return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
        const commandId = body?.['commandId'];
        if (admission && (typeof commandId !== 'string' || commandId.trim() === '')) {
          return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
        }
        const marque = admission ? `${ADMISSION_PREFIX}${commandId as string}` : null;
        if (marque !== null) {
          const deja = await this.state.storage.get<{ supplierId: string }>(marque);
          if (deja !== undefined) {
            // The same tap again: the first admission, as the book holds it now —
            // its number, its live code and the name on its card, whatever name
            // this retry carries.
            const lus = await this.state.storage.get<unknown>([`${SUPPLIERCODE_PREFIX}${deja.supplierId}`, `${SUPPLIERCONTACT_PREFIX}${deja.supplierId}`]);
            const row = lus.get(`${SUPPLIERCODE_PREFIX}${deja.supplierId}`) as { code?: string; mintedAt?: string; revokedAt?: string } | undefined;
            const carte = lus.get(`${SUPPLIERCONTACT_PREFIX}${deja.supplierId}`) as SupplierContactRecord | undefined;
            // Cut or erased since: there is no code to hand over, and none is invented.
            if (row?.code === undefined || row.revokedAt !== undefined) {
              return Response.json({ ok: false, reason: 'admission_changee' }, { status: 409 });
            }
            return Response.json({ ok: true, code: row.code, supplierId: deja.supplierId, mintedAt: row.mintedAt ?? '', nom: carte?.name ?? '' });
          }
        }
        let plusHaut = (await this.state.storage.get<number>(SUPPLIER_NUMBER_KEY)) ?? 0;
        for (const key of (await this.state.storage.list({ prefix: SUPPLIERCODE_PREFIX })).keys()) {
          // Fifteen digits at most, so the count stays an exact integer; ids
          // written before numbers (« supplier-… ») are not counted at all.
          const m = /^F-(\d{1,15})$/.exec(key.slice(SUPPLIERCODE_PREFIX.length));
          if (m !== null) plusHaut = Math.max(plusHaut, Number(m[1]));
        }
        const numero = plusHaut + 1;
        const supplierId = `F-${String(numero).padStart(4, '0')}`;
        const code = mintSupplierCode();
        const hash = await sha256Hex(code);
        const mintedAt = new Date().toISOString();
        await this.state.storage.put({
          [`${CODEHASH_PREFIX}${hash}`]: { supplierId, mintedAt } satisfies SupplierCodeRecord,
          [`${SUPPLIERCODE_PREFIX}${supplierId}`]: { hash, mintedAt, code },
          [`${SUPPLIERCONTACT_PREFIX}${supplierId}`]: { supplierId, name: nom, phone: '' } satisfies SupplierContactRecord,
          [SUPPLIER_NUMBER_KEY]: numero,
          ...(marque !== null ? { [marque]: { supplierId } } : {}),
        });
        return Response.json({ ok: true, code, supplierId, mintedAt, nom });
      }

      // « Changer son code » / « Redonner un code »: a number already given.
      const supplierId = body?.['supplierId'];
      if (cles[0] !== 'supplierId' || typeof supplierId !== 'string' || supplierId === '') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      // The number travels to Séra: the canon's shape, judged on the value AS
      // SENT. Nothing is trimmed here — « F-0012 » with a space is not « F-0012 ».
      if (!SupplierRefSchema.safeParse(supplierId).success) {
        return Response.json({ ok: false, reason: 'supplier_ref_shape' }, { status: 400 });
      }
      const previous = await this.state.storage.get<{ hash?: string }>(`${SUPPLIERCODE_PREFIX}${supplierId}`);
      // Only a number this book gave (a live row or a cut one) gets a code: a
      // typed number nobody was given gets nothing.
      if (previous === undefined) return Response.json({ ok: false, reason: 'inconnu' }, { status: 404 });
      const code = mintSupplierCode();
      const hash = await sha256Hex(code);
      const mintedAt = new Date().toISOString();
      // `hash` is absent on a TOMBSTONE (a revoked supplier) — deleting by an
      // undefined key would throw, and there is nothing to delete anyway. The
      // phones the old code opened fall silent with it (SONNERIE-1).
      await this.state.storage.delete([...(previous.hash !== undefined ? [`${CODEHASH_PREFIX}${previous.hash}`] : []), ...lignesSonnerie(supplierId)]);
      // The new row carries NO `revokedAt`: minting is what lifts a tombstone,
      // which is exactly what makes « redonner un code » put him back.
      await this.state.storage.put({
        [`${CODEHASH_PREFIX}${hash}`]: { supplierId, mintedAt } satisfies SupplierCodeRecord,
        [`${SUPPLIERCODE_PREFIX}${supplierId}`]: { hash, mintedAt, code },
      });
      return Response.json({ ok: true, code, supplierId, mintedAt });
    }

    /** The founder REREADS a code he already gave (same door as the mint —
     *  his ops credential at the router). A code minted before the 2026-08-09
     *  ruling exists only as a hash and answers `code_anterieur` — the honest
     *  refusal; the screen then offers a re-mint instead of pretending. */
    if (request.method === 'POST' && pathname === '/code/reveal') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      if (typeof supplierId !== 'string' || supplierId === '' || Object.keys(body ?? {}).length !== 1) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const pointer = await this.state.storage.get<{ mintedAt?: string; code?: string; revokedAt?: string }>(
        `${SUPPLIERCODE_PREFIX}${supplierId}`,
      );
      // A TOMBSTONE HAS NO CODE TO REREAD, and it must say so with the honest
      // absence — not `code_anterieur`, which would claim « a code exists, it
      // simply cannot be shown » about a supplier whose code was destroyed.
      if (pointer === undefined || pointer.revokedAt !== undefined) {
        return Response.json({ ok: false, reason: 'no_code' }, { status: 404 });
      }
      if (pointer.code === undefined) {
        return Response.json({ ok: false, reason: 'code_anterieur' }, { status: 409 });
      }
      return Response.json({ ok: true, code: pointer.code, supplierId, mintedAt: pointer.mintedAt ?? '' });
    }

    /** CONSOLE-3 — THE CODE INVENTORY (ops read; the router gates it behind
     *  the founder's own credential). Answers « who currently holds a door? »
     *  — one row per active code, `{supplierId, mintedAt}` as an explicit
     *  ALLOWLIST: the stored `hash` NEVER leaves this object, the same law
     *  the /mine allowlist follows. Closes the mint footgun's blind half:
     *  before this list existed, a typo'd supplierId minted a working code
     *  for a phantom and nothing could ever show it. */
    if (request.method === 'GET' && pathname === '/codes') {
      const entries = await this.state.storage.list<{ mintedAt?: string; code?: string; revokedAt?: string }>({
        prefix: SUPPLIERCODE_PREFIX,
      });
      /**
       * REMBOURSABLE-1 (AUDIT-B+2 F-02) — HOW MANY PAID ORDERS EACH SUPPLIER
       * STILL HAS OPEN, so « Couper l'accès » is never blind to them: cutting
       * a supplier closes his own refusal door, and a buyer waiting on him then
       * depends on the founder's « Annuler et rembourser ». Open = not refused
       * or cancelled, not delivered, not returned, not refused at pickup. A
       * count only — never an order id, never a buyer detail.
       */
      const ouvertes = await this.compterOuvertes();
      // VERIFIE-VU-1 — read as the one-order limit reads it: what his screen
      // marks is what the rule does, a mistyped number included.
      const verifies = new Set(parseAttestedSuppliers(this.env?.VERIFIED_SUPPLIERS));
      const codes = [...entries.entries()]
        .map(([key, v]) => ({
          supplierId: key.slice(SUPPLIERCODE_PREFIX.length),
          // A TOMBSTONE keeps the mint time it had, so « depuis quand » stays
          // true; a row with none answers its own revocation time rather than a
          // fabricated date (loi: never a number nobody measured).
          mintedAt: v.mintedAt ?? v.revokedAt ?? '',
          // RETRAIT-ACCÈS — the row survives a revoke, MARKED. Every consumer
          // must decide what to do with it: the console shows him with a way
          // back, the Produits chip row drops him.
          ...(v.revokedAt === undefined ? {} : { revokedAt: v.revokedAt }),
          // The allowlist HOLDS — never the code, never the hash. `revelable`
          // only says whether « Voir le code » can answer (2026-08-09 ruling):
          // false for codes minted before the plaintext was kept.
          revelable: v.code !== undefined,
          commandesOuvertes: ouvertes.get(key.slice(SUPPLIERCODE_PREFIX.length)) ?? 0,
          verifie: verifies.has(key.slice(SUPPLIERCODE_PREFIX.length)),
        }))
        .sort((a, b) => (a.supplierId < b.supplierId ? -1 : 1));
      return Response.json({ ok: true, codes });
    }

    /**
     * ═══ RB-1 — THE FOUNDER'S OWN CONTACT CARD PER SUPPLIER (name + phone) ═══
     *
     * FOUNDER DECISION (2026-08-08, « Yes »): the system stores NO supplier
     * phone anywhere by design — the supply pipeline actively STRIPS
     * phone-like data before anything buyer-facing (projection.ts's
     * IDENTITY_LEAK scan). The Commandes tab needs a real « Appeler » button
     * and a supplier name « very noticeably visible » (his words), and neither
     * exists in any book: the code registry knows only `supplierId`.
     *
     * So this is a FOUNDER-ENTERED card, founder-read: it lives behind
     * FULFILLMENT_OPS_SECRET at the router on BOTH verbs, it is never merged
     * into any supplier- or buyer-facing projection, and the strip-scan above
     * keeps guarding the path where a phone could actually leak. Last write
     * wins — it is his own address book, not an audit log.
     */
    if (request.method === 'POST' && pathname === '/supplier-contact') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      const name = body?.['name'];
      const phone = body?.['phone'];
      if (
        typeof supplierId !== 'string' || supplierId === '' || supplierId.length > 191 ||
        typeof name !== 'string' || name.trim() === '' || name.length > 120 ||
        typeof phone !== 'string' || phone.length > 32 ||
        Object.keys(body ?? {}).length !== 3
      ) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      // A card belongs to a supplier this book knows (a row, cut off or not):
      // a card with no row is a phone number no erase could ever reach.
      if ((await this.state.storage.get(`${SUPPLIERCODE_PREFIX}${supplierId}`)) === undefined) {
        return Response.json({ ok: false, reason: 'inconnu' }, { status: 409 });
      }
      // Phone may be '' — a name without a number is a valid card (the call
      // button then shows its honest « numéro non renseigné » state).
      const cle = `${SUPPLIERCONTACT_PREFIX}${supplierId}`;
      const lieu = (await this.state.storage.get<SupplierContactRecord>(cle))?.lieu;
      await this.state.storage.put(cle, {
        supplierId,
        name: name.trim(),
        phone: phone.trim(),
        ...(lieu !== undefined ? { lieu } : {}),
      } satisfies SupplierContactRecord);
      return Response.json({ ok: true, status: 'saved' });
    }
    /**
     * LIEU-BOUTIQUE-1 (founder, 2026-12-24, « Yes, before the first customer »)
     * — the shop's place on that same card: his console copies it onto each
     * course, and the rider reads it at Séra. Its own act, never a field of the
     * card's save: a page opened before he changed the number would write the
     * old number back with the place. Same key, same erase, and like the card
     * it is on no supplier's or buyer's page.
     */
    if (request.method === 'POST' && pathname === '/supplier-lieu') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      const lieu = lireLieu(body?.['lieu']);
      if (typeof supplierId !== 'string' || supplierId === '' || supplierId.length > 191 || lieu === null || Object.keys(body ?? {}).length !== 2) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const cle = `${SUPPLIERCONTACT_PREFIX}${supplierId}`;
      const carte = await this.state.storage.get<SupplierContactRecord>(cle);
      if (carte === undefined) return Response.json({ ok: false, reason: 'inconnu' }, { status: 409 });
      await this.state.storage.put(cle, { ...carte, lieu } satisfies SupplierContactRecord);
      return Response.json({ ok: true, status: 'saved' });
    }
    if (request.method === 'GET' && pathname === '/supplier-contacts') {
      const entries = await this.state.storage.list<SupplierContactRecord>({ prefix: SUPPLIERCONTACT_PREFIX });
      const contacts = [...entries.values()].sort((a, b) => (a.supplierId < b.supplierId ? -1 : 1));
      return Response.json({ ok: true, contacts });
    }

    /**
     * ═══ RB-1 — THE READINESS EVIDENCE, TO THE FOUNDER ALONE, PER ORDER ═══
     *
     * The `/orders` list deliberately never carries the evidence (its comment:
     * « the evidence (photoRef, challenge) never leaves this object through
     * the list ») — a list is a broadcast. This is the opposite shape: ONE
     * order, named by id, behind the founder's ops key, answering with the
     * photo the supplier attached to « Produit prêt » and the confirmed
     * terms. The CHALLENGE still never leaves: it is a secret of the
     * readiness ritual (B+I-06), not part of what proof looks like on a
     * screen. Evidence SUPPORTS the founder's dispatch decision — it releases
     * nothing by itself (Ten Laws #3).
     */
    if (request.method === 'GET' && pathname === '/evidence') {
      const orderId = new URL(request.url).searchParams.get('orderId') ?? '';
      if (orderId === '') return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (order === undefined) return Response.json({ ok: false, reason: 'unknown_order' }, { status: 404 });
      const ready = await this.state.storage.get<ReadinessRecord>(`${READY_PREFIX}${orderId}`);
      if (ready === undefined) return Response.json({ ok: false, reason: 'not_ready' }, { status: 404 });
      return Response.json({
        ok: true,
        orderId,
        readyAt: ready.confirmedAt,
        photoRef: ready.confirmation.photoRef,
        qty: ready.confirmation.qty,
        variant: ready.confirmation.variant,
        availableConfirmed: ready.confirmation.availableConfirmed,
      });
    }

    /** REVOKE — the founder cuts a supplier off. Idempotent: revoking a
     *  supplier with no code answers honestly rather than erroring. */
    if (request.method === 'POST' && pathname === '/code/revoke') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      if (typeof supplierId !== 'string' || supplierId === '' || Object.keys(body ?? {}).length !== 1) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const existing = await this.state.storage.get<{ hash?: string; mintedAt?: string; revokedAt?: string }>(
        `${SUPPLIERCODE_PREFIX}${supplierId}`,
      );
      if (existing === undefined || existing.revokedAt !== undefined) {
        return Response.json({ ok: true, status: 'no_code' });
      }
      /**
       * ⚠ THE CODE DIES; THE SUPPLIER DOES NOT (founder, 2026-08-11: « on
       * fournisseurs the supplier's name and everything is gone, there is no
       * way to remint code under the same supplier again »).
       *
       * The hash row is DESTROYED — that is the whole security act, and it is
       * unchanged: `resolveCode` reads only `codehash:`, so the code he was
       * given stops opening anything the moment this returns. What is kept is a
       * TOMBSTONE at the supplier row: no hash, no plaintext, just « this
       * supplier existed and his access was cut, then ». It exists so the
       * console can still show him — marked — with a way back. Erasing the row
       * made the reversal true on the wire and impossible on the screen: he
       * would have had to remember and retype an id like
       * `supplier-aicha-002` with nothing on screen to read it from.
       *
       * EVERY GATE MUST READ THE TOMBSTONE AS « NOT KNOWN »: `/known` below
       * (which decides whether an offer may be listed FOR him) and the
       * `/codes` roster both check `revokedAt`. A tombstone that read as an
       * active code would silently reopen the door this act just shut.
       */
      await this.state.storage.delete([...(existing.hash !== undefined ? [`${CODEHASH_PREFIX}${existing.hash}`] : []), ...lignesSonnerie(supplierId)]);
      await this.state.storage.put(`${SUPPLIERCODE_PREFIX}${supplierId}`, {
        ...(existing.mintedAt === undefined ? {} : { mintedAt: existing.mintedAt }),
        revokedAt: new Date().toISOString(),
      });
      return Response.json({ ok: true, status: 'revoked' });
    }

    /**
     * PURGE-FOURNISSEUR — ERASE THE SUPPLIER ROW ITSELF, tombstone included.
     * Idempotent: erasing someone already gone is an honest `absent`.
     *
     * ⚠ THIS IS THE LAST STEP OF A LARGER ACT and must never be called alone —
     * the composition root (`effacerFournisseur`) checks his credential, that
     * the supplier is ALREADY cut off, and that he has NO paid orders, then
     * purges the catalogue, and only then erases this row. Erasing the row
     * first would leave a catalogue nobody could attribute.
     *
     * A HASH ROW SHOULD NOT EXIST HERE (a cut-off supplier's was destroyed at
     * revoke) — but it is deleted defensively anyway: the one thing this act
     * may never leave behind is a code that still opens a door.
     */
    if (request.method === 'POST' && pathname === '/code/effacer') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      if (typeof supplierId !== 'string' || supplierId === '' || Object.keys(body ?? {}).length !== 1) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const existing = await this.state.storage.get<{ hash?: string }>(`${SUPPLIERCODE_PREFIX}${supplierId}`);
      if (existing === undefined) {
        // A card an older release left with no row behind it is still his
        // number: it goes too.
        const carte = `${SUPPLIERCONTACT_PREFIX}${supplierId}`;
        if ((await this.state.storage.get(carte)) === undefined) return Response.json({ ok: true, status: 'absent' });
        await this.state.storage.delete(carte);
        return Response.json({ ok: true, status: 'carte_effacee' });
      }
      await this.state.storage.delete([...(existing.hash !== undefined ? [`${CODEHASH_PREFIX}${existing.hash}`] : []), ...lignesSonnerie(supplierId)]);
      // His contact card (name + phone) goes in the SAME delete as his row: one
      // write, so the console can never keep his number for a supplier who is gone.
      await this.state.storage.delete([`${SUPPLIERCODE_PREFIX}${supplierId}`, `${SUPPLIERCONTACT_PREFIX}${supplierId}`, `${ECRAN_PREFIX}${supplierId}`]);
      return Response.json({ ok: true, status: 'efface' });
    }

    /** PURGE-FOURNISSEUR — the two facts the erase guard turns on, answered
     *  together so the composition root asks once: is he CUT OFF already, and
     *  does he have any PAID ORDER. Money history is what makes a supplier
     *  un-erasable — an order book naming a product nobody can describe is a
     *  ledger with a hole in it. */
    if (request.method === 'POST' && pathname === '/supplier/effacable') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      if (typeof supplierId !== 'string' || supplierId === '') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const row = await this.state.storage.get<{ revokedAt?: string }>(`${SUPPLIERCODE_PREFIX}${supplierId}`);
      // ETIQUETTE-FOURNISSEUR-1 — his labels, not the whole book (an unresolved
      // order carries no supplier id, so it never counted here either).
      const aDesCommandes = (await this.commandesDe(supplierId)).length > 0;
      return Response.json({
        ok: true,
        connu: row !== undefined,
        coupe: row?.revokedAt !== undefined,
        aDesCommandes,
        // A card with no row (left by an older release): the erase still takes it.
        carte: row === undefined && (await this.state.storage.get(`${SUPPLIERCONTACT_PREFIX}${supplierId}`)) !== undefined,
      });
    }

    /** LISTER-POUR-1a' — IS THIS A SUPPLIER THE FOUNDER KNOWS? Internal, like
     *  `/resolve`; the composition root asks before an offer CREATE may name a
     *  supplierId. « Known » means CURRENTLY HOLDS AN ACTIVE CODE — the same
     *  registry CONSOLE-3 lists, so the console and this gate can never
     *  disagree about who exists. Revocation therefore also closes NEW
     *  listings for that supplier (existing offers untouched) until a
     *  re-mint: « cut them off » cuts the pen that writes FOR them too. */
    if (request.method === 'POST' && pathname === '/known') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      if (typeof supplierId !== 'string' || supplierId === '') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      // A TOMBSTONE IS NOT A DOOR (RETRAIT-ACCÈS): the row survives a revoke so
      // the console can offer a way back, but « known » gates whether an offer
      // may be listed FOR this supplier — and a cut-off supplier may not be.
      const row = await this.state.storage.get<{ revokedAt?: string }>(`${SUPPLIERCODE_PREFIX}${supplierId}`);
      return Response.json({ ok: true, known: row !== undefined && row.revokedAt === undefined });
    }

    /**
     * LISTER-POUR-VOUS — THE FOUNDER'S OWN NUMBER, opened by his first listing
     * for himself. It was written before Boutik+ gave numbers, and the mint
     * refuses a number the book never gave: on a book that does not hold it (a
     * fresh start) no act of his could create it, and « Vous » was refused for
     * ever. Internal, like `/known`, and answers the same: his key ran at the
     * composition root. It takes no input, so it can open no other number.
     *
     * His code comes with the row, like every admission: his own sales are
     * accepted and made ready on his supplier page, and « Voir le code » shows
     * it. A cut row is left as it is: only « Redonner un code » lifts a cut.
     * It opens before the listing itself is judged; one refused after that
     * leaves him his row and his code, which the next one uses.
     */
    if (request.method === 'POST' && pathname === '/code/sien') {
      const cle = `${SUPPLIERCODE_PREFIX}${FOUNDER_001_SUPPLIER_ID}`;
      // Made before the read: with nothing awaited between the read and the
      // write, two listings at once cannot each leave him a code.
      const code = mintSupplierCode();
      const hash = await sha256Hex(code);
      const row = await this.state.storage.get<{ revokedAt?: string }>(cle);
      if (row === undefined) {
        const mintedAt = new Date().toISOString();
        await this.state.storage.put({
          [`${CODEHASH_PREFIX}${hash}`]: { supplierId: FOUNDER_001_SUPPLIER_ID, mintedAt } satisfies SupplierCodeRecord,
          [cle]: { hash, mintedAt, code },
        });
      }
      return Response.json({ ok: true, known: row?.revokedAt === undefined });
    }

    /** LISTER-POUR-1a — WHO IS BEHIND THIS CODE, and nothing else. An
     *  INTERNAL door: only the composition root calls it (the public route
     *  is `GET /offers/mine`), so the answer carries the derived identity
     *  alone — no orders, no code bytes, no mintedAt. Same uniform null as
     *  every other code lookup: a miss, a non-string and a revoked code are
     *  indistinguishable upstream. */
    if (request.method === 'POST' && pathname === '/resolve') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const resolved = await this.resolveCode(body?.['code']);
      if (resolved === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      return Response.json({ ok: true, supplierId: resolved.supplierId });
    }

    /**
     * SONNERIE-1 — THE SUPPLIER'S PHONES. The supplier says yes on their own
     * phone, under their code: the page reads the key, the browser gives an
     * address made with it, and the book keeps that address until the supplier
     * stops it, the code dies or the phone's maker says it is gone. No door
     * ever answers it: whoever holds a phone's address can try to ring it.
     */
    if (request.method === 'POST' && ['/sonnerie/cle', '/sonnerie', '/sonnerie/arreter'].includes(pathname)) {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const resolved = await this.resolveCode(body?.['code']);
      if (body === null || resolved === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      const { publique } = await this.cleSonnerie();
      if (pathname === '/sonnerie/cle') return Response.json({ ok: true, cle: publique });

      const arret = pathname === '/sonnerie/arreter';
      if (Object.keys(body).length !== (arret ? 2 : 3) || (!arret && typeof body['cle'] !== 'string')) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const lue = lireAdresse(body['endpoint']);
      if ('refus' in lue) return Response.json({ ok: false, reason: lue.refus }, { status: 400 });
      // A phone rings only for the key it subscribed with: told the present one, it subscribes again.
      if (!arret && body['cle'] !== publique) return Response.json({ ok: false, reason: 'cle_changee', cle: publique }, { status: 409 });
      const codeHash = await sha256Hex(codeCanonique(body['code'] as string));
      const autres = (await this.telephonesDe(resolved.supplierId)).filter((a) => a !== lue.adresse);
      // Never one pushed out in silence: the seventh phone is told, and one stopped makes room.
      if (!arret && autres.length >= TELEPHONES_MAX) return Response.json({ ok: false, reason: 'trop_de_telephones' }, { status: 409 });
      await this.garderTelephones(resolved.supplierId, codeHash, arret ? autres : [...autres, lue.adresse]);
      return Response.json({ ok: true });
    }

    /** ECRAN-ARRETE-1 — the supplier's page stopped, and says so under their code. */
    if (request.method === 'POST' && pathname === '/ecran-arrete') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const resolved = await this.resolveCode(body?.['code']);
      if (body === null || resolved === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      const { erreur, ou } = body;
      if (
        Object.keys(body).length !== 3 || typeof erreur !== 'string' || !NOM_ERREUR.test(erreur) ||
        !Array.isArray(ou) || ou.length > PLACES_MAX || !ou.every((p) => typeof p === 'string' && PLACE_DU_CODE.test(p))
      ) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const cle = `${ECRAN_PREFIX}${resolved.supplierId}`;
      const avant = await this.state.storage.get<EcranArreteRecord>(cle);
      await this.state.storage.put(cle, { fois: (avant?.fois ?? 0) + 1, dernier: new Date().toISOString(), erreur, ou } satisfies EcranArreteRecord);
      return Response.json({ ok: true });
    }

    /** THE SUPPLIER'S OWN LIST — the code is the identity; only that
     *  supplier's orders leave, each as an explicit ALLOWLIST of fields
     *  (never a record spread): the founder's relance log and the neighbours'
     *  orders are not theirs to see. */
    if (request.method === 'POST' && pathname === '/mine') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const resolved = await this.resolveCode(body?.['code']);
      if (resolved === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      const apres = lireCurseur(body?.['cursor']);
      if (apres === null) return Response.json({ ok: false, reason: 'malformed', param: 'cursor' }, { status: 400 });
      // ETIQUETTE-FOURNISSEUR-1 — his orders through his labels, point-read in
      // label order (the whole-book list's orderId order); every record is
      // still checked to be his before a field of it leaves.
      const ids = await this.commandesDe(resolved.supplierId);
      const lus = await this.lireParCles(ids.map((id) => `${ORDER_PREFIX}${id}`));
      const siennes = ids
        .map((id) => lus.get(`${ORDER_PREFIX}${id}`) as PaidOrderRecord | undefined)
        .filter((r): r is PaidOrderRecord => r !== undefined && r.supplierResolved && r.supplierId === resolved.supplierId);
      // CROISSANCE-1 (AUDIT-B+2 F-04) — HIS orders' marks only, point-read.
      // Seven whole-prefix lists used to read every mark on the platform, every
      // minute, for every supplier with the page open. The marks, as before:
      // his acceptance and readiness · BOUTIK-SUIVI his confirmed handover and
      // Séra's delivery as Shop+ relayed it · RETOUR-VIVANT-1 his confirmed
      // return code · REMBOURSEMENT-2 his refusal (or, REMBOURSABLE-1, the
      // founder's cancellation) · REMBOURSABLE-1 (F-08) the rider's refusal
      // at pickup. One map serves every lookup below: its keys carry the prefix.
      const marques = await this.lireParCles(
        siennes.flatMap((r) =>
          [ACCEPT_PREFIX, READY_PREFIX, HANDOVER_PREFIX, LIVRAISON_PREFIX, RETOUR_PREFIX, REFUS_PREFIX, PICKUP_REFUS_PREFIX, PORTE_REFUS_PREFIX, PERDU_PREFIX]
            .map((p) => `${p}${r.orderId}`)
            // RETOUR-RAYON-1 — and where his refused unit stands on its way back to sale.
            .concat(rayonDe(r.orderId)),
        ),
      );
      const accepts = marques as Map<string, FulfillmentAcceptanceRecord>;
      const readies = marques as Map<string, ReadinessRecord>;
      const handovers = marques as Map<string, HandoverRecord>;
      const livraisons = marques as Map<string, LivraisonRecord>;
      const retours = marques as Map<string, RetourRecord>;
      const refus = marques as Map<string, RefusRecord>;
      const pickups = marques as Map<string, PickupRefusRecord>;
      const orders = siennes
        .sort(plusRecente)
        .map((r) => {
          const accepted = accepts.get(`${ACCEPT_PREFIX}${r.orderId}`);
          const ready = readies.get(`${READY_PREFIX}${r.orderId}`);
          const handed = handovers.get(`${HANDOVER_PREFIX}${r.orderId}`);
          const livree = livraisons.get(`${LIVRAISON_PREFIX}${r.orderId}`);
          const retour = retours.get(`${RETOUR_PREFIX}${r.orderId}`);
          const refusee = refus.get(`${REFUS_PREFIX}${r.orderId}`);
          const pickup = pickups.get(`${PICKUP_REFUS_PREFIX}${r.orderId}`);
          const porte = marques.get(`${PORTE_REFUS_PREFIX}${r.orderId}`) as PorteRefusRecord | undefined;
          const perdu = marques.get(`${PERDU_PREFIX}${r.orderId}`) as PerduRecord | undefined;
          // RETOUR-RAYON-1 — only for a unit that goes back: waiting for his
          // return code, on its way back to the counter, or back on sale. A row
          // parked because nothing could go back says nothing.
          const rayon = (marques.get(rayonDe(r.orderId)) as { status?: string } | undefined)?.status;
          const remise =
            porte?.remettre !== true || livree !== undefined ? undefined
              : rayon === undefined ? (retour === undefined ? ('au_retour' as const) : undefined)
                : rayon === 'pending' ? ('en_cours' as const)
                  : rayon === 'delivered' ? ('faite' as const)
                    : undefined;
          return {
            orderId: r.orderId,
            productName: r.productName,
            productVersionId: r.productVersionId,
            offerVersion: r.offerVersion,
            paymentMode: r.paymentMode,
            paidAt: r.paidAt,
            // FOURNISSEUR-VRAI-1 (AUDIT-B+2 F-26) — the buyer's zone NEVER
            // rides to his phone: the founder took it off his screen on
            // 2026-09-02, and her whereabouts go to the delivery organiser and
            // nowhere else. The KEY stays, EMPTY, for one reason (verifier
            // MAJOR 3): a supplier tab opened before the new page runs the old
            // reader, which drops any row without a `zoneTo` string — his list
            // would read « aucune commande » while paid orders wait, until he
            // reloads. An empty string carries nothing and keeps that tab
            // honest. The key goes once no old page can still be open.
            zoneTo: '',
            sellerBasePrice: r.sellerBasePrice,
            // COLIS-FOURNISSEUR-1 — which of HIS orders travel in one colis.
            ...(r.colis !== undefined ? { colis: r.colis } : {}),
            // Founder choice 4 — HIS lost order carries Séra's instant ALONE on his
            // own read. A page older than this mark reads no mark it knows and
            // leaves the row out; with his handover mark beside it, that page
            // would file a lost parcel under « en route ». The book keeps every mark.
            ...(perdu !== undefined
              ? { fulfillment: { lostAt: perdu.lostAt } }
              : accepted !== undefined || ready !== undefined || handed !== undefined || livree !== undefined || retour !== undefined || refusee !== undefined || pickup !== undefined || porte !== undefined
              ? {
                  fulfillment: {
                    ...(accepted !== undefined ? { acceptedAt: accepted.acceptedAt } : {}),
                    ...(ready !== undefined ? { readyAt: ready.confirmedAt } : {}),
                    ...(handed !== undefined ? { handedOverAt: handed.handedOverAt } : {}),
                    ...(livree !== undefined ? { deliveredAt: livree.deliveredAt } : {}),
                    ...(retour !== undefined ? { returnedAt: retour.returnedAt } : {}),
                    ...(pickup !== undefined ? { pickupRefusedAt: pickup.pickupRefusedAt } : {}),
                    ...(refusee !== undefined ? { refusedAt: refusee.refusedAt } : {}),
                    ...(refusee?.par === 'fondateur' ? { refusPar: 'fondateur' as const } : {}),
                    ...(porte !== undefined ? { refuseePorteAt: porte.refuseePorteAt } : {}),
                    ...(remise !== undefined ? { remiseEnVente: remise } : {}),
                  },
                }
              : {}),
          };
        });
      return Response.json({ ok: true, ...pageDeSesCommandes(orders, (id) => commandeFinie(marques, id), apres) });
    }

    /** B6.1 thin — the supplier ACCEPTS, locking the terms readiness must
     *  repeat. First-wins (a second accept answers `already_accepted`, terms
     *  untouched). THE CODE IS THE IDENTITY (1b-i): supplierId is DERIVED
     *  from the presented code, never claimed by the body. An unknown order
     *  and another supplier's order answer the SAME refusal — never an
     *  oracle for who supplies what. */
    if (request.method === 'POST' && pathname === '/accept') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const resolved = await this.resolveCode(body?.['code']);
      if (resolved === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      const orderId = body?.['orderId'];
      if (typeof orderId !== 'string' || orderId === '' || Object.keys(body ?? {}).length !== 2) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const supplierId = resolved.supplierId;
      const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (order === undefined || !order.supplierResolved || order.supplierId !== supplierId) {
        return Response.json({ ok: false, reason: 'not_yours_or_unknown' }, { status: 404 });
      }
      // REMBOURSEMENT-2 — a refused order is over: nothing more is accepted on it.
      if ((await this.state.storage.get(`${REFUS_PREFIX}${orderId}`)) !== undefined) {
        return Response.json({ ok: false, reason: 'refusee' }, { status: 409 });
      }
      const key = `${ACCEPT_PREFIX}${orderId}`;
      const existing = await this.state.storage.get<FulfillmentAcceptanceRecord>(key);
      if (existing !== undefined) {
        // VERIFIER B1 — RE-ASSERTING THE ACT REPAIRS A LOST FACT. The first
        // cut returned here without re-entering `enqueueProgress`, while that
        // method's own catch claimed « both call sites are idempotent and
        // re-enter here ». They did not, so ONE transient storage blip during
        // enqueue lost the fact FOREVER: the supplier's act stayed durable,
        // Shop+ never learned, and her follow-up sat at « payée » with no
        // error anywhere. Re-entering is free — the outbox row is first-wins.
        if (!(await this.ecrireAvecMessages(orderId, 'storefront', {}, [['accepted', existing.acceptedAt]]))) return pasSauve();
        return Response.json({ ok: true, status: 'already_accepted', acceptedAt: existing.acceptedAt });
      }
      const acceptance: FulfillmentAcceptanceRecord = {
        orderId,
        supplierId,
        // Safest defaults, flagged in the header: the wire carries neither.
        variant: order.productVersionId,
        qty: 1,
        acceptedAt: new Date().toISOString(),
      };
      // READINESS-RETURN-1 — the fact travels home, written in the SAME put
      // as the acceptance: nothing is announced that this object has not
      // recorded, and nothing recorded lacks its message. First-wins above
      // means a repeat accept never re-announces.
      if (!(await this.ecrireAvecMessages(orderId, 'storefront', { [key]: acceptance }, [['accepted', acceptance.acceptedAt]]))) return pasSauve();
      return Response.json({ ok: true, status: 'accepted', acceptedAt: acceptance.acceptedAt });
    }

    /**
     * REMBOURSEMENT-2 — THE SUPPLIER REFUSES A PAID ORDER (B6.1 « Accept/reject »;
     * the Execution Contract's « supplier accepted but cannot fulfill »). Until
     * he confirms « prêt » only: after that the parcel is on Séra's road and
     * the rider's pickup check is the refusal. Identity from the code, the
     * same uniform refusal for another supplier's order. First-wins; the fact
     * travels to Shop+ (`fulfillment.rejected.v1`), which refunds the buyer
     * every franc. No Séra task is ever admitted: readiness never comes.
     */
    if (request.method === 'POST' && pathname === '/refuse') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const resolved = await this.resolveCode(body?.['code']);
      if (resolved === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      const orderId = body?.['orderId'];
      if (typeof orderId !== 'string' || orderId === '' || Object.keys(body ?? {}).length !== 2) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (order === undefined || !order.supplierResolved || order.supplierId !== resolved.supplierId) {
        return Response.json({ ok: false, reason: 'not_yours_or_unknown' }, { status: 404 });
      }
      const key = `${REFUS_PREFIX}${orderId}`;
      const existing = await this.state.storage.get<RefusRecord>(key);
      if (existing !== undefined) {
        // Re-asserting the act repairs a lost fact (the accept route's B1 law).
        if (!(await this.ecrireAvecMessages(orderId, 'storefront', {}, [['rejected', existing.refusedAt]]))) return pasSauve();
        return Response.json({ ok: true, status: 'already_refused', refusedAt: existing.refusedAt });
      }
      if ((await this.state.storage.get(`${READY_PREFIX}${orderId}`)) !== undefined) {
        return Response.json({ ok: false, reason: 'already_ready' }, { status: 409 });
      }
      const refus: RefusRecord = { orderId, supplierId: resolved.supplierId, refusedAt: new Date().toISOString() };
      // The refusal is the buyer's refund road: kept only with its message.
      if (!(await this.ecrireAvecMessages(orderId, 'storefront', { [key]: refus }, [['rejected', refus.refusedAt]]))) return pasSauve();
      return Response.json({ ok: true, status: 'refused', refusedAt: refus.refusedAt });
    }

    /**
     * « LE COURSIER NE REVIENT PAS » — HIS act, sent only after Séra annulled
     * the first rider's stall check (its own door answered `annule`, and the
     * course has a fresh pickup code). The handover this book wrote on the
     * supplier's confirmed code is cleared for every article of the parcel, so
     * his card is « prête » again with the box for the next rider's code. Only
     * the handover mark goes: no stock, no money, no other mark.
     *
     * Refused by name: an order this book does not know; a parcel whose every
     * article ended at the stall (his refusal or the founder's cancel, the
     * rider's refusal at pickup) — one that ended alone keeps its marks and
     * its mates go on; a parcel already past the stall (delivered, refused at
     * the buyer's door, returned) — it did leave his hands. Nothing left to
     * clear answers the same `ok`, naming no article.
     */
    if (request.method === 'POST' && pathname === '/order/coursier-absent') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const orderId = body?.['orderId'];
      if (typeof orderId !== 'string' || orderId === '' || orderId.length > 256 || Object.keys(body ?? {}).length !== 1) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (order === undefined) return Response.json({ ok: false, reason: 'unknown_order' }, { status: 404 });
      // The same parcel the stall check handed over (see `/ramassage/verify`).
      const membres = order.supplierResolved ? await this.membresDuColis(order, order.supplierId) : [orderId];
      // An article that ended at the stall keeps its marks; the parcel's others go on.
      const fins = await this.lireParCles(membres.flatMap((id) => [`${REFUS_PREFIX}${id}`, `${PICKUP_REFUS_PREFIX}${id}`]));
      const vivants = membres.filter((id) => !fins.has(`${REFUS_PREFIX}${id}`) && !fins.has(`${PICKUP_REFUS_PREFIX}${id}`));
      if (vivants.length === 0) return Response.json({ ok: false, reason: 'commande_finie' }, { status: 409 });
      const route = [LIVRAISON_PREFIX, PORTE_REFUS_PREFIX, RETOUR_PREFIX];
      const parti = await this.lireParCles(vivants.flatMap((id) => route.map((p) => `${p}${id}`)));
      if (parti.size > 0) return Response.json({ ok: false, reason: 'past_stall' }, { status: 409 });
      const remises = await this.lireParCles(vivants.map((id) => `${HANDOVER_PREFIX}${id}`));
      const effaces = vivants.filter((id) => remises.has(`${HANDOVER_PREFIX}${id}`));
      if (effaces.length > 0) await this.state.storage.delete(effaces.map((id) => `${HANDOVER_PREFIX}${id}`));
      return Response.json({ ok: true, orderIds: effaces });
    }

    /**
     * FOUNDER CHOICE 1 (batch 21) — ONE OPEN ORDER AT A TIME FOR A SUPPLIER HE
     * HAS NOT CHECKED YET, behind his switch (his key, at the router). Off
     * until he turns it on; off means no limit at all. Only orders are
     * counted — no money amount is involved anywhere.
     */
    if (pathname === '/limite-provisoire' && request.method === 'GET') {
      const r = await this.state.storage.get<{ actif?: boolean }>(LIMITE_PROVISOIRE_KEY);
      return Response.json({ ok: true, actif: r?.actif === true });
    }
    if (pathname === '/limite-provisoire' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const cles = body !== null && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : [];
      if (cles.length !== 1 || typeof body?.['actif'] !== 'boolean') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const actif = body['actif'];
      const at = new Date().toISOString();
      await this.state.storage.put(LIMITE_PROVISOIRE_KEY, { actif, at });
      return Response.json({ ok: true, actif, at });
    }
    /**
     * The hold door asks here BEFORE a unit is set aside for a supplier he has
     * not checked. Open = one of his paid orders still on its road, or a unit
     * set aside for an order not paid yet and not expired. Any open order
     * other than this one refuses; this order's own retry never counts
     * against it. Decided inside this one object, so two asks at the same
     * moment are answered one after the other.
     */
    if (request.method === 'POST' && pathname === '/limite-provisoire/retenir') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      const orderId = body?.['orderId'];
      const reservationId = body?.['reservationId'];
      const expiresAt = body?.['expiresAt'];
      if (
        typeof supplierId !== 'string' || supplierId === '' || typeof orderId !== 'string' || orderId === '' ||
        typeof reservationId !== 'string' || reservationId === '' || typeof expiresAt !== 'string' || Number.isNaN(Date.parse(expiresAt))
      ) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      if ((await this.state.storage.get<{ actif?: boolean }>(LIMITE_PROVISOIRE_KEY))?.actif !== true) {
        return Response.json({ ok: true, status: 'libre' });
      }
      const siennes = await this.commandesDe(supplierId);
      const fins = [REFUS_PREFIX, PICKUP_REFUS_PREFIX, LIVRAISON_PREFIX, RETOUR_PREFIX, PERDU_PREFIX];
      const marques = await this.lireParCles(siennes.flatMap((id) => [...fins.map((p) => `${p}${id}`), rayonDe(id)]));
      const refus = (): Response => Response.json({ ok: false, reason: 'one_open_order' }, { status: 409 });
      if (siennes.some((id) => id !== orderId && !commandeFinie(marques, id))) return refus();
      const place = await this.placeDe(supplierId);
      const vive = place !== undefined && Date.parse(place.expiresAt) > Date.now() ? place : undefined;
      // A set-aside unit whose order is paid is counted by its order above, never twice.
      if (vive !== undefined && vive.orderId !== orderId && !siennes.includes(vive.orderId)) return refus();
      // The same order asking again keeps the id its hold has at the counter
      // until the counter says it moved (`/suivre`): a retry the counter
      // refuses must not leave the place under an id no hold carries.
      if (vive?.orderId === orderId) return Response.json({ ok: true, status: 'deja', reservationId: vive.reservationId });
      await this.state.storage.put(`${PLACE_PREFIX}${supplierId}`, { orderId, reservationId, expiresAt } satisfies RetenueRecord);
      await this.state.storage.delete(`${ANCIENNE_PLACE_PREFIX}${supplierId}`);
      return Response.json({ ok: true, status: 'pose' });
    }
    /** The counter moved this order's hold from `de` to `vers` (the same order under a new id): the place follows it, and only from that id. */
    if (request.method === 'POST' && pathname === '/limite-provisoire/suivre') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      const de = body?.['de'];
      const vers = body?.['vers'];
      const expiresAt = body?.['expiresAt'];
      if (
        typeof supplierId !== 'string' || supplierId === '' || typeof de !== 'string' || de === '' ||
        typeof vers !== 'string' || vers === '' || typeof expiresAt !== 'string' || Number.isNaN(Date.parse(expiresAt))
      ) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const place = await this.placeDe(supplierId);
      if (place?.reservationId === de && de !== vers) {
        await this.state.storage.put(`${PLACE_PREFIX}${supplierId}`, { orderId: place.orderId, reservationId: vers, expiresAt } satisfies RetenueRecord);
        await this.state.storage.delete(`${ANCIENNE_PLACE_PREFIX}${supplierId}`);
      }
      return Response.json({ ok: true });
    }
    /** The unit is given back, or the counter refused it: that order no longer holds the supplier's one place. */
    if (request.method === 'POST' && pathname === '/limite-provisoire/rendre') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const supplierId = body?.['supplierId'];
      const reservationId = body?.['reservationId'];
      if (typeof supplierId !== 'string' || supplierId === '' || typeof reservationId !== 'string' || reservationId === '') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      // Only the id the place is held under frees it; an id the counter already moved on from frees nothing.
      const lus = await this.state.storage.get<RetenueRecord>([`${PLACE_PREFIX}${supplierId}`, `${ANCIENNE_PLACE_PREFIX}${supplierId}`]);
      const rendues = [...lus].filter(([, r]) => r.reservationId === reservationId).map(([k]) => k);
      if (rendues.length > 0) await this.state.storage.delete(rendues);
      return Response.json({ ok: true });
    }

    /**
     * REMBOURSABLE-1 (AUDIT-B+2 F-02) — « ANNULER ET REMBOURSER », the
     * founder's own cancellation of a paid order (his ops key, checked at the
     * router). B6.1: « timeout → refund saga »; B+I-13: « No seller-caused
     * refund or logistics loss may delay the buyer's refund ». Until now her
     * money waited on the supplier's tap, and once his access was cut there
     * was no designed road at all.
     *
     * THE SAME ROW AND THE SAME FACT as his refusal, so Shop+'s refund road
     * does not change: a refusal row, marked `par: 'fondateur'` so both
     * screens say who did it, and the canon `fulfillment.rejected.v1` through
     * the never-parked outbox. Until the supplier hands the colis to a rider
     * (founder choice 3, batch 21 — before it was until « prêt »); from that
     * handover on it is on Séra's road. It needs no supplier: an order whose
     * product this book could not attribute is exactly the one only he can
     * refund.
     *
     * The automatic timer (B6.1's clock) is NOT here: whether the ratified
     * 120 minutes refunds on its own, and on which clock, is his ruling.
     */
    if (request.method === 'POST' && pathname === '/order/annuler') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const orderId = body?.['orderId'];
      if (typeof orderId !== 'string' || orderId === '' || orderId.length > 256 || Object.keys(body ?? {}).length !== 1) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (order === undefined) return Response.json({ ok: false, reason: 'unknown_order' }, { status: 404 });
      const key = `${REFUS_PREFIX}${orderId}`;
      const existing = await this.state.storage.get<RefusRecord>(key);
      if (existing !== undefined) {
        // Already refunding (his earlier tap, or the supplier's own refusal):
        // re-asserting repairs a lost fact and announces nothing new.
        if (!(await this.ecrireAvecMessages(orderId, 'storefront', {}, [['rejected', existing.refusedAt]]))) return pasSauve();
        return Response.json({ ok: true, status: 'already_refused', refusedAt: existing.refusedAt });
      }
      // Batch 21 choice 3: after « prêt » too, until the supplier hands the
      // parcel to a rider at his stall. From that handover on it is on Séra's
      // road, and « Le coursier ne revient pas » is the way back. One article
      // of a parcel of several takes the same road: it stays at the stall
      // (the stall check below refuses it), and the rest of the parcel goes.
      const route = [HANDOVER_PREFIX, PICKUP_REFUS_PREFIX, LIVRAISON_PREFIX, PORTE_REFUS_PREFIX, RETOUR_PREFIX];
      if ((await this.lireParCles(route.map((p) => `${p}${orderId}`))).size > 0) {
        return Response.json({ ok: false, reason: 'remis_au_coursier' }, { status: 409 });
      }
      if ((this.verificationsEnCours.get(orderId) ?? 0) > 0) {
        return Response.json({ ok: false, reason: 'verification_en_cours' }, { status: 409 });
      }
      // RAMASSAGE-INCERTAIN-1 (the founder's choice E) — a stall check on this
      // order got no answer, so the rider may have the parcel: Séra is asked
      // first. A « oui » or no answer refuses the cancel, nothing written.
      if ((await this.state.storage.get(`${INCERTAIN_PREFIX}${orderId}`)) !== undefined) {
        const perduesAvant = this.reponsesPerdues.get(orderId) ?? 0;
        const verdict = await this.etatDuRamassage(orderId);
        if (verdict === null) return Response.json({ ok: false, reason: 'ramassage_incertain' }, { status: 409 });
        if (verdict === 'confirme') {
          await this.remisAuCoursier(order, order.supplierId);
          return Response.json({ ok: false, reason: 'remis_au_coursier' }, { status: 409 });
        }
        // « Non », given before a check at the stall that lost its answer
        // while Séra was asked: that check's code may have been accepted after
        // it, so the « non » no longer says where the parcel is.
        if ((this.reponsesPerdues.get(orderId) ?? 0) !== perduesAvant) {
          return Response.json({ ok: false, reason: 'ramassage_incertain' }, { status: 409 });
        }
        // « Non ». The book took other acts while Séra was asked (another
        // cancel, a check that started or landed): decided again on what it
        // holds now, before anything is written.
        const entreTemps = await this.state.storage.get<RefusRecord>(key);
        if (entreTemps !== undefined) {
          if (!(await this.ecrireAvecMessages(orderId, 'storefront', {}, [['rejected', entreTemps.refusedAt]]))) return pasSauve();
          return Response.json({ ok: true, status: 'already_refused', refusedAt: entreTemps.refusedAt });
        }
        if ((await this.lireParCles(route.map((p) => `${p}${orderId}`))).size > 0) {
          return Response.json({ ok: false, reason: 'remis_au_coursier' }, { status: 409 });
        }
        if ((this.verificationsEnCours.get(orderId) ?? 0) > 0) {
          return Response.json({ ok: false, reason: 'verification_en_cours' }, { status: 409 });
        }
        await this.state.storage.delete(`${INCERTAIN_PREFIX}${orderId}`);
      }
      const refus: RefusRecord = { orderId, supplierId: order.supplierId, refusedAt: new Date().toISOString(), par: 'fondateur' };
      if (!(await this.ecrireAvecMessages(orderId, 'storefront', { [key]: refus }, [['rejected', refus.refusedAt]]))) return pasSauve();
      return Response.json({ ok: true, status: 'annulee', refusedAt: refus.refusedAt });
    }

    /**
     * RETOUR-RAYON-1 — THE BUYER REFUSED IT AT HER DOOR. Internal: only the
     * refused-course intake calls it, for every refusal but one at pickup.
     * First-wins. If HE already confirmed the return (Shop+'s relay retries on
     * its own clock, so the fact can land after the rider is back), the unit
     * goes back on sale now, in the same write; otherwise it waits for his
     * confirmation. A delivered order never goes back.
     */
    if (request.method === 'POST' && pathname === '/porte-refusee') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const orderId = body?.['orderId'];
      const at = body?.['at'];
      const remettre = body?.['remettre'];
      if (typeof orderId !== 'string' || orderId === '' || typeof remettre !== 'boolean') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      if ((await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`)) === undefined) {
        return Response.json({ ok: false, reason: 'unknown_order' }, { status: 404 });
      }
      const key = `${PORTE_REFUS_PREFIX}${orderId}`;
      const lus = await this.lireParCles([key, `${RETOUR_PREFIX}${orderId}`, `${LIVRAISON_PREFIX}${orderId}`, rayonDe(orderId)]);
      const existant = lus.get(key) as PorteRefusRecord | undefined;
      const refus: PorteRefusRecord = existant ?? {
        orderId,
        refuseePorteAt: typeof at === 'string' && at !== '' && !Number.isNaN(Date.parse(at)) ? at : new Date().toISOString(),
        remettre,
      };
      const retourne = lus.has(`${RETOUR_PREFIX}${orderId}`);
      const livree = lus.has(`${LIVRAISON_PREFIX}${orderId}`);
      const rendre = refus.remettre && retourne && !livree && !lus.has(rayonDe(orderId));
      const ecrire: Record<string, unknown> = {
        ...(existant === undefined ? { [key]: refus } : {}),
        ...(rendre ? FulfillmentDO.rangeeRayon(orderId) : {}),
      };
      if (Object.keys(ecrire).length > 0) await this.state.storage.put(ecrire);
      if (rendre) await this.state.storage.setAlarm(Date.now()).catch(rearmEchoue(orderId));
      const rayon = (lus.get(rayonDe(orderId)) as { status?: string } | undefined)?.status;
      return Response.json({
        ok: true,
        status: !refus.remettre || livree ? 'no_restock' : !retourne ? 'restock_on_return' : rayon === 'delivered' ? 'restocked' : 'restock_queued',
      });
    }

    /**
     * REMBOURSABLE-1 (AUDIT-B+2 F-08) — THE RIDER REFUSED THE COLIS AT PICKUP.
     * Internal: only the refused-course intake below calls it, once Séra's
     * canon fact names `rejection: 'pickup_refusal'`. First-wins, so a
     * redelivery never moves the instant a supplier already read. An
     * unreadable instant takes this Worker's clock rather than refusing the
     * fact — Shop+ retries any non-OK answer forever, and that would also hold
     * back every restock on the same wire.
     */
    if (request.method === 'POST' && pathname === '/pickup-refused') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const orderId = body?.['orderId'];
      const at = body?.['at'];
      if (typeof orderId !== 'string' || orderId === '') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      if ((await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`)) === undefined) {
        return Response.json({ ok: false, reason: 'unknown_order' }, { status: 404 });
      }
      const key = `${PICKUP_REFUS_PREFIX}${orderId}`;
      const existing = await this.state.storage.get<PickupRefusRecord>(key);
      if (existing !== undefined) {
        return Response.json({ ok: true, status: 'already_recorded', pickupRefusedAt: existing.pickupRefusedAt });
      }
      const pickupRefusedAt =
        typeof at === 'string' && at !== '' && !Number.isNaN(Date.parse(at)) ? at : new Date().toISOString();
      await this.state.storage.put(key, { orderId, pickupRefusedAt } satisfies PickupRefusRecord);
      return Response.json({ ok: true, status: 'recorded', pickupRefusedAt });
    }

    /**
     * RAMASSAGE — the supplier's half of the two-party pickup (founder,
     * 2026-08-09: « that screen should be on the supplier's console not
     * mine »). The coursier ARRIVES and SAYS the code his app shows; the
     * supplier types it here; Séra's logistics book judges it and this door
     * relays the VERDICT — never the expected code, which no Boutik+ store
     * ever holds. Identity is the personal code, ownership is proven on the
     * ORDER before Séra is asked anything, and the relay is SYNCHRONOUS —
     * unlike the readiness outbox, a verdict is useless later: the coursier
     * is standing at the stall now. No verdict is ever invented locally: an
     * unreachable Séra answers `sera_unreachable`, never « non confirmé ».
     */
    if (request.method === 'POST' && pathname === '/ramassage/verify') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const resolved = await this.resolveCode(body?.['code']);
      if (resolved === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      const orderId = body?.['orderId'];
      const dit = body?.['codeRamassage'];
      if (
        typeof orderId !== 'string' || orderId === '' ||
        typeof dit !== 'string' || dit.trim() === '' || dit.length > 32 ||
        Object.keys(body ?? {}).length !== 3
      ) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (order === undefined || !order.supplierResolved || order.supplierId !== resolved.supplierId) {
        return Response.json({ ok: false, reason: 'not_yours_or_unknown' }, { status: 404 });
      }
      // Batch 21 choice 3: a cancelled order is never handed to a rider, and
      // Séra is not even asked.
      if ((await this.state.storage.get(`${REFUS_PREFIX}${orderId}`)) !== undefined) {
        return Response.json({ ok: false, reason: 'refusee' }, { status: 409 });
      }
      const base = (this.env?.SERA_INTAKE_BASE ?? '').replace(/\/+$/, '');
      const secret = this.env?.SERA_INTAKE_SECRET ?? '';
      if (base === '' || secret === '') {
        return Response.json({ ok: false, reason: 'sera_unreachable' }, { status: 503 });
      }
      // Clockless and replay-safe: Séra's door consults no witness, so the
      // same (order, said-code) pair may share one command id forever.
      const norme = dit.toUpperCase().replace(/[^A-Z0-9]/g, '');
      // MESSAGES-PARTAGES — the canon ask, checked before it leaves: one Séra
      // would refuse is answered here exactly as Séra out of reach.
      const ask = { command_id: `cmd-boutik-ramassage-${orderId}-${norme}`, orderId, code: dit } satisfies CodeCheckAskV1;
      if (!CodeCheckAskV1Schema.safeParse(ask).success) {
        return Response.json({ ok: false, reason: 'sera_unreachable' }, { status: 503 });
      }
      // While Séra is asked, the founder's cancel of this parcel waits (see `verificationsEnCours`).
      const enVol = await this.membresDuColis(order, resolved.supplierId);
      // RAMASSAGE-INCERTAIN-1 — what a « oui » would take is marked unsure
      // before the ask leaves: an answer lost on the way back leaves the mark.
      const marques = await this.marquerIncertains(await this.partiraientAvec(order, resolved.supplierId));
      const perduesAvant = new Map(marques.map((id) => [id, this.reponsesPerdues.get(id) ?? 0]));
      for (const id of enVol) this.verificationsEnCours.set(id, (this.verificationsEnCours.get(id) ?? 0) + 1);
      try {
        let res: Response;
        try {
          res = await fetch(`${base}/intake/ramassage/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
            body: JSON.stringify(ask),
            signal: AbortSignal.timeout(SERA_VERIFY_TIMEOUT_MS),
          });
        } catch {
          await this.reponsePerdue(order, resolved.supplierId);
          return Response.json({ ok: false, reason: 'sera_unreachable' }, { status: 503 });
        }
        // An answer that does not fit the canon is no verdict at all, never a
        // guess at one: the supplier is told Séra could not be heard.
        const lu = CodeCheckAnswerV1Schema.safeParse(res.status === 200 ? await res.json().catch(() => null) : null);
        if (!lu.success) {
          await this.reponsePerdue(order, resolved.supplierId);
          return Response.json({ ok: false, reason: 'sera_unreachable' }, { status: 503 });
        }
        const verdict = lu.data.verdict;
        // BOUTIK-SUIVI — a CONFIRMED code is the colis leaving his hands, so the
        // row leaves « Mes commandes » for « En route ». Written only on Séra's
        // own verdict, first-wins (a second confirmation keeps the first clock —
        // the same law `/accept` follows), and never on `non_confirme`.
        if (verdict === 'confirme') {
          await this.remisAuCoursier(order, resolved.supplierId);
        } else {
          // RAMASSAGE-INCERTAIN-1 — a « non » answers THIS typing only: it lifts
          // the marks this check wrote, on articles no other check still waits
          // on and no other check lost its answer on since this one began. A
          // mark an unanswered check needs stays: its rider may have the parcel.
          const leves = marques.filter((id) =>
            this.verificationsEnCours.get(id) === 1 && (this.reponsesPerdues.get(id) ?? 0) === perduesAvant.get(id));
          if (leves.length > 0) await this.state.storage.delete(leves.map((id) => `${INCERTAIN_PREFIX}${id}`));
        }
        return Response.json({ ok: true, verdict });
      } finally {
        for (const id of enVol) {
          const n = (this.verificationsEnCours.get(id) ?? 1) - 1;
          if (n > 0) this.verificationsEnCours.set(id, n);
          else this.verificationsEnCours.delete(id);
        }
      }
    }

    /**
     * RETOUR-VIVANT-1 (Séra SE6.2, the supplier's half) — the ramassage
     * door's mirror image, byte for byte in its discipline: identity is the
     * personal code, ownership is proven on the ORDER before Séra is asked,
     * the relay is SYNCHRONOUS (the coursier is standing at the stall with
     * the refused colis), the expected code is never held here, and no
     * verdict is ever invented locally. A `confirme` is the supplier
     * ACCEPTING the colis back: Séra's book releases his own key onto the
     * rider's session, and custody moves on the rider's two-key act —
     * this row marks only what HE confirmed, for his own screens.
     */
    if (request.method === 'POST' && pathname === '/retour/verify') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const resolved = await this.resolveCode(body?.['code']);
      if (resolved === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      const orderId = body?.['orderId'];
      const dit = body?.['codeRetour'];
      if (
        typeof orderId !== 'string' || orderId === '' ||
        typeof dit !== 'string' || dit.trim() === '' || dit.length > 32 ||
        Object.keys(body ?? {}).length !== 3
      ) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (order === undefined || !order.supplierResolved || order.supplierId !== resolved.supplierId) {
        return Response.json({ ok: false, reason: 'not_yours_or_unknown' }, { status: 404 });
      }
      const base = (this.env?.SERA_INTAKE_BASE ?? '').replace(/\/+$/, '');
      const secret = this.env?.SERA_INTAKE_SECRET ?? '';
      if (base === '' || secret === '') {
        return Response.json({ ok: false, reason: 'sera_unreachable' }, { status: 503 });
      }
      // Clockless and replay-safe, the ramassage law: the same (order,
      // said-code) pair may share one command id forever.
      const norme = dit.toUpperCase().replace(/[^A-Z0-9]/g, '');
      // MESSAGES-PARTAGES — the canon ask, checked before it leaves: one Séra
      // would refuse is answered here exactly as Séra out of reach.
      const ask = { command_id: `cmd-boutik-retour-${orderId}-${norme}`, orderId, code: dit } satisfies CodeCheckAskV1;
      if (!CodeCheckAskV1Schema.safeParse(ask).success) {
        return Response.json({ ok: false, reason: 'sera_unreachable' }, { status: 503 });
      }
      let res: Response;
      try {
        res = await fetch(`${base}/intake/retour/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
          body: JSON.stringify(ask),
          signal: AbortSignal.timeout(SERA_RETOUR_TIMEOUT_MS),
        });
      } catch {
        return Response.json({ ok: false, reason: 'sera_unreachable' }, { status: 503 });
      }
      // An answer that does not fit the canon is no verdict at all, never a
      // guess at one: the supplier is told Séra could not be heard.
      const brut: unknown = res.status === 200 ? await res.json().catch(() => null) : null;
      // RETOUR-NOMMÉ-1 (canon 3.31.0) — Séra's « confirmé » names the orders
      // of the return bag his confirmation covers: Séra's book is the one
      // that knows what came back in the bag, so those are the orders read.
      const nomme = ReturnCheckAnswerV1Schema.safeParse(brut);
      let verdict: 'confirme' | 'non_confirme';
      let nommes: readonly string[];
      if (nomme.success) {
        verdict = nomme.data.verdict;
        nommes = nomme.data.verdict === 'confirme' ? nomme.data.orderIds : [];
      } else {
        // COMPATIBILITY READ, to remove once Séra sends the list everywhere:
        // the older answer `{ ok, verdict }` names no article, so its
        // « confirmé » covers only the order he typed the code on.
        const ancien = CodeCheckAnswerV1Schema.safeParse(brut);
        if (!ancien.success) {
          return Response.json({ ok: false, reason: 'sera_unreachable' }, { status: 503 });
        }
        verdict = ancien.data.verdict;
        nommes = [orderId];
      }
      // A CONFIRMED return code is the colis coming back into his hands, so
      // the row leaves « En route » for the archive. Written only on Séra's
      // own verdict, first-wins, never on `non_confirme`.
      if (verdict === 'confirme') {
        // COLIS-FOURNISSEUR-1 — ONE return bag per course. What comes back
        // with this confirmation is exactly what Séra named, kept to the
        // articles of HIS colis: an order Séra names that is not one of them
        // is never written here. A delivery that lands later still wins on
        // his screen (a delivered article reads « livré » whatever this row
        // says).
        const returnedAt = new Date().toISOString();
        const membres = await this.membresDuColis(order, resolved.supplierId);
        const rentres = nommes.filter((id) => membres.includes(id));
        const lus = await this.lireParCles(
          rentres.flatMap((id) => [LIVRAISON_PREFIX, RETOUR_PREFIX, PORTE_REFUS_PREFIX].map((p) => `${p}${id}`).concat(rayonDe(id))),
        );
        const ecrire: Record<string, unknown> = {};
        const aRearmer: string[] = [];
        for (const id of rentres) {
          const refus = lus.get(`${PORTE_REFUS_PREFIX}${id}`) as PorteRefusRecord | undefined;
          const livree = lus.has(`${LIVRAISON_PREFIX}${id}`);
          if (id !== orderId && livree) continue;
          if (!lus.has(`${RETOUR_PREFIX}${id}`)) ecrire[`${RETOUR_PREFIX}${id}`] = { orderId: id, returnedAt } satisfies RetourRecord;
          // RETOUR-RAYON-1 — HIS confirmation is what puts it back on sale:
          // refused at the door on a fault that sends the unit home, and never
          // delivered. In the SAME write as the return mark.
          if (refus?.remettre !== true || livree) continue;
          const rangee = lus.get(rayonDe(id)) as { status?: string } | undefined;
          if (rangee === undefined) Object.assign(ecrire, FulfillmentDO.rangeeRayon(id));
          else if (rangee.status === 'pending') aRearmer.push(pointeurDe(rayonDe(id)));
        }
        for (const p of aRearmer) ecrire[p] = 1;
        if (Object.keys(ecrire).length > 0) await this.state.storage.put(ecrire);
        if (Object.keys(ecrire).some((k) => k.endsWith(':rayon')) || aRearmer.length > 0) {
          await this.state.storage.setAlarm(Date.now()).catch(rearmEchoue(orderId));
        }
      }
      return Response.json({ ok: true, verdict });
    }

    /** B6.2 — issue the short-TTL sellerReadinessChallenge. CSPRNG mint; a
     *  re-issue REPLACES the previous (which then refuses by mismatch). Only
     *  an ACCEPTED order may hold a challenge (B+I-06 ordering). Identity
     *  derived from the code, as everywhere on this door. */
    if (request.method === 'POST' && pathname === '/ready/challenge') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const resolved = await this.resolveCode(body?.['code']);
      if (resolved === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      const orderId = body?.['orderId'];
      if (typeof orderId !== 'string' || orderId === '' || Object.keys(body ?? {}).length !== 2) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const order = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (order === undefined || !order.supplierResolved || order.supplierId !== resolved.supplierId) {
        return Response.json({ ok: false, reason: 'not_yours_or_unknown' }, { status: 404 });
      }
      const acceptance = await this.state.storage.get<FulfillmentAcceptanceRecord>(`${ACCEPT_PREFIX}${orderId}`);
      if (acceptance === undefined) {
        return Response.json({ ok: false, reason: 'not_accepted' }, { status: 409 });
      }
      if ((await this.state.storage.get<ReadinessRecord>(`${READY_PREFIX}${orderId}`)) !== undefined) {
        return Response.json({ ok: false, reason: 'already_ready' }, { status: 409 });
      }
      if ((await this.state.storage.get(`${REFUS_PREFIX}${orderId}`)) !== undefined) {
        return Response.json({ ok: false, reason: 'refusee' }, { status: 409 });
      }
      const issued: IssuedChallengeRecord = {
        challenge: `srch-${crypto.randomUUID()}`,
        expiresAt: new Date(Date.now() + this.readinessTtlMs()).toISOString(),
      };
      // CODE-COLIS-1 (founder ruling 2026-09-29, canon 3.26.0: « one code per
      // parcel ») — naming any article of HIS colis mints ONE challenge for the
      // bag: every article of it he accepted, did not refuse and has not yet
      // made ready carries it, so one act readies the parcel. Each article's
      // « prêt » still consumes its own copy; a single order is a bag of one.
      // The ready and refused skips are not visible at any door today (a ready
      // order's « prêt » answers from its readiness first, a refused one
      // `refusee`); they keep a consumed code consumed for the day correction
      // reopens a ready order.
      const copies: Record<string, IssuedChallengeRecord> = { [`${CHALLENGE_PREFIX}${orderId}`]: issued };
      for (const id of await this.membresDuColis(order, resolved.supplierId)) {
        if (id === orderId) continue;
        if ((await this.state.storage.get(`${ACCEPT_PREFIX}${id}`)) === undefined) continue;
        if ((await this.state.storage.get(`${READY_PREFIX}${id}`)) !== undefined) continue;
        if ((await this.state.storage.get(`${REFUS_PREFIX}${id}`)) !== undefined) continue;
        copies[`${CHALLENGE_PREFIX}${id}`] = issued;
      }
      await this.state.storage.put(copies);
      return Response.json({ ok: true, challenge: issued.challenge, expiresAt: issued.expiresAt });
    }

    /** B6.2 — « Produit prêt ». The canonical STRICT confirmation is the ONLY
     *  accepted shape (a buyerDropCode — or any foreign key — is a parse
     *  failure); the challenge must match, be unexpired and UNCONSUMED; the
     *  locked terms must be repeated exactly. Consumption and the readiness
     *  record land in ONE atomic batch. Reason names mirror the reference
     *  FulfillmentBook so the two implementations can never drift silently —
     *  save one, this door's own: `photo_not_uploaded` (PREUVE-PRETE-1). The
     *  reference models the canon shape; only this door sits beside a media
     *  service whose minted key it can recognise.
     *  ENVELOPE (1b-i): { code, confirmation } — the code authenticates and
     *  binds the supplier; the confirmation stays byte-for-byte the canon
     *  shape, strict-parsed on its own. */
    if (request.method === 'POST' && pathname === '/ready') {
      const envelope = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      // PHOTO-PROVISOIRE-1 — the photo is claimed (media forgets its
      // provisional mark) before the write that stores its ref. The claim is a
      // call out, which lets other acts on this book in while it runs: so it
      // comes first, and every check below decides the act after it.
      const aGarder = await this.photoDuPret(envelope);
      if (aGarder !== null && !(await garderLesPhotos(this.env?.MEDIA_PHOTO, [aGarder]))) return pasSauve();
      const resolved = await this.resolveCode(envelope?.['code']);
      if (resolved === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      const raw: unknown = envelope?.['confirmation'];
      const parsed = PackageReadinessConfirmationSchema.safeParse(raw);
      if (!parsed.success) {
        return Response.json({ ok: false, reason: 'not_canonical_or_foreign_secret' }, { status: 400 });
      }
      const confirmation = parsed.data;
      const orderId = confirmation.orderId;

      // OWNERSHIP BEFORE ANY STATE IS REVEALED: a valid code that is not THIS
      // order's supplier learns nothing — not even that the order is already
      // ready. Same uniform refusal as everywhere on this door.
      const owned = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (owned === undefined || !owned.supplierResolved || owned.supplierId !== resolved.supplierId) {
        return Response.json({ ok: false, reason: 'not_yours_or_unknown' }, { status: 404 });
      }
      if ((await this.state.storage.get(`${REFUS_PREFIX}${orderId}`)) !== undefined) {
        return Response.json({ ok: false, reason: 'refusee' }, { status: 409 });
      }

      const already = await this.state.storage.get<ReadinessRecord>(`${READY_PREFIX}${orderId}`);
      if (already !== undefined) {
        // A REPLAY of the confirmed act (same challenge) is absorbed — the
        // at-least-once law every write on this book follows. A DIFFERENT
        // confirmation against an already-ready order is refused: correction
        // is its own flow (reopenForCorrection), not a silent overwrite.
        if (already.confirmation.readinessChallenge === confirmation.readinessChallenge) {
          // VERIFIER B1 — same repair on the readiness side; pressed again, a
          // waiting message to Séra goes now.
          if (!(await this.ecrireAvecMessages(orderId, 'storefront+sera', {}, [['ready', already.confirmedAt], ['sera_ready', already.confirmedAt]]))) {
            return pasSauve();
          }
          return Response.json({ ok: true, status: 'already_ready', confirmedAt: already.confirmedAt });
        }
        return Response.json({ ok: false, reason: 'already_ready' }, { status: 409 });
      }
      // PREUVE-PRETE-1 (AUDIT-B+2 F-39) — canon's MediaRef takes any string,
      // so without this any text of any length and type reached Séra (which
      // opens dispatch on it) and the founder's evidence card. Only a key the
      // media Worker minted — its exact `media/<uuid v4>` — is a photo that
      // was uploaded. Checked after the replay branch so an act confirmed
      // before this rule is still absorbed, never re-judged.
      if (!OPAQUE_MEDIA_REF.test(confirmation.photoRef.ref) || !confirmation.photoRef.mimeType.startsWith('image/')) {
        return Response.json({ ok: false, reason: 'photo_not_uploaded' }, { status: 400 });
      }

      const acceptance = await this.state.storage.get<FulfillmentAcceptanceRecord>(`${ACCEPT_PREFIX}${orderId}`);
      if (acceptance === undefined) {
        return Response.json({ ok: false, reason: 'not_accepted' }, { status: 409 });
      }
      const issued = await this.state.storage.get<IssuedChallengeRecord>(`${CHALLENGE_PREFIX}${orderId}`);
      if (issued === undefined || issued.challenge !== confirmation.readinessChallenge) {
        return Response.json({ ok: false, reason: 'challenge_missing_or_mismatched' }, { status: 409 });
      }
      // HONESTLY-DEAD DEFENCE TODAY, stated not claimed (proven by mutation:
      // removing it stays green): consumption and readiness commit in ONE
      // atomic batch below, and the already-ready branch answers first, so
      // « consumed but not ready » cannot currently exist. It comes ALIVE the
      // day reopenForCorrection lands — correction clears readiness while the
      // consumed challenge remains, and THIS line is what forces the seller
      // to a fresh challenge instead of replaying old evidence (WO-2.6).
      if (issued.consumedAt !== undefined) {
        return Response.json({ ok: false, reason: 'challenge_already_used' }, { status: 409 });
      }
      const now = new Date().toISOString();
      if (now > issued.expiresAt) {
        return Response.json({ ok: false, reason: 'challenge_expired' }, { status: 409 });
      }
      if (confirmation.qty !== acceptance.qty || confirmation.variant !== acceptance.variant || !confirmation.availableConfirmed) {
        return Response.json({ ok: false, reason: 'locked_terms_mismatch' }, { status: 409 });
      }

      const ready: ReadinessRecord = { confirmation, confirmedAt: now };
      // READINESS-RETURN-1 — package-ready travels home, to Shop+ and to Séra,
      // in the SAME atomic batch as the consumption and the readiness: a
      // « prêt » not saved with its messages keeps nothing, its challenge
      // unused. The events carry the FACT and its instant only: the photo and
      // the challenge that proved it stay in this object (§5.4's four secrets
      // are not shareable, and Ten Laws #3 names readiness evidence explicitly).
      const sauve = await this.ecrireAvecMessages(
        orderId,
        'storefront+sera',
        {
          [`${CHALLENGE_PREFIX}${orderId}`]: { ...issued, consumedAt: now } satisfies IssuedChallengeRecord,
          [`${READY_PREFIX}${orderId}`]: ready,
        },
        [['ready', now], ['sera_ready', now]],
      );
      if (!sauve) return pasSauve();
      return Response.json({ ok: true, status: 'ready', confirmedAt: now });
    }

    /**
     * BOUTIK-SUIVI — the delivery, recorded. FIRST-WINS on the producer's own
     * instant, so an at-least-once redelivery never moves the date a supplier
     * already read. An order this book never registered is a 404 — the
     * composition above turns that into the producer's retry.
     */
    if (request.method === 'POST' && pathname === '/delivered') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const orderId = body?.['orderId'];
      const deliveredAt = body?.['deliveredAt'];
      // ⚠ THE INSTANT MUST BE A READABLE DATE (verifier, 2026-08-10). Canon's
      // envelope bounds `serverTime` to a non-empty string, not to ISO — and
      // the supplier app drops a WHOLE ROW whose date it cannot parse. So an
      // unreadable instant here would not cost a date, it would make the
      // order VANISH from all three of his screens. Refused at this door
      // instead, where the producer still retries.
      if (
        typeof orderId !== 'string' || orderId === '' ||
        typeof deliveredAt !== 'string' || deliveredAt === '' || Number.isNaN(Date.parse(deliveredAt))
      ) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      if ((await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`)) === undefined) {
        return Response.json({ ok: false, reason: 'unknown_order' }, { status: 404 });
      }
      const key = `${LIVRAISON_PREFIX}${orderId}`;
      const existing = await this.state.storage.get<LivraisonRecord>(key);
      if (existing !== undefined) {
        return Response.json({ ok: true, status: 'already_delivered', deliveredAt: existing.deliveredAt });
      }
      await this.state.storage.put(key, { orderId, deliveredAt } satisfies LivraisonRecord);
      return Response.json({ ok: true, status: 'delivered', deliveredAt });
    }

    /**
     * Founder choice 4 — the parcel Séra declared lost, recorded. FIRST-WINS
     * on Séra's own instant, like the delivery above; an order this book never
     * registered is a 404, which the intake turns into the sender's retry.
     */
    if (request.method === 'POST' && pathname === '/perdu') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const orderId = body?.['orderId'];
      const lostAt = body?.['lostAt'];
      if (
        typeof orderId !== 'string' || orderId === '' ||
        typeof lostAt !== 'string' || lostAt === '' || Number.isNaN(Date.parse(lostAt))
      ) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      if ((await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`)) === undefined) {
        return Response.json({ ok: false, reason: 'unknown_order' }, { status: 404 });
      }
      const key = `${PERDU_PREFIX}${orderId}`;
      const existing = await this.state.storage.get<PerduRecord>(key);
      if (existing !== undefined) {
        return Response.json({ ok: true, status: 'already_lost', lostAt: existing.lostAt });
      }
      await this.state.storage.put(key, { orderId, lostAt } satisfies PerduRecord);
      return Response.json({ ok: true, status: 'lost', lostAt });
    }

    /** RECORD A RELANCE — the operator called this supplier, just now.
     *  Repeatable on purpose: a second call a day later is a real event, so
     *  the count grows and `at` moves to the latest. An order this book has
     *  never heard of is a 404, never an invented row: a chase log about a
     *  paid order that does not exist would be a lie about a real one. */
    if (request.method === 'POST' && pathname === '/relance') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const orderId = body?.['orderId'];
      if (typeof orderId !== 'string' || orderId === '') {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      // A body that CARRIES `at`/`count` is REFUSED, not quietly ignored — the
      // verifier's fix, and a better one than mine: ignoring made this object's
      // clock defence untestable on its own (the router already strips those
      // fields, so a regression here stayed green). Refusing means either layer
      // failing alone is red, and « quand » can never come from a caller.
      if (body?.['at'] !== undefined || body?.['count'] !== undefined) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const existing = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      if (existing === undefined) {
        return Response.json({ ok: false, reason: 'unknown_order' }, { status: 404 });
      }
      const key = `${RELANCE_PREFIX}${orderId}`;
      const prev = await this.state.storage.get<RelanceMark>(key);
      const mark: RelanceMark = { at: new Date().toISOString(), count: (prev?.count ?? 0) + 1 };
      await this.state.storage.put(key, mark);
      return Response.json({ ok: true, relance: mark });
    }

    /**
     * ═══ PURGE-ESSAI — THE FOUNDER RETIRES ONE TEST ORDER FROM HIS BOOK ═══
     *
     * Founder ruling (2026-08-10): « products on my ops console and suppliers
     * console that i used for the testing, remove all of them ». Asked what
     * exactly, he ruled TEST ORDERS ONLY — the product catalogue stays. This
     * is the only route in this Worker that erases anything from the book, so
     * every bound on it is deliberate:
     *
     * ONE ORDER PER CALL. There is no « retirer tout » primitive on the
     * server, and there must never be one: this book will hold REAL paid
     * orders, and a route that empties it is a catastrophe waiting for a
     * mis-click. The console loops over the rows the founder can SEE, one
     * named call each — bounded blast radius, and every removal is one
     * auditable request naming one order.
     *
     * WHAT IT REMOVES — the order's own rows, on both consoles' wires:
     * the paid record itself (which is what makes it appear at all), his
     * relance mark, the acceptance, the readiness challenge and confirmation,
     * the supplier's handover mark, the delivery mark, and the three
     * progress-outbox rows keyed by this order.
     *
     * WHAT IT NEVER TOUCHES: supplier codes, code hashes, and supplier
     * contact cards. Those are IDENTITY, not this order — retiring a test
     * sale must never cost a supplier the door he logs in with. They live
     * under their own prefixes and are not in the list below; that omission
     * is the enforcement, and the e2e asserts the supplier can still read his
     * book afterwards.
     *
     * ⚠ AN UNSENT OUTBOX ROW DIES WITH IT, and that is the point: a purged
     * test order must not go on telling Shop+ and Séra about itself an hour
     * later. Stated plainly rather than discovered — this is the one fact
     * that makes the purge irreversible in effect as well as in storage.
     * The ONE exception is an unsent REFUSAL (REMBOURSABLE-1, below): that
     * row is a buyer's refund, so the door waits for it instead.
     *
     * ONLY AN ORDER WHOSE ROAD HAS ENDED (RETRAIT-PAYE-1, below). A paid
     * order still on its way is refused by name, `409 route_en_cours`, and
     * stays on both boards; it can leave once its road ends (listed below).
     *
     * IDEMPOTENT, and 200 EITHER WAY: an order this book never knew (or one
     * already retired) answers `inconnu`, never an error — a re-run after a
     * lost response must converge, and the console's sweep must not paint a
     * red row for work that is already done.
     */
    if (request.method === 'POST' && pathname === '/order/retirer') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const orderId = body?.['orderId'];
      if (typeof orderId !== 'string' || orderId === '' || orderId.length > 256) {
        return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      }
      const existing = await this.state.storage.get<PaidOrderRecord>(`${ORDER_PREFIX}${orderId}`);
      // The outbox rows are keyed `progressoutbox:{orderId}:{fact}` — listed
      // by prefix rather than guessed, so a fact added later is swept too
      // instead of being left behind by a hard-coded list.
      const outbox = await this.state.storage.list<{ status?: string }>({ prefix: `${PROGRESS_OUTBOX_PREFIX}${orderId}:` });
      /**
       * REMBOURSABLE-1 (AUDIT-B+2 F-37) — EXCEPT A REFUND NOTICE NOT YET SENT.
       * A refusal queued while Shop+ is unreachable is the buyer's only road to
       * her refund, and this door cannot tell a test order from a real one:
       * purging it here would delete the notice and leave nothing to revive it
       * (the supplier's re-assertion then finds no order). Refused by name until
       * the notice is delivered; the retire then goes through as before.
       */
      if (outbox.get(`${PROGRESS_OUTBOX_PREFIX}${orderId}:rejected`)?.status === 'pending') {
        return Response.json({ ok: false, reason: 'refus_en_attente' }, { status: 409 });
      }
      /**
       * RETRAIT-PAYE-1 — A PAID ORDER LEAVES ONLY ONCE ITS ROAD HAS ENDED.
       * This door cannot tell a test order from a real one, and deleting a
       * paid order mid-road deletes the marks her refund is decided from
       * (« Annuler et rembourser » then finds no order). Ended, for this book:
       * delivered; declared lost by Séra; refused at pickup; back in his hands
       * with its put-back on sale no longer waiting; or refused with its notice
       * delivered to Shop+. Anything else is refused by name and nothing is written.
       */
      if (existing !== undefined) {
        const fins = await this.lireParCles([
          `${LIVRAISON_PREFIX}${orderId}`,
          `${RETOUR_PREFIX}${orderId}`,
          `${PICKUP_REFUS_PREFIX}${orderId}`,
          `${REFUS_PREFIX}${orderId}`,
          `${PERDU_PREFIX}${orderId}`,
        ]);
        const finie =
          fins.has(`${LIVRAISON_PREFIX}${orderId}`) ||
          fins.has(`${PERDU_PREFIX}${orderId}`) ||
          fins.has(`${PICKUP_REFUS_PREFIX}${orderId}`) ||
          (fins.has(`${RETOUR_PREFIX}${orderId}`) && outbox.get(`${PROGRESS_OUTBOX_PREFIX}${orderId}:rayon`)?.status !== 'pending') ||
          (fins.has(`${REFUS_PREFIX}${orderId}`) && outbox.get(`${PROGRESS_OUTBOX_PREFIX}${orderId}:rejected`)?.status === 'delivered');
        if (!finie) return Response.json({ ok: false, reason: 'route_en_cours' }, { status: 409 });
      }
      const keys = [
        `${ORDER_PREFIX}${orderId}`,
        `${RELANCE_PREFIX}${orderId}`,
        `${ACCEPT_PREFIX}${orderId}`,
        `${CHALLENGE_PREFIX}${orderId}`,
        `${READY_PREFIX}${orderId}`,
        `${HANDOVER_PREFIX}${orderId}`,
        `${LIVRAISON_PREFIX}${orderId}`,
        `${RETOUR_PREFIX}${orderId}`,
        `${REFUS_PREFIX}${orderId}`,
        `${PICKUP_REFUS_PREFIX}${orderId}`,
        `${PORTE_REFUS_PREFIX}${orderId}`,
        `${PERDU_PREFIX}${orderId}`,
        `${INCERTAIN_PREFIX}${orderId}`,
        ...outbox.keys(),
        // CROISSANCE-1 — a fact that dies with its order stops waiting too.
        ...[...outbox.keys()].map(pointeurDe),
        // ETIQUETTE-FOURNISSEUR-1 — and so does its supplier's label.
        ...(existing !== undefined && existing.supplierResolved ? [etiquetteDe(existing.supplierId, orderId)] : []),
      ];
      // ONE DELETE CALL, so the row and its marks leave together or not at
      // all — the « ONE WRITE, NOT TWO » law this repo already lives by. A
      // half-purged order (record gone, marks stranded) would be invisible
      // and un-retirable, the disappearance family.
      /**
       * THE « PRÊT » PHOTOGRAPH LEAVES WITH ITS ORDER. Its only name in this
       * book is the readiness row deleted below, and this Worker holds no
       * photo key: so the answer hands it to the console, which destroys it
       * (the `refs` road « Effacer le fournisseur » already takes). A parcel
       * of several shares one photograph: it is handed back only when no
       * other article still on the book names it.
       */
      // Read tolerantly: the retire is the road that clears a stored row, so a
      // row that names no photograph hands none back and never stops it.
      const pret = await this.state.storage.get<ReadinessRecord>(`${READY_PREFIX}${orderId}`);
      const refs: string[] = [];
      const ref = pret?.confirmation?.photoRef?.ref;
      if (typeof ref === 'string') {
        const autres = (existing?.colis?.orderIds ?? []).filter((id) => id !== orderId);
        const partagee = [...(await this.lireParCles(autres.map((id) => `${READY_PREFIX}${id}`))).values()]
          .some((r) => (r as ReadinessRecord).confirmation?.photoRef?.ref === ref);
        if (!partagee) refs.push(ref);
      }
      await this.state.storage.delete(keys);
      if (existing === undefined) {
        return Response.json({ ok: true, status: 'inconnu' });
      }
      // `refs` only when there is a photograph: every other answer stays byte for byte what it was.
      return Response.json({ ok: true, status: 'retire', orderId, ...(refs.length > 0 ? { refs } : {}) });
    }

    return Response.json({ error: 'not_found' }, { status: 404 });
  }
}

/* ───────────────────────────── the intake handler ────────────────────────── */

export interface FulfillmentEnv {
  readonly FULFILLMENT: DurableObjectNamespace;
}

/**
 * THE INTAKE: parse through canon, resolve the supplier internally, register
 * first-wins. Auth ran at the composition root BEFORE this function — the
 * same before-any-dispatch discipline every gate in this Worker follows, so a
 * 401 can never become an existence oracle for order ids.
 *
 * `event_not_canonical` is a 400, NOT a retryable 5xx, and that distinction
 * carries weight: the emitter treats any non-2xx as undelivered and retries
 * on its backoff, so a producer bug (a payload canon refuses) surfaces as a
 * repeating 400 in both Workers' logs rather than a silent drop — while a
 * boutik outage is a 5xx/no-answer and drains normally. Nothing is dropped
 * silently in either direction.
 */
export async function handleOrderConfirmedIntake(
  request: Request,
  store: OfferStore,
  env: FulfillmentEnv,
): Promise<Response> {
  const raw: unknown = await request.json().catch(() => null);
  const parsed = OrderConfirmedEventSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ ok: false, reason: 'event_not_canonical' }, { status: 400 });
  }
  const event: OrderConfirmedEvent = parsed.data;

  // THE INTERNAL JOIN the founder's privacy ruling demands: supplier identity
  // never rides the wire; this store owns pv → supplier and answers it here.
  const entry = await store.getEntryByProductVersion(event.payload.productVersionId);
  const supplierId = entry?.product.supplierId ?? '';

  /**
   * STOCK-VENDU-1 (founder order 2026-08-23) — the confirmed sale consumes one
   * unit of the offer's `available`, HERE, because this intake is where the
   * paid fact arrives and Shop+ may never alter stock (SP invariant).
   *
   * CONSUME BEFORE REGISTER (1b: the oversell flag now rides INTO the book
   * row, so the register must already know it). Every interleaving stays
   * repaired by the emitter's at-least-once outbox: a consume failure answers
   * 503 before anything registered; a register failure after a consume
   * answers 503 and the redelivery's consume is a marker-idempotent replay
   * that ECHOES the same `alreadyEmpty`, so the retried register carries the
   * same flag. `no_offer` (a pv this store cannot resolve — the same case the
   * record marks `supplierResolved: false`) proceeds flagless: there is no
   * counter to move, and wedging the wire would park a real paid order.
   */
  // An order number the book already holds under ANOTHER product is not this
  // sale's replay: refused by name before a unit of either product moves.
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  const deja = await stub.fetch(new Request('https://do/order-of', { method: 'POST', body: JSON.stringify({ orderId: event.payload.orderId }) }));
  if (deja.status === 200) {
    const tenu = (await deja.json().catch(() => null)) as { productVersionId?: unknown } | null;
    if (tenu?.productVersionId !== event.payload.productVersionId) {
      return Response.json({ ok: false, reason: 'order_other_product' }, { status: 409 });
    }
  } else if (deja.status !== 404) {
    return Response.json({ ok: false, reason: 'book_unavailable' }, { status: 503 });
  }

  let oversold = false;
  try {
    const stock = await store.consumeAvailable(event.payload.productVersionId, event.payload.orderId);
    oversold = stock.status !== 'no_offer' && stock.alreadyEmpty === true;
  } catch {
    return Response.json({ ok: false, reason: 'stock_unavailable' }, { status: 503 });
  }

  const record = {
    productName: entry?.product.name ?? '',
    orderId: event.payload.orderId,
    productVersionId: event.payload.productVersionId,
    offerVersion: event.payload.offerVersion,
    paymentMode: event.payload.paymentMode,
    paidAt: event.payload.paidAt,
    zoneTo: event.payload.zoneTo,
    sellerBasePrice: event.payload.sellerBasePrice,
    supplierId,
    supplierResolved: supplierId !== '',
    correlationId: event.envelope.correlation_id,
    registeredAt: new Date().toISOString(),
    // 1b — the oversell mark, persisted where his board reads (a sale that
    // arrived on an empty counter: the money moved, the stock did not exist).
    ...(oversold ? { oversold: true } : {}),
    // COLIS-FOURNISSEUR-1 — the package, as the wire named it (already
    // canon-parsed above: it lists this order, 2..10 distinct orders).
    ...(event.payload.package !== undefined
      ? { colis: { packageId: event.payload.package.packageId, orderIds: [...event.payload.package.orderIds] } }
      : {}),
  };
  const res = await stub.fetch(
    new Request('https://do/register', { method: 'POST', body: JSON.stringify(record) }),
  );
  const body = (await res.json().catch(() => null)) as { ok?: boolean; status?: string } | null;
  if (body?.ok !== true) {
    return Response.json({ ok: false, reason: 'book_unavailable' }, { status: 503 });
  }

  // The response Shop+ sees carries NO supplier id — the join's result stays home.
  return Response.json({ ok: true, status: body.status });
}

/**
 * STOCK-VENDU-1b — THE REFUSAL INTAKE (founder order 2026-08-23: « fix all
 * 3 »). Séra proves a refused course and emits the canon
 * `delivery.refused.v1` (its three emit sites); Shop+ relays it VERBATIM on
 * the same road the delivered fact already rides — no new event is minted
 * anywhere. This side re-parses with the same canon schema, resolves the
 * order's product from ITS OWN book (the wire never needs to carry a pv), and
 * applies the fault-class policy (`restockOnRefusal` — buyer fault and
 * provider failure send the sealed product home; a seller fault restores
 * nothing automatically; an event with no fault class restocks nothing).
 * RETOUR-RAYON-1: a refusal at the buyer's DOOR goes back on sale only when
 * the supplier confirms the return code; a refusal AT PICKUP restocks here.
 *
 * NEVER A WEDGE: an unknown order or a not-consumed order answers 200 — there
 * is nothing to move and the at-least-once emitter must stop. Only a store
 * failure answers 503, and the redelivery's restock is marker-idempotent.
 */
export async function handleRefusedIntake(
  request: Request,
  store: OfferStore,
  env: FulfillmentEnv,
): Promise<Response> {
  const raw: unknown = await request.json().catch(() => null);
  const parsed = PlatformEventSchema.safeParse(raw);
  if (!parsed.success || parsed.data.name !== 'delivery.refused.v1') {
    return Response.json({ ok: false, reason: 'event_not_canonical' }, { status: 400 });
  }
  const p = parsed.data.payload as Record<string, unknown>;
  const orderId = p['order_id'];
  if (typeof orderId !== 'string' || orderId === '' || orderId.length > 256) {
    return Response.json({ ok: false, reason: 'event_not_canonical' }, { status: 400 });
  }
  // MESSAGES-PARTAGES — one of the four canon forms, nothing more, checked
  // after the old refusals so each of them still answers as it did.
  const canon = DeliveryRefusedEventSchema.safeParse(raw);
  if (!canon.success) {
    return Response.json({ ok: false, reason: 'event_not_canonical', field: champRefuse(canon.error.issues) }, { status: 400 });
  }

  // The order's product, from OUR book — the row the confirmed wire wrote.
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  const res = await stub.fetch(new Request('https://do/order-of', { method: 'POST', body: JSON.stringify({ orderId }) }));
  if (res.status === 404) return Response.json({ ok: true, status: 'unknown_order' });
  if (res.status !== 200) return Response.json({ ok: false, reason: 'book_unavailable' }, { status: 503 });

  // REMBOURSABLE-1 (AUDIT-B+2 F-08) — A REFUSAL AT PICKUP is written on the
  // named order FIRST, for every fault class and whatever the restock below
  // decides: his card must stop saying the rider has the colis. Séra emits one
  // fact per article, so only the named order is marked. A failed write is a
  // 503 (the producer retries; the restock is marker-idempotent).
  if (p['rejection'] === 'pickup_refusal') {
    const mark = await stub.fetch(
      new Request('https://do/pickup-refused', {
        method: 'POST',
        body: JSON.stringify({ orderId, at: parsed.data.envelope.serverTime }),
      }),
    );
    if (mark.status !== 200) return Response.json({ ok: false, reason: 'book_unavailable' }, { status: 503 });
  }

  // RETOUR-RAYON-1 (AUDIT-B+2 F-36, founder ruling 2026-09-28: « back on
  // sale when supplier confirms it ») — A REFUSAL AT THE BUYER'S DOOR moves no
  // stock here: the unit is in the rider's bag, not on his shelf. The book
  // records it, with the policy's word on whether it may go back, and the
  // unit goes back on sale when HE confirms the return code (the book's own
  // ladder, see `/porte-refusee` and `/retour/verify`). A refusal AT PICKUP
  // never left his hands, and keeps the policy below.
  if (p['rejection'] !== 'pickup_refusal') {
    const mark = await stub.fetch(
      new Request('https://do/porte-refusee', {
        method: 'POST',
        body: JSON.stringify({ orderId, at: parsed.data.envelope.serverTime, remettre: restockOnRefusal(p['fault_class']) }),
      }),
    );
    if (mark.status === 404) return Response.json({ ok: true, status: 'unknown_order' });
    if (mark.status !== 200) return Response.json({ ok: false, reason: 'book_unavailable' }, { status: 503 });
    const out = (await mark.json().catch(() => null)) as { status?: unknown } | null;
    const status = typeof out?.status === 'string' ? out.status : 'restock_on_return';
    return Response.json({
      ok: true,
      status,
      ...(status === 'no_restock' ? { faultClass: typeof p['fault_class'] === 'string' ? p['fault_class'] : null } : {}),
    });
  }

  const row = (await res.json().catch(() => null)) as { productVersionId?: unknown } | null;
  const pv = typeof row?.productVersionId === 'string' ? row.productVersionId : '';
  if (pv === '') return Response.json({ ok: true, status: 'unknown_order' });

  if (!restockOnRefusal(p['fault_class'])) {
    return Response.json({ ok: true, status: 'no_restock', faultClass: typeof p['fault_class'] === 'string' ? p['fault_class'] : null });
  }
  try {
    const out = await store.restockAvailable(pv, orderId);
    return Response.json({ ok: true, status: out.status });
  } catch {
    return Response.json({ ok: false, reason: 'stock_unavailable' }, { status: 503 });
  }
}

/**
 * The ops list, through the same singleton. Auth is the composition root's.
 *
 * ═══ PHOTO-À-TRAITER (founder, 2026-08-10: « on my ops console when a bought
 * product comes on à traiter show the product photo to it as well ») ═══
 *
 * The photograph is joined HERE, at READ time, and deliberately NOT stored on
 * `PaidOrderRecord` beside `productName`. Two reasons, and the first is the
 * founder's own board: every order already in the book was registered before
 * this existed, so an intake-time join would leave his current backlog — the
 * rows he is looking at right now — photo-less forever, while only new orders
 * gained one. The second is that a stored ref would freeze the FIRST asset a
 * product ever had; the entry is the live truth about that product's photos.
 *
 * ONE LOOKUP PER DISTINCT productVersionId, never one per row: two orders of
 * the same product must not cost two reads. They run CONCURRENTLY, and they are
 * CAPPED — see `PHOTO_LOOKUP_MAX` below, which is a real Workers ceiling, not a
 * tidiness preference.
 *
 * A MISS IS ''. An unknown pv, a product with no assets, an entry the store
 * cannot answer for, and a pv past the cap ALL render the row exactly as it
 * renders today — with no picture. No placeholder ref is ever substituted (the
 * demo-fallback class), and no failure of this join may ever cost him the BOARD.
 */

/**
 * ⚠ THE CAP EXISTS BECAUSE THE BOARD OUTLIVES THIS FEATURE. Every paid order
 * ever registered (minus retired ones) is on this read, so the distinct-product
 * count only grows — and each lookup walks the pv→offerId pointer and then the
 * per-offer DO, which is up to TWO subrequests. Workers bounds subrequests per
 * request (50 on the free plan), so an uncapped join turns « some rows have no
 * photograph » into « the board does not load at all » on the day he passes the
 * ceiling. That trade is unacceptable: the photograph is a nicety, the board is
 * his work.
 *
 * 20 distinct products × 2 subrequests = 40, leaving headroom for the book read
 * itself. The cap always spends itself on the most recent orders of the read
 * (a page is ranked by recency first) — which is exactly « a bought product
 * comes on À traiter ».
 */
const PHOTO_LOOKUP_MAX = 20;

export async function handlePaidOrdersList(store: OfferStore, env: FulfillmentEnv, query?: URLSearchParams): Promise<Response> {
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  // CROISSANCE-1 (F-89 c) — a page request rides through; the photo join
  // below then spends its cap on THIS page, one request per page.
  const page = ['limit', 'cursor'].flatMap((k) => (query?.has(k) === true ? [`${k}=${encodeURIComponent(query.get(k)!)}`] : [])).join('&');
  const res = await stub.fetch(new Request(`https://do/orders${page === '' ? '' : `?${page}`}`));
  const body = (await res.json().catch(() => null)) as { ok?: boolean; orders?: unknown; next?: unknown } | null;
  if (body?.ok !== true || !Array.isArray(body.orders)) return Response.json(body ?? { ok: false }, { status: res.status });

  const rows = body.orders as Record<string, unknown>[];
  const pvOf = (r: Record<string, unknown>): string =>
    typeof r['productVersionId'] === 'string' ? r['productVersionId'] : '';
  // The cap keeps the RECENT products and drops the oldest — never an
  // arbitrary subset. The whole-book read arrives newest-first; a PAGE arrives
  // in storage order (CROISSANCE-1, verifier MINOR 5), so the page's own rows
  // are ranked newest-first here before the cap spends itself on them.
  const parRecence = [...rows].sort((a, b) => (String(a['paidAt'] ?? '') < String(b['paidAt'] ?? '') ? 1 : -1));
  const distinct = [...new Set(parRecence.map(pvOf))].filter((pv) => pv !== '').slice(0, PHOTO_LOOKUP_MAX);

  const found = await Promise.all(
    distinct.map(async (pv): Promise<readonly [string, string]> => {
      try {
        // `heroSquare` is the SQUARE crop of his hero shot — the one asset
        // shaped for a thumbnail. Wire order is [heroSquare, heroVertical,
        // proof, …] and `masterRef` never travels; naming the field beats an
        // index here because this read does not go through `wireAssetRefs`.
        //
        // ⚠ THE READ IS INSIDE THE try AND EVERY HOP IS OPTIONAL (verifier
        // MAJOR). `DurableOfferStore` casts any non-404 body to `OfferEntry`
        // without validating it, and the router has no catch-all — so an entry
        // whose `assets` exists but is malformed would have thrown here,
        // rejected the whole `Promise.all`, and 500'd HIS ENTIRE BOARD to
        // protect a 54px thumbnail. Unreachable today (both write paths run
        // `ProductAssetsSchema.parse`), but this function's own promise is that
        // no failure of the join may ever cost him the board, and a promise
        // that depends on a neighbour's strictness is not a promise.
        const entry = await store.getEntryByProductVersion(pv);
        const ref = entry?.assets?.heroSquare?.ref;
        return [pv, typeof ref === 'string' ? ref : ''] as const;
      } catch {
        return [pv, ''] as const;
      }
    }),
  );
  const photoByPv = new Map(found.filter(([, ref]) => ref !== ''));

  const orders = rows.map((r) => ({ ...r, productPhotoRef: photoByPv.get(pvOf(r)) ?? '' }));
  return Response.json(typeof body.next === 'string' ? { ok: true, orders, next: body.next } : { ok: true, orders });
}

/** RB-1 — the founder's per-order evidence read (ops-gated at the router). */
export async function handleOrderEvidence(request: Request, env: FulfillmentEnv): Promise<Response> {
  const orderId = new URL(request.url).searchParams.get('orderId') ?? '';
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(new Request(`https://do/evidence?orderId=${encodeURIComponent(orderId)}`));
}

/** RB-1 — the founder's supplier contact card, set and list (ops-gated). */
export async function handleSupplierContactSet(request: Request, env: FulfillmentEnv): Promise<Response> {
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(new Request('https://do/supplier-contact', { method: 'POST', body: await request.text() }));
}
/** LIEU-BOUTIQUE-1 — the shop's place on that card (ops-gated). */
export async function handleSupplierLieuSet(request: Request, env: FulfillmentEnv): Promise<Response> {
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(new Request('https://do/supplier-lieu', { method: 'POST', body: await request.text() }));
}
/** ECRAN-ARRETE-1 — « J'ai vu » on a supplier's stopped page (ops-gated). */
export async function handleEcranArreteVu(request: Request, env: FulfillmentEnv): Promise<Response> {
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(new Request('https://do/ecran-arrete/vu', { method: 'POST', body: await request.text() }));
}
export async function handleSupplierContactsList(env: FulfillmentEnv): Promise<Response> {
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(new Request('https://do/supplier-contacts'));
}

/** MESSAGES-SHOP-ECHELLE — forward HIS alerts read (ops-gated at the composition root). */
export async function handleRetards(env: FulfillmentEnv): Promise<Response> {
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(new Request('https://do/retards'));
}

/**
 * READINESS-WIRE-1b-i — forward a SUPPLIER act. The Bearer is the supplier's
 * personal code: extracted here, resolved INSIDE the object (hash lookup —
 * no secret ever compares against attacker-controlled bytes). The caller's
 * body rides inside the envelope untouched, so the object's strict
 * validation (exact key sets; the canon parse) still refuses smuggled
 * fields rather than this layer silently stripping them.
 *
 * A missing/malformed Authorization answers the SAME 401 shape an unknown
 * code answers — the door never says which part was wrong.
 *
 * CORPS-BORNE-FOURNISSEUR — the body is BOUNDED BEFORE ANYTHING READS IT, the
 * rule Shop+'s storefront Worker already keeps (its `bornerCorps` and
 * `CORPS_MAX`, copied rather than imported): a declared length over the cap
 * is refused at once, an undeclared one is counted as it streams and refused
 * the byte it crosses. Every act here carries a few hundred bytes (the
 * readiness proof names its photo by reference), so a body past the cap is
 * never an act — and the one book every supplier shares never parses it.
 */
const CORPS_MAX = 64 * 1024;

export async function lireBorne(request: Request, max: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('Content-Length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > max) return null;
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** PHOTO-PORTE-2 — media-service's `PhotoDepot` entrypoint, as a service binding. */
export interface MediaPhoto {
  fetch(request: Request): Promise<Response>;
}

/** Refs one claim may name: media-service's own bound on `POST /media/garder`. */
const GARDE_MAX = 20;

/**
 * PHOTO-PROVISOIRE-1 — claim every photo a write is about to store, so
 * media's hourly run never sends it to the bin. True only when media said so
 * for every one: no binding, a throw or any other answer is false, and the
 * caller then writes nothing. Nothing to claim needs no media at all.
 */
export async function garderLesPhotos(media: MediaPhoto | undefined, refs: readonly string[]): Promise<boolean> {
  if (refs.length === 0) return true;
  if (media === undefined) return false;
  for (let i = 0; i < refs.length; i += GARDE_MAX) {
    try {
      // The host is a placeholder: a service binding routes by binding.
      const res = await media.fetch(new Request('https://media/media/garder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refs: refs.slice(i, i + GARDE_MAX) }),
      }));
      const corps = (await res.json().catch(() => null)) as { ok?: unknown } | null;
      if (res.status !== 200 || corps?.ok !== true) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export async function forwardSupplierAct(
  request: Request,
  env: FulfillmentEnv,
  path:
    | '/mine' | '/accept' | '/refuse' | '/ready/challenge' | '/ready' | '/ramassage/verify' | '/retour/verify'
    | '/sonnerie/cle' | '/sonnerie' | '/sonnerie/arreter' | '/ecran-arrete',
): Promise<Response> {
  const auth = request.headers.get('Authorization') ?? '';
  const code = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : '';
  if (code === '') return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
  let raw: unknown = null;
  if (request.method !== 'GET') {
    const bytes = await lireBorne(request, CORPS_MAX);
    if (bytes === null) return Response.json({ ok: false, reason: 'body_too_large' }, { status: 413 });
    try {
      raw = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      raw = null;
    }
  }
  // THE BEARER ALWAYS WINS: `code` is set AFTER the spread, so a body that
  // smuggles its own `code` field cannot substitute the authenticated one —
  // the identity is the header, never a body byte.
  const curseur = path === '/mine' ? new URL(request.url).searchParams.get('cursor') : null;
  const envelope =
    path === '/mine'
      ? { code, ...(curseur !== null ? { cursor: curseur } : {}) }
      : path === '/ready'
        ? { code, confirmation: raw }
        : { ...(raw !== null && typeof raw === 'object' ? raw : {}), code };
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(`https://do${path}`, { method: 'POST', body: JSON.stringify(envelope) });
}

/**
 * BOUTIK-SUIVI — THE DELIVERY ARRIVES (founder, 2026-08-09). Séra proved it,
 * Shop+ relays the SAME canonical `delivery.validated.v1` here on the wire it
 * already uses for `order.confirmed.v1`.
 *
 * ⚠ NO NEW EVENT NAME. Canon's `EventNameSchema` is a closed enum and a §7
 * change is the founder's alone; this door parses the event canon ALREADY
 * defines, with the same payload bounds Shop+'s own progress door applies —
 * an uncanonical byte is a 400, never a delivered order.
 *
 * AN UNKNOWN ORDER IS A 404, DELIBERATELY: the producer is at-least-once and
 * `order.confirmed.v1` may still be in flight on the same road. Refusing
 * makes Shop+ retry; inventing a delivery row for an order this book never
 * registered would be a lie no screen could later correct.
 */
export async function handleDeliveredIntake(request: Request, env: FulfillmentEnv): Promise<Response> {
  const raw: unknown = await request.json().catch(() => null);
  const parsed = PlatformEventSchema.safeParse(raw);
  if (!parsed.success || parsed.data.name !== 'delivery.validated.v1') {
    return Response.json({ ok: false, reason: 'event_not_canonical' }, { status: 400 });
  }
  const p = parsed.data.payload as Record<string, unknown>;
  const orderId = p['order_id'];
  if (
    typeof orderId !== 'string' || orderId === '' || orderId.length > 256 ||
    p['result'] !== 'validated' || p['settlement_eligibility'] !== true
  ) {
    return Response.json({ ok: false, reason: 'event_not_canonical' }, { status: 400 });
  }
  // MESSAGES-PARTAGES — the canon fact whole, checked after the old refusals.
  const canon = DeliveryValidatedEventSchema.safeParse(raw);
  if (!canon.success) {
    return Response.json({ ok: false, reason: 'event_not_canonical', field: champRefuse(canon.error.issues) }, { status: 400 });
  }
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(
    new Request('https://do/delivered', {
      method: 'POST',
      // The PRODUCER's instant travels with the fact — this book witnessed no
      // delivery and has no clock of its own to offer for one.
      body: JSON.stringify({ orderId, deliveredAt: parsed.data.envelope.serverTime }),
    }),
  );
}

/**
 * Founder choice 4 — THE LOST PARCEL ARRIVES. Séra declared it, Shop+ passes
 * the canon `package.lost.v1` here word for word, on the same intake key as
 * the delivered and refused facts. The canon shape whole or a 400: no money,
 * no person, no code ever rides it. An unknown order is a 404, so the sender
 * tries again once the paid order has landed.
 */
export async function handlePackageLostIntake(request: Request, env: FulfillmentEnv): Promise<Response> {
  const raw: unknown = await request.json().catch(() => null);
  const canon = PackageLostEventSchema.safeParse(raw);
  if (!canon.success) {
    return Response.json({ ok: false, reason: 'event_not_canonical', field: champRefuse(canon.error.issues) }, { status: 400 });
  }
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(
    new Request('https://do/perdu', {
      method: 'POST',
      body: JSON.stringify({ orderId: canon.data.payload.orderId, lostAt: canon.data.payload.at }),
    }),
  );
}

/** LISTER-POUR-1a — derive the supplier behind a presented code, or null.
 *  The book's `/resolve` is internal; this helper is its ONLY caller surface,
 *  so the envelope discipline (exactly `{code}`) lives here next to the
 *  forwarders that share it. Null on ANY failure — the caller answers the
 *  same 401 whether the code was absent, unknown, or revoked. */
export async function resolveSupplierIdByCode(env: FulfillmentEnv, code: string): Promise<string | null> {
  if (code === '') return null;
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  const res = await stub.fetch('https://do/resolve', { method: 'POST', body: JSON.stringify({ code }) });
  if (res.status !== 200) return null;
  const body = (await res.json().catch(() => null)) as { supplierId?: unknown } | null;
  return typeof body?.supplierId === 'string' && body.supplierId !== '' ? body.supplierId : null;
}

/** LISTER-POUR-1a' — does this supplierId currently hold an active code?
 *  Fail CLOSED, in two distinct ways (verifier finding — the first wording
 *  claimed one): a book answering non-2xx returns FALSE here, so the caller
 *  refuses with 400 `unknown_supplier`; a book call that THROWS (e.g. the
 *  FULFILLMENT binding absent — a deploy misconfiguration) is uncaught and
 *  the create answers 500. Both paths refuse; neither waves an unknown
 *  supplier through. The 500 is deliberate loudness, not a gap. */
export async function supplierHasActiveCode(env: FulfillmentEnv, supplierId: string): Promise<boolean> {
  if (supplierId === '') return false;
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  const res = await stub.fetch('https://do/known', { method: 'POST', body: JSON.stringify({ supplierId }) });
  if (res.status !== 200) return false;
  const body = (await res.json().catch(() => null)) as { known?: unknown } | null;
  return body?.known === true;
}

/** LISTER-POUR-VOUS — may this create name this supplier? As above, except the
 *  founder's own number, which his listing opens when the book does not hold it.
 *  The create alone asks here: `supplierHasActiveCode` stays a plain read. */
export async function supplierPeutEtreNomme(env: FulfillmentEnv, supplierId: string): Promise<boolean> {
  if (supplierId !== FOUNDER_001_SUPPLIER_ID) return supplierHasActiveCode(env, supplierId);
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  const res = await stub.fetch('https://do/code/sien', { method: 'POST' });
  // Loud, never « unknown »: on his number a refusal tells him his access is
  // cut, and a book that could not answer has not said that.
  if (res.status !== 200) throw new Error(`/code/sien answered ${res.status}`);
  return ((await res.json()) as { known: boolean }).known;
}

/** CONSOLE-3 — the code inventory, through the same singleton. Auth (the
 *  founder's ops credential) is the composition root's, exactly as the
 *  orders list. */
export async function handleSupplierCodesList(env: FulfillmentEnv): Promise<Response> {
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(new Request('https://do/codes'));
}

/** The founder's code administration (mint/revoke) — his ops key ran at the
 *  composition root. The body crosses VERBATIM so the object's exact-key
 *  check REFUSES a smuggled field instead of this layer silently stripping
 *  it — the refuse-don't-ignore law, which this forwarder's first cut broke
 *  (the verifier's M-K mutation stayed green precisely because the strip
 *  here had dead-lettered the check there). */
export async function forwardOpsCodeAdmin(
  request: Request,
  env: FulfillmentEnv,
  path: '/code/mint' | '/code/revoke' | '/code/reveal',
): Promise<Response> {
  const body = await request.text();
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(`https://do${path}`, { method: 'POST', body });
}

/**
 * CONSOLE-2 — record one relance. Auth (the FOUNDER'S ops credential) ran at
 * the composition root: chasing is his act alone, and the intake secret Shop+
 * holds must never reach it.
 *
 * ONLY `orderId` IS FORWARDED, and that re-serialization is load-bearing, not
 * tidiness: it strips any `at`/`count` a caller invents before the object can
 * see them. Proven by mutation — making the DO trust a claimed `at` ALONE
 * leaves the suite green, because this line already threw the claim away;
 * both layers must fall together before the clock can lie, and the e2e goes
 * red exactly then. Do not "simplify" this to forward the body.
 */
export async function handleRelance(request: Request, env: FulfillmentEnv): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { orderId?: unknown } | null;
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(
    new Request('https://do/relance', {
      method: 'POST',
      body: JSON.stringify({ orderId: body?.orderId }),
    }),
  );
}

/**
 * PURGE-ESSAI — forward the founder's retire of ONE test order (ops-gated at
 * the composition root). Only the order id crosses: like the relance above,
 * the envelope is rebuilt rather than forwarded, so no field a caller invents
 * can ever reach the object's delete path.
 */
export async function handleOrderRetirer(request: Request, env: FulfillmentEnv): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { orderId?: unknown } | null;
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(
    new Request('https://do/order/retirer', {
      method: 'POST',
      body: JSON.stringify({ orderId: body?.orderId }),
    }),
  );
}

/**
 * REMBOURSABLE-1 (AUDIT-B+2 F-02) — forward the founder's « Annuler et
 * rembourser » (ops-gated at the composition root). The body crosses VERBATIM
 * so the object's exact-key check REFUSES a smuggled field instead of this
 * layer silently stripping it (the refuse-don't-ignore law `forwardOpsCodeAdmin`
 * follows): no caller may name a cause, a clock or a supplier here.
 */
export async function handleOrderAnnuler(request: Request, env: FulfillmentEnv): Promise<Response> {
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(new Request('https://do/order/annuler', { method: 'POST', body: await request.text() }));
}

/**
 * « Le coursier ne revient pas » — forward HIS clearing of a parcel's handover
 * (ops-gated at the composition root). The body crosses verbatim so the
 * object's exact-key check refuses a smuggled field by name.
 */
export async function handleOrderCoursierAbsent(request: Request, env: FulfillmentEnv): Promise<Response> {
  const stub = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  return stub.fetch(new Request('https://do/order/coursier-absent', { method: 'POST', body: await request.text() }));
}
