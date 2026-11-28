/**
 * RESTAURATION-1 — THE OBJECT SIDE OF A BOOK'S REWIND, the same in both
 * Durable Object classes of this Worker (OfferDO, FulfillmentDO). Execution
 * Contract §7.4: « point-in-time recovery · … · Durable Object recovery … A
 * backup never restored in a drill does not count. »
 *
 * Each class checks `estRestauration` FIRST in its fetch(), before any of its
 * own routes; nothing else in either class changes. Only the Worker's door
 * (POST /ops/restauration, behind the founder's one-run key) builds these
 * paths, and the Worker answers 404 to every incoming path that holds the
 * prefix (`tientRestauration`), so no route can carry a caller here.
 *
 * It rewinds storage only: it writes no money record, no stock fact, no
 * custody or readiness fact and no event (Ten Laws #2 and #3). It imports
 * nothing.
 */

const PREFIXE = '/__restauration/';

export function estRestauration(request: Request): boolean {
  return new URL(request.url).pathname.startsWith(PREFIXE);
}

/**
 * The Worker's guard: the path holds the prefix as sent, or once each segment
 * is decoded. Segment by segment, so one escape that will not decode is kept
 * as sent and cannot hide the prefix in another segment.
 */
export function tientRestauration(url: string): boolean {
  const { pathname } = new URL(url);
  if (pathname.includes(PREFIXE)) return true;
  const decode = (segment: string): string => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  };
  return pathname.split('/').map(decode).join('/').includes(PREFIXE);
}

const introuvable = (): Response => Response.json({ ok: false, raison: 'introuvable' }, { status: 404 });
/** Local dev's storage has no point-in-time recovery: refused by name, never a made-up bookmark. */
const indisponible = (): Response => Response.json({ ok: false, raison: 'restauration_indisponible' }, { status: 501 });

export async function repondreRestauration(request: Request, state: DurableObjectState): Promise<Response> {
  const action = new URL(request.url).pathname.slice(PREFIXE.length);
  if (request.method !== 'POST') return introuvable();
  if (action === 'redemarrer') {
    // The reset ends this call with no answer: the door reads the broken call as the restart.
    state.abort('restauration');
    // Reached only if the runtime did not reset the object: never « restarted ».
    return Response.json({ ok: false, raison: 'redemarrage_non_fait' }, { status: 500 });
  }
  if (action !== 'regarder' && action !== 'restaurer') return introuvable();
  const corps = (await request.json().catch(() => null)) as { instant?: unknown; marque?: unknown } | null;
  try {
    if (action === 'regarder') {
      const maintenant = await state.storage.getCurrentBookmark();
      if (typeof corps?.instant !== 'string') return Response.json({ ok: true, maintenant });
      const aInstant = await state.storage.getBookmarkForTime(new Date(corps.instant));
      return Response.json({ ok: true, maintenant, aInstant });
    }
    // No abort here: the bookmark that undoes the rewind must reach the caller first.
    const retour = await state.storage.onNextSessionRestoreBookmark(typeof corps?.marque === 'string' ? corps.marque : '');
    return Response.json({ ok: true, retour });
  } catch {
    return indisponible();
  }
}
