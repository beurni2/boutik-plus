import type { SupplierOfferRow } from '../supply/service';

/**
 * PRODUITS-PAR-FOURNISSEUR (founder order 2026-08-03) — « I want to be able on
 * produits screen from my boutik+ to differentiate products from the suppliers,
 * like being able to select or tap supplier A and I will see its products only
 * … or my own products or All products and I will see all of them. »
 *
 * LISTE-TENUE-1 — THE CHOICE IS MADE IN THE LIST HE HOLDS: the inventory read
 * brings every supplier's products, each one named with whose it is, so a
 * supplier's button filters what is on screen and asks the service nothing.
 */

/** '' means HIMSELF — the same sentinel the publish aim uses. */
/**
 * SOH (\u0001), NOT NUL. The sentinel only has to be a value no supplierId can
 * collide with, and both are — but a NUL byte makes git classify this file as
 * BINARY, and a verifier caught the cost: 520 bytes of source changed here in a
 * reviewed commit while `git diff` reported « Bin 4277 -> 4797 bytes, 0
 * insertions(+), 0 deletions(-) ». No diff, no PR view and no `git log -p`
 * would ever have shown it. The escape is written out so nothing pastes a raw
 * control character back in.
 */
export const TOUS = '\u0001tous';

export interface ChoixProduits {
  /** `TOUS`, '' (himself), or a supplier id. */
  readonly id: string;
  /** Catalog key for the two named choices; `null` ⇒ render the raw id. */
  readonly labelKey: 'produits.filtre_tous' | 'produits.filtre_vous' | null;
}

/**
 * The chips: « Tous » first (the founder's monitoring default), then « Vous »,
 * then every OTHER supplier, sorted. His own id folds into « Vous » — two chips
 * meaning the same list is how a picker fails the 5-second test.
 *
 * ONE SUPPLIER AND NO OTHERS ⇒ NO CHIP ROW AT ALL (`[]`): « Tous » and « Vous »
 * would name the identical list, and a filter that cannot filter is chrome.
 */
export function chipsProduits(ids: readonly string[], sienId: string): readonly ChoixProduits[] {
  const autres = [...new Set(ids)].filter((id) => id !== sienId && id !== '').sort((a, b) => a.localeCompare(b, 'fr'));
  if (autres.length === 0) return [];
  return [
    { id: TOUS, labelKey: 'produits.filtre_tous' },
    { id: '', labelKey: 'produits.filtre_vous' },
    ...autres.map((id) => ({ id, labelKey: null })),
  ];
}

/** A product and whose it is, as the inventory names it. */
export interface RangeeAttribuee {
  readonly row: SupplierOfferRow;
  readonly supplierId: string;
}

/** What a choice shows of the whole list: « Tous » all of it, '' his own, an id
 *  that supplier's. The list's own order is kept — loi 5, no ranking. */
export function duChoix(rows: readonly RangeeAttribuee[], choix: string, sienId: string): readonly RangeeAttribuee[] {
  if (choix === TOUS) return rows;
  const vise = choix === '' ? sienId : choix;
  return rows.filter((r) => r.supplierId === vise);
}

/**
 * Does the list need to SAY whose product each row is? Only when more than one
 * supplier is on screen. Showing « supplier-founder-001 » on every row of a
 * single-supplier list is noise that teaches nothing.
 */
export function montreAttribution(lus: readonly string[]): boolean {
  return new Set(lus).size > 1;
}

/**
 * The same set, or the one already held — so a re-read that finds no change
 * does not hand React a NEW ARRAY and re-fire everything keyed on it. Order is
 * irrelevant here: this answers « are these the same suppliers », nothing more.
 */
export function memeEnsemble(tenu: readonly string[], frais: readonly string[]): readonly string[] {
  if (tenu.length !== frais.length) return frais;
  const a = [...tenu].sort();
  const b = [...frais].sort();
  return a.every((v, i) => v === b[i]) ? tenu : frais;
}
