/**
 * ARRET-CATEGORIE-1 — the product categories the founder has stopped selling
 * (Contract §7.2, the kill switches: « any single product category »).
 *
 * A category is its label, compared byte for byte (the rule of
 * `@platform/taxonomy`), so a stop takes exactly the products published under
 * that label. What a stop does to a sale is the ladder's own rung,
 * `category_stopped` (`projection.ts`); this file only says what is stopped.
 */
export interface CategorieArretee {
  readonly category: string;
  /** When he stopped it, by the server's clock. Stopping it again keeps this moment. */
  readonly since: string;
}

/** One line per act that changed something, never rewritten: what he stopped or reopened, and when. */
export interface LigneArret {
  readonly seq: number;
  readonly category: string;
  readonly stopped: boolean;
  readonly at: string;
}

/** What is stored: the categories stopped now, and the number of the last line. */
export interface Arrets {
  readonly seq: number;
  readonly categories: readonly CategorieArretee[];
}

export const RIEN_ARRETE: Arrets = { seq: 0, categories: [] };

/** The longest label a stop may name, far past any shelf's. */
export const CATEGORIE_MAX = 120;

/** His act, or null when the body is anything but exactly `{category, stopped}`. */
export function lireActe(body: unknown): { readonly category: string; readonly stopped: boolean } | null {
  if (body === null || typeof body !== 'object' || Object.keys(body).length !== 2) return null;
  const { category, stopped } = body as { category?: unknown; stopped?: unknown };
  if (typeof category !== 'string' || category.trim() === '' || category.length > CATEGORIE_MAX) return null;
  return typeof stopped === 'boolean' ? { category, stopped } : null;
}

/** Null when it is already so: the first moment is kept, and no line is written. */
export function deciderArret(
  avant: Arrets,
  acte: { readonly category: string; readonly stopped: boolean },
  at: string,
): { readonly arrets: Arrets; readonly ligne: LigneArret } | null {
  if (avant.categories.some((c) => c.category === acte.category) === acte.stopped) return null;
  const seq = avant.seq + 1;
  const categories = acte.stopped
    ? [...avant.categories, { category: acte.category, since: at }]
    : avant.categories.filter((c) => c.category !== acte.category);
  return { arrets: { seq, categories }, ligne: { seq, category: acte.category, stopped: acte.stopped, at } };
}
