import type { Route } from './rendu';

/**
 * ═══ SÉRA'S ALERT BOOK, DOUBLED: the whole book, read in pages ═══
 *
 * The history desk reads Séra's whole alert book — open and seen — at the
 * same door as the open alerts, `GET /ops/alertes`, in pages.
 *
 * ⚠ NOT YET CERTIFIED. Séra builds this door in its batch now; its shape, as
 * the coordinator gave it: `GET /ops/alertes` with a `suite` cursor in the
 * answer, page size 200. Everything else below is THIS double's reading,
 * written so the walks certify it the day the recording lands:
 *   · the whole book is asked with `?tout=1` (the SOS whole-book read's bound);
 *     the next page with `&suite=<the mark>`, the mark sent back as given;
 *   · 200 `{ ok: true, alertes, suite }` while a page follows; the last page
 *     carries no `suite`;
 *   · a seen line is the open line's view with `acknowledgedAt` and
 *     `acknowledgedBy` (the ack answer's own form, `alertes-porte-double.ts`);
 *     an open line has neither;
 *   · newest first (by when it was seen, else since) — the console keeps the
 *     order it is given and relies on none;
 *   · without `tout`, the open lines only, as today; any key but the ops key
 *     → 401 `{ error: 'unauthorized' }`.
 * Every answer it gives at Séra's base is judged by the harness against
 * Séra's recorded forms (`refusDuSubstitut`); until the paged form is
 * recorded, any page carrying a seen line or a `suite` is refused there, by
 * design.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

type Json = Record<string, unknown>;

export const TAILLE_PAGE = 200;

/** An open line, as the book serves it. */
export function ouverte(scenario: string, orderId: string, since: string): Json {
  return { id: `${scenario}:${orderId}`, scenario, orderId, since };
}

/** A seen line: the open view, with when and by whom it was closed. */
export function vue(scenario: string, orderId: string, since: string, acknowledgedAt: string): Json {
  return { ...ouverte(scenario, orderId, since), acknowledgedAt, acknowledgedBy: 'founder' };
}

export interface HistoriqueDouble {
  route: Route;
  /** Every whole-book page asked, by the mark it carried (`null` for the first), whatever key it rode on. */
  readonly pages: (string | null)[];
  /** The mark this double gives for the page starting at `debut` — opaque, with the characters a URL must carry escaped. */
  marque(debut: number): string;
}

export function livreHistorique(cleOps: string, lignes: readonly Json[]): HistoriqueDouble {
  const pages: (string | null)[] = [];
  const quand = (l: Json): number => Date.parse(String(l['acknowledgedAt'] ?? l['since']));
  const livre = [...lignes].sort((a, b) => quand(b) - quand(a));
  const marque = (debut: number): string => `p+${debut}/=`;
  const debutDe = (m: string): number | null => {
    const trouve = /^p\+(\d+)\/=$/.exec(m);
    return trouve === null ? null : Number(trouve[1]);
  };

  const route: Route = (path, body, search, headers) => {
    if (path !== '/ops/alertes' || body !== null) return null;
    const tout = search.get('tout') === '1';
    const s = search.get('suite');
    if (tout) pages.push(s);
    if (headers['authorization'] !== `Bearer ${cleOps}`) return { status: 401, json: { error: 'unauthorized' } };
    if (!tout) {
      return { status: 200, json: { ok: true, alertes: livre.filter((l) => l['acknowledgedAt'] === undefined).reverse() } };
    }
    const debut = s === null ? 0 : debutDe(s);
    if (debut === null) return { status: 400, json: { ok: false, reason: 'malformed' } };
    const fin = debut + TAILLE_PAGE;
    return {
      status: 200,
      json: { ok: true, alertes: livre.slice(debut, fin), ...(fin < livre.length ? { suite: marque(fin) } : {}) },
    };
  };

  return { route, pages, marque };
}
