/**
 * ═══ ALERTES — Séra's open problems, read where the founder is looking ═══
 *
 * Séra raises an alert for the founder when a ready parcel waits past its
 * hour with no course, when a parcel's custody file does not vouch for
 * itself, and when proof of delivery waits with no decision (Execution
 * Contract §6). It also tells him when a buyer paid at the door and the
 * parcel will still not be hers: she changed her mind after paying, or her
 * payment was confirmed once the parcel would no longer be delivered. And it
 * tells him when a message it sends Shop+ about a parcel (delivered, refused,
 * on its way, lost) has not got through, and when five refused tries locked
 * the pickup check, the buyer's code or the return handover. It
 * keeps each open until he closes it (`GET /ops/alertes`,
 * `POST /ops/alertes/ack` with `{ id, by }`), and nothing in this console
 * asked for either.
 *
 * This port is another client of the Coursiers zone's key-gated door: the
 * same base, the same key (his, typed in « Coursiers », kept on this browser
 * only, cleared on 401), the same time limit. No authority moves here: Séra
 * decides what is open and what counts as closed.
 *
 * RN-safe: no `@platform/*` runtime import (Metro law). Wire shapes are
 * mirrored locally and read defensively: an answer this port cannot read is
 * said as unread, never as « no alert ».
 */

import { fetchBorne } from '../reseau';
import { COURSIERS_TIMEOUT_MS } from '../coursiers/service';

/** Ruled 2026-11-28: once a minute while Opérations is on screen, as the
 *  page itself says (« chaque minute »). */
export const ALERTES_RELECTURE_MS = 60_000;

/** Who closed it, as Séra records it (`acknowledgedBy`). */
export const ALERTES_PAR = 'founder';

export type AlerteScenario =
  | 'ready_package_no_task'
  | 'impossible_custody'
  | 'evidence_not_validated_aging'
  | 'door_paid_then_refused'
  | 'door_paid_but_course_refused'
  | 'message_not_delivered'
  | 'producer_actor_mismatch'
  | 'order_cancelled_after_seal'
  | 'pickup_check_locked'
  | 'drop_code_locked'
  | 'return_handover_locked';

/** What Séra's message to Shop+ says, for `message_not_delivered`: the four words Séra sends, read strictly. */
export type AlerteMessage = 'livraison' | 'refus' | 'transit' | 'perdu';
const MESSAGES: readonly string[] = ['livraison', 'refus', 'transit', 'perdu'];

export interface AlerteOuverte {
  readonly id: string;
  readonly scenario: AlerteScenario;
  readonly orderId: string;
  /** Every order of the parcel when it carries several; null for one order. */
  readonly orderIds: readonly string[] | null;
  /** Since when, on Séra's clock. */
  readonly depuis: string;
  /** impossible_custody only: which of the six ways the file fails. */
  readonly detail: string | null;
  /** message_not_delivered only, and only one of the four words: what the message says. */
  readonly message?: AlerteMessage;
}

export type AlertesLecture =
  /** `entreesIllisibles`: Séra's list held an entry this port could not read, so « nothing shown » is not « nothing open ». */
  | { kind: 'ok'; alertes: readonly AlerteOuverte[]; entreesIllisibles: boolean }
  | { kind: 'unreachable' }
  | { kind: 'bad_key' }
  | { kind: 'refused'; reason: string };

export type AlerteVu =
  | { kind: 'vu' }
  | { kind: 'unreachable' }
  | { kind: 'bad_key' }
  | { kind: 'refused'; reason: string };

export interface AlertesServicePort {
  lire(): Promise<AlertesLecture>;
  marquerVu(id: string): Promise<AlerteVu>;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
/** One answer at Séra's alert door, before any reading of its body. */
export type ReponseSera = { kind: 'ok'; body: unknown } | { kind: 'unreachable' } | { kind: 'bad_key' } | { kind: 'refused'; reason: string };

const SCENARIOS: readonly string[] = [
  'ready_package_no_task',
  'impossible_custody',
  'evidence_not_validated_aging',
  'door_paid_then_refused',
  'door_paid_but_course_refused',
  'message_not_delivered',
  'producer_actor_mismatch',
  'order_cancelled_after_seal',
  // Five refused tries locked a code (recorded by Séra's suite, canon 3.39.0).
  'pickup_check_locked',
  'drop_code_locked',
  'return_handover_locked',
];
const texte = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

function reasonOf(body: unknown): string {
  if (body === null || typeof body !== 'object') return 'unknown';
  return texte((body as Record<string, unknown>)['reason']) ?? 'unknown';
}

/** One entry of Séra's list as this console reads it; null when it cannot be read. */
export function alerteDe(brut: unknown): AlerteOuverte | null {
  if (brut === null || typeof brut !== 'object') return null;
  const a = brut as Record<string, unknown>;
  const id = texte(a['id']);
  const orderId = texte(a['orderId']);
  const scenario = a['scenario'];
  if (id === null || orderId === null || typeof scenario !== 'string' || !SCENARIOS.includes(scenario)) return null;
  const ids = Array.isArray(a['orderIds']) ? a['orderIds'].filter((o): o is string => texte(o) !== null) : [];
  const message = a['message'];
  return {
    id,
    scenario: scenario as AlerteScenario,
    orderId,
    orderIds: ids.length > 1 ? ids : null,
    depuis: texte(a['since']) ?? '',
    detail: texte(a['detail']),
    // Any other word keeps the alert, with no line about what it says.
    ...(scenario === 'message_not_delivered' && typeof message === 'string' && MESSAGES.includes(message)
      ? { message: message as AlerteMessage }
      : {}),
  };
}

/** The open alerts in Séra's order (oldest first), and whether any entry was skipped; null when the answer is not the list. */
function alertesDe(body: unknown): { alertes: AlerteOuverte[]; entreesIllisibles: boolean } | null {
  const liste = body !== null && typeof body === 'object' ? (body as Record<string, unknown>)['alertes'] : undefined;
  if (!Array.isArray(liste)) return null;
  const alertes: AlerteOuverte[] = [];
  for (const brut of liste) {
    const a = alerteDe(brut);
    if (a !== null) alertes.push(a);
  }
  return { alertes, entreesIllisibles: alertes.length < liste.length };
}

/**
 * One ask at Séra's key-gated door: the key rides the Authorization header
 * and nowhere else, within the Coursiers zone's time limit. 401/403 is a
 * refused key; any other refusal keeps Séra's reason word.
 */
export async function appelSera(
  base: string,
  cle: string,
  path: string,
  init: RequestInit,
  fetchFn: FetchFn = globalThis.fetch,
  timeoutMs: number = COURSIERS_TIMEOUT_MS,
): Promise<ReponseSera> {
  let res: Response;
  try {
    res = await fetchBorne(`${base.replace(/\/+$/, '')}${path}`, { ...init, headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' } }, timeoutMs, fetchFn);
  } catch {
    return { kind: 'unreachable' };
  }
  if (res.status === 401 || res.status === 403) return { kind: 'bad_key' };
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) return { kind: 'refused', reason: reasonOf(body) };
  return { kind: 'ok', body };
}

export function httpAlertesService(
  base: string,
  cle: string,
  fetchFn: FetchFn = globalThis.fetch,
  timeoutMs: number = COURSIERS_TIMEOUT_MS,
): AlertesServicePort {
  const call = (path: string, init: RequestInit): Promise<ReponseSera> => appelSera(base, cle, path, init, fetchFn, timeoutMs);

  return {
    async lire() {
      const r = await call('/ops/alertes', { method: 'GET' });
      if (r.kind !== 'ok') return r;
      const lu = alertesDe(r.body);
      return lu === null ? { kind: 'refused', reason: 'unreadable' } : { kind: 'ok', ...lu };
    },

    async marquerVu(id) {
      const r = await call('/ops/alertes/ack', { method: 'POST', body: JSON.stringify({ id, by: ALERTES_PAR }) });
      if (r.kind !== 'ok') return r;
      // Only Séra's own « closed » counts: its 200 carries the alert with who
      // closed it, and a second close answers the first one unchanged.
      const alerte = r.body !== null && typeof r.body === 'object' ? (r.body as Record<string, unknown>)['alerte'] : undefined;
      const par = alerte !== null && typeof alerte === 'object' ? texte((alerte as Record<string, unknown>)['acknowledgedBy']) : null;
      return (r.body as Record<string, unknown> | null)?.['ok'] === true && par !== null ? { kind: 'vu' } : { kind: 'refused', reason: 'unknown' };
    },
  };
}

/** UNSET ⇒ nothing, never a demo desk. */
export function resolveAlertesService(cle: string): AlertesServicePort | null {
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  const trimmed = typeof base === 'string' ? base.trim() : '';
  if (trimmed === '' || cle.trim() === '') return null;
  return httpAlertesService(trimmed, cle.trim());
}
