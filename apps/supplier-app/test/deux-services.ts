import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { miniflareDuDepot } from './bundle-voisin';

/**
 * ═══ PHOTO-PORTE-2 — the order service and the photo service, wired as deployed ═══
 *
 * His photographs no longer go to the photo service on a key the page
 * carries: they go up through the order service, on his operator key or on
 * a supplier's code, and the order service hands the bytes to the photo
 * service over its own binding, `MEDIA_PHOTO`, the photo service's
 * `PhotoDepot` entrypoint. A write that names photographs claims them over
 * that same binding before it stores anything.
 *
 * So a seam that uploads must hold BOTH real Workers in ONE miniflare, the
 * binding declared exactly as offer-service's wrangler.toml declares it (read
 * from the file, never typed here). `dispatchFetch` speaks to the order
 * service; `media.dispatchFetch` to the photo service itself, for what the
 * app still asks of it directly: reading a photograph, and his revoke.
 *
 * Nothing here is a stand-in: both are the built bundles; the caller gives
 * each Worker its own bindings and the folders they keep their stores in.
 */

const OFFER_DIR = fileURLToPath(new URL('../../../services/offer-service/', import.meta.url));
const MEDIA_DIR = fileURLToPath(new URL('../../../services/media-service/', import.meta.url));
export const OFFER_BUNDLE = join(OFFER_DIR, 'dist/worker/worker.mjs');
export const MEDIA_BUNDLE = join(MEDIA_DIR, 'dist/worker/worker.mjs');

interface Config {
  compatibility_date?: string;
  services?: { binding: string; service: string; entrypoint?: string }[];
}
const wrangler = createRequire(join(OFFER_DIR, 'package.json'))('wrangler') as {
  unstable_readConfig(o: { config: string }): Config;
};
const offreConfig = wrangler.unstable_readConfig({ config: join(OFFER_DIR, 'wrangler.toml') });
const mediaConfig = wrangler.unstable_readConfig({ config: join(MEDIA_DIR, 'wrangler.toml') });
const LIAISON = (offreConfig.services ?? []).find((s) => s.binding === 'MEDIA_PHOTO');

type Porte = { dispatchFetch(url: string, init?: unknown): Promise<Response> };
/** What a test asks of the photo service's bucket: is this key there, and what is under a prefix. */
export interface Seau {
  head(key: string): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  list(o?: { prefix?: string; cursor?: string; include?: ('httpMetadata' | 'customMetadata')[] }): Promise<{
    objects: { key: string; httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }[];
    truncated: boolean;
    cursor?: string;
  }>;
}
export interface DeuxServices extends Porte {
  /** Ends both Workers; called again, it does nothing. */
  dispose(): Promise<void>;
  /** The photo service itself. Its `dispose` ends both, like the order service's. */
  readonly media: Porte & { dispose(): Promise<void> };
  /** ASK THE BUCKET: the photo service's own store, never its answer. */
  seau(): Promise<Seau>;
}

export function deuxServices(o: {
  /** Where the order service keeps its books. */
  durableObjectsPersist: string;
  /** Where the photo service keeps its bucket. */
  r2Persist: string;
  /** The order service's own options: bindings, service bindings, outbound network. */
  offre: Record<string, unknown>;
  /** The photo service's own options: its bindings and its bucket. */
  media: Record<string, unknown>;
}): DeuxServices {
  if (LIAISON?.entrypoint === undefined) throw new Error('offer-service wrangler.toml binds no MEDIA_PHOTO entrypoint');
  const Miniflare = miniflareDuDepot() as unknown as new (opts: Record<string, unknown>) => {
    dispatchFetch(url: string, init?: unknown): Promise<Response>;
    getWorker(name: string): Promise<{ fetch(url: string, init?: unknown): Promise<Response> }>;
    getR2Bucket(binding: string, worker: string): Promise<Seau>;
    dispose(): Promise<void>;
  };
  const { serviceBindings, ...offre } = o.offre as { serviceBindings?: Record<string, unknown> } & Record<string, unknown>;
  const mf = new Miniflare({
    durableObjectsPersist: o.durableObjectsPersist,
    r2Persist: o.r2Persist,
    workers: [
      {
        name: 'offer-service',
        modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
        compatibilityDate: offreConfig.compatibility_date,
        durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
        ...offre,
        serviceBindings: { ...(serviceBindings ?? {}), MEDIA_PHOTO: { name: LIAISON.service, entrypoint: LIAISON.entrypoint } },
      },
      {
        name: LIAISON.service,
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: readFileSync(MEDIA_BUNDLE, 'utf8') }],
        compatibilityDate: mediaConfig.compatibility_date,
        ...o.media,
      },
    ],
  });
  let fin: Promise<void> | null = null;
  const dispose = (): Promise<void> => (fin ??= mf.dispose());
  return {
    dispatchFetch: (url, init) => mf.dispatchFetch(url, init),
    dispose,
    media: {
      dispatchFetch: async (url, init) => (await mf.getWorker(LIAISON.service)).fetch(url, init),
      dispose,
    },
    seau: () => mf.getR2Bucket('BUCKET', LIAISON.service),
  };
}
