/**
 * JOINDRE-PHOTOS — the photographs' uploads and their attach, in ONE place for
 * the two screens that send them: the wizard's publish (and its completion
 * path) and the console fiche of a product that has no photo yet. Moved out of
 * `v2/lister-real.tsx` with no logic change, so both screens run the same law;
 * the reasons for each step travelled with it.
 */
import { bytesFromUri } from './uri-bytes';
import { sha256Hex, type MediaServicePort } from './media';
import type { AssemblyInput, RoleUpload } from './assets';
import type { AttachAssetsInput, AttachAssetsOutcome, ServiceResult, SupplyServicePort } from './service';
import { derivativeBytesFromUri, renderCropDerivative, renderThumbDerivative } from '../studio/capture';
import { uploadRole as roleUpload, type RoleSource } from './upload-role';
import { heroSquareCrop, heroVerticalCrop } from '../studio/crops';
import type { publishOrder } from '../studio/roles';
import type { CaptureSet } from '../v2/studio-real';

/** The derivative pipeline version stamped into canon `processingVersion`. */
export const PROCESSING_VERSION = 'premium-frame.v1';

/** What remains after a publish whose uploads did not all get through. */
export interface PendingPhotos {
  readonly uploads: AssemblyInput;
  readonly bytes: UploadBytes;
}

/**
 * WHAT A ROLE IS REMEMBERED BY between a failed publish and its retry: the
 * stripped data URI and its dimensions — NOT the decoded bytes.
 *
 * ⚠ THE BYTES ARE DERIVED AT UPLOAD TIME, ON PURPOSE (verifier MINOR): holding
 * both would keep each photograph twice in JS memory for the whole pending
 * lifetime — the base64 string AND the Uint8Array — on the 1 GB Android §5 is
 * written for. `derivativeBytesFromUri` decodes the same bytes the founder
 * previewed, which is what proof and detail have always done; the two hero
 * crops now do it too instead of retaining a second copy.
 */
interface PendingSource {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
}

/** Materialise a role's upload source from what was remembered. */
const sourceOf = (p: PendingSource): RoleSource => ({
  bytes: derivativeBytesFromUri(p.uri),
  uri: p.uri,
  width: p.width,
  height: p.height,
});

/** The upload source per role — kept so a retry re-uploads ONLY what failed.
 * `detail` is 1..2 entries since STUDIO-BATCH-1 (the founder's 4th photo). */
interface UploadBytes {
  readonly heroSquare: PendingSource;
  readonly heroVertical: PendingSource;
  readonly proof: PendingSource;
  readonly detail: readonly PendingSource[];
  readonly masterSha256: string;
}

/**
 * Upload one role's bytes and its vignette. THE SUBSTANCE LIVES IN
 * `supply/upload-role.ts` — extracted so a test can DRIVE it (a verifier
 * found that as a closure here, the « a vignette can never cost him a
 * publish » guarantee was backed only by a regex over a comment). This
 * wrapper binds the real device renderer and nothing else.
 *
 * ⚠ THE VIGNETTE'S OUTCOME IS DELIBERATELY NOT SHOWN TO HIM, and that is a
 * decision rather than an omission (verifier finding, half-accepted — see
 * JOURNAL). « La vignette n'a pas été enregistrée » on a publish-success
 * screen is a sentence a market seller cannot act on, about something that
 * does not affect her sale: it fails the 5-second test and the trust test at
 * once. The photograph shipped; the row is heavier; nobody is misled.
 */
const uploadRole = async (media: MediaServicePort, source: RoleSource): Promise<RoleUpload> =>
  (await roleUpload(media, source, renderThumbDerivative)).upload;


/** Which photo plays which role — `publishOrder`'s answer, already checked. */
type OrdrePhotos = NonNullable<ReturnType<typeof publishOrder>>;

/** The ASSIGNED hero cropped square + vertical, its master hashed, every role uploaded. */
export async function televerserPhotos(mediaService: MediaServicePort, set: CaptureSet, order: OrdrePhotos): Promise<PendingPhotos> {
  const hero = set.photos[order.hero]!;
  const heroSquare = await renderCropDerivative(hero.masterUri, heroSquareCrop(hero.master.width, hero.master.height));
  const heroVertical = await renderCropDerivative(hero.masterUri, heroVerticalCrop(hero.master.width, hero.master.height));
  // A shot's derivative → what the role is remembered by: the very data
  // URI the founder previewed (no re-encode, no divergence) and the
  // dimensions the vignette bounds itself by.
  const kept = (d: { uri: string; width: number; height: number }): PendingSource =>
    ({ uri: d.uri, width: d.width, height: d.height });
  const bytes: UploadBytes = {
    heroSquare: kept(heroSquare),
    heroVertical: kept(heroVertical),
    proof: kept(set.photos[order.preuve]!.derivative),
    detail: order.details.map((i) => kept(set.photos[i]!.derivative)),
    // the master never uploads (open read route vs « master private ») —
    // so the record is the REAL hash of the MASTER'S OWN BYTES, read from
    // the retained file. Hashing the derivative here and calling it the
    // master would be a false record — the exact fabrication class this
    // project refuses. If the file cannot be read, the master is honestly
    // missing and the whole set stays absent (prefix rule).
    masterSha256: await sha256Hex(await bytesFromUri(hero.masterUri)),
  };
  const detailUploads: RoleUpload[] = [];
  for (const detailBytes of bytes.detail) detailUploads.push(await uploadRole(mediaService, sourceOf(detailBytes)));
  const uploads: AssemblyInput = {
    master: {
      ok: true,
      ref: { ref: `private/device/${bytes.masterSha256}`, sha256: bytes.masterSha256, mimeType: 'image/jpeg' },
    },
    heroSquare: await uploadRole(mediaService, sourceOf(bytes.heroSquare)),
    heroVertical: await uploadRole(mediaService, sourceOf(bytes.heroVertical)),
    proof: await uploadRole(mediaService, sourceOf(bytes.proof)),
    detail: detailUploads,
    processingVersion: PROCESSING_VERSION,
  };
  return { uploads, bytes };
}

/** THE COMPLETION PATH's uploads — only the roles that failed go again. */
export async function reessayerPhotos(mediaService: MediaServicePort, pending: PendingPhotos): Promise<AssemblyInput> {
  const prev = pending.uploads;
  const retry = async (u: RoleUpload, kept: PendingSource): Promise<RoleUpload> =>
    u.ok ? u : uploadRole(mediaService, sourceOf(kept));
  const retriedDetails: RoleUpload[] = [];
  for (let i = 0; i < pending.bytes.detail.length; i += 1) {
    retriedDetails.push(await retry(prev.detail[i] ?? { ok: false }, pending.bytes.detail[i]!));
  }
  const uploads: AssemblyInput = {
    master: prev.master, // the on-device record — already present
    heroSquare: await retry(prev.heroSquare, pending.bytes.heroSquare),
    heroVertical: await retry(prev.heroVertical, pending.bytes.heroVertical),
    proof: await retry(prev.proof, pending.bytes.proof),
    detail: retriedDetails,
    processingVersion: PROCESSING_VERSION,
  };
  return uploads;
}

/**
 * PHOTO-PORTE-2 — his operator key, when it is why photographs are still
 * missing: refused, or gone from this device. A refusal is said before an
 * absence (the key he has is the one that failed). `null`: not the key.
 */
export function cleDesPhotos(uploads: AssemblyInput): 'refusee' | 'absente' | null {
  const cles = [uploads.heroSquare, uploads.heroVertical, uploads.proof, ...uploads.detail].map((u) => (u.ok ? undefined : u.cle));
  if (cles.includes('refusee')) return 'refusee';
  if (cles.includes('absente')) return 'absente';
  return null;
}

/** What an attach came to, read the same way on both screens. */
export type IssueJointure =
  | { readonly kind: 'jointes' }
  | { readonly kind: 'reseau' }
  /** His operator key refused at the attach: a retry on it can only be refused again. */
  | { readonly kind: 'cle' }
  | { readonly kind: 'echec'; readonly detail: string };

export async function joindrePhotos(offerService: SupplyServicePort, cmd: AttachAssetsInput): Promise<IssueJointure> {
  const res: ServiceResult<AttachAssetsOutcome> = await offerService.attachAssets(cmd);
  // `assets_already_present` IS DONE, not a failure (F-45b): the product
  // already carries photographs — the first attempt's, from this same
  // set — so a retry could only be refused again, forever.
  const dejaLa = res.ok && res.value.status === 'refused' && res.value.reason === 'assets_already_present';
  if (res.ok && (res.value.status === 'attached' || res.value.status === 'idempotent' || dejaLa)) return { kind: 'jointes' };
  // The answer did not arrive; the attach may have landed (F-45a).
  if (!res.ok && res.cause === 'network') return { kind: 'reseau' };
  // CLE-FONDATEUR-1 — the attach rides the key he typed: a 401 means that key was refused.
  if (!res.ok && res.cause === 'http' && /^HTTP 401\b/.test(res.reason)) return { kind: 'cle' };
  const detail = res.ok ? `${res.value.status}${res.value.reason ? `: ${res.value.reason}` : ''}` : res.reason;
  return { kind: 'echec', detail };
}
