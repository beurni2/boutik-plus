/**
 * ═══ ALERTES DÉJÀ VUES — the alerts Séra holds as seen, read page by page ═══
 *
 * Séra keeps every alert the founder closed, with when (`acknowledgedAt`).
 * This port reads its whole alert book in pages at the same key-gated door
 * as the open alerts (`GET /ops/alertes`), and keeps only the alerts already
 * seen: an alert still open is the section above's to show.
 *
 * THE WIRE, in one place (`cheminPage`): the whole book is asked with
 * `?tout=1`, the SOS whole-book read's own bound; a page that is not the last
 * names the next in `suite`, sent back as `&suite=`; Séra pages at 200. The
 * order is Séra's, kept as it comes.
 *
 * Loaded with the history desk only, after the console opens. Read
 * defensively: an entry this console cannot read is said as unread, never
 * dropped in silence, and a `suite` it cannot read makes the page unread —
 * a history cut short must not look like the end of it.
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
  lirePage(suite: string | null): Promise<HistoriqueLecture>;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export function cheminPage(suite: string | null): string {
  return suite === null ? '/ops/alertes?tout=1' : `/ops/alertes?tout=1&suite=${encodeURIComponent(suite)}`;
}

const texte = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** The seen alerts of one page, the next page's mark, and whether a seen entry was skipped; null when the answer is not a page. */
function pageDe(body: unknown): { vues: AlerteVue[]; suite: string | null; entreesIllisibles: boolean } | null {
  if (body === null || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const liste = b['alertes'];
  if (!Array.isArray(liste)) return null;
  const brute = b['suite'];
  if (brute !== undefined && brute !== null && texte(brute) === null) return null;
  const vues: AlerteVue[] = [];
  let entreesIllisibles = false;
  for (const entree of liste) {
    const vueA = entree !== null && typeof entree === 'object' ? (entree as Record<string, unknown>)['acknowledgedAt'] : undefined;
    // Still open: not history.
    if (entree !== null && typeof entree === 'object' && (vueA === undefined || vueA === null)) continue;
    const a = alerteDe(entree);
    const quand = texte(vueA);
    if (a === null || quand === null) {
      entreesIllisibles = true;
      continue;
    }
    vues.push({ ...a, vueA: quand });
  }
  return { vues, suite: texte(brute), entreesIllisibles };
}

export function httpHistoriqueService(base: string, cle: string, fetchFn?: FetchFn, timeoutMs?: number): HistoriqueServicePort {
  return {
    async lirePage(suite) {
      const r = await appelSera(base, cle, cheminPage(suite), { method: 'GET' }, fetchFn, timeoutMs);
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
