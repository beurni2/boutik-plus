/**
 * ═══ COLIS-PERDU — the founder declares a parcel lost on the road ═══
 *
 * Sera-Build-Spec §6.5 (canon 3.28.0): only the founder declares it, from his
 * Boutik+ console, and only while a courier is the current custodian; it is
 * final and covers the orders the rider still holds (founder ruling
 * 2026-12-01: an order already delivered or handed back keeps its road), at
 * the amount he types for each of them.
 * Séra closes custody, files the claim and tells Shop+; this port only asks.
 *
 * Another client of the same key-gated Séra door as the SOS strip and
 * « Coursiers »: the same base, the same key (typed in « Coursiers », kept on
 * this browser, cleared on 401), the same time limit.
 *
 * RN-safe: no `@platform/*` runtime import (Metro law). Wire shapes are
 * mirrored locally and read defensively: only Séra's own « declare » or
 * « deja_declare » is ever said as declared; anything this port cannot read
 * is « not known », never success.
 */

import { fetchBorne } from '../reseau';
import { COURSIERS_TIMEOUT_MS } from '../coursiers/service';

/** How an order of a package that is no longer with the rider ended, as Séra's board says it. */
export type Fin = 'livree' | 'retournee' | 'perdue' | 'ailleurs';

/** One live course of which custody places at least one order with its rider. No price. */
export interface ColisEnMain {
  /** The course's order on Séra's board: the `orderId` the door is called with. */
  readonly orderId: string;
  /** The orders of the parcel the rider still holds, each needing its amount. */
  readonly commandes: readonly string[];
  readonly riderId: string;
  /** The name he typed on the roster; the rider id when Séra gave none. */
  readonly nom: string;
  /** Present only on a package part of which already ended: those orders, and how. */
  readonly finies?: readonly { readonly orderId: string; readonly fin: Fin }[];
  /** Articles whose custody Séra's reading does not say yet: the course stays on the desk, said as unknown. */
  readonly inconnues?: readonly string[];
  /** A parcel custody places with the rider while no live course carries it: one order, declared on its own. */
  readonly sansCourse?: true;
}

export type LectureColis =
  | { kind: 'ok'; colis: readonly ColisEnMain[] }
  | { kind: 'unreachable' }
  | { kind: 'bad_key' };

export type ReponseColis =
  | { kind: 'declare' }
  | { kind: 'deja_declare' }
  | { kind: 'no_active_course' }
  /** On a package Séra names the orders no longer with the rider; a course of one order names none. */
  | { kind: 'pas_chez_le_livreur'; orderIds?: readonly string[] }
  | { kind: 'montants_incomplets' }
  | { kind: 'malformed' }
  /** Séra could not finish (custody not reached): part of the parcel may already be declared,
   *  so the same command is sent again, never a new one. */
  | { kind: 'custody' }
  /** Custody refused for a reason of its own: part of the parcel may already be declared. */
  | { kind: 'custody_refuse' }
  | { kind: 'bad_key' }
  /** No answer, or one this port cannot read: nobody knows whether it was declared. */
  | { kind: 'non_su' };

export interface Montant {
  readonly orderId: string;
  readonly amount: number;
}

export interface ColisPerduPort {
  lire(): Promise<LectureColis>;
  declarer(commandId: string, orderId: string, montants: readonly Montant[]): Promise<ReponseColis>;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const texte = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const objet = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const FINS: ReadonlySet<string> = new Set(['livree', 'retournee', 'perdue']);

/**
 * The courses a rider holds, from Séra's board (founder ruling 2026-12-01:
 * what he still holds is declared, order by order). A course is offered when a
 * live assignment names a rider and that rider's manifest reads `coursier` for
 * at least one order it carries: « confiée » alone includes a course accepted
 * while the parcel is still at the stall. How an order of the package ended
 * (`reglement`) is Séra's settled word and wins over a reading last heard
 * before it; an order with a missing or unknown reading and no end holds the
 * whole course back, since no reading is no reading. Séra still decides at its
 * door (`pas_chez_le_livreur`).
 */
export function colisEnMain(body: unknown): readonly ColisEnMain[] | null {
  const board = objet(objet(body)?.['board']);
  if (board === null || !Array.isArray(board['assignments'])) return null;
  const noms = new Map<string, string>();
  if (Array.isArray(board['riders'])) {
    for (const brut of board['riders']) {
      const r = objet(brut);
      const id = texte(r?.['riderId']);
      const nom = texte(r?.['displayName']);
      if (id !== null && nom !== null) noms.set(id, nom);
    }
  }
  const manifestes = objet(board['manifestes']) ?? {};
  const colis = objet(board['colisEnCourse']) ?? {};
  const out: ColisEnMain[] = [];
  for (const brut of board['assignments']) {
    const a = objet(brut);
    const orderId = texte(a?.['orderId']);
    const riderId = texte(a?.['riderId']);
    if (a === null || orderId === null || riderId === null) continue;
    const assignmentId = texte(a['assignmentId']);
    const enCourse = assignmentId === null ? null : objet(colis[assignmentId]);
    const ids = enCourse?.['orderIds'];
    const autres = Array.isArray(ids) ? ids.filter((x): x is string => texte(x) !== null) : [];
    const articles = autres.includes(orderId) ? autres : [orderId, ...autres];
    const reglement = objet(enCourse?.['reglement']) ?? {};
    // No reading for this rider is not « nobody holds a parcel »: each article is unknown.
    const brutes = objet(manifestes[riderId])?.['custodyReadings'];
    const lectures: readonly unknown[] = Array.isArray(brutes) ? brutes : [];
    const lecture = new Map<string, unknown>();
    for (const l of lectures) {
      const o = objet(l);
      const id = texte(o?.['orderId']);
      if (id !== null) lecture.set(id, o!['reading']);
    }
    const commandes: string[] = [];
    const finies: { orderId: string; fin: Fin }[] = [];
    const inconnues: string[] = [];
    for (const id of articles) {
      const regle = reglement[id];
      if (typeof regle === 'string' && FINS.has(regle)) finies.push({ orderId: id, fin: regle as Fin });
      else if (lecture.get(id) === 'coursier') commandes.push(id);
      else if (lecture.get(id) === 'ailleurs') finies.push({ orderId: id, fin: 'ailleurs' });
      // One article whose custody is not read yet never drops its course.
      else inconnues.push(id);
    }
    if (commandes.length === 0 && inconnues.length === 0) continue;
    out.push({
      orderId, commandes, riderId, nom: noms.get(riderId) ?? riderId,
      ...(finies.length > 0 ? { finies } : {}),
      ...(inconnues.length > 0 ? { inconnues } : {}),
    });
  }
  // Séra lists apart each parcel custody still places with a rider while no
  // live course carries it; its door declares it for that one order
  // (recorded by Séra's suite, canon 3.39.0). The field is left out when empty.
  const sansCourse = board['colisSansCourse'];
  for (const brut of Array.isArray(sansCourse) ? sansCourse : []) {
    const r = objet(brut);
    const orderId = texte(r?.['orderId']);
    const riderId = texte(r?.['riderId']);
    if (orderId === null || riderId === null) continue;
    out.push({ orderId, commandes: [orderId], riderId, nom: noms.get(riderId) ?? riderId, sansCourse: true });
  }
  return out.sort((x, y) => (x.orderId < y.orderId ? -1 : 1));
}

const REFUS: Readonly<Record<string, ReponseColis>> = {
  no_active_course: { kind: 'no_active_course' },
  pas_chez_le_livreur: { kind: 'pas_chez_le_livreur' },
  montants_incomplets: { kind: 'montants_incomplets' },
  malformed: { kind: 'malformed' },
  custody_non_relie: { kind: 'custody' },
  custody_unreachable: { kind: 'custody' },
  custody_refused: { kind: 'custody_refuse' },
};

/** Each refusal belongs to one status: a reason under another status is not Séra's word. */
const STATUT_DU_REFUS: Readonly<Record<string, number>> = {
  no_active_course: 409,
  pas_chez_le_livreur: 409,
  montants_incomplets: 400,
  malformed: 400,
  custody_non_relie: 503,
  custody_unreachable: 503,
  custody_refused: 409,
};

export function httpColisPerdu(
  base: string,
  cle: string,
  fetchFn: FetchFn = globalThis.fetch,
  timeoutMs: number = COURSIERS_TIMEOUT_MS,
): ColisPerduPort {
  const root = base.replace(/\/+$/, '');

  async function call(path: string, init: RequestInit): Promise<{ status: number; body: unknown } | null> {
    try {
      // The key rides the Authorization header and nowhere else.
      const res = await fetchBorne(`${root}${path}`, { ...init, headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' } }, timeoutMs, fetchFn);
      return { status: res.status, body: await res.json().catch(() => undefined) };
    } catch {
      return null;
    }
  }

  return {
    async lire() {
      const r = await call('/ops/board', { method: 'GET' });
      if (r === null) return { kind: 'unreachable' };
      if (r.status === 401 || r.status === 403) return { kind: 'bad_key' };
      const colis = r.status === 200 ? colisEnMain(r.body) : null;
      return colis === null ? { kind: 'unreachable' } : { kind: 'ok', colis };
    },

    async declarer(commandId, orderId, montants) {
      const r = await call('/ops/colis/perdu', {
        method: 'POST',
        body: JSON.stringify({ command_id: commandId, orderId, montants: montants.map((m) => ({ orderId: m.orderId, amount: m.amount })) }),
      });
      if (r === null) return { kind: 'non_su' };
      if (r.status === 401 || r.status === 403) return { kind: 'bad_key' };
      const body = objet(r.body);
      if (r.status === 200) {
        if (body?.['ok'] !== true) return { kind: 'non_su' };
        if (body['status'] === 'declare') return { kind: 'declare' };
        if (body['status'] === 'deja_declare') return { kind: 'deja_declare' };
        return { kind: 'non_su' };
      }
      const reason = texte(body?.['reason']);
      if (reason === null || STATUT_DU_REFUS[reason] !== r.status) return { kind: 'non_su' };
      if (reason === 'pas_chez_le_livreur') {
        // The orders Séra names, when it names them as a list of ids; anything else names none.
        const ids = body?.['orderIds'];
        const noms = Array.isArray(ids) ? ids.map(texte) : [];
        if (noms.length > 0 && noms.every((x) => x !== null)) return { kind: 'pas_chez_le_livreur', orderIds: noms as string[] };
      }
      return REFUS[reason]!;
    },
  };
}

/** UNSET ⇒ nothing, never a demo desk. */
export function resolveColisPerdu(cle: string): ColisPerduPort | null {
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  const trimmed = typeof base === 'string' ? base.trim() : '';
  if (trimmed === '' || cle.trim() === '') return null;
  return httpColisPerdu(trimmed, cle.trim());
}
