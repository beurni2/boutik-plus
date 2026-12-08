import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveDispatchService, type LivraisonRow } from '../src/operations/dispatch-service';
import { carteDuSac } from '../src/commandes/screen';

/**
 * ═══ « SIGNALER » ONCE PER BAG, ONLY WHERE SHE REFUSED IT — the rule on the port ═══
 *
 * Founder choices 14 and 16. The card of a bag that carries « Signaler » (and
 * « Annuler ce signalement ») is its first article, among the orders on his
 * screen, that Shop+ says Séra recorded as refused by her; an order Shop+
 * says nothing of gets none.
 *
 * An older Shop+ gave its rows without that word, without the bag and without
 * the report. Its door no longer gives that form, so no walk can serve it
 * (the recorded-answer check refuses a stand-in that does): it is proven
 * here, on the real row reader and the rule the screen calls. The screen's
 * own walks (rendu-signaler-colis) prove the rule on every form Shop+'s door
 * gives today.
 *
 * Only `fetch` is doubled.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const SAC = { packageId: 'pkg-porte-1', orderIds: ['c1', 'c2'] };

/** A row as Shop+'s door gives it today, with the three fields of her doorstep. */
const ligne = (orderId: string, refusParAcheteuse: boolean, colis: typeof SAC | null) => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: '2026-12-02T07:00:00.000Z',
  contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: "À l'échangeur, portail vert" },
  productVersionId: `pv-${orderId}`, zoneTo: 'Ouagadougou', remboursement: { etat: 'en_cours' }, aVerifier: null,
  refusParAcheteuse, colis, signalement: null,
});

/** The same row from an older Shop+: none of the three fields. */
const ancienne = (orderId: string) => {
  const { refusParAcheteuse: _r, colis: _c, signalement: _s, ...reste } = ligne(orderId, true, null);
  return reste;
};

async function lire(orders: unknown[]): Promise<ReadonlyMap<string, LivraisonRow>> {
  vi.stubEnv('EXPO_PUBLIC_SHOP_CHECKOUT_BASE', 'http://shop.test');
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: true, orders }), { status: 200 }));
  const res = await resolveDispatchService()!.listLivraisons('cle-c');
  if (!res.ok) throw new Error(`the rows were not read: ${res.reason}`);
  return new Map(res.rows.map((r) => [r.orderId, r] as const));
}

const surSonEcran = (...ids: string[]) => ids.map((orderId) => ({ orderId }));

describe('an older Shop+ that does not say whether she refused it', () => {
  it('its row is read whole (the order is never dropped), and offers no « Signaler »', async () => {
    const lignes = await lire([ancienne('s2')]);
    const row = lignes.get('s2');
    expect(row?.orderId, 'the order was dropped').toBe('s2');
    expect(row?.contact?.quartier).toBe('Zogona');
    expect(row !== undefined && 'refusParAcheteuse' in row, 'a refusal read where the row says none').toBe(false);
    expect(carteDuSac(lignes, surSonEcran('s2'), 's2'), 'offered on a row that does not say she refused it').toBe(false);
  });
});

describe('the rows Shop+ gives today', () => {
  it('a bag she refused: its first article carries the card, its second does not', async () => {
    const lignes = await lire([ligne('c1', true, SAC), ligne('c2', true, SAC)]);
    expect(carteDuSac(lignes, surSonEcran('c1', 'c2'), 'c1'), 'the bag offers no card').toBe(true);
    expect(carteDuSac(lignes, surSonEcran('c1', 'c2'), 'c2'), 'the same doorstep offered a second card').toBe(false);
  });

  it('an order Séra did not record as refused by her carries none', async () => {
    const lignes = await lire([ligne('s1', false, null)]);
    expect(carteDuSac(lignes, surSonEcran('s1'), 's1')).toBe(false);
  });

  it('the bag\'s first article is no longer on his screen (he retired it): the next one he still sees carries the card', async () => {
    const lignes = await lire([ligne('c1', true, SAC), ligne('c2', true, SAC)]);
    expect(carteDuSac(lignes, surSonEcran('c2'), 'c2'), 'the bag lost its card with the article he retired').toBe(true);
  });
});
