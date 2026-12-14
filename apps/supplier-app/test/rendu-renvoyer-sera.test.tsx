import React from 'react';
import { act, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — « Renvoyer à Séra » on an order card (RESTAURATION-TRACE-3) ═══
 *
 * When Séra's file for an order was rewound, Shop+ must send that order to Séra
 * again. The founder asks for it from the order's own card on his Commandes
 * tab, with his key C; Shop+ decides. The four questions, for this act:
 *   · the tree survives the tap, and a failed one;
 *   · the button is present AND pressable AND calls Shop+'s door — the exact
 *     path, his key C as the Bearer, and a body of exactly {commandId};
 *   · a call that fails leaves a way out: « Pas de réponse » and « Réessayer »,
 *     which sends the SAME commandId, so Shop+ can never send the order twice;
 *   · a second tap while the first is in flight sends nothing.
 *
 * ⚠ ONLY AN OUTAGE IS WALKED ON THE NEW DOOR. Every answer at the Shop+ base is
 * checked against Shop+'s own recorded answers (test/rendu.tsx), and this door
 * has no recording in the pinned set yet: a 5xx with no `reason` is the
 * network's, and is the one answer a stand-in may give it. Each of Shop+'s
 * named answers (202, the three 409s, 404, 400, 401) is read in
 * test/renvoyer-sera-port.test.ts. The recording check is never loosened here.
 *
 * A key C Shop+ refuses goes back to its door on every card, the Incidents
 * cards the supplier or the rider refused included. That door is walked here
 * through the key-C 401 Shop+'s delivery list is recorded giving: it leaves
 * the screen exactly where a 401 to « Renvoyer à Séra » does (the key cleared,
 * said as refused, no key-C row on any card).
 *
 * Its bound, as every walk's: nothing about appearance.
 */

const OPS_KEY_SLOT = 'boutik.operateur.cle';
const CLE_C_SLOT = 'boutik.livraisons.cle';
const PORTE = '/checkout/dispatch/ord-attente/resend-sera';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PAS_DE_REPONSE = 'Pas de réponse. Vous pouvez réessayer : la commande ne partira pas deux fois.';

const BASE = {
  productPhotoRef: '',
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  zoneTo: 'Gounghin',
  sellerBasePrice: 9_000,
  supplierId: 'sup-1',
  supplierResolved: true,
  registeredAt: '2026-12-01T08:00:01.000Z',
};

/** An ordinary paid order, waiting on its supplier: « À traiter ». */
const ATTENTE = { ...BASE, orderId: 'ord-attente', productVersionId: 'pv-bazin', productName: 'Bazin riche', paidAt: '2026-12-01T08:00:00.000Z' };
/** Shop+ lists no row for this one: its key-C row was not read. */
const SANS_LIGNE = { ...BASE, orderId: 'ord-sans-ligne', productVersionId: 'pv-pagne', productName: 'Pagne wax', paidAt: '2026-12-01T07:00:00.000Z' };

/** A dispatch row with EXACTLY the key set the Shop+ Worker serves (see rendu-commandes-remboursement.test.tsx). */
const ligne = (orderId: string) => ({
  ok: true,
  exists: true,
  orderId,
  state: 'confirmed',
  createdAt: '2026-12-01T08:00:00.000Z',
  contact: { phone: '70 11 22 33', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
  productVersionId: 'pv',
  zoneTo: 'Gounghin',
  remboursement: null,
  aVerifier: null,
  refusParAcheteuse: false,
  colis: null,
  signalement: null,
});

/** The network's own failure: no `reason`, so it is never read as Shop+'s word. */
const PANNE = { status: 503, json: { error: 'unavailable' } };

const routes = (renvoi: { status: number; json: Record<string, unknown> }): Route[] => [
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [ATTENTE, SANS_LIGNE] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null),
  (path) => (path === '/checkout/dlq' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
  (path) => (path === '/checkout/dispatch' ? { status: 200, json: { ok: true, orders: [ligne('ord-attente')] } } : null),
  (path) => (path === PORTE ? renvoi : null),
];

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
});

async function ouvrir(produit: string, cles: Record<string, string>, renvoi = PANNE) {
  storage(cles);
  const fil = wire(routes(renvoi));
  const screen = await mountEcran(<SCommandesReel />);
  await screen.settle();
  await screen.press(produit);
  return { fil, screen };
}

const texteDe = (n: ReactTestInstance): string => n.children.map((c) => (typeof c === 'string' ? c : texteDe(c))).join('');
/** The ONE control carrying this label, its own `onPress` — how a double tap inside one act is made. */
function controle(screen: Screen, label: string): () => void {
  const hits = screen.tree.root.findAll((n) => typeof n.props['onPress'] === 'function' && texteDe(n).includes(label));
  const innermost = hits.filter((h) => !hits.some((o) => o !== h && h.findAll((x) => x === o).length > 0));
  expect(innermost, `one control « ${label} »: ${JSON.stringify(screen.texts())}`).toHaveLength(1);
  return innermost[0]!.props['onPress'] as () => void;
}

describe('RESTAURATION-TRACE-3 — « Renvoyer à Séra » asks Shop+ to send one order again', () => {
  it('on an opened card with its key-C row: present, pressable, and it calls Shop+ with his key C and exactly {commandId}; an outage says so and « Réessayer » sends the SAME id', async () => {
    const { fil, screen } = await ouvrir('Bazin riche', { [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
    expect(screen.canPress('Renvoyer à Séra'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.press('Renvoyer à Séra');
    await screen.settle();
    const premiers = fil.calls.filter((c) => c.path === PORTE);
    expect(premiers).toHaveLength(1);
    expect(premiers[0]!.method).toBe('POST');
    expect(premiers[0]!.headers['authorization']).toBe('Bearer cle-c');
    expect(Object.keys(premiers[0]!.body ?? {})).toEqual(['commandId']);
    const id = premiers[0]!.body!['commandId'];
    expect(id).toMatch(UUID_V4);

    // The way out, said plainly; never « sent ».
    expect(screen.shows(PAS_DE_REPONSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('C’est noté')).toBe(false);
    expect(screen.shows("C'est noté")).toBe(false);
    // One action: the retry. A fresh « Renvoyer » would mint a new id.
    expect(screen.canPress('Renvoyer à Séra')).toBe(false);
    expect(screen.canPress('Réessayer')).toBe(true);

    await screen.press('Réessayer');
    await screen.settle();
    const tous = fil.calls.filter((c) => c.path === PORTE);
    expect(tous).toHaveLength(2);
    expect(tous[1]!.body).toEqual({ commandId: id });
    expect(tous[1]!.headers['authorization']).toBe('Bearer cle-c');
    // Still failing: still said, still his to retry, and the tree stood through both taps.
    expect(screen.shows(PAS_DE_REPONSE)).toBe(true);
    expect(screen.canPress('Réessayer')).toBe(true);
  });

  it('a second tap while the first call is in flight sends nothing; the answer still lands', async () => {
    const { fil, screen } = await ouvrir('Bazin riche', { [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
    // Hold the door's answer (fetch is the one thing faked); count what reaches it.
    const vrai = globalThis.fetch;
    let parties = 0;
    let lacher: (() => void) | null = null;
    (globalThis as { fetch: unknown }).fetch = (input: string, init?: RequestInit) => {
      if (new URL(input).pathname !== PORTE) return vrai(input, init);
      parties += 1;
      return new Promise<Response>((resolve) => {
        lacher = () => resolve(vrai(input, init));
      });
    };

    const appuyer = controle(screen, 'Renvoyer à Séra');
    await act(async () => {
      appuyer();
      appuyer();
    });
    await screen.settle();
    expect(parties).toBe(1);
    expect(screen.shows('Envoi en cours…'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Renvoyer à Séra')).toBe(false);

    expect(lacher).not.toBeNull();
    await act(async () => {
      lacher!();
    });
    await screen.settle();
    expect(fil.calls.filter((c) => c.path === PORTE)).toHaveLength(1);
    expect(screen.shows(PAS_DE_REPONSE)).toBe(true);
  });

  it('the controls: an order Shop+ listed no row for, and a console with no key C, show no button and call nothing', async () => {
    const sansLigne = await ouvrir('Pagne wax', { [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
    expect(sansLigne.screen.shows('Pagne wax')).toBe(true);
    expect(sansLigne.screen.shows('Renvoyer à Séra')).toBe(false);
    sansLigne.screen.unmount();

    const sansCle = await ouvrir('Bazin riche', { [OPS_KEY_SLOT]: 'cle-ops' });
    expect(sansCle.screen.shows('Bazin riche')).toBe(true);
    expect(sansCle.screen.shows('Renvoyer à Séra')).toBe(false);
    expect(sansCle.fil.calls.filter((c) => c.path === PORTE)).toEqual([]);
  });
});

describe('RESTAURATION-TRACE-3 — a refused key C on an Incidents card: the door is there, exactly once, and opens again', () => {
  const REFUS = { refusedAt: '2026-12-01T09:00:00.000Z' };
  const PRISE = { acceptedAt: '2026-12-01T08:10:00.000Z', readyAt: '2026-12-01T08:30:00.000Z', handedOverAt: '2026-12-01T09:00:00.000Z' };
  /** Refused by its supplier; refused by the rider at pickup; and, the control, come back (Incidents' own door). */
  const REFUSEE = { ...BASE, orderId: 'ord-refusee', productVersionId: 'pv-tissu', productName: 'Tissu', paidAt: '2026-12-01T06:00:00.000Z', fulfillment: REFUS };
  const RAMASSAGE = { ...BASE, orderId: 'ord-ramassage', productVersionId: 'pv-panier', productName: 'Panier tressé', paidAt: '2026-12-01T05:00:00.000Z', fulfillment: { ...PRISE, pickupRefusedAt: '2026-12-01T09:05:00.000Z' } };
  const REVENUE = { ...BASE, orderId: 'ord-revenue', productVersionId: 'pv-robe', productName: 'Robe brodée', paidAt: '2026-12-01T04:00:00.000Z', fulfillment: { ...PRISE, returnedAt: '2026-12-01T11:00:00.000Z' } };
  const NEUVE = 'cle-c-neuve';
  const REFUSEE_DIT = "Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé.";
  const CHAMP_CLE_C = 'Collez la clé Shop+';
  /** The key-C fields on screen (the card's supplier form has fields of its own). */
  const champsCleC = (screen: Screen): number =>
    screen.tree.root
      .findAllByType('TextInput' as never)
      .filter((i) => ['placeholder', 'accessibilityLabel', 'label'].some((k) => String(i.props[k] ?? '').includes(CHAMP_CLE_C))).length;

  it('after Shop+ refuses key C, each refused card opened shows ONE key-C door said as refused; a new key typed there reads again and « Renvoyer à Séra » is back', async () => {
    storage({ [OPS_KEY_SLOT]: 'cle-ops', [CLE_C_SLOT]: 'cle-c' });
    const fil = wire([
      (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [REFUSEE, RAMASSAGE, REVENUE] } } : null),
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
      (path) => (path === '/checkout/gains' ? { status: 200, json: { ok: true, gains: [] } } : null),
      (path) => (path === '/checkout/dlq' ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
      (path, _b, _s, headers) =>
        path === '/checkout/dispatch'
          ? headers['authorization'] === `Bearer ${NEUVE}`
            ? { status: 200, json: { ok: true, orders: [ligne('ord-refusee'), ligne('ord-ramassage'), ligne('ord-revenue')] } }
            : { status: 401, json: { error: 'unauthorized' } }
          : null,
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    await screen.press('Incidents');

    for (const produit of ['Tissu', 'Panier tressé', 'Robe brodée']) {
      await screen.press(produit);
      await screen.settle();
      const dit = `${produit} — on screen: ${JSON.stringify(screen.texts())}`;
      expect(screen.shows(REFUSEE_DIT), dit).toBe(true);
      // ONE door: one « Ouvrir » and one key-C field, never a second door beside the first.
      controle(screen, 'Ouvrir');
      expect(champsCleC(screen), dit).toBe(1);
      expect(screen.canPress('Ouvrir'), dit).toBe(true);
      expect(screen.shows('Renvoyer à Séra'), dit).toBe(false);
      // each order on its own page (BOUTIK-R2 phase 3a): back to the list
      await screen.press('Retour');
    }

    await screen.press('Panier tressé');
    await screen.type(NEUVE, CHAMP_CLE_C);
    await screen.press('Ouvrir');
    await screen.settle();
    const lectures = fil.calls.filter((c) => c.path === '/checkout/dispatch');
    expect(lectures.at(-1)!.headers['authorization']).toBe(`Bearer ${NEUVE}`);
    expect(screen.shows(REFUSEE_DIT), `On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    expect(screen.canPress('Renvoyer à Séra'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Ouvrir')).toBe(false);
  });
});
