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
 *   · phase 2a (console frame + overview): the frame, the overview;
 *   · phase 2b (the product form): its four sections, their pieces, the
 *     photos card and the publish wrapper with its result pages;
 *   · phase 2b (the catalogue): the Produits rows and states, the product's
 *     page, its photo-adding page and the clip on both surfaces;
 *   · phase 3a (Commandes): the list with its stage tabs and rows, each
 *     order's page and every part it holds (hand to Séra, report a parcel,
 *     send back to Séra, the meeting-point map);
 *   · phase 3b (Livraisons): the riders desk with its four tabs, each course's
 *     and each rider's page, the rescue levers, the restrictions and « le
 *     coursier ne revient pas » (shared with the Commandes order page).
 *     No old part lost its last user in this phase, so no old check retires.
 *   · phase 4a (Fournisseurs): the supplier list, the add page and each
 *     supplier's own page with his card. The desk's old page title (C04) lost
 *     its last user with the desk's new header, and its check retired.
 *   · phase 4b (Revendeuses): the three tabs, the accounts list, each
 *     reseller's own page, the sales board and « Aider une cliente ». The old
 *     parts they replace (section heads, state pills, the code card) were
 *     drawn inside the console screen itself, never in the old kit, so no old
 *     check retires.
 *   · phase 4c (Paramètres): its four tabs — his five keys, « Aider une
 *     cliente » (moved from Revendeuses), the provisional limit and the
 *     services' last reads. The photo key and the limit left the console
 *     screen, already on the tokens there; no old check retires.
 *   · phase 5a (Finances + the protection fund room): the sales list with
 *     each sale's page, the refunds list, and the fund room's pages. The old
 *     category chip (C13) lost its last user with the old fund room, and its
 *     check retired.
 *   · phase 5b (Incidents): the room, the parts it holds, the desk's frame and
 *     the SOS strip above every page.
 *   · the last phase: the photo Studio (both screens and its collector), the
 *     « L'écran s'est arrêté » screen, and the old kit's four parts still in
 *     use (the full-screen photograph, the small order photograph, the short
 *     confirmations, the start-up blocks). The old buttons, banner, round
 *     back, header, photo tile and checklist lost their last users there, and
 *     their checks retired (C07, C08, C09, C11, C21, C27, C30, C34, C37, C39,
 *     C43; the Studio's and the start-up's screen rows).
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
  'src/fournisseur/question-deconnexion.tsx',
  'src/v2/cadre.tsx',
  'src/accueil/screen.tsx',
  'src/v2/screens2.tsx',
  'src/v2/formulaire-r2.tsx',
  'src/v2/carte-photos.tsx',
  'src/v2/lister-real.tsx',
  'src/v2/screens1.tsx',
  'src/v2/produits-real.tsx',
  'src/v2/ajout-photos.tsx',
  'src/v2/fiche-video.tsx',
  'src/v2/fiche-video.web.tsx',
  'src/commandes/screen.tsx',
  'src/commandes/confier.tsx',
  'src/commandes/signaler.tsx',
  'src/commandes/renvoyer-sera.tsx',
  'src/commandes/carte-pin.tsx',
  'src/coursiers/zone.tsx',
  'src/coursiers/leviers.tsx',
  'src/coursiers/exclusions.tsx',
  'src/coursiers/coursier-absent.tsx',
  'src/operations/fournisseurs.tsx',
  'src/operations/revendeuses.tsx',
  'src/operations/parametres.tsx',
  'src/gains/screen.tsx',
  'src/fonds/zone.tsx',
  // BOUTIK-R2 phase 5b — the Incidents room and the parts it holds, and the
  // desk's own frame (its last old-look piece, a section that did not load).
  'src/operations/screen.tsx',
  'src/incidents/zone.tsx',
  'src/alertes/section.tsx',
  'src/alertes/ligne.tsx',
  'src/alertes/historique.tsx',
  'src/alertes/renvoi.tsx',
  'src/colis-perdu/section.tsx',
  // …and the SOS strip above every page (pack F-72/F-73 keep it a strip).
  'src/sos/strip.tsx',
  // BOUTIK-R2 last phase — the photo Studio, the screen shown when a page
  // stops, and the old kit's file with only its four live parts and the icons.
  'src/v2/studio-real.tsx',
  'src/v2/studio-shoot.tsx',
  'src/v2/studio-shoot.web.tsx',
  'src/ui/limite-erreur.tsx',
  'src/v2/components.tsx',
];

/** The old look's style modules: a moved part imports none of them. */
const ANCIEN_MODULE = /from\s+'[^']*\/ui\/v2\/(?:palette|tokens|styles)'/;
/** …and the old look's names, should one arrive through another module. */
const ANCIEN_NOM = /\b(?:P|GEO|SCROLL|TNUM|PRESSED|C\d\d)\.[A-Za-z]|\brole\(/;
const COULEUR_ECRITE = /#[0-9A-Fa-f]{3,8}\b|rgba?\(|'(?:white|black|red|green|blue|grey|gray)'/;
/** A colour property set to anything that is not a token or `transparent`
 *  (`none` and a `string` type annotation are not colours either: the icon set). */
const COULEUR_HORS_JETON = /\b(?:color|backgroundColor|borderColor|border(?:Top|Bottom|Left|Right)Color|stroke)\s*[:=]\s*\{?\s*(?!R\.|TONE\[|fg\b|c\.actif\b|actif\b|'transparent'|["']none["']|string\b|kind\b|disabled\b|pressed\b|forme\b|tone\b|color\b|ty\(|TY\.)([A-Za-z'"#][^,}\s]*)/;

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
    // phase 2b: the five-step wizard's parts and their checks.
    for (const cas of ["'C15 Stepper", "'C19 MoneyBreakdown", "'C32 ProgressDots", "'C33 WizardFooter", "'C47 RecapCard", "'C48 PreviewRevendeuse", "sid: 'S20'", "sid: 'S21'", "sid: 'S22'", "sid: 'S23'", "sid: 'S24'", "sid: 'S25'"]) {
      expect(pixel.includes(cas), `${cas} was retired with its part`).toBe(false);
    }
    const parties = read('src/v2/components.tsx');
    for (const parti of ['export function Stepper', 'export function MoneyBreakdown', 'export const ProgressDots', 'export const WizardFooter', 'wizardCounter', 'export function OfferTile']) {
      expect(parties.includes(parti), `${parti} left the console`).toBe(false);
    }
    // phase 2b: the old product tile (C26) and the old names only the wizard
    // and the tile used, with their sweeps.
    for (const cas of ["'C26 ProductTile", "'C21', 'produitImg'", "'C21', 'preview'", "'C43', 'titleStep'"]) {
      expect(pixel.includes(cas), `${cas} was retired with its part`).toBe(false);
    }
    const styles = read('src/ui/v2/styles.ts');
    for (const nom of ['export const C26', 'produitImg:', 'preview: { size: 56']) expect(styles.includes(nom), `${nom} left with its part`).toBe(false);
    const jetons = read('src/ui/v2/tokens.ts');
    for (const nom of ['NetXL:', 'NetL:', 'StepperValue:', 'RecapNet:', 'ProduitPrix:', 'TileName:', 'stepperValue:', 'stepper:']) {
      expect(jetons.includes(nom), `${nom} left with its part`).toBe(false);
    }
    expect(read('src/ui/v2/palette.ts').includes('pauseBadge'), 'pauseBadge left with the tile').toBe(false);
    // phase 3a: the old stage chip (C12) left with the Commandes chips.
    expect(pixel.includes("'C12 ChipSegment"), 'C12 was retired with its part').toBe(false);
    expect(parties.includes('export const ChipSegment'), 'ChipSegment left the console').toBe(false);
    expect(styles.includes('export const C12'), 'C12 left with its part').toBe(false);
    expect(jetons.includes('chipSegment:'), 'its pressed scale left with it').toBe(false);
    expect(jetons.includes('ChipTxt:'), 'its type role left with it').toBe(false);
    // phase 4a: the old page title (C04) left with the desk's old header.
    expect(pixel.includes("'C04 PageTitle"), 'C04 was retired with its part').toBe(false);
    expect(parties.includes('export const PageTitle'), 'PageTitle left the console').toBe(false);
    expect(styles.includes('export const C04'), 'C04 left with its part').toBe(false);
    expect(jetons.includes('PageTitle:'), 'its type role left with it').toBe(false);
    // phase 5a: the old category chip (C13) left with the old fund room.
    expect(pixel.includes("'C13 ChipCategory"), 'C13 was retired with its part').toBe(false);
    expect(parties.includes('export const ChipCategory'), 'ChipCategory left the console').toBe(false);
    expect(styles.includes('export const C13'), 'C13 left with its part').toBe(false);
    expect(jetons.includes('chipCategory:'), 'its pressed scale left with it').toBe(false);
    // the last phase: the Studio's and the crash screen's old parts, the old
    // kit's dead parts, and the checks that watched them.
    for (const cas of ["describe('PROPERTY DIFF — C07", "'C08 BtnSoft", "'C09 BtnGhost", "'C11 BackBtn", "'C21 IconTile", "'C27 Banner", "'C30 Toast", "'C34 Skeleton", "'C37 MetersList", "'C39 Viewfinder", "'C43 HeaderStacked", "sid: 'S01'", "sid: 'S26'", "sid: 'S31'"]) {
      expect(pixel.includes(cas), `${cas} was retired with its part`).toBe(false);
    }
    for (const parti of ['C07BtnPrimary', 'export const BtnSoft', 'export const BtnGhost', 'export const BackBtn', 'export function Banner', 'export const MetersList', 'export const HeaderStacked', 'export function IconTile', 'export function Weave', 'export const Overline', 'export function Input', 'export const Card']) {
      expect(parties.includes(parti), `${parti} left the console`).toBe(false);
    }
    for (const nom of ['export const C08', 'export const C09', 'export const C11', 'export const C21', 'export const C27', 'export const C30', 'export const C34', 'export const C37', 'export const C39', 'export const C49', 'export const S05L', 'export const S17L']) {
      expect(styles.includes(nom), `${nom} left with its part`).toBe(false);
    }
    for (const nom of ['GLYPH_SHADOW', 'weaveS:', 'weaveM:', 'heroStudio:', 'BannerTxt:', 'ToastTxt:', 'tileHalfBtn:', 'back: 0.92']) {
      expect(jetons.includes(nom), `${nom} left with its part`).toBe(false);
    }
    const { existsSync } = require('node:fs') as typeof import('node:fs');
    expect(existsSync(join(appDir, 'src/ui/v2/components/C07BtnPrimary.tsx')), 'the old primary button file left').toBe(false);
  });
});
