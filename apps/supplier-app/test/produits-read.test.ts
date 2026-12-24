import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bloc } from './_region.js';
import { HIDDEN_REASONS, type SupplierOfferRow } from '../src/supply/service';
import { resolveOperationsService, type InventaireResult } from '../src/operations/service';
import { galleryPhotos, produitsView, hiddenSentence, photoSlot, photoUri, type ProduitsRead, type HiddenReason } from '../src/supply/produits-view';
import { catalog } from '../src/i18n';

/**
 * PRODUITS-READ-1 — Produits reads the service (founder rulings 2026-07-25).
 *
 * WHAT EACH KIND OF ASSERTION HERE IS, stated so the weaker instrument cannot be
 * mistaken for the stronger one later (standing rule, JOURNAL 2026-07-25):
 *   · the boundary reader is tested BY VALUE — real inputs, real outputs.
 *   · the screen-level properties are SOURCE-TEXT CAPABILITY CHECKS. This repo
 *     has no RN renderer, so there is no test here that renders Produits and
 *     reads a tile. Each is labelled `[source-text check]`.
 */

const appDir = join(import.meta.dirname, '..');
const screens1 = readFileSync(join(appDir, 'src/v2/screens1.tsx'), 'utf8');
const produits = readFileSync(join(appDir, 'src/v2/produits-real.tsx'), 'utf8');
const shell = readFileSync(join(appDir, 'src/v2/AppV2.tsx'), 'utf8');
const keys = new Set(catalog.map((e) => e.key));

const row = (over: Record<string, unknown> = {}) => ({
  offerId: 'o-1', productVersionId: 'pv-1', name: 'Bazin', category: 'textile',
  basePrice: 10_000, resellerCommission: 750, available: 10, assetRefs: [], supplierId: 'sup-1', ...over,
});

/** What the console's one product read hands the screen when the service answers `body`. */
async function lire(body: unknown): Promise<InventaireResult> {
  vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'http://offer.test');
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body) ?? 'null', { status: 200 }));
  return resolveOperationsService()!.listInventaire('cle-ops');
}
const lireUne = async (over: Record<string, unknown>): Promise<SupplierOfferRow> => {
  const lu = await lire({ items: [row(over)] });
  if (!lu.ok || lu.rows.length !== 1) throw new Error(`not read: ${JSON.stringify(lu)}`);
  return lu.rows[0] as SupplierOfferRow;
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** LISTE-TENUE-1 — these ran on the scoped list's reader; that road is gone, and
 *  the inventory's reader answers for the same promises. A half-written ROW is
 *  its own law here, dropped and never drawn: rendu-inventaire-prix walks it. */
describe('THE BOUNDARY READER — validated, never cast (money and stock cross here)', () => {
  it('accepts the real envelope and preserves every field, including the honest empties', async () => {
    const lu = await lireUne({});
    expect(lu.basePrice).toBe(10_000);
    expect(lu.assetRefs).toEqual([]);
    expect('variantsNote' in lu).toBe(false);
    expect('hiddenReason' in lu).toBe(false);
  });

  it('an UNKNOWN hiddenReason is kept HIDDEN, cause unnamed — never read as live, never a confident wrong cause', async () => {
    // Founder ruling « pas de photo, pas en vente »: a newer Worker's rung must not show here as on sale.
    for (const bad of ['', 'offer_exploded', 'OFFER_NOT_EFFECTIVE']) {
      const lu = (await lireUne({ hiddenReason: bad })).hiddenReason;
      expect(lu, bad).toBeDefined();
      expect(hiddenSentence(lu!), bad).toBe('produits.hors_fenetre');
    }
    // the real ones survive
    for (const good of HIDDEN_REASONS) expect((await lireUne({ hiddenReason: good })).hiddenReason, good).toBe(good);
  });

  it('carries variantsNote and hiddenReason through VERBATIM when present', async () => {
    const lu = await lireUne({ variantsNote: 'S, M, L', hiddenReason: 'offer_not_effective', assetRefs: ['media/a'] });
    expect(lu.variantsNote).toBe('S, M, L'); // NOT reformatted to 'S · M · L'
    expect(lu.hiddenReason).toBe('offer_not_effective');
    expect(lu.assetRefs).toEqual(['media/a']);
  });

  it('REFUSES everything that is not a list — a 2xx of the wrong shape is a read FAILURE, not an empty shop', async () => {
    for (const bad of [null, undefined, 'ok', [], 42, { asOf: '2026-07-25T08:00:00.000Z' }, { items: {} }]) {
      expect(await lire(bad), JSON.stringify(bad)).toEqual({ ok: false, reason: 'unreachable' });
    }
  });
});

describe('THE TWO EMPTY-LOOKING FACTS ARE NEVER THE SAME SENTENCE — BY VALUE (founder condition)', () => {
  /**
   * REWRITTEN. The first version asserted the ORDER of branches in the source,
   * and a planted fall-through defect walked straight past it — structure, not
   * substance, one slice after the standing rule. The decision is now pure
   * (`supply/produits-view.ts`) and this puts a state IN and reads the sentence
   * OUT.
   */
  const rows = [row()] as unknown as SupplierOfferRow[];

  it('A FAILED READ NEVER SAYS « vous n’avez pas encore de produit » — cached or not', () => {
    for (const cached of [null, rows]) {
      const v = produitsView({ kind: 'failed' }, cached);
      expect(v.kind).toBe('failed');
      if (v.kind !== 'failed') throw new Error('expected failed');
      expect(v.message).toBe('produits.lecture_echec');
      expect(JSON.stringify(v)).not.toContain('produits.vide');
    }
  });

  it('ONLY a successful read with zero rows says the shop is empty', () => {
    const v = produitsView({ kind: 'ok', rows: [] }, null);
    expect(v).toEqual({ kind: 'empty', message: 'produits.vide' });
    // and a successful read with rows says neither sentence
    const list = produitsView({ kind: 'ok', rows }, null);
    expect(list.kind).toBe('list');
    expect(JSON.stringify(list)).not.toContain('produits.vide');
    expect(JSON.stringify(list)).not.toContain('produits.lecture_echec');
  });

  it('EVERY state maps to exactly ONE message, and no two states share one', () => {
    const states: ProduitsRead[] = [
      { kind: 'loading' }, { kind: 'not_configured' }, { kind: 'failed' }, { kind: 'ok', rows: [] },
    ];
    const msgs = states.map((st) => (produitsView(st, null) as { message?: string }).message);
    expect(msgs).toEqual([
      'produits.chargement', 'produits.non_configure', 'produits.lecture_echec', 'produits.vide',
    ]);
    expect(new Set(msgs).size).toBe(msgs.length); // no sentence does double duty
  });

  it('A STALE LIST NEVER TRAVELS WITHOUT ITS LABEL — the two are one decision', () => {
    const withCache = produitsView({ kind: 'failed' }, rows);
    if (withCache.kind !== 'failed') throw new Error('expected failed');
    expect(withCache.staleRows).toEqual(rows);
    expect(withCache.staleMessage).toBe('produits.lecture_echec_cache'); // never null when rows exist
    const noCache = produitsView({ kind: 'failed' }, null);
    if (noCache.kind !== 'failed') throw new Error('expected failed');
    expect(noCache.staleRows).toBeNull();
    expect(noCache.staleMessage).toBeNull(); // and never a label with nothing to label
  });

  it('a successful read NEVER shows the stale list — success replaces, it does not append', () => {
    const v = produitsView({ kind: 'ok', rows: [] }, rows);
    expect(v).toEqual({ kind: 'empty', message: 'produits.vide' }); // the cache is not consulted
  });

  it('every message key it can emit resolves in the catalog', () => {
    for (const k of ['produits.chargement', 'produits.non_configure', 'produits.lecture_echec', 'produits.vide', 'produits.lecture_echec_cache']) {
      expect(keys.has(k), k).toBe(true);
    }
  });
});

describe('OPTION (b) — Produits holds NO BINDING to seed data [source-text CAPABILITY check, not an absence proof]', () => {
  /**
   * NAMED AS THE WEAKER INSTRUMENT ON PURPOSE (founder condition). This proves
   * the SCREEN cannot reach a mock. The ABSENCE PROOF it left owed « when
   * Commandes converts off the seed » is PAID (LISTER-VRAI-1, 2026-09-30): the
   * seed is deleted, and scripts/gates/web-artifact-checks.mjs scans the REAL
   * exported page for its strings — each measured present before, absent after.
   */
  it('S03Produits reads neither st.products nor st.porder', () => {
    const start = screens1.indexOf('export function S03Produits');
    const end = screens1.indexOf('export function SOffreFiche');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = screens1.slice(start, end);
    expect(body).not.toContain('st.products');
    expect(body).not.toContain('st.porder');
    expect(body).not.toContain('SEED_PRODUCTS');
    // it renders from the rows it is HANDED
    expect(body).toMatch(/rows: readonly SupplierOfferRow\[\]/);
  });

  it('the shell routes Produits to the REAL wrapper, not the demo screen', () => {
    expect(shell).toMatch(/st\.tab === 'produits' \?[\s\S]{0,600}<SProduitsReal/);
    expect(shell).not.toMatch(/<S03Produits st=/);
  });

  it('THE SEED IS GONE — nothing is left to bind to, and the page is scanned for it', () => {
    const seed = readFileSync(join(appDir, 'src/v2/seed.ts'), 'utf8');
    expect(seed).not.toMatch(/export const SEED_/);
    expect(screens1).not.toContain('S07Commandes');
    const checks = readFileSync(join(appDir, '../../scripts/gates/web-artifact-checks.mjs'), 'utf8');
    expect(bloc(checks, 'export const NEVER_IN_A_WEB_PAGE', '];')).toContain("'CMD-2417'");
  });
});

describe('THE ROW DROPPED EVERY FIELD WITH NO REAL SOURCE [source-text check]', () => {
  // BOUTIK-R2 phase 2b: the big OfferTile became the pack's Produits row
  // (`RangeeProduit`, screens1.tsx). The same three promises moved with it.
  const rangee = (): string => {
    const start = screens1.indexOf('function RangeeProduit');
    expect(start, 'the row component moved — re-anchor this pin').toBeGreaterThan(-1);
    return screens1.slice(start, screens1.indexOf('export function', start + 10));
  };

  it('the row takes no glyph, no gradient, no paused — and the demo ProductTile and the old OfferTile are gone', () => {
    const body = rangee();
    expect(body.length, 'the sliced body must contain the whole component').toBeGreaterThan(500);
    for (const dead of ['glyph', 'bg:', 'paused', 'mod']) {
      expect(body, `the row must not take ${dead}`).not.toContain(dead);
    }
    const components = readFileSync(join(appDir, 'src/v2/components.tsx'), 'utf8');
    // LISTER-VRAI-1 (« make room »): the demo tile had zero call sites and is
    // deleted with the demo board; the old OfferTile left with phase 2b.
    expect(components).not.toContain('ProductTile');
    expect(components).not.toContain('OfferTile');
  });

  it('the row renders the SLOT it is handed — it decides no photo sentence itself', () => {
    const body = rangee();
    // no hardcoded key: it states `photo.message`, chosen by `photoSlot`
    expect(body).toMatch(/tr\(photo\.kind === 'photo' \? 'produits\.photo_non_configure' : photo\.message\)/);
    expect(body).not.toMatch(/tr\('produits\.sans_photo'\)/);
    // and a broken fetch lands on the designed state, not an empty box
    expect(body).toContain('onError={() => setBroken(true)}');
  });

});

describe('THE CACHE IS IN MEMORY ONLY [source-text check]', () => {
  it('the shell holds it in a ref, and nothing writes it to storage', () => {
    expect(shell).toMatch(/useRef<ProduitsCache>\(\{ rows: null, asOf: null \}\)/);
    for (const persist of ['AsyncStorage', 'SecureStore', 'expoDocumentStore', 'DurableQueue', 'writeAsStringAsync']) {
      expect(produits, `the cache must not be persisted via ${persist}`).not.toContain(persist);
    }
  });
});

describe('THE HIDDEN SENTENCE — mapped PURELY, and true of every reason it answers', () => {
  /**
   * Verifier finding: nothing asserted this mapping, so swapping the two
   * sentences would have left all 377 tests green — and `t()` THROWS on a
   * missing key, so a typo is a blank screen for a seller whose offer just went
   * dark. Now the mapping is a pure function and every key it can emit is
   * asserted to resolve.
   */
  it('every ladder reason maps to a key that RESOLVES — t() throws on a miss', () => {
    const reasons: HiddenReason[] = [
      'product_not_active', 'product_not_approved', 'offer_not_active', 'offer_not_effective', 'stock_unconfirmed',
    ];
    for (const r of reasons) {
      const key = hiddenSentence(r);
      expect(keys.has(key), `${r} -> ${key}`).toBe(true);
    }
  });

  it('THE WINDOW SENTENCE IS TRUE OF BOTH HALVES — it must not claim the date has PASSED', () => {
    // `projection.ts` gives `offer_not_effective` for `now < effective` TOO —
    // the clock-skew case authoring.ts backdates for. A « dépassé sa date »
    // sentence would be the inverse of the fact for a seller on a fast phone.
    const fr = catalog.find((e) => e.key === hiddenSentence('offer_not_effective'))!.fr;
    expect(fr).toBe('Les revendeuses ne voient pas cette offre en ce moment.');
    expect(fr).not.toMatch(/dépass|expir|périmé/i);       // no false past-tense claim
    expect(fr).not.toMatch(/renouvel|prolong|réactiv/i);  // and still no remedy promised
  });

  it('the three taken-down reasons share ONE sentence, and it promises nothing either', () => {
    for (const r of ['product_not_active', 'product_not_approved', 'offer_not_active'] as HiddenReason[]) {
      expect(hiddenSentence(r)).toBe('produits.retiree');
    }
    const fr = catalog.find((e) => e.key === 'produits.retiree')!.fr;
    expect(fr).toBe("Cette offre n'est plus en ligne.");
    expect(fr).not.toMatch(/renouvel|prolong|réactiv|relanc/i);
  });
});

describe('PHOTO-À-TRAITER — the thumbnail url, two-state on purpose', () => {
  /**
   * `photoUri` is `photoSlot`'s counterpart for a 54px order-row vignette, and
   * it deliberately collapses the three facts above into two: at that size
   * there is no room for the sentence that tells « he uploaded none » apart
   * from « we cannot fetch it », so both become « no picture » and the row
   * renders as it always has.
   *
   * ⚠ ASSERTED BY VALUE because nothing else could reach it (verifier MAJOR):
   * the screen walk sets a media base unconditionally and the seam test is
   * server-side, so the null-base branch — the one that decides whether an
   * unconfigured console shows a broken image — was proven by reading only.
   */
  it('NO configured media base is null — never a url with « null » in it', () => {
    expect(photoUri('media/hero-bazin', null)).toBeNull();
  });

  it('an empty or blank ref is null WHATEVER the config', () => {
    for (const base of [null, 'https://media.example']) {
      expect(photoUri('', base)).toBeNull();
      expect(photoUri('   ', base)).toBeNull();
    }
  });

  it('a real ref with a real base builds the url, with exactly one separator', () => {
    expect(photoUri('media/hero-bazin', 'https://media.example')).toBe('https://media.example/media/hero-bazin?v=thumb');
  });

  it('a ref with stray whitespace is TRIMMED into the url, not interpolated raw', () => {
    // Deciding on the trimmed string and interpolating the untrimmed one is
    // how a url ships with a space in it and 404s for reasons nobody can see.
    expect(photoUri('  media/hero-bazin  ', 'https://media.example')).toBe('https://media.example/media/hero-bazin?v=thumb');
  });

  /**
   * THUMB-PRODUIT-1 (founder 2026-08-11 — « fix the full size photograph »).
   * THE ROW ASKS FOR THE VIGNETTE, and the FICHE DOES NOT. Both halves are the
   * assertion: a `?v=thumb` missing from the row is the founder's bug back, and
   * a `?v=thumb` on the fiche would put a 320 px file behind a full-bleed
   * photograph — the cheap-software failure §5 forbids from the other side.
   */
  it('the 54px row asks for the VIGNETTE; the product tile still asks for the photograph', () => {
    expect(photoUri('media/hero-bazin', 'https://media.example')).toContain('?v=thumb');
    const slot = photoSlot(['media/hero-bazin'], 'https://media.example');
    expect(slot.kind).toBe('photo');
    expect(slot.kind === 'photo' && slot.uri).toBe('https://media.example/media/hero-bazin');
  });
});

describe('THE PHOTO SLOT — three facts, three answers (never « Sans photo » for a config failure)', () => {
  it('no refs is an honest absence, WHATEVER the config', () => {
    for (const base of [null, 'https://media.example']) {
      expect(photoSlot([], base)).toEqual({ kind: 'none', message: 'produits.sans_photo' });
      expect(photoSlot([''], base)).toEqual({ kind: 'none', message: 'produits.sans_photo' });
      expect(photoSlot(['   '], base)).toEqual({ kind: 'none', message: 'produits.sans_photo' });
    }
  });

  it('HE HAS PHOTOGRAPHS AND WE CANNOT FETCH THEM is a DIFFERENT sentence', () => {
    const out = photoSlot(['media/hero'], null);
    expect(out).toEqual({ kind: 'unavailable', message: 'produits.photo_non_configure' });
    // the two must never be the same claim
    expect(out.kind).not.toBe('none');
    expect((out as { message: string }).message).not.toBe('produits.sans_photo');
  });

  it('a real ref with a real base builds the URL, with exactly one separator', () => {
    expect(photoSlot(['media/hero'], 'https://media.example')).toEqual({
      kind: 'photo', uri: 'https://media.example/media/hero',
    });
  });

  it('both photo-slot messages resolve in the catalog', () => {
    for (const k of ['produits.sans_photo', 'produits.photo_non_configure']) expect(keys.has(k), k).toBe(true);
  });
});

describe('EVERY KEY THIS SLICE CAN EMIT RESOLVES — t() throws, so a typo is a blank screen', () => {
  it('all of them, enumerated', () => {
    const emitted = [
      'produits.chargement', 'produits.non_configure', 'produits.lecture_echec',
      'produits.lecture_echec_cache', 'produits.vide', 'produits.reessayer',
      'produits.sans_photo', 'produits.photo_non_configure', 'produits.hors_fenetre', 'produits.retiree',
    ];
    for (const k of emitted) expect(keys.has(k), k).toBe(true);
    // and the retired sentence is GONE, not left to be picked up again
    expect(keys.has('produits.expiree')).toBe(false);
  });
});

describe('THE FICHE GALLERY — wire order, labelled by position, master never rendered', () => {
  const REFS = ['media/hero-sq', 'media/hero-vert', 'media/proof', 'media/d1', 'media/d2'];

  it('maps every LISTED ref in wire order — the vertical hero is not one of them', () => {
    // PIN EVOLVED (founder order 2026-08-03: « there is 2 hero cards on photos,
    // Hero and Hero (vertical) remove one »). His Studio takes ONE hero shot;
    // crops.ts renders two crops of it because canon requires heroSquare AND
    // heroVertical. Listing both showed him the same photograph twice.
    const out = galleryPhotos(REFS, 'https://m.example');
    expect(out.map((p) => p.label)).toEqual(['Héro', 'Preuve', 'Détail 1', 'Détail 2']);
    expect(out[0]!.uri).toBe('https://m.example/media/hero-sq');
    // the vertical crop appears NOWHERE in the listing…
    expect(JSON.stringify(out)).not.toContain('hero-vert');
    // …and exactly one card is dropped, so a détail is never swallowed with it
    expect(out).toHaveLength(REFS.length - 1);
  });

  it('THE ASSET STILL EXISTS — this is a listing rule, not a contracts change', () => {
    // What the founder asked for was to stop SEEING two cards. The vertical
    // crop is still captured, uploaded and carried on the wire: canon's
    // ProductAssets requires it and Shop+ may render it. Removing it from the
    // wire would be a `contracts/` change and is not mine to make — so this
    // asserts the boundary: the INPUT still carries the ref, the OUTPUT hides
    // it. If a later edit "cleans up" by dropping the ref upstream, the input
    // side of this test is where that shows.
    const out = galleryPhotos(REFS, 'https://m.example');
    expect(REFS).toContain('media/hero-vert'); // still on the wire, by construction
    expect(out.some((p) => p.uri.includes('hero-vert'))).toBe(false); // just not listed
  });

  it('a SHORT list still labels correctly — hero + proof only, no phantom détail', () => {
    // The index it drops is positional, so the two-ref case is the one that
    // would break first if the wire order ever stopped being guaranteed.
    const out = galleryPhotos(['media/hero-sq', 'media/hero-vert'], 'https://m.example');
    expect(out.map((p) => p.label)).toEqual(['Héro']);
    expect(out.map((p) => p.uri)).toEqual(['https://m.example/media/hero-sq']);
  });

  it('no photographs is an EMPTY gallery — never placeholder tiles', () => {
    expect(galleryPhotos([], 'https://m.example')).toEqual([]);
  });

  it('no configured media base renders NOTHING rather than broken images', () => {
    expect(galleryPhotos(REFS, null)).toEqual([]);
  });

  it('a private/ ref NEVER renders — belt and braces under the wire-order guarantee', () => {
    const out = galleryPhotos(['private/device/abc', 'media/hero-sq'], 'https://m.example');
    expect(out.map((p) => p.uri)).toEqual(['https://m.example/media/hero-sq']);
    expect(JSON.stringify(out)).not.toContain('private/');
  });
});

describe('OFFER-DELETE-1 — the fiche’s confirm walk [source-text checks; house rule: no RN renderer]', () => {
  /**
   * Verifier finding 2026-07-27: the delete surface shipped with zero app-side
   * tests. These are capability checks against the source, the same instrument
   * the rest of this file uses — each asserts a guard EXISTS in the code, not
   * that a renderer walked it.
   */
  it('every supprimer key the fiche cites exists in the catalog — nine, both ways', () => {
    const cited = [...screens1.matchAll(/'(produits\.supprimer[a-z_]*)'/g)].map((m) => m[1]!);
    // the seventh (CLE-FONDATEUR-1): why the delete is not offered without the photo key;
    // the eighth (REMBOURSABLE-1, F-33): a buyer is paying for a unit right now
    // the ninth: an order of this product is still on the road
    expect(new Set(cited).size).toBe(9);
    for (const k of cited) expect(keys.has(k), k).toBe(true);
    // and no orphan supprimer key sits in the catalog waiting to drift
    const inCatalog = [...keys].filter((k) => k.startsWith('produits.supprimer'));
    expect(new Set(inCatalog)).toEqual(new Set(cited));
  });

  it('NEVER a one-tap destruction: the first press only ARMS the confirm step', () => {
    expect(screens1).toContain("onPress={() => setDel('confirm')}");
    // the destructive call lives only inside runDelete, behind the pending guard
    expect(screens1).toContain("if (onDelete === undefined || del === 'pending') return;");
    const callsOfOnDelete = screens1.match(/await onDelete\(\)/g) ?? [];
    expect(callsOfOnDelete).toHaveLength(1);
  });

  it('« Garder ce produit » is UNREACHABLE while pending — no cancel mid-delete', () => {
    // the cancel button renders only under the not-pending guard
    expect(screens1).toMatch(/del !== 'pending' && \(\s*<Btn label=\{tr\('produits\.supprimer_non'\)\} kind="secondary"/);
  });

  it('no service ⇒ NO delete UI: the fiche gates the whole block on onDelete presence', () => {
    expect(screens1).toContain('{onDelete !== undefined && (');
    // CLE-FONDATEUR-1 — and no photo key for a product WITH photos ⇒ no delete
    // either, with the sentence saying why (walked in rendu-cle-fondateur).
    expect(produits).toContain("{...(service === null || clePhotosManquante ? {} : { onDelete: deleteOpen })}");
  });

  it('success TAKES THE ROW OUT of the list he holds before the re-read — a deleted row never renders from memory', () => {
    expect(produits).toMatch(/rows: cache\.current\.rows\?\.filter\(\(r\) => r\.row\.offerId !== offerId\) \?\? null \};\n\s*void load\(\);\n\s*return true;/);
    // and the command is minted like every other write, with all three identifiers
    expect(produits).toContain('commandId: mintCommandId(),');
    expect(produits).toContain('offerId: openOffer.offerId,');
    expect(produits).toContain('productVersionId: openOffer.productVersionId,');
  });
});

describe('PAS DE PHOTO — no photo, not on sale: the console says so, and an unknown reason never reads as live', () => {
  it('no_photo reads through as its own reason and maps to its own sentence, word for word', async () => {
    expect((await lireUne({ hiddenReason: 'no_photo' })).hiddenReason).toBe('no_photo');
    expect(hiddenSentence('no_photo')).toBe('produits.pas_de_photo');
    expect(catalog.find((e) => e.key === 'produits.pas_de_photo')?.fr).toBe(
      'Pas de photo : les revendeuses ne voient pas cette offre. Elle revient en ligne dès que vous ajoutez une photo.',
    );
  });

  it('ARRET-CATEGORIE-1 — a category he stopped reads as his own act, with the page where he takes it back, word for word', async () => {
    expect((await lireUne({ hiddenReason: 'category_stopped' })).hiddenReason).toBe('category_stopped');
    expect(hiddenSentence('category_stopped')).toBe('produits.categorie_arretee');
    const fr = catalog.find((e) => e.key === 'produits.categorie_arretee')?.fr;
    expect(fr).toBe('Vous avez arrêté la vente de cette catégorie. Pour la rouvrir : Paramètres, onglet Arrêter les ventes.');
    // the page and the tab it names are the ones he sees
    expect(fr).toContain(catalog.find((e) => e.key === 'console.nav_parametres')!.fr);
    expect(fr).toContain(catalog.find((e) => e.key === 'arret.onglet')!.fr);
  });

  it('the inventory road passes reasons through as text: an unknown one still gets a sentence that RESOLVES — t() throws on a miss', () => {
    const key = hiddenSentence('offer_exploded' as HiddenReason);
    expect(key).toBe('produits.hors_fenetre');
    expect(keys.has(key)).toBe(true);
  });
});
