import { founderKey, rejectUnauthorizedBearer, rejectUnauthorizedWriteAgainst } from '@boutik/service-auth';

/**
 * MEDIA-UPLOAD-ROUTE-1 — media-service's binding of THE shared write gate
 * (`@boutik/service-auth`). Same implementation offer-service uses: fail-closed on
 * an unset secret, constant-time comparison, one identical 401 computed before any
 * storage touch.
 *
 * ITS OWN SECRET, deliberately: `MEDIA_WRITE_SECRET`, not offer-service's. The two
 * services are independently revocable — rotating one does not disturb the other,
 * and a leak of one does not open the other. Set with `wrangler secret put`, NEVER
 * `[vars]` (all five repos are public) and never the dashboard.
 *
 * UNTIL THE SECRET IS SET, EVERY UPLOAD IS 401 BY DESIGN. That is the fail-closed
 * rule working, not a broken deploy — a Worker deployed before its secret exists
 * is shut, not open.
 */

export interface MediaWriteAuthEnv {
  readonly MEDIA_WRITE_SECRET?: string;
  /** Set only while the upload key changes: opens exactly the doors MEDIA_WRITE_SECRET opens. */
  readonly MEDIA_WRITE_SECRET_NEXT?: string;
  /**
   * MEDIA-KEY-SPLIT (verifier M1 follow-through, founder-ordered 2026-08-02):
   * `/media/revoke` is DESTRUCTIVE and answers to ITS OWN secret, never the
   * upload key. The upload key ships inside app bundles (a scanner-stopper,
   * not a credential) — before this split, anyone who read a bundle held a
   * delete client for the founder's product photographs. The revoke secret
   * rides ONLY the founder's own surface. Same header (`X-Write-Key`), same
   * constant-time primitive, different value per capability — and the same
   * fail-closed rule: unset ⇒ every revoke is 401, upload untouched.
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
  /**
   * REMISE-A-ZERO — the fresh-start door (`POST /ops/remise-a-zero`): counts or
   * erases every object of the bucket, bin included. ONE key, NO `_NEXT`, for
   * the same reason as RESTAURATION_CLE: the remise-a-zero workflow puts it on
   * for one run and always deletes it. Unset or empty ⇒ every call is 401.
   */
  readonly REMISE_A_ZERO_CLE?: string;
}

/** WRITE gate for media-service. `null` iff authorised; else the one identical 401. */
export async function rejectUnauthorizedWrite(
  request: Request,
  env: MediaWriteAuthEnv,
): Promise<Response | null> {
  return rejectUnauthorizedWriteAgainst(request, env.MEDIA_WRITE_SECRET, env.MEDIA_WRITE_SECRET_NEXT);
}

/** REVOKE gate — the founder-only secret. `null` iff authorised. The upload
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

/** REMISE-A-ZERO gate — `Authorization: Bearer <REMISE_A_ZERO_CLE>`, constant-time,
 *  any method (the door answers 405 to all but POST once the key passed).
 *  `null` iff authorised; anything else is the one identical 401. */
export async function rejectUnauthorizedRemise(
  request: Request,
  env: MediaWriteAuthEnv,
): Promise<Response | null> {
  return rejectUnauthorizedBearer(request, env.REMISE_A_ZERO_CLE, undefined);
}
