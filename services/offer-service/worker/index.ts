import offerRouter, { OfferDO } from './offer-do.js';
import { BOOK_NAME, FulfillmentDO, ORDER_ID_MINTED, champRefuse, nomDErreur, forwardOpsCodeAdmin, forwardSupplierAct, handleDeliveredIntake, handleEcranArreteVu, handleOrderConfirmedIntake, handlePackageLostIntake, handleRefusedIntake, handleOrderAnnuler, handleOrderCoursierAbsent, handleOrderEvidence, handleOrderRetirer, handlePaidOrdersList, handleRelance, handleRetards, handleSupplierCodesList, handleSupplierContactSet, handleSupplierContactsList, handleSupplierLieuSet, resolveSupplierIdByCode, supplierHasActiveCode, supplierPeutEtreNomme, garderLesPhotos, lireBorne, type MediaPhoto } from './fulfillment-do.js';
import { StockHoldMessageV1Schema, StockReleaseMessageV1Schema } from '@platform/contracts';
import { CORRELATION_HEADER, createLogger, makeHealthFetch, type LogSink } from '@boutik/observability';
import { makeSupplyFetch, OPAQUE_MEDIA_REF, SERVICE_NAME } from '../src/supply-endpoint.js';
import { handleSupplyGrouping } from '../src/supply-grouping.js';
import { stockDueMs } from '../src/stock-freeze.js';
import { attestedTier, type AttestedSuppliersEnv } from '../src/attested-suppliers.js';
import { stockHoldTtlMs } from '../src/stock-hold.js';
import { resolveOfferStore } from '../src/offer-store.js';
import { tientRestauration } from './restauration.js';
import { admis, admisFondateur, refusLimite, type Limiteur } from './limite.js';
import {
  founderKey,
  isWrite,
  rejectUnauthorizedBearer,
  rejectUnauthorizedSupplyRead,
  type SupplyReadAuthEnv,
} from './auth.js';

/**
 * THE COMBINED WORKER (BOUTIK-OFFER-DURABLE-1, mirroring shop-plus's
 * one-combined-Worker deploy ruling). One deployable =
 * index.ts's service routes + the Durable Object class, under one wrangler.toml
 * and one URL. The DO input-gating still serializes per object; the only
 * composition-root indirection is the namespace→fetcher SHIM below, so the
 * tested `DurableOfferStore` stays fetch-based and untouched.
 *
 * wrangler binds this class by its exported name.
 */
export { OfferDO, FulfillmentDO };

/**
 * ═══ RETRAIT-ACCÈS — THE JOIN (founder order 2026-08-11) ═══
 *
 * « their products and their chip on boutik+ gets removed as well when they have
 * been cut access. »
 *
 * A supplier's CODE lives in the fulfillment durable object; his OFFERS live in
 * the offer one. Nothing joined them, so revoking a code closed the door and
 * left the shelves stocked: he could not log in, and his products kept selling
 * on Shop+ and kept sitting on Produits. THIS FUNCTION IS THAT JOIN, and it is
 * at the composition root because the composition root is the only place that
 * holds both objects.
 *
 * ORDER MATTERS AND IS THE SAFE ONE. The code act runs FIRST and its answer is
 * what the caller gets:
 *   · revoke → then retire his offers. If the retirement half fails, the door
 *     is still shut (nobody is let in on a half-done act) and a replayed revoke
 *     finishes the job — the walk is idempotent by construction.
 *   · mint → then restore the offers that THIS act had retired, and nothing
 *     else (the mark in `OfferEntry.retraitAcces` is the whole test). Giving a
 *     brand-new supplier a code restores nothing, which is correct.
 *
 * THE PRODUCTS ARE NEVER DELETED — see `src/retrait-acces.ts`. Retired means
 * off sale and off his screens, reversibly; a mis-click costs nothing permanent.
 *
 * ⚠ THE SECOND HALF IS BEST-EFFORT AND SAYS SO IN THE ANSWER (`produits`): a
 * count when the walk ran, `null` when it could not. Reporting a number nobody
 * measured is the failure this project refuses.
 */
/**
 * ═══ PURGE-FOURNISSEUR — THE ERASE, AND THE THREE THINGS THAT GUARD IT ═══
 *
 * Founder, 2026-08-11: « add a button to remove and erase completely the
 * supplier and all its products. » This one does not come back, so what makes
 * it safe to OFFER is not the act — it is what has to be true first:
 *
 *   1. HIS CREDENTIAL — checked at the route above, like every act here.
 *   2. HE MUST ALREADY BE CUT OFF. Erasing is a second, deliberate step after
 *      « couper l'accès », never a single tap that can destroy a live
 *      supplier's whole catalogue by accident.
 *   3. HE MUST HAVE NO PAID ORDER. Money history is what makes a supplier
 *      un-erasable: an order book naming a product nobody can describe is a
 *      ledger with a hole in it, and this project does not put holes in
 *      ledgers to tidy a screen. REFUSED BY NAME so the console can say why.
 *
 * ORDER: catalogue FIRST, registry row LAST. Erasing the row first would leave
 * a catalogue nobody could attribute — and every step is idempotent, so a
 * replay after a failure finishes the job rather than half-undoing it.
 *
 * ⚠ WHAT THIS CANNOT ERASE, STATED RATHER THAN IMPLIED: the photographs' BYTES
 * are destroyed by the CONSOLE, not here — the media revoke credential is the
 * founder's alone and never enters this Worker's env, so this route hands back
 * the refs it orphaned and his console destroys them. And even then, revocation
 * is BOUNDED-LATENCY, never instant: a copy already in an edge or browser cache
 * keeps answering for up to its TTL (an hour). Nothing about this act is a
 * promise that no byte exists anywhere from this second onward.
 */
async function effacerFournisseur(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { supplierId?: unknown; etape?: unknown; cursor?: unknown } | null;
  const supplierId = body?.supplierId;
  if (typeof supplierId !== 'string' || supplierId.trim() === '') {
    return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
  }
  const etape = body?.etape;
  if (etape !== undefined && etape !== 'verifier' && etape !== 'effacer') {
    return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
  }
  // ⚠ `BOOK_NAME`, IMPORTED — never a literal. A hand-typed name addresses a
  // DIFFERENT, empty durable object: every guard fact would come back false and
  // the erase would refuse everything with `inconnu`, forever, silently.
  const book = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  const faitsRes = await book.fetch(
    new Request('https://do/supplier/effacable', { method: 'POST', body: JSON.stringify({ supplierId }) }),
  );
  const faits = (await faitsRes.json().catch(() => null)) as
    | { connu?: boolean; coupe?: boolean; aDesCommandes?: boolean; carte?: boolean }
    | null;
  if (faits !== null && faits.connu !== true && faits.carte === true && faits.aDesCommandes !== true) {
    // A contact card an older release left with no supplier row: no catalogue
    // or row is left to erase, only his name and number — taken here.
    if (etape === 'verifier') return Response.json({ ok: true, supplierId, verifie: true });
    const carte = await book.fetch(
      new Request('https://do/code/effacer', { method: 'POST', body: JSON.stringify({ supplierId }) }),
    );
    if (!carte.ok) return Response.json({ ok: false, reason: 'registre_echoue', supprimes: 0, refs: [] }, { status: 502 });
    return Response.json({ ok: true, supplierId, supprimes: 0, refs: [], ...(etape === 'effacer' ? { fini: true } : {}) });
  }
  if (faits === null || faits.connu !== true) {
    return Response.json({ ok: false, reason: 'inconnu' }, { status: 404 });
  }
  if (faits.coupe !== true) {
    // GUARD 2 — cut him off first. Named, so the screen can say what to do.
    return Response.json({ ok: false, reason: 'acces_actif' }, { status: 409 });
  }
  if (faits.aDesCommandes === true) {
    // GUARD 3 — the ledger wins over tidiness, always.
    return Response.json({ ok: false, reason: 'a_des_commandes' }, { status: 409 });
  }

  // CATALOGUE-PAGES-1 (F-05) — every guard above runs again on EVERY page, so a
  // supplier re-admitted or paid between two pages stops the erase there.
  const cursor = typeof body?.cursor === 'string' && body.cursor !== '' ? body.cursor : undefined;
  const purge = await offerRouter.fetch(
    new Request('https://do/offers/purge-fournisseur', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplierId,
        ...(etape !== undefined ? { limit: etape === 'verifier' ? 40 : 8, verifier: etape === 'verifier' } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
      }),
    }),
    env,
  );
  if (purge.status === 409 && etape !== undefined) {
    const raison = ((await purge.clone().json().catch(() => null)) as { error?: unknown } | null)?.error;
    // The cursor row went between two pages: start the sweep again.
    if (raison === 'curseur_perdu') return Response.json({ ok: false, reason: 'curseur_perdu' }, { status: 409 });
  }
  if (purge.status === 409) {
    // REMBOURSABLE-1 (AUDIT-B+2 F-33) — a buyer is paying for one of his units
    // right now; the purge refused BEFORE removing anything. Named, so the
    // screen can say « try again in a quarter of an hour ».
    return Response.json({ ok: false, reason: 'paiement_en_cours' }, { status: 409 });
  }
  if (!purge.ok) {
    // THE ROW SURVIVES A FAILED PURGE. Erasing it here would orphan whatever
    // the walk did not reach, with nothing left to attribute it to. A paged
    // failure still hands back the refs of what it already erased (F-05).
    const partiel = (await purge.json().catch(() => null)) as { supprimes?: unknown; refs?: unknown } | null;
    const refsPartiels = Array.isArray(partiel?.refs) ? partiel.refs.filter((r): r is string => typeof r === 'string') : [];
    return Response.json(
      etape === undefined
        ? { ok: false, reason: 'purge_echouee' }
        : { ok: false, reason: 'purge_echouee', supprimes: typeof partiel?.supprimes === 'number' ? partiel.supprimes : 0, refs: refsPartiels },
      { status: 502 },
    );
  }
  if (etape === 'verifier') {
    const v = (await purge.json()) as { next?: unknown };
    return Response.json({ ok: true, supplierId, verifie: true, ...(typeof v.next === 'string' ? { suite: v.next } : {}) });
  }
  const { supprimes, refs, fini, cursor: suite } = (await purge.json()) as { supprimes: number; refs: string[]; fini?: boolean; cursor?: string };
  if (etape === 'effacer' && fini !== true) {
    // More of his catalogue after this page: the registry row waits for the last one.
    return Response.json({ ok: true, supplierId, supprimes, refs, fini: false, ...(suite !== undefined ? { suite } : {}) });
  }

  const efface = await book.fetch(
    new Request('https://do/code/effacer', { method: 'POST', body: JSON.stringify({ supplierId }) }),
  );
  if (!efface.ok) return Response.json({ ok: false, reason: 'registre_echoue', supprimes, refs }, { status: 502 });

  // `refs` travels so his console can destroy the bytes with the credential
  // this Worker deliberately does not hold.
  return Response.json({ ok: true, supplierId, supprimes, refs, ...(etape === 'effacer' ? { fini: true } : {}) });
}

/**
 * CATALOGUE-PAGES-1 (AUDIT-B+2 F-05) — the product half of a cut or a re-mint,
 * ONE PAGE PER REQUEST. The walk used to run over the whole index inside the
 * code act's own request and stopped near 50 offers at the same place on every
 * replay, leaving a cut supplier's later products on sale. A console that asks
 * with `?limit=` gets the first page and a `suite` cursor; this door walks the
 * rest, one page per call.
 *
 * IT RE-CHECKS THE DOOR BEFORE EVERY PAGE: a « couper » continued after he
 * re-minted the code would take a live supplier's products off sale, and a
 * re-mint continued after he cut again would put a cut supplier's back on.
 * Either mismatch is refused by name (`acces_change`) and walks nothing.
 */
async function walkAcces(
  env: Env,
  acte: 'mint' | 'revoke',
  supplierId: string,
  limit: string | null,
  cursor: string | null,
): Promise<{ produits: number | null; next?: string; perdu?: true }> {
  const chemin = acte === 'revoke' ? '/offers/retrait-acces' : '/offers/restauration-acces';
  try {
    const walk = await offerRouter.fetch(
      new Request(`https://do${chemin}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierId,
          at: new Date().toISOString(),
          ...(limit !== null ? { limit } : {}),
          ...(cursor !== null ? { cursor } : {}),
        }),
      }),
      env,
    );
    if (!walk.ok) {
      // A cursor whose offer left the index between two pages is not a
      // failure to hide inside `produits: null`: the caller restarts the walk.
      const raison = ((await walk.json().catch(() => null)) as { error?: unknown } | null)?.error;
      return raison === 'curseur_perdu' ? { produits: null, perdu: true } : { produits: null };
    }
    const r = (await walk.json()) as { changed?: number; next?: unknown };
    return { produits: r.changed ?? null, ...(typeof r.next === 'string' && r.next !== '' ? { next: r.next } : {}) };
  } catch {
    return { produits: null }; // best-effort; the code act already stands, and a replay finishes it
  }
}

async function suiteAcces(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { supplierId?: unknown; acte?: unknown; cursor?: unknown } | null;
  const supplierId = body?.supplierId;
  const acte = body?.acte;
  const cursor = body?.cursor;
  // No cursor walks from the start — the console's « Finir » after a walk it could not complete.
  if (typeof supplierId !== 'string' || supplierId.trim() === '' || (acte !== 'revoke' && acte !== 'mint') || (cursor !== undefined && typeof cursor !== 'string')) {
    return Response.json({ ok: false, reason: 'malformed' }, { status: 400 });
  }
  if ((await supplierHasActiveCode(env, supplierId)) !== (acte === 'mint')) {
    return Response.json({ ok: false, reason: 'acces_change' }, { status: 409 });
  }
  const { produits, next, perdu } = await walkAcces(env, acte, supplierId, '20', typeof cursor === 'string' && cursor !== '' ? cursor : null);
  if (perdu === true) return Response.json({ ok: false, reason: 'curseur_perdu' }, { status: 409 });
  return Response.json({ ok: true, supplierId, produits, ...(next !== undefined ? { suite: next } : {}) });
}

async function acteSurAcces(request: Request, env: Env, acte: 'mint' | 'revoke'): Promise<Response> {
  const limit = new URL(request.url).searchParams.get('limit');
  const raw = await request.text();
  const supplierId = ((): string | null => {
    try {
      const b = JSON.parse(raw) as { supplierId?: unknown };
      return typeof b.supplierId === 'string' && b.supplierId.trim() !== '' ? b.supplierId : null;
    } catch {
      return null;
    }
  })();
  const codeRes = await forwardOpsCodeAdmin(
    new Request(request.url, { method: 'POST', body: raw }),
    env,
    acte === 'mint' ? '/code/mint' : '/code/revoke',
  );
  // A REFUSED CODE ACT TOUCHES NO PRODUCT. Retiring a catalogue on the strength
  // of a malformed request would be the worst kind of side effect.
  if (!codeRes.ok || supplierId === null) return codeRes;

  // No `?limit=` (a console page from before CATALOGUE-PAGES-1): the whole walk, as before.
  const { produits, next } = await walkAcces(env, acte, supplierId, limit === null ? null : '20', null);
  const body = (await codeRes.json()) as Record<string, unknown>;
  return Response.json({ ...body, produits, ...(next !== undefined ? { suite: next } : {}) }, { status: codeRes.status });
}

function lireObjet(raw: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(raw);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * STOCK-VRAI-1 (AUDIT-B+2 F-03) — THE JOIN the stock count needs: the offer
 * names its product and supplier, the order book names which of those sales
 * are still parcels in his hands. Each read has one home; this is where both
 * bindings live. A book that does not answer refuses the count (503) rather
 * than let it set the counter without the subtraction.
 */
async function colisEnAttente(env: Env, offerId: string): Promise<{ ids: string[] } | { refus: Response }> {
  const eRes = await offerRouter.fetch(new Request(`https://do/offers/entree?offerId=${encodeURIComponent(offerId)}`), env);
  if (eRes.status === 404) return { refus: Response.json({ error: 'not_found' }, { status: 404 }) };
  const entry = (await eRes.json().catch(() => null)) as { product?: { id?: unknown; supplierId?: unknown } } | null;
  const pv = entry?.product?.id;
  const supplierId = entry?.product?.supplierId;
  if (eRes.status !== 200 || typeof pv !== 'string' || typeof supplierId !== 'string') {
    return { refus: Response.json({ error: 'offre_indisponible' }, { status: 503 }) };
  }
  // ⚠ `BOOK_NAME`, IMPORTED — a hand-typed name would address an empty book and subtract nothing.
  const book = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  let res: Response;
  try {
    res = await book.fetch(
      new Request('https://do/attente-ramassage', { method: 'POST', body: JSON.stringify({ supplierId, productVersionId: pv }) }),
    );
  } catch {
    return { refus: Response.json({ error: 'carnet_indisponible' }, { status: 503 }) };
  }
  const body = (await res.json().catch(() => null)) as { ok?: unknown; orderIds?: unknown } | null;
  if (res.status !== 200 || body?.ok !== true || !Array.isArray(body.orderIds)) {
    return { refus: Response.json({ error: 'carnet_indisponible' }, { status: 503 }) };
  }
  return { ids: body.orderIds.filter((id): id is string => typeof id === 'string' && id !== '') };
}

/**
 * FOUNDER CHOICE 1 (batch 21) — BEFORE A UNIT IS SET ASIDE, the order book
 * decides whether this supplier may have one more open order (his switch,
 * off until he turns it on). A supplier on his checked list is never asked
 * about. `pose` names the supplier whose one place this ask has just taken,
 * so a refusal at the counter gives it back. `deja` is the same order asking
 * again: its place stays under the id its live hold carries, and moves to the
 * new id only once the counter has moved that hold there. A book that cannot be asked
 * (no answer, or any answer but yes or `one_open_order`) leaves this one ask
 * unlimited: the unit is set aside at the counter as it would be with the
 * switch off, no place is taken, and one warn line names the supplier number.
 */
async function placeProvisoire(
  env: Env,
  productVersionId: string,
  reservationId: string,
  orderId: string,
): Promise<{ refus: Response } | { pose: string | null } | { deja: { supplierId: string; reservationId: string; expiresAt: string } }> {
  const store = resolveOfferStore({ OFFER_DO: { fetch: (req: Request): Promise<Response> => offerRouter.fetch(req, env) } });
  const entree = await store.getEntryByProductVersion(productVersionId);
  // An unknown product is the counter's own 404; a checked supplier is never limited.
  if (entree === undefined || attestedTier(entree.product.supplierId, env) === 'verified') return { pose: null };
  const book = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  // The place lasts as long as the hold the counter sets: the same expiry, from the same knob.
  const expiresAt = new Date(Date.now() + stockHoldTtlMs(env)).toISOString();
  const sansLimite = (): { pose: null } => {
    createLogger({ service: SERVICE_NAME, correlationId: crypto.randomUUID() }).warn('one_order_limit_unread', { supplierId: entree.product.supplierId });
    return { pose: null };
  };
  let res: Response;
  try {
    res = await book.fetch(new Request('https://do/limite-provisoire/retenir', {
      method: 'POST',
      body: JSON.stringify({ supplierId: entree.product.supplierId, orderId, reservationId, expiresAt }),
    }));
  } catch {
    return sansLimite();
  }
  const body = (await res.json().catch(() => null)) as { ok?: unknown; status?: unknown; reason?: unknown; reservationId?: unknown } | null;
  if (res.status === 409 && body?.reason === 'one_open_order') {
    return { refus: Response.json({ error: 'one_open_order' }, { status: 409 }) };
  }
  if (res.status !== 200 || body?.ok !== true) return sansLimite();
  if (body.status === 'deja' && typeof body.reservationId === 'string') {
    return { deja: { supplierId: entree.product.supplierId, reservationId: body.reservationId, expiresAt } };
  }
  return { pose: body.status === 'pose' ? entree.product.supplierId : null };
}

/** The counter moved this order's hold to `vers`: the place follows, from the id it was held under only. */
async function suivrePlace(env: Env, place: { supplierId: string; reservationId: string; expiresAt: string }, vers: string): Promise<void> {
  const book = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  try {
    await book.fetch(new Request('https://do/limite-provisoire/suivre', {
      method: 'POST',
      body: JSON.stringify({ supplierId: place.supplierId, de: place.reservationId, vers, expiresAt: place.expiresAt }),
    }));
  } catch {
    // Unanswered, the place stays under the old id and frees itself when its expiry passes.
  }
}

/** The supplier's one place, given back. A book that does not answer keeps it only until the hold's own expiry. */
async function rendrePlace(env: Env, supplierId: string, reservationId: string): Promise<void> {
  const book = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  try {
    await book.fetch(new Request('https://do/limite-provisoire/rendre', { method: 'POST', body: JSON.stringify({ supplierId, reservationId }) }));
  } catch {
    // Nothing to undo: the place frees itself when its expiry passes.
  }
}

/**
 * The same join, for the delete: his orders of the offer's product that are
 * not finished yet. A book that does not answer refuses the delete (503)
 * rather than let it run blind; an offer already gone answers 404.
 */
async function commandesOuvertes(env: Env, offerId: string): Promise<{ ids: string[] } | { refus: Response }> {
  const eRes = await offerRouter.fetch(new Request(`https://do/offers/entree?offerId=${encodeURIComponent(offerId)}`), env);
  if (eRes.status === 404) return { refus: Response.json({ error: 'not_found' }, { status: 404 }) };
  const entry = (await eRes.json().catch(() => null)) as { product?: { id?: unknown; supplierId?: unknown } } | null;
  const pv = entry?.product?.id;
  const supplierId = entry?.product?.supplierId;
  if (eRes.status !== 200 || typeof pv !== 'string' || typeof supplierId !== 'string') {
    return { refus: Response.json({ error: 'offre_indisponible' }, { status: 503 }) };
  }
  const book = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
  let res: Response;
  try {
    res = await book.fetch(
      new Request('https://do/commandes-ouvertes', { method: 'POST', body: JSON.stringify({ supplierId, productVersionId: pv }) }),
    );
  } catch {
    return { refus: Response.json({ error: 'carnet_indisponible' }, { status: 503 }) };
  }
  const body = (await res.json().catch(() => null)) as { ok?: unknown; orderIds?: unknown } | null;
  if (res.status !== 200 || body?.ok !== true || !Array.isArray(body.orderIds)) {
    return { refus: Response.json({ error: 'carnet_indisponible' }, { status: 503 }) };
  }
  return { ids: body.orderIds.filter((id): id is string => typeof id === 'string' && id !== '') };
}

interface Env extends SupplyReadAuthEnv, AttestedSuppliersEnv {
  OFFER: DurableObjectNamespace;
  /** ORDER-PAID-WIRE-1c — the paid-order book (one singleton instance). */
  FULFILLMENT: DurableObjectNamespace;
  /** The intake's shared credential (wrangler secret; Shop+ holds the same
   *  value and presents it as Bearer). UNSET ⇒ every intake is 401 — fail
   *  closed; the emitter's outbox retries until the founder sets both sides. */
  FULFILLMENT_WRITE_SECRET?: string;
  /** Set only while the intake key changes: opens exactly the doors FULFILLMENT_WRITE_SECRET opens. */
  FULFILLMENT_WRITE_SECRET_NEXT?: string;
  /**
   * THE OPERATOR'S OWN CREDENTIAL (verifier MINOR, closed structurally): the
   * ops read returns `supplierId`, and gating it with the intake secret would
   * hand Shop+ — which holds that secret to deliver — a key to supplier
   * identities, leaving B4.2's intent true only because nobody calls it. This
   * secret is the founder's alone; the operator-console slice authenticates
   * with it. UNSET ⇒ the ops read is 401 for everyone, including Shop+.
   */
  FULFILLMENT_OPS_SECRET?: string;
  /** Set only while the founder's key changes: opens exactly the doors FULFILLMENT_OPS_SECRET opens. */
  FULFILLMENT_OPS_SECRET_NEXT?: string;
  /**
   * RESTAURATION-1 — the key of the rewind door (POST /ops/restauration). The
   * restauration workflow puts a fresh value on at the start of ONE run and
   * deletes it at that run's end. It has NO `_NEXT` twin: it is never changed in
   * place, so a twin could only ever be a second key someone forgot to take
   * off. UNSET or empty ⇒ the door is 401 to everyone.
   */
  RESTAURATION_CLE?: string;
  /** AUDIO-READ — media-service's `AudioRead` entrypoint (service binding, no
   *  URL): the only road to a buyer's voice note. */
  MEDIA_AUDIO?: { fetch(request: Request): Promise<Response> };
  /** PHOTO-PORTE-2 — media-service's `PhotoDepot` entrypoint (service binding,
   *  no URL, no key): where the founder's and the suppliers' photos go in, and
   *  where every write that stores one claims it first. */
  MEDIA_PHOTO?: MediaPhoto;
  /** READINESS-WIRE-1a TEST KNOB, never a secret: overrides the 10-minute
   *  challenge TTL so the e2e can prove expiry without waiting. Production
   *  never sets it; unset or unparseable falls to the canon value. */
  READINESS_TTL_MS?: string;
  /** STOCK-JOURNAL-1 TEST KNOB, never a secret: may only SHORTEN the seven-day
   *  reconfirmation window (`stockDueMs`) so the e2e can prove the freeze
   *  without waiting a week. Production never sets it. */
  STOCK_RECONFIRM_DUE_MS?: string;
  /** B5.1 TEST KNOB, never a secret: may only SHORTEN the fifteen-minute hold
   *  expiry (`stockHoldTtlMs`) so the e2e can prove a stranded hold frees
   *  itself. Production never sets it. */
  STOCK_HOLD_TTL_MS?: string;
  /** PLAFONDS-PORTES-1 — the ceiling on the supplier's own doors, and, on a
   *  count of their own, on the founder's (wrangler.toml `[[ratelimits]]`).
   *  UNSET ⇒ the doors stay open (worker/limite.ts). */
  LIMITE_FOURNISSEURS?: Limiteur;
}

/**
 * The gated service-to-service reads. Both supply routes in supply-endpoint.ts:
 * the single read (`/supply-projection/:pv`) and the DISCOVERY COLLECTION
 * (`/supply-projections`).
 *
 * THE COLLECTION MUST BE GATED **MORE** CAREFULLY, NOT LESS: the single read
 * leaks one supplier's cost structure to whoever guesses one product version id;
 * the collection hands over EVERY servable offer's basePrice and
 * resellerCommission in one unauthenticated request, with no guessing at all.
 *
 * Note the plural route does NOT start with the singular prefix (the trailing
 * slash), so it needs its own match — a `startsWith('/supply-projection')`
 * without the slash would have silently covered both and been fragile. Stated
 * because getting this wrong fails OPEN.
 */
const SUPPLY_PREFIX = '/supply-projection/';
const SUPPLY_COLLECTION = '/supply-projections';
const isSupplyRoute = (pathname: string): boolean =>
  pathname.startsWith(SUPPLY_PREFIX) || pathname === SUPPLY_COLLECTION;
/**
 * COLIS-FOURNISSEUR-1 — which of a panier's products leave together (groups
 * of product ids, never a supplier). Shop+'s supply-read credential, and it
 * is routed BEFORE the write gate: a POST here carries no write key (that key
 * ships in the supplier app bundle; this one never leaves the two Workers —
 * they must not be interchangeable, the order-confirmed intake's own law).
 */
const SUPPLY_GROUPING = '/supply-grouping';

/** RELAIS-BORNE — how long the voice relay waits for media's answer (« a time limit on the relay »). */
const REPERE_DELAI_MS = 10_000;

/** AUDIO-READ — `GET /fulfillment/repere-audio?ref=media/<uuid>` behind his key. */
async function handleRepereAudio(ref: string, env: Env): Promise<Response> {
  const introuvable = (): Response => Response.json({ error: 'not_found' }, { status: 404 });
  if (!OPAQUE_MEDIA_REF.test(ref)) return introuvable();
  const indisponible = (): Response => Response.json({ error: 'media_indisponible' }, { status: 502 });
  if (env.MEDIA_AUDIO === undefined) return indisponible();
  let res: Response;
  try {
    // The host is a placeholder: a service binding routes by binding.
    // RELAIS-BORNE — media has 10 s to answer; silent past that, his console
    // hears the same 502 as a broken media. A note already answering streams
    // on past the 10 s (repere-audio.e2e proves a slow one arrives whole).
    res = await env.MEDIA_AUDIO.fetch(new Request(`https://media/${ref}`, { signal: AbortSignal.timeout(REPERE_DELAI_MS) }));
  } catch {
    return indisponible();
  }
  if (res.status === 404) return introuvable();
  if (res.status !== 200) return indisponible();
  return new Response(res.body, {
    status: 200,
    headers: {
      'Content-Type': res.headers.get('Content-Type') ?? 'application/octet-stream',
      'Cache-Control': 'private, no-store',
    },
  });
}

/**
 * ═══ PHOTO-PORTE-2 — PHOTOS GO IN THROUGH THIS WORKER ═══
 *
 * The console and the supplier's page no longer hold media's upload key: the
 * founder uploads here behind his own key, a supplier behind his own code,
 * and the bytes go on to media-service's `PhotoDepot` over the binding. Each
 * door reads the body bounded at media's own cap for its format (copied from
 * media-service's src/media.ts, which stays the authority), so a body past it
 * never travels; media's answer comes back exactly, status and body. A media
 * that is not bound, throws or stays silent past the door's time limit is
 * `502 media_indisponible`.
 */
const PHOTO_MAX = 5 * 1024 * 1024;
const CLIP_MAX = 12 * 1024 * 1024;
const VIGNETTE_MAX = 15 * 1024;
/** The founder's figures (« a time limit on the relay »): a photograph or a vignette 25 s, a clip 110 s. */
const PHOTO_DELAI_MS = 25_000;
const CLIP_DELAI_MS = 110_000;
const VIGNETTE_HEADER = 'X-Thumb-Token';

const mediaIndisponible = (): Response => Response.json({ error: 'media_indisponible' }, { status: 502 });

async function relayerPhoto(request: Request, env: Env, chemin: string, max: number, delaiMs: number): Promise<Response> {
  if (env.MEDIA_PHOTO === undefined) return mediaIndisponible();
  const corps = await lireBorne(request, max);
  if (corps === null) return Response.json({ error: 'rejected', reason: 'too_large' }, { status: 400 });
  const jeton = request.headers.get(VIGNETTE_HEADER);
  try {
    // The host is a placeholder: a service binding routes by binding.
    const res = await env.MEDIA_PHOTO.fetch(new Request(`https://media${chemin}`, {
      method: 'POST',
      body: corps,
      headers: jeton === null ? {} : { [VIGNETTE_HEADER]: jeton },
      signal: AbortSignal.timeout(delaiMs),
    }));
    // Read inside the limit too: a door that answers its head and stalls its body is still silent.
    const texte = await res.text();
    return new Response(texte, { status: res.status, headers: { 'Content-Type': res.headers.get('Content-Type') ?? 'application/json' } });
  } catch {
    return mediaIndisponible();
  }
}

/** A body that is not JSON names no photo; the offer object's own validation owns it. */
const lireJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
};

/** PHOTO-PROVISOIRE-1 — every photo a write body names, wherever it stands in it: each is claimed before the write. */
function photosNommees(valeur: unknown, refs: Set<string> = new Set()): string[] {
  if (typeof valeur === 'string') {
    if (OPAQUE_MEDIA_REF.test(valeur)) refs.add(valeur);
  } else if (Array.isArray(valeur)) {
    for (const v of valeur) photosNommees(v, refs);
  } else if (typeof valeur === 'object' && valeur !== null) {
    for (const v of Object.values(valeur)) photosNommees(v, refs);
  }
  return [...refs];
}

/**
 * BOUTIK-WEB-W1 — CORS at the one deployed entry (Boutik-Plus-Web North Star,
 * founder-ruled 2026-07-26). The supplier surface now also runs in browsers,
 * and a browser is the one client that asks permission before sending: a GET
 * carrying `X-Write-Key` is not a "simple request", so the browser sends a
 * bare OPTIONS preflight first and refuses to hand the page any response that
 * lacks `Access-Control-Allow-Origin`. Without this block the web app cannot
 * read this service at all — not as a 401, as a browser-side wall.
 *
 * `*` is deliberate and safe HERE, and only here: this worker holds no cookie
 * and no ambient credential — every write and the admin read are gated by an
 * explicit header a page must knowingly attach, and the supply routes by a
 * Bearer secret — so allowing all origins grants an attacker's page nothing it
 * would not still need the key for. THE TRIPWIRE: the moment any cookie or
 * session state enters this worker, `*` stops being safe and this comment is
 * the review flag.
 *
 * The preflight answers before the write gate ON PURPOSE: OPTIONS carries no
 * key (browsers strip custom headers from preflights), grants nothing, and
 * must succeed for the authed request behind it to even be attempted.
 */
const CORS_HEADERS: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  // `Authorization` is here for exactly one browser client: the founder's
  // operator console (CONSOLE-1) reading GET /fulfillment/orders with his
  // Bearer key. Without it the preflight refuses the header and the board can
  // never load — not as a 401, as a browser-side wall. Granting the HEADER
  // grants nothing: the ops read still 401s anything but the founder's key.
  // CLE-FONDATEUR-1 — no `X-Write-Key` any more: no door here reads it.
  // PHOTO-PORTE-2 — `X-Thumb-Token`: his console sends a vignette with the
  // token its photograph's upload answered; media alone judges it.
  'Access-Control-Allow-Headers': `Content-Type, Authorization, ${VIGNETTE_HEADER}`,
  'Access-Control-Max-Age': '86400',
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  // CACHE-PRIVE — « private » explicitly, never by omission (omission lets a
  // browser or a phone keep the answer on disk by heuristic freshness). An
  // answer that chose its own cache keeps its choice.
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'private, no-store');
  return new Response(res.body, { status: res.status, headers });
}

/** Matches the value the Shop+ logger uses: a correlation id longer than this is cut on the line. */
const CORRELATION_ID_MAX = 64;

/** Every route this Worker answers, by its template: the only route a line may name. */
const ROUTES = new Set([
  '/supply-grouping', '/supply-projections',
  '/fulfillment/order-confirmed', '/fulfillment/delivered', '/fulfillment/delivery-refused', '/fulfillment/package-lost',
  '/fulfillment/stock-hold', '/fulfillment/stock-hold/release',
  '/fulfillment/orders', '/fulfillment/retards', '/fulfillment/order-evidence', '/fulfillment/repere-audio',
  '/fulfillment/supplier-contact', '/fulfillment/supplier-contacts', '/fulfillment/supplier-lieu', '/fulfillment/relance',
  '/fulfillment/order/retirer', '/fulfillment/order/annuler', '/fulfillment/order/coursier-absent',
  '/offers/inventaire', '/offers/stock', '/offers/stock/attente', '/offers/prolonger', '/offers/categories-arretees',
  '/fulfillment/supplier-codes', '/fulfillment/supplier-code', '/fulfillment/supplier/effacer', '/fulfillment/limite-provisoire',
  '/fulfillment/supplier-code/revoke', '/fulfillment/supplier-acces/suite', '/fulfillment/supplier-code/reveal',
  '/fulfillment/mine', '/offers/mine',
  '/fulfillment/accept', '/fulfillment/refuse', '/fulfillment/ready/challenge', '/fulfillment/ready',
  '/fulfillment/ramassage/verify', '/fulfillment/retour/verify', '/fulfillment/media',
  '/fulfillment/sonnerie', '/fulfillment/sonnerie/arreter', '/fulfillment/ecran-arrete', '/fulfillment/ecran-arrete/vu',
  '/offers', '/offers/assets', '/offers/delete', '/offers/media', '/offers/media/video', '/offers/media/thumb',
  '/ops/restauration',
  '/health',
]);
const ROUTE_PROJECTION = /^\/supply-projection\/[^/]+$/;
const routeDe = (pathname: string): string =>
  ROUTES.has(pathname) ? pathname : ROUTE_PROJECTION.test(pathname) ? '/supply-projection/:id' : 'unmatched';

const METHODES = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const niveauDe = (status: number): 'info' | 'warn' | 'error' =>
  status >= 500 ? 'error' : status === 401 || status === 403 || status === 413 || status === 429 ? 'warn' : 'info';

/** The health door's own lines are muted: the request line below is its line. */
const sansLigne: LogSink = () => {};

/**
 * One JSON line per request: the route's template, the method, the status and
 * the time it took — never the path, the query, a header or a body. The order
 * id rides only on the evidence read, from its query, in the shape Shop+ mints.
 */
function journalRequete(request: Request, debut: number, issue: { reponse: Response } | { erreur: unknown }): void {
  const url = new URL(request.url);
  const reponse = 'reponse' in issue ? issue.reponse : null;
  const correlationId = (reponse?.headers.get(CORRELATION_HEADER) ?? request.headers.get(CORRELATION_HEADER) ?? crypto.randomUUID())
    .slice(0, CORRELATION_ID_MAX);
  const route = routeDe(url.pathname);
  const orderId = request.method === 'GET' && route === '/fulfillment/order-evidence' ? url.searchParams.get('orderId') : null;
  const status = reponse?.status ?? 500;
  const restauration = VUE_RESTAURATION.get(request);
  const fields = {
    route,
    method: METHODES.has(request.method) ? request.method : 'OTHER',
    status,
    durationMs: Date.now() - debut,
    ...(orderId !== null && ORDER_ID_MINTED.test(orderId) ? { orderId } : {}),
    ...(restauration !== undefined ? { classe: restauration.classe, action: restauration.action, empreinte: restauration.empreinte } : {}),
    ...('erreur' in issue ? { error: nomDErreur(issue.erreur) } : {}),
  };
  createLogger({ service: SERVICE_NAME, correlationId })[niveauDe(status)]('request', fields);
}

/**
 * ═══ RESTAURATION-1 — THE REWIND DOOR: POST /ops/restauration ═══
 *
 * Execution Contract §7.4 (« point-in-time recovery · … · Durable Object
 * recovery … A backup never restored in a drill does not count ») and §8 item
 * 6 (« Restore has been tested in a drill »). One object of one book, behind
 * the founder's one-run key: `regarder` reads its bookmark, `restaurer` asks
 * Cloudflare to bring it back to one on its next start, `redemarrer` restarts
 * it. The object side is worker/restauration.ts; the plain-words page is
 * docs/runbooks/RESTAURATION.md.
 *
 * The books it reaches: the SQLite Durable Object bindings of wrangler.toml,
 * minus the ones left out here, each with its reason; the e2e holds this list
 * plus those left out equal to wrangler.toml. Left out (the founder's choice,
 * batch 9, 2026-11-28):
 *   - FULFILLMENT, the paid-order book: a rewind forgets the paid orders
 *     registered after the moment, every road here then answers « unknown »
 *     for them and Shop+ never sends them again, so they could be neither
 *     prepared nor refunded from Boutik+. It would also bring back as live an
 *     order the supplier refused (its buyer already refunded by Shop+), cut
 *     and re-made codes and erased suppliers, and forget first codes given
 *     after the moment.
 * Both classes still carry the object side (worker/restauration.ts).
 */
const CLASSES_RESTAURATION = ['OFFER'] as const;
const ACTIONS_RESTAURATION = ['regarder', 'restaurer', 'redemarrer'] as const;
const CHAMPS_RESTAURATION = new Set(['classe', 'nom', 'action', 'instant', 'marque']);
const MARQUE_RESTAURATION = /^[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{32}$/;
const INSTANT_RESTAURATION = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
/** Cloudflare keeps 30 days of a book's history, and a clock may run up to a minute ahead. */
const TRENTE_JOURS_MS = 30 * 86_400_000;
const AVANCE_MAX_MS = 60_000;
/** What the request line may say of a door call that passed the key and every field — never the name. */
const VUE_RESTAURATION = new WeakMap<Request, { classe: string; action: string; empreinte: string }>();

/**
 * RESTAURATION-TRACE-3 — the object named without its name: the lowercase hex
 * SHA-256 of « <classe>:<nom> ». The founder computes the same from a name he
 * holds to find the runs that touched it; the name itself is never written.
 */
async function empreinteRestauration(classe: string, nom: string): Promise<string> {
  const octets = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${classe}:${nom}`)));
  return [...octets].map((o) => o.toString(16).padStart(2, '0')).join('');
}

/**
 * The object's own restart, and nothing else: workerd rejects the call with the
 * reason worker/restauration.ts gives `abort('restauration')`, flagged as a
 * reset (measured in test/restauration-trace.e2e.test.ts). A crash, an abort for
 * another reason or a lost call can leave the rewind waiting, so it is never
 * read as « restarted ».
 */
const estLeRedemarrage = (e: unknown): boolean =>
  e instanceof Error && e.message === 'restauration' && (e as { durableObjectReset?: unknown }).durableObjectReset === true;

const champRestauration = (raison: 'champ_invalide' | 'champ_inconnu', champ: string): Response =>
  Response.json({ ok: false, raison, champ }, { status: 400 });

function instantRestaurable(v: unknown, maintenant: number): boolean {
  if (typeof v !== 'string' || !INSTANT_RESTAURATION.test(v)) return false;
  const t = Date.parse(v);
  // The round trip refuses a day the calendar does not have (30 February, 24:00), which Date rolls over.
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 19) === v.slice(0, 19)
    && t <= maintenant + AVANCE_MAX_MS && t >= maintenant - TRENTE_JOURS_MS;
}

async function porteRestauration(request: Request, env: Env): Promise<Response> {
  // ONE key, never a `_NEXT`: a twin of a key that lives for one run could only
  // be a second door left set (see RESTAURATION_CLE in Env). Any method but
  // POST meets the same one 401, so the door says nothing more to it.
  const refus = await rejectUnauthorizedBearer(request, request.method === 'POST' ? env.RESTAURATION_CLE : undefined, undefined);
  if (refus) return refus;
  const corps = (await request.json().catch(() => null)) as unknown;
  if (corps === null || typeof corps !== 'object' || Array.isArray(corps)) {
    return Response.json({ ok: false, raison: 'corps_invalide' }, { status: 400 });
  }
  const c = corps as Record<string, unknown>;
  const inconnu = Object.keys(c).find((k) => !CHAMPS_RESTAURATION.has(k));
  if (inconnu !== undefined) return champRestauration('champ_inconnu', inconnu);
  const classe = CLASSES_RESTAURATION.find((k) => k === c['classe']);
  if (classe === undefined) return champRestauration('champ_invalide', 'classe');
  const nom = c['nom'];
  if (typeof nom !== 'string' || nom.length === 0 || nom.length > 200) return champRestauration('champ_invalide', 'nom');
  const action = ACTIONS_RESTAURATION.find((a) => a === c['action']);
  if (action === undefined) return champRestauration('champ_invalide', 'action');
  if ('instant' in c && (action !== 'regarder' || !instantRestaurable(c['instant'], Date.now()))) {
    return champRestauration('champ_invalide', 'instant');
  }
  const marque = c['marque'];
  if (action === 'restaurer' ? !(typeof marque === 'string' && MARQUE_RESTAURATION.test(marque)) : 'marque' in c) {
    return champRestauration('champ_invalide', 'marque');
  }
  const empreinte = await empreinteRestauration(classe, nom);
  VUE_RESTAURATION.set(request, { classe, action, empreinte });

  const ns = env[classe] as DurableObjectNamespace | undefined;
  if (ns === undefined) return Response.json({ ok: false, raison: 'classe_indisponible' }, { status: 503 });
  const corpsObjet = action === 'restaurer' ? { marque } : 'instant' in c ? { instant: c['instant'] } : {};
  try {
    const reponse = await ns.get(ns.idFromName(nom)).fetch(`https://do/__restauration/${action}`, { method: 'POST', body: JSON.stringify(corpsObjet) });
    if (reponse.status < 200 || reponse.status > 299) return reponse;
    // Every answer that says the object acted names it, by fingerprint alone.
    const objet = (await reponse.json()) as Record<string, unknown>;
    return Response.json({ ...objet, empreinte }, { status: reponse.status });
  } catch (e) {
    if (action === 'redemarrer') {
      return estLeRedemarrage(e)
        ? Response.json({ ok: true, redemarre: true, empreinte }, { status: 202 })
        : Response.json({ ok: false, raison: 'redemarrage_non_confirme' }, { status: 503 });
    }
    return Response.json({ ok: false, raison: 'objet_indisponible' }, { status: 503 });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const debut = Date.now();
    let reponse: Response;
    try {
      // RESTAURATION-1 — before every key, route and preflight: no road from
      // outside reaches an object's rewind, whatever a route forwards.
      reponse = tientRestauration(request.url)
        ? withCors(Response.json({ ok: false, raison: 'introuvable' }, { status: 404 }))
        : request.method === 'OPTIONS'
        ? new Response(null, { status: 204, headers: { ...CORS_HEADERS, 'Cache-Control': 'private, no-store' } })
        : withCors(await handle(request, env));
    } catch (erreur) {
      journalRequete(request, debut, { erreur });
      throw erreur;
    }
    journalRequete(request, debut, { reponse });
    return reponse;
  },
};

/** PLAFONDS-PORTES-1 — the thirteen doors his personal code opens: the only ones the ceiling counts. */
const PORTES_FOURNISSEUR = new Set([
  'GET /fulfillment/mine', 'GET /offers/mine',
  'POST /fulfillment/accept', 'POST /fulfillment/refuse', 'POST /fulfillment/ready/challenge', 'POST /fulfillment/ready',
  'POST /fulfillment/ramassage/verify', 'POST /fulfillment/retour/verify', 'POST /fulfillment/media',
  'GET /fulfillment/sonnerie', 'POST /fulfillment/sonnerie', 'POST /fulfillment/sonnerie/arreter', 'POST /fulfillment/ecran-arrete',
]);

/**
 * THE FOUNDER'S DOOR — every door his own key opens goes through here. His
 * count first (worker/limite.ts): every ask from one address, right key,
 * wrong key or none, and past the ceiling a 429 before any key is looked at.
 * Then his key with its floor: a configured value under 32 characters is no
 * key at all (`founderKey`), so the door answers exactly as when none is set.
 */
async function porteFondateur(request: Request, env: Env): Promise<Response | null> {
  if (!(await admisFondateur(env.LIMITE_FOURNISSEURS, request))) return refusLimite();
  return rejectUnauthorizedBearer(request, founderKey(env.FULFILLMENT_OPS_SECRET), founderKey(env.FULFILLMENT_OPS_SECRET_NEXT));
}

async function handle(request: Request, env: Env): Promise<Response> {
    // ═══ ORDER-PAID-WIRE-1c — THE PREPARATION INTAKE, gated by ITS OWN secret
    // BEFORE the write gate (the write key ships in the supplier app bundle;
    // this credential never leaves two Workers — they must not be
    // interchangeable, so this route never reaches the X-Write-Key gate at
    // all). Bearer-gated before any dispatch: a 401 is never an existence
    // oracle for order ids, and an unset secret refuses everything (the
    // emitter's outbox absorbs that as retry-hourly, by design).
    const { pathname: fp } = new URL(request.url);
    if (fp === '/ops/restauration') return porteRestauration(request, env);
    // PLAFONDS-PORTES-1 — the supplier's own doors meet one ceiling per caller
    // address BEFORE the order book reads a code or a body (worker/limite.ts).
    if (PORTES_FOURNISSEUR.has(`${request.method} ${fp}`) && !(await admis(env.LIMITE_FOURNISSEURS, request))) {
      return refusLimite();
    }
    if (fp === SUPPLY_GROUPING) {
      // Gated before any store is touched: the 401 is never an existence oracle.
      const refused = await rejectUnauthorizedSupplyRead(request, env);
      if (refused) return refused;
      if (request.method !== 'POST') return Response.json({ ok: false, reason: 'method_not_allowed' }, { status: 405 });
      const store = resolveOfferStore({ OFFER_DO: { fetch: (req: Request): Promise<Response> => offerRouter.fetch(req, env) } });
      return handleSupplyGrouping(request, store);
    }
    if (request.method === 'POST' && fp === '/fulfillment/order-confirmed') {
      const refused = await rejectUnauthorizedBearer(request, env.FULFILLMENT_WRITE_SECRET, env.FULFILLMENT_WRITE_SECRET_NEXT);
      if (refused) return refused;
      const store = resolveOfferStore({ OFFER_DO: { fetch: (req: Request): Promise<Response> => offerRouter.fetch(req, env) } });
      return handleOrderConfirmedIntake(request, store, env);
    }
    /**
     * BOUTIK-SUIVI (founder, 2026-08-09: « when the delivery is completed …
     * the product leaves en route to that screen ») — Séra proves the
     * delivery, Shop+ receives its `delivery.validated.v1` and relays that
     * SAME canonical event here, on the SAME credential it already uses to
     * register a paid order. No new event name (canon's enum is closed), no
     * new secret, no third road: the fact travels the wire that exists.
     */
    if (request.method === 'POST' && fp === '/fulfillment/delivered') {
      const refused = await rejectUnauthorizedBearer(request, env.FULFILLMENT_WRITE_SECRET, env.FULFILLMENT_WRITE_SECRET_NEXT);
      if (refused) return refused;
      return handleDeliveredIntake(request, env);
    }
    /** Founder choice 4 — the parcel Séra declared lost, relayed by Shop+ on the same intake key as the delivery. */
    if (request.method === 'POST' && fp === '/fulfillment/package-lost') {
      const refused = await rejectUnauthorizedBearer(request, env.FULFILLMENT_WRITE_SECRET, env.FULFILLMENT_WRITE_SECRET_NEXT);
      if (refused) return refused;
      return handlePackageLostIntake(request, env);
    }
    /**
     * STOCK-VENDU-1b — the REFUSED-course fact, on the same terms as the
     * delivered one: Séra proved it, Shop+ relays the canon
     * `delivery.refused.v1` verbatim, the same intake secret gates the door.
     * The refused unit comes home to the offer's counter per the fault-class
     * policy — RETOUR-RAYON-1: for a refusal at the buyer's door, only once the
     * supplier confirms the return code; no new event name, no new secret, no
     * third road.
     */
    if (request.method === 'POST' && fp === '/fulfillment/delivery-refused') {
      const refused = await rejectUnauthorizedBearer(request, env.FULFILLMENT_WRITE_SECRET, env.FULFILLMENT_WRITE_SECRET_NEXT);
      if (refused) return refused;
      const store = resolveOfferStore({ OFFER_DO: { fetch: (req: Request): Promise<Response> => offerRouter.fetch(req, env) } });
      return handleRefusedIntake(request, store, env);
    }
    /**
     * ═══ B5.1 (RESERVATION-FOURNISSEUR-1, founder ruling 2026-09-17: « private
     * door ») — THE HOLD AND ITS RELEASE, on the SAME credential and the same
     * terms as the confirmed-order intake: Shop+ presents the intake secret
     * as Bearer, the body names the product, Shop+'s own reservation id and
     * the order it will become. Gated BEFORE any dispatch (a 401 is never an
     * existence oracle); an unset secret refuses everything (fail closed).
     * Neither the bundled write key nor the founder's ops key opens these —
     * a hold is a buyer's act relayed by Shop+, nobody else's.
     */
    if (request.method === 'POST' && (fp === '/fulfillment/stock-hold' || fp === '/fulfillment/stock-hold/release')) {
      const refused = await rejectUnauthorizedBearer(request, env.FULFILLMENT_WRITE_SECRET, env.FULFILLMENT_WRITE_SECRET_NEXT);
      if (refused) return refused;
      const body = (await request.json().catch(() => null)) as { productVersionId?: unknown } | null;
      const pv = body?.productVersionId;
      if (typeof pv !== 'string' || pv.trim() === '') {
        return Response.json({ error: 'malformed', param: 'productVersionId' }, { status: 400 });
      }
      // MESSAGES-PARTAGES — the canon hold or release, nothing more: checked
      // here, before the product is even looked up, and the body forwarded
      // as it came.
      const canon = (fp === '/fulfillment/stock-hold' ? StockHoldMessageV1Schema : StockReleaseMessageV1Schema).safeParse(body);
      if (!canon.success) {
        return Response.json({ error: 'malformed', param: champRefuse(canon.error.issues) }, { status: 400 });
      }
      const road = fp === '/fulfillment/stock-hold' ? 'supply-hold' : 'supply-hold-release';
      const auCompteur = (): Promise<Response> =>
        offerRouter.fetch(
          new Request(`https://do/${road}/${encodeURIComponent(pv)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
          env,
        );
      const { reservationId } = canon.data;
      if (fp === '/fulfillment/stock-hold') {
        const place = await placeProvisoire(env, pv, reservationId, (canon.data as { orderId: string }).orderId);
        if ('refus' in place) return place.refus;
        const res = await auCompteur();
        if ('deja' in place) {
          // Refused, the order's earlier hold is still the live one: the place keeps its id.
          if (res.status === 200) await suivrePlace(env, place.deja, reservationId);
        } else if (res.status !== 200 && place.pose !== null) await rendrePlace(env, place.pose, reservationId);
        return res;
      }
      const res = await auCompteur();
      const store = resolveOfferStore({ OFFER_DO: { fetch: (req: Request): Promise<Response> => offerRouter.fetch(req, env) } });
      const entree = await store.getEntryByProductVersion(pv);
      if (entree !== undefined) await rendrePlace(env, entree.product.supplierId, reservationId);
      return res;
    }
    // FOUNDER CHOICE 1 (batch 21) — his switch for « one open order at a time »: read and turned with his key only.
    if (fp === '/fulfillment/limite-provisoire' && (request.method === 'GET' || request.method === 'POST')) {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      const book = env.FULFILLMENT.get(env.FULFILLMENT.idFromName(BOOK_NAME));
      return book.fetch(
        new Request('https://do/limite-provisoire', request.method === 'GET' ? {} : { method: 'POST', body: await request.text() }),
      );
    }
    // ARRET-CATEGORIE-1 (Contract §7.2) — the product categories he has stopped selling: read and turned with his key only.
    if (fp === '/offers/categories-arretees' && (request.method === 'GET' || request.method === 'POST')) {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return offerRouter.fetch(
        new Request('https://do/offers/categories-arretees', request.method === 'GET' ? {} : { method: 'POST', body: await request.text() }),
        env,
      );
    }
    // The OPS READ of the book — gated by the FOUNDER'S OWN credential, never
    // the intake secret: the list carries `supplierId`, and the intake secret
    // is held by Shop+ to deliver. Two capabilities, two keys, structurally.
    if (request.method === 'GET' && fp === '/fulfillment/orders') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      // PHOTO-À-TRAITER — the board read now joins each row's product
      // photograph from the offer entry, so the store is composed here exactly
      // as the intake composes it (same binding, same router, one road).
      const store = resolveOfferStore({ OFFER_DO: { fetch: (req: Request): Promise<Response> => offerRouter.fetch(req, env) } });
      return handlePaidOrdersList(store, env, new URL(request.url).searchParams);
    }
    // MESSAGES-SHOP-ECHELLE — his alerts: every message still late past the
    // hour, on the same credential as the board read whose lines they are.
    if (request.method === 'GET' && fp === '/fulfillment/retards') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleRetards(env);
    }
    // RB-1 — three founder-only additions on the SAME credential as the board
    // read (the Commandes tab is that board's new home): the per-order
    // readiness evidence (photo + confirmed terms — the /orders list
    // deliberately never carries it), and his own supplier contact card
    // (name + phone — founder decision 2026-08-08; no other book holds either).
    if (request.method === 'GET' && fp === '/fulfillment/order-evidence') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleOrderEvidence(request, env);
    }
    // AUDIO-READ — the buyer's voice note, for HIS ears: his key first (the 401
    // is never an oracle), then the media Worker's `AudioRead` over its
    // binding. Never cached: her voice says how to find her home. Any ref his
    // console holds came from Shop+'s dispatch view, so no book check here.
    if (request.method === 'GET' && fp === '/fulfillment/repere-audio') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleRepereAudio(new URL(request.url).searchParams.get('ref') ?? '', env);
    }
    if (request.method === 'POST' && fp === '/fulfillment/supplier-contact') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleSupplierContactSet(request, env);
    }
    // LIEU-BOUTIQUE-1 — the shop's place on that card, for the rider's course.
    if (request.method === 'POST' && fp === '/fulfillment/supplier-lieu') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleSupplierLieuSet(request, env);
    }
    // ECRAN-ARRETE-1 — « J'ai vu » on a supplier's stopped page, as his alerts name it.
    if (request.method === 'POST' && fp === '/fulfillment/ecran-arrete/vu') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleEcranArreteVu(request, env);
    }
    if (request.method === 'GET' && fp === '/fulfillment/supplier-contacts') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleSupplierContactsList(env);
    }
    // CONSOLE-2 — the operator's chase log. HIS credential, not Shop+'s: the
    // relance is the founder's own act (« j'ai appelé le fournisseur »), and
    // it is emphatically NOT readiness — canon readiness (B+I-06, photo +
    // sellerReadinessChallenge) gates custody and lives in fulfillment-service.
    if (request.method === 'POST' && fp === '/fulfillment/relance') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleRelance(request, env);
    }
    // PURGE-ESSAI (founder ruling 2026-08-10) — retire ONE test order from the
    // book. HIS credential alone, on the same door as the board read whose
    // rows it removes: the supplier's personal code must never open it (a
    // supplier erasing an order is a supplier erasing evidence), and Shop+'s
    // intake secret must never open it (a producer must not be able to
    // un-deliver what it delivered). The object bounds what a purge means;
    // this line bounds who may ask.
    if (request.method === 'POST' && fp === '/fulfillment/order/retirer') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleOrderRetirer(request, env);
    }
    // REMBOURSABLE-1 (AUDIT-B+2 F-02) — « Annuler et rembourser »: HIS
    // credential alone, like the retire door above. The supplier's code opens
    // his own refusal, never this one; Shop+'s intake secret opens neither.
    if (request.method === 'POST' && fp === '/fulfillment/order/annuler') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleOrderAnnuler(request, env);
    }
    // « Le coursier ne revient pas » — HIS credential alone, like the two
    // doors above: it clears what the supplier's own confirmed code wrote.
    if (request.method === 'POST' && fp === '/fulfillment/order/coursier-absent') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleOrderCoursierAbsent(request, env);
    }
    // ═══ READINESS-WIRE-1b-i — THE PERSONAL CODE DOOR (founder ruling
    // 2026-08-02: authoring is HIS webapp alone; suppliers are fulfillment-
    // only). The supplier acts left the offers write key ENTIRELY: a
    // suppliers' bundle carrying that key would carry authoring capability.
    // The founder MINTS one personal code per supplier (his ops credential
    // gates the mint); the code is presented as Bearer and IS the identity —
    // supplierId is derived server-side, never claimed by a body. The write
    // key, the ops key, and the intake secret open none of these; the code
    // opens nothing else.
    // CONSOLE-3 — the code INVENTORY: which suppliers hold an active door,
    // since when. The founder's credential, same as every code-admin act;
    // the response carries supplierId + mintedAt only (the DO's allowlist —
    // never a hash, never a code).
    // INVENTAIRE-COMPLET (founder report 2026-08-11) — EVERY offer on the
    // platform, each tagged with its supplier, behind HIS ops credential.
    //
    // WHY IT HAD TO EXIST: his Produits tab could only ask `?supplierId=…` and
    // it sourced those ids from the ACTIVE-CODE roster, so a product whose
    // supplier no longer holds a code was invisible AND undeletable from
    // Boutik+ while `/supply-projections` went on serving it to Shop+ forever.
    // He reported it as « deleted and still on Opportunités »; it had never
    // been deletable at all.
    //
    // GATED ON `FULFILLMENT_OPS_SECRET`, never the bundled write key: this is
    // the whole platform's supply with supplier identity attached, and that is
    // the founder's read alone — the same credential and the same reasoning as
    // the paid-order book two routes above.
    if (request.method === 'GET' && fp === '/offers/inventaire') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      // CATALOGUE-PAGES-1 — `limit`/`cursor` ride through; none = the whole list, as before.
      return offerRouter.fetch(new Request(`https://do/offers/inventaire${new URL(request.url).search}`), env);
    }
    // STOCK-JOURNAL-1 (B5.2) — « Confirmer le stock », on HIS ops credential
    // like the inventory above: the act moves a counter Shop+ sells on.
    // Neither the bundled write key nor a supplier's personal code opens it
    // (the supplier's own confirm act is deferred — LISTER-POUR: he watches,
    // he edits nothing). No door reads the journal (NOTES-VRAIES). The body is forwarded as-is: the router
    // owns `offerId`, the object owns `commandId`/`available`, one home each.
    if (request.method === 'POST' && fp === '/offers/stock') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      const raw = await request.text();
      const cmd = lireObjet(raw);
      // A body without an offer id goes on as-is: the router owns that refusal.
      if (cmd === null || typeof cmd['offerId'] !== 'string' || cmd['offerId'].trim() === '') {
        return offerRouter.fetch(
          new Request('https://do/offers/stock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw }),
          env,
        );
      }
      const attente = await colisEnAttente(env, cmd['offerId']);
      if ('refus' in attente) return attente.refus;
      // STOCK-VRAI-1 (F-03) — the waiting parcels come from the book, here,
      // never from the caller: any `enAttente` the request carried is replaced.
      return offerRouter.fetch(
        new Request('https://do/offers/stock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...cmd, enAttente: attente.ids }),
        }),
        env,
      );
    }
    // STOCK-VRAI-1 (F-03) — the count sheet's « N colis vendus attendent le
    // coursier », by the same join and the same rule the confirm act applies.
    if (request.method === 'GET' && fp === '/offers/stock/attente') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      const offerId = new URL(request.url).searchParams.get('offerId');
      if (offerId === null || offerId.trim() === '') return Response.json({ error: 'malformed', param: 'offerId' }, { status: 400 });
      const attente = await colisEnAttente(env, offerId);
      if ('refus' in attente) return attente.refus;
      return offerRouter.fetch(
        new Request('https://do/offers/stock/attente', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ offerId, enAttente: attente.ids }),
        }),
        env,
      );
    }
    // STOCK-VRAI-1 (F-12) — « Prolonger d'un an »: HIS key alone, like the
    // stock act (the audit's safest default: nobody else renews an offer).
    if (request.method === 'POST' && fp === '/offers/prolonger') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return offerRouter.fetch(
        new Request('https://do/offers/prolonger', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: await request.text() }),
        env,
      );
    }
    if (request.method === 'GET' && fp === '/fulfillment/supplier-codes') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return handleSupplierCodesList(env);
    }
    if (request.method === 'POST' && fp === '/fulfillment/supplier-code') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return acteSurAcces(request, env, 'mint');
    }
    /**
     * PURGE-FOURNISSEUR — « remove and erase completely the supplier and all
     * its products » (founder 2026-08-11). IRREVERSIBLE, and gated on his own
     * credential like every other act on this screen.
     */
    if (request.method === 'POST' && fp === '/fulfillment/supplier/effacer') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return effacerFournisseur(request, env);
    }
    if (request.method === 'POST' && fp === '/fulfillment/supplier-code/revoke') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return acteSurAcces(request, env, 'revoke');
    }
    // CATALOGUE-PAGES-1 (F-05) — the rest of a cut's (or a re-mint's) product
    // walk, one page per call. HIS credential, like the act it continues.
    if (request.method === 'POST' && fp === '/fulfillment/supplier-acces/suite') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return suiteAcces(request, env);
    }
    // CODE-REVU (founder ruling 2026-08-09): reread a code already given —
    // the same founder-only door as the mint it rereads.
    if (request.method === 'POST' && fp === '/fulfillment/supplier-code/reveal') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return forwardOpsCodeAdmin(request, env, '/code/reveal');
    }
    if (request.method === 'GET' && fp === '/fulfillment/mine') {
      return forwardSupplierAct(request, env, '/mine');
    }
    // ═══ LISTER-POUR-1a — HIS OWN PRODUCTS, THROUGH HIS OWN DOOR (founder
    // order 2026-08-02: the founder lists FOR suppliers; each supplier WATCHES
    // his own, and edits nothing). The write side needs no change — POST
    // /offers has been the founder-seed path behind the write key since day
    // one, and no personal code opens it. This is the missing READ.
    //
    // WHY NOT `GET /offers?supplierId=…`: that route's own header records the
    // hazard — its scope is a FILTER the caller names, not an authorization,
    // "nil while one supplier exists, real the day there are two." This route
    // is the day there are two, so here the identity is DERIVED: the Bearer
    // personal code resolves to a supplierId inside the book (same door as
    // /fulfillment/mine), and the derived id — never a claimed one — scopes
    // the list. Missing, unknown and revoked codes answer ONE identical 401.
    //
    // A named scope is REFUSED, not stripped (the refuse-don't-ignore law):
    // silently ignoring `?supplierId=` would teach the one caller who tries
    // it that naming a neighbour works.
    if (request.method === 'GET' && fp === '/offers/mine') {
      if (new URL(request.url).searchParams.has('supplierId')) {
        return Response.json({ error: 'scope_is_derived' }, { status: 400 });
      }
      const auth = request.headers.get('Authorization') ?? '';
      const presented = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : '';
      const supplierId = await resolveSupplierIdByCode(env, presented);
      if (supplierId === null) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      // CATALOGUE-PAGES-1 — his page request rides through; the scope stays derived.
      const q = new URL(request.url).searchParams;
      const page = ['limit', 'cursor'].flatMap((k) => (q.has(k) ? [`&${k}=${encodeURIComponent(q.get(k)!)}`] : [])).join('');
      return offerRouter.fetch(new Request(`https://do/offers?supplierId=${encodeURIComponent(supplierId)}${page}`), env);
    }
    if (request.method === 'POST' && fp === '/fulfillment/accept') {
      return forwardSupplierAct(request, env, '/accept');
    }
    // REMBOURSEMENT-2 — « Je ne peux pas fournir »: the supplier refuses a paid
    // order through his OWN door, identity from his code, like accept.
    if (request.method === 'POST' && fp === '/fulfillment/refuse') {
      return forwardSupplierAct(request, env, '/refuse');
    }
    if (request.method === 'POST' && fp === '/fulfillment/ready/challenge') {
      return forwardSupplierAct(request, env, '/ready/challenge');
    }
    if (request.method === 'POST' && fp === '/fulfillment/ready') {
      return forwardSupplierAct(request, env, '/ready');
    }
    // RAMASSAGE (founder, 2026-08-09: « that screen should be on the
    // supplier's console not mine ») — the pickup check, through the
    // supplier's OWN door: his personal code is the identity, the book
    // proves the order is his, and Séra answers the verdict server-side.
    if (request.method === 'POST' && fp === '/fulfillment/ramassage/verify') {
      return forwardSupplierAct(request, env, '/ramassage/verify');
    }
    // RETOUR-VIVANT-1 — the return check, the ramassage door's mirror: the
    // coursier brings a refused colis back, the supplier types HIS return
    // code, Séra judges it server-side.
    if (request.method === 'POST' && fp === '/fulfillment/retour/verify') {
      return forwardSupplierAct(request, env, '/retour/verify');
    }
    // SONNERIE-1 — the supplier's phones: the key a phone subscribes with, a
    // phone that asks to ring at each new order, and one that stops.
    if (request.method === 'GET' && fp === '/fulfillment/sonnerie') {
      return forwardSupplierAct(request, env, '/sonnerie/cle');
    }
    if (request.method === 'POST' && fp === '/fulfillment/sonnerie') {
      return forwardSupplierAct(request, env, '/sonnerie');
    }
    if (request.method === 'POST' && fp === '/fulfillment/sonnerie/arreter') {
      return forwardSupplierAct(request, env, '/sonnerie/arreter');
    }
    // ECRAN-ARRETE-1 — the supplier's page stopped, and says so.
    if (request.method === 'POST' && fp === '/fulfillment/ecran-arrete') {
      return forwardSupplierAct(request, env, '/ecran-arrete');
    }
    // PHOTO-PORTE-2 — his « prêt » photograph, through his own door: the book
    // says whether his code is live BEFORE a byte is read or relayed, and
    // what goes in stays provisional until his « prêt » claims it.
    if (request.method === 'POST' && fp === '/fulfillment/media') {
      const auth = request.headers.get('Authorization') ?? '';
      const presented = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : '';
      if ((await resolveSupplierIdByCode(env, presented)) === null) {
        return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401 });
      }
      return relayerPhoto(request, env, '/media', PHOTO_MAX, PHOTO_DELAI_MS);
    }

    // CLE-FONDATEUR-1 (AUDIT-B+2 F-01) — EVERY WRITE below this line (publish,
    // attach photos, delete) opens to ONE credential: the founder's operations
    // key, typed on his own device and presented as Bearer — the key that
    // already guards his orders, stock and supplier codes. It used to be
    // `X-Write-Key`, a shared key built into his console page (the supplier-#2
    // credential precondition of LISTER-POUR). Gated before
    // any dispatch or existence lookup, so the 401 is never an oracle; an unset
    // secret refuses every write.
    if (isWrite(request.method)) {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
    }

    const { pathname } = new URL(request.url);
    // PHOTO-PORTE-2 — his photograph, clip and vignette, behind the gate above.
    if (request.method === 'POST' && pathname === '/offers/media') {
      return relayerPhoto(request, env, '/media', PHOTO_MAX, PHOTO_DELAI_MS);
    }
    if (request.method === 'POST' && pathname === '/offers/media/video') {
      return relayerPhoto(request, env, '/media/video', CLIP_MAX, CLIP_DELAI_MS);
    }
    if (request.method === 'POST' && pathname === '/offers/media/thumb') {
      const pour = new URL(request.url).searchParams.get('for') ?? '';
      return relayerPhoto(request, env, `/media/thumb?for=${encodeURIComponent(pour)}`, VIGNETTE_MAX, PHOTO_DELAI_MS);
    }
    // POST /offers (the founder-seed write path) → the offer DO router.
    //
    // LISTER-POUR-1a' (founder-approved 2026-08-02): a create may only name a
    // supplierId the book KNOWS — one currently holding an active personal
    // code. Without this, one typo strands a product on a ghost supplier no
    // screen will ever show: `/offers/mine` scopes by the DERIVED id, so a
    // mis-attributed offer is invisible to the very supplier it was meant
    // for, silently. The check keys on the SAME registry CONSOLE-3 lists —
    // the founder admits a supplier first, lists second. His own number has no
    // admission to give it: his first listing for himself opens it
    // (LISTER-POUR-VOUS), unless he has cut it.
    //
    // Only the CREATE is gated: /offers/assets and /offers/delete name an
    // offerId whose attribution is already settled. A body from which no
    // supplierId can be read passes through UNJUDGED — the offer DO's own
    // validation owns malformed, and owns it entirely (one home for that
    // refusal, not two that can drift).
    if (request.method === 'POST' && pathname === '/offers') {
      const raw = await request.text();
      let named = '';
      try {
        const body = JSON.parse(raw) as { product?: { supplierId?: unknown } };
        if (typeof body?.product?.supplierId === 'string') named = body.product.supplierId;
      } catch { /* the DO's validation owns malformed */ }
      if (named !== '' && !(await supplierPeutEtreNomme(env, named))) {
        return Response.json({ error: 'unknown_supplier', supplierId: named }, { status: 400 });
      }
      // PHOTO-PROVISOIRE-1 — every photo it names is claimed before the offer
      // object sees the write; no claim, no write.
      if (!(await garderLesPhotos(env.MEDIA_PHOTO, photosNommees(lireJson(raw))))) return mediaIndisponible();
      return offerRouter.fetch(new Request(request.url, { method: 'POST', headers: request.headers, body: raw }), env);
    }

    // POST /offers/assets — THE COMPLETION PATH (attach photographs to an
    // existing offer). A WRITE, so the gate above has already run; same key,
    // same 401, no separate credential. PHOTO-PROVISOIRE-1: its photos are
    // claimed first, as a publish's are.
    if (request.method === 'POST' && pathname === '/offers/assets') {
      const raw = await request.text();
      if (!(await garderLesPhotos(env.MEDIA_PHOTO, photosNommees(lireJson(raw))))) return mediaIndisponible();
      return offerRouter.fetch(new Request(request.url, { method: 'POST', headers: request.headers, body: raw }), env);
    }

    // POST /offers/delete — OFFER-DELETE-1 (founder feature 2026-07-27). A
    // WRITE like the two above: the gate has already run; same key, same 401.
    // NOT WHILE ONE OF ITS ORDERS IS ON THE ROAD: asked of the book BEFORE any
    // removal, so a refusal leaves the offer and its journal exactly as they
    // were. An offer already gone walks on — the replay of a half-finished
    // delete must still converge.
    if (request.method === 'POST' && pathname === '/offers/delete') {
      const raw = await request.text();
      let offerId = '';
      try {
        const body = JSON.parse(raw) as { offerId?: unknown } | null;
        if (typeof body?.offerId === 'string') offerId = body.offerId;
      } catch { /* the DO's validation owns malformed */ }
      if (offerId !== '') {
        const ouvertes = await commandesOuvertes(env, offerId);
        if ('refus' in ouvertes) {
          if (ouvertes.refus.status !== 404) return ouvertes.refus;
        } else if (ouvertes.ids.length > 0) {
          return Response.json({ error: 'commande_ouverte' }, { status: 409 });
        }
      }
      return offerRouter.fetch(new Request(request.url, { method: 'POST', headers: request.headers, body: raw }), env);
    }


    // GET /offers (the founder's admin list, any supplier by id) is a GET, so
    // the write gate above skipped it — gated EXPLICITLY here with the same
    // founder key before any dispatch (CLE-FONDATEUR-1: it used to open to the
    // retired shared key).
    if (request.method === 'GET' && pathname === '/offers') {
      const refused = await porteFondateur(request, env);
      if (refused) return refused;
      return offerRouter.fetch(request, env);
    }

    // SUPPLY-READ-AUTH — the wire's read side is a SERVICE-TO-SERVICE route and is
    // gated by `Authorization: Bearer` against SUPPLY_READ_SECRET.
    //
    // WHY IT IS GATED AT ALL: the projection carries `basePrice` and
    // `resellerCommission`, and product version ids are guessable. Open to the
    // internet, anyone who guesses one reads a supplier's cost structure.
    //
    // WHY IT IS GATED **HERE**: before `resolveOfferStore`, so an unauthorised
    // caller never reaches a Durable Object and the 401 cannot become an existence
    // oracle — a wrong id and a real id are indistinguishable without the secret.
    //
    // `/health` and unknown routes fall through UNGATED, deliberately: the health
    // door is how the deploy is verified and it carries no supply data.
    const { pathname: p } = new URL(request.url);
    if (isSupplyRoute(p)) {
      const refused = await rejectUnauthorizedSupplyRead(request, env);
      if (refused) return refused;
    }

    // GET /supply-projection/:pv (now gated, above) + health → the supply fetch
    // over the DURABLE store, resolved here against the DO namespace via the
    // fetcher shim (the analogue of shop-plus's read-path shim).
    const store = resolveOfferStore({ OFFER_DO: { fetch: (req: Request): Promise<Response> => offerRouter.fetch(req, env) } });
    // STOCK-JOURNAL-1 — the reconfirmation window rides into the SAME ladder
    // his list reads, so Shop+ and his console can never disagree about a
    // frozen product.
    return makeSupplyFetch(store, undefined, makeHealthFetch(SERVICE_NAME, sansLigne), undefined, env, stockDueMs(env))(request);
}
