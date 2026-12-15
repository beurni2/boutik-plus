/**
 * WO-FP-PIXEL §3.4/§3.5 — the V2 money math + formatting, EXACT.
 *
 * fee(B)   = round(B × rate) — FRAIS-ZERO (founder order 2026-08-25): the
 *            rate is 0, mirroring RoundingLaw's zeroed numerators in
 *            @platform/contracts, so fee(B) = 0 on every B. The construction
 *            stays for his future fee design.
 * net(B,C) = B − C − fee(B)   (= B − C while the rate is 0)
 * prixClient = B + margeRevendeuse (set by the reseller in Shop+) — NEVER B + C.
 *
 * §3.6 FROZEN: an ORDER's net/fee/C/B are captured at order time and rendered,
 * never recomputed from the product (a product edit creates a version; past
 * orders keep their amounts). These helpers derive DISPLAY values only; the
 * client shows what the server derived in prod.
 *
 * Format (§3.5 · WO-FCFA re-pin, founder order 2026-07-18): toLocaleString
 * ('fr-FR') with thousands separator normalized to U+00A0 (the re-pin's named
 * fallback, made the rule by his choice H of 2026-12-15; NEVER U+0020), then
 * money.currencySuffix from @platform/ui-tokens/legacy (canon v1.0.1 = U+202F
 * + « FCFA ») with its space swapped the same way — the suffix is never
 * hardcoded here.
 * tnum + nowrap at the text sites.
 */
import { money } from '@platform/ui-tokens/legacy';

export const fee = (B: number): number => Math.round(B * 0); // FRAIS-ZERO (founder 2026-08-25): rate 0
export const net = (B: number, C: number): number => B - C - fee(B);

// Choice H (founder card 2026-12-15): U+00A0, the fallback the re-pin named.
// The body face, Instrument Sans, has no U+202F glyph (fp-font-pipeline pins
// its cmap), so U+202F drew « 12 000 FCFA » as « 12000FCFA ». The suffix is
// still the canon token's; only its space is swapped.
const ESPACE = '\u00a0';
const SUFFIXE = money.currencySuffix.replace(/\u202f/g, ESPACE);
export function formatF(n: number): string {
  const s = n.toLocaleString('fr-FR');
  // normalize any locale-emitted group separator to U+00A0 (never U+0020, never U+202F)
  return `${s.replace(/[\u00a0\u202f]/g, ESPACE)}${SUFFIXE}`;
}

/**
 * WHAT HE TYPED INTO A MONEY BOX, AS AN AMOUNT (founder device ruling
 * 2026-07-26 — the price and commission boxes are editable, not just − / +).
 *
 * **DIGITS ONLY, AND NEVER A NaN.** A number-pad on Android still admits
 * separators and a leading minus on some keyboards; every non-digit is dropped
 * rather than parsed, so the field cannot produce a negative, a fraction or a
 * NaN — the three values the money core would have to refuse downstream.
 *
 * **AN EMPTY BOX IS EMPTY — `null`, not 0** (LISTER-VRAI-1, AUDIT-B+2 F-98 —
 * founder 2026-09-30: he types the price and commission himself). A box he
 * cleared is not a commission of 0, which is a real answer he may give; the
 * wizard waits, and says what to type, until both boxes hold a number.
 *
 * The cap keeps a mistyped run of digits inside a safe integer; `Number.MAX_SAFE_INTEGER`
 * is not a design token, it is the point past which arithmetic stops being exact.
 */
export function montantSaisi(text: string): number | null {
  const digits = text.replace(/[^0-9]/g, '');
  if (digits === '') return null;
  const value = Number(digits.slice(0, 15));
  return Number.isSafeInteger(value) ? value : 0;
}
