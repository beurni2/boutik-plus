import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — CLIENTE-JOIGNABLE-1: the buyer's number on an order that is not ready ═══
 *
 * A supplier cannot supply a paid order: before he cancels it, the founder may
 * want to call the buyer. Her number stood on the page of a ready order only.
 * It stands on « À traiter » too now, from the read the tab already makes.
 *
 * The four questions, on his own taps: the page survives · the number is there ·
 * a key that is missing or refused leaves a way in, once · he then reads it.
 *
 * CONTRACT-CERTIFIED: every answer at the Shop+ base is checked against Shop+'s
 * recorded answers (test/rendu.tsx). Appearance is NOT claimed here.
 */

const OPS_KEY_SLOT = 'boutik.operateur.cle';
const CLE_C_SLOT = 'boutik.livraisons.cle';
const CLE_C = 'cle-c-bonne';
const CHAMP = 'Collez la clé Shop+';
const TITRE = 'La cliente';
const DEMANDE = 'Pour voir le contact de la cliente, entrez une fois la clé Shop+.';
const REFUSEE = "Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé.";

const BASE = {
  productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', zoneTo: 'Gounghin', sellerBasePrice: 9_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-01T08:00:01.000Z', paidAt: '2026-12-01T08:00:00.000Z',
};
const ATTENTE = { ...BASE, orderId: 'ord-attente', productVersionId: 'pv-bazin', productName: 'Bazin riche' };
const ACCEPTEE = { ...BASE, orderId: 'ord-acceptee', productVersionId: 'pv-pagne', productName: 'Pagne wax', fulfillment: { acceptedAt: '2026-12-01T08:10:00.000Z' } };
const SANS_CONTACT = { ...BASE, orderId: 'ord-sans', productVersionId: 'pv-panier', productName: 'Panier tressé' };
const REFUS = { ...BASE, orderId: 'ord-refus', productVersionId: 'pv-tissu', productName: 'Tissu', fulfillment: { refusedAt: '2026-12-01T09:00:00.000Z' } };

/** A dispatch row with EXACTLY the key set the Shop+ Worker serves. */
const ligne = (orderId: string, phone: string | null) => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: '2026-12-01T08:00:00.000Z',
  contact: phone === null ? null : { phone, quartier: 'Gounghin', repere: 'Face à la pharmacie' },
  productVersionId: 'pv', zoneTo: 'Gounghin', remboursement: null, aVerifier: null, refusParAcheteuse: false, colis: null, signalement: null,
});

const routes = (dispatch: Route): Route[] => [
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [ATTENTE, ACCEPTEE, SANS_CONTACT, REFUS] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null),
  (path) => (path === '/checkout/dlq' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
  dispatch,
];
/** Shop+'s list, on his key C only. */
const liste: Route = (path, _b, _s, headers) =>
  path !== '/checkout/dispatch' ? null
    : headers['authorization'] === `Bearer ${CLE_C}`
      ? { status: 200, json: { ok: true, orders: [ligne('ord-attente', '70112233'), ligne('ord-acceptee', '76 44 55 66'), ligne('ord-sans', null), ligne('ord-refus', '70998877')] } }
      : { status: 401, json: { error: 'unauthorized' } };

const lectures = (w: Wire) => w.calls.filter((c) => c.path === '/checkout/dispatch');
const dit = (s: Screen) => `on screen: ${JSON.stringify(s.texts())}`;
const champs = (s: Screen): number =>
  s.tree.root.findAllByType('TextInput' as never)
    .filter((i) => ['placeholder', 'accessibilityLabel', 'label'].some((k) => String(i.props[k] ?? '').includes(CHAMP))).length;

async function ouvrir(cles: Record<string, string>, dispatch: Route = liste): Promise<{ w: Wire; screen: Screen }> {
  storage(cles);
  const w = wire(routes(dispatch));
  const screen = await mountEcran(<SCommandesReel />);
  await screen.settle();
  return { w, screen };
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});

describe('« La cliente » on an order that is not ready', () => {
  it('waiting or accepted, the page says her number, in pairs, from the read the tab already made', async () => {
    const { w, screen } = await ouvrir({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: CLE_C });
    const avant = lectures(w).length;
    expect(avant).toBeGreaterThan(0);
    for (const [produit, numero] of [['Bazin riche', '70 11 22 33'], ['Pagne wax', '76 44 55 66']] as const) {
      await screen.press(produit);
      expect(screen.texts().filter((x) => x === TITRE), dit(screen)).toHaveLength(1);
      expect(screen.texts(), produit).toContain(numero);
      // the way to cancel is still on the page: she is called first, then it is decided
      expect(screen.canPress('Annuler et rembourser'), dit(screen)).toBe(true);
      await screen.press('Retour');
    }
    expect(lectures(w), 'opening a page read every buyer again').toHaveLength(avant);
    screen.unmount();
  });

  it('she left no contact, or the read did not answer: each is said as it is', async () => {
    const { screen } = await ouvrir({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: CLE_C });
    await screen.press('Panier tressé');
    expect(screen.shows('La cliente n’a pas laissé de contact.'), dit(screen)).toBe(true);
    screen.unmount();

    const panne = await ouvrir({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: CLE_C }, (path) => (path === '/checkout/dispatch' ? { status: 503, json: { error: 'unavailable' } } : null));
    await panne.screen.press('Bazin riche');
    expect(panne.screen.shows('Le contact n’est pas arrivé.'), dit(panne.screen)).toBe(true);
    expect(panne.screen.shows('La cliente n’a pas laissé de contact.')).toBe(false);
    panne.screen.unmount();
  });

  it('no Shop+ key on this device: the card asks for it; typed there, her number comes', async () => {
    const { w, screen } = await ouvrir({ [OPS_KEY_SLOT]: 'cle-ops' });
    await screen.press('Bazin riche');
    expect(screen.shows(DEMANDE), dit(screen)).toBe(true);
    expect(champs(screen)).toBe(1);
    await screen.type(CLE_C, CHAMP);
    await screen.press('Ouvrir');
    await screen.settle();
    expect(lectures(w).at(-1)!.headers['authorization']).toBe(`Bearer ${CLE_C}`);
    expect(screen.texts(), dit(screen)).toContain('70 11 22 33');
    expect(champs(screen)).toBe(0);
    screen.unmount();
  });

  it('a Shop+ key that is refused: said as refused, with ONE door, and the right key opens it', async () => {
    const { screen } = await ouvrir({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c-ancienne' });
    await screen.press('Bazin riche');
    expect(screen.shows(REFUSEE), dit(screen)).toBe(true);
    expect(screen.shows(DEMANDE), 'refused, yet said as never given').toBe(false);
    expect(champs(screen), 'two doors for one key').toBe(1);
    await screen.type(CLE_C, CHAMP);
    await screen.press('Ouvrir');
    await screen.settle();
    expect(screen.shows(REFUSEE)).toBe(false);
    expect(screen.texts(), dit(screen)).toContain('70 11 22 33');
    screen.unmount();
  });

  it('an order that ended shows no number: Shop+ is paying her back, and there is nothing left to arrange', async () => {
    const { screen } = await ouvrir({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: CLE_C });
    await screen.press('Incidents');
    await screen.press('Tissu');
    expect(screen.texts(), dit(screen)).not.toContain(TITRE);
    expect(screen.texts()).not.toContain('70 99 88 77');
    screen.unmount();
  });
});
