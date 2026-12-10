/**
 * REMISE-A-ZERO — THE FRESH START (founder's card, 2026-12-10 16:43 UTC:
 * « All three apps and the fund desk »). Everything written while the apps
 * were being tested is erased once, so the first real order lands in an
 * empty book. The founder chose to erase BOTH books of this Worker, the
 * paid-order book included, which the rewind door leaves out.
 *
 * Two halves of one door, built like the rewind door beside it
 * (worker/restauration.ts and `porteRestauration` in worker/index.ts):
 *
 *  · THE OBJECT SIDE — what an object answers under `/__remise-a-zero/`,
 *    checked first in each class's fetch(), before any of its own routes.
 *    `effacer` reads the object's bookmark (the moment just before), takes off
 *    its alarm and erases all of its storage; `redemarrer` restarts it, so
 *    nothing it still holds in memory can be written back. Only the Worker's
 *    door builds these paths, and the Worker answers 404 to every incoming
 *    path that holds the prefix (`tientRemise`), so no route can carry a
 *    caller here.
 *  · THE WORKER SIDE — the fixed list of books the door may name and the
 *    check of every field. An object is named by its Cloudflare id (the
 *    remise-a-zero workflow lists them), never by a name, and the request
 *    line and every 2xx answer carry its fingerprint alone.
 *
 * It writes no money record, no stock fact, no custody or readiness fact and
 * no event: it empties a whole book, and only during the one run the founder
 * approved (its key lives for that run alone).
 */

export const REMISE_PREFIX = '/__remise-a-zero/';

/** The Worker's books, by binding: exactly wrangler.toml's `new_sqlite_classes`
 * bindings (the e2e reads the file), never read from env. */
export const CLASSES_REMISE = ['OFFER', 'FULFILLMENT'] as const;
export type ClasseRemise = (typeof CLASSES_REMISE)[number];

const ACTIONS = ['effacer', 'redemarrer'] as const;
const CHAMPS: ReadonlySet<string> = new Set(['classe', 'id', 'action']);
/** A Durable Object id as Cloudflare writes it: 64 lowercase hex. */
const ID = /^[0-9a-f]{64}$/;
/** The reason the object gives its own abort: the door reads it back to know the restart was this one. */
const RAISON_REDEMARRAGE = 'remise-a-zero';

// ── the object side ─────────────────────────────────────────────────────────

export function estRemise(request: Request): boolean {
  return new URL(request.url).pathname.startsWith(REMISE_PREFIX);
}

/**
 * The Worker's guard: the path holds the prefix as sent, or once each segment
 * is decoded — the same reading as `tientRestauration`.
 */
export function tientRemise(url: string): boolean {
  const { pathname } = new URL(url);
  if (pathname.includes(REMISE_PREFIX)) return true;
  const decode = (segment: string): string => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  };
  return pathname.split('/').map(decode).join('/').includes(REMISE_PREFIX);
}

const introuvable = (): Response => Response.json({ ok: false, raison: 'introuvable' }, { status: 404 });

export async function repondreRemise(request: Request, state: DurableObjectState): Promise<Response> {
  const action = new URL(request.url).pathname.slice(REMISE_PREFIX.length);
  if (request.method !== 'POST') return introuvable();
  if (action === 'redemarrer') {
    state.abort(RAISON_REDEMARRAGE);
    // Reached only if the runtime did not reset the object: never « restarted ».
    return Response.json({ ok: false, raison: 'redemarrage_non_fait' }, { status: 500 });
  }
  if (action !== 'effacer') return introuvable();
  const storage = state.storage;
  // The moment just before, for the run's record. A storage without bookmarks has none.
  let avant: string | undefined;
  try {
    avant = await storage.getCurrentBookmark();
  } catch {
    avant = undefined;
  }
  await storage.deleteAlarm();
  await storage.deleteAll();
  return Response.json({ ok: true, efface: true, ...(avant !== undefined ? { avant } : {}) });
}

// ── the Worker side ─────────────────────────────────────────────────────────

export interface DemandeRemise {
  readonly classe: ClasseRemise;
  readonly id: string;
  readonly action: (typeof ACTIONS)[number];
}

export type RefusRemise =
  | { readonly raison: 'corps_invalide' }
  | { readonly raison: 'champ_invalide' | 'champ_inconnu'; readonly champ: string };

/** Every field, in order, before any object is touched. */
export function lireDemandeRemise(body: unknown): { demande: DemandeRemise } | { refus: RefusRemise } {
  const invalide = (champ: string) => ({ refus: { raison: 'champ_invalide', champ } }) as const;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { refus: { raison: 'corps_invalide' } };
  const b = body as Record<string, unknown>;
  const classe = CLASSES_REMISE.find((k) => k === b['classe']);
  if (classe === undefined) return invalide('classe');
  const id = b['id'];
  if (typeof id !== 'string' || !ID.test(id)) return invalide('id');
  const action = ACTIONS.find((a) => a === b['action']);
  if (action === undefined) return invalide('action');
  const inconnu = Object.keys(b).find((k) => !CHAMPS.has(k));
  if (inconnu !== undefined) return { refus: { raison: 'champ_inconnu', champ: inconnu } };
  return { demande: { classe, id, action } };
}

/** The stub call failing because the object aborted itself for this door. */
export function redemarrageRemiseConfirme(e: unknown): boolean {
  return e instanceof Error && e.message === RAISON_REDEMARRAGE && (e as { durableObjectReset?: unknown }).durableObjectReset === true;
}
