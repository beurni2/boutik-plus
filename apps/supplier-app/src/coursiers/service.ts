/**
 * SE-LIVE-4e-B+ — the founder's client to the LIVE rider registry
 * (`logistics-service` in the SÉRA repo — one singleton LogisticsDO).
 *
 * ═══ WHY THIS LIVES IN THE BOUTIK+ CONSOLE ═══
 *
 * FOUNDER ORDER (2026-08-06, verbatim, and it was already on the record when I
 * got this wrong): « i do not want a separate url for that, put in boutik+'s
 * ops console ». I first built this desk in the Séra dispatch console — a
 * local-only Vite app he has never run — and justified it with the 2026-08-07
 * ruling « rider identity stays in logistics; custody asks ». **That ruling is
 * about where identity is STORED and who may mint, not about which screen the
 * founder opens.** He asked where it was, twice. This is the correction.
 *
 * The REGISTRY stays where it is: `logistics-service` remains the only place
 * that mints, revokes and resolves a rider code. This console is a **second
 * client of the same key-gated door** — exactly what the Fonds zone is to
 * `protection-service`. No authority moves here.
 *
 * ═══ THE KEY IS TYPED BY THE FOUNDER, NEVER BUNDLED ═══
 *
 * `SERA_OPS_SECRET` is his alone — the same law as the ops key, key C and the
 * fund key: NO `EXPO_PUBLIC_*` for it, ever. It opens the rider registry AND
 * the SOS board for every rider in the system. The resolver takes it as an
 * argument from the screen that asked for it; the only persistence is his own
 * browser's localStorage, his device, his choice, and it is CLEARED ON 401 like
 * every other key here. The BASE is config, not a credential:
 * `EXPO_PUBLIC_SERA_LOGISTICS_BASE` is a public workers.dev URL.
 *
 * UNSET RESOLVES TO NOTHING, NEVER TO DEMO — the standing law of this app's
 * outbound ports. There is no demo rider registry and no import of one: a
 * console showing invented riders would send him minting codes for people who
 * do not exist.
 *
 * RN-safe: no `@platform/*` runtime import (Metro law). Wire shapes are
 * mirrored locally; the SERVICE validates at its door, so what this port reads
 * is already refused-or-true.
 */

import { fetchBorne } from '../reseau';

export const COURSIERS_TIMEOUT_MS = 12_000;

export interface CoursierRow {
  readonly riderId: string;
  readonly displayName: string;
  /** COURSIER-JOIGNABLE-1 — the « Téléphone (alias) » he typed at sign-up; absent when none came back. */
  readonly telephone?: string | undefined;
  /**
   * True iff a live code exists. The plaintext is NEVER here — the server hands
   * it over exactly once, at the mint.
   *
   * THIS IS A JOIN OF TWO ROUTES, NOT A FIELD. `GET /ops/riders` carries the
   * registry; `GET /ops/rider-codes` carries who holds a live code and since
   * when. I assumed a `hasCode` field on the first, read the Worker, and found
   * it absent — caught by the seam test in the Séra repo before any UI existed.
   */
  readonly hasCode: boolean;
  readonly mintedAt?: string | undefined;
  readonly certified: boolean;
  /** SE1: assignable = certified AND on-shift, server-confirmed. The roster
   *  carries both facts so the desk can say WHICH one is missing — the founder
   *  spent a day on « aucun coursier libre » with no reason on any screen. */
  readonly enService: boolean;
  readonly assignable: boolean;
  /** CODE-REVU (2026-08-09): « Voir le code » can answer — false for codes
   *  minted before the plaintext was kept. Absent reads FALSE. */
  readonly revelable: boolean;
}

export type CoursierAnswer<T> =
  | { readonly kind: 'ok'; readonly value: T }
  /** The key was refused. One door, one sentence — the zone escalates whole. */
  | { readonly kind: 'bad_key' }
  /** The server answered and said no BY NAME (`unknown_rider`,
   *  `already_registered`). A refusal is a fact, not a failure. */
  | { readonly kind: 'refused'; readonly reason: string }
  /** Nothing came back. Never confused with a refusal. */
  | { readonly kind: 'unreachable' };

/**
 * PURGE-ESSAI-COURSES (founder, 2026-08-10) — ONE COURSE ON SÉRA'S BOARD, as
 * this console needs to name it. Deliberately thin: what he must see to
 * decide is WHICH order, and whether a rider is already carrying it.
 *
 * WHY THIS DESK AND NOT SÉRA'S OWN. The retire was built into the Séra
 * dispatch console first — and that console has NO deploy workflow: it is
 * built and browser-tested in CI and published nowhere, so the button had no
 * screen to appear on. He chose this desk, which already holds
 * `SERA_OPS_SECRET` and is deployed. Same door, same key, no authority moves:
 * `logistics-service` remains the only book that owns a course.
 */
export interface CourseRow {
  readonly orderId: string;
  readonly taskId: string;
  /** Named when a rider is CARRYING it — absent when it is merely queued. The
   *  distinction is the whole safety of the decision below. */
  readonly coursier?: string | undefined;
  /** SUIVI-VRAI-1 — that rider by his name, and his number, as the board's own roster gives them. */
  readonly coursierNom?: string | undefined;
  readonly coursierTel?: string | undefined;
  /** True when an assignment is live: retiring one of these takes the course
   *  off a rider's phone, so the screen must say so before he taps. */
  readonly confiee: boolean;
  /** SUIVI-VRAI-1 — offered to that rider, who has not said yes. */
  readonly proposee?: true | undefined;
  /** AUDIT-B+2 F-64 — every article of the package this course carries (two
   *  or more), when it carries one. Séra's COLIS-2 door takes ONE article of
   *  a waiting package alone and refuses one article of a carried package
   *  (`colis_en_course`): the desk must know which case it is before he taps. */
  readonly colis?: readonly string[] | undefined;
  /** RETOUR-NOMMÉ-1 — the assignment Séra can still take back: its rider's
   *  manifest has the course's stall stop ahead (nobody holds the parcel).
   *  Absent otherwise, and on a course nobody carries. */
  readonly reprendre?: string | undefined;
  /** The pickup check-up time Séra's custody measured for this order, and its own word on the target. */
  readonly controle?: { readonly dwellSec: number; readonly withinTarget: boolean } | undefined;
}

/** Founder choice 10 — one pair Séra holds: this rider never carries for this supplier. */
export interface ExclusionRow {
  readonly riderId: string;
  readonly supplierId: string;
}

export interface CoursiersServicePort {
  liste(): Promise<CoursierAnswer<readonly CoursierRow[]>>;
  /** REPONSE-PERDUE — the roster as Séra answered it, read again after a
   *  removal whose answer was lost: `liste` reads an unreadable answer as an
   *  empty roster, and « he has left » must never rest on that. */
  registre(): Promise<CoursierAnswer<unknown>>;
  /** Founder choice 10 — the pairs as Séra holds them now; a malformed row is dropped. */
  exclusions(): Promise<CoursierAnswer<readonly ExclusionRow[]>>;
  /** Add (`exclu`) or take away one pair. Séra answers a repeat as done. */
  exclure(riderId: string, supplierId: string, exclu: boolean): Promise<CoursierAnswer<null>>;
  /** PURGE-ESSAI-COURSES — the board, as the founder's own `/ops/board`
   *  read gives it. Queued tasks and live assignments, nothing else.
   *  `enRoute`: the board the desk has already asked for, read as rows. */
  courses(enRoute?: Promise<CoursierAnswer<unknown>>): Promise<CoursierAnswer<readonly CourseRow[]>>;
  /** PURGE-ESSAI-COURSES — retire ONE course. One order per call: the Worker
   *  has no « tout retirer » and must never grow one. `colisEntier` (COLIS-2)
   *  asks for the whole package a rider carries — sent only by the act that
   *  named every article of it. */
  retirerCourse(orderId: string, commandId: string, colisEntier?: boolean): Promise<CoursierAnswer<null>>;
  /** RETOUR-NOMMÉ-1 — take ONE course back from its rider so it can be given
   *  to another (Séra's take-back door, by assignment, never by rider). */
  reprendreCourse(assignmentId: string, commandId: string): Promise<CoursierAnswer<null>>;
  /** « Le coursier ne revient pas » — Séra annuls the first rider's stall
   *  check on ONE course whose custody has not begun, and takes the course
   *  back with a fresh pickup code. `orderIds`: every article it carries. The
   *  caller keeps one command id until a definite answer, so a retry after a
   *  lost answer is Séra's duplicate, never a second annulment. */
  coursierAbsent(orderId: string, commandId: string): Promise<CoursierAnswer<{ readonly orderIds: readonly string[] }>>;
  inscrire(r: { riderId: string; displayName: string; phoneAlias: string }): Promise<CoursierAnswer<null>>;
  donnerCode(riderId: string): Promise<CoursierAnswer<string>>;
  retirerCode(riderId: string): Promise<CoursierAnswer<null>>;
  /** The founder's certification act (SE1) — the registry route existed from
   *  SE-LIVE-4b and NO CLIENT EVER CALLED IT, so every rider stayed
   *  uncertified and none could ever be assigned. */
  certifier(riderId: string): Promise<CoursierAnswer<null>>;
  /** CODE-REVU — reread a code already given. `refused` carries the book's
   *  name: `code_anterieur` for a pre-ruling code. */
  voirCode(riderId: string): Promise<CoursierAnswer<string>>;
  /**
   * RETIRER-COURSIER (founder, 2026-08-12) — take the rider OFF THE ROSTER.
   *
   * The second destructive act on this desk, and the harder one: `retirerCode`
   * locks a rider out and keeps the row, this erases the row. The rider's code
   * dies with it server-side — a one-time code authenticates by hash, so one
   * that outlived its owner would keep working for nobody.
   *
   ⚠ * IT CAN BE REFUSED, and the refusal is the point. A rider CARRYING a
   * parcel answers `rider_carrying` (Law 3, « one current custodian ») — the
   * desk must say so rather than retry, because the fix is his: end the course
   * or hand the custody over first.
   */
  retirerCoursier(riderId: string): Promise<CoursierAnswer<null>>;
  /** Founder choice 12 — Séra's board as it answered, for the four rescue
   *  buttons; the riders desk reads it (./leviers-vue), so this file, loaded
   *  with every screen, stays the size it was. */
  tableau(): Promise<CoursierAnswer<unknown>>;
  /**
   * Founder choice 12 — the four rescue acts, on Séra's own doors with his
   * Séra key. The command id is the caller's, minted once per attempt and
   * sent again on a retry of the same act. A 200 that does not name what was
   * done is a refusal: the desk never says an act happened that Séra did not
   * name. Each answer read here is one of the forms Séra's suite recorded
   * (canon 3.39.0).
   */
  reprogrammer(orderId: string, fenetre: FenetrePassage, commandId: string): Promise<CoursierAnswer<{ readonly taskId: string }>>;
  renvoyer(orderId: string, commandId: string): Promise<CoursierAnswer<{ readonly decideAt: string; readonly colis?: RenvoiColis }>>;
  autoriserFinDeService(riderId: string, nextOwner: NextOwner, commandId: string): Promise<CoursierAnswer<{ readonly status: string; readonly packageIds: readonly string[] }>>;
  /** The buyer's code sends no `lock`; the pickup check or the return handover names its own. */
  debloquer(orderId: string, commandId: string, lock?: Verrou): Promise<CoursierAnswer<{ readonly status: 'debloque' | 'pas_bloque' }>>;
}

/** The next passage, two ISO instants. */
export interface FenetrePassage { readonly start: string; readonly end: string }
/** Who takes the parcel when a rider ends his shift holding it. */
export interface NextOwner { readonly kind: 'return_to_hub_task' | 'reassignment'; readonly ref: string }
/** The codes Séra locks after too many wrong tries, besides the buyer's. */
export type Verrou = 'pickup_check' | 'return_handover';
/** How an article that already ended ended, as Séra names it. */
export type FinArticle = 'livree' | 'en_retour' | 'retournee' | 'perdue' | 'non_enlevee';
/** A parcel sent home: the articles going back, and those that had already ended. */
export interface RenvoiColis {
  readonly renvoyes: readonly string[];
  readonly termines: readonly { readonly orderId: string; readonly fin: FinArticle }[];
}

const FINS: readonly string[] = ['livree', 'en_retour', 'retournee', 'perdue', 'non_enlevee'];
const champ = (b: unknown, nom: string): unknown => (b !== null && typeof b === 'object' ? (b as Record<string, unknown>)[nom] : undefined);

/** No `renvoyes` list: a single course. An ending this desk cannot name is left out, never reported as another. */
function renvoiColisDe(b: unknown): RenvoiColis | null {
  const renvoyes = champ(b, 'renvoyes');
  if (!Array.isArray(renvoyes)) return null;
  const termines: { orderId: string; fin: FinArticle }[] = [];
  for (const e of Array.isArray(champ(b, 'termines')) ? (champ(b, 'termines') as unknown[]) : []) {
    const orderId = champ(e, 'orderId');
    const fin = champ(e, 'fin');
    if (typeof orderId === 'string' && orderId !== '' && typeof fin === 'string' && FINS.includes(fin)) termines.push({ orderId, fin: fin as FinArticle });
  }
  return { renvoyes: renvoyes.filter((x): x is string => typeof x === 'string' && x !== ''), termines };
}

const CLE_COURSIERS_STORAGE = 'boutik.coursiers.cle';

export function readStoredCleCoursiers(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const v = localStorage.getItem(CLE_COURSIERS_STORAGE);
    return v === null || v.trim() === '' ? null : v;
  } catch {
    return null;
  }
}

export function storeCleCoursiers(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CLE_COURSIERS_STORAGE, key);
  } catch {
    // A browser that refuses storage is not a reason to refuse the session.
  }
}

export function clearStoredCleCoursiers(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(CLE_COURSIERS_STORAGE);
  } catch {
    // Nothing to clear.
  }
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

export function exclusionRows(body: unknown): readonly ExclusionRow[] {
  const rows = body !== null && typeof body === 'object' ? (body as Record<string, unknown>)['exclusions'] : null;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((r): ExclusionRow[] => {
    if (r === null || typeof r !== 'object') return [];
    const { riderId, supplierId } = r as Record<string, unknown>;
    return typeof riderId === 'string' && riderId !== '' && typeof supplierId === 'string' && supplierId !== ''
      ? [{ riderId, supplierId }]
      : [];
  });
}

/** Defensive: this crosses the network into the only rider surface there is,
 *  and a malformed row must not blank the desk or invent a ghost. */
export function coursierRows(ridersBody: unknown, codesBody: unknown): readonly CoursierRow[] {
  const minted = new Map<string, { mintedAt: string; revelable: boolean }>();
  if (codesBody !== null && typeof codesBody === 'object') {
    const raw = (codesBody as Record<string, unknown>)['codes'];
    if (Array.isArray(raw)) {
      for (const e of raw) {
        if (e === null || typeof e !== 'object') continue;
        const c = e as Record<string, unknown>;
        if (typeof c['riderId'] === 'string' && c['riderId'] !== '') {
          minted.set(c['riderId'], {
            mintedAt: typeof c['mintedAt'] === 'string' ? c['mintedAt'] : '',
            revelable: c['revelable'] === true,
          });
        }
      }
    }
  }
  if (ridersBody === null || typeof ridersBody !== 'object') return [];
  const raw = (ridersBody as Record<string, unknown>)['riders'];
  if (!Array.isArray(raw)) return [];
  const out: CoursierRow[] = [];
  for (const e of raw) {
    if (e === null || typeof e !== 'object') continue;
    const r = e as Record<string, unknown>;
    const riderId = typeof r['riderId'] === 'string' ? r['riderId'] : '';
    if (riderId === '') continue;
    const at = minted.get(riderId);
    const shift = r['shift'];
    out.push({
      riderId,
      displayName: typeof r['displayName'] === 'string' && r['displayName'] !== '' ? r['displayName'] : riderId,
      ...(typeof r['phoneAlias'] === 'string' && r['phoneAlias'].trim() !== '' ? { telephone: r['phoneAlias'].trim() } : {}),
      // Absent from the codes projection is FALSE, never « probably yes » —
      // the « a new code kills the old one » warning depends on this.
      hasCode: at !== undefined,
      ...(at !== undefined && at.mintedAt !== '' ? { mintedAt: at.mintedAt } : {}),
      revelable: at?.revelable === true,
      certified: r['certified'] === true,
      // Same conservatism as `assignable` on the dispatch board: absent or
      // unrecognised is FALSE — a desk must never claim service it cannot see.
      enService:
        shift !== null && typeof shift === 'object' &&
        (shift as Record<string, unknown>)['status'] === 'on_shift',
      assignable: r['assignable'] === true,
    });
  }
  return out;
}

/** The package a board row names (`{orderIds}`), when it holds this row's
 *  order and at least one other — anything else is no package. */
function articlesDu(colis: unknown, orderId: string): readonly string[] | undefined {
  if (colis === null || typeof colis !== 'object') return undefined;
  const ids = (colis as Record<string, unknown>)['orderIds'];
  if (!Array.isArray(ids)) return undefined;
  const propres = ids.filter((x): x is string => typeof x === 'string' && x !== '');
  return propres.length >= 2 && propres.includes(orderId) ? propres : undefined;
}

/** SUIVI-VRAI-1 — offered, and no yes of the rider's has reached Séra: one he gave offline is pending, never done. */
export const sansReponse = (status: unknown): boolean => status === 'active_unacknowledged' || status === 'ack_pending_offline';

/**
 * SUIVI-VRAI-1 — where an order's parcel is, by custody's word and the round
 * of the rider who has its course:
 *   · `coursier` — with him; `retour` — with him, and the course has no stop
 *     left but the way back (a bag split at the door still has hers: the book
 *     says which of its orders comes back);
 *   · `boutique` — still at its supplier's: the stall stop is on his round
 *     (Séra keeps it only while he holds nothing of the course), custody says
 *     the parcel is not with him, and it accepted no check of it at the stall
 *     — a delivered parcel is not with him either, and it was checked.
 * Undefined when custody is silent, or when Séra says that part of its words
 * are only the last heard (`gardiensPartiel`): « not with him » may then be
 * old, and the order reads « En route », as it did, never « still there ».
 */
export type OuColis = 'boutique' | 'coursier' | 'retour';
export function ouEstLeColis(board: unknown, riderId: string, assignmentId: unknown, orderId: string): OuColis | undefined {
  const manifeste = champ(champ(board, 'manifestes'), riderId);
  const liste = (cle: string): readonly unknown[] => {
    const v = champ(manifeste, cle);
    return Array.isArray(v) ? v : [];
  };
  const arrets = liste('stops').filter((s) => champ(s, 'assignmentId') === assignmentId).map((s) => champ(s, 'kind'));
  const lecture = liste('custodyReadings').find((l) => champ(l, 'orderId') === orderId);
  if (champ(lecture, 'reading') === 'coursier') return arrets.includes('retour') && !arrets.includes('livraison') ? 'retour' : 'coursier';
  return champ(lecture, 'reading') === 'ailleurs' && (champ(lecture, 'controleRamassage') ?? null) === null &&
    arrets.includes('ramassage') && champ(board, 'gardiensPartiel') !== true
    ? 'boutique'
    : undefined;
}

/**
 * PURGE-ESSAI-COURSES — the board, read defensively. A course appears ONCE:
 * a live assignment wins over the queued row for the same order, because
 * « confiée à Boss » is the fact that changes what retiring it costs. A row
 * that cannot name its order is dropped rather than shown nameless — this
 * desk offers a destructive act, and it must never offer one on a row it
 * cannot identify.
 */
export function courseRows(boardBody: unknown): readonly CourseRow[] {
  const board =
    boardBody !== null && typeof boardBody === 'object'
      ? ((boardBody as Record<string, unknown>)['board'] as Record<string, unknown> | undefined)
      : undefined;
  if (board === undefined) return [];
  const par = new Map<string, CourseRow>();
  const queued = board['queued'];
  if (Array.isArray(queued)) {
    for (const e of queued) {
      if (e === null || typeof e !== 'object') continue;
      const q = e as Record<string, unknown>;
      const orderId = typeof q['orderId'] === 'string' ? q['orderId'] : '';
      const taskId = typeof q['taskId'] === 'string' ? q['taskId'] : '';
      if (orderId === '') continue;
      const colis = articlesDu(q['colis'], orderId);
      par.set(orderId, { orderId, taskId, confiee: false, ...(colis !== undefined ? { colis } : {}) });
    }
  }
  // RETOUR-NOMMÉ-1 — the courses whose stall stop is still on their rider's
  // manifest: Séra derives that stop only while no one holds the parcel.
  const aLEtal = new Set<string>();
  const manifestes =
    board['manifestes'] !== null && typeof board['manifestes'] === 'object'
      ? Object.values(board['manifestes'] as Record<string, unknown>)
      : [];
  // The pickup check-up time, per order, as custody judged it: the desk only says it.
  const controles = new Map<string, { dwellSec: number; withinTarget: boolean }>();
  for (const m of manifestes) {
    const lectures = m !== null && typeof m === 'object' ? (m as Record<string, unknown>)['custodyReadings'] : undefined;
    for (const l of Array.isArray(lectures) ? lectures : []) {
      if (l === null || typeof l !== 'object') continue;
      const r = l as Record<string, unknown>;
      const c = r['controleRamassage'];
      const dwellSec = c !== null && typeof c === 'object' ? (c as Record<string, unknown>)['dwellSec'] : undefined;
      const withinTarget = c !== null && typeof c === 'object' ? (c as Record<string, unknown>)['withinTarget'] : undefined;
      if (typeof r['orderId'] === 'string' && r['orderId'] !== '' && typeof dwellSec === 'number' && Number.isFinite(dwellSec) && dwellSec >= 0 && typeof withinTarget === 'boolean') {
        controles.set(r['orderId'], { dwellSec, withinTarget });
      }
    }
  }
  for (const m of manifestes) {
    const stops = m !== null && typeof m === 'object' ? (m as Record<string, unknown>)['stops'] : undefined;
    if (!Array.isArray(stops)) continue;
    for (const st of stops) {
      if (st === null || typeof st !== 'object') continue;
      const arret = st as Record<string, unknown>;
      if (arret['kind'] === 'ramassage' && typeof arret['assignmentId'] === 'string') aLEtal.add(arret['assignmentId']);
    }
  }
  const inscrits = new Map(coursierRows(board, null).map((r) => [r.riderId, r] as const));
  // A live course carrying a package names its articles by assignmentId.
  const colisEnCourse =
    board['colisEnCourse'] !== null && typeof board['colisEnCourse'] === 'object'
      ? (board['colisEnCourse'] as Record<string, unknown>)
      : {};
  const assignments = board['assignments'];
  if (Array.isArray(assignments)) {
    for (const e of assignments) {
      if (e === null || typeof e !== 'object') continue;
      const a = e as Record<string, unknown>;
      const orderId = typeof a['orderId'] === 'string' ? a['orderId'] : '';
      if (orderId === '') continue;
      const rider = typeof a['riderId'] === 'string' && a['riderId'] !== '' ? a['riderId'] : undefined;
      const assignmentId = typeof a['assignmentId'] === 'string' ? a['assignmentId'] : undefined;
      const colis = assignmentId !== undefined ? articlesDu(colisEnCourse[assignmentId], orderId) : undefined;
      const inscrit = rider !== undefined ? inscrits.get(rider) : undefined;
      par.set(orderId, {
        orderId,
        taskId: typeof a['taskId'] === 'string' ? a['taskId'] : (par.get(orderId)?.taskId ?? ''),
        ...(rider !== undefined ? { coursier: rider } : {}),
        ...(inscrit !== undefined ? { coursierNom: inscrit.displayName } : {}),
        ...(inscrit?.telephone !== undefined ? { coursierTel: inscrit.telephone } : {}),
        confiee: true,
        ...(sansReponse(a['status']) ? { proposee: true as const } : {}),
        ...(colis !== undefined ? { colis } : {}),
        ...(assignmentId !== undefined && aLEtal.has(assignmentId) ? { reprendre: assignmentId } : {}),
      });
    }
  }
  return [...par.values()]
    .map((r) => (controles.has(r.orderId) ? { ...r, controle: controles.get(r.orderId) } : r))
    .sort((x, y) => (x.orderId < y.orderId ? -1 : 1));
}

export function httpCoursiersService(
  base: string,
  cle: string,
  fetchFn: FetchFn = globalThis.fetch,
  timeoutMs: number = COURSIERS_TIMEOUT_MS,
): CoursiersServicePort {
  const root = base.replace(/\/+$/, '');

  async function call<T>(path: string, init: RequestInit, take: (b: unknown) => T): Promise<CoursierAnswer<T>> {
    const res = await within(
      fetchFn,
      `${root}${path}`,
      {
        ...init,
        // The key rides the Authorization header and NOWHERE else — never a
        // query string, which lands in logs and browser history.
        headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
      },
      timeoutMs,
    );
    if (res === null) return { kind: 'unreachable' };
    if (res.status === 401 || res.status === 403) return { kind: 'bad_key' };
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) return { kind: 'refused', reason: reasonOf(body) };
    return { kind: 'ok', value: take(body) };
  }

  return {
    /** Two reads, joined. A failure of EITHER is a failed desk — a roster with
     *  every code silently marked absent would tell him minting is safe when it
     *  destroys a working rider's code. */
    async liste(): Promise<CoursierAnswer<readonly CoursierRow[]>> {
      const roster = await call('/ops/riders', { method: 'GET' }, (b) => b);
      if (roster.kind !== 'ok') return roster;
      const codes = await call('/ops/rider-codes', { method: 'GET' }, (b) => b);
      if (codes.kind !== 'ok') return codes;
      return { kind: 'ok', value: coursierRows(roster.value, codes.value) };
    },
    registre: () => call('/ops/riders', { method: 'GET' }, (b) => b),
    exclusions: () => call('/ops/riders/exclusions', { method: 'GET' }, exclusionRows),
    exclure: (riderId, supplierId, exclu) =>
      call('/ops/riders/exclusions', { method: 'POST', body: JSON.stringify({ riderId, supplierId, exclu }) }, () => null),
    tableau: () => call('/ops/board', { method: 'GET' }, (b) => b),
    async courses(enRoute): Promise<CoursierAnswer<readonly CourseRow[]>> {
      const board = await (enRoute ?? call('/ops/board', { method: 'GET' }, (b) => b));
      if (board.kind !== 'ok') return board;
      return { kind: 'ok', value: courseRows(board.value) };
    },
    retirerCourse: (orderId, commandId, colisEntier = false) =>
      call(
        '/ops/order/retirer',
        // ONLY the id and the command — the same envelope discipline every
        // act on this desk follows. `colisEntier` rides only when asked for:
        // Séra reads its absence as « this article alone ».
        {
          method: 'POST',
          body: JSON.stringify({ command_id: commandId, orderId, ...(colisEntier ? { colisEntier: true } : {}) }),
        },
        () => null,
      ),
    /** ⚠ `custodyNotBegun` IS HIS ANSWER TO THE QUESTION THE DESK ASKS FIRST
     *  (« Le coursier a-t-il déjà pris le colis chez le vendeur ? »). Séra's take-back
     *  door refuses 428 without it, because a course taken back after the
     *  seal would leave a carried parcel with no road. It is set here, at the
     *  ONE call site the desk reaches only through « Non, reprendre la
     *  course », and never defaulted deeper down — the `retirerCoursier`
     *  discipline below. */
    reprendreCourse: (assignmentId, commandId) =>
      call(
        '/ops/assignment/take-back',
        { method: 'POST', body: JSON.stringify({ command_id: commandId, assignmentId, custodyNotBegun: true }) },
        () => null,
      ),
    coursierAbsent: (orderId, commandId) =>
      call('/ops/course/coursier-absent', { method: 'POST', body: JSON.stringify({ command_id: commandId, orderId }) }, (b) => {
        const ids = b !== null && typeof b === 'object' ? (b as Record<string, unknown>)['orderIds'] : null;
        return { orderIds: Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [] };
      }),
    inscrire: (r) => call('/ops/riders', { method: 'POST', body: JSON.stringify(r) }, () => null),
    donnerCode: (riderId) =>
      call('/ops/rider-code/mint', { method: 'POST', body: JSON.stringify({ riderId }) }, (b) => {
        const code = b !== null && typeof b === 'object' ? (b as Record<string, unknown>)['code'] : null;
        // A 200 that names no code is not a minted code. '' would put an empty
        // card on screen and lose the real one.
        return typeof code === 'string' ? code : '';
      }),
    retirerCode: (riderId) =>
      call('/ops/rider-code/revoke', { method: 'POST', body: JSON.stringify({ riderId }) }, () => null),
    certifier: (riderId) =>
      call('/ops/riders/certify', { method: 'POST', body: JSON.stringify({ riderId, certified: true }) }, () => null),
    voirCode: (riderId) =>
      call('/ops/rider-code/reveal', { method: 'POST', body: JSON.stringify({ riderId }) }, (b) => {
        const code = b !== null && typeof b === 'object' ? (b as Record<string, unknown>)['code'] : null;
        return typeof code === 'string' ? code : '';
      }),
    /** ⚠ `custodyNotBegun` IS THE ANSWER TO A QUESTION HE WAS ASKED. Séra's
     *  roster book is not custody truth (SE-I04) — clearing the board erases
     *  the assignment row while the parcel stays in someone's hands — so the
     *  door refuses 428 unless the bound is asserted. The desk shows the
     *  sentence above « Oui, le retirer »; this field carries his answer. It is
     *  set here, at the ONE call site that is preceded by that question, and
     *  never defaulted deeper down where nobody would have been asked. */
    retirerCoursier: (riderId) =>
      call(
        '/ops/riders/remove',
        { method: 'POST', body: JSON.stringify({ riderId, custodyNotBegun: true }) },
        () => null,
      ),
    reprogrammer: async (orderId, fenetre, commandId) =>
      nomme(
        await call('/ops/reprogrammer', { method: 'POST', body: JSON.stringify({ command_id: commandId, orderId, fenetre }) }, (b) => {
          const taskId = champ(b, 'taskId');
          return typeof taskId === 'string' && taskId !== '' ? { taskId } : null;
        }),
        'reponse_sans_tache',
      ),
    renvoyer: async (orderId, commandId) =>
      nomme(
        await call('/ops/retour/decider', { method: 'POST', body: JSON.stringify({ command_id: commandId, orderId }) }, (b) => {
          const decideAt = champ(b, 'decideAt');
          if (typeof decideAt !== 'string' || decideAt === '') return null;
          const colis = renvoiColisDe(b);
          return colis === null ? { decideAt } : { decideAt, colis };
        }),
        'reponse_sans_decision',
      ),
    autoriserFinDeService: async (riderId, nextOwner, commandId) =>
      nomme(
        await call('/ops/shift/exception', { method: 'POST', body: JSON.stringify({ command_id: commandId, riderId, nextOwner }) }, (b) => {
          const status = champ(b, 'status');
          if (typeof status !== 'string' || status === '') return null;
          const ids = champ(b, 'packageIds');
          return { status, packageIds: Array.isArray(ids) ? ids.filter((p): p is string => typeof p === 'string') : [] };
        }),
        'reponse_sans_statut',
      ),
    debloquer: async (orderId, commandId, lock) =>
      nomme(
        await call(
          '/ops/remise/debloquer',
          { method: 'POST', body: JSON.stringify({ command_id: commandId, orderId, ...(lock !== undefined ? { lock } : {}) }) },
          (b) => {
            const status = champ(b, 'status');
            return status === 'debloque' || status === 'pas_bloque' ? { status } : null;
          },
        ),
        'reponse_sans_statut',
      ),
  };
}

/** A 200 whose answer does not name what was done becomes a refusal by that name. */
function nomme<T>(answer: CoursierAnswer<T | null>, raison: string): CoursierAnswer<T> {
  if (answer.kind !== 'ok') return answer;
  return answer.value === null ? { kind: 'refused', reason: raison } : { kind: 'ok', value: answer.value };
}

/** UNSET ⇒ nothing, never a demo registry. */
export function resolveCoursiersService(cle: string): CoursiersServicePort | null {
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  const trimmed = typeof base === 'string' ? base.trim() : '';
  if (trimmed === '' || cle.trim() === '') return null;
  return httpCoursiersService(trimmed, cle.trim());
}
