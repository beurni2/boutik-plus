import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Every door the founder's own key (FULFILLMENT_OPS_SECRET) opens on this
 * Worker, by method and path. The last seven are the writes that meet his key
 * at the one gate every other write passes (his photo, clip and vignette
 * uploads, publish, photos, delete), and his product list.
 */
export const PORTES_FONDATEUR: readonly string[] = [
  'GET /fulfillment/limite-provisoire', 'POST /fulfillment/limite-provisoire',
  'GET /offers/categories-arretees', 'POST /offers/categories-arretees',
  'GET /fulfillment/orders', 'GET /fulfillment/retards', 'GET /fulfillment/order-evidence', 'GET /fulfillment/repere-audio',
  'POST /fulfillment/supplier-contact', 'GET /fulfillment/supplier-contacts', 'POST /fulfillment/supplier-lieu', 'POST /fulfillment/ecran-arrete/vu', 'POST /fulfillment/relance',
  'POST /fulfillment/order/retirer', 'POST /fulfillment/order/annuler', 'POST /fulfillment/order/coursier-absent',
  'GET /offers/inventaire', 'POST /offers/stock', 'GET /offers/stock/attente', 'POST /offers/prolonger',
  'GET /fulfillment/supplier-codes', 'POST /fulfillment/supplier-code', 'POST /fulfillment/supplier/effacer',
  'POST /fulfillment/supplier-code/revoke', 'POST /fulfillment/supplier-acces/suite', 'POST /fulfillment/supplier-code/reveal',
  'POST /offers/media', 'POST /offers/media/video', 'POST /offers/media/thumb',
  'POST /offers', 'POST /offers/assets', 'POST /offers/delete',
  'GET /offers',
];

/** How many places in the Worker's own source open a door on his key — each must go through the one founder gate. */
export function gardesDuWorker(): { parLaPorte: number; enDirect: number } {
  const source = readFileSync(fileURLToPath(new URL('../worker/index.ts', import.meta.url)), 'utf8');
  return {
    parLaPorte: source.match(/await porteFondateur\(request, env\)/g)?.length ?? 0,
    // `\b` stops before `_NEXT`: this counts the key itself, read from env anywhere in the file.
    enDirect: source.match(/env\.FULFILLMENT_OPS_SECRET\b/g)?.length ?? 0,
  };
}
