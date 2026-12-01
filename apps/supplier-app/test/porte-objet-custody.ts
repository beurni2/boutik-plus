/**
 * THE TEST HARNESS'S ROAD TO THE REAL CUSTODY OBJECT — never a deployed door.
 *
 * Séra's ops door no longer opens `/door/expire`. A walk that needs a buyer's
 * door window to have run out (so the return it starts can be checked from his
 * app) reaches Séra's REAL custody object straight through Miniflare's Durable
 * Object namespace handle for that object. Séra's router is not on this road;
 * the object that answers is the one Séra deploys, unchanged.
 *
 * It sends exactly what Séra's router forwarded for `/ops/door/expire`: the
 * same path `/door/expire`, the same body `{ orderId, command_id, at }`, the
 * `X-Custody-Object` header naming the order, and NO rider header — so the
 * object keeps the body's `at` as the instant the window ran out.
 */

type Objet = { fetch(url: string, init?: RequestInit): Promise<Response> };
type Espace = { idFromName(name: string): unknown; get(id: unknown): Objet };

export async function expirerALaPorte(
  custody: object,
  body: { orderId: string; command_id: string; at: string },
): Promise<{ status: number; json: Record<string, unknown> }> {
  const espace = await (custody as { getDurableObjectNamespace(binding: string): Promise<Espace> }).getDurableObjectNamespace('CUSTODY');
  const objet = espace.get(espace.idFromName(body.orderId));
  const res = await objet.fetch('https://custody/door/expire', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Custody-Object': body.orderId },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}
