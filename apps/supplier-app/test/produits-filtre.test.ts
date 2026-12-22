import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chipsProduits, duChoix, montreAttribution, TOUS } from '../src/v2/produits-filtre';

/**
 * PRODUITS-PAR-FOURNISSEUR — the founder monitors every supplier from his own
 * Produits screen. These are the decisions, pure; the read stays dumb.
 */

const MOI = 'supplier-founder-001';
const row = (name: string) => ({ offerId: `o-${name}`, productVersionId: `pv-${name}`, name, category: 'c', basePrice: 1, resellerCommission: 0, available: 1, assetRefs: [] }) as never;

describe('the chips — Tous, Vous, then the others', () => {
  it('folds his own id into « Vous » and sorts the rest', () => {
    const chips = chipsProduits([MOI, 'supplier-zoe-003', 'supplier-aicha-002'], MOI);
    expect(chips.map((c) => c.id)).toEqual([TOUS, '', 'supplier-aicha-002', 'supplier-zoe-003']);
    expect(chips[0]!.labelKey).toBe('produits.filtre_tous');
    expect(chips[1]!.labelKey).toBe('produits.filtre_vous');
    expect(chips[2]!.labelKey).toBeNull(); // ids are identifiers, not copy
  });

  it('NO OTHER SUPPLIER ⇒ NO CHIP ROW: a filter that cannot filter is chrome', () => {
    expect(chipsProduits([MOI], MOI)).toEqual([]);
    expect(chipsProduits([], MOI)).toEqual([]);
    expect(chipsProduits(['', MOI], MOI)).toEqual([]); // the '' sentinel is not a supplier
  });
});

describe('the choice — made in the whole list he holds, and it asks for nothing', () => {
  const tenue = [
    { supplierId: 'supplier-aicha-002', row: row('aicha-1') },
    { supplierId: MOI, row: row('mien-2') },
    { supplierId: MOI, row: row('mien-1') },
  ];
  const noms = (choix: string): string[] => duChoix(tenue, choix, MOI).map((r) => r.row.name);

  it('« Tous » is the whole list; « Vous » his own; a supplier hers — each in the list’s own order', () => {
    expect(noms(TOUS)).toEqual(['aicha-1', 'mien-2', 'mien-1']);
    expect(noms('')).toEqual(['mien-2', 'mien-1']); // loi 5: never re-sorted
    expect(noms('supplier-aicha-002')).toEqual(['aicha-1']);
    expect(noms('supplier-sans-produit-009')).toEqual([]);
  });

  it('each row keeps whose it is — the inventory’s own word', () => {
    expect(duChoix(tenue, '', MOI).map((r) => r.supplierId)).toEqual([MOI, MOI]);
  });
});

describe('the attribution line appears only when it teaches something', () => {
  it('one supplier ⇒ silent; more than one ⇒ shown', () => {
    expect(montreAttribution([MOI])).toBe(false);
    expect(montreAttribution([MOI, MOI])).toBe(false); // the same read twice is still one supplier
    expect(montreAttribution([MOI, 'supplier-aicha-002'])).toBe(true);
  });
});

describe('every key these chips can emit EXISTS in the catalog', () => {
  it('tous + vous, register-tagged', () => {
    const cat = JSON.parse(readFileSync(join(__dirname, '..', 'i18n', 'catalog.json'), 'utf8')) as Array<{ key: string; fr: string; register: string }>;
    const byKey = new Map(cat.map((e) => [e.key, e]));
    for (const k of ['produits.filtre_tous', 'produits.filtre_vous']) {
      const e = byKey.get(k);
      expect(e, `missing catalog key: ${k}`).toBeDefined();
      expect(e!.fr.length).toBeGreaterThan(0);
      expect(['neutral', 'money', 'selling']).toContain(e!.register);
    }
  });
});

/**
 * THE WIRING, pinned at the source (the repo idiom for screens with no RN
 * renderer): the decisions above are only worth anything if the screen
 * actually uses them.
 */
describe('the Produits screen wires the decisions, not a second copy of them', () => {
  const wrapper = readFileSync(join(__dirname, '..', 'src', 'v2', 'produits-real.tsx'), 'utf8');
  const screen = readFileSync(join(__dirname, '..', 'src', 'v2', 'screens1.tsx'), 'utf8');

  it('LISTE-TENUE-1 — ONE read, the inventory: no scoped list, no second road when it fails', () => {
    expect(wrapper).toContain('ops.listInventaire(opsKey)');
    expect(wrapper).not.toContain('listOffers');
    // Only a refused key is said as one; every other failure is « the list did not arrive ».
    expect(wrapper).toContain("setRead({ kind: inv.reason === 'bad_key' ? 'cle_refusee' : 'failed' });");
  });

  it('tapping a chip CHOOSES in the list he holds — it asks for no read', () => {
    expect(wrapper).toMatch(/setChoix\(c\.id\);\s*setMontres\(PAS_LISTE\);\s*\}\}/);
  });

  it('the attribution is passed ONLY when more than one supplier is on screen', () => {
    expect(wrapper).toContain('montreAttribution(choisies.map((a) => a.supplierId))');
  });

  it('no roster ⇒ no chip row, and the screen renders exactly as before', () => {
    // chipsProduits answers [] and the wrapper renders null for it.
    expect(wrapper).toMatch(/chips\.length === 0 \? null :/);
    expect(screen).toContain('{filtre}');
  });
});
