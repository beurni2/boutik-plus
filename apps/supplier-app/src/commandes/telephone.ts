/**
 * TEL-PAIRES (founder order 2026-08-09) — « on the phone make spaced after 2
 * numbers like this [numéro retiré, F-92] », displayed where the founder reads the
 * buyer's contact on « Prêt à livrer ». DISPLAY-ONLY here: the stored contact
 * travels untouched; old orders arrive unspaced and new ones may arrive
 * spaced (the buyer PWA now formats as she types) — this renders both
 * identically. Idempotent: formatting a formatted number changes nothing.
 * Same 5 lines as the buyer PWA's `cliente/telephone.ts` — a two-repo pure
 * function, deliberately duplicated rather than minting a canon package for
 * one formatter.
 */
export function telEnPaires(brut: string): string {
  const plus = brut.trimStart().startsWith('+') ? '+' : '';
  const chiffres = brut.replace(/\D/g, '').slice(0, 15);
  return plus + chiffres.replace(/(\d{2})(?=\d)/g, '$1 ');
}

/**
 * COURSIER-JOIGNABLE-1 — what a call button dials for a number typed by hand,
 * or '' when the text is not ONE number: two in one field, or a name beside it,
 * would dial nothing. The country code written without its « + » gets it back:
 * without it, the phone dials eleven digits nobody answers.
 */
export function numeroAAppeler(brut: string): string {
  if (!/^[\s(]*\+?(?:[\s().-]*\d){6,15}[\s().-]*$/.test(brut)) return '';
  return brut.replace(/[^+\d]/g, '').replace(/^226(?=\d{8}$)/, '+226');
}
