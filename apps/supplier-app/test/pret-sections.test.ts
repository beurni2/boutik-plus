import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { telEnPaires } from '../src/commandes/telephone';

/**
 * PRET-SECTIONS + TEL-PAIRES (founder order 2026-08-09) — « on the prêt à
 * livrer screen … put each one in its section instead of leaving repère
 * section empty from repère information buyer gave and do not make them
 * editable. And also on the phone make spaced after 2 numbers like this
 * [numéro retiré, F-92]. »
 *
 * The DEFECT these pins hold shut: the compose fold used to seed zone/repère
 * with `useState(buyer?.contact?.… )` — but it mounts while the buyer row is
 * still loading (DetailPret passes null until its fetch lands), and useState
 * never re-seeds, so the buyer's repère arrived AFTER the seed and the section
 * stayed empty for ever. The fix is structural (no copy into state at all), so
 * the pins assert the STRUCTURE, per this repo's source-discipline idiom.
 */

const appDir = join(import.meta.dirname, '..');
const read = (f: string): string => readFileSync(join(appDir, f), 'utf8');

describe('TEL-PAIRES — the founder’s exact example, displayed', () => {
  it('formats a full number (his example, with the repos’ synthetic digits — F-92), and pairs partials the same way', () => {
    expect(telEnPaires('70123456')).toBe('70 12 34 56');
    expect(telEnPaires('701234')).toBe('70 12 34');
    expect(telEnPaires('7012345')).toBe('70 12 34 5');
  });

  it('is idempotent and normalizing — an already-spaced number (the PWA now sends them) renders identically', () => {
    expect(telEnPaires('70 12 34 56')).toBe('70 12 34 56');
    expect(telEnPaires('70-12-34-56')).toBe('70 12 34 56');
    expect(telEnPaires('+22670123456').startsWith('+')).toBe(true);
  });
});

describe('PRET-SECTIONS — the buyer’s words reach their sections, read-only, and cannot go stale', () => {
  const confier = read('src/commandes/confier.tsx');
  const screen = read('src/commandes/screen.tsx');

  it('the stale seed is GONE — nothing copies the buyer’s fields into useState', () => {
    // Scanned over CODE, not prose: the comment at the fix quotes the banned
    // pattern on purpose (the same law as the rider app's call-form pin).
    const code = confier.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    // eager AND lazy forms — useState(() => buyer…) seeds exactly as stalely
    expect(code).not.toMatch(/useState\((\(\)\s*=>\s*)?buyer/);
  });

  it('what she GAVE derives from the prop at render time — arriving late still lands in its section', () => {
    expect(confier).toMatch(/zoneDeLaCliente = avecLaVille\(buyer\?\.contact\?\.quartier\.trim\(\) \?\? ''\)/);
    expect(confier).toMatch(/repereDeLaCliente = buyer\?\.contact\?\.repere\.trim\(\) \?\? ''/);
  });

  it('VILLE (founder 2026-08-09) — her quartier carries « , Ouagadougou » unless she named the city herself', () => {
    expect(confier).toMatch(
      /avecLaVille = \(quartier: string\): string =>\s*quartier === '' \|\| \/ouaga\/i\.test\(quartier\) \? quartier : `\$\{quartier\}, Ouagadougou`/,
    );
  });

  it('PRET-SECTIONS-2 (founder 2026-08-09) — the Cliente block keeps the phone and her voice note ONLY', () => {
    // quartier/repère/zoneTo left the block: they live in their own labelled
    // sections in the compose fold; one fact on one card lives in one place.
    const bloc = screen.slice(screen.indexOf('function CarteCliente('), screen.indexOf('function PorteCleC('));
    expect(bloc).toContain("t('commandes.cliente_titre')");
    expect(bloc).toContain('telEnPaires(buyer.contact.phone)');
    expect(bloc).toContain('EcouterRepere');
    expect(bloc).not.toContain('buyer.contact.quartier');
    expect(bloc).not.toContain('buyer.contact.repere');
    expect(bloc).not.toContain('row.zoneTo');
  });

  it('her quartier renders as TEXT in its labelled section — never an editable Input', () => {
    // the read-only branch: label + value as Text
    // labelled through the SAME role-label idiom the card's other titles use
    // — one label voice per card, never a snowflake (verifier minor, fixed
    // in-build; BOUTIK-R2 phase 3a moved it to the pack's tokens)
    expect(confier).toMatch(
      /zoneDeLaCliente !== '' \? \(\s*<View style=\{\{ gap: SP\.x1 \}\}>\s*<Text style=\{ROLE\}>\{t\('confier\.zone'\)\}<\/Text>\s*<Text style=\{TITRE\}>\{zoneDeLaCliente\}<\/Text>/,
    );
    // and no typed field is ever bound to the buyer's own values
    expect(confier).not.toMatch(/<(?:Input|Field)[^>]*value=\{zoneDeLaCliente\}/);
    expect(confier).not.toMatch(/<(?:Input|Field)[^>]*value=\{repereDeLaCliente\}/);
  });

  it('CONFIER-AUTO (founder 2026-08-31) — the zone is the ONLY typed fallback left: no pin field, no repère field, no position display', () => {
    expect(confier).toMatch(/<Field label=\{t\('confier\.zone'\)\} value=\{zoneSaisie\}/);
    expect(confier).not.toContain("t('confier.repere')");
    expect(confier).not.toContain("t('confier.pin')");
    expect(confier).not.toContain("t('confier.position_cliente')");
  });

  it('CONFIER-AUTO — the composed task carries her values by itself: zone hers-first, landmark her words with HONEST fallbacks', () => {
    expect(confier).toMatch(/const zone = zoneDeLaCliente !== '' \? zoneDeLaCliente : zoneSaisie;/);
    // canon's Location.landmark is trimmed non-empty: her typed repère leads,
    // then the truthful sentences for a voice note or a bare confirmed point —
    // never a fabricated place name, never an empty string on the wire.
    expect(confier).toMatch(
      /const landmark =\s*repereDeLaCliente !== ''\s*\? repereDeLaCliente\s*: buyer\?\.contact\?\.audioRef !== undefined\s*\? t\('confier\.repere_voix'\)\s*: point !== undefined\s*\? t\('confier\.repere_gps'\)\s*: '';/,
    );
    // composer still sends zone/landmark from exactly these
    expect(confier).toMatch(/zone: zone\.trim\(\)/);
    expect(confier).toMatch(/landmark,/);
  });

  it('B1 — the fold is HANDED the live buyer row: the prop the whole fix turns on is pinned at its call site', () => {
    // The verifier mutated this exact prop to `buyer={null}` and 840 tests
    // stayed green while the founder's defect returned in full. The law this
    // file quotes — assert CALL SITES — applied to the one input that matters.
    // CONFIER-PLUS-TARD — the fold now comes in the riders desk's later file
    // (`m`); the call site and its prop are the same.
    expect(screen).toMatch(/<m\.ConfierCoursier\s+row=\{row\}\s+buyer=\{typeof buyer === 'object' \? buyer : null\}/);
  });

  it('the cliente phone renders THROUGH the pair formatter (call site, not the function’s existence)', () => {
    expect(screen).toMatch(/<Text style=\{NOM_FORT\}>\{telEnPaires\(buyer\.contact\.phone\)\}<\/Text>/);
    expect(screen).toMatch(/import \{[^}]*\btelEnPaires\b[^}]*\} from '\.\/telephone';/);
  });
});
