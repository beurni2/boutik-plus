/**
 * ═══ ALERTES DÉJÀ VUES — the alerts Séra holds as seen, read page by page ═══
 *
 * Séra keeps every alert the founder closed, with when (`acknowledgedAt`).
 * This port reads its whole alert book in pages at the same key-gated door
 * as the open alerts (`GET /ops/alertes`), and keeps only the alerts already
 * seen: an alert still open is the section above's to show.
 *
 * THE WIRE, in one place (`cheminPage`): the whole book is asked with
 * `?tout=1`; the next page with `&apres=<the page's suite>`, sent back exactly
 * as given. Every page names `suite`: the next mark while pages follow, `null`
 * on the last. Séra pages in its own storage order, not by time, so the
 * newest-first order the desk shows is made here (`plusRecentesDAbord`), once
 * the whole book is read.
 *
 * Loaded with the history desk only, after the console opens. Read
 * defensively: an entry this console cannot read is said as unread, never
 * dropped in silence. An answer that does not name `suite` comes from a Séra
 * that ignores `?tout` and answers the open list; it is unread, never taken
 * for the end of the book.
 */

import { alerteDe, appelSera, type AlerteOuverte } from './service';

export interface AlerteVue extends AlerteOuverte {
  /** When he closed it, on Séra's clock. */
  readonly vueA: string;
}

export type HistoriqueLecture =
  | { kind: 'ok'; vues: readonly AlerteVue[]; suite: string | null; entreesIllisibles: boolean }
  | { kind: 'unreachable' }
  | { kind: 'bad_key' }
  | { kind: 'refused'; reason: string };

export interface HistoriqueServicePort {
  /** One page: the first with `null`, the next with the `suite` the last one named. */
  lirePage(apres: string | null): Promise<HistoriqueLecture>;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export function cheminPage(apres: string | null): string {
  return apres === null ? '/ops/alertes?tout=1' : `/ops/alertes?tout=1&apres=${encodeURIComponent(apres)}`;
}

/** The seen alerts of one page, the next page's mark, and whether a seen entry was skipped; null when the answer is not a page. */
function pageDe(body: unknown): { vues: AlerteVue[]; suite: string | null; entreesIllisibles: boolean } | null {
  if (body === null || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const liste = b['alertes'];
  if (!Array.isArray(liste)) return null;
  const suite = b['suite'];
  if (suite !== null && (typeof suite !== 'string' || suite === '')) return null;
  const vues: AlerteVue[] = [];
  let entreesIllisibles = false;
  for (const entree of liste) {
    // Still open: Séra writes no `acknowledgedAt` at all on it.
    if (entree !== null && typeof entree === 'object' && !('acknowledgedAt' in entree)) continue;
    const a = alerteDe(entree);
    const vueA = (entree as Record<string, unknown> | null)?.['acknowledgedAt'];
    if (a === null || typeof vueA !== 'string' || Number.isNaN(Date.parse(vueA))) {
      entreesIllisibles = true;
      continue;
    }
    vues.push({ ...a, vueA });
  }
  return { vues, suite, entreesIllisibles };
}

/** Newest seen first; two seen at the same moment by id, so the order never depends on Séra's pages. */
export function plusRecentesDAbord(vues: readonly AlerteVue[]): AlerteVue[] {
  return [...vues].sort((a, b) => Date.parse(b.vueA) - Date.parse(a.vueA) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function httpHistoriqueService(base: string, cle: string, fetchFn?: FetchFn, timeoutMs?: number): HistoriqueServicePort {
  return {
    async lirePage(apres) {
      const r = await appelSera(base, cle, cheminPage(apres), { method: 'GET' }, fetchFn, timeoutMs);
      if (r.kind !== 'ok') return r;
      const page = pageDe(r.body);
      return page === null ? { kind: 'refused', reason: 'unreadable' } : { kind: 'ok', ...page };
    },
  };
}

/** UNSET ⇒ nothing, never a demo history. */
export function resolveHistoriqueService(cle: string): HistoriqueServicePort | null {
  const base = process.env.EXPO_PUBLIC_SERA_LOGISTICS_BASE;
  const trimmed = typeof base === 'string' ? base.trim() : '';
  if (trimmed === '' || cle.trim() === '') return null;
  return httpHistoriqueService(trimmed, cle.trim());
}
