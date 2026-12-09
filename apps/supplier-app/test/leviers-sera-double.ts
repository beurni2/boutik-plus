import type { Route } from './rendu';

/**
 * ═══ SÉRA'S BOARD AND ITS FOUR RESCUE DOORS, AS ONE BOOK ═══
 *
 * The founder's riders desk reads Séra's board and calls four of Séra's doors
 * with his Séra key: unlock a locked code (`/ops/remise/debloquer`), fix the
 * next passage (`/ops/reprogrammer`), send a parcel home
 * (`/ops/retour/decider`), let a rider end his shift with a parcel
 * (`/ops/shift/exception`). This book holds what Séra holds — the locked
 * codes, the courses waiting for a passage, the courses on their second
 * passage, what each rider carries and the shift ends already allowed — and
 * changes it when a door says yes, so a walk asks the BOOK what happened,
 * never only the screen.
 *
 * Every answer is one of the forms Séra's own suite recorded (canon 3.39.0,
 * `@platform/recorded-answers`), and the walk's harness judges each one at
 * Séra's base: a stand-in kinder than the real door fails the walk. The
 * recording's bound stays: it proves no answer here is one Séra never gives,
 * not that Séra would pick the same answer for the same request.
 *
 * ⚠ FOUR FORMS HERE ARE NEWER THAN THE CANON AS INSTALLED, taken from Séra's
 * record run of batch 25 and refused by the harness until that recording is
 * in the canon: the send-home of a cancelled order's sealed parcel as 200
 * `outcome: null` alone, and the same with a bag's `renvoyes`/`termines`;
 * and the two custody answers `refuser` can give — 409 `custody_refused`
 * with its `detail`, 503 `custody_non_relie`. Séra takes that road only when the
 * course is not on the desk for a missed delivery: such a course keeps
 * today's road and its outcome, here as there.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

export type Verrou = 'pickup_check' | 'return_handover';

export interface Bloque {
  readonly assignmentId: string;
  readonly riderId: string;
  readonly orderIds: readonly string[];
  readonly depuis: string;
  /** Absent: the buyer's code. */
  readonly verrou?: Verrou;
}

export interface APasser {
  readonly assignmentId: string;
  readonly orderId: string;
  readonly riderId: string;
  readonly taskId: string;
  readonly reasonCode: string;
  readonly recordedAt: string;
  readonly retourSeul?: boolean;
}

export interface EnDeuxieme {
  readonly assignmentId: string;
  readonly orderId: string;
  readonly riderId: string;
  readonly taskId: string;
  readonly passage: number;
  readonly window: { readonly start: string; readonly end: string };
}

type Json = Record<string, unknown>;
type Reponse = { status: number; json: Json };
export type Porte = 'debloquer' | 'reprogrammer' | 'renvoyer' | 'fin';

/** A cancelled order whose sealed parcel a rider still carries: Séra sends it home on the founder's word, with no outcome. */
export interface Annulee {
  readonly orderId: string;
  /** A bag: what goes home, and what had already ended. Absent: one parcel. */
  readonly colis?: { readonly renvoyes: readonly string[]; readonly termines: readonly { readonly orderId: string; readonly fin: string }[] };
}

const CHEMINS: Readonly<Record<Porte, string>> = {
  debloquer: '/ops/remise/debloquer',
  reprogrammer: '/ops/reprogrammer',
  renvoyer: '/ops/retour/decider',
  fin: '/ops/shift/exception',
};

export const rider = (riderId: string, displayName: string, at: string): Json => ({
  assignable: false,
  certified: true,
  displayName,
  phoneAlias: `alias-${riderId}`,
  privacyAck: { ackAt: at, noticeVersion: 'privacy-notice.v1' },
  riderId,
  shift: { confirmedBy: 'server', startedAt: at, status: 'on_shift' },
});

export interface LivreLeviers {
  readonly routes: Route[];
  /** Every call to one of the four doors, in order, with the key it rode on. */
  readonly appels: { porte: Porte; body: Json; auth: string | undefined }[];
  /** How many times the board was read. */
  lectures(): number;
  /** The codes still locked, as the book holds them. */
  bloques(): readonly Bloque[];
  /** The courses still waiting for a passage. */
  aPasser(): readonly APasser[];
  /** The courses on their next passage. */
  enDeuxieme(): readonly EnDeuxieme[];
  /** The orders whose way home was decided. */
  renvoyes(): readonly string[];
  /** The shift ends allowed, by rider. */
  finsAutorisees(): Readonly<Record<string, Json>>;
  /** The next call to this door is refused with this recorded refusal, once (401: the refused key); `detail` rides when the form carries one. */
  refuser(porte: Porte, status: number, reason: string, detail?: string): void;
  /** The next call to this door is lost on the way, before Séra's book sees it: the fetch rejects, as a lost network does. */
  couper(porte: Porte): void;
}

export function livreLeviers(init: {
  readonly cle: string;
  readonly at: string;
  readonly riders: readonly Json[];
  readonly bloques?: readonly Bloque[];
  readonly aPasser?: readonly APasser[];
  readonly enDeuxieme?: readonly EnDeuxieme[];
  readonly annulees?: readonly Annulee[];
  /** What custody places with each rider, by rider id. */
  readonly inventaires?: Readonly<Record<string, readonly string[]>>;
}): LivreLeviers {
  let bloques = [...(init.bloques ?? [])];
  let aPasser = [...(init.aPasser ?? [])];
  let enDeuxieme = [...(init.enDeuxieme ?? [])];
  let annulees = [...(init.annulees ?? [])];
  const inventaires = { ...(init.inventaires ?? {}) };
  const fins: Record<string, Json> = {};
  const renvoyes: string[] = [];
  const appels: LivreLeviers['appels'] = [];
  const refus = new Map<Porte, Reponse>();
  const coupes = new Set<Porte>();
  // Séra answers a command id it already settled with its first answer again.
  const rejoues = new Map<string, Reponse>();
  let lectures = 0;

  const manifeste = (riderId: string, inventaire: readonly string[]): Json => ({
    currentStop: null,
    custodyInventory: [...inventaire],
    custodyReadings: inventaire.map((orderId) => ({ asOf: init.at, orderId, reading: 'coursier' })),
    id: `man-${riderId}`,
    orderedStops: [],
    riderId,
    status: 'active',
    stops: [],
    version: 1,
  });

  const planche = (): Json => {
    const clientes = bloques.filter((b) => b.verrou === undefined);
    const autres = bloques.filter((b) => b.verrou !== undefined);
    const ligne = (b: Bloque): Json => ({ assignmentId: b.assignmentId, depuis: b.depuis, orderIds: [...b.orderIds], riderId: b.riderId });
    return {
      ok: true,
      board: {
        queued: [],
        riders: [...init.riders],
        assignments: [],
        aReprogrammer: aPasser.map((a) => ({
          assignmentId: a.assignmentId, orderId: a.orderId, reasonCode: a.reasonCode, recordedAt: a.recordedAt, riderId: a.riderId, taskId: a.taskId,
          ...(a.retourSeul === true ? { retourSeul: true } : {}),
        })),
        enDeuxiemePassage: enDeuxieme.map((d) => ({ ...d, window: { ...d.window } })),
        manifestes: Object.fromEntries(Object.entries(inventaires).map(([r, inv]) => [r, manifeste(r, inv)])),
        finDeService: { ...fins },
        colisEnCourse: {},
        // Séra leaves each list out when it is empty.
        ...(clientes.length > 0 ? { codesBloques: clientes.map(ligne) } : {}),
        ...(autres.length > 0 ? { verrousBloques: autres.map((b) => ({ ...ligne(b), verrou: b.verrou })) } : {}),
      },
    };
  };

  const texte = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

  const debloquer = (body: Json): Reponse => {
    if (!texte(body['command_id']) || !texte(body['orderId'])) return { status: 400, json: { ok: false, reason: 'malformed' } };
    const lock = body['lock'];
    const i = bloques.findIndex((b) => b.orderIds.includes(body['orderId'] as string) && b.verrou === lock);
    if (i < 0) return { status: 200, json: { ok: true, status: 'pas_bloque' } };
    bloques = bloques.filter((_, j) => j !== i);
    return { status: 200, json: { ok: true, status: 'debloque' } };
  };

  const reprogrammer = (body: Json): Reponse => {
    const f = body['fenetre'] as Json | undefined;
    if (!texte(body['command_id']) || !texte(body['orderId']) || !texte(f?.['start']) || !texte(f?.['end'])) {
      return { status: 400, json: { ok: false, reason: 'malformed' } };
    }
    const a = aPasser.find((x) => x.orderId === body['orderId']);
    if (a === undefined) return { status: 409, json: { ok: false, reason: 'no_active_course' } };
    const window = { start: f['start'] as string, end: f['end'] as string };
    const taskId = `${a.taskId}-p2`;
    aPasser = aPasser.filter((x) => x !== a);
    enDeuxieme = [...enDeuxieme, { assignmentId: a.assignmentId, orderId: a.orderId, riderId: a.riderId, taskId, passage: 2, window }];
    return { status: 200, json: { ok: true, duplicate: false, passage: 2, priorTaskIds: [a.taskId], taskId, fenetre: window } };
  };

  const renvoyer = (body: Json): Reponse => {
    if (!texte(body['command_id']) || !texte(body['orderId'])) return { status: 400, json: { ok: false, reason: 'malformed' } };
    const orderId = body['orderId'] as string;
    const a = aPasser.find((x) => x.orderId === orderId);
    const d = enDeuxieme.find((x) => x.orderId === orderId);
    const c = annulees.find((x) => x.orderId === orderId);
    if (a === undefined && d === undefined && c !== undefined) {
      annulees = annulees.filter((x) => x !== c);
      renvoyes.push(orderId);
      return {
        status: 200,
        json: {
          ok: true,
          status: 'retour_decide',
          decideAt: init.at,
          outcome: null,
          ...(c.colis !== undefined ? { renvoyes: [...c.colis.renvoyes], termines: c.colis.termines.map((x) => ({ ...x })) } : {}),
        },
      };
    }
    if (a === undefined && d === undefined) return { status: 409, json: { ok: false, reason: 'no_active_course' } };
    aPasser = aPasser.filter((x) => x.orderId !== orderId);
    enDeuxieme = enDeuxieme.filter((x) => x.orderId !== orderId);
    renvoyes.push(orderId);
    return {
      status: 200,
      json: {
        ok: true,
        status: 'retour_decide',
        decideAt: init.at,
        outcome: {
          attempt: { at: init.at, number: d === undefined ? 1 : 2 },
          family: 'reschedule',
          faultClass: 'non_escalating',
          humanReasonRef: 'reason.honest_absence',
          orderId,
          reasonCode: a?.reasonCode ?? 'honest_absence',
          taskId: (a ?? d)!.taskId,
        },
      },
    };
  };

  const fin = (body: Json): Reponse => {
    const n = body['nextOwner'] as Json | undefined;
    const kind = n?.['kind'];
    if (!texte(body['command_id']) || !texte(body['riderId']) || (kind !== 'return_to_hub_task' && kind !== 'reassignment') || !texte(n?.['ref'])) {
      return { status: 400, json: { ok: false, reason: 'malformed' } };
    }
    const riderId = body['riderId'] as string;
    if (!init.riders.some((r) => r['riderId'] === riderId)) return { status: 404, json: { ok: false, reason: 'unknown_rider' } };
    const inventaire = inventaires[riderId] ?? [];
    if (inventaire.length === 0) return { status: 409, json: { ok: false, reason: 'rider_not_carrying' } };
    const nextOwner = { kind, ref: n['ref'] as string };
    fins[riderId] = { at: init.at, dispatcherAckId: body['command_id'], dispatcherId: 'founder', nextOwner, packageIds: [...inventaire] };
    return { status: 200, json: { ok: true, status: 'autorisee', at: init.at, nextOwner, packageIds: [...inventaire] } };
  };

  const actes: Readonly<Record<Porte, (b: Json) => Reponse>> = { debloquer, reprogrammer, renvoyer, fin };

  const routes: Route[] = [
    (path, _b, _s, headers) => {
      if (path !== '/ops/riders' && path !== '/ops/rider-codes' && path !== '/ops/board') return null;
      if (headers['authorization'] !== `Bearer ${init.cle}`) return { status: 401, json: { error: 'unauthorized' } };
      if (path === '/ops/riders') return { status: 200, json: { ok: true, riders: [...init.riders] } };
      if (path === '/ops/rider-codes') return { status: 200, json: { ok: true, codes: [] } };
      lectures += 1;
      return { status: 200, json: planche() };
    },
    (path, body, _s, headers) => {
      const porte = (Object.keys(CHEMINS) as Porte[]).find((p) => CHEMINS[p] === path);
      if (porte === undefined) return null;
      if (coupes.has(porte)) {
        coupes.delete(porte);
        throw new TypeError('Failed to fetch');
      }
      const corps = body ?? {};
      appels.push({ porte, body: corps, auth: headers['authorization'] });
      if (headers['authorization'] !== `Bearer ${init.cle}`) return { status: 401, json: { error: 'unauthorized' } };
      const prevu = refus.get(porte);
      if (prevu !== undefined) {
        refus.delete(porte);
        return prevu;
      }
      const id = corps['command_id'];
      const deja = typeof id === 'string' ? rejoues.get(`${porte}:${id}`) : undefined;
      if (deja !== undefined) return deja;
      const r = actes[porte](corps);
      if (typeof id === 'string' && r.status === 200) rejoues.set(`${porte}:${id}`, r);
      return r;
    },
  ];

  return {
    routes,
    appels,
    lectures: () => lectures,
    bloques: () => bloques,
    aPasser: () => aPasser,
    enDeuxieme: () => enDeuxieme,
    renvoyes: () => renvoyes,
    finsAutorisees: () => fins,
    refuser: (porte, status, reason, detail) => {
      refus.set(porte, { status, json: status === 401 ? { error: 'unauthorized' } : { ok: false, reason, ...(detail !== undefined ? { detail } : {}) } });
    },
    couper: (porte) => {
      coupes.add(porte);
    },
  };
}
