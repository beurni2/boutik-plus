import { founderKey, rejectUnauthorizedBearer, rejectUnauthorizedWriteAgainst } from '@boutik/service-auth';

/**
 * media-service's keyed doors, on THE shared gate (`@boutik/service-auth`). Same
 * implementation offer-service uses: fail-closed on an unset secret, constant-time
 * comparison, one identical 401 computed before any storage touch. Each key is
 * set with `wrangler secret put`, NEVER `[vars]` (all five repos are public).
 *
 * PORTE-PUBLIQUE-FERMEE — the upload key is gone. `MEDIA_WRITE_SECRET` (and its
 * `_NEXT`) opened `POST /media` at the public address; every app now hands its
 * photographs to a private door, so the public address takes no upload and no
 * code here reads that key. One still set on the Worker opens nothing.
 */

export interface MediaWriteAuthEnv {
  /**
   * MEDIA-KEY-SPLIT (verifier M1 follow-through, founder-ordered 2026-08-02):
   * `/media/revoke` is DESTRUCTIVE and answers to ITS OWN secret, never the
   * upload key. The upload key shipped inside app bundles (a scanner-stopper,
   * not a credential) — before this split, anyone who read a bundle held a
   * delete client for the founder's product photographs. The revoke secret
   * rides ONLY the founder's own surface. Same header (`X-Write-Key`), same
   * constant-time primitive, different value per capability — and the same
   * fail-closed rule: unset ⇒ every revoke is 401.
   */
  readonly MEDIA_REVOKE_SECRET?: string;
  /** Set only while the revoke key changes: opens exactly the door MEDIA_REVOKE_SECRET opens. */
  readonly MEDIA_REVOKE_SECRET_NEXT?: string;
  /**
   * CORBEILLE-PHOTO-1 — the photo bin's way back (`POST /ops/restauration`).
   * ONE key and NO `_NEXT` on purpose: restauration-photo.yml makes it for one
   * run, puts it, and takes it off at the end, so it is never changed in place;
   * a twin would only be a second standing door someone could leave set.
   * Unset or empty ⇒ every call is 401.
   */
  readonly RESTAURATION_CLE?: string;
}

/** REVOKE gate — the founder-only secret. `null` iff authorised. The old upload
 *  key answers the same identical 401 as no key at all: the compare is
 *  against MEDIA_REVOKE_SECRET (and its _NEXT) alone, so holding the upload credential
 *  reveals nothing about the revoke one. Each value has the founder key's
 *  floor (`founderKey`): one under 32 characters is no key at all, the same
 *  401 as unset, and never reaches the compare. */
export async function rejectUnauthorizedRevoke(
  request: Request,
  env: MediaWriteAuthEnv,
): Promise<Response | null> {
  return rejectUnauthorizedWriteAgainst(request, founderKey(env.MEDIA_REVOKE_SECRET), founderKey(env.MEDIA_REVOKE_SECRET_NEXT));
}

/** RESTAURATION gate — `Authorization: Bearer <RESTAURATION_CLE>`, constant-time,
 *  POST only. `null` iff authorised; anything else is the one identical 401. */
export async function rejectUnauthorizedRestauration(
  request: Request,
  env: MediaWriteAuthEnv,
): Promise<Response | null> {
  return rejectUnauthorizedBearer(request, request.method === 'POST' ? env.RESTAURATION_CLE : undefined, undefined);
}
