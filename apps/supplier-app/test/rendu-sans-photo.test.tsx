import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SProduitsReal } from '../src/v2/produits-real';
import { initialState } from '../src/v2/machine';

/**
 * ═══ RENDU-RÉEL — PAS DE PHOTO, PAS EN VENTE (founder ruling), the console ═══
 *
 * The founder opens Produits. A product with no photo is not on sale: the list
 * must show it, NOT counted live, with its own sentence — and the fiche he taps
 * into must say the same, with a way back. A reason this console does not know
 * yet (a newer Worker's rung) must not read as live either.
 *
 * ⚠ CONTRACT-CERTIFIED: the inventory rows below are the shape the real offer
 * Worker sends — `services/offer-service/test/sans-photo.e2e.test.ts` proves on
 * real workerd that a photo-less product's inventory row carries
 * `hiddenReason: 'no_photo'` and `assetRefs: []`. Only `fetch` and storage are
 * doubled; no app code is. Appearance is NOT claimed here.
 */

const OPS_KEY = 'cle-ops';
const MOI = 'supplier-founder-001';

const rangee = (offerId: string, name: string, over: Record<string, unknown> = {}) => ({
  offerId,
  productVersionId: `pv-${offerId}`,
  name,
  category: 'fashion_bags_fabrics',
  basePrice: 10_000,
  resellerCommission: 1_000,
  available: 5,
  assetRefs: [] as string[],
  supplierId: MOI,
  ...over,
});

const ROWS = [
  rangee('vivant', 'Bazin riche', { assetRefs: ['media/h1', 'media/hv1', 'media/p1'] }),
  rangee('sans', 'Pagne sans photo', { hiddenReason: 'no_photo' }),
  rangee('futur', 'Panier tressé', { hiddenReason: 'offer_exploded' }),
];

const routes: Route[] = [
  (path, _b, _s, headers) => {
    if (path !== '/offers/inventaire') return null;
    if (headers['authorization'] !== `Bearer ${OPS_KEY}`) return { status: 401, json: { error: 'unauthorized' } };
    return { status: 200, json: { asOf: '2026-09-17T09:00:00.000Z', items: ROWS.map((r) => ({ ...r })) as never } };
  },
  (path, _b, search, headers) => {
    if (path !== '/offers/stock/attente') return null;
    if (headers['authorization'] !== `Bearer ${OPS_KEY}`) return { status: 401, json: { error: 'unauthorized' } };
    return ROWS.some((r) => r.offerId === search.get('offerId'))
      ? { status: 200, json: { enAttente: 0 } }
      : { status: 404, json: { error: 'not_found' } };
  },
  (path) =>
    path === '/fulfillment/supplier-codes'
      ? { status: 200, json: { ok: true, codes: [{ supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }] } }
      : null,
];

const PHRASE = 'Pas de photo : les revendeuses ne voient pas cette offre. Elle revient en ligne dès que vous ajoutez une photo.';

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_OFFER_BASE'] = 'http://offer.test';
  storage({ 'boutik.operateur.cle': OPS_KEY });
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

/** The header's back is ICON-ONLY (`BackBtn`): label « Retour », no text, so
 *  the harness's text press cannot see it. Found by that label and pressed for
 *  real; a missing onPress throws. */
async function pressRetour(screen: Screen): Promise<void> {
  const back = screen.tree.root.findAll((n) => typeof n.type === 'string' && n.props['accessibilityLabel'] === 'Retour')[0];
  if (back === undefined) throw new Error('no control labelled « Retour » (accessibilityLabel)');
  const onPress = back.props['onPress'] as (() => void) | undefined;
  if (typeof onPress !== 'function') throw new Error('« Retour » is on screen but has NO onPress');
  await act(async () => {
    onPress();
  });
  await screen.settle();
}

const monter = async () => {
  const cache = { current: { rows: null, asOf: null } };
  return mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={cache} />);
};

describe('PAS DE PHOTO — the console: a product with no photo is shown, NOT live, with its own sentence', () => {
  it('the list counts only the live one, says « pas de photo » on its row, and a reason it does not know is not live either', async () => {
    const w = wire(routes);
    const screen = await monter();
    expect(w.calls.map((c) => c.path)).toContain('/offers/inventaire');
    expect(screen.shows('Pagne sans photo'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Panier tressé'), 'a product with an unknown reason vanished').toBe(true);
    expect(screen.shows('1 en ligne'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PHRASE)).toBe(true);
    // the unknown reason gets the fact only — resellers are not seeing it — never a cause it cannot know
    expect(screen.shows('Les revendeuses ne voient pas cette offre en ce moment.')).toBe(true);
    screen.unmount();
  });

  it('tap the row → its fiche says the same sentence → « Retour » brings him back to the list', async () => {
    wire(routes);
    const screen = await monter();
    await screen.press('Pagne sans photo');
    expect(screen.shows(PHRASE), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Sans photo')).toBe(true);
    await pressRetour(screen);
    expect(screen.shows('1 en ligne'), 'did not get back to the list').toBe(true);
    expect(screen.shows('Bazin riche')).toBe(true);
    screen.unmount();
  });
});
