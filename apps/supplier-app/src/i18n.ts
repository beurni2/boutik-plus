import type { Catalog } from '@platform/i18n';
import rawCatalog from '../i18n/catalog.json';

/**
 * App strings live ONLY in the catalog (Contract §10.5) — never inline in
 * component code. The import above is type-only: the schema library behind
 * @platform/i18n was 98 335 B (gzip) of the supplier's first load, and it told
 * her phone nothing. `test/catalog.test.ts` checks the catalog with that
 * schema, and the copy-lint CI gate lints it on every PR.
 */
export const catalog = rawCatalog as Catalog;

const byKey = new Map(catalog.map((entry) => [entry.key, entry]));

export function t(key: string): string {
  const entry = byKey.get(key);
  if (entry === undefined) {
    throw new Error(`missing catalog string: ${key}`);
  }
  return entry.fr;
}
