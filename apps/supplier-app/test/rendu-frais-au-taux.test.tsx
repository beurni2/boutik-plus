import React, { useCallback, useRef, useState } from 'react';
import { readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { useCouche } from '../src/ui/retour-web';
import { SListerReal, type ListingSession } from '../src/v2/lister-real';
import type { CaptureSet } from '../src/v2/studio-real';
import { ETAPE, initialState, reduce, type A, type S } from '../src/v2/machine';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { formatF } from '../src/v2/money';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — THE LISTING STATES THE PLATFORM FEE THE DAY IT IS NOT ZERO ═══
 *
 * Both canon fee rates are 0 today (founder order 2026-08-25), and the law,
 * the fee fields and every reconciliation identity stand. The wizard's money
 * card and its recap must therefore read true at ANY rate the founder later
 * names: price − commission − fee = what he receives, with the fee on its own
 * line (« Frais côté fournisseur », the words the earnings page already uses)
 * whenever it is not zero, and no such line while it is zero.
 *
 * HOW A RATE ABOVE ZERO IS REACHED WITHOUT TOUCHING THE CANON. The pinned
 * `@platform/contracts` keeps its rates; nothing outside this file changes.
 * The test builds a COPY of the pinned package in a temporary folder, swaps the
 * two numbers in its `money/fee-rates.js` (that file exists on its own for
 * exactly this), and the mock below hands the app either the pinned waterfall
 * or the copy's, per test, through `taux.cible`. The first test is the anchor: it
 * proves the swap applied and that the pinned file still charges nothing — a
 * swap that did not apply would make every walk below prove nothing.
 *
 * RECOIT-PAR-VENTE-1: the supplier's own page states the same subtraction on
 * each product, so it is walked here too.
 *
 * Only the canon package is redirected, and only to a byte copy of itself with
 * two numbers changed. No app code is stubbed: the wizard, its predicate and
 * the preview are the real files.
 *
 * ⚠ WHAT THESE WALKS MAY NEVER CLAIM: appearance. They ask which words and
 * which amounts are on screen, and in which order the lines come — never a
 * size or a colour.
 */

const taux = vi.hoisted(() => ({
  /** The specs' target design: 5 % of B for the seller, 20 % of C + M for the reseller. */
  vendeur: 5,
  revendeur: 20,
  cible: false,
  dossier: null as string | null,
}));

vi.mock('@platform/contracts/dist/money/waterfall.js', async (importOriginal) => {
  const vrai = await importOriginal<Record<string, unknown>>();
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createRequire: exiger } = await import('node:module');
  const { pathToFileURL } = await import('node:url');
  const req = exiger(import.meta.url);
  const paquet = fs.realpathSync(path.dirname(req.resolve('@platform/contracts/package.json')));
  const voisins = path.resolve(paquet, '..', '..');
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), 'frais-au-taux-'));
  taux.dossier = racine;
  // A copy that failed half-way is removed here: the suite never loads, so afterAll never runs.
  const construire = async (): Promise<Record<string, unknown>> => {
    const modules = path.join(racine, 'node_modules');
    const copie = path.join(modules, '@platform', 'contracts');
    fs.cpSync(paquet, copie, { recursive: true });
    // The copy's own dependencies are the pinned ones, linked — never other versions.
    for (const nom of fs.readdirSync(voisins)) {
      if (nom === '.bin') continue;
      const noms = nom.startsWith('@') ? fs.readdirSync(path.join(voisins, nom)).map((s) => `${nom}/${s}`) : [nom];
      for (const n of noms) {
        if (n === '@platform/contracts') continue;
        fs.mkdirSync(path.dirname(path.join(modules, n)), { recursive: true });
        fs.symlinkSync(fs.realpathSync(path.join(voisins, n)), path.join(modules, n), 'dir');
      }
    }
    const fichier = path.join(copie, 'dist', 'money', 'fee-rates.js');
    const avant = fs.readFileSync(fichier, 'utf8');
    const apres = avant
      .replace('SELLER_PLATFORM_FEE = { numerator: 0, denominator: 100 }', `SELLER_PLATFORM_FEE = { numerator: ${taux.vendeur}, denominator: 100 }`)
      .replace('RESELLER_PLATFORM_FEE = { numerator: 0, denominator: 100 }', `RESELLER_PLATFORM_FEE = { numerator: ${taux.revendeur}, denominator: 100 }`);
    if (!apres.includes(`numerator: ${taux.vendeur},`) || !apres.includes(`numerator: ${taux.revendeur},`)) {
      throw new Error(`the rate swap did not apply to ${fichier}:\n${avant}`);
    }
    fs.writeFileSync(fichier, apres);
    return (await import(pathToFileURL(path.join(copie, 'dist', 'money', 'waterfall.js')).href)) as Record<string, unknown>;
  };
  let cible: Record<string, unknown>;
  try {
    cible = await construire();
  } catch (e) {
    fs.rmSync(racine, { recursive: true, force: true });
    throw e;
  }
  const mod: Record<string, unknown> = {};
  for (const k of Object.keys(vrai)) {
    Object.defineProperty(mod, k, { enumerable: true, get: () => (taux.cible ? cible : vrai)[k] });
  }
  return mod;
});

const OPS = 'cle-ops-fondateur';
const OPS_SLOT = 'boutik.operateur.cle';
const MOI = 'supplier-founder-001';

const roster: Route = (path, _b, _s, headers) =>
  path === '/fulfillment/supplier-codes'
    ? headers['authorization'] === `Bearer ${OPS}`
      ? { status: 200, json: { ok: true, codes: [{ supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }] } }
      : { status: 401, json: { error: 'unauthorized' } }
    : null;

/** AppV2's routing for the wizard view, over the REAL reduce (as in rendu-lister-vrai). */
function Coquille({ depart }: { depart: (s: S) => S }) {
  const [st, setSt] = useState<S>(() => depart(reduce(reduce(initialState(), { t: 'BOOT_DONE' }).s, { t: 'OPEN_WIZ' }).s));
  const d = useCallback((a: A) => setSt((prev) => reduce(prev, a).s), []);
  const captures = useRef<CaptureSet | null>(null);
  const session = useRef<ListingSession>({ codeTouched: true, suffixBytes: null, pourFournisseur: '', video: null, roles: null });
  const v = st.view;
  useCouche(v === null ? null : v.s === 'add' ? `add:${st.wiz.step}` : 'studio', () => d({ t: 'BACK' }));
  if (st.view?.s === 'add') return <SListerReal st={st} d={d} captures={captures} session={session} />;
  return null;
}

// The quantity is typed (AUDIT A1, F-09: it opens empty), so « Offre » holds on the figures alone.
const auPrix = (s: S): S => ({ ...s, wiz: { ...s.wiz, step: ETAPE.offre, name: 'Sac en raphia', code: 'SAC-RAPH-01', stock: 3 } });
const auRecap = (B: number, C: number) => (s: S): S => ({ ...s, wiz: { ...s.wiz, step: ETAPE.verification, name: 'Sac en raphia', code: 'SAC-RAPH-01', B, C, stock: 3 } });

async function tape(screen: Screen, index: number, value: string): Promise<void> {
  const champ = screen.tree.root.findAllByType('TextInput' as never)[index];
  if (champ === undefined) throw new Error(`no TextInput #${index}`);
  const onChangeText = champ.props['onChangeText'] as (v: string) => void;
  await act(async () => { onChangeText(value); });
  await screen.settle();
}

const FRAIS = t('gains.frais_fournisseur');
/** The amount printed on the line right after the fee's label, or null when there is no fee line. */
const ligneFrais = (screen: Screen): string | null => {
  const textes = screen.texts();
  const i = textes.indexOf(FRAIS);
  return i < 0 ? null : (textes[i + 1] ?? '');
};
const estMontant = (texte: string | null, fcfa: number): boolean =>
  texte === formatF(fcfa) || texte === `−${formatF(fcfa)}`;

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
  taux.cible = false;
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  taux.cible = false;
});

afterAll(() => {
  if (taux.dossier !== null) rmSync(taux.dossier, { recursive: true, force: true });
});

describe('the rate swap is real, and the pinned canon is untouched', () => {
  it('the test-built copy charges the target rates; the pinned package still charges nothing', async () => {
    const contrats = await import('@platform/contracts/dist/money/waterfall.js');
    const entree = {
      sellerBasePrice: 10_000, sellerFundedCommission: 1_000, resellerMarkup: 0, deliveryFee: 0, paymentMode: 'FULL_PREPAY',
    } as const;
    taux.cible = true;
    const cible = contrats.computeWaterfall(entree);
    expect({ frais: cible.sellerPlatformFee, net: cible.sellerNet }).toEqual({ frais: 500, net: 8_500 });
    taux.cible = false;
    const epingle = contrats.computeWaterfall(entree);
    expect({ frais: epingle.sellerPlatformFee, net: epingle.sellerNet }).toEqual({ frais: 0, net: 9_000 });
    const reel = join(dirname(createRequire(import.meta.url).resolve('@platform/contracts/package.json')), 'dist', 'money', 'fee-rates.js');
    expect(readFileSync(reel, 'utf8'), 'the pinned canon file itself was changed').toContain('SELLER_PLATFORM_FEE = { numerator: 0, denominator: 100 }');
  });
});

describe('« Offre »: price − commission − fee = what he receives', () => {
  it('at today\'s rate (zero) there is no fee line, and 10 000 − 1 000 reads 9 000', async () => {
    wire([roster]);
    const screen = await mountEcran(<Coquille depart={auPrix} />);
    await tape(screen, 0, '10000');
    await tape(screen, 1, '1000');
    expect(screen.shows(formatF(9_000))).toBe(true);
    expect(ligneFrais(screen), 'a fee line for a fee that does not exist').toBeNull();
    expect(screen.canPress('Continuer')).toBe(true);
    screen.unmount();
  });

  it('at the target rate the fee has its own line (500), and what he receives is 8 500 — the lines add up', async () => {
    taux.cible = true;
    wire([roster]);
    const screen = await mountEcran(<Coquille depart={auPrix} />);
    await tape(screen, 0, '10000');
    await tape(screen, 1, '1000');
    expect(screen.shows(formatF(8_500)), 'what he receives at the target rate').toBe(true);
    const frais = ligneFrais(screen);
    expect(frais, `no « ${FRAIS} » line. On screen: ${JSON.stringify(screen.texts())}`).not.toBeNull();
    expect(estMontant(frais, 500), `the fee line reads « ${String(frais)} »`).toBe(true);
    expect(screen.canPress('Continuer')).toBe(true);
    screen.unmount();
  });

  it('at the target rate a commission that leaves nothing after the fee is refused, and he cannot go on', async () => {
    taux.cible = true;
    wire([roster]);
    const screen = await mountEcran(<Coquille depart={auPrix} />);
    await tape(screen, 0, '10000');
    await tape(screen, 1, '9600');
    expect(screen.shows(t('publier.err_commission_net')), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    // AUDIT A1 (T04): « Continuer » is pressable; it stays on « Offre » and names the commission.
    await screen.press('Continuer');
    expect(screen.shows(t('publier.etape_sur').replace('{n}', '2').replace('{total}', '4')), 'he went on past a refused commission').toBe(true);
    expect(screen.shows([t('publier.a_corriger'), t('publier.ligne_commission')].join('\n'))).toBe(true);
    screen.unmount();
  });
});

describe('the recap: the fee is stated there too', () => {
  it('at the target rate the recap shows « Frais côté fournisseur » 500 and « Vous recevez / vente » 8 500', async () => {
    taux.cible = true;
    wire([roster]);
    const screen = await mountEcran(<Coquille depart={auRecap(10_000, 1_000)} />);
    expect(screen.shows(t('publier.recoit_vente'))).toBe(true);
    expect(screen.shows(formatF(8_500))).toBe(true);
    const frais = ligneFrais(screen);
    expect(frais, `no « ${FRAIS} » line on the recap. On screen: ${JSON.stringify(screen.texts())}`).not.toBeNull();
    expect(estMontant(frais, 500), `the recap's fee line reads « ${String(frais)} »`).toBe(true);
    screen.unmount();
  });

  it('at today\'s rate (zero) the recap has no fee line', async () => {
    wire([roster]);
    const screen = await mountEcran(<Coquille depart={auRecap(10_000, 1_000)} />);
    expect(screen.shows(formatF(9_000))).toBe(true);
    expect(ligneFrais(screen)).toBeNull();
    screen.unmount();
  });
});

describe('the supplier\'s « Mes produits »: the fee is taken off what he receives there too', () => {
  const mesProduits = async (resellerCommission: number): Promise<Screen> => {
    storage({ 'boutik.fournisseur.code': 'BF-QZHG-XAUP-B7QL-UCRK' });
    wire([
      (path) => (path === '/fulfillment/mine' ? { status: 200, json: { ok: true, orders: [] } } : null),
      (path) => (path === '/offers/mine'
        ? { status: 200, json: { items: [{
            offerId: 'o1', productVersionId: 'pv-o1', name: 'Sac en raphia', category: 'fashion_bags_fabrics',
            basePrice: 10_000, resellerCommission, available: 3, assetRefs: [],
          }] } }
        : null),
    ]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Produits');
    return screen;
  };
  /** Everything from « Votre prix » to the end of the card. */
  const compte = (screen: Screen): string[] => {
    const textes = screen.texts();
    return textes.slice(textes.indexOf(t('fournisseur.produit_prix')), textes.indexOf('Actualiser'));
  };

  it('at the target rate: 10 000 − 1 000 − 500 reads 8 500, the fee on its own line', async () => {
    taux.cible = true;
    const screen = await mesProduits(1_000);
    expect(compte(screen)).toEqual([
      t('fournisseur.produit_prix'), formatF(10_000),
      t('fournisseur.produit_commission'), `−${formatF(1_000)}`,
      FRAIS, `−${formatF(500)}`,
      t('fournisseur.produit_recoit'), formatF(8_500),
    ]);
    screen.unmount();
  });

  it('at the target rate, a commission that left 400 at rate zero leaves nothing after the fee: only his price is said', async () => {
    const avant = await mesProduits(9_600);
    expect(compte(avant).slice(-2), 'the anchor: at rate zero it still leaves 400').toEqual([t('fournisseur.produit_recoit'), formatF(400)]);
    avant.unmount();
    taux.cible = true;
    const screen = await mesProduits(9_600);
    expect(compte(screen)).toEqual([t('fournisseur.produit_prix'), formatF(10_000)]);
    expect(screen.canPress('Actualiser'), 'his list still stands').toBe(true);
    screen.unmount();
  });
});
