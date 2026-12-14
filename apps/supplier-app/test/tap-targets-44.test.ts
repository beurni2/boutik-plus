import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bloc } from './_region.js';
import { LAYOUT } from '../src/ui/r2/tokens';

/**
 * AUDIT-B+1 F18 — TWO TAP TARGETS UNDER THE 44 px DOCTRINE MINIMUM.
 *
 * CLAUDE.md §5: "≥44px touch targets". Measured by the audit in headless
 * Chromium at a 360×640 Android-Go viewport, on the exported web root that
 * `web-deploy.yml` actually ships:
 *   « Vérifié » chip                          91 × 38
 *   « Voir le parcours d'inscription vendeur » 320 × 15
 *
 * A 15-pixel-high link is not reachable for Aïcha on a hot phone in the sun.
 *
 * LISTER-VRAI-1 (founder 2026-09-30): both of those targets left his console
 * with the demo screens that held them — the chip opened « Notre engagement »
 * and the link opened the sign-up walkthrough, and he chose to unlink both.
 * Their pins went with them; the category chip's box and the control stay.
 *
 * ── WHY THESE ARE FIXED WITH LAYOUT AND NOT `hitSlop` ──────────────────────
 * The house idiom in this repo is `hitSlop={8}` (kit.tsx, studio-real.tsx,
 * screens2.tsx). On this surface that idiom does nothing: **react-native-web
 * 0.21.2 does not implement `hitSlop` on `Pressable`** — the prop survives
 * only in the legacy `Touchable` export. Verified directly in the installed
 * package: `grep -rl hitSlop dist/` returns Touchable and nothing else.
 *
 * The console SHIPS AS WEB. A hitSlop "fix" would have re-measured at the
 * same 15 px while reading like a fix in the diff. That is the trap this test
 * exists to keep shut, so it asserts the LAYOUT properties that survive the
 * web build — not the presence of a prop.
 */

const lire = (rel: string): string => readFileSync(join(import.meta.dirname, '..', rel), 'utf8');

/**
 * ⚠ VERIFIER BLOCKER, FIXED HERE — AND IT WAS THE F25 DEFECT SHIPPED INSIDE
 * THE COMMIT THAT CLAIMED TO ELIMINATE IT.
 *
 * The first version of this file carried its OWN copy of `bloc` and bounded the
 * chip with `('export const ChipVerified', 'export const EcheanceRow')`. Those
 * two anchors are **20 009 characters and 27 exported components apart**
 * (measured). A fresh-context verifier reverted the entire F18 fix — putting
 * the chip back to its 91×38 target — planted the tokens in `EmptyState` 295
 * lines below, and this file stayed **4/4 green**.
 *
 * So: the end anchor is now the IMMEDIATE next export (`export function
 * Stepper`, 919 chars; since BOUTIK-R2 phase 2b removed the old stepper,
 * `export function Input`), and the helper is imported from `_region.ts`
 * instead of duplicated. A second copy of a bounding helper is a second set of bounds to
 * get wrong — which is precisely what happened.
 */
const CHIP_FIN = 'export function Input';

describe('§5 doctrine — every tap target reaches 44 px on the SHIPPED web root', () => {
  it('the C14 pill keeps its 38 px design token — the fix must not resize the visual chip', () => {
    const styles = lire('src/ui/v2/styles.ts');
    const c14 = bloc(styles, 'export const C14', 'export const C16');
    expect(c14, 'the painted pill height changed — that is a design change, not an a11y fix').toContain('height: 38');
  });

  it('the CATEGORY chip carries one too — it is the whole navigation of the fournisseur surface', () => {
    // ⚠ THE GATE MISSED THIS ONCE (verifier, 2026-08-10): it covered
    // ChipVerified and not ChipCategory, so a 42 px painted pill became the
    // only way a supplier moves between his four screens while CI stayed
    // green. The same F18 box, and now the same guard.
    const src = lire('src/v2/components.tsx');
    const region = bloc(src, 'export const ChipCategory', CHIP_FIN, 200);
    expect(region, 'ChipCategory no longer uses the 44 px hit style').toContain('chipCatHit');
    expect(region, 'the painted pill must stay the design token, inside the box').toContain('s.chipCat,');
    const hit = bloc(src, 'chipCatHit:', '},');
    expect(hit, 'the touch box fell below the 44 px doctrine minimum').toContain('minHeight: 44');
    expect(hit, 'a 44 px box with top-aligned text still reads as a thin strip').toContain("justifyContent: 'center'");
  });

  /**
   * LISTER-VRAI-1 (AUDIT-B+2 F-50) — the listing flow's own small controls,
   * which this gate covered none of: the in-app back, the photo's role chip
   * (the only way to pick hero, proof or detail) and « Retirer » in the Studio.
   * Each is the same F18 box: 44 px to the thumb, the painted design untouched.
   */
  it('BackBtn: a 44 px touch box around the painted 40 px circle, laid out as 40', () => {
    const src = lire('src/v2/components.tsx');
    const back = bloc(src, 'export const BackBtn', '// ── chips');
    expect(back, 'BackBtn no longer presses through the 44 px box').toContain('s.backHit');
    expect(back, 'the painted circle must stay the C11 token, inside the box').toContain('<View style={s.backBtn}>');
    const hit = bloc(src, 'backHit:', '},', 20);
    expect(hit).toContain('minWidth: 44');
    expect(hit).toContain('minHeight: 44');
    expect(hit, 'without the −2 margin the header grows by 4 px').toContain('margin: -2');
    expect(bloc(lire('src/ui/v2/styles.ts'), 'export const C11', 'export const C13'), 'the painted circle moved off 40').toContain('width: 40, height: 40');
  });

  it('the photo role chip and the Studio\'s « Retirer » are 44 px boxes', () => {
    // BOUTIK-R2 phase 2b: the chip is on the pack's tokens — its box is the
    // pack's 48 px minimum target (LAYOUT.minTarget), above the 44 floor.
    const chip = bloc(lire('src/v2/carte-photos.tsx'), 'onPress={p.onRole}', '</Pressable>');
    expect(chip).toContain('minHeight: LAYOUT.minTarget');
    expect(chip).toContain("justifyContent: 'center'");
    expect(LAYOUT.minTarget).toBeGreaterThanOrEqual(44);
    const retirer = bloc(lire('src/v2/studio-real.tsx'), 'setShots((cur) => cur.filter', '</Pressable>');
    expect(retirer).toContain('minHeight: 44');
  });

  /** hitSlop is a no-op on the page he uses — no live screen may lean on it. */
  it('no live console or supplier screen uses hitSlop', () => {
    for (const f of ['src/v2/screens2.tsx', 'src/v2/studio-real.tsx', 'src/v2/components.tsx', 'src/fournisseur/FournisseurApp.tsx', 'src/v2/produits-real.tsx', 'src/v2/lister-real.tsx', 'src/v2/screens1.tsx']) {
      expect(lire(f), `${f} leans on hitSlop, which the web page ignores`).not.toMatch(/hitSlop=/);
    }
  });

  /**
   * THE SAME TRAP, ONE PROP OVER (F-50). The audit's fix said « add
   * accessibilityState selected to the Dock tabs ». react-native-web 0.21
   * drops `accessibilityState` on the web page without a word — it maps
   * `aria-selected` / `aria-checked` (and `disabled` on Pressable), nothing
   * else. So the chosen tab, the chosen screen and his photo confirmation are
   * stated with `aria-*`, which React Native honours on a phone too. If a
   * future react-native-web starts mapping accessibilityState, this goes red
   * and someone re-reads the choice instead of inheriting it.
   */
  it('CONTROL: react-native-web still drops accessibilityState — the live screens state selection with aria-*', () => {
    const racine = join(import.meta.dirname, '..', '..', '..', 'node_modules', '.pnpm');
    const { readdirSync } = require('node:fs') as typeof import('node:fs');
    const dossier = readdirSync(racine).find((d) => d.startsWith('react-native-web@'));
    const dom = join(racine, dossier as string, 'node_modules', 'react-native-web', 'dist', 'modules', 'createDOMProps', 'index.js');
    const code = readFileSync(dom, 'utf8');
    expect(code, 'createDOMProps moved or changed — re-verify by hand').toContain("domProps['aria-selected']");
    expect(code.includes('accessibilityState'), 'react-native-web now maps accessibilityState — re-read F-50').toBe(false);
    for (const f of ['src/v2/components.tsx', 'src/v2/screens2.tsx', 'src/fournisseur/FournisseurApp.tsx']) {
      expect(lire(f), `${f} states selection with accessibilityState, which never reaches the page`).not.toMatch(/accessibilityState=\{\{\s*(selected|checked)/);
    }
  });

  /**
   * THE CONTROL, and the reason this file is not decoration: it pins the fact
   * that made hitSlop the wrong tool. If a future react-native-web bump starts
   * implementing hitSlop on Pressable, this test goes red and someone re-reads
   * the decision instead of inheriting it.
   */
  it('CONTROL: react-native-web still does NOT implement hitSlop on Pressable', () => {
    const racine = join(import.meta.dirname, '..', '..', '..', 'node_modules', '.pnpm');
    const { readdirSync, existsSync } = require('node:fs') as typeof import('node:fs');
    const dossier = readdirSync(racine).find((d) => d.startsWith('react-native-web@'));
    expect(dossier, 'react-native-web is not installed where this control expects it').toBeDefined();

    const pressable = join(racine, dossier as string, 'node_modules', 'react-native-web', 'dist', 'exports', 'Pressable', 'index.js');
    expect(existsSync(pressable), 'the Pressable export moved — re-verify the hitSlop question by hand').toBe(true);
    expect(
      readFileSync(pressable, 'utf8').includes('hitSlop'),
      'react-native-web now mentions hitSlop in Pressable — re-read F18: hitSlop may finally be a valid fix, and these layout pins can relax',
    ).toBe(false);
  });
});
