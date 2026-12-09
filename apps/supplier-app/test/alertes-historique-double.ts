import type { Route } from './rendu';

/**
 * ═══ SÉRA'S ALERT BOOK, DOUBLED: the whole book, read in pages ═══
 *
 * The history desk reads Séra's whole alert book — open and seen — at the
 * same door as the open alerts, `GET /ops/alertes`, in pages.
 *
 * ⚠ NOT YET CERTIFIED. The shape below is Séra's door as the coordinator read
 * it in Séra's own batch; the recording it is certified against is added at
 * integration, and until then every answer here carrying a seen line or a
 * `suite` is refused by the harness (`refusDuSubstitut`), by design:
 *   · the whole book is `?tout=1`; the next page `&apres=<the last suite>`;
 *   · 200 `{ ok: true, alertes, suite }`: `suite` a string while pages
 *     follow, `null` on the last page — always present;
 *   · pages of 200 in STORAGE order, by key: first the ready-parcel closes
 *     (`alerte-ack:v1:`), then custody's alerts, open or closed
 *     (`alerte:v1:`) — never by time. An open ready-parcel alert is not
 *     stored, so it is not in the whole book;
 *   · a closed line is the open view with `acknowledgedAt` and
 *     `acknowledgedBy`; an open line has no `acknowledgedAt` at all;
 *   · an `apres` that is not a kept line's key → 400
 *     `{ ok: false, reason: 'malformed', field: 'apres' }`;
 *   · without `tout`, the open lines only, oldest `since` first, ties by id,
 *     as today — and that is all an older Séra answers, `tout` or not
 *     (`ancienSera`), with no `suite`;
 *   · any key but the ops key → 401 `{ error: 'unauthorized' }`.
 * THIS double's reading, beyond what was given: a line's key is its prefix
 * then its id, and `suite` is the key of the page's last line. The console
 * treats the mark as opaque and sends it back as given.
 *
 * A safety bound, not Séra's: past 40 whole-book asks in one walk it answers
 * 503, so a reader that never ends fails its walk instead of hanging it.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

type Json = Record<string, unknown>;

export const TAILLE_PAGE = 200;
const ASKS_MAX = 40;

/** An open line, as the book serves it. */
export function ouverte(scenario: string, orderId: string, since: string): Json {
  return { id: `${scenario}:${orderId}`, scenario, orderId, since };
}

/** A seen line: the open view, with when and by whom it was closed. */
export function vue(scenario: string, orderId: string, since: string, acknowledgedAt: string): Json {
  return { ...ouverte(scenario, orderId, since), acknowledgedAt, acknowledgedBy: 'founder' };
}

const estOuverte = (l: Json): boolean => !('acknowledgedAt' in l);
const cleDe = (l: Json): string => `${l['scenario'] === 'ready_package_no_task' ? 'alerte-ack:v1:' : 'alerte:v1:'}${String(l['id'])}`;

export interface HistoriqueDouble {
  route: Route;
  /** Every whole-book page asked, by the `apres` it carried (`null` for the first), whatever key it rode on. */
  readonly pages: (string | null)[];
  /** The whole book's keys, in the order Séra keeps them. */
  readonly cles: readonly string[];
}

export function livreHistorique(cleOps: string, lignes: readonly Json[], o: { ancienSera?: boolean } = {}): HistoriqueDouble {
  const pages: (string | null)[] = [];
  const livre = lignes
    .filter((l) => !(estOuverte(l) && l['scenario'] === 'ready_package_no_task'))
    .map((l) => ({ cle: cleDe(l), l }))
    .sort((a, b) => (a.cle < b.cle ? -1 : a.cle > b.cle ? 1 : 0));
  const ouvertes = lignes
    .filter(estOuverte)
    .sort((a, b) => String(a['since']).localeCompare(String(b['since'])) || String(a['id']).localeCompare(String(b['id'])));

  const route: Route = (path, body, search, headers) => {
    if (path !== '/ops/alertes' || body !== null) return null;
    const tout = search.get('tout') === '1';
    const apres = search.get('apres');
    if (tout) pages.push(apres);
    if (headers['authorization'] !== `Bearer ${cleOps}`) return { status: 401, json: { error: 'unauthorized' } };
    if (!tout || o.ancienSera === true) return { status: 200, json: { ok: true, alertes: ouvertes } };
    if (pages.length > ASKS_MAX) return { status: 503, json: { ok: false, reason: 'unavailable' } };
    const debut = apres === null ? 0 : livre.findIndex((x) => x.cle === apres) + 1;
    if (debut === 0 && apres !== null) return { status: 400, json: { ok: false, reason: 'malformed', field: 'apres' } };
    const page = livre.slice(debut, debut + TAILLE_PAGE);
    const suite = debut + TAILLE_PAGE < livre.length ? (page[page.length - 1]?.cle ?? null) : null;
    return { status: 200, json: { ok: true, alertes: page.map((x) => x.l), suite } };
  };

  return { route, pages, cles: livre.map((x) => x.cle) };
}
