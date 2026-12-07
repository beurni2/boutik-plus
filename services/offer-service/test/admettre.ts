/**
 * The founder admits a supplier by the name he types, and Boutik+ gives the
 * number. Every suite that needs a supplier with a code goes through here and
 * uses the number the book returns — never a number it made up.
 *
 * A suite that names the number in its own constants (F-0001 for the first
 * admission on an empty book, F-0002 for the next…) asserts that the book
 * returned exactly that number before it uses it.
 */

type Porte = { dispatchFetch(url: string, init?: never): Promise<Response> };

export interface Admis {
  readonly supplierId: string;
  readonly code: string;
}

export async function admettre(mf: Porte, cleOps: string, nom: string, base = 'http://o'): Promise<Admis> {
  const res = await mf.dispatchFetch(`${base}/fulfillment/supplier-code`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cleOps}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ nom }),
  } as never);
  const text = await res.text();
  if (res.status !== 200) throw new Error(`admettre « ${nom} »: ${res.status} ${text}`);
  const json = JSON.parse(text) as { supplierId?: unknown; code?: unknown };
  if (typeof json.supplierId !== 'string' || typeof json.code !== 'string') throw new Error(`admettre « ${nom} »: ${text}`);
  return { supplierId: json.supplierId, code: json.code };
}

/** The same admission at the order book's own door — for a suite that drives `new FulfillmentDO(...)` directly. */
export async function admettreAuCarnet(book: { fetch(request: Request): Promise<Response> }, nom: string): Promise<Admis> {
  const res = await book.fetch(new Request('https://do/code/mint', { method: 'POST', body: JSON.stringify({ nom }) }));
  const text = await res.text();
  if (res.status !== 200) throw new Error(`admettre « ${nom} »: ${res.status} ${text}`);
  const json = JSON.parse(text) as { supplierId?: unknown; code?: unknown };
  if (typeof json.supplierId !== 'string' || typeof json.code !== 'string') throw new Error(`admettre « ${nom} »: ${text}`);
  return { supplierId: json.supplierId, code: json.code };
}
