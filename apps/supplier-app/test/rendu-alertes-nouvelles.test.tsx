import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { ouvrir, ouvrirAlerte } from './console-nav';
import { AppV2 } from '../src/v2/AppV2';
import { quandOuaga } from '../src/sos/view';
import { livreLogistique, type LivreDouble } from './alertes-porte-double';
import { court } from './nom-court';

/**
 * ═══ RENDU-RÉEL — the founder is told of a door payment from another account,
 * and of an order cancelled once a rider already holds the parcel ═══
 *
 * Two newer lines of Séra's alert book. Each shows on Opérations like Séra's
 * other alerts: what happened, which order, since when on the Ouagadougou
 * clock, what became of the payment where one is in question, and the one step
 * he can take. « J'ai vu » closes it in Séra's book, and only Séra's answer
 * takes it away.
 *
 * The real console root is mounted and pressed; only `globalThis.fetch` is
 * faked. Séra's base answers through `alertes-porte-double.ts`, whose book
 * serves any line it is given; the two lines below follow Séra's batch 23
 * shapes (`{id, scenario, orderId, since}`; the late
 * cancellation's time is its `since`). Boutik+'s own services go to the
 * harness's routes, unrouted.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE_SERA = 'boutik.coursiers.cle';
const CLE_OPS = 'boutik.operateur.cle';
const OPS = 'cle-sera-du-fondateur';
const MINUTE = 60_000;

const PERDU = 'Colis perdu en route';
const VU = "J'ai vu";
const ILLISIBLE = "Les alertes Séra n'ont pas pu être lues. La console réessaie toute seule.";

const TITRE_COMPTE = "Paiement à la porte venu d'un autre compte que prévu";
const ARGENT_COMPTE = "Séra n'a pas compté ce paiement pour cette commande.";
const SUITE_COMPTE = 'Vérifiez avec le service de paiement si la cliente a payé.';
const depuisCompte = (since: string) => `Reçu et refusé par Séra ${quandOuaga(since, new Date())}, heure de Ouagadougou.`;

const TITRE_ANNULEE = 'Commande annulée, mais un coursier a déjà le colis';
const SUITE_ANNULEE = 'Appelez le coursier : le colis doit revenir chez le vendeur.';
const depuisAnnulee = (quand: string) => `Annulation reçue par Séra ${quandOuaga(quand, new Date())}, heure de Ouagadougou.`;

const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();

function brancher(lignes: readonly Record<string, unknown>[]): LivreDouble {
  wire([]);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  const livre = livreLogistique(SERA_BASE, OPS, lignes);
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> =>
    new URL(input).origin === new URL(SERA_BASE).origin ? livre.repondre(input, init) : viaWire(input, init);
  return livre;
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  (globalThis as { window?: unknown }).window = { location: { hash: '#operateur' } };
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { window?: unknown }).window;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

async function ouvrirOperations(): Promise<Screen> {
  storage({ [CLE_OPS]: 'cle-ops-fondateur', [CLE_SERA]: OPS });
  const screen = await mountEcran(<AppV2 />);
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  await ouvrir(screen, 'Incidents');
  await attendre(screen, () => screen.shows(PERDU), 'Opérations reached');
  return screen;
}

function sansMotSera(screen: Screen): void {
  for (const brut of ['producer_actor_mismatch', 'order_cancelled_after_seal']) {
    expect(screen.texts().some((t) => t.includes(brut)), `« ${brut} » never on screen`).toBe(false);
  }
}

describe('the two newer Séra alerts on Opérations, closed with « J\'ai vu »', () => {
  it('a door payment from another account: the alert, its order, since when, that Séra did not count it, and what to check; « J\'ai vu » closes it in the book', async () => {
    const O = 'ord-autre-compte';
    const since = iso(-25 * MINUTE);
    const vue = { id: `producer_actor_mismatch:${O}`, scenario: 'producer_actor_mismatch', orderId: O, since };
    const livre = brancher([vue]);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows(TITRE_COMPTE), 'the alert on screen');
    expect(screen.shows(`Commande ${court(O)}`), 'which order').toBe(true);
    expect(screen.shows(depuisCompte(since)), 'since when, on the Ouagadougou clock').toBe(true);
    sansMotSera(screen);
    // BOUTIK-R2 phase 5b (pack F-84): what it says, and « J'ai vu », are on the alert's own page.
    await ouvrirAlerte(screen, TITRE_COMPTE);
    expect(screen.shows(ARGENT_COMPTE), 'what became of that payment').toBe(true);
    expect(screen.shows(SUITE_COMPTE), 'the step he can take').toBe(true);
    expect(screen.shows(ILLISIBLE), 'read, not skipped').toBe(false);
    sansMotSera(screen);

    await screen.press(VU);
    await attendre(screen, () => !screen.shows(TITRE_COMPTE), 'the alert leaving on Séra\'s answer');
    expect(livre.acks, 'ONE close, for that alert, as the founder, on his Séra key').toEqual([{ id: vue.id, by: 'founder', auth: `Bearer ${OPS}` }]);
    expect(livre.ouvertes(), 'ASK THE BOOK: closed').toEqual([]);
    expect(screen.shows(PERDU), 'the tree survived the press').toBe(true);
    screen.unmount();
  }, 20_000);

  it('an order cancelled once a rider holds the parcel: the alert, its order, when the cancellation came, no money line, and the call to make', async () => {
    const O = 'ord-annulee-tard';
    const quand = iso(-40 * MINUTE);
    const vue = { id: `order_cancelled_after_seal:${O}`, scenario: 'order_cancelled_after_seal', orderId: O, since: quand };
    const livre = brancher([vue]);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows(TITRE_ANNULEE), 'the alert on screen');
    expect(screen.shows(`Commande ${court(O)}`), 'which order').toBe(true);
    expect(screen.shows(depuisAnnulee(quand)), 'when the cancellation reached Séra').toBe(true);
    sansMotSera(screen);
    await ouvrirAlerte(screen, TITRE_ANNULEE);
    expect(screen.shows(SUITE_ANNULEE), 'the call to make').toBe(true);
    expect(screen.shows(ARGENT_COMPTE), 'no money line for this one').toBe(false);
    expect(screen.shows(ILLISIBLE), 'read, not skipped').toBe(false);
    sansMotSera(screen);

    await screen.press(VU);
    await attendre(screen, () => !screen.shows(TITRE_ANNULEE), 'the alert leaving on Séra\'s answer');
    expect(livre.ouvertes(), 'ASK THE BOOK: closed').toEqual([]);
    screen.unmount();
  }, 20_000);
});
