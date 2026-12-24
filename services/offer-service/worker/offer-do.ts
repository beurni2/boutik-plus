import { decideAttachAssets, decideConfirmStock, decideConsumeAvailable, decideCreateOffer, decideProlonger, decideRestockAvailable, journalRow, OfferAvailableError, type AttachAssetsCommand, type AttachAssetsDecision, type CreateOfferCommand, type CreateOfferDecision, type OfferEntry, type StockJournalRow } from '../src/offer-core.js';
import { buildFullInventory, buildSupplierList } from '../src/supplier-list.js';
import { restaurerApresAcces, retirerPourAcces } from '../src/retrait-acces.js';
import { stockDueMs } from '../src/stock-freeze.js';
import { activeHolds, decideHold, decideHoldRelease, heldUnits, holdForOrder, stockHoldTtlMs, type StockHolds } from '../src/stock-hold.js';
import { estRestauration, repondreRestauration } from './restauration.js';
import { buildSupplyProjection } from '../src/projection.js';
import { deciderArret, lireActe, RIEN_ARRETE, type Arrets, type CategorieArretee } from '../src/arrets.js';
import { SERVICE_NAME } from '../src/supply-endpoint.js';
import { createLogger } from '@boutik/observability';

/**
 * OfferDO — the DURABLE offer authority (BOUTIK-OFFER-DURABLE-1). One DO instance
 * per offer (addressed by `idFromName(offerId)` — founder ruling), so every
 * command for an offer serializes through workerd's input gate — the same real
 * mechanism the inventory reservation DO uses, not a shim. State survives via DO
 * storage; the decision logic is the pure core in `src/offer-core.ts`
 * (`decideCreateOffer`), byte-shared with the in-memory registry.
 *
 * PRODUCTVERSION POINTER — the read path is by `productVersionId` while the DO is
 * keyed by `offerId`, so a per-productVersion POINTER is its OWN instance of this
 * same class, addressed by `idFromName('pv:'+productVersionId)`, holding just
 * `{ offerId }` (the shop-plus slug→id Shape C, applied to pv→offer). Write-once
 * (an offer's productVersionId is fixed at create), no second binding. The router
 * resolves a read by hitting the pointer instance, then the offer instance.
 *
 * No money here beyond what the pure core already computed: the seller-net
 * `preview` rides on the create decision and is never stored in the entry.
 */

const ENTRY_KEY = 'offer-entry';
const POINTER_KEY = 'pv-pointer';
const INDEX_KEY = 'index-list';
/**
 * STOCK-JOURNAL-1 — one key per journal row, ZERO-PADDED so the storage
 * order (`list` walks keys lexically) IS the sequence order; a row never
 * rewrites another because the core mints a fresh `seq` for every write and
 * the entry's counter moves in the SAME batch as the row.
 */
const JOURNAL_PREFIX = 'journal-';
const journalKey = (seq: number): string => `${JOURNAL_PREFIX}${String(seq).padStart(6, '0')}`;
/** Durable Object storage accepts at most 128 keys per `delete(keys[])` call. */
const DELETE_BATCH_MAX = 128;
/**
 * B5.1 (RESERVATION-FOURNISSEUR-1) — the live holds on this offer, ONE storage
 * value (reservationId → hold) so a hold lands in the SAME atomic batch as the
 * entry it claims against, and the consume that converts it can drop it in the
 * same batch as the counter it moves. See `src/stock-hold.ts`.
 */
const HOLDS_KEY = 'stock-holds';
/** Durable Object storage accepts at most 128 keys per multi-key `get`. */
const GET_BATCH_MAX = 128;
/** ARRET-CATEGORIE-1 — what is stopped now, and one zero-padded key per act, like the stock journal's. */
const ARRETS_KEY = 'arrets';
const arretKey = (seq: number): string => `arret-${String(seq).padStart(6, '0')}`;
/** STOCK-VRAI-1 — a bound on the order ids one count may name, so the body stays bounded. */
const ATTENTE_MAX = 5_000;

/** The waiting order ids the composition root joined from the book, or null when malformed. */
function idsEnAttente(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > ATTENTE_MAX) return null;
  if (!v.every((id): id is string => typeof id === 'string' && id !== '')) return null;
  return [...new Set(v)];
}

/** What the Durable Object reads off the Worker env: the hold-expiry and stock-reconfirmation knobs. */
interface OfferDoEnv {
  readonly STOCK_HOLD_TTL_MS?: string;
  readonly STOCK_RECONFIRM_DUE_MS?: string;
}

interface PvPointer {
  offerId: string;
}

/**
 * The directory-index row (BOUTIK-OFFER-DURABLE-1 admin list). ONLY the immutable
 * identifiers are stored — the mutable fields (available, basePrice,
 * resellerCommission, product name) are read LIVE off the offer entry at list
 * time (founder ruling), so the list can never show stale state. Write-once per
 * offer, append-only.
 */
interface IndexRow {
  offerId: string;
  productVersionId: string;
  /**
   * ETIQUETTE-FOURNISSEUR-1 — whose offer it is, so a walk for one supplier
   * reads only his. Immutable like the other two (an offer never changes
   * product: a second create is a collision). ABSENT on rows written before
   * this slice: such a row is read like before, and labelled by the walk
   * that reads it.
   */
  supplierId?: string;
}

export class OfferDO {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: OfferDoEnv = {},
  ) {}

  /**
   * STOCK-VRAI-1 (F-03) — of the orders the book says are still with the
   * supplier, the ones that took a unit off THIS counter (`vendu-`) and did not
   * give it back (`rendu-`). An order that never consumed here left no unit to
   * subtract.
   */
  private async compterEnAttente(ids: readonly string[]): Promise<number> {
    const cles = ids.flatMap((id) => [`vendu-${id}`, `rendu-${id}`]);
    const lus = new Set<string>();
    for (let i = 0; i < cles.length; i += GET_BATCH_MAX) {
      for (const k of (await this.state.storage.get(cles.slice(i, i + GET_BATCH_MAX))).keys()) lus.add(k);
    }
    return ids.filter((id) => lus.has(`vendu-${id}`) && !lus.has(`rendu-${id}`)).length;
  }

  async fetch(request: Request): Promise<Response> {
    if (estRestauration(request)) return repondreRestauration(request, this.state);
    const { pathname } = new URL(request.url);

    // ── offer-instance ops (idFromName(offerId)) ─────────────────────────────
    if (request.method === 'POST' && pathname === '/entry/create') {
      let cmd: CreateOfferCommand;
      try {
        cmd = (await request.json()) as CreateOfferCommand;
      } catch {
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      // CLE-FONDATEUR-1 (AUDIT-B+2 F-38) — a create with no draft is malformed
      // by name, not a TypeError deep in the book.
      if (cmd === null || typeof cmd !== 'object' || cmd.draft === null || typeof cmd.draft !== 'object') {
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      // …and prices that are not whole francs are malformed here too (verifier
      // MINOR): past this door the money kernel throws a RangeError, which must
      // stay an error — so the shape is refused BEFORE it, never caught after.
      // A commission below zero is the same kernel refusal (§5.4: C ≥ 0).
      const prix = cmd.draft as { basePrice?: unknown; resellerCommission?: unknown };
      if (!Number.isSafeInteger(prix.basePrice) || !Number.isSafeInteger(prix.resellerCommission) || (prix.resellerCommission as number) < 0) {
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      const current = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      let result: { decision: CreateOfferDecision; next?: OfferEntry };
      try {
        // STOCK-JOURNAL-1 — the SERVER clock stamps the declaration; the
        // command's own `asOf` is a device clock and never vouches for stock.
        result = decideCreateOffer(current, cmd, new Date().toISOString());
      } catch (err) {
        if (err instanceof OfferAvailableError) return Response.json({ error: 'malformed' }, { status: 400 });
        // F-38 — a shape the canon schemas refuse is malformed too: escaping as
        // an exception it became an unnamed 500 with no CORS header, which the
        // browser hides and the app read as « réseau », retrying forever.
        // Nothing broader is caught: a storage fault must never read as malformed.
        if ((err as { name?: unknown } | null)?.name === 'ZodError') {
          return Response.json({ error: 'malformed' }, { status: 400 });
        }
        throw err;
      }
      if (result.next) {
        // The `declare` row lands in the SAME batch as the entry (STOCK-JOURNAL-1):
        // an offer that exists without its first row would be a journal with a
        // hole at line one.
        const writes: Record<string, unknown> = { [ENTRY_KEY]: result.next };
        if (result.decision.status === 'created' && result.decision.row !== undefined) {
          writes[journalKey(result.decision.row.seq)] = result.decision.row;
        }
        await this.state.storage.put(writes);
      }
      return Response.json(result.decision);
    }
    // THE COMPLETION PATH — attach photographs to THIS offer after create.
    // Same shape as /entry/create: parse, decide (pure), persist iff `next`.
    // A schema violation in the assets is `malformed`, exactly as create treats
    // a bad product — the boundary refuses, it never stores a partial.
    if (request.method === 'POST' && pathname === '/entry/attach-assets') {
      let cmd: AttachAssetsCommand;
      try {
        cmd = (await request.json()) as AttachAssetsCommand;
      } catch {
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      const current = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      let result: { decision: AttachAssetsDecision; next?: OfferEntry };
      try {
        result = decideAttachAssets(current, cmd);
      } catch {
        // ProductAssetsSchema refused the shape — malformed, never stored
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      if (result.next) await this.state.storage.put(ENTRY_KEY, result.next);
      return Response.json(result.decision);
    }
    if (request.method === 'GET' && pathname === '/entry') {
      const entry = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      if (!entry) return Response.json({ error: 'not_found' }, { status: 404 });
      // B5.1 — EVERY READER SEES THE NET. `available` on the wire is the
      // physical counter minus the live holds, so the unit one buyer is paying
      // for is already gone from every other reseller's page (the projection,
      // his list, the inventory all read here). The counter itself is untouched
      // — the journal keeps describing it — and `heldUnits` says why the two
      // differ when they do. Derived on read, never stored.
      const held = heldUnits((await this.state.storage.get<StockHolds>(HOLDS_KEY)) ?? {}, new Date().toISOString());
      if (held === 0) return Response.json(entry);
      return Response.json({ ...entry, available: Math.max(0, entry.available - held), heldUnits: held });
    }

    /**
     * ═══ B5.1 (RESERVATION-FOURNISSEUR-1) — THE HOLD, and its release. ═══
     *
     * Shop+ asks for ONE unit while its buyer pays (`{reservationId, orderId}`
     * — its own reservation id, the chain's; the order id it derives from the
     * quote, so the confirmed sale can find this hold). Granted only while
     * `available − held ≥ 1`, decided inside this object, so concurrent asks
     * for the last unit are serialized by the runtime and exactly one is
     * granted — « no negative » by construction, « cannot oversell » proven on
     * workerd. Idempotent on the reservation id (the wire is at-least-once).
     * A refusal is BY NAME, 409 `insufficient_stock`, with the net count.
     *
     * WHO MAY ASK is decided at the composition root (Shop+'s intake
     * credential), exactly as for `/entry/consume`: this object holds one
     * offer and no caller identity.
     */
    if (request.method === 'POST' && pathname === '/entry/hold') {
      const body = (await request.json().catch(() => null)) as { reservationId?: unknown; orderId?: unknown; arretees?: unknown } | null;
      const reservationId = body?.reservationId;
      const orderId = body?.orderId;
      if (typeof reservationId !== 'string' || reservationId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'reservationId' }, { status: 400 });
      }
      if (typeof orderId !== 'string' || orderId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'orderId' }, { status: 400 });
      }
      const entry = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      if (!entry) return Response.json({ error: 'not_found' }, { status: 404 });
      const holds = (await this.state.storage.get<StockHolds>(HOLDS_KEY)) ?? {};
      // ALREADY SOLD: the confirmed sale of this order took its unit off this
      // counter (`vendu-`). A late or replayed ask must not set a SECOND unit
      // aside for an order that is paid — answered as done, nothing written,
      // and the hold it names ends now, so nothing waits on it.
      if ((await this.state.storage.get(`vendu-${orderId}`)) !== undefined) {
        const now = new Date().toISOString();
        return Response.json({ status: 'idempotent', reservationId, expiresAt: now, available: Math.max(0, entry.available - heldUnits(holds, now)) });
      }
      // A NEW HOLD ONLY ON A PRODUCT STILL ON SALE, by the product
      // page's own ladder (cut supplier, not approved, category stopped, out
      // of its dates, no photo, stock not reconfirmed): refused by the page's
      // reason, nothing touched. A hold already set aside for this same
      // reservation is kept — the buyer whose payment has started keeps her unit.
      const nowIso = new Date().toISOString();
      if (activeHolds(holds, nowIso)[reservationId] === undefined) {
        const page = buildSupplyProjection(entry.product, entry.offer, entry.available, nowIso, entry.assets, undefined, {
          confirmedAt: entry.stockConfirmedAt,
          dueMs: stockDueMs(this.env),
        }, new Set(Array.isArray(body?.arretees) ? (body.arretees as string[]) : []));
        if (!page.ok) return Response.json({ error: 'unavailable', reason: page.reason }, { status: 409 });
      }
      const d = decideHold(entry.available, holds, { reservationId, orderId }, new Date().toISOString(), stockHoldTtlMs(this.env));
      if (d.status === 'insufficient_stock') {
        // The sweep's result is kept even on a refusal: expired holds are gone.
        await this.state.storage.put(HOLDS_KEY, d.holds);
        return Response.json({ error: 'insufficient_stock', available: d.available }, { status: 409 });
      }
      await this.state.storage.put(HOLDS_KEY, d.holds);
      return Response.json({ status: d.status, reservationId, expiresAt: d.hold.expiresAt, available: d.available });
    }
    if (request.method === 'POST' && pathname === '/entry/hold-release') {
      const body = (await request.json().catch(() => null)) as { reservationId?: unknown } | null;
      const reservationId = body?.reservationId;
      if (typeof reservationId !== 'string' || reservationId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'reservationId' }, { status: 400 });
      }
      const entry = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      if (!entry) return Response.json({ error: 'not_found' }, { status: 404 });
      const holds = (await this.state.storage.get<StockHolds>(HOLDS_KEY)) ?? {};
      const now = new Date().toISOString();
      const d = decideHoldRelease(holds, reservationId, now);
      await this.state.storage.put(HOLDS_KEY, d.holds);
      return Response.json({ status: d.status, available: Math.max(0, entry.available - heldUnits(d.holds, now)) });
    }
    /**
     * STOCK-VENDU-1 — a provider-confirmed order consumed ONE unit of this
     * offer. Idempotent per `orderId` under a per-order marker key, because
     * the confirmed wire is at-least-once and a redelivery must never
     * decrement twice. The marker and the moved entry land in ONE batch put —
     * the DO's transactional storage makes « counted » and « remembered »
     * inseparable, so no crash window can double-count. The counter floors at
     * zero with the oversell flagged (`alreadyEmpty`) — the sale is a fact
     * that already happened; this route records it, never judges it.
     */
    if (request.method === 'POST' && pathname === '/entry/consume') {
      const body = (await request.json().catch(() => null)) as { orderId?: unknown } | null;
      const orderId = body?.orderId;
      if (typeof orderId !== 'string' || orderId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'orderId' }, { status: 400 });
      }
      const entry = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      if (!entry) return Response.json({ error: 'not_found' }, { status: 404 });
      const marker = `vendu-${orderId}`;
      // The marker REMEMBERS its oversell flag: the intake's register can fail
      // AFTER a consume, and the redelivery that repairs it must learn the
      // same truth the first consume saw — or an oversold sale would lose its
      // mark to a crash. (A `true` from a pre-flag deploy reads as not-empty.)
      const seen = await this.state.storage.get<{ alreadyEmpty?: boolean } | true>(marker);
      if (seen !== undefined) {
        return Response.json({
          status: 'idempotent',
          available: entry.available,
          alreadyEmpty: typeof seen === 'object' && seen.alreadyEmpty === true,
        });
      }
      const d = decideConsumeAvailable(entry);
      // STOCK-JOURNAL-1 — the `vendu` row rides the same atomic batch as the
      // moved counter and the marker: three facts, one write, no crash window.
      const now = new Date().toISOString();
      const { row, next } = journalRow(d.entry, 'vendu', entry.available, d.entry.available, now, { orderId });
      // B5.1 — THE HOLD BECOMES THE SALE. The unit this order held (found by
      // the order id Shop+ named at hold time) leaves the holds in the SAME
      // batch the counter moves in, so the net never double-counts: before,
      // net = counter − 1 (held); after, counter − 1 and nothing held. An
      // order that never held (an older flow, or a hold that expired before
      // the confirmed fact arrived) consumes exactly as before this slice.
      const holdsBefore = activeHolds((await this.state.storage.get<StockHolds>(HOLDS_KEY)) ?? {}, now);
      const matched = holdForOrder(holdsBefore, orderId, now);
      const { [matched?.reservationId ?? '']: _consumed, ...holdsAfter } = holdsBefore;
      await this.state.storage.put({
        [ENTRY_KEY]: next,
        [marker]: { alreadyEmpty: d.alreadyEmpty },
        [journalKey(row.seq)]: row,
        [HOLDS_KEY]: holdsAfter,
      });
      return Response.json({ status: 'consumed', available: next.available, alreadyEmpty: d.alreadyEmpty, ...(matched !== undefined ? { heldReservationId: matched.reservationId } : {}) });
    }
    /**
     * STOCK-VENDU-1b — the refused unit comes home (founder order 2026-08-23:
     * « fix all 3 »). Plus one, ONLY for an order that consumed HERE (the
     * `vendu-` marker — a refusal for an order that never decremented must
     * not inflate), idempotent under its own `rendu-` marker, both writes in
     * one atomic batch beside the moved entry.
     */
    if (request.method === 'POST' && pathname === '/entry/restock') {
      const body = (await request.json().catch(() => null)) as { orderId?: unknown } | null;
      const orderId = body?.orderId;
      if (typeof orderId !== 'string' || orderId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'orderId' }, { status: 400 });
      }
      const entry = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      if (!entry) return Response.json({ error: 'not_found' }, { status: 404 });
      if ((await this.state.storage.get(`vendu-${orderId}`)) === undefined) {
        return Response.json({ status: 'not_consumed' });
      }
      const marker = `rendu-${orderId}`;
      if ((await this.state.storage.get(marker)) !== undefined) {
        return Response.json({ status: 'idempotent', available: entry.available });
      }
      const moved = decideRestockAvailable(entry);
      // STOCK-JOURNAL-1 — the `rendu` row, same batch as the counter and marker.
      const { row, next } = journalRow(moved, 'rendu', entry.available, moved.available, new Date().toISOString(), { orderId });
      await this.state.storage.put({ [ENTRY_KEY]: next, [marker]: true, [journalKey(row.seq)]: row });
      return Response.json({ status: 'restocked', available: next.available });
    }

    /**
     * STOCK-JOURNAL-1 (B5.2) — « CONFIRMER LE STOCK », the challenge capture.
     * The founder TYPES the count from his console; equal to the counter it is
     * a `confirme` row, different it is an `ajuste` row and the counter is SET
     * to what he typed. Either way `stockConfirmedAt` restarts the
     * reconfirmation clock (server time). Idempotent per `commandId` under an
     * `ajust-` marker, like consume's `vendu-` — a retried tap must never
     * journal the same act twice. Row, marker and entry: ONE batch.
     *
     * ⚠ WHO MAY ASK IS DECIDED AT THE COMPOSITION ROOT (his ops credential),
     * exactly as retrait-acces states: this instance holds one offer and no
     * caller identity. The supplier's own confirm act is DEFERRED (LISTER-POUR:
     * he « edits nothing ») — when it comes, its door and its ownership check
     * come with it, not a speculative one here.
     */
    if (request.method === 'POST' && pathname === '/entry/stock') {
      const body = (await request.json().catch(() => null)) as { commandId?: unknown; available?: unknown; enAttente?: unknown } | null;
      const commandId = body?.commandId;
      if (typeof commandId !== 'string' || commandId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'commandId' }, { status: 400 });
      }
      const ids = idsEnAttente(body?.enAttente);
      if (ids === null) return Response.json({ error: 'malformed', param: 'enAttente' }, { status: 400 });
      const entry = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      if (!entry) return Response.json({ error: 'not_found' }, { status: 404 });
      const marker = `ajust-${commandId}`;
      if ((await this.state.storage.get(marker)) !== undefined) {
        return Response.json({ status: 'idempotent', available: entry.available, stockConfirmedAt: entry.stockConfirmedAt ?? null });
      }
      const available = typeof body?.available === 'number' ? body.available : Number.NaN;
      const enAttente = await this.compterEnAttente(ids);
      const d = decideConfirmStock(entry, { commandId, available, enAttente }, new Date().toISOString());
      if (d.status === 'refused') return Response.json({ error: d.reason, param: 'available' }, { status: 400 });
      await this.state.storage.put({ [ENTRY_KEY]: d.entry, [marker]: true, [journalKey(d.row.seq)]: d.row });
      return Response.json({
        status: d.status,
        available: d.entry.available,
        stockConfirmedAt: d.entry.stockConfirmedAt,
        compte: available,
        enAttente,
      });
    }

    /**
     * STOCK-VRAI-1 (F-03) — how many of the named orders are parcels sold HERE
     * and not come home: the number his count sheet shows before he types.
     * Read-only; the confirm act counts again with the same rule.
     */
    if (request.method === 'POST' && pathname === '/entry/attente') {
      const body = (await request.json().catch(() => null)) as { enAttente?: unknown } | null;
      const ids = idsEnAttente(body?.enAttente);
      if (ids === null) return Response.json({ error: 'malformed', param: 'enAttente' }, { status: 400 });
      const entry = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      if (!entry) return Response.json({ error: 'not_found' }, { status: 404 });
      return Response.json({ enAttente: await this.compterEnAttente(ids) });
    }

    /**
     * STOCK-VRAI-1 (F-12) — « Prolonger d'un an ». The decision is pure
     * (`decideProlonger`); idempotent per `commandId` under a `prolonge-`
     * marker written in the same batch, so a retried tap extends once.
     */
    if (request.method === 'POST' && pathname === '/entry/prolonger') {
      const body = (await request.json().catch(() => null)) as { commandId?: unknown } | null;
      const commandId = body?.commandId;
      if (typeof commandId !== 'string' || commandId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'commandId' }, { status: 400 });
      }
      const entry = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      if (!entry) return Response.json({ error: 'not_found' }, { status: 404 });
      const marker = `prolonge-${commandId}`;
      if ((await this.state.storage.get(marker)) !== undefined) {
        return Response.json({ status: 'idempotent', expiry: entry.offer.expiry, version: entry.offer.version });
      }
      const next = decideProlonger(entry, new Date().toISOString());
      await this.state.storage.put({ [ENTRY_KEY]: next, [marker]: true });
      return Response.json({ status: 'prolonge', expiry: next.offer.expiry, version: next.offer.version });
    }

    // STOCK-JOURNAL-1 — the journal READ: every row this offer ever wrote, in
    // sequence order (the zero-padded keys make the storage walk the order),
    // beside the live counter and the last confirmation. Read-only, append-only:
    // there is no route that edits or removes a row. No door reaches it
    // (NOTES-VRAIES): the tests ask the object itself.
    if (request.method === 'GET' && pathname === '/entry/journal') {
      const entry = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      if (!entry) return Response.json({ error: 'not_found' }, { status: 404 });
      const listed = await this.state.storage.list<StockJournalRow>({ prefix: JOURNAL_PREFIX });
      return Response.json({
        offerId: entry.offerId,
        available: entry.available,
        stockConfirmedAt: entry.stockConfirmedAt ?? null,
        rows: [...listed.values()],
      });
    }

    /**
     * RETRAIT-ACCÈS (founder order 2026-08-11) — take this offer off sale
     * because its supplier's access was cut, or put it back after a re-mint.
     *
     * THE DECISION IS PURE AND LIVES IN `src/retrait-acces.ts`; this route only
     * loads, applies and stores. `changed:false` means the entry already had
     * the outcome asked for, so a replay is free and a walk over hundreds of
     * offers writes only the ones that actually move.
     *
     * ⚠ THE SUPPLIER IS NOT CHECKED HERE, and that is deliberate: this instance
     * holds one offer and cannot know whose walk it belongs to. The scoping is
     * done by the caller that walks the index (`/offers/retrait-acces`), which
     * is the only thing with the index and the supplier id in hand.
     */
    if (request.method === 'POST' && (pathname === '/entry/retrait-acces' || pathname === '/entry/restauration-acces')) {
      const body = (await request.json().catch(() => null)) as { at?: unknown } | null;
      const current = await this.state.storage.get<OfferEntry>(ENTRY_KEY);
      if (!current) return Response.json({ changed: false, reason: 'not_found' }, { status: 404 });
      const next =
        pathname === '/entry/retrait-acces'
          ? retirerPourAcces(current, typeof body?.at === 'string' ? body.at : new Date().toISOString())
          : restaurerApresAcces(current);
      if (next === null) return Response.json({ changed: false });
      await this.state.storage.put(ENTRY_KEY, next);
      return Response.json({ changed: true, status: next.offer.status });
    }

    // OFFER-DELETE-1 (founder feature 2026-07-27): remove this offer's entry.
    // Storage-level removal — NO canon shape changes; the answer says whether
    // anything existed so the router can report deleted vs idempotent.
    if (request.method === 'POST' && pathname === '/entry/delete') {
      const existed = (await this.state.storage.get<OfferEntry>(ENTRY_KEY)) !== undefined;
      // STOCK-JOURNAL-1 — the journal goes WITH the record it describes. An
      // erased offer with a ghost journal is « erased as a word » (the
      // purge's own objection), and a re-created offer under the same id would
      // otherwise start writing `seq 1` over an older row.
      const rows = await this.state.storage.list({ prefix: JOURNAL_PREFIX });
      // CHUNKED to the platform's documented per-call cap (128 keys): a long
      // journal must never make its offer undeletable — by this point the
      // pointer and the index row are already gone, and a throw here would
      // strand the entry as an unreachable ghost on every replay (verifier).
      const keys = [ENTRY_KEY, ...rows.keys()];
      for (let i = 0; i < keys.length; i += DELETE_BATCH_MAX) {
        await this.state.storage.delete(keys.slice(i, i + DELETE_BATCH_MAX));
      }
      return Response.json({ existed });
    }

    // ── pv-pointer-instance ops (idFromName('pv:'+productVersionId)) ─────────
    if (request.method === 'PUT' && pathname === '/pointer') {
      let ptr: PvPointer & { remplace?: string };
      try {
        ptr = (await request.json()) as PvPointer & { remplace?: string };
      } catch {
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      // CLE-FONDATEUR-1 (AUDIT-B+2 F-34) — PUT-IF-ABSENT (or the same offer).
      // A different offer may take the pointer only when the router has seen
      // its holder GONE and names it in `remplace` — checked here, inside the
      // one object that owns the pointer, so two creates cannot both win.
      const tient = await this.state.storage.get<PvPointer>(POINTER_KEY);
      if (tient !== undefined && tient.offerId !== ptr.offerId && tient.offerId !== ptr.remplace) {
        return Response.json({ error: 'product_version_taken' }, { status: 409 });
      }
      await this.state.storage.put(POINTER_KEY, { offerId: ptr.offerId } satisfies PvPointer);
      return Response.json({ ok: true });
    }
    if (request.method === 'GET' && pathname === '/pointer') {
      const ptr = await this.state.storage.get<PvPointer>(POINTER_KEY);
      if (!ptr) return Response.json({ error: 'not_found' }, { status: 404 });
      return Response.json(ptr);
    }
    // OFFER-DELETE-1: drop the pv→offer pointer (kills the single read first).
    if (request.method === 'POST' && pathname === '/pointer/delete') {
      await this.state.storage.delete(POINTER_KEY);
      return Response.json({ ok: true });
    }

    // ── stops-instance ops (idFromName('arrets')) — ARRET-CATEGORIE-1 ─────────
    if (request.method === 'GET' && pathname === '/arrets') {
      const { categories } = (await this.state.storage.get<Arrets>(ARRETS_KEY)) ?? RIEN_ARRETE;
      return Response.json({ ok: true, categories });
    }
    if (request.method === 'POST' && pathname === '/arrets') {
      const acte = lireActe(await request.json().catch(() => null));
      if (acte === null) return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
      const avant = (await this.state.storage.get<Arrets>(ARRETS_KEY)) ?? RIEN_ARRETE;
      const d = deciderArret(avant, acte, new Date().toISOString());
      // The list and the line that says what changed it, in one write.
      if (d !== null) await this.state.storage.put({ [ARRETS_KEY]: d.arrets, [arretKey(d.ligne.seq)]: d.ligne });
      return Response.json({ ok: true, categories: (d?.arrets ?? avant).categories });
    }

    // ── directory-index-instance ops (idFromName('index')) — the admin list ───
    if (request.method === 'PUT' && pathname === '/index/add') {
      let row: IndexRow;
      try {
        row = (await request.json()) as IndexRow;
      } catch {
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      const list = (await this.state.storage.get<IndexRow[]>(INDEX_KEY)) ?? [];
      const sid = typeof row.supplierId === 'string' && row.supplierId !== '' ? row.supplierId : undefined;
      const deja = list.find((r) => r.offerId === row.offerId);
      if (deja === undefined) {
        list.push({ offerId: row.offerId, productVersionId: row.productVersionId, ...(sid !== undefined ? { supplierId: sid } : {}) });
        await this.state.storage.put(INDEX_KEY, list);
      } else if (deja.supplierId === undefined && sid !== undefined) {
        // an idempotent replay of an old create labels the row it repairs
        deja.supplierId = sid;
        await this.state.storage.put(INDEX_KEY, list);
      }
      return Response.json({ ok: true });
    }
    // ETIQUETTE-FOURNISSEUR-1 — labels learnt by a walk that read the entries.
    // A row already labelled keeps its label: an offer's supplier never changes.
    if (request.method === 'PUT' && pathname === '/index/etiqueter') {
      const body = (await request.json().catch(() => null)) as { etiquettes?: unknown } | null;
      if (!Array.isArray(body?.etiquettes)) return Response.json({ error: 'malformed' }, { status: 400 });
      const lues = new Map<string, string>();
      for (const e of body.etiquettes as { offerId?: unknown; supplierId?: unknown }[]) {
        if (typeof e?.offerId === 'string' && typeof e.supplierId === 'string' && e.supplierId !== '') lues.set(e.offerId, e.supplierId);
      }
      const list = (await this.state.storage.get<IndexRow[]>(INDEX_KEY)) ?? [];
      let change = false;
      for (const r of list) {
        const sid = lues.get(r.offerId);
        if (r.supplierId === undefined && sid !== undefined) { r.supplierId = sid; change = true; }
      }
      if (change) await this.state.storage.put(INDEX_KEY, list);
      return Response.json({ ok: true });
    }
    if (request.method === 'GET' && pathname === '/index') {
      const list = (await this.state.storage.get<IndexRow[]>(INDEX_KEY)) ?? [];
      return Response.json(list);
    }
    // OFFER-DELETE-1: remove one offer's row. Filter-and-put, dedup-safe like
    // /index/add — removing an absent row is a no-op, so replays are free.
    if (request.method === 'PUT' && pathname === '/index/remove') {
      let row: { offerId: string };
      try {
        row = (await request.json()) as { offerId: string };
      } catch {
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      const list = (await this.state.storage.get<IndexRow[]>(INDEX_KEY)) ?? [];
      const next = list.filter((r) => r.offerId !== row.offerId);
      if (next.length !== list.length) await this.state.storage.put(INDEX_KEY, next);
      return Response.json({ ok: true });
    }

    return Response.json({ error: 'not_found' }, { status: 404 });
  }
}

interface Env {
  OFFER: DurableObjectNamespace;
  /** STOCK-JOURNAL-1 TEST KNOB — lower-only, see `stockDueMs`. Never set in wrangler.toml. */
  STOCK_RECONFIRM_DUE_MS?: string;
  /** B5.1 TEST KNOB — lower-only, see `stockHoldTtlMs`. Never set in wrangler.toml. */
  STOCK_HOLD_TTL_MS?: string;
}

const offerStub = (env: Env, offerId: string): DurableObjectStub =>
  env.OFFER.get(env.OFFER.idFromName(offerId));
const pvStub = (env: Env, productVersionId: string): DurableObjectStub =>
  env.OFFER.get(env.OFFER.idFromName(`pv:${productVersionId}`));
// The single directory-index instance. ONE object, written only on offer
// creation and read only by the founder's admin list — a contention profile
// utterly unlike the per-productVersion pointers, which sit on the READ path and
// are touched by every wire pull. That difference is why the single-object choice
// (rejected for the pointer) is correct here (JOURNAL — do not "fix" one to match
// the other). A single index has a size ceiling — irrelevant at this scale, not
// infinite.
const indexStub = (env: Env): DurableObjectStub =>
  env.OFFER.get(env.OFFER.idFromName('index'));

/**
 * ARRET-CATEGORIE-1 — the one object that holds the stop list. On its own, not
 * inside `index`: a rewind of the index must never bring back an old list of
 * stops, nor forget one.
 */
const arretsStub = (env: Env): DurableObjectStub =>
  env.OFFER.get(env.OFFER.idFromName('arrets'));

/**
 * How long a buyer's payment waits for the stop list. Shop+ gives the whole ask
 * for her unit 2 seconds, then starts her payment with nothing set aside.
 */
const ARRETS_ATTENTE_MS = 500;

/**
 * The stop list, or null when it cannot be read — before `limite`, when the
 * caller cannot wait. Asked twice, each time through a new stub: an object reset
 * by a deploy fails one call and answers the next.
 */
async function lireArrets(env: Env, limite: AbortSignal | null = null): Promise<readonly CategorieArretee[] | null> {
  for (let essai = 0; essai < 2; essai += 1) {
    try {
      const res = await arretsStub(env).fetch(new Request('https://do/arrets', { signal: limite }));
      if (res.status === 200) return ((await res.json()) as { categories: CategorieArretee[] }).categories;
    } catch {
      // asked once more
    }
  }
  return null;
}
const nomsArretes = (categories: readonly CategorieArretee[]): Set<string> => new Set(categories.map((c) => c.category));
const arretsIllisibles = (): Response => Response.json({ ok: false, reason: 'arrets_unavailable' }, { status: 503 });

const forward = async (res: Response, status = res.status): Promise<Response> =>
  new Response(await res.text(), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * ═══ CATALOGUE-PAGES-1 (AUDIT-B+2 F-05) — EVERY WALK, ONE PAGE AT A TIME ═══
 *
 * Each walk costs one Durable Object call per offer, inside ONE request, and
 * the platform bounds the calls a request may make (50 on the Free plan — the
 * repo's own model, `PHOTO_LOOKUP_MAX`). Near 50 offers his lists, the access
 * cut and the erase stopped at the same place on every replay. So a caller may
 * now ask for a PAGE: at most `max` index rows, continuing after the row whose
 * offerId it names.
 *
 * NO `limit` IS THE OLD ANSWER, BYTE FOR BYTE — the whole list, no `next` — so a
 * console page still cached on a phone keeps working after this deploys.
 *
 * THE CURSOR IS AN offerId, NEVER AN OFFSET, and the walk keeps the index's own
 * order (the order his Produits tab shows). A cursor row deleted between two
 * pages cannot be continued from honestly, so it answers 409 `curseur_perdu`
 * and the caller starts the sweep again — never a guessed position that could
 * skip a product.
 */
function pageDeLIndex(
  rows: readonly IndexRow[],
  limitRaw: string | null,
  cursorRaw: string | null,
  max: number,
  garder: (r: IndexRow) => boolean = () => true,
): { readonly rows: readonly IndexRow[]; readonly next?: string } | { readonly refus: Response } {
  if (limitRaw === null) return { rows: rows.filter(garder) };
  const n = Number(limitRaw);
  if (!Number.isInteger(n) || n < 1) return { refus: Response.json({ error: 'malformed', param: 'limit' }, { status: 400 }) };
  let start = 0;
  if (cursorRaw !== null && cursorRaw !== '') {
    // Found in the WHOLE index: a cursor row this walk has since learnt is
    // someone else's still marks the place.
    const at = rows.findIndex((r) => r.offerId === cursorRaw);
    if (at < 0) return { refus: Response.json({ error: 'curseur_perdu' }, { status: 409 }) };
    start = at + 1;
  }
  const page: IndexRow[] = [];
  let i = start;
  for (; i < rows.length && page.length < Math.min(n, max); i += 1) if (garder(rows[i]!)) page.push(rows[i]!);
  return page.length > 0 && rows.slice(i).some(garder) ? { rows: page, next: page[page.length - 1]!.offerId } : { rows: page };
}

/**
 * ETIQUETTE-FOURNISSEUR-1 — a walk for one supplier reads HIS rows and the rows
 * nobody has labelled yet (read exactly as before); every other supplier's
 * labelled row is passed over without a call. Once the index is labelled, a
 * cut, a re-mint or an erase touches his products alone.
 */
const siennesOuSansEtiquette = (supplierId: string) => (r: IndexRow): boolean =>
  r.supplierId === undefined || r.supplierId === supplierId;

/**
 * Hands the index the labels a walk learnt from the entries it read — one call,
 * only when there is something to learn. A label not written now (the call
 * failed) is simply learnt again by the next walk that reads that entry, so the
 * walk's own answer never depends on it.
 */
async function etiqueter(env: Env, apprises: readonly IndexRow[]): Promise<void> {
  if (apprises.length === 0) return;
  try {
    await indexStub(env).fetch(
      new Request('https://do/index/etiqueter', { method: 'PUT', body: JSON.stringify({ etiquettes: apprises }) }),
    );
  } catch {
    // learnt again by the next walk — see above
  }
}

/**
 * CATALOGUE-PAGES-1 (F-05) — THE ERASE, ONE PAGE PER REQUEST. The same
 * OFFER-DELETE-1 order per offer as the whole-list erase below it; what
 * changes is how much one request may do, and what a failure hands back.
 *
 * `verifier: true` is the F-33 read-only pass, paged: it removes nothing and
 * refuses by name if a buyer holds any of his units. The console runs it over
 * the whole index BEFORE the first deleting page, so « read everything first,
 * remove nothing » still holds — and a deleting page re-checks its own offers
 * before touching any of them.
 *
 * THE CURSOR IS THE LAST ROW THIS WALK LEFT STANDING. His rows leave the index
 * as it walks, so « after the last row of the page » may no longer exist; the
 * last row KEPT (someone else's, or an orphan) always does, and everything
 * between it and the page's end is gone. None kept yet: from the start again.
 *
 * A FAILURE MID-PAGE STILL HANDS BACK THE REFS OF EVERY OFFER ALREADY ERASED
 * (502 `purge_partielle`): those records are gone for good, and a replay could
 * never name their photographs again — they would stay readable at their url
 * forever. The console destroys what it is given, then asks again.
 */
async function purgerUnePage(
  env: Env,
  supplierId: string,
  tout: readonly IndexRow[],
  body: { readonly limit?: unknown; readonly cursor?: unknown; readonly verifier?: unknown },
): Promise<Response> {
  const verifier = body.verifier === true;
  const page = pageDeLIndex(
    tout, bodyParam(body.limit), bodyParam(body.cursor), verifier ? LIST_PAGE_MAX : PURGE_PAGE_MAX, siennesOuSansEtiquette(supplierId),
  );
  if ('refus' in page) return page.refus;
  const siens: { row: IndexRow; entry: OfferEntry }[] = [];
  const apprises: IndexRow[] = [];
  for (const r of page.rows) {
    const eRes = await offerStub(env, r.offerId).fetch(new Request('https://do/entry'));
    if (eRes.status !== 200) continue; // an orphaned row is skipped, and stays
    const entry = (await eRes.json()) as OfferEntry & { heldUnits?: number };
    if (entry.product.supplierId !== supplierId) {
      if (r.supplierId === undefined) apprises.push({ ...r, supplierId: entry.product.supplierId });
      continue;
    }
    if (typeof entry.heldUnits === 'number' && entry.heldUnits > 0) {
      return Response.json({ error: 'paiement_en_cours' }, { status: 409 });
    }
    siens.push({ row: r, entry });
  }
  // Only rows that STAY are labelled: his leave the index on this page.
  await etiqueter(env, apprises);
  if (verifier) {
    return Response.json(page.next === undefined ? { ok: true, verifie: true } : { ok: true, verifie: true, next: page.next });
  }
  const refs: string[] = [];
  let supprimes = 0;
  try {
    for (const { row: r, entry } of siens) {
      const ptrRes = await pvStub(env, entry.product.id).fetch(new Request('https://do/pointer'));
      if (ptrRes.status === 200) {
        const ptr = (await ptrRes.json()) as PvPointer;
        if (ptr.offerId === r.offerId) {
          await pvStub(env, entry.product.id).fetch(new Request('https://do/pointer/delete', { method: 'POST' }));
        }
      }
      await indexStub(env).fetch(
        new Request('https://do/index/remove', { method: 'PUT', body: JSON.stringify({ offerId: r.offerId }) }),
      );
      // Collected the moment its index row is gone: from here no read and no
      // replay can reach this offer again (OFFER-DELETE-1's « die after 2 »),
      // so if the next call fails these refs are the only road to its photos.
      const a = entry.assets;
      for (const m of [a?.heroSquare, a?.heroVertical, a?.proof, ...(a?.detail ?? []), a?.video]) {
        if (m !== undefined && typeof m.ref === 'string' && m.ref.startsWith('media/')) refs.push(m.ref);
      }
      const delRes = await offerStub(env, r.offerId).fetch(new Request('https://do/entry/delete', { method: 'POST' }));
      if (((await delRes.json()) as { existed: boolean }).existed) supprimes += 1;
    }
  } catch {
    return Response.json(
      { ok: false, error: 'purge_partielle', supplierId, supprimes, refs: [...new Set(refs)] },
      { status: 502 },
    );
  }
  const fini = page.next === undefined;
  // The last row still standing at or before this page's end: his are gone,
  // everyone else's (read or passed over) and every orphan stay. None since
  // the cursor: the cursor itself, which stayed.
  const effaces = new Set(siens.map((x) => x.row.offerId));
  const depart = typeof body.cursor === 'string' && body.cursor !== '' ? tout.findIndex((r) => r.offerId === body.cursor) : -1;
  const fin = page.rows.length > 0 ? tout.findIndex((r) => r.offerId === page.rows[page.rows.length - 1]!.offerId) : -1;
  let garde = depart >= 0 ? tout[depart]!.offerId : undefined;
  for (let i = fin; i > depart; i -= 1) {
    if (!effaces.has(tout[i]!.offerId)) { garde = tout[i]!.offerId; break; }
  }
  return Response.json({
    ok: true, supplierId, supprimes, refs: [...new Set(refs)], fini,
    ...(!fini && garde !== undefined ? { cursor: garde } : {}),
  });
}

/** The index, the stop list, one entry read per row: 2 + 40 calls, + 1 when the page learnt labels (+ 1 when the stop list is asked twice). */
const LIST_PAGE_MAX = 40;
/** The access cut reads AND writes each row: 1 + 2 × 20 calls (+ 1 for labels learnt), plus the code act. */
const RETRAIT_PAGE_MAX = 20;
/** The erase's five calls per offer (entry, pointer read, pointer delete, index, entry delete): 1 + 5 × 8 (+ 1 for labels learnt). */
const PURGE_PAGE_MAX = 8;
/** Entries a walk asks at once: the 20 of `PHOTO_LOOKUP_MAX` (fulfillment-do.ts), the book's own concurrent-read bound. */
const LECTURES_EN_VOL = 20;

/**
 * LECTURE-ENSEMBLE-1 — one act per row, `LECTURES_EN_VOL` rows at a time, the
 * answers in the rows' order. One after another, a page of 40 was 41 trips
 * long. A row that fails fails the walk, as it did one by one.
 */
async function parLots<T>(rows: readonly IndexRow[], acte: (r: IndexRow) => Promise<T>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < rows.length; i += LECTURES_EN_VOL) {
    out.push(...(await Promise.all(rows.slice(i, i + LECTURES_EN_VOL).map(acte))));
  }
  return out;
}
/** A row's entry, or null when its offer is gone: an orphaned index row is honestly skipped. */
async function entreeDe(env: Env, r: IndexRow): Promise<OfferEntry | null> {
  const eRes = await offerStub(env, r.offerId).fetch(new Request('https://do/entry'));
  return eRes.status === 200 ? ((await eRes.json()) as OfferEntry) : null;
}

const pageParams = (url: string): [string | null, string | null] => {
  const q = new URL(url).searchParams;
  return [q.get('limit'), q.get('cursor')];
};
const bodyParam = (v: unknown): string | null => (typeof v === 'string' || typeof v === 'number' ? String(v) : null);

/**
 * Router — the durable offer surface:
 *   POST /offers                       create (+ writes the pv pointer AND the index row on 'created')
 *   GET  /supply-entry/:productVersionId  the READ resolution — pointer → offer entry (or 404) [internal, via the store shim]
 *   GET  /offers?supplierId=…          THE SUPPLIER LIST — his own offers, scope REQUIRED (400 names it)
 * The DO name IS the offerId (or 'pv:'+productVersionId, or 'index'); one
 * authority per offer by construction. POST /offers + GET /supply-entry are
 * reached through the store shim; GET /offers is the founder's key-gated admin
 * list (the gate is at the composition root — worker/index.ts — since the write
 * gate skips GETs).
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (request.method === 'POST' && pathname === '/offers') {
      const cmd = (await request.clone().json().catch(() => null)) as CreateOfferCommand | null;
      if (
        cmd == null ||
        typeof cmd.offerId !== 'string' ||
        cmd.product == null ||
        typeof (cmd.product as { id?: unknown }).id !== 'string'
      ) {
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      // CLE-FONDATEUR-1 (AUDIT-B+2 F-34) — A PRODUCT VERSION BELONGS TO ONE
      // OFFER. A new offerId naming a version a LIVE offer already holds used
      // to take the pointer over: Shop+ then served the new name and price
      // under the old id, and paid orders went to the new supplier. Refused by
      // name BEFORE anything is created. A pointer whose offer is gone is
      // stale, and the create may take it — named in `remplace` so the
      // pointer's own object can check it atomically.
      let remplace: string | undefined;
      const tient = await pvStub(env, cmd.product.id).fetch(new Request('https://do/pointer'));
      if (tient.ok) {
        const { offerId: tenant } = (await tient.json()) as PvPointer;
        if (tenant !== cmd.offerId) {
          const vivant = await offerStub(env, tenant).fetch(new Request('https://do/entry'));
          if (vivant.ok) {
            return Response.json({ status: 'refused', reason: 'product_version_taken' } satisfies CreateOfferDecision);
          }
          remplace = tenant;
        }
      }
      // THE INDEX ROW FIRST. « Supprimer définitivement » finds a supplier's
      // products through the index only, so the row is written before the
      // record it names: whatever step a publish stops at, the erase still
      // reaches what was written. A row whose record never landed is skipped
      // by every walk, and the replay of the same command writes the record.
      const rangee = JSON.stringify({
        offerId: cmd.offerId,
        productVersionId: cmd.product.id,
        // ETIQUETTE-FOURNISSEUR-1 — born labelled.
        ...(typeof (cmd.product as { supplierId?: unknown }).supplierId === 'string'
          ? { supplierId: (cmd.product as { supplierId: string }).supplierId }
          : {}),
      });
      await indexStub(env).fetch(new Request('https://do/index/add', { method: 'PUT', body: rangee }));
      const res = await offerStub(env, cmd.offerId).fetch(
        new Request('https://do/entry/create', { method: 'POST', body: JSON.stringify(cmd) }),
      );
      const decision = (await res.clone().json()) as CreateOfferDecision;
      // A create that did not land leaves no row behind — a refusal, and a shape
      // the record calls malformed (its answer carries no status at all) —
      // unless this id already names a record.
      const tenu = decision.status === 'created' || decision.status === 'idempotent' || decision.status === 'collision';
      if (!tenu && (await offerStub(env, cmd.offerId).fetch(new Request('https://do/entry'))).status === 404) {
        await indexStub(env).fetch(
          new Request('https://do/index/remove', { method: 'PUT', body: JSON.stringify({ offerId: cmd.offerId }) }),
        );
      }
      // THE POINTER AND THE INDEX ROW LAND ON 'created' **AND** 'idempotent'
      // (device incident 2026-07-26 — a published product invisible in
      // Produits). These are TWO writes to TWO DOs with no transaction across
      // them: a router that dies between /entry/create and /index/add leaves an
      // ORPHAN — an honestly-published entry no list can ever see, because the
      // index IS the enumeration (name-addressed DOs cannot be listed). The old
      // 'created'-only condition made every retry SKIP the repair: the entry
      // already existed, so the one command that could have healed the index
      // walked past it. Both target writes are dedup-safe (/index/add checks
      // `some(offerId)`; the pointer PUT rewrites the same value), so replaying
      // them is free — every idempotent replay is now a repair.
      if (decision.status === 'created' || decision.status === 'idempotent') {
        const pose = await pvStub(env, decision.entry.product.id).fetch(
          new Request('https://do/pointer', {
            method: 'PUT',
            body: JSON.stringify({ offerId: cmd.offerId, ...(remplace !== undefined ? { remplace } : {}) }),
          }),
        );
        // Lost a race to another create for the same version (only possible
        // with the founder's own key, twice at once): refused by name, and no
        // index row — this entry stays unreachable rather than a second face
        // for one product.
        if (pose.status === 409) {
          await indexStub(env).fetch(
            new Request('https://do/index/remove', { method: 'PUT', body: JSON.stringify({ offerId: cmd.offerId }) }),
          );
          return Response.json({ status: 'refused', reason: 'product_version_taken' } satisfies CreateOfferDecision);
        }
        // The record's own label repairs a row an older release wrote without one.
        await indexStub(env).fetch(
          new Request('https://do/index/add', {
            method: 'PUT',
            body: JSON.stringify({
              offerId: cmd.offerId,
              productVersionId: decision.entry.product.id,
              supplierId: decision.entry.product.supplierId,
            }),
          }),
        );
      }
      return forward(res);
    }

    // THE COMPLETION PATH at the router — POST /offers/assets, body carries the
    // offerId (matching the create route's body-addressing; the DO name IS the
    // offerId). Behind the SAME write gate as POST /offers (the composition root
    // gates every non-safe method before any dispatch).
    if (request.method === 'POST' && pathname === '/offers/assets') {
      const cmd = (await request.clone().json().catch(() => null)) as AttachAssetsCommand | null;
      if (cmd == null || typeof cmd.offerId !== 'string' || typeof cmd.commandId !== 'string' || cmd.assets == null) {
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      const res = await offerStub(env, cmd.offerId).fetch(
        new Request('https://do/entry/attach-assets', { method: 'POST', body: JSON.stringify(cmd) }),
      );
      // No pointer/index writes: the offer already exists; only its entry changed.
      return forward(res);
    }

    // OFFER-DELETE-1 (founder feature 2026-07-27: *"delete from produits and it
    // will be removed from shop+ as well"*). The command carries all three
    // identifiers, so the router never needs the entry to clean up — a replay
    // against an already-deleted offer still walks every removal.
    //
    // THE ORDER IS THE FAIL-SAFETY (three DOs, no transaction across them):
    //   1. pointer  — kills the single supply read first (Shop+'s per-pv wire);
    //   2. index    — kills every enumeration (admin list + supply collection);
    //   3. entry    — the record itself, LAST.
    // The partial states are NOT all invisible (verifier correction 2026-07-27
    // — an earlier version of this comment claimed they were). Die after 1 and
    // the offer is STILL VISIBLE on both list wires: index row and entry are
    // intact, only the per-pv read answers 404 — visible, and re-deletable,
    // until a replay finishes the walk. Die after 2 and the orphan entry IS
    // unreachable on every read wire (lists enumerate the index, whose row is
    // gone; the single read walks the pointer, gone → the same honest 404).
    // Every removal is a no-op once its target is gone, so ANY replay
    // converges the walk. The entry goes LAST so the deleted/idempotent answer
    // is read off the record's real existence at the end of the walk.
    if (request.method === 'POST' && pathname === '/offers/delete') {
      const cmd = (await request.clone().json().catch(() => null)) as
        | { commandId?: unknown; offerId?: unknown; productVersionId?: unknown }
        | null;
      if (
        cmd == null ||
        typeof cmd.commandId !== 'string' ||
        typeof cmd.offerId !== 'string' ||
        typeof cmd.productVersionId !== 'string'
      ) {
        return Response.json({ error: 'malformed' }, { status: 400 });
      }
      // REMBOURSABLE-1 (AUDIT-B+2 F-33) — NOT WHILE A BUYER IS PAYING FOR A
      // UNIT. Her payment can confirm inside the hold after the delete, and
      // her paid order would then register with no product and no supplier —
      // an order no supplier sees and his board cannot name. Read-only and
      // BEFORE any removal, so a refusal leaves the offer exactly as it was;
      // the hold lapses on its own within the hold window.
      const pre = await offerStub(env, cmd.offerId).fetch(new Request('https://do/entry'));
      if (pre.status === 200) {
        const held = ((await pre.json()) as { heldUnits?: unknown }).heldUnits;
        if (typeof held === 'number' && held > 0) return Response.json({ error: 'unite_reservee' }, { status: 409 });
      }
      // GUARD: only drop the pointer if it still points at THIS offer — a pv
      // whose pointer was since rebound to another offer must keep it.
      const ptrRes = await pvStub(env, cmd.productVersionId).fetch(new Request('https://do/pointer'));
      if (ptrRes.status === 200) {
        const ptr = (await ptrRes.json()) as PvPointer;
        if (ptr.offerId === cmd.offerId) {
          await pvStub(env, cmd.productVersionId).fetch(
            new Request('https://do/pointer/delete', { method: 'POST' }),
          );
        }
      }
      await indexStub(env).fetch(
        new Request('https://do/index/remove', { method: 'PUT', body: JSON.stringify({ offerId: cmd.offerId }) }),
      );
      const delRes = await offerStub(env, cmd.offerId).fetch(
        new Request('https://do/entry/delete', { method: 'POST' }),
      );
      const { existed } = (await delRes.json()) as { existed: boolean };
      return Response.json({ status: existed ? 'deleted' : 'idempotent', offerId: cmd.offerId });
    }

    /**
     * ═══ PURGE-FOURNISSEUR — ERASE ONE SUPPLIER'S WHOLE CATALOGUE ═══
     *
     * Founder, 2026-08-11: « add a button to remove and erase completely the
     * supplier and all its products. » IRREVERSIBLE, unlike RETRAIT-ACCÈS, and
     * every guard that makes it safe to offer lives at the composition root
     * (`effacerFournisseur`): his ops credential, the supplier must ALREADY be
     * cut off, and he must have NO paid orders. This route is the hands, not
     * the judgement.
     *
     * IT REUSES THE OFFER-DELETE-1 ORDER, per offer, exactly — pointer, then
     * index, then entry. That order is the fail-safety across three durable
     * objects with no transaction between them, and a purge that invented its
     * own order would be a second, less-tested delete.
     *
     * IT RETURNS THE MEDIA REFS IT ORPHANED, and that is load-bearing: this
     * service cannot reach the media Worker (different deployable, and the
     * revoke credential is the founder's alone, never in this Worker's env). So
     * the caller that HAS that credential — his console — destroys the bytes.
     * Erasing the records and silently leaving every photograph readable at its
     * url would be « erased » as a word, not as a fact.
     */
    if (request.method === 'POST' && pathname === '/offers/purge-fournisseur') {
      const body = (await request.json().catch(() => null)) as
        | { supplierId?: unknown; limit?: unknown; cursor?: unknown; verifier?: unknown }
        | null;
      const supplierId = body?.supplierId;
      if (typeof supplierId !== 'string' || supplierId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'supplierId' }, { status: 400 });
      }
      const idxRes = await indexStub(env).fetch(new Request('https://do/index'));
      const tout = (await idxRes.json()) as IndexRow[];
      if (body?.limit !== undefined) return purgerUnePage(env, supplierId, tout, body);
      const rows = tout.filter(siennesOuSansEtiquette(supplierId));
      // REMBOURSABLE-1 (AUDIT-B+2 F-33) — READ EVERYTHING FIRST, remove
      // nothing, and refuse the whole purge while a buyer holds any one of his
      // units: her payment may still confirm, and her order would register
      // with no product and no supplier. Each entry is read once, as before.
      const siens: { row: IndexRow; entry: OfferEntry }[] = [];
      const apprises: IndexRow[] = [];
      for (const r of rows) {
        const eRes = await offerStub(env, r.offerId).fetch(new Request('https://do/entry'));
        if (eRes.status !== 200) continue; // an orphaned index row is honestly skipped
        const entry = (await eRes.json()) as OfferEntry & { heldUnits?: number };
        if (entry.product.supplierId !== supplierId) {
          // ETIQUETTE-FOURNISSEUR-1 (verifier MINOR 1) — the rows that stay are learnt here too.
          if (r.supplierId === undefined) apprises.push({ ...r, supplierId: entry.product.supplierId });
          continue;
        }
        if (typeof entry.heldUnits === 'number' && entry.heldUnits > 0) {
          return Response.json({ error: 'paiement_en_cours' }, { status: 409 });
        }
        siens.push({ row: r, entry });
      }
      await etiqueter(env, apprises);
      const refs: string[] = [];
      let supprimes = 0;
      for (const { row: r, entry } of siens) {
        // EVERY ref this product owns, the MASTER excluded — it never left the
        // device, so there is nothing at a url to destroy (`private/device/…`).
        const a = entry.assets;
        for (const m of [a?.heroSquare, a?.heroVertical, a?.proof, ...(a?.detail ?? []), a?.video]) {
          if (m !== undefined && typeof m.ref === 'string' && m.ref.startsWith('media/')) refs.push(m.ref);
        }
        // …the same three removals as OFFER-DELETE-1, in the same order.
        const ptrRes = await pvStub(env, entry.product.id).fetch(new Request('https://do/pointer'));
        if (ptrRes.status === 200) {
          const ptr = (await ptrRes.json()) as PvPointer;
          if (ptr.offerId === r.offerId) {
            await pvStub(env, entry.product.id).fetch(new Request('https://do/pointer/delete', { method: 'POST' }));
          }
        }
        await indexStub(env).fetch(
          new Request('https://do/index/remove', { method: 'PUT', body: JSON.stringify({ offerId: r.offerId }) }),
        );
        const delRes = await offerStub(env, r.offerId).fetch(new Request('https://do/entry/delete', { method: 'POST' }));
        if (((await delRes.json()) as { existed: boolean }).existed) supprimes += 1;
      }
      return Response.json({ ok: true, supplierId, supprimes, refs: [...new Set(refs)] });
    }

    // THE SUPPLIER LIST — key-gated at the composition root (a GET, so the write
    // gate skips it). Reads the write-once index, then the LIVE fields off each
    // offer entry, so the list can never show stale state. No seller-net: money
    // stays a preview.
    //
    // **SCOPE IS REQUIRED, AND ITS ABSENCE IS A 400 THAT NAMES IT** (founder
    // ruling 2026-07-25). `IndexRow` carries no supplierId and the index DO is
    // global, so a scope-less list is EVERY supplier's offers. That is invisible
    // while one supplier exists and fails OPEN the day a second does — the same
    // class as the `/supply-projections` prefix hazard. Refusing beats returning
    // empty: an empty list is indistinguishable from « you have no products »,
    // which is the one confusion the empty states exist to prevent.
    //
    // The refusal comes BEFORE the index read: a malformed request does no work.
    if (request.method === 'GET' && pathname === '/offers') {
      const supplierId = new URL(request.url).searchParams.get('supplierId');
      if (supplierId === null || supplierId.trim() === '') {
        return Response.json({ error: 'missing_supplier_id', param: 'supplierId' }, { status: 400 });
      }
      const [idxRes, arrets] = await Promise.all([indexStub(env).fetch(new Request('https://do/index')), lireArrets(env)]);
      if (arrets === null) return arretsIllisibles();
      const page = pageDeLIndex(
        (await idxRes.json()) as IndexRow[], ...pageParams(request.url), LIST_PAGE_MAX, siennesOuSansEtiquette(supplierId),
      );
      if ('refus' in page) return page.refus;
      const entries: OfferEntry[] = [];
      const apprises: IndexRow[] = [];
      for (const [i, entry] of (await parLots(page.rows, (r) => entreeDe(env, r))).entries()) {
        if (entry === null) continue;
        const r = page.rows[i]!;
        if (r.supplierId === undefined) apprises.push({ ...r, supplierId: entry.product.supplierId });
        entries.push(entry);
      }
      await etiqueter(env, apprises);
      // Filtering, the wire-order refs and the ladder-derived `hiddenReason` all
      // live in the PURE builder, so they are testable without a DO.
      const list = buildSupplierList(supplierId, entries, new Date().toISOString(), stockDueMs(env), nomsArretes(arrets));
      return Response.json(page.next === undefined ? list : { ...list, next: page.next });
    }

    /**
     * STOCK-JOURNAL-1 — the founder's confirm act, body-addressed by
     * `offerId` (the DO name IS the offerId, the create route's convention).
     * Gated at the composition root on HIS ops credential; this router is
     * never reachable from outside it.
     */
    if (request.method === 'POST' && pathname === '/offers/stock') {
      const raw = await request.text();
      const cmd = ((): { offerId?: unknown } | null => {
        try {
          return JSON.parse(raw) as { offerId?: unknown };
        } catch {
          return null;
        }
      })();
      if (cmd === null || typeof cmd.offerId !== 'string' || cmd.offerId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'offerId' }, { status: 400 });
      }
      const res = await offerStub(env, cmd.offerId).fetch(
        new Request('https://do/entry/stock', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json' } }),
      );
      return forward(res); // status preserved — 404 unknown, 400 invalid_qty
    }
    /**
     * STOCK-VRAI-1 — three INTERNAL doors for the composition root, which holds
     * the order book this router does not: the entry (whose product and
     * supplier the book is asked about), the waiting-parcel count his count
     * sheet shows, and « Prolonger d'un an ». Gated there on his ops credential,
     * like `/offers/stock`; never dispatched from outside it.
     */
    if (request.method === 'GET' && pathname === '/offers/entree') {
      const offerId = new URL(request.url).searchParams.get('offerId');
      if (offerId === null || offerId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'offerId' }, { status: 400 });
      }
      return forward(await offerStub(env, offerId).fetch(new Request('https://do/entry')));
    }
    if (request.method === 'POST' && (pathname === '/offers/stock/attente' || pathname === '/offers/prolonger')) {
      const raw = await request.text();
      const offerId = ((): unknown => {
        try {
          return (JSON.parse(raw) as { offerId?: unknown }).offerId;
        } catch {
          return undefined;
        }
      })();
      if (typeof offerId !== 'string' || offerId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'offerId' }, { status: 400 });
      }
      const route = pathname === '/offers/prolonger' ? '/entry/prolonger' : '/entry/attente';
      return forward(
        await offerStub(env, offerId).fetch(
          new Request(`https://do${route}`, { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json' } }),
        ),
      );
    }

    // INVENTAIRE-COMPLET — EVERY offer, each tagged with its supplier. Auth is
    // the composition root's (his ops credential), exactly as the paid-order
    // book's is; this router is never reachable from outside it.
    if (request.method === 'GET' && pathname === '/offers/inventaire') {
      const [idxRes, arrets] = await Promise.all([indexStub(env).fetch(new Request('https://do/index')), lireArrets(env)]);
      if (arrets === null) return arretsIllisibles();
      const page = pageDeLIndex((await idxRes.json()) as IndexRow[], ...pageParams(request.url), LIST_PAGE_MAX);
      if ('refus' in page) return page.refus;
      const entries: OfferEntry[] = [];
      const apprises: IndexRow[] = [];
      for (const [i, entry] of (await parLots(page.rows, (r) => entreeDe(env, r))).entries()) {
        if (entry === null) continue;
        const r = page.rows[i]!;
        if (r.supplierId === undefined) apprises.push({ ...r, supplierId: entry.product.supplierId });
        entries.push(entry);
      }
      // ETIQUETTE-FOURNISSEUR-1 — his Produits tab reads every entry: the one
      // read that labels the whole index, a page at a time.
      await etiqueter(env, apprises);
      const inv = buildFullInventory(entries, new Date().toISOString(), stockDueMs(env), nomsArretes(arrets));
      return Response.json(page.next === undefined ? inv : { ...inv, next: page.next });
    }

    /**
     * ARRET-CATEGORIE-1 — the founder reads and turns the stop list here (his
     * key, at the composition root); the selling road reads it here too,
     * through the store port.
     */
    if (pathname === '/offers/categories-arretees' && request.method === 'GET') {
      const categories = await lireArrets(env);
      return categories === null ? arretsIllisibles() : Response.json({ ok: true, categories });
    }
    if (pathname === '/offers/categories-arretees' && request.method === 'POST') {
      return forward(await arretsStub(env).fetch(new Request('https://do/arrets', { method: 'POST', body: await request.text() })));
    }

    /**
     * RETRAIT-ACCÈS — the WALK. `POST /offers/retrait-acces` and
     * `POST /offers/restauration-acces`, body `{supplierId, at}`.
     *
     * It walks the INDEX, exactly as the inventory read does, because the index
     * is the only thing that knows every offer that exists — the code registry
     * (a different durable object) knows only who may log in. That split is
     * what let a revoked supplier's products keep selling: the two were never
     * joined, and this route is the join.
     *
     * ONE ENTRY READ, ONE CONDITIONAL WRITE. Entries belonging to anyone else
     * are skipped without a write; an entry already in the asked-for state
     * answers `changed:false` and is not stored again. The answer counts what
     * actually moved so the caller can report a real number rather than a hope.
     *
     * AN ORPHANED INDEX ROW IS SKIPPED, honestly — the same rule every other
     * walk here follows: one missing offer must not fail the whole act.
     */
    if (
      request.method === 'POST' &&
      (pathname === '/offers/retrait-acces' || pathname === '/offers/restauration-acces')
    ) {
      const body = (await request.json().catch(() => null)) as
        | { supplierId?: unknown; at?: unknown; limit?: unknown; cursor?: unknown }
        | null;
      const supplierId = body?.supplierId;
      if (typeof supplierId !== 'string' || supplierId.trim() === '') {
        return Response.json({ error: 'malformed', param: 'supplierId' }, { status: 400 });
      }
      const at = typeof body?.at === 'string' ? body.at : new Date().toISOString();
      const idxRes = await indexStub(env).fetch(new Request('https://do/index'));
      const page = pageDeLIndex(
        (await idxRes.json()) as IndexRow[], bodyParam(body?.limit), bodyParam(body?.cursor), RETRAIT_PAGE_MAX, siennesOuSansEtiquette(supplierId),
      );
      if ('refus' in page) return page.refus;
      const retrait = pathname === '/offers/retrait-acces';
      let changed = 0;
      const apprises: IndexRow[] = [];
      await parLots(page.rows, async (r) => {
        const entry = await entreeDe(env, r);
        if (entry === null) return;
        if (r.supplierId === undefined) apprises.push({ ...r, supplierId: entry.product.supplierId });
        if (entry.product.supplierId !== supplierId) return;
        // F-05 — already in the asked-for state: no second call spent on it
        // (the object would answer `changed:false` anyway, by the same rule).
        if ((retrait ? retirerPourAcces(entry, at) : restaurerApresAcces(entry)) === null) return;
        const res = await offerStub(env, r.offerId).fetch(
          new Request(`https://do${retrait ? '/entry/retrait-acces' : '/entry/restauration-acces'}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ at }),
          }),
        );
        if (res.status === 200 && ((await res.json()) as { changed?: boolean }).changed === true) changed += 1;
      });
      await etiqueter(env, apprises);
      return Response.json(page.next === undefined ? { ok: true, supplierId, changed } : { ok: true, supplierId, changed, next: page.next });
    }

    // DISCOVERY (SLICE B) — every supply entry, RAW. The collection analogue of
    // `/supply-entry/:pv` below, deliberately symmetric so `DurableOfferStore`
    // stays a thin client with no DO addressing of its own.
    //
    // IT JUDGES NOTHING. No eligibility filtering happens here: the refusal ladder
    // is applied above by the SAME `serveProjection` the single read uses. An
    // orphaned index row (offer gone) is honestly SKIPPED, exactly as the admin
    // list already does — a 404 for one offer must not fail the whole collection.
    //
    // READ IN BATCHES, EACH READ ON ITS OWN. One by one, a catalogue of a few
    // hundred products outlasts Shop+'s 2 s wait for this answer; and one
    // object that throws (a reset during a deploy) must cost that product
    // alone. A read that fails leaves its product OUT of this answer — never
    // an older copy of it — and the reader treats a missing product as « not
    // read », not as taken off sale.
    if (request.method === 'GET' && pathname === '/supply-entries') {
      const idxRes = await indexStub(env).fetch(new Request('https://do/index'));
      const rows = (await idxRes.json()) as IndexRow[];
      const entries: OfferEntry[] = [];
      for (let i = 0; i < rows.length; i += LECTURES_EN_VOL) {
        const lot = await Promise.all(
          rows.slice(i, i + LECTURES_EN_VOL).map(async (r): Promise<OfferEntry | null> => {
            try {
              const eRes = await offerStub(env, r.offerId).fetch(new Request('https://do/entry'));
              return eRes.status === 200 ? ((await eRes.json()) as OfferEntry) : null;
            } catch {
              return null;
            }
          }),
        );
        for (const e of lot) if (e !== null) entries.push(e);
      }
      return Response.json(entries);
    }

    const m = /^\/supply-entry\/([^/]+)$/.exec(pathname);
    if (m && request.method === 'GET') {
      const productVersionId = decodeURIComponent(m[1]!);
      const ptrRes = await pvStub(env, productVersionId).fetch(new Request('https://do/pointer'));
      if (ptrRes.status === 404) return Response.json({ error: 'not_found' }, { status: 404 });
      const ptr = (await ptrRes.json()) as PvPointer;
      const res = await offerStub(env, ptr.offerId).fetch(new Request('https://do/entry'));
      // an orphaned pointer (offer gone) reads as the SAME honest not-found
      if (res.status === 404) return Response.json({ error: 'not_found' }, { status: 404 });
      return forward(res, 200);
    }

    /**
     * STOCK-VENDU-1 — the write resolution: pointer → the per-offer DO's own
     * `/entry/consume`, deliberately symmetric with `/supply-entry/:pv` so the
     * store adapter stays a thin client. INTERNAL ONLY: this router is fetched
     * by the composition root behind the Bearer-gated fulfillment intake — the
     * public worker never routes this path, so nothing outside the confirmed-
     * order wire can move a counter (the e2e pins that 404).
     */
    const mc = /^\/supply-consume\/([^/]+)$/.exec(pathname);
    if (mc && request.method === 'POST') {
      const productVersionId = decodeURIComponent(mc[1]!);
      const ptrRes = await pvStub(env, productVersionId).fetch(new Request('https://do/pointer'));
      if (ptrRes.status === 404) return Response.json({ error: 'not_found' }, { status: 404 });
      const ptr = (await ptrRes.json()) as PvPointer;
      const res = await offerStub(env, ptr.offerId).fetch(
        new Request('https://do/entry/consume', { method: 'POST', body: await request.text(), headers: { 'Content-Type': 'application/json' } }),
      );
      if (res.status === 404) return Response.json({ error: 'not_found' }, { status: 404 });
      return forward(res); // status preserved — a malformed body must stay a 400
    }

    /**
     * B5.1 — the hold and its release, resolved pointer → the per-offer
     * object, symmetric with consume and restock. INTERNAL ONLY: the
     * composition root gates both on Shop+'s intake credential and forwards
     * here; the public worker routes neither path.
     */
    const mh = /^\/supply-hold\/([^/]+)$/.exec(pathname);
    if (mh && request.method === 'POST') {
      const productVersionId = decodeURIComponent(mh[1]!);
      const [ptrRes, arrets] = await Promise.all([
        pvStub(env, productVersionId).fetch(new Request('https://do/pointer')),
        lireArrets(env, AbortSignal.timeout(ARRETS_ATTENTE_MS)),
      ]);
      if (ptrRes.status === 404) return Response.json({ error: 'not_found' }, { status: 404 });
      const ptr = (await ptrRes.json()) as PvPointer;
      // ARRET-CATEGORIE-1 — the object that holds the unit decides, by its own
      // ladder; the stops ride with the ask. When they cannot be read, or not in
      // time, the ask goes on without them: Shop+ starts her payment on any answer
      // but a « no », so a unit left on the shelf could only be sold twice.
      if (arrets === null) {
        createLogger({ service: SERVICE_NAME, correlationId: crypto.randomUUID() }).warn('category_stops_unread', { productVersionId });
      }
      const demande = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const res = await offerStub(env, ptr.offerId).fetch(
        new Request('https://do/entry/hold', {
          method: 'POST',
          body: JSON.stringify({ ...demande, arretees: (arrets ?? []).map((c) => c.category) }),
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      if (res.status === 404) return Response.json({ error: 'not_found' }, { status: 404 });
      return forward(res); // 409 insufficient_stock and 400 malformed stay what they are
    }
    const mhr = /^\/supply-hold-release\/([^/]+)$/.exec(pathname);
    if (mhr && request.method === 'POST') {
      const productVersionId = decodeURIComponent(mhr[1]!);
      const ptrRes = await pvStub(env, productVersionId).fetch(new Request('https://do/pointer'));
      if (ptrRes.status === 404) return Response.json({ error: 'not_found' }, { status: 404 });
      const ptr = (await ptrRes.json()) as PvPointer;
      const res = await offerStub(env, ptr.offerId).fetch(
        new Request('https://do/entry/hold-release', { method: 'POST', body: await request.text(), headers: { 'Content-Type': 'application/json' } }),
      );
      if (res.status === 404) return Response.json({ error: 'not_found' }, { status: 404 });
      return forward(res);
    }

    // STOCK-VENDU-1b — the restock resolution, same shape and same internal-only
    // reach as consume: the public worker routes neither.
    const mr = /^\/supply-restock\/([^/]+)$/.exec(pathname);
    if (mr && request.method === 'POST') {
      const productVersionId = decodeURIComponent(mr[1]!);
      const ptrRes = await pvStub(env, productVersionId).fetch(new Request('https://do/pointer'));
      if (ptrRes.status === 404) return Response.json({ error: 'not_found' }, { status: 404 });
      const ptr = (await ptrRes.json()) as PvPointer;
      const res = await offerStub(env, ptr.offerId).fetch(
        new Request('https://do/entry/restock', { method: 'POST', body: await request.text(), headers: { 'Content-Type': 'application/json' } }),
      );
      if (res.status === 404) return Response.json({ error: 'not_found' }, { status: 404 });
      return forward(res);
    }

    return Response.json({ error: 'not_found' }, { status: 404 });
  },
};
