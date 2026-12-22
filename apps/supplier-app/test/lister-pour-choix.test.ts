import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync as readSrc } from 'node:fs';
import { chipChoisi, chipsFournisseurs, lireFournisseurs, lireNoms, pourFournisseurHintKey, type FournisseursRead } from '../src/v2/lister-pour-choix';
import { supplierPourPublication } from '../src/v2/lister-pour';

/**
 * LISTER-POUR-2 — the supplier picker's pure decisions.
 *
 * What must hold: « Vous » leads and his own id is FOLDED into it (two chips
 * meaning the same publication is a failed 5-second test); every other active
 * supplier gets exactly one chip, sorted for French eyes; and every read
 * state — including the two failures — names its own hint, so the screen can
 * never show a list-shaped silence.
 */

describe('chipsFournisseurs — « Vous » first, one chip per OTHER supplier', () => {
  it('folds his own id into « Vous » instead of showing it twice', () => {
    const chips = chipsFournisseurs(['supplier-founder-001', 'supplier-aicha-002'], 'supplier-founder-001');
    expect(chips.map((c) => c.id)).toEqual(['', 'supplier-aicha-002']);
    expect(chips[0]!.labelKey).toBe('publier.pour_chips_vous');
    expect(chips[1]!.labelKey).toBeNull();
  });

  it('dedupes, drops the empty sentinel, and sorts the others fr-wise', () => {
    const chips = chipsFournisseurs(
      ['supplier-zoe', 'supplier-aicha', '', 'supplier-zoe', 'supplier-éla'],
      'supplier-founder-001',
    );
    // '' is « Vous » itself, never a second anonymous chip; 'é' sorts with 'e'
    // under fr collation rather than after 'z' (the byte-order failure).
    expect(chips.map((c) => c.id)).toEqual(['', 'supplier-aicha', 'supplier-éla', 'supplier-zoe']);
  });

  it('an empty roster still yields « Vous » — the picker is never blank', () => {
    const chips = chipsFournisseurs([], 'supplier-founder-001');
    expect(chips).toEqual([{ id: '', labelKey: 'publier.pour_chips_vous', nom: '' }]);
  });

  // LISTER-POUR-VOUS — founder, 2026-12-22: « put supplier name instead of F-0001 ».
  it('a supplier is called by the name on their card; the tap still carries the number', () => {
    const chips = chipsFournisseurs(['F-0002', 'F-0001'], 'supplier-founder-001', { 'F-0001': 'Awa Ouédraogo', 'F-0002': ' Moussa ' });
    expect(chips.slice(1)).toEqual([
      { id: 'F-0001', labelKey: null, nom: 'Awa Ouédraogo' },
      { id: 'F-0002', labelKey: null, nom: 'Moussa' },
    ]);
  });

  it('no name to show, or a blank one: the number stands, never an empty chip', () => {
    expect(chipsFournisseurs(['F-0001', 'F-0002'], 'supplier-founder-001', { 'F-0002': '  ' }).map((c) => c.nom)).toEqual(['', 'F-0001', 'F-0002']);
  });

  it('namesakes keep their number after the name, and only they do — two chips never read the same', () => {
    const chips = chipsFournisseurs(['F-0001', 'F-0002', 'F-0003'], 'supplier-founder-001', { 'F-0001': 'Awa', 'F-0002': 'Moussa', 'F-0003': 'AWA ' });
    expect(chips.slice(1).map((c) => c.nom)).toEqual(['Awa · F-0001', 'Moussa', 'AWA · F-0003']);
  });

  it('the same name typed on two phones (one accent, two ways to write it) is the same name', () => {
    const chips = chipsFournisseurs(['F-0001', 'F-0002'], 'supplier-founder-001', { 'F-0001': 'Zo\u00e9', 'F-0002': 'Zoe\u0301' });
    expect(chips.slice(1).map((c) => c.nom.normalize('NFC'))).toEqual(['Zoé · F-0001', 'Zoé · F-0002']);
  });

  it('a namesake whose access is cut is not on the picker, so she needs no number', () => {
    expect(chipsFournisseurs(['F-0001'], 'supplier-founder-001', { 'F-0001': 'Awa', 'F-0002': 'Awa' }).map((c) => c.nom)).toEqual(['', 'Awa']);
  });
});

/**
 * THE DoD INVARIANT ITSELF — « the selection that publishes is exactly the one
 * he sees marked » (verifier BLOCKER 2026-08-02: it was not, and NOTHING in
 * this suite noticed — the picker's whole wiring could be deleted and 601/601
 * stayed green). The marking is now DERIVED, so it can be asserted against the
 * real publish rule rather than against a copy of it.
 */
describe('chipChoisi — the marked chip IS the supplier that publishes', () => {
  const SIEN = 'supplier-founder-001';

  it('for every value he can hold, the marked chip resolves to the SAME supplier as the publish', () => {
    for (const valeur of ['', '   ', SIEN, `  ${SIEN}  `, 'supplier-aicha-002', '  supplier-aicha-002  ', 'Supplier-AICHA-002']) {
      const marque = chipChoisi(valeur, SIEN);
      const publie = supplierPourPublication(valeur, SIEN);
      // A chip id of '' IS « Vous », which publishes for himself.
      const supplierDuChip = marque === '' ? SIEN : marque;
      expect(supplierDuChip, `mismatch for ${JSON.stringify(valeur)}`).toBe(publie);
    }
  });

  it('typing his OWN id marks « Vous » — never a picker with nothing chosen', () => {
    expect(chipChoisi(SIEN, SIEN)).toBe('');
    expect(chipChoisi(`  ${SIEN} `, SIEN)).toBe('');
  });

  it('the marked chip EXISTS among the chips — a marking that points at nothing is a lie', () => {
    for (const valeur of ['', SIEN, 'supplier-aicha-002']) {
      const chips = chipsFournisseurs(['supplier-aicha-002', 'supplier-zoe-003', valeur], SIEN);
      expect(chips.some((c) => c.id === chipChoisi(valeur, SIEN)), `no chip for ${JSON.stringify(valeur)}`).toBe(true);
    }
  });

  it('the screen MARKS with chipChoisi and PUBLISHES the same value — the two-copy defect cannot return', () => {
    const screens2 = readSrc(new URL('../src/v2/screens2.tsx', import.meta.url), 'utf8');
    // The marking reads the SAME `fournisseur.value` the wrapper publishes…
    expect(screens2).toContain('actif={chipChoisi(fournisseur.value, fournisseur.sienId) === c.id}');
    // …and the tap writes through the single setter, with no local mirror.
    expect(screens2).toContain('onPress={() => fournisseur.onChange(c.id)}');
    expect(screens2, 'a second copy of the selection is back').not.toMatch(/pourSel/);
    const lister = readSrc(new URL('../src/v2/lister-real.tsx', import.meta.url), 'utf8');
    // The wrapper's ONE value feeds the screen and the session alike.
    expect(lister).toContain('session.current.pourFournisseur = v;');
    expect(lister).toContain('value: pour,');
  });
});

/**
 * « Un instant… » must never be the last word. Three ways the read dies, one
 * honest destination — and the hanging body is the one this project's own
 * environment makes routine.
 */
describe('lireFournisseurs — the read is BOUNDED, and every failure is named', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a successful read becomes the liste, ids in wire order', async () => {
    const ops = { listCodes: async () => ({ ok: true, codes: [{ supplierId: 'b', mintedAt: 't', revelable: true }, { supplierId: 'a', mintedAt: 't', revelable: true }] }) as const };
    await expect(lireFournisseurs(ops, 'KEY')).resolves.toEqual({ kind: 'liste', ids: ['b', 'a'], coupes: [] });
  });

  it('a cut supplier leaves the list, and is told apart from one the book never held', async () => {
    const ops = { listCodes: async () => ({ ok: true, codes: [{ supplierId: 'a', mintedAt: 't', revelable: true }, { supplierId: 'b', mintedAt: 't', revokedAt: 'u', revelable: false }] }) as const };
    await expect(lireFournisseurs(ops, 'KEY')).resolves.toEqual({ kind: 'liste', ids: ['a'], coupes: ['b'] });
  });

  it('LISTER-POUR-VOUS — the names: read by number; refused, thrown or hanging, the read says so and never holds the form', async () => {
    const lus = { listSupplierContacts: async () => ({ ok: true, contacts: [{ supplierId: 'F-0001', name: 'Awa', phone: '' }] }) as const };
    await expect(lireNoms(lus, 'KEY')).resolves.toEqual({ 'F-0001': 'Awa' });
    await expect(lireNoms({ listSupplierContacts: async () => ({ ok: false, reason: 'unreachable' }) as const }, 'KEY')).resolves.toBeNull();
    await expect(lireNoms({ listSupplierContacts: async () => { throw new Error('boom'); } }, 'KEY')).resolves.toBeNull();
    vi.useFakeTimers();
    let fini: unknown = 'en cours';
    void lireNoms({ listSupplierContacts: () => new Promise<never>(() => {/* never settles */}) }, 'KEY', 12_000).then((r) => { fini = r; });
    await vi.advanceTimersByTimeAsync(11_999);
    expect(fini, 'gave up before the ceiling').toBe('en cours');
    await vi.advanceTimersByTimeAsync(1);
    expect(fini).toBeNull();
  });

  it('a refused key and an unreachable service both land on echec — never on a stuck loader', async () => {
    for (const reason of ['bad_key', 'unreachable'] as const) {
      const ops = { listCodes: async () => ({ ok: false, reason }) as const };
      await expect(lireFournisseurs(ops, 'KEY')).resolves.toEqual({ kind: 'echec' });
    }
  });

  it('a THROWN read lands on echec, never an unhandled rejection', async () => {
    const ops = { listCodes: async () => { throw new Error('boom'); } };
    await expect(lireFournisseurs(ops, 'KEY')).resolves.toEqual({ kind: 'echec' });
  });

  it('a read that NEVER settles gives up at the ceiling — « Un instant… » is not forever', async () => {
    vi.useFakeTimers();
    const ops = { listCodes: () => new Promise<never>(() => {/* never settles — the hanging body */}) };
    const promesse = lireFournisseurs(ops, 'KEY', 12_000);
    let fini = false;
    void promesse.then(() => { fini = true; });
    await vi.advanceTimersByTimeAsync(11_999);
    expect(fini, 'gave up before the ceiling').toBe(false); // and it waited the full bound
    await vi.advanceTimersByTimeAsync(1);
    await expect(promesse).resolves.toEqual({ kind: 'echec' });
  });
});

describe('pourFournisseurHintKey — every read state names its own sentence', () => {
  const MOI = 'supplier-founder-001';
  const liste = (ids: readonly string[], coupes: readonly string[] = []): FournisseursRead => ({ kind: 'liste', ids, coupes });
  const cases: readonly [FournisseursRead, number, string][] = [
    [{ kind: 'sans_cle' }, 0, 'publier.pour_sans_cle_hint'],
    [{ kind: 'chargement' }, 0, 'publier.pour_chargement_hint'],
    [{ kind: 'echec' }, 0, 'publier.pour_echec_hint'],
    [liste([MOI, 'supplier-aicha-002']), 1, 'publier.pour_fournisseur_hint'],
    // A SUCCESSFUL read with nobody else is its OWN state (verifier MAJOR): it
    // must not tell him to touch a fournisseur chip that does not exist.
    [liste([MOI]), 0, 'publier.pour_liste_vide_hint'],
    // LISTER-POUR-VOUS — a book that has never held his number: this publish opens it.
    [liste(['supplier-aicha-002']), 1, 'publier.pour_mon_code_absent_hint'],
    // His own access cut: this publish will be refused.
    [liste(['supplier-aicha-002'], [MOI]), 1, 'publier.mon_acces_coupe'],
  ];

  it('maps each of the seven states to a distinct key', () => {
    const keys = cases.map(([read, autres, key]) => {
      expect(pourFournisseurHintKey(read, autres, '', MOI)).toBe(key);
      return key;
    });
    expect(new Set(keys).size).toBe(7);
  });

  it('the empty roster never wears the populated sentence', () => {
    const vide = pourFournisseurHintKey(liste([MOI]), 0, '', MOI);
    const plein = pourFournisseurHintKey(liste([MOI, 'x']), 1, '', MOI);
    expect(vide).not.toBe(plein);
  });

  it('with « Vous » marked, his own access outranks both roster sentences', () => {
    for (const vous of ['', '  ', MOI, ` ${MOI} `]) {
      expect(pourFournisseurHintKey(liste([]), 0, vous, MOI)).toBe('publier.pour_mon_code_absent_hint');
      expect(pourFournisseurHintKey(liste(['a', 'b']), 2, vous, MOI)).toBe('publier.pour_mon_code_absent_hint');
      expect(pourFournisseurHintKey(liste([], ['a', MOI]), 0, vous, MOI)).toBe('publier.mon_acces_coupe');
      // …and it clears the moment his access is open.
      expect(pourFournisseurHintKey(liste(['a', MOI]), 1, vous, MOI)).toBe('publier.pour_fournisseur_hint');
    }
  });

  it('with another supplier marked, his own access is not said: it changes nothing for this product', () => {
    expect(pourFournisseurHintKey(liste(['a']), 1, 'a', MOI)).toBe('publier.pour_fournisseur_hint');
    expect(pourFournisseurHintKey(liste(['a'], [MOI]), 1, 'a', MOI)).toBe('publier.pour_fournisseur_hint');
  });

  it('somebody else’s cut is never said as his', () => {
    expect(pourFournisseurHintKey(liste([MOI, 'a'], ['b']), 1, '', MOI)).toBe('publier.pour_fournisseur_hint');
    expect(pourFournisseurHintKey(liste(['a'], ['b']), 1, '', MOI)).toBe('publier.pour_mon_code_absent_hint');
  });

  it('IGNORANCE NEVER WARNS — no key and no roster read cannot claim anything about his access', () => {
    // The instrument law: `sans_cle` and `echec` know nothing about who holds a
    // code. Warning there would discourage a publish that would have succeeded,
    // on every browser where the console key was never entered.
    expect(pourFournisseurHintKey({ kind: 'sans_cle' }, 0, '', MOI)).toBe('publier.pour_sans_cle_hint');
    expect(pourFournisseurHintKey({ kind: 'echec' }, 0, '', MOI)).toBe('publier.pour_echec_hint');
    expect(pourFournisseurHintKey({ kind: 'chargement' }, 0, '', MOI)).toBe('publier.pour_chargement_hint');
  });

  it('every key the picker can emit EXISTS in the catalog, non-empty, register-tagged', () => {
    const cat = JSON.parse(readFileSync(join(__dirname, '..', 'i18n', 'catalog.json'), 'utf8')) as Array<{
      key: string;
      fr: string;
      register: string;
    }>;
    const byKey = new Map(cat.map((e) => [e.key, e]));
    for (const k of ['publier.pour_chips_vous', 'publier.pour_reessayer', ...cases.map(([, , key]) => key)]) {
      const entry = byKey.get(k);
      expect(entry, `missing catalog key: ${k}`).toBeDefined();
      expect(entry!.fr.length).toBeGreaterThan(0);
      expect(['neutral', 'money', 'selling']).toContain(entry!.register);
    }
    // The two fallback hints must still tell him the TYPED path works — the
    // field under them is the 1b input, and a hint that only laments would
    // strand him (« what to do », not just « what went wrong »).
    for (const k of ['publier.pour_sans_cle_hint', 'publier.pour_echec_hint']) {
      expect(byKey.get(k)!.fr.includes('identifiant')).toBe(true);
    }
  });
});
