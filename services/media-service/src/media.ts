import { PRODUCT_VIDEO_MAX_SEC } from '@platform/contracts';
import { timingSafeEqual } from '@boutik/service-auth';
import { assertOpaqueMediaKey, mintMediaKey } from './media-key.js';
import type { MediaStore, StoredObject } from './media-store.js';

/**
 * BOUTIK-MEDIA-1 — the through-a-service image pipeline: receive → VALIDATE →
 * store (via {@link MediaStore}) → hand back an OPAQUE ref.
 *
 * WHAT IS PORTED (shop-plus plumbing, proven): the magic-byte sniff, the pure-JS
 * PNG-IHDR / JPEG-SOF dimension read, and the size/dimension bounds. All pure, no
 * image library, no inference — deterministic only (loi 5).
 *
 * WHAT IS DELIBERATELY NOT PORTED (shop-plus policy):
 *   · NO `pending_review` / `approve` / `reject` machine. Founder ruling
 *     2026-07-24: product images carry no separate review state. An image belongs
 *     to a product, the product carries `ProductVersion.moderationState`, and
 *     `buildSupplyProjection` (offer-service `projection.ts`) is the ONLY gate —
 *     an unapproved product never projects its refs. Building a media-moderation
 *     machine here would duplicate a gate that already exists. (shop-plus's
 *     `approve()` has no production caller — its held media is invisible with no
 *     path to live. That trap is not reproduced here.)
 *   · NO audio path (voice notes are a shop-plus surface).
 *   · NO identity-namespaced object keys — see `media-key.ts`.
 *
 * MEDIA KINDS — the adaptation, and a consequence of the opaque-key ruling worth
 * stating plainly: boutik's product-image taxonomy (hero / proof / detail) is
 * carried by the STRUCTURE of canon `ProductAssets`, NOT by the object key and
 * NOT by a field here. The key must be opaque, so it cannot describe a role; every
 * product image validates identically. The role is the slot the ref occupies in
 * `ProductAssets`, which is what the wire mapping reads.
 *
 * NO DURABLE INDEX HERE. This service keeps no registry of key→product: that link
 * IS the offer entry's `ProductAssets` in the offer DO. Stated so nobody later
 * looks for a media registry that was never built.
 */

/* --------------------------------------------------------------- bounds -- */

/** The stored image must already be within this box (the app resizes on device). */
export const IMAGE_STANDARD_MAX_DIM = 2048;
export const IMAGE_MIN_DIM = 200;
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/* -------------------------------------------------------------- vignette -- */

/**
 * ═══ THUMB-PRODUIT-1 — THE VIGNETTE (founder order 2026-08-11) ═══
 *
 * « fix the full size photograph. » His « À traiter » board paints 54 px squares
 * and, until this, each one pulled the WHOLE `heroSquare` — up to 1280 px on its
 * long edge, hundreds of kilobytes — because the read route serves the stored
 * object and no smaller object existed. Twenty rows on a 1 GB Android over a
 * patchy connection is the §5 failure that doctrine names by hand: *a beautiful
 * screen that stutters is a failed screen*.
 *
 * WHERE THE RESIZE HAPPENS, AND WHY IT IS NOT HERE: this Worker has no image
 * decoder, and it is not getting one. Cloudflare's own resizing needs a zone and
 * a paid plan (this service runs on workers.dev) — a commercial commitment that
 * is the founder's to make, not mine. A WASM codec in a Worker would be a large
 * dependency for one 54 px square. THE DEVICE ALREADY RESIZES — `derivativeActions`
 * has bounded every photograph since B1.2 — so the phone that made the derivative
 * makes the vignette too, through the SAME strip → `assertExifFree` funnel, and
 * this service does what it does for every other byte: validates and stores.
 *
 * THE KEY IS DERIVED, AND THAT IS THE WHOLE DESIGN. A vignette has nowhere to
 * live in canon `ProductAssets` (§5.6 is strict and is not mine to widen — §7),
 * so it cannot travel as its own ref. Instead it is addressable FROM the parent:
 * the object sits at `{parentKey}~t`, and `GET /media/{token}?v=thumb` answers
 * it. Three properties survive intact:
 *   · IDENTITY-FREE — the suffix is a constant; the entropy is still the parent's
 *     122 CSPRNG bits and nothing public contributes.
 *   · NOT INDEPENDENTLY ADDRESSABLE — `media/{uuid}~t` fails `isOpaqueMediaKey`,
 *     so the read and revoke routes refuse it as a target on its own.
 *   · NO REGISTRY — derivation is arithmetic. This service still holds no index,
 *     exactly as its header has always claimed.
 *
 * ⚠ WHAT MAKES A DERIVED-KEY WRITE SAFE — THREE GATES, AND THE FIRST ONE IS
 * THE LOAD-BEARING ONE. This is the only route in the service that writes at a
 * key it did not mint, and the write key SHIPPED INSIDE APP BUNDLES while a
 * published product's refs are PUBLIC. So the pair « bundled key + a ref off a
 * vitrine page » had to be unable to put an image on the founder's board:
 *
 *   1. THE PHOTOGRAPH'S OWN TOKEN (MEDIA-PORTE-1, AUDIT-B+2 F-41) — `upload`
 *      mints a one-time random token, stores it in the photograph's R2 custom
 *      metadata and answers it to the uploader ONLY. The vignette door demands
 *      it, compared in constant time. Freshness alone did not close the hole:
 *      the founder's products go public the moment they publish, so a ref
 *      could be read off a page while the window below was still open, and a
 *      vignette whose upload had failed left the slot empty for a stranger.
 *      A photograph stored before the token existed carries none and can
 *      never gain a vignette — its window shut long ago anyway.
 *   2. FRESHNESS — the parent photograph must have been uploaded within
 *      {@link THUMB_WRITE_WINDOW_MS}. The app posts its vignette seconds after
 *      the photograph; the window bounds how long a token is worth anything.
 *   3. WRITE-ONCE — a filled slot is refused, so nothing can be replaced even
 *      inside the window (two racing writers, the second loses).
 *
 * PHOTO-PORTE-2 — and the bundled key no longer reaches this route at all: a
 * vignette enters through `PhotoDepot` alone, behind offer-service's own gate,
 * and the three gates above still stand behind it. Since PORTE-PUBLIQUE-FERMEE
 * no upload key is read anywhere in this service.
 *
 * The cost is stated plainly and it is the right cost: a vignette that does not
 * land within the window NEVER lands. That row stays heavy, forever, until the
 * product is relisted. A heavy row is a performance regression; a stranger's
 * picture on his board is a trust one, and this project trades the first for the
 * second every time.
 */

/** Long edge of the vignette. 54 px at 3× is 162; 320 leaves headroom for a
 *  mid-size card without ever approaching a photograph's weight. */
export const THUMB_MAX_DIM = 320;
/** A floor, so a truncated or junk file cannot pass as a vignette. */
export const THUMB_MIN_DIM = 32;
/** The canon thumbnail row (PERF-BUDGETS « Image sizes »: thumbnail ≤ 15 KB):
 *  every buyer tile and his board load the vignette, so this door is the wall.
 *  The app aims under it (`VIGNETTE_BUDGET_BYTES`); one byte more is `too_large`. */
export const THUMB_MAX_BYTES = 15 * 1024;

/**
 * HOW LONG A PHOTOGRAPH'S VIGNETTE SLOT STAYS OPEN. Fifteen minutes: the app
 * writes within seconds, and the slack covers a slow upload on a bad connection
 * plus a retried publish. It is deliberately far shorter than the time it takes
 * a ref to become public — a product must be published before anyone outside
 * the phone can see its refs at all.
 */
export const THUMB_WRITE_WINDOW_MS = 15 * 60 * 1000;

/** The vignette's storage key, derived from its parent's. A CONSTANT suffix —
 *  no caller input reaches it, and the result is deliberately outside the
 *  opaque shape so no route can address it directly. */
export function thumbKeyFor(parentKey: string): string {
  return `${assertOpaqueMediaKey(parentKey)}~t`;
}

/**
 * CORBEILLE-PHOTO-1 — the hidden bin (founder, 2026-11-28: « A photo you take
 * down or replace goes to a bin no one can open, and is erased after 30 days »).
 * R2 keeps no old versions, so the bin is a copy under this prefix of the same
 * private bucket. No route can name it: every key a route takes must be the
 * opaque `media/…` shape, and R2 keys are literal.
 */
export const CORBEILLE_PREFIX = 'corbeille/';
export const corbeilleDe = (key: string): string => `${CORBEILLE_PREFIX}${key}`;

export type ThumbRejectReason = RejectReason | 'metadata_present' | 'no_parent' | 'wrong_token' | 'already_set' | 'window_closed';

/** Where the photograph's one-time vignette token lives in its R2 custom metadata. */
export const THUMB_TOKEN_META = 'thumbToken';

export type ThumbOutcome =
  | { readonly ok: true; readonly key: string; readonly byteLength: number }
  | { readonly ok: false; readonly reason: ThumbRejectReason };

/* ----------------------------------------------------------- validation -- */

export type ImageFormat = 'jpeg' | 'png';

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0): boolean =>
  sig.every((byte, i) => b[at + i] === byte);

/** Magic-byte image sniff — NEVER trust a declared content-type. jpeg/png only (what the capture emits). */
export function sniffImage(bytes: Uint8Array): ImageFormat | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  return null;
}

const be16 = (b: Uint8Array, at: number): number => (b[at]! << 8) | b[at + 1]!;
// UNSIGNED (verifier M2): the signed `|` version returned negatives for a set
// high bit, so a 64-bit mvhd-v1 duration UNDERSTATED — a 16 s clip measured
// 5.4 s and was accepted. `>>> 0` makes every word unsigned before composing.
const be32 = (b: Uint8Array, at: number): number => (((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0);

/** Read intrinsic dimensions from the header — pure JS, no image library. */
export function imageDimensions(bytes: Uint8Array, fmt: ImageFormat): { width: number; height: number } | null {
  if (fmt === 'png') {
    // 8-byte signature · 4-byte length · "IHDR" · width(4 BE) · height(4 BE)
    if (bytes.length < 24 || !startsWith(bytes, [0x49, 0x48, 0x44, 0x52], 12)) return null;
    return { width: be32(bytes, 16), height: be32(bytes, 20) };
  }
  // JPEG — scan segments for a Start-Of-Frame marker (SOF0..SOF15, excluding DHT/DAC/RST).
  let i = 2; // skip SOI (FF D8)
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) { i += 1; continue; }
    const marker = bytes[i + 1]!;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { height: be16(bytes, i + 5), width: be16(bytes, i + 7) };
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; } // no length
    i += 2 + be16(bytes, i + 2); // skip this segment by its length
  }
  return null;
}

/**
 * ═══ CAMERA METADATA ANYWHERE IN A JPEG — read, never edited ═══
 *
 * Imaging gate « EXIF stripped ». The phone strips before it sends (its own
 * `jpegCarriesExif` post-condition); both image doors ask again, over the
 * WHOLE file, before anything is stored. Metadata, wherever a segment can
 * stand (the header, between two scans, after the last one): ANY APP1 (Exif,
 * where a phone writes its GPS, and XMP), ANY APP13 (IPTC), and an APP2 whose
 * identifier is « MPF » (its secondary pictures carry their own Exif). And
 * ANY byte after the end-of-image marker: a second picture or a maker's
 * trailer rides there, and no decoder needs it. An APP2 colour profile and a
 * JFIF APP0 are not metadata.
 *
 * Inside a scan the walk steps over the image data as a decoder does: a
 * stuffed FF 00 and a restart marker (FF D0…D7) are data, fill bytes (FF FF)
 * pad the next marker. A file that ends inside a scan has nothing after it.
 *
 * WHERE THE APP'S WALK STOPS AND ANSWERS « clean », THIS ONE REFUSES (`null`):
 * a byte between segments that is not a marker, a marker that carries no
 * length where a segment should stand (fill byte, TEM, RSTn, SOI), and a
 * header that ends before any scan (its end-of-image marker included). A length under 2 lands the next step on a
 * byte that is not a marker, and a segment running past the end ends the
 * header before any scan, so both are refused by those two. A check you can
 * dodge by malforming the file is a suggestion.
 *
 * Bounded: every step moves forward, and no read leaves the buffer.
 */
export function jpegMetadataVerdict(bytes: Uint8Array): 'clean' | 'metadata' | null {
  const n = bytes.length;
  let i = 2; // after SOI
  let scan = false;
  while (i + 2 <= n) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    // End of image: refused before any scan (a header that ends there); after one, nothing may follow.
    if (marker === 0xd9) return !scan ? null : i + 2 === n ? 'clean' : 'metadata';
    if (i + 4 > n) return null;
    if (marker === 0xff || marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) return null;
    if (marker === 0xe1 || marker === 0xed) return 'metadata';
    if (marker === 0xe2 && startsWith(bytes, [0x4d, 0x50, 0x46, 0x00], i + 4)) return 'metadata'; // « MPF\0 »
    i += 2 + be16(bytes, i + 2);
    if (marker !== 0xda) continue;
    scan = true;
    // The scan's data, up to the next marker that is not data.
    while (i < n) {
      if (bytes[i] !== 0xff) { i += 1; continue; }
      const suivant = bytes[i + 1];
      if (suivant === undefined) return 'clean';
      if (suivant === 0x00 || (suivant >= 0xd0 && suivant <= 0xd7) || suivant === 0xff) { i += suivant === 0xff ? 1 : 2; continue; }
      break;
    }
    if (i >= n) return 'clean';
  }
  return null;
}

/**
 * ═══ CAMERA METADATA ANYWHERE IN A PNG ═══
 *
 * The same question for the other image the doors take. Metadata: an eXIf
 * chunk (Exif, GPS included), tEXt, zTXt and iTXt (free text and XMP), and
 * ANY byte after IEND. Every other chunk (IHDR, IDAT, pHYs, sRGB, gAMA…) is
 * picture. Chunks are walked by their own lengths; a file that ends inside a
 * chunk has nothing after it.
 */
const PNG_METADONNEES = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt']);
export function pngMetadataVerdict(bytes: Uint8Array): 'clean' | 'metadata' {
  let i = 8; // after the signature
  while (i + 8 <= bytes.length) {
    const type = String.fromCharCode(bytes[i + 4]!, bytes[i + 5]!, bytes[i + 6]!, bytes[i + 7]!);
    if (PNG_METADONNEES.has(type)) return 'metadata';
    const fin = i + 12 + be32(bytes, i);
    if (type === 'IEND') return fin === bytes.length ? 'clean' : 'metadata';
    i = fin;
  }
  return 'clean';
}

/** Both image doors ask this one question, over the whole file. */
export function imageMetadataVerdict(bytes: Uint8Array, fmt: ImageFormat): 'clean' | 'metadata' | null {
  return fmt === 'png' ? pngMetadataVerdict(bytes) : jpegMetadataVerdict(bytes);
}

/* ---------------------------------------------------------------- video -- */

/**
 * VIDEO-PRODUIT-1b (founder order 2026-08-02, « Go video » 2026-08-03) — the
 * service accepts ONE kind of moving image: a short MP4, the founder's 6-second
 * bound MEASURED HERE from the container's own `mvhd` box, never trusted from a
 * caller's claim. Same doctrine as the image path: magic bytes decide the type,
 * pure JS reads the header, deterministic only (loi 5 — recorded media, stored
 * and played, like the voice notes).
 *
 * MP4 ONLY, deliberately: phones emit MP4, and the duration bound must be REAL
 * — a container we cannot read the duration of is a container we do not accept,
 * because accepting it would turn the founder's bound into a suggestion.
 */

/** Engineering ceiling, like IMAGE_MAX_BYTES: ~2 MB/s of 6 s footage covers a
 *  phone's 720p H.264 comfortably; the capture UI says to film short and close.
 *  The CLIENTE's data cost is governed by playback (`preload="metadata"`, plays
 *  only in view), not by this bound. */
export const VIDEO_MAX_BYTES = 12 * 1024 * 1024;

/** The founder's bound, EXACTLY canon's (verifier BLOCKER 2026-08-03): an
 *  earlier +0.05 « jitter window » accepted measures in (6.0, 6.05] whose
 *  welded integer ceiled to 7 — an unrepresentable canon value that turned a
 *  publish into a raw 500. The accept set here must equal the representable
 *  set: anything the door lets through can be welded and parsed everywhere. */
export const VIDEO_MAX_SECONDS = PRODUCT_VIDEO_MAX_SEC;

/** Magic sniff: an MP4-family container opens with a `ftyp` box at offset 4. */
export function sniffMp4(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4);
}

/**
 * The container's OWN duration — a pure box walk, `null` on any malformation,
 * and null is a REFUSAL upstream: the bound stays real.
 *
 * THE MOVIE HEADER IS A CLAIM, NOT A MEASUREMENT (verifier M1): players play
 * TRACKS, and a container whose `mvhd` says 5 s over a 60 s `mdhd` track
 * plays for 60. So this reads `mvhd` AND every `trak/mdia/mdhd`, and answers
 * the MAXIMUM — the longest clock anything in the file claims. A track whose
 * header cannot be read poisons the whole answer to null (a bound you can
 * dodge by malforming one track is a suggestion).
 */
export function mp4DurationSeconds(bytes: Uint8Array): number | null {
  interface Box { at: number; header: number; size: number }
  const BAD: Box = { at: -1, header: 0, size: 0 };
  const walkAll = (from: number, to: number, want: string): Box[] | null => {
    const found: Box[] = [];
    let i = from;
    while (i + 8 <= to) {
      let size = be32(bytes, i);
      const type = String.fromCharCode(bytes[i + 4]!, bytes[i + 5]!, bytes[i + 6]!, bytes[i + 7]!);
      let header = 8;
      if (size === 1) {
        if (i + 16 > to) return null;
        size = be32(bytes, i + 8) * 2 ** 32 + be32(bytes, i + 12); // 64-bit largesize
        header = 16;
      } else if (size === 0) {
        size = to - i; // "to end of file"
      }
      // An undersized box is a malformed container, never a loop.
      if (size < header) return null;
      if (type === want) found.push({ at: i, header, size });
      i += size;
    }
    return found;
  };
  const one = (from: number, to: number, want: string): Box => {
    const all = walkAll(from, to, want);
    return all === null || all.length === 0 ? BAD : all[0]!;
  };
  /** mvhd/mdhd share one layout family: version byte, then timescale+duration
   *  at v0 offsets 12/16 (32-bit) or v1 offsets 20/24 (timescale 32, duration
   *  64). Returns seconds, or null on any malformation. */
  const headerSeconds = (box: Box, end: number): number | null => {
    const p = box.at + box.header;
    if (box.at < 0 || p >= end) return null;
    const version = bytes[p]!;
    if (version === 0) {
      if (p + 20 > end) return null;
      const timescale = be32(bytes, p + 12);
      const duration = be32(bytes, p + 16);
      return timescale > 0 ? duration / timescale : null;
    }
    if (version === 1) {
      if (p + 32 > end) return null;
      const timescale = be32(bytes, p + 20);
      const duration = be32(bytes, p + 24) * 2 ** 32 + be32(bytes, p + 28);
      return timescale > 0 ? duration / timescale : null;
    }
    return null;
  };
  const moov = one(0, bytes.length, 'moov');
  if (moov.at < 0) return null;
  const moovEnd = Math.min(moov.at + moov.size, bytes.length);
  const mvhdSec = headerSeconds(one(moov.at + moov.header, moovEnd, 'mvhd'), moovEnd);
  if (mvhdSec === null) return null;
  const traks = walkAll(moov.at + moov.header, moovEnd, 'trak');
  if (traks === null) return null;
  let max = mvhdSec;
  for (const trak of traks) {
    const trakEnd = Math.min(trak.at + trak.size, moovEnd);
    const mdia = one(trak.at + trak.header, trakEnd, 'mdia');
    if (mdia.at < 0) return null; // a track with no media header is malformed
    const mdiaEnd = Math.min(mdia.at + mdia.size, trakEnd);
    const sec = headerSeconds(one(mdia.at + mdia.header, mdiaEnd, 'mdhd'), mdiaEnd);
    if (sec === null) return null; // an unreadable track clock poisons the answer
    if (sec > max) max = sec;
  }
  return max;
}

/**
 * ═══ WHERE THE CLIP WAS FILMED — read, never edited (founder ruling 2026-11-26) ═══
 *
 * « refuse any clip still carrying a location, with a clear message, never
 * edit the clip ». A product clip never carries the place it was filmed.
 * This answers what the container's METADATA says, so the door can refuse
 * before anything is stored — canon's « stored and played, never processed »
 * holds, because nothing is rewritten.
 *
 * THE PICTURE IS NEVER READ. Only these boxes are entered: the file's top
 * level → `moov` · `moof` · `udta` · `meta` · `uuid`; `moov` → `udta` · `meta`
 * · `uuid` · `trak`; `moof` (a fragment) → `udta` · `meta` · `uuid` · `traf`;
 * `trak` and `traf` → `udta` · `meta` · `uuid`, and for `trak` the one path
 * `mdia/minf/stbl/stsd` (sample descriptions); `udta` → its codes, `XMP_`,
 * `meta` and `uuid`; `meta` → `keys`, `ilst` and `xml `. `mdat` and every
 * other box are stepped over by their size, so no frame can ever look like a
 * place.
 *
 * WHAT COUNTS AS A PLACE:
 *   · `udta/©xyz` — QuickTime's ISO 6709 string; what Android's writer and
 *     older iPhones record when the camera has location on;
 *   · `udta/loci` — the 3GPP Location Information box;
 *   · a `keys` entry starting `com.apple.quicktime.location` in a `meta` — the
 *     iPhone's own record (ISO6709 and the keys beside it);
 *   · an `ilst` item `©xyz` — the same string in item-list form;
 *   · an XMP packet (`udta/XMP_`, the XMP `uuid` wherever it stands, or a
 *     `meta`'s `xml ` box) naming GPSLatitude or GPSLongitude — searched
 *     inside that one box only, never the file;
 *   · a `mebx` timed-metadata sample entry whose key table declares a
 *     `com.apple.quicktime.location` key;
 *   · the same places under the spellings other writers use, as a common
 *     metadata reader reads them: in ANY key table, a key name that — once an
 *     optional `com.apple.quicktime.` or `com.` is taken off — starts with
 *     `location` (ffmpeg writes `location.ISO6709`) or is a user-data code
 *     `©xyz` · `@xyz` · `loci` (© in either of its byte spellings); `udta/@xyz`;
 *     an XMP packet in UTF-16; XMP naming the place in words (IPTC location,
 *     Photoshop city, state, country);
 *   · a `gpmd` (action camera) or `camm` (360 camera) sample entry: a GPS
 *     telemetry stream whose fixes sit in the picture data this walk never
 *     reads, so the track itself is the place (founder ruling 2026-11-26,
 *     « reject videos with location »).
 * A phone model, a date, a handler name, XMP without coordinates: not a place,
 * accepted.
 *
 * `null` = a metadata box that cannot be walked. Upstream that is a refusal,
 * the same law as the duration walk: a check you can dodge by malforming a box
 * is a suggestion. Inside a container no box may claim « to the end »: after
 * the last child, only zero bytes may follow — QuickTime's 4-byte terminator,
 * or longer padding — and a zero size followed by anything else is refused.
 */
export function mp4LocationVerdict(bytes: Uint8Array): 'clean' | 'location' | null {
  interface Box { readonly type: string; readonly body: number; readonly end: number }
  /** User-data place codes, `©` as latin-1 (A9) and as UTF-8 read byte by byte (C2 A9). */
  const CODES_LIEU = ['\u00a9xyz', '\u00c2\u00a9xyz', '@xyz', 'loci'];
  const NOMS_XMP = [
    'GPSLatitude', 'GPSLongitude', 'Iptc4xmpCore:Location', 'photoshop:City', 'photoshop:State', 'photoshop:Country',
    'Iptc4xmpExt:LocationCreated', 'Iptc4xmpExt:LocationShown',
  ];
  /** A key table's NAME that is a place, in any namespace. */
  const clePlace = (nom: string): boolean => {
    const court = nom.startsWith('com.apple.quicktime.') ? nom.slice(20) : nom.startsWith('com.') ? nom.slice(4) : nom;
    return court.startsWith('location') || CODES_LIEU.includes(court);
  };
  const XMP_UUID = [0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac];
  const texte = (from: number, to: number): string => {
    let out = '';
    for (let i = from; i < to; i += 1) out += String.fromCharCode(bytes[i]!);
    return out;
  };
  const typeA = (at: number, end: number): string | null => (at + 8 <= end ? texte(at + 4, at + 8) : null);
  const enfants = (from: number, to: number, racine: boolean): Box[] | null => {
    const out: Box[] = [];
    let i = from;
    while (i + 8 <= to) {
      let size = be32(bytes, i);
      let header = 8;
      if (size === 1) {
        if (i + 16 > to) return null;
        size = be32(bytes, i + 8) * 2 ** 32 + be32(bytes, i + 12);
        header = 16;
      } else if (size === 0) {
        // Inside a container a zero size can only start padding: stop here,
        // and the tail check below refuses anything that is not all zeros.
        if (!racine) break;
        size = to - i;
      }
      if (size < header || i + size > to) return null;
      out.push({ type: texte(i + 4, i + 8), body: i + header, end: i + size });
      i += size;
    }
    if (!racine) for (; i < to; i += 1) if (bytes[i] !== 0) return null;
    return out;
  };

  let lieu = false;
  /** The packet as UTF-16, either byte order — a BOM or zero-interleaved text
   *  reads as ASCII names here and as noise in the latin-1 reading. */
  const utf16 = (from: number, to: number, le: boolean): string => {
    let out = '';
    for (let i = from; i + 1 < to; i += 2) out += String.fromCharCode(le ? bytes[i]! | (bytes[i + 1]! << 8) : (bytes[i]! << 8) | bytes[i + 1]!);
    return out;
  };
  const xmp = (from: number, to: number): void => {
    const lectures = [texte(from, to), utf16(from, to, true), utf16(from, to, false)];
    if (lectures.some((paquet) => NOMS_XMP.some((nom) => paquet.includes(nom)))) lieu = true;
  };
  const uuid = (b: Box): boolean => {
    if (b.body + 16 > b.end) return false;
    if (XMP_UUID.every((v, k) => bytes[b.body + k] === v)) xmp(b.body + 16, b.end);
    return true;
  };
  /** Apple `mdta` keys: version+flags, count, then (size, namespace, name). */
  const cles = (b: Box): boolean => {
    if (b.body + 8 > b.end) return false;
    const n = be32(bytes, b.body + 4);
    let i = b.body + 8;
    for (let e = 0; e < n; e += 1) {
      if (i + 8 > b.end) return false;
      const size = be32(bytes, i);
      if (size < 8 || i + size > b.end) return false;
      if (clePlace(texte(i + 8, i + size))) lieu = true;
      i += size;
    }
    return true;
  };
  /** ISO puts version+flags before `hdlr`; QuickTime puts `hdlr` first. */
  const meta = (b: Box): boolean => {
    const depuis = typeA(b.body, b.end) === 'hdlr' ? b.body : typeA(b.body + 4, b.end) === 'hdlr' ? b.body + 4 : -1;
    if (depuis < 0) return false;
    const kids = enfants(depuis, b.end, false);
    if (kids === null) return false;
    for (const k of kids) {
      if (k.type === 'keys' && !cles(k)) return false;
      // ISO's XML box: version+flags, then the packet.
      if (k.type === 'xml ') xmp(k.body + 4, k.end);
      if (k.type === 'ilst') {
        const items = enfants(k.body, k.end, false);
        if (items === null) return false;
        if (items.some((it) => it.type === '\u00a9xyz')) lieu = true;
      }
    }
    return true;
  };
  const udta = (b: Box): boolean => {
    const kids = enfants(b.body, b.end, false);
    if (kids === null) return false;
    for (const k of kids) {
      if (k.type === '\u00a9xyz' || k.type === '@xyz' || k.type === 'loci') lieu = true;
      else if (k.type === 'XMP_') xmp(k.body, k.end);
      else if (k.type === 'meta' && !meta(k)) return false;
      else if (k.type === 'uuid' && !uuid(k)) return false;
    }
    return true;
  };
  /** A `mebx` sample entry: 6 reserved + 2 data-reference bytes, then its boxes;
   *  `keys` holds one box per local key, each with a `keyd` (namespace, name). */
  const mebx = (b: Box): boolean => {
    const kids = enfants(b.body + 8, b.end, false);
    if (kids === null) return false;
    for (const k of kids) {
      if (k.type !== 'keys') continue;
      const entrees = enfants(k.body, k.end, false);
      if (entrees === null) return false;
      for (const e of entrees) {
        const decl = enfants(e.body, e.end, false);
        if (decl === null) return false;
        for (const d of decl) if (d.type === 'keyd' && d.body + 4 <= d.end && clePlace(texte(d.body + 4, d.end))) lieu = true;
      }
    }
    return true;
  };
  /** Down the one path to the sample descriptions: mdia → minf → stbl → stsd. */
  const descriptions = (b: Box, chemin: readonly string[]): boolean => {
    const kids = enfants(b.body, b.end, false);
    if (kids === null) return false;
    for (const k of kids) {
      if (k.type !== chemin[0]) continue;
      if (chemin.length > 1) {
        if (!descriptions(k, chemin.slice(1))) return false;
        continue;
      }
      // stsd: version+flags, entry count, then one box per sample entry.
      if (k.body + 8 > k.end) return false;
      const entrees = enfants(k.body + 8, k.end, false);
      if (entrees === null) return false;
      for (const e of entrees) {
        if (e.type === 'gpmd' || e.type === 'camm') lieu = true;
        if (e.type === 'mebx' && !mebx(e)) return false;
      }
    }
    return true;
  };
  const trak = (b: Box): boolean => {
    const kids = enfants(b.body, b.end, false);
    if (kids === null) return false;
    for (const k of kids) {
      if (k.type === 'udta' && !udta(k)) return false;
      if (k.type === 'meta' && !meta(k)) return false;
      if (k.type === 'uuid' && !uuid(k)) return false;
    }
    return descriptions(b, ['mdia', 'minf', 'stbl', 'stsd']);
  };
  /** A fragment and its track fragments carry user data, meta and uuid boxes as the movie does. */
  const fragment = (b: Box): boolean => {
    const kids = enfants(b.body, b.end, false);
    if (kids === null) return false;
    for (const k of kids) {
      if (k.type === 'udta' && !udta(k)) return false;
      if (k.type === 'meta' && !meta(k)) return false;
      if (k.type === 'uuid' && !uuid(k)) return false;
      if (k.type === 'traf' && !fragment(k)) return false;
    }
    return true;
  };
  const moov = (b: Box): boolean => {
    const kids = enfants(b.body, b.end, false);
    if (kids === null) return false;
    for (const k of kids) {
      if (k.type === 'udta' && !udta(k)) return false;
      if (k.type === 'meta' && !meta(k)) return false;
      if (k.type === 'uuid' && !uuid(k)) return false;
      if (k.type === 'trak' && !trak(k)) return false;
    }
    return true;
  };

  const racine = enfants(0, bytes.length, true);
  if (racine === null) return null;
  for (const b of racine) {
    if (b.type === 'moov' && !moov(b)) return null;
    if (b.type === 'moof' && !fragment(b)) return null;
    if (b.type === 'udta' && !udta(b)) return null;
    if (b.type === 'meta' && !meta(b)) return null;
    if (b.type === 'uuid' && !uuid(b)) return null;
  }
  return lieu ? 'location' : 'clean';
}

/**
 * ═══ REPERE-AUDIO-REEL — THE BUYER'S VOICE NOTE (founder order 2026-08-08) ═══
 *
 * « On the buyer's screen the repère audio recording is still a mock. » Law 5's
 * own sentence — voice = RECORDED AUDIO — finally gets its storage door. One
 * kind of media: a short voice note describing the drop landmark, recorded by
 * a phone's MediaRecorder. What phones emit: Android Chrome → WebM/Opus,
 * iOS Safari → MP4/AAC, some browsers → Ogg/Opus. All three are accepted by
 * MAGIC BYTES, never by claim — same doctrine as images and video.
 *
 * BOUNDS ARE ENGINEERING CEILINGS, not canon numbers (no canon bound exists
 * for a voice note): 2 MiB covers minutes of Opus; the capture UIs stop
 * themselves (Shop+ caps its two recorders at 30 s and 5 minutes — the
 * founder's 2026-08-27 « make 5 mn max », which is why the seconds ceiling
 * here is 300: a door below the UI's own promise would refuse honest notes).
 * An AAC note that long may still meet the byte walls first — the callers'
 * wire bound (~1 MiB of bytes) is TIGHTER than this door's and refuses
 * inline, which keeps every arriving note under both ceilings. Duration is
 * measured ONLY where a pure-JS walk can read it (the MP4 family, the same
 * `mvhd`/`mdhd` walk the video door trusts); WebM/Ogg carry no such cheap
 * clock, so for them the BYTE ceiling is the wall and that is stated here
 * rather than pretended away.
 */
export const AUDIO_MAX_BYTES = 2 * 1024 * 1024;
export const AUDIO_MAX_SECONDS = 300;

export type AudioFormat = 'webm' | 'ogg' | 'mp4';

/** Magic sniff: EBML (WebM/Matroska) `1A 45 DF A3` · `OggS` · MP4 `ftyp`. */
export function sniffAudio(bytes: Uint8Array): AudioFormat | null {
  if (bytes.length >= 4 && startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3], 0)) return 'webm';
  if (bytes.length >= 4 && startsWith(bytes, [0x4f, 0x67, 0x67, 0x53], 0)) return 'ogg';
  if (sniffMp4(bytes)) return 'mp4';
  return null;
}

export type AudioRejectReason = 'empty' | 'too_large' | 'unsupported_type' | 'too_long';

export interface StoredAudio {
  /** The OPAQUE object key — this is what travels as a contact's `audioRef`. */
  readonly key: string;
  readonly url: string;
  readonly contentType: string;
  /** Measured for the MP4 family only; null where no cheap honest clock exists. */
  readonly durationSeconds: number | null;
  readonly byteLength: number;
  readonly uploadedAt: string;
}

export type AudioUploadOutcome =
  | { readonly ok: true; readonly audio: StoredAudio }
  | { readonly ok: false; readonly reason: AudioRejectReason };

export type VideoRejectReason =
  | 'empty'
  | 'too_large'
  | 'unsupported_type'
  | 'unreadable_duration'
  | 'too_long'
  | 'location_present'
  | 'unreadable_metadata';

export interface StoredVideo {
  /** The OPAQUE object key — this is what travels as `ProductAssets.video.ref`. */
  readonly key: string;
  readonly url: string;
  readonly contentType: string;
  /** The MEASURED duration (fractional seconds) — the caller derives canon's
   *  integer `durationSec` from this, never from its own clock. */
  readonly durationSeconds: number;
  readonly byteLength: number;
  readonly uploadedAt: string;
}

export type VideoUploadOutcome =
  | { readonly ok: true; readonly video: StoredVideo }
  | { readonly ok: false; readonly reason: VideoRejectReason };

/* --------------------------------------------------------------- upload -- */

export type RejectReason = 'empty' | 'unsupported_type' | 'too_large' | 'bad_dimensions';

export interface StoredImage {
  /** The OPAQUE object key — this is what travels as an assetRef. */
  readonly key: string;
  readonly url: string;
  readonly contentType: string;
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
  readonly uploadedAt: string;
  /** MEDIA-PORTE-1 — the one-time key to THIS photograph's vignette slot,
   *  answered to the uploader and never served again (see `putThumb`). */
  readonly thumbToken: string;
}

export type UploadOutcome =
  | { readonly ok: true; readonly image: StoredImage }
  | { readonly ok: false; readonly reason: RejectReason | 'metadata_present' };

/**
 * A best-effort cache purge for a revoked key. The Worker supplies
 * `makeEdgeCachePurge(origin)`; anything without a cache (CI, Node) supplies
 * nothing. It is BEST-EFFORT BY NATURE — a colo-local delete — so revocation's
 * real guarantee comes from the bounded TTLs, never from this hook firing.
 */
export type MediaCachePurge = (key: string) => Promise<void>;

/**
 * The media service. Validates then stores then returns the opaque ref. There is
 * no hold, no review, and no registry — by ruling, not by omission.
 */
export class ProductMediaService {
  constructor(private readonly store: MediaStore, private readonly purge?: MediaCachePurge) {}

  /** Validate + store. A fresh opaque key every time — an upload NEVER overwrites. */
  async upload(bytes: Uint8Array, at: string): Promise<UploadOutcome> {
    if (bytes.length === 0) return { ok: false, reason: 'empty' };
    if (bytes.length > IMAGE_MAX_BYTES) return { ok: false, reason: 'too_large' };
    const fmt = sniffImage(bytes);
    if (fmt === null) return { ok: false, reason: 'unsupported_type' };
    const dims = imageDimensions(bytes, fmt);
    if (dims === null) return { ok: false, reason: 'bad_dimensions' };
    if (dims.width > IMAGE_STANDARD_MAX_DIM || dims.height > IMAGE_STANDARD_MAX_DIM) {
      return { ok: false, reason: 'bad_dimensions' };
    }
    if (dims.width < IMAGE_MIN_DIM || dims.height < IMAGE_MIN_DIM) {
      return { ok: false, reason: 'bad_dimensions' };
    }
    // The photograph is public once its product is: camera metadata is refused
    // here, before the store, wherever in the file it stands.
    const metadonnees = imageMetadataVerdict(bytes, fmt);
    if (metadonnees === null) return { ok: false, reason: 'unsupported_type' };
    if (metadonnees === 'metadata') return { ok: false, reason: 'metadata_present' };

    const contentType = fmt === 'png' ? 'image/png' : 'image/jpeg';
    const key = mintMediaKey(); // fresh CSPRNG token — never derived, never sequential
    const thumbToken = crypto.randomUUID(); // the same CSPRNG, and unrelated to the key
    const stored: StoredObject = await this.store.put(key, bytes, contentType, { [THUMB_TOKEN_META]: thumbToken }); // SERVER-SIDE write
    return {
      ok: true,
      image: {
        key: stored.key,
        url: stored.url,
        contentType,
        width: dims.width,
        height: dims.height,
        byteLength: bytes.length,
        uploadedAt: at,
        thumbToken,
      },
    };
  }

  /**
   * THUMB-PRODUIT-1 — store the vignette of an existing photograph. See the
   * bounds block above for the whole design; the order of the checks here is
   * the part that carries weight:
   *
   *   1. the parent key must be the OPAQUE shape — a `MediaKeyError`, which the
   *      route turns into a 400 — so `for=` can never address anything outside
   *      the minted namespace;
   *   2. the bytes must be a real, small image — same magic sniff and pure-JS
   *      dimension read as every other door, with the vignette's own bounds —
   *      and it must carry no camera metadata anywhere (`imageMetadataVerdict`);
   *   3. the PARENT must exist — a vignette for nothing is a write to nowhere;
   *   4. the caller must hold the PARENT'S OWN TOKEN — the one its upload
   *      answered (MEDIA-PORTE-1, F-41; the load-bearing gate, see above);
   *   5. the parent must be FRESH — the window bounds a token's life;
   *   6. the slot must be EMPTY — write-once.
   *
   * Validation runs BEFORE the storage questions on purpose: a malformed body
   * is refused without the route ever revealing whether a ref exists.
   *
   * `at` IS THE CALLER'S CLOCK — the Worker's, on the request being served, not
   * the device's. It is compared against R2's own `uploaded` time, so both sides
   * of the window come from the server.
   */
  async putThumb(parentKey: string, bytes: Uint8Array, at: string, token: string): Promise<ThumbOutcome> {
    const key = thumbKeyFor(parentKey); // throws MediaKeyError on a non-opaque parent
    if (bytes.length === 0) return { ok: false, reason: 'empty' };
    if (bytes.length > THUMB_MAX_BYTES) return { ok: false, reason: 'too_large' };
    const fmt = sniffImage(bytes);
    if (fmt === null) return { ok: false, reason: 'unsupported_type' };
    const dims = imageDimensions(bytes, fmt);
    if (dims === null) return { ok: false, reason: 'bad_dimensions' };
    if (dims.width > THUMB_MAX_DIM || dims.height > THUMB_MAX_DIM) return { ok: false, reason: 'bad_dimensions' };
    if (dims.width < THUMB_MIN_DIM || dims.height < THUMB_MIN_DIM) return { ok: false, reason: 'bad_dimensions' };
    // Every buyer tile loads the vignette: camera metadata is refused here,
    // before any storage question, so a refused vignette leaves nothing behind.
    const metadonnees = imageMetadataVerdict(bytes, fmt);
    if (metadonnees === null) return { ok: false, reason: 'unsupported_type' };
    if (metadonnees === 'metadata') return { ok: false, reason: 'metadata_present' };

    const parent = await this.store.stat(parentKey);
    if (parent === null) return { ok: false, reason: 'no_parent' };
    // The compare runs whatever was stored; a parent with no token (stored
    // before MEDIA-PORTE-1, or read through the no-`head` fallback) matches
    // nothing, not even an empty token.
    const attendu = parent.meta[THUMB_TOKEN_META] ?? '';
    const egal = await timingSafeEqual(token, attendu);
    if (attendu === '' || !egal) return { ok: false, reason: 'wrong_token' };
    // An unparseable clock is treated as CLOSED, never open — the safe direction.
    const now = Date.parse(at);
    const age = Number.isFinite(now) ? now - parent.uploadedAt.getTime() : Number.POSITIVE_INFINITY;
    if (!(age >= 0 && age <= THUMB_WRITE_WINDOW_MS)) return { ok: false, reason: 'window_closed' };
    if ((await this.store.stat(key)) !== null) return { ok: false, reason: 'already_set' };

    const contentType = fmt === 'png' ? 'image/png' : 'image/jpeg';
    await this.store.put(key, bytes, contentType);
    return { ok: true, key, byteLength: bytes.length };
  }

  /**
   * VIDEO-PRODUIT-1b — validate + store ONE short MP4. The founder's 6-second
   * bound is measured from the container's own `mvhd`, never from a claim; an
   * unreadable duration is a refusal, because accepting it would turn the
   * bound into a suggestion. Same key law as images: fresh opaque key, no
   * caller input, an upload never overwrites.
   */
  async uploadVideo(bytes: Uint8Array, at: string): Promise<VideoUploadOutcome> {
    if (bytes.length === 0) return { ok: false, reason: 'empty' };
    if (bytes.length > VIDEO_MAX_BYTES) return { ok: false, reason: 'too_large' };
    if (!sniffMp4(bytes)) return { ok: false, reason: 'unsupported_type' };
    const durationSeconds = mp4DurationSeconds(bytes);
    if (durationSeconds === null || durationSeconds <= 0) return { ok: false, reason: 'unreadable_duration' };
    if (durationSeconds > VIDEO_MAX_SECONDS) return { ok: false, reason: 'too_long' };
    // Before the store, never after: a refused clip leaves nothing behind.
    const lieu = mp4LocationVerdict(bytes);
    if (lieu === null) return { ok: false, reason: 'unreadable_metadata' };
    if (lieu === 'location') return { ok: false, reason: 'location_present' };

    const contentType = 'video/mp4';
    const key = mintMediaKey(); // fresh CSPRNG token — never derived, never sequential
    const stored: StoredObject = await this.store.put(key, bytes, contentType); // SERVER-SIDE write
    return {
      ok: true,
      video: {
        key: stored.key,
        url: stored.url,
        contentType,
        durationSeconds,
        byteLength: bytes.length,
        uploadedAt: at,
      },
    };
  }

  /**
   * REPERE-AUDIO-REEL — validate + store ONE voice note. Same key law as
   * images and video: fresh opaque key, no caller input, an upload never
   * overwrites. The MP4 family gets its duration MEASURED (the walk already
   * trusted by the video door) and bounded; WebM/Ogg rest on the byte ceiling
   * alone — stated at the constants, not pretended away.
   */
  async uploadAudio(bytes: Uint8Array, at: string): Promise<AudioUploadOutcome> {
    if (bytes.length === 0) return { ok: false, reason: 'empty' };
    if (bytes.length > AUDIO_MAX_BYTES) return { ok: false, reason: 'too_large' };
    const fmt = sniffAudio(bytes);
    if (fmt === null) return { ok: false, reason: 'unsupported_type' };
    let durationSeconds: number | null = null;
    if (fmt === 'mp4') {
      durationSeconds = mp4DurationSeconds(bytes);
      // Unlike the video door, an unreadable MP4 clock does not refuse here —
      // the AUDIO bound's real wall is bytes (WebM/Ogg never had a clock), so
      // an unreadable duration degrades to the same wall, honestly null.
      if (durationSeconds !== null && durationSeconds > AUDIO_MAX_SECONDS) {
        return { ok: false, reason: 'too_long' };
      }
    }
    const contentType = fmt === 'webm' ? 'audio/webm' : fmt === 'ogg' ? 'audio/ogg' : 'audio/mp4';
    const key = mintMediaKey(); // fresh CSPRNG token — never derived, never sequential
    const stored: StoredObject = await this.store.put(key, bytes, contentType); // SERVER-SIDE write
    return {
      ok: true,
      audio: { key: stored.key, url: stored.url, contentType, durationSeconds, byteLength: bytes.length, uploadedAt: at },
    };
  }

  /**
   * REVOCATION — destroys the origin object, then best-effort purges the serving
   * colo.
   *
   * THE PROPERTY IS "BOUNDED-LATENCY REVOCATION", NOT "INSTANT TAKEDOWN". Say it
   * that way (founder ruling 2026-07-24). The origin copy dies immediately and the
   * colo that served it is purged, but other colos and already-served browsers
   * keep answering from cache until their TTL expires — so a leaked ref keeps
   * resolving for UP TO the edge TTL (1 h; see the read route's `CACHE_CONTROL`).
   * That is bounded and stated, where before it was unbounded (a year of
   * `immutable`, with nothing able to close it).
   *
   * The caller drops the ref from `ProductAssets` in the same move; this service
   * holds no index that could do it for them.
   */
  async revoke(key: string): Promise<void> {
    await this.garderEnCorbeille(assertOpaqueMediaKey(key));
    await this.store.remove(assertOpaqueMediaKey(key));
    // THUMB-PRODUIT-1 — the vignette dies WITH its photograph. A revoke that
    // left it behind would keep serving a recognisable 320 px copy of the image
    // the founder just took down, which is the takedown failing quietly.
    await this.store.remove(thumbKeyFor(key));
    await this.purge?.(key); // best-effort, colo-local; the TTL is the real bound
    await this.purge?.(`${key}?v=thumb`); // the vignette's own cache entry
  }

  /**
   * REPLACE = mint new + delete old, in that order. The new object exists before
   * the old one is destroyed, so a crash between the two leaves an orphan (costs
   * storage) rather than a hole (breaks a live product image). If validation
   * refuses, the OLD object is left untouched — a bad replacement never revokes a
   * good image.
   */
  async replace(oldKey: string, bytes: Uint8Array, at: string): Promise<UploadOutcome> {
    assertOpaqueMediaKey(oldKey);
    const outcome = await this.upload(bytes, at);
    if (!outcome.ok) return outcome; // refused → old image survives
    await this.garderEnCorbeille(oldKey);
    await this.store.remove(oldKey);
    await this.store.remove(thumbKeyFor(oldKey)); // THUMB-PRODUIT-1, same reason as revoke
    await this.purge?.(oldKey); // same bounded-latency property as revoke
    await this.purge?.(`${oldKey}?v=thumb`);
    return outcome;
  }

  /**
   * CORBEILLE-PHOTO-1 — BEFORE anything is removed, the photograph and its
   * vignette are copied into the bin: bytes and type only, never the custom
   * metadata, so the one-time vignette token stays behind. Copy first: a crash
   * between the copy and the remove leaves two copies, never none, and a copy
   * that fails fails the call before the live photograph is touched.
   *
   * IMAGES ONLY. A voice note says how to find someone's home, and a product
   * video is erased for good as before: neither is ever kept.
   */
  private async garderEnCorbeille(key: string): Promise<void> {
    for (const k of [key, thumbKeyFor(key)]) {
      const objet = await this.store.read(k);
      if (objet !== null && objet.contentType.startsWith('image/')) {
        await this.store.put(corbeilleDe(k), objet.bytes, objet.contentType);
      }
    }
  }
}
