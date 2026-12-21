/**
 * ASK THE LEDGER — an offer's stock journal, read from the offer object itself
 * through the runtime, never through a door. Since NOTES-VRAIES the order
 * service opens no door onto it: nothing in the apps read it, and it handed out
 * every row at once. The object's own read stays, for the tests that ask it.
 *
 * `status` is the object's own: 404 once the offer is gone.
 */

/** What a test needs of miniflare: its Durable Object access (the order service's `OFFER` binding). */
export interface AvecObjets {
  getDurableObjectNamespace(binding: string, worker?: string): Promise<{
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(url: string, init?: unknown): Promise<Response> };
  }>;
}

export async function journalDeLOffre(
  mf: AvecObjets,
  offerId: string,
  /** The order service's worker name, when the miniflare holds several. */
  worker?: string,
): Promise<{ status: number; text: string; json: Record<string, unknown> }> {
  const ns = await mf.getDurableObjectNamespace('OFFER', worker);
  const res = await ns.get(ns.idFromName(offerId)).fetch('https://do/entry/journal');
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    /* non-JSON */
  }
  return { status: res.status, text, json };
}
