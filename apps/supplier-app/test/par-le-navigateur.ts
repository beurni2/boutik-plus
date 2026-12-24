/** The console's own address: the only page Shop+ lets carry his key to its doors. */
const PAGE = 'https://boutik-plus-web.pages.dev';

export type Porte = { fetch(url: string, init?: unknown): Promise<Response> };

/**
 * WHAT HIS BROWSER DOES before it carries his key to another site: it asks that
 * site for leave, and without a clear yes for this page and these headers the
 * call never leaves (Fetch standard, CORS-preflight fetch: an ok status, this
 * page's address, `authorization` named by name). The answer too must name this
 * page. The page's own address is not sent along: the local runner refuses a
 * call that carries another site's, and Shop+ names the one page it lets in
 * whoever asks.
 */
export async function parLeNavigateur(w: Porte, url: string, init: RequestInit | undefined): Promise<Response> {
  const avec = Object.keys((init?.headers ?? {}) as Record<string, string>).map((h) => h.toLowerCase()).filter((h) => h !== 'accept');
  const accord = await w.fetch(url, {
    method: 'OPTIONS',
    headers: { 'Access-Control-Request-Method': init?.method ?? 'GET', 'Access-Control-Request-Headers': avec.join(',') },
  });
  const permis = (accord.headers.get('Access-Control-Allow-Headers') ?? '').toLowerCase().split(/,\s*/);
  await accord.text();
  if (!accord.ok || accord.headers.get('Access-Control-Allow-Origin') !== PAGE || !avec.every((h) => permis.includes(h))) {
    throw new TypeError('Failed to fetch');
  }
  const res = await w.fetch(url, init);
  if (res.headers.get('Access-Control-Allow-Origin') !== PAGE) throw new TypeError('Failed to fetch');
  return res;
}
