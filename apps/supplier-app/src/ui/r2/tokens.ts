/**
 * BOUTIK-R2 — the redesign's token layer (founder, 2026-12-13: « change the
 * whole ui/ux of boutik+ », design pack R2, his card « supplier page first,
 * pack colours »). Every value is DERIVED from the shared colour book
 * (@platform/ui-tokens/boutik-r2, canon 3.41.0, transcribed there verbatim
 * from the pack's design/tokens.json v2.0.0) — never re-typed here. The new
 * screens paint only through this file, as the V2 screens paint only through
 * palette.ts.
 */
import { boutikR2Colour, boutikR2Layout, boutikR2Radius, boutikR2Spacing, boutikR2Type } from '@platform/ui-tokens/boutik-r2';
import { face } from '../v2/styles';

/** R2 colour, under the pack's own names. */
export const R = boutikR2Colour;

/** The pack's spacing scale, by step (4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48 · 64). */
const [x1, x2, x3, x4, x5, x6, x8, x10, x12, x16] = boutikR2Spacing;
export const SP = { x1, x2, x3, x4, x5, x6, x8, x10, x12, x16 } as const;

export const RAD = boutikR2Radius;

export const LAYOUT = boutikR2Layout;

type Ty = { readonly f: 'BG' | 'IS'; readonly w: 400 | 600 | 700; readonly s: number; readonly lh: number };
/**
 * The pack's type roles. Its 650 page weight maps to the shipped Bold face
 * (the app ships 400/500/600/700 faces only); the « Strong » variants are the
 * same size at 600, for names and amounts inside a role.
 */
const { pagePhone, pageDesktop, section, body, dense, meta } = boutikR2Type;
export const TY = {
  pagePhone: { f: 'BG', w: 700, s: pagePhone.size, lh: pagePhone.line },
  pageDesktop: { f: 'BG', w: 700, s: pageDesktop.size, lh: pageDesktop.line },
  section: { f: 'BG', w: 700, s: section.size, lh: section.line },
  body: { f: 'IS', w: 400, s: body.size, lh: body.line },
  bodyStrong: { f: 'IS', w: 600, s: body.size, lh: body.line },
  dense: { f: 'IS', w: 400, s: dense.size, lh: dense.line },
  denseStrong: { f: 'IS', w: 600, s: dense.size, lh: dense.line },
  meta: { f: 'IS', w: 400, s: meta.size, lh: meta.line },
  metaStrong: { f: 'IS', w: 600, s: meta.size, lh: meta.line },
  stat: { f: 'BG', w: 700, s: pageDesktop.size, lh: pageDesktop.line },
} as const satisfies Record<string, Ty>;

export const ty = (r: Ty, color: string) => ({
  fontFamily: face(r.f, r.w),
  fontSize: r.s,
  lineHeight: r.lh,
  fontWeight: String(r.w) as '400' | '600' | '700',
  color,
});

/** Status tones: text on its own soft ground. */
export const TONE = {
  success: { fg: R.successText, bg: R.successBg },
  warning: { fg: R.warningText, bg: R.warningBg },
  danger: { fg: R.dangerText, bg: R.dangerBg },
  info: { fg: R.infoText, bg: R.infoBg },
  neutral: { fg: R.ink, bg: R.brandSoft },
} as const;
export type Tone = keyof typeof TONE;
