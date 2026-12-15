import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { money } from '@platform/ui-tokens/legacy';
import { fee, net, formatF, montantSaisi } from '../src/v2/money';

/**
 * WO-FP-PIXEL §3.3/§3.4/§3.5 — the V2 seed money, asserted to the FRANC and to
 * the BYTE against the Phase-0 values table (the board's own rendered strings).
 * fee = round(B×rate) — 0 since FRAIS-ZERO (founder 2026-08-25) · net = B−C−fee
 * · pending/paid per status sets · separator U+202F (never U+0020). The §3.5
 * board checks pin FORMAT bytes on the Phase-0 (5 %-era) figures, which the
 * static board still carries.
 *
 * LISTER-VRAI-1 (founder 2026-09-30, « make room »): the demo seed is gone, so
 * its four B/C pairs are written in below; the seed-only checks (frozen order
 * amounts, first-render totals, weekly relevés) left with the data they read.
 */

const appDir = join(import.meta.dirname, '..');
const TABLE = JSON.parse(readFileSync(join(appDir, '../../_review/WO-FP-PIXEL/values-table.json'), 'utf8')) as {
  moneyStrings: { screen: string; text: string }[];
};

describe('§3.4 — fee/net on the old board\'s four prices (exact)', () => {
  // FRAIS-ZERO (founder 2026-08-25): rate 0 — fee 0 on every B, net = B − C.
  const cases: readonly { B: number; C: number; net: number }[] = [
    { B: 10_000, C: 1_000, net: 9_000 },
    { B: 15_000, C: 1_500, net: 13_500 },
    { B: 5_500, C: 550, net: 4_950 },
    { B: 12_000, C: 1_200, net: 10_800 },
  ];
  for (const c of cases) {
    it(`B ${c.B} · C ${c.C}: fee 0 · net ${c.net}`, () => {
      expect(fee(c.B)).toBe(0);
      expect(net(c.B, c.C)).toBe(c.net);
    });
  }
});

describe('§3.5 — formatting (WO-FCFA re-pin, founder order 2026-07-18: suffix from canon v1.0.1)', () => {
  it('the pinned token IS the FCFA suffix (U+202F + FCFA) — premise of every row below', () => {
    expect(money.currencySuffix).toBe('\u202fFCFA');
  });

  // Choice H (founder card 2026-12-15, « Yes, all eight as recommended »): the
  // app's body face, Instrument Sans, has no U+202F glyph (fp-font-pipeline pins
  // it), so « 12 000 FCFA » was drawn « 12000FCFA ». Amounts take U+00A0, the
  // fallback the 2026-07-18 re-pin already named; the suffix still comes from
  // the canon token, only its space is swapped. Never U+0020, never U+202F.
  it('formatF emits U+00A0 group separators and the canon suffix with U+00A0 — never U+0020, never U+202F, never hardcoded', () => {
    expect(formatF(18_700)).toBe('18\u00a0700\u00a0FCFA');
    expect(formatF(12_750)).toBe('12\u00a0750\u00a0FCFA');
    expect(formatF(8_500)).toBe('8\u00a0500\u00a0FCFA');
    expect(formatF(4_675)).toBe('4\u00a0675\u00a0FCFA');
    expect(formatF(10_200)).toBe('10\u00a0200\u00a0FCFA');
    expect(formatF(1_250_000)).toBe('1\u00a0250\u00a0000\u00a0FCFA');
    expect(formatF(500)).toBe('500\u00a0FCFA'); // no group separator under 1000
    for (const n of [0, 500, 18_700, 1_250_000]) {
      expect(formatF(n), `${n}: a space the body face cannot draw`).not.toMatch(/[\u202f\u0020]/);
      expect(formatF(n).endsWith(money.currencySuffix.replace('\u202f', '\u00a0')), `${n}: the canon suffix`).toBe(true);
    }
  });

  it('the grouped DIGITS stay the board\'s (the Phase-0 board predates FCFA and renders « F » — founder-ordered display divergence, values unchanged; choice H swaps only the space)', () => {
    const all = TABLE.moneyStrings.map((m) => m.text).join('\n');
    for (const n of [18_700, 12_750, 8_500, 4_675, 10_200]) {
      const grouped = formatF(n).slice(0, -money.currencySuffix.length).replace(/\u00a0/g, '\u202f');
      expect(all, n + ' grouped digits byte-identical on the board').toContain(grouped + ' F');
    }
  });
});

describe('WHAT HE TYPES INTO A MONEY BOX — digits only, and never a NaN', () => {
  it('reads a plain amount', () => {
    expect(montantSaisi('12500')).toBe(12500);
  });

  it('an EMPTY box is EMPTY — never a 0 he did not type (F-98: a commission of 0 is a real answer)', () => {
    expect(montantSaisi('')).toBeNull();
    expect(montantSaisi('   ')).toBeNull();
    expect(montantSaisi('0')).toBe(0);
  });

  it('NO NEGATIVE can be produced, whatever the keyboard offers', () => {
    expect(montantSaisi('-500')).toBe(500);
    expect(montantSaisi('−500')).toBe(500);
  });

  it('NO FRACTION and no separator survives — FCFA is an integer currency', () => {
    expect(montantSaisi('12,50')).toBe(1250);
    expect(montantSaisi('12.50')).toBe(1250);
    expect(montantSaisi('12 500')).toBe(12500);
  });

  it('never returns NaN, for any input at all', () => {
    for (const junk of ['abc', 'e5', '1e10', '+', '٣٤', 'NaN', 'Infinity', '\u0663\u0664']) {
      expect(montantSaisi(junk) === null || Number.isSafeInteger(montantSaisi(junk)), `NaN from ${junk}`).toBe(true);
    }
  });

  it('a mistyped run of digits stays inside a safe integer rather than losing precision', () => {
    expect(Number.isSafeInteger(montantSaisi('9'.repeat(40)))).toBe(true);
  });
});
