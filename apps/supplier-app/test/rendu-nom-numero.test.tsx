import React, { useCallback, useRef, useState } from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SListerReal, type ListingSession } from '../src/v2/lister-real';
import type { CaptureSet } from '../src/v2/studio-real';
import { SProduitsReal } from '../src/v2/produits-real';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { initialState, reduce, type A, type S } from '../src/v2/machine';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — A NAME THAT LOOKS LIKE A PHONE NUMBER ═══
 *
 * Shop+ leaves out of the shops any product whose typed text holds something
 * shaped like a Burkina phone number (canon `looksLikeContactNumber`; a date
 * such as « 2026-2027 » has that shape too). Boutik+ now says so wherever the
 * product is shown, in the founder's words:
 *
 *   · while the name is typed, under the name field (the warning only: the
 *     product can still be published, and stays out of the shops);
 *   · on the console's « Produits », the row and its fiche, never counted
 *     « en ligne »;
 *   · on the supplier's own page, never counted « en ligne ».
 *
 * ⚠ CONTRACT-CERTIFIED: the rows below carry `hiddenReason:
 * 'looks_like_phone'`, the shape `services/offer-service/test/
 * nom-numero.e2e.test.ts` proves the real offer Worker sends on /offers/mine
 * and /offers/inventaire. Only `fetch` and storage are doubled.
 */

const PHRASE_NOM = 'Les revendeuses ne verront pas ce nom : il ressemble à un numéro de téléphone.';
const PHRASE_CONSOLE = 'Les revendeuses ne voient pas ce produit : son nom ressemble à un numéro de téléphone.';
const PHRASE_PAGE = 'Les revendeuses ne le voient pas : son nom ressemble à un numéro de téléphone.';

const OPS = 'cle-ops-fondateur';
const MOI = 'supplier-founder-001';

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_OFFER_BASE'] = 'http://offer.test';
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

/* ───────────────────────────── the name step ───────────────────────────── */

const roster: Route = (path, _b, _s, headers) =>
  path === '/fulfillment/supplier-codes'
    ? headers['authorization'] === `Bearer ${OPS}`
      ? { status: 200, json: { ok: true, codes: [{ supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }] } }
      : { status: 401, json: { error: 'unauthorized' } }
    : null;

function WizardHost() {
  const [st, setSt] = useState<S>(() => reduce(initialState(), { t: 'OPEN_WIZ' }).s);
  const d = useCallback((a: A) => setSt((prev) => reduce(prev, a).s), []);
  const captures = useRef<CaptureSet | null>(null);
  const session = useRef<ListingSession>({ codeTouched: false, suffixBytes: null, pourFournisseur: '', video: null, roles: null } as ListingSession);
  return <SListerReal st={st} d={d} captures={captures} session={session} />;
}

/** The name field is the first TextInput of « Détails & stock ». */
async function nommer(screen: Screen, nom: string): Promise<void> {
  const champ = screen.tree.root.findAllByType('TextInput' as never)[0];
  if (champ === undefined) throw new Error('no name field');
  await act(async () => {
    (champ.props['onChangeText'] as (v: string) => void)(nom);
  });
  await screen.settle();
}

describe('« Informations » warns while the name is typed', () => {
  it('a name shaped like a phone number shows the warning under the field; a plain name takes it away; « Continuer » stays pressable', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    wire([roster]);
    const screen = await mountEcran(<WizardHost />);
    await screen.press('Siège auto');
    // BOUTIK-R2 phase 2b: the name sits beside the category, in « Informations ».
    expect(screen.shows(t('publier.section_informations')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('publier.champ_nom')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await nommer(screen, 'Calendrier 2026-2027');
    expect(screen.shows(PHRASE_NOM), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Continuer'), 'the warning blocked the next step').toBe(true);

    await nommer(screen, 'Calendrier mural');
    expect(screen.shows(PHRASE_NOM), 'the warning stayed after the name changed').toBe(false);

    await nommer(screen, 'Pagne +226 70 12 34 56');
    expect(screen.shows(PHRASE_NOM)).toBe(true);
    screen.unmount();
  });
});

/* ───────────────────────────── the console ───────────────────────────── */

const rangee = (offerId: string, name: string, over: Record<string, unknown> = {}) => ({
  offerId,
  productVersionId: `pv-${offerId}`,
  name,
  category: 'fashion_bags_fabrics',
  basePrice: 10_000,
  resellerCommission: 1_000,
  available: 5,
  assetRefs: ['media/h1', 'media/hv1', 'media/p1'],
  supplierId: MOI,
  ...over,
});
const INVENTAIRE = [
  rangee('vivant', 'Pagne indigo'),
  rangee('numero', 'Calendrier 2026-2027', { hiddenReason: 'looks_like_phone' }),
];
const console_: Route[] = [
  (path, _b, _s, headers) => {
    if (path !== '/offers/inventaire') return null;
    if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
    return { status: 200, json: { asOf: '2026-12-08T09:00:00.000Z', items: INVENTAIRE.map((r) => ({ ...r })) as never } };
  },
  (path, _b, search, headers) => {
    if (path !== '/offers/stock/attente') return null;
    if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
    return INVENTAIRE.some((r) => r.offerId === search.get('offerId')) ? { status: 200, json: { enAttente: 0 } } : { status: 404, json: { error: 'not_found' } };
  },
  roster,
];

describe('the console: « Produits » says why the product is not in the shops', () => {
  it('the row says it in the founder\'s words, it is not counted « en ligne », and its fiche says the same', async () => {
    storage({ 'boutik.operateur.cle': OPS });
    wire(console_);
    const cache = { current: { rows: null, asOf: null } };
    const screen = await mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />);
    expect(screen.shows('Calendrier 2026-2027'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('1 en ligne'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PHRASE_CONSOLE), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press('Calendrier 2026-2027');
    expect(screen.shows(PHRASE_CONSOLE), `the fiche. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});

/* ───────────────────────────── the supplier page ───────────────────────────── */

const CODE = 'BF-QZHG-XAUP-B7QL-UCRK';
const page: Route[] = [
  (path, _b, _s, headers) => {
    if (headers['authorization'] !== `Bearer ${CODE}`) return path === '/offers/mine' || path === '/fulfillment/mine' ? { status: 401, json: { ok: false, reason: 'unauthorized' } } : null;
    if (path === '/fulfillment/mine') return { status: 200, json: { ok: true, orders: [] } };
    if (path !== '/offers/mine') return null;
    return {
      status: 200,
      json: {
        items: [
          { offerId: 'o1', productVersionId: 'pv-o1', name: 'Pagne indigo', category: 'fashion_bags_fabrics', basePrice: 6_000, available: 4, assetRefs: [] },
          { offerId: 'o2', productVersionId: 'pv-o2', name: 'Calendrier 2026-2027', category: 'fashion_bags_fabrics', basePrice: 6_000, available: 4, assetRefs: [], hiddenReason: 'looks_like_phone' },
        ],
      },
    };
  },
];

describe('the supplier\'s own page says why the product is not in the shops', () => {
  it('the product says it in the founder\'s words, and only the other one is counted « en ligne »', async () => {
    storage({ 'boutik.fournisseur.code': CODE });
    wire(page);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Produits');
    expect(screen.shows('Calendrier 2026-2027'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PHRASE_PAGE), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.texts().filter((x) => x === PHRASE_PAGE)).toHaveLength(1);
    expect(screen.shows(t('fournisseur.produits_en_ligne').replace('{n}', '1')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});
