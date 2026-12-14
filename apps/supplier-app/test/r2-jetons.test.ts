import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ═══ BOUTIK-R2 — THE PARTS THAT MOVED PAINT WITH THE PACK'S TOKENS ONLY ═══
 *
 * The founder's card (2026-12-14, « Yes, replace them as parts move »): each
 * old-look pixel check (WO-FP-PIXEL, `pixel-property-diff.test.ts`) is retired
 * only when its part leaves the console, and THIS check takes its place. A
 * part listed here draws with the shared redesign tokens alone — canon
 * `@platform/ui-tokens/boutik-r2`, through `src/ui/r2/tokens.ts` and the kit
 * built on it:
 *   · it reads none of the old Faso Premium palette, geometry or type modules;
 *   · it writes no colour of its own (no hex, no rgb, no named colour);
 *   · every colour it does set is a token (`R.…`, `TONE[…]`).
 *
 * The list GROWS phase by phase: a part joins it in the slice that moves it.
 *   · phase 1 (supplier page): the kit, the supplier page;
 *   · phase 2 (console frame + overview): the frame, the overview.
 *
 * Bound: it says which tokens a file draws with. It does not say the page
 * looks right — that is his eyes on a real phone.
 */

const appDir = join(import.meta.dirname, '..');
const read = (f: string): string => readFileSync(join(appDir, f), 'utf8');
const sansCommentaires = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

export const PARTIES_R2: readonly string[] = [
  'src/ui/r2/kit.tsx',
  'src/fournisseur/FournisseurApp.tsx',
  'src/v2/cadre.tsx',
  'src/accueil/screen.tsx',
];

/** The old look's style modules: a moved part imports none of them. */
const ANCIEN_MODULE = /from\s+'[^']*\/ui\/v2\/(?:palette|tokens|styles)'/;
/** …and the old look's names, should one arrive through another module. */
const ANCIEN_NOM = /\b(?:P|GEO|SCROLL|TNUM|PRESSED|C\d\d)\.[A-Za-z]|\brole\(/;
const COULEUR_ECRITE = /#[0-9A-Fa-f]{3,8}\b|rgba?\(|'(?:white|black|red|green|blue|grey|gray)'/;
/** A colour property set to anything that is not a token or `transparent`. */
const COULEUR_HORS_JETON = /\b(?:color|backgroundColor|borderColor|border(?:Top|Bottom|Left|Right)Color|stroke)\s*[:=]\s*\{?\s*(?!R\.|TONE\[|fg\b|c\.actif\b|actif\b|'transparent'|kind\b|disabled\b|pressed\b|forme\b|tone\b|color\b|ty\(|TY\.)([A-Za-z'"#][^,}\s]*)/;

const fautes = (src: string): string[] => {
  const code = sansCommentaires(src);
  const out: string[] = [];
  if (ANCIEN_MODULE.test(code)) out.push('imports an old-look style module');
  const nom = ANCIEN_NOM.exec(code);
  if (nom !== null) out.push(`uses an old-look name « ${nom[0]} »`);
  const ecrite = COULEUR_ECRITE.exec(code);
  if (ecrite !== null) out.push(`writes a colour « ${ecrite[0]} »`);
  const hors = COULEUR_HORS_JETON.exec(code);
  if (hors !== null) out.push(`sets a colour off the tokens « ${hors[0]} »`);
  return out;
};

describe('BOUTIK-R2 — every moved part draws with the pack\'s tokens only', () => {
  it('each listed part: no old-look module, no old-look name, no colour of its own', () => {
    for (const f of PARTIES_R2) expect(fautes(read(f)), f).toEqual([]);
  });

  it('PLANTED: an old palette import, an old name, a written colour and a colour off the tokens each fail', () => {
    const src = read('src/v2/cadre.tsx');
    expect(fautes(src)).toEqual([]);
    const plant = (from: string, to: string): string[] => {
      expect(src.includes(from), `the anchor « ${from} » is in the file`).toBe(true);
      return fautes(src.replace(from, to));
    };
    expect(plant("import { t } from '../i18n';", "import { t } from '../i18n';\nimport { P } from '../ui/v2/palette';")).toContain('imports an old-look style module');
    expect(plant('backgroundColor: R.canvas', 'backgroundColor: P.bg').some((x) => x.startsWith('uses an old-look name'))).toBe(true);
    expect(plant('backgroundColor: R.canvas', "backgroundColor: '#F5F7F3'").some((x) => x.startsWith('writes a colour'))).toBe(true);
    expect(plant('backgroundColor: R.canvas', 'backgroundColor: fondMaison').some((x) => x.startsWith('sets a colour off the tokens'))).toBe(true);
  });

  it('the parts that LEFT are gone: their old checks retired with them', () => {
    const pixel = read('test/pixel-property-diff.test.ts');
    for (const cas of ["'C01 StatusZone", "'C03 Dock", 'C02 StripeTissée vs values-table']) {
      expect(pixel.includes(cas), `${cas} was retired with its part`).toBe(false);
    }
    const app = read('src/v2/AppV2.tsx');
    for (const parti of ['StatusZone', 'C02StripeTissee', '<Dock']) expect(app.includes(parti), `${parti} left the console`).toBe(false);
  });
});
