/**
 * PHOTO-PORTE-2 — media-service's claim door, as every offer test answers it.
 *
 * offer-service claims each photo a write names (`POST /media/garder` on its
 * `MEDIA_PHOTO` binding, media-service's `PhotoDepot`) before it stores it,
 * and refuses the write when no claim can be made. So a suite that publishes
 * with photos, attaches photos or confirms « prêt » binds MEDIA_PHOTO, and
 * this stand-in answers it:
 *   · Miniflare: `serviceBindings: { MEDIA_PHOTO: gardePhotos }`;
 *   · the book driven directly: `{ MEDIA_PHOTO: { fetch: gardePhotos } }`.
 *
 * ITS BOUNDS, stated so a green run is never read as more:
 *   · THE CLAIM ROAD ONLY, answered as the real door answers it — status and
 *     body, for every shape — certified against the real bundle in
 *     `photo-porte.e2e.test.ts` (« the stand-in answers every claim as the
 *     real door does »);
 *   · it holds no bucket: whether a ref had a mark never enters the real
 *     answer either, so nothing is lost by not keeping one. A test that asks
 *     WHAT was claimed binds the real media bundle and asks its bucket;
 *   · an upload road (photograph, clip, vignette) THROWS: a test that uploads
 *     must bind the real media bundle, never this;
 *   · any other road is the real door's own 404.
 */

/** media-service's `isOpaqueMediaKey`, character for character. */
const OPAQUE = /^media\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UPLOADS = new Set(['/media', '/media/video', '/media/thumb']);

export async function gardePhotos(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (request.method === 'POST' && UPLOADS.has(pathname)) {
    throw new Error(`garde-photos: ${pathname} is an upload — bind the real media bundle for it`);
  }
  if (request.method !== 'POST' || pathname !== '/media/garder') {
    return Response.json({ error: 'not_found' }, { status: 404 });
  }
  const corps = (await request.json().catch(() => null)) as unknown;
  const champs = typeof corps === 'object' && corps !== null && !Array.isArray(corps) ? (corps as Record<string, unknown>) : null;
  const refs = champs?.['refs'];
  if (
    champs === null ||
    Object.keys(champs).length !== 1 ||
    !Array.isArray(refs) ||
    refs.length < 1 ||
    refs.length > 20 ||
    !refs.every((r) => typeof r === 'string' && OPAQUE.test(r))
  ) {
    return Response.json({ error: 'malformed' }, { status: 400 });
  }
  return Response.json({ ok: true });
}
