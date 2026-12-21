/**
 * COMBINED SLICE — the supplier app's client to the LIVE media-service upload
 * (`POST /media`, MEDIA-UPLOAD-ROUTE-1). The seam mirrors `service.ts` exactly,
 * because the properties are the same ones:
 *
 * · UNSET RESOLVES TO NULL, NEVER TO A FAKE. `resolveMediaService()` returns the
 *   real HTTP client or null; there is no demo branch and no import of one. A
 *   null service means photographs cannot upload — the product publishes with
 *   `assetRefs: []` (the honest empty) and the completion path adds them later.
 * · TYPED FAILURE CAUSES: only `http` may claim the service answered.
 * · THE RESPONSE IS VALIDATED AT THE BOUNDARY — `readUploadResult` by hand
 *   (Metro law: no `@platform/*` runtime import).
 *
 * THE WIRE (PHOTO-PORTE-2): his photographs go up through the ORDER service —
 * raw image bytes to `/offers/media` (the clip to `/offers/media/video`, a
 * vignette to `/offers/media/thumb`), on the operator key he typed on this
 * device. The order service carries the bytes on to the media service over a
 * service binding — its private photo door (`PhotoDepot`), with no URL and no
 * key — and answers what the media service answered, read from its
 * source (`services/media-service/worker/index.ts`): the declared Content-Type
 * is IGNORED (the sniff decides); 201 answers `{ref, contentType, width,
 * height, byteLength}` where `ref` is an opaque `media/{uuid}` key; a 400
 * carries a TYPED reason (empty · unsupported_type · too_large ·
 * bad_dimensions). Its own two answers: 401 for a refused operator key, 502
 * when the media service is out of reach.
 *
 * SHA256 IS COMPUTED ON-DEVICE, per ref, over the EXACT bytes uploaded —
 * expo-crypto's `digest` (the OS digest), never a JS reimplementation. The hash
 * lands in canon `MediaRef.sha256`, so what the offer record claims about a
 * photograph is derived from the bytes his phone actually sent.
 *
 * ENV NAMES (inlined at bundle time by babel-preset-expo — DOT access only):
 * `EXPO_PUBLIC_OFFER_BASE` (where the photographs go up) and
 * `EXPO_PUBLIC_MEDIA_BASE` (where they are read and revoked). Both are
 * addresses, never credentials: no key rides this page — the upload rides the
 * operator key he typed, the revoke the photo key he typed.
 */
import * as Crypto from 'expo-crypto';
import {
  hexOfDigest,
  MEDIA_THUMB_TOKEN_HEADER,
  MEDIA_WRITE_KEY_HEADER,
  readRevokeResult,
  readThumbResult,
  readUploadResult,
  type RevokedImage,
  type StoredThumb,
} from './media-wire';
import type { FailureCause, ServiceResult } from './service';
import { readStoredClePhotos, readStoredOpsKey } from '../operations/service';
import type { MediaRefInput } from './assets';
import { fetchBorne, CLIP_MS, PHOTO_MS } from '../reseau';

export interface MediaServicePort {
  /**
   * Upload one image's bytes; the returned MediaRef carries the ON-DEVICE
   * sha256. MEDIA-PORTE-1 (F-41) — beside it, NOT inside it, the one-time
   * token that alone opens this photograph's vignette slot (`null` from an
   * older media service). Kept out of the MediaRef on purpose: canon
   * `ProductAssets` is strict and the token is nobody's business but the
   * vignette upload's.
   */
  uploadImage(bytes: Uint8Array): Promise<ServiceResult<UploadedPhoto>>;
  /**
   * MEDIA-REVOKE-1 (founder 2026-07-27: *"continue the cleaning of the bytes
   * after the delete"*). Destroys a deleted product's photograph at the origin
   * — BOUNDED-LATENCY, never instant (caches drain within their TTLs), and
   * idempotent, so a replay after a lost answer converges.
   */
  revokeImage(ref: string): Promise<ServiceResult<RevokedImage>>;
  /**
   * VIDEO-PRODUIT-1c — upload the ≤ 6 s product clip. The service MEASURES the
   * duration from the container's own header and refuses too_long/unreadable
   * by name; the returned `durationSeconds` is the measured value the caller
   * turns into canon's integer `durationSec` (ceil) — never its own clock.
   */
  uploadVideo(bytes: Uint8Array): Promise<ServiceResult<VideoRefInput>>;
  /**
   * THUMB-PRODUIT-1 (founder 2026-08-11: *« fix the full size photograph »*).
   * Store the 320 px vignette OF an already-uploaded photograph, so a 54 px row
   * on his « À traiter » board stops pulling the whole 1280 px file.
   *
   * IT CAN NEVER BLOCK A PUBLISH, and the port's shape says so rather than
   * relying on a caller to remember: it answers a `ServiceResult` like every
   * other call, and the ONE call site treats every failure — including the
   * service's honest 409 « already there » — as « the photograph still ships,
   * the row is just heavier ». A vignette is an optimisation; a product is not.
   */
  uploadThumb(parentRef: string, thumbToken: string | null, bytes: Uint8Array): Promise<ServiceResult<StoredThumb>>;
}

/** MEDIA-PORTE-1 — what a photograph's upload hands back: its canon MediaRef,
 *  and the vignette token that must never ride inside it. */
export interface UploadedPhoto {
  readonly media: MediaRefInput;
  readonly thumbToken: string | null;
}

/** What the video door answers: the MediaRef fields + the MEASURED duration. */
export interface VideoRefInput {
  readonly ref: string;
  readonly sha256: string;
  readonly mimeType: string;
  readonly durationSeconds: number;
}

/** The OS digest over the exact bytes — lowercase hex, canon's sha256 shape. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return hexOfDigest(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes));
}

/** How long a fire-and-forget revoke may hold the delete flow's pending state. */
const REVOKE_TIMEOUT_MS = 10_000;

/** THUMB-PRODUIT-1 — how long the vignette may hold the PUBLISH. Shorter than
 *  the revoke's, because this one sits in the middle of his primary action and
 *  a vignette is worth no part of a publish. */
const THUMB_TIMEOUT_MS = 8_000;

/** No operator key on this device: nothing leaves the phone. The flows ask
 *  for the key before they get here (« Pour publier, entrez d'abord votre clé
 *  d'opérateur. »); this is for a key forgotten in between. */
const SANS_CLE = { ok: false, cause: 'device', reason: 'sans_cle' } as const;

/** 502 is the order service saying the media service is out of reach: no
 *  photograph was stored, exactly as when the network fails. */
const injoignable = (text: string) => ({ ok: false, cause: 'network', reason: `HTTP 502: ${text.slice(0, 300)}` }) as const;

export class HttpMediaService implements MediaServicePort {
  /**
   * Two doors, two keys (PHOTO-PORTE-2). A photograph goes UP through the
   * order service on the operator key he typed (`readStoredOpsKey`), read at
   * the moment of each upload, so a key he retypes after a refusal is the
   * one the next photo carries. It comes DOWN at the media service on the
   * revoke key he typed (MEDIA-KEY-SPLIT, CLE-FONDATEUR-1). An absent revoke
   * key travels as '' and the service answers its one identical 401 — a typed
   * `http` failure, the wire's own truth, never a fake locally minted one.
   * Every caller counts the refusals and says how many photos remain.
   */
  constructor(private readonly offerBase: string, private readonly mediaBase: string, private readonly revokeKey: string = '') {}

  private cle(): { Authorization: string } | null {
    const cle = readStoredOpsKey();
    return cle === null ? null : { Authorization: `Bearer ${cle}` };
  }

  async uploadImage(bytes: Uint8Array): Promise<ServiceResult<UploadedPhoto>> {
    const cle = this.cle();
    if (cle === null) return SANS_CLE;
    // The hash is computed BEFORE the upload, over the same bytes handed to
    // fetch — so a transport that mangled the body would be caught by the
    // service's own sniff/decode, never papered over by hashing what came back.
    const sha256 = await sha256Hex(bytes);
    let res: Response;
    try {
      res = await fetchBorne(`${this.offerBase.replace(/\/+$/, '')}/offers/media`, {
        method: 'POST',
        headers: cle,
        // raw bytes — no multipart, no filename (the route reads no name). RN's
        // fetch types predate BufferSource bodies; the runtime accepts them.
        body: bytes as unknown as Parameters<typeof fetch>[1] extends { body?: infer B } ? B : never,
      }, PHOTO_MS);
    } catch (err) {
      return { ok: false, cause: 'network', reason: `réseau: ${String((err as Error)?.message ?? err)}` };
    }
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      // Response.text() rejects when the body stream dies after the status
      // line — a TYPED network failure, never a throw into the UI (verifier
      // finding 2026-07-27, all read-the-body sites hardened together).
      return { ok: false, cause: 'network', reason: `réseau: ${String((err as Error)?.message ?? err)}` };
    }
    if (res.status === 502) return injoignable(text);
    if (!res.ok) {
      // 401 his key refused · 400 with the validator's typed reason — verbatim.
      return { ok: false, cause: 'http', reason: `HTTP ${res.status}: ${text.slice(0, 300)}` };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, cause: 'unreadable', reason: `réponse illisible: ${text.slice(0, 300)}` };
    }
    const image = readUploadResult(parsed);
    if (image === null) {
      return { ok: false, cause: 'unreadable', reason: `réponse inattendue: ${text.slice(0, 300)}` };
    }
    return {
      ok: true,
      value: { media: { ref: image.ref, sha256, mimeType: image.contentType }, thumbToken: image.thumbToken ?? null },
    };
  }

  async uploadVideo(bytes: Uint8Array): Promise<ServiceResult<VideoRefInput>> {
    // Same laws as uploadImage: hash BEFORE upload over the same bytes; raw
    // body; the service's typed refusals travel verbatim (too_long,
    // unreadable_duration, too_large, unsupported_type, location_present,
    // unreadable_metadata — his screen says why).
    const cle = this.cle();
    if (cle === null) return SANS_CLE;
    const sha256 = await sha256Hex(bytes);
    let res: Response;
    try {
      res = await fetchBorne(`${this.offerBase.replace(/\/+$/, '')}/offers/media/video`, {
        method: 'POST',
        headers: cle,
        body: bytes as unknown as Parameters<typeof fetch>[1] extends { body?: infer B } ? B : never,
      }, CLIP_MS);
    } catch (err) {
      return { ok: false, cause: 'network', reason: `réseau: ${String((err as Error)?.message ?? err)}` };
    }
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      return { ok: false, cause: 'network', reason: `réseau: ${String((err as Error)?.message ?? err)}` };
    }
    if (res.status === 502) return injoignable(text);
    if (!res.ok) {
      return { ok: false, cause: 'http', reason: `HTTP ${res.status}: ${text.slice(0, 300)}` };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, cause: 'unreadable', reason: `réponse illisible: ${text.slice(0, 300)}` };
    }
    // Strict read, the port's standing law: a half-formed answer is unreadable.
    const r = parsed as Record<string, unknown> | null;
    if (
      r === null || typeof r !== 'object' ||
      typeof r['ref'] !== 'string' || r['ref'] === '' ||
      typeof r['contentType'] !== 'string' || r['contentType'] === '' ||
      typeof r['durationSeconds'] !== 'number' || !(r['durationSeconds'] > 0)
    ) {
      return { ok: false, cause: 'unreadable', reason: `réponse inattendue: ${text.slice(0, 300)}` };
    }
    return { ok: true, value: { ref: r['ref'], sha256, mimeType: r['contentType'], durationSeconds: r['durationSeconds'] } };
  }

  async uploadThumb(parentRef: string, thumbToken: string | null, bytes: Uint8Array): Promise<ServiceResult<StoredThumb>> {
    // NO HASH HERE, and that is deliberate: a vignette is not a canon `MediaRef`
    // and never enters `ProductAssets` — it is addressed FROM its parent
    // (`?v=thumb`), so there is nothing for a sha256 to be recorded on. Hashing
    // it would produce a number no record could carry.
    // ⚠ BOUNDED, exactly like `revokeImage` below and for the same reason a
    // verifier found there in 2026-07-27 — sharpened here by a second one: a
    // socket that stalls is NOT a throw, so the caller's try/catch cannot save
    // it. This call sits INSIDE the publish, so an unbounded await would leave
    // `inFlight` true forever and « Publier » dead on the screen, with the
    // photographs already in R2 and the product never published. An
    // optimisation that can cost him the publish is the worse bug.
    // PREUVE-PRETE-1 (verifier MINOR 1) — the reply's body is read inside
    // the ceiling too: a thumb answer that stalls halfway held the publish.
    const cle = this.cle();
    if (cle === null) return SANS_CLE;
    let res: Response;
    try {
      res = await fetchBorne(
        `${this.offerBase.replace(/\/+$/, '')}/offers/media/thumb?for=${encodeURIComponent(parentRef)}`,
        {
          method: 'POST',
          // MEDIA-PORTE-1 (F-41) — the photograph's own token opens its slot.
          // No token (an older media service answered none): sent headerless,
          // and the service decides.
          headers: {
            ...cle,
            ...(thumbToken !== null ? { [MEDIA_THUMB_TOKEN_HEADER]: thumbToken } : {}),
          },
          body: bytes as unknown as Parameters<typeof fetch>[1] extends { body?: infer B } ? B : never,
        },
        THUMB_TIMEOUT_MS,
      );
    } catch (err) {
      return { ok: false, cause: 'network', reason: `réseau: ${String((err as Error)?.message ?? err)}` };
    }
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      return { ok: false, cause: 'network', reason: `réseau: ${String((err as Error)?.message ?? err)}` };
    }
    if (res.status === 502) return injoignable(text);
    if (!res.ok) {
      // 409 already_set · 404 no_parent · 403 wrong_token · 400 typed validator
      // reason · 401 — all travel verbatim. The call site does not branch on them; they are here so
      // a failure is READABLE rather than invisible.
      return { ok: false, cause: 'http', reason: `HTTP ${res.status}: ${text.slice(0, 300)}` };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, cause: 'unreadable', reason: `réponse illisible: ${text.slice(0, 300)}` };
    }
    const stored = readThumbResult(parsed);
    // AN ANSWER ABOUT ANOTHER PHOTOGRAPH IS NOT AN ANSWER TO THIS REQUEST.
    if (stored === null || stored.for !== parentRef) {
      return { ok: false, cause: 'unreadable', reason: `réponse inattendue: ${text.slice(0, 300)}` };
    }
    return { ok: true, value: stored };
  }

  async revokeImage(ref: string): Promise<ServiceResult<RevokedImage>> {
    // BOUNDED WAIT (verifier finding 2026-07-27): this call runs INSIDE the
    // delete's pending state and its result is deliberately ignored — a hung
    // media service must not hold a SUCCESSFUL delete's UI hostage for
    // minutes. Ten seconds, then a typed network failure and the flow moves
    // on; the bytes orphan exactly as any other failed revoke leaves them.
    let res: Response;
    try {
      res = await fetchBorne(`${this.mediaBase.replace(/\/+$/, '')}/media/revoke`, {
        method: 'POST',
        // The REVOKE credential he typed, at the media service itself — the
        // upload door never carries a delete (MEDIA-KEY-SPLIT).
        headers: { 'Content-Type': 'application/json', [MEDIA_WRITE_KEY_HEADER]: this.revokeKey },
        body: JSON.stringify({ ref }),
      }, REVOKE_TIMEOUT_MS);
    } catch (err) {
      return { ok: false, cause: 'network', reason: `réseau: ${String((err as Error)?.message ?? err)}` };
    }
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      // Response.text() rejects when the body stream dies after the status
      // line — a TYPED network failure, never a throw into the UI (verifier
      // finding 2026-07-27, all read-the-body sites hardened together).
      return { ok: false, cause: 'network', reason: `réseau: ${String((err as Error)?.message ?? err)}` };
    }
    if (!res.ok) return { ok: false, cause: 'http', reason: `HTTP ${res.status}: ${text.slice(0, 300)}` };
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, cause: 'unreadable', reason: `réponse illisible: ${text.slice(0, 300)}` };
    }
    const outcome = readRevokeResult(parsed);
    if (outcome === null) return { ok: false, cause: 'unreadable', reason: `réponse inattendue: ${text.slice(0, 300)}` };
    return { ok: true, value: outcome };
  }
}

/**
 * Resolve the LIVE media service, or null when unconfigured. Dot access so
 * babel-preset-expo inlines at bundle time; bracket access would survive to a
 * runtime lookup that is always undefined in a release bundle.
 */
/**
 * THE READ BASE ONLY (PRODUITS-READ-1). Media READS are UNAUTHENTICATED — the
 * media Worker's write gate short-circuits GETs, so `${base}/${ref}` renders a
 * product photograph with NO key. This deliberately does not touch the write
 * key: displaying an image must never require the credential that uploads one.
 * `null` when unset ⇒ the tile shows its « Sans photo » placeholder rather than
 * a broken image.
 */
export function resolveMediaBase(): string | null {
  const base = process.env.EXPO_PUBLIC_MEDIA_BASE;
  return typeof base === 'string' && base.trim() !== '' ? base.replace(/\/+$/, '') : null;
}

export function resolveMediaService(): MediaServicePort | null {
  const offerBase = process.env.EXPO_PUBLIC_OFFER_BASE;
  const mediaBase = process.env.EXPO_PUBLIC_MEDIA_BASE;
  // The revoke key is OPTIONAL by design: uploads (the app's core function)
  // never wait on it, and without it the service refuses each revoke with the
  // same 401 it gives everyone — fail-closed on the WIRE, not simulated here.
  // Read at resolve time, so a key he typed a moment ago is the one used.
  const revokeKey = readStoredClePhotos() ?? '';
  if (offerBase && mediaBase) return new HttpMediaService(offerBase, mediaBase, revokeKey);
  return null;
}

/**
 * F-68 — destroy these photographs and answer the ones that are STILL THERE.
 *
 * Every screen that deletes photos used to fire the revokes and read none of
 * the answers, so a refused key left every photograph readable at its url
 * while the screen said nothing. Now the refs that did not go come back, so
 * the screen can say how many remain and offer to try again. The service is
 * resolved HERE, per call: a retry after he fixes the key uses the new key.
 * Only `media/` refs are this system's to revoke; anything else is ignored.
 */
export async function effacerPhotos(refs: readonly string[]): Promise<string[]> {
  const nos = refs.filter((r) => r.startsWith('media/'));
  if (nos.length === 0) return [];
  const media = resolveMediaService();
  if (media === null) return nos;
  const restantes: string[] = [];
  for (const ref of nos) {
    try {
      const res = await media.revokeImage(ref);
      if (!res.ok) restantes.push(ref);
    } catch {
      restantes.push(ref);
    }
  }
  return restantes;
}

/**
 * F-68 (verifier BLOCKER + MAJOR) — THE PHOTOS STILL TO DESTROY, remembered by
 * the DEVICE, not by a screen.
 *
 * Held in a screen's state, the list died the moment he followed its own
 * advice (« Vérifiez la clé des photos dans Opérations »): the tab switch
 * unmounted Produits and the photos stayed readable with nothing remembering
 * them. So the list lives in his browser storage (a page-lifetime copy where
 * the browser refuses storage), shared by every screen that deletes photos.
 *
 * AND IT IS UPDATED IN PLACE: a retry removes only the photos IT destroyed, and
 * an append only adds — so a retry still running can never overwrite photos a
 * delete added meanwhile. Each read-modify-write runs with no await inside it.
 */
const PHOTOS_RESTANTES_STORAGE = 'boutik.photos.restantes';
let photosSecours: readonly string[] = [];

function lirePhotos(): readonly string[] {
  try {
    if (typeof localStorage === 'undefined') return photosSecours;
    const brut = localStorage.getItem(PHOTOS_RESTANTES_STORAGE);
    if (brut === null) return [];
    const lu: unknown = JSON.parse(brut);
    return Array.isArray(lu) ? lu.filter((r): r is string => typeof r === 'string' && r.startsWith('media/')) : [];
  } catch {
    return photosSecours;
  }
}

function ecrirePhotos(liste: readonly string[]): readonly string[] {
  photosSecours = liste;
  try {
    if (typeof localStorage !== 'undefined') {
      if (liste.length === 0) localStorage.removeItem(PHOTOS_RESTANTES_STORAGE);
      else localStorage.setItem(PHOTOS_RESTANTES_STORAGE, JSON.stringify(liste));
    }
  } catch {
    // storage refused — the page-lifetime copy above still holds them
  }
  return liste;
}

/** The photos still to destroy, as this device remembers them. */
export function photosRestantes(): readonly string[] {
  return lirePhotos();
}

/** Remember photos that did not go (no duplicates). Returns the whole list. */
export function garderPhotosRestantes(refs: readonly string[]): readonly string[] {
  const tenues = lirePhotos();
  return ecrirePhotos([...tenues, ...refs.filter((r, i) => r.startsWith('media/') && !tenues.includes(r) && refs.indexOf(r) === i)]);
}

/**
 * DEVICE FIRST — for photographs only this console can still reach (the
 * service that named them has already let them go). The whole set is written
 * to the device's list BEFORE the first revoke, and each one leaves the list
 * the moment it is destroyed: a page that closes half-way leaves exactly the
 * ones not yet destroyed, and « Réessayer d'effacer les photos » finishes them.
 * Returns the whole list as the device now holds it.
 */
export async function effacerPhotosAppareilDabord(refs: readonly string[]): Promise<readonly string[]> {
  const nos = [...new Set(refs.filter((r) => r.startsWith('media/')))];
  garderPhotosRestantes(nos);
  for (const ref of nos) {
    if ((await effacerPhotos([ref])).length === 0) ecrirePhotos(lirePhotos().filter((r) => r !== ref));
  }
  return lirePhotos();
}

/**
 * Try again, on the photo key as it is NOW. Only the photos this attempt
 * actually destroyed leave the list; anything added while it ran stays.
 */
export async function reessayerPhotosRestantes(): Promise<readonly string[]> {
  const tentees = lirePhotos();
  if (tentees.length === 0) return tentees;
  const reste = await effacerPhotos(tentees);
  const detruites = tentees.filter((r) => !reste.includes(r));
  return ecrirePhotos(lirePhotos().filter((r) => !detruites.includes(r)));
}

// referenced so the type-only import is load-bearing for the cause taxonomy
export type { FailureCause };
