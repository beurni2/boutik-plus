/**
 * RB-2 — the Commandes tab's port to the SÉRA logistics Worker: the founder
 * composes the delivery task (SE-LIVE-2c, his ruling: option 1 — HE supplies
 * the address; nothing is fabricated), reads the board, and confies a task to
 * a free rider. Séra's gate still governs his own hand: an unfunded or
 * unprepared order refuses 422 WITH ITS REASON, and this port carries that
 * reason to the screen instead of flattening it into « échec ».
 *
 * SAME KEY, SAME SLOT as the « Coursiers » zone (`boutik.coursiers.cle`):
 * `SERA_OPS_SECRET`, typed by the founder, never bundled. The base is the
 * public workers.dev URL already inlined for that zone.
 *
 * The wire shapes below MIRROR sera's own e2e
 * (`logistics-door.e2e.test.ts`, SE-LIVE-2c · `/ops/assign` handler) — the
 * contract-certification for this cross-repo port: same field names, same
 * refusal names, proven against the real Worker there.
 */

import { COURSIERS_TIMEOUT_MS, ouEstLeColis, type CoursierAnswer, type OuColis } from '../coursiers/service';
import { fetchBorne } from '../reseau';

export interface TacheEnFile {
  readonly taskId: string;
  readonly orderId: string;
  readonly admittedAt: string;
}

export interface CoursierLibre {
  readonly riderId: string;
  readonly displayName: string;
  readonly assignable: boolean;
  /** WHY a rider is not offered (SE1: certified + on-shift). The board has
   *  always sent both facts; the screen read only `assignable` and could say
   *  nothing but « aucun coursier libre » — the founder's dead end. */
  readonly certified: boolean;
  readonly enService: boolean;
  /** SUIVI-VRAI-1 — the number he typed for this rider at the sign-up. */
  readonly telephone?: string;
}

/** One LIVE assignment off the board — who is carrying which order. Séra's
 *  own vocabulary (`assignments` on `/ops/board`, statuses
 *  active_unacknowledged | ack_pending_offline | acknowledged). */
export interface AffectationSera {
  readonly taskId: string;
  readonly orderId: string;
  readonly riderId: string;
  readonly status: string;
  /** SUIVI-VRAI-1 — until when Séra waits for the rider's answer. */
  readonly reponseAvant?: string;
  /** SUIVI-VRAI-1 — where its parcel is, when Séra says (`ouEstLeColis`). */
  readonly ou?: OuColis;
}

export interface BoardSera {
  readonly queued: readonly TacheEnFile[];
  readonly riders: readonly CoursierLibre[];
  readonly affectations: readonly AffectationSera[];
}

export interface AdresseTache {
  /** Canon v3.11.0 (founder ruling 2026-08-08): the pin is OPTIONAL — the
   *  rider navigates landmark-first, and an absence beats a fabricated
   *  coordinate. A buyer's comes from her own confirmed pin off the order
   *  contact (CONFIER-AUTO); a shop's, from the point the founder pasted
   *  (LIEU-BOUTIQUE-1). */
  readonly pin?: { readonly lat: number; readonly lng: number };
  readonly zone: string;
  readonly landmark: string;
  readonly directions: string;
  readonly maskedRelay: string;
}

/** LIEU-BOUTIQUE-1 — where the rider collects, and the shop's number he may
 *  call ('' when there is none he could dial: Séra refuses the whole course
 *  for a number that is not one). */
export interface Ramassage {
  readonly location: AdresseTache;
  readonly telephone: string;
}

/**
 * COURSE-BRIEF (founder order 2026-08-09) — what the rider is briefed with,
 * beside the address: the buyer's recorded repère and the supplier's readiness
 * proof. Media POINTERS only (`media/…`), never URLs; both optional, because
 * a buyer who typed their repère and a supplier whose proof predates the photo
 * step must still be dispatchable.
 */
export interface BriefTache {
  readonly repereAudioRef?: string;
  readonly preuvePhotoRefs?: readonly string[];
  /** COLIS-FOURNISSEUR-1 — each article's name, so the rider can say which
   *  one the buyer keeps or refuses at the door (a product name, never a price). */
  readonly articles?: readonly { readonly orderId: string; readonly libelle: string }[];
  /** LIEU-BOUTIQUE-1 — a copy, taken when the course is created. Absent, the
   *  rider's app tells him to ask Séra before he leaves. */
  readonly ramassage?: Ramassage;
}

export interface SeraDispatchPort {
  board(cle: string): Promise<CoursierAnswer<BoardSera>>;
  composerTache(
    cle: string,
    orderId: string,
    adresse: AdresseTache,
    fenetre: { start: string; end: string },
    brief?: BriefTache,
    /** `duplicate`: this same request had already made the course. Séra keeps that one, with what it carried. */
  ): Promise<CoursierAnswer<{ taskId: string; duplicate: boolean }>>;
  confier(cle: string, taskId: string, riderId: string): Promise<CoursierAnswer<null>>;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

async function within(fetchFn: FetchFn, url: string, init: RequestInit, ms: number): Promise<Response | null> {
  // PREUVE-PRETE-1 — the reply's body is read inside the ceiling too.
  try {
    return await fetchBorne(url, init, ms, fetchFn);
  } catch {
    return null;
  }
}

function reasonOf(body: unknown): string {
  if (body === null || typeof body !== 'object') return 'unknown';
  const r = (body as Record<string, unknown>)['reason'];
  return typeof r === 'string' && r !== '' ? r : 'unknown';
}

export function httpSeraDispatch(
  base: string,
  fetchFn: FetchFn = globalThis.fetch,
  timeoutMs: number = COURSIERS_TIMEOUT_MS,
): SeraDispatchPort {
  const root = base.replace(/\/+$/, '');

  async function call<T>(
    cle: string,
    path: string,
    init: RequestInit,
    take: (b: unknown) => T,
  ): Promise<CoursierAnswer<T>> {
    const res = await within(
      fetchFn,
      `${root}${path}`,
      { ...init, headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' } },
      timeoutMs,
    );
    if (res === null) return { kind: 'unreachable' };
    if (res.status === 401 || res.status === 403) return { kind: 'bad_key' };
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) return { kind: 'refused', reason: reasonOf(body) };
    return { kind: 'ok', value: take(body) };
  }

  return {
    async board(cle: string): Promise<CoursierAnswer<BoardSera>> {
      return call(cle, '/ops/board', { method: 'GET' }, (b) => {
        const board =
          b !== null && typeof b === 'object' ? ((b as Record<string, unknown>)['board'] ?? null) : null;
        const raw = board !== null && typeof board === 'object' ? (board as Record<string, unknown>) : {};
        const queued: TacheEnFile[] = [];
        if (Array.isArray(raw['queued'])) {
          for (const e of raw['queued']) {
            if (e === null || typeof e !== 'object') continue;
            const q = e as Record<string, unknown>;
            if (typeof q['taskId'] !== 'string' || typeof q['orderId'] !== 'string') continue;
            // COLIS-FOURNISSEUR-1 — a queued package is ONE task for every
            // article in it: each of its orders reads that task, so no screen
            // offers a second compose for an article already in the bag.
            const colis = q['colis'];
            const ids =
              colis !== null && typeof colis === 'object' && Array.isArray((colis as Record<string, unknown>)['orderIds'])
                ? ((colis as Record<string, unknown>)['orderIds'] as unknown[]).filter((x): x is string => typeof x === 'string' && x !== '')
                : [];
            for (const orderId of ids.includes(q['orderId']) ? ids : [q['orderId']]) {
              queued.push({
                taskId: q['taskId'],
                orderId,
                admittedAt: typeof q['admittedAt'] === 'string' ? q['admittedAt'] : '',
              });
            }
          }
        }
        const riders: CoursierLibre[] = [];
        if (Array.isArray(raw['riders'])) {
          for (const e of raw['riders']) {
            if (e === null || typeof e !== 'object') continue;
            const r = e as Record<string, unknown>;
            if (typeof r['riderId'] !== 'string' || r['riderId'] === '') continue;
            const shift = r['shift'];
            riders.push({
              riderId: r['riderId'],
              displayName:
                typeof r['displayName'] === 'string' && r['displayName'] !== ''
                  ? r['displayName']
                  : r['riderId'],
              // Absent is NOT assignable — an over-eager default here would
              // offer him a rider who is off shift or already carrying.
              assignable: r['assignable'] === true,
              certified: r['certified'] === true,
              enService:
                shift !== null && typeof shift === 'object' &&
                (shift as Record<string, unknown>)['status'] === 'on_shift',
              ...(typeof r['phoneAlias'] === 'string' && r['phoneAlias'].trim() !== '' ? { telephone: r['phoneAlias'].trim() } : {}),
            });
          }
        }
        const affectations: AffectationSera[] = [];
        // COLIS-FOURNISSEUR-1 — a live course carrying a package names every
        // article in it (`colisEnCourse`, by assignmentId): each order is
        // carried by that one rider, so each reads the same assignment.
        const colisEnCourse =
          raw['colisEnCourse'] !== null && typeof raw['colisEnCourse'] === 'object'
            ? (raw['colisEnCourse'] as Record<string, unknown>)
            : {};
        if (Array.isArray(raw['assignments'])) {
          for (const e of raw['assignments']) {
            if (e === null || typeof e !== 'object') continue;
            const a = e as Record<string, unknown>;
            if (typeof a['taskId'] !== 'string' || a['taskId'] === '') continue;
            if (typeof a['orderId'] !== 'string' || a['orderId'] === '') continue;
            if (typeof a['riderId'] !== 'string' || a['riderId'] === '') continue;
            const colis = typeof a['assignmentId'] === 'string' ? colisEnCourse[a['assignmentId']] : undefined;
            const ids =
              colis !== null && typeof colis === 'object' && Array.isArray((colis as Record<string, unknown>)['orderIds'])
                ? ((colis as Record<string, unknown>)['orderIds'] as unknown[]).filter((x): x is string => typeof x === 'string' && x !== '')
                : [];
            for (const orderId of ids.includes(a['orderId']) ? ids : [a['orderId']]) {
              const ou = ouEstLeColis(raw, a['riderId'], a['assignmentId'], orderId);
              affectations.push({
                taskId: a['taskId'],
                orderId,
                riderId: a['riderId'],
                status: typeof a['status'] === 'string' ? a['status'] : '',
                ...(typeof a['ackDeadline'] === 'string' ? { reponseAvant: a['ackDeadline'] } : {}),
                ...(ou !== undefined ? { ou } : {}),
              });
            }
          }
        }
        return { queued, riders, affectations };
      });
    },

    async composerTache(
      cle: string,
      orderId: string,
      adresse: AdresseTache,
      fenetre: { start: string; end: string },
      brief: BriefTache = {},
    ): Promise<CoursierAnswer<{ taskId: string; duplicate: boolean }>> {
      return call(
        cle,
        '/ops/task',
        {
          method: 'POST',
          body: JSON.stringify({
            // Deterministic per order: a double-tap replays his own compose
            // (the Worker absorbs it as duplicate) instead of a second task.
            command_id: `cmd-boutik-tache-${orderId}`,
            orderId,
            location: {
              // An absent pin stays absent on the wire — never {0,0}.
              ...(adresse.pin !== undefined ? { pin: { lat: adresse.pin.lat, lng: adresse.pin.lng } } : {}),
              zone: adresse.zone,
              landmark: adresse.landmark,
              directions: adresse.directions,
              maskedRelay: adresse.maskedRelay,
            },
            window: fenetre,
            // COURSE-BRIEF: absent stays ABSENT on the wire — never an empty
            // string standing in for a recording nobody made.
            ...(brief.repereAudioRef !== undefined ? { repereAudioRef: brief.repereAudioRef } : {}),
            ...(brief.preuvePhotoRefs !== undefined && brief.preuvePhotoRefs.length > 0
              ? { preuvePhotoRefs: brief.preuvePhotoRefs }
              : {}),
            ...(brief.articles !== undefined && brief.articles.length > 0 ? { articles: brief.articles } : {}),
            ...(brief.ramassage !== undefined ? { ramassage: brief.ramassage } : {}),
          }),
        },
        (b) => {
          const { taskId, duplicate } = b !== null && typeof b === 'object' ? (b as Record<string, unknown>) : {};
          return { taskId: typeof taskId === 'string' ? taskId : '', duplicate: duplicate === true };
        },
      );
    },

    async confier(cle: string, taskId: string, riderId: string): Promise<CoursierAnswer<null>> {
      return call(
        cle,
        '/ops/assign',
        {
          method: 'POST',
          body: JSON.stringify({
            // Per (task, rider): his own retry replays; a different rider
            // after a refusal is a new command, as it should be.
            command_id: `cmd-boutik-confier-${taskId}-${riderId}`,
            taskId,
            riderId,
          }),
        },
        () => null,
      );
    },
  };
}

/** UNSET ⇒ nothing, never a demo board — the standing law. */
export function resolveSeraDispatch(): SeraDispatchPort | null {
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  const trimmed = typeof base === 'string' ? base.trim() : '';
  if (trimmed === '') return null;
  return httpSeraDispatch(trimmed);
}
