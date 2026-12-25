import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { ouvrir, ouvrirAlerte, retour } from './console-nav';
import { AppV2 } from '../src/v2/AppV2';
import { SCommandesReel } from '../src/commandes/screen';
import { quandOuaga } from '../src/sos/view';
import { resolveOperationsService } from '../src/operations/service';
import { livreLogistique, type LivreDouble } from './alertes-porte-double';
import { court } from './nom-court';

/**
 * ═══ RENDU-RÉEL — THE FOUNDER SEES A MESSAGE THAT DID NOT GET THROUGH ═══
 *
 * Two places, two senders:
 *   · Opérations — Séra tells him when a message it sends Shop+ about a
 *     parcel (delivered, refused, on the way, lost) has not got through. The
 *     card says so calmly: which order, what the message says, since when,
 *     and that the message waits at Séra. « J'ai vu » closes it in Séra's
 *     book, and only Séra's answer takes it away.
 *   · Commandes — Boutik+'s own messages: when « accepté », « prêt » or the
 *     refusal has not reached Shop+ or Séra past one hour, the order's line
 *     says to whom, which, since when, and whether Boutik+ still tries.
 *
 * The real screens are mounted and pressed; only `globalThis.fetch` is
 * faked. Séra's alert book answers through `alertes-porte-double.ts` (its
 * doors certified there). The new alert's row is the one Séra's logistics
 * serves for it: `{ id: 'message_not_delivered:<orderId>:<message>', scenario,
 * orderId, message, since }`, `message` one of four words, no packageId,
 * taskId, orderIds or detail; the seam on the real logistics Worker is
 * written beside the other alert seams and runs once Séra's side is final.
 * The board rows carry `undelivered` exactly as the real offer Worker writes
 * it (services/offer-service/test/fils-messages.e2e.test.ts asks the book).
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE_SERA = 'boutik.coursiers.cle';
const CLE_OPS = 'boutik.operateur.cle';
const OPS = 'cle-sera-du-fondateur';
const MINUTE = 60_000;

const MASTHEAD = 'La page se met à jour toute seule, chaque minute.';
const PERDU = 'Colis perdu en route';
const VU = "J'ai vu";
const ILLISIBLE = "Les alertes Séra n'ont pas pu être lues. La console réessaie toute seule.";
const SUITE_COURSE = 'Créez sa course dans Commandes, puis confiez-la à un coursier.';

const TITRE = "Shop+ n'a pas encore reçu un message de Séra";
const DIT = 'Le message dit :';
const MESSAGES = {
  livraison: 'Le message dit : colis livré.',
  refus: 'Le message dit : colis refusé.',
  transit: 'Le message dit : colis en route ou arrivé chez la cliente.',
  perdu: 'Le message dit : colis perdu.',
} as const;
const SUITE = 'Séra garde ce message et le renvoie.';
const depuis = (since: string) => `Séra l'a signalé ${quandOuaga(since, new Date())}, heure de Ouagadougou, après une heure d'essais.`;

const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();

/** The row Séra's logistics serves for this alert. */
const vueMessage = (orderId: string, message: string, since: string) => ({
  id: `message_not_delivered:${orderId}:${message}`,
  scenario: 'message_not_delivered',
  orderId,
  message,
  since,
});

/** Séra's book at its base; every other request goes to the harness's routes. */
function brancher(lignes: readonly Record<string, unknown>[]): LivreDouble {
  wire([]);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  const livre = livreLogistique(SERA_BASE, OPS, lignes);
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> =>
    new URL(input).origin === new URL(SERA_BASE).origin ? livre.repondre(input, init) : viaWire(input, init);
  return livre;
}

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
  // The shell boots on a real ¾ s timer before the Dock shows.
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  await ouvrir(screen, 'Incidents');
  await attendre(screen, () => screen.shows(PERDU), 'Opérations reached');
  return screen;
}

const combien = (screen: Screen, fragment: string): number => screen.texts().filter((t) => t.includes(fragment)).length;

describe('Opérations: Séra says a message to Shop+ has not got through', () => {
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

  it('the card: what happened, which order, what the message says, since when, that it waits at Séra; « J\'ai vu » closes it in the book and it leaves', async () => {
    const O = 'ord-fils-msg';
    const since = iso(-25 * MINUTE);
    const vue = vueMessage(O, 'livraison', since);
    const livre = brancher([vue]);
    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows(TITRE), 'the alert on screen');
    expect(screen.shows(`Commande ${court(O)}`), 'which order').toBe(true);
    expect(screen.shows(depuis(since)), 'since when, on the Ouagadougou clock').toBe(true);
    // BOUTIK-R2 phase 5b (pack F-84): what it says, and « J'ai vu », are on the alert's own page.
    await ouvrirAlerte(screen, TITRE);
    expect(screen.shows(MESSAGES.livraison), 'what the message says').toBe(true);
    expect(screen.shows(SUITE), 'that it waits at Séra').toBe(true);
    expect(screen.shows(SUITE_COURSE), 'no step he cannot take').toBe(false);
    expect(screen.shows(ILLISIBLE), 'read, not skipped').toBe(false);
    expect(screen.texts().some((t) => t.includes('message_not_delivered') || t.includes('livraison')), 'no Séra word on screen').toBe(false);
    expect(screen.canPress(VU), '« J\'ai vu » present and pressable').toBe(true);

    await screen.press(VU);
    await attendre(screen, () => !screen.shows(TITRE), "the alert leaving on Séra's answer");
    expect(livre.acks, 'ONE close, for that alert, as the founder, on his Séra key').toEqual([{ id: vue.id, by: 'founder', auth: `Bearer ${OPS}` }]);
    expect(livre.ouvertes(), 'ASK THE BOOK: closed').toEqual([]);
    expect(screen.shows(SUITE), 'its lines leave with it').toBe(false);
    expect(screen.shows(PERDU), 'the tree survived the press').toBe(true);
    screen.unmount();
  }, 20_000);

  it('each of the four messages in its own words; a word the console does not know keeps the title with no message line', async () => {
    const lignes = [
      vueMessage('ord-fils-m1', 'livraison', iso(-50 * MINUTE)),
      vueMessage('ord-fils-m2', 'refus', iso(-40 * MINUTE)),
      vueMessage('ord-fils-m3', 'transit', iso(-30 * MINUTE)),
      vueMessage('ord-fils-m4', 'perdu', iso(-20 * MINUTE)),
      vueMessage('ord-fils-m5', 'retour', iso(-10 * MINUTE)),
    ];
    brancher(lignes);
    const screen = await ouvrirOperations();
    await attendre(screen, () => combien(screen, TITRE) === 5, 'the five alerts on screen');
    expect(screen.shows('Commande FILSM5'), 'the unknown word still shows its order').toBe(true);
    expect(screen.shows(ILLISIBLE), 'every entry read').toBe(false);
    // Each alert's page: its own message, once; the unknown word keeps its title with no message line.
    const pages: [string, string | null][] = [
      ['ord-fils-m1', MESSAGES.livraison], ['ord-fils-m2', MESSAGES.refus], ['ord-fils-m3', MESSAGES.transit], ['ord-fils-m4', MESSAGES.perdu], ['ord-fils-m5', null],
    ];
    for (const [o, phrase] of pages) {
      await ouvrirAlerte(screen, `Commande ${court(o)}`);
      expect(screen.shows(TITRE), `${o}: its title`).toBe(true);
      expect(combien(screen, DIT), `${o}: ${phrase ?? 'no message line for a word it does not know'}`).toBe(phrase === null ? 0 : 1);
      if (phrase !== null) expect(combien(screen, phrase), phrase).toBe(1);
      expect(combien(screen, SUITE)).toBe(1);
      expect(screen.texts().some((t) => t.includes('retour')), 'the unknown word is never shown raw').toBe(false);
      await retour(screen);
      await attendre(screen, () => combien(screen, TITRE) === 5, 'back on the list');
    }
    screen.unmount();
  }, 20_000);
});

describe("Commandes: Boutik+'s own message late past one hour, on the order's line", () => {
  const BASE = {
    productPhotoRef: '',
    offerVersion: 'ov-1',
    paymentMode: 'FULL_PREPAY',
    zoneTo: 'Gounghin',
    sellerBasePrice: 9_000,
    supplierId: 'sup-1',
    supplierResolved: true,
    registeredAt: '2026-12-02T05:00:01.000Z',
    paidAt: '2026-12-02T05:00:00.000Z',
  };
  const ligne = (orderId: string, productName: string, extra: Record<string, unknown>) => ({
    ...BASE, orderId, productVersionId: `pv-${orderId}`, productName, ...extra,
  });
  const S_ACC = iso(-2 * 60 * MINUTE);
  const S_SERA = iso(-90 * MINUTE);
  const S_SHOP_PRET = iso(-75 * MINUTE);
  const S_REFUS = iso(-3 * 60 * MINUTE);
  const ACCEPTEE = ligne('ord-fils-b-acc', 'Bazin riche', {
    fulfillment: { acceptedAt: '2026-12-02T05:10:00.000Z' },
    undelivered: [{ to: 'shop-plus', fact: 'accepted', since: S_ACC, retrying: false }],
  });
  const SANS = ligne('ord-fils-b-sans', 'Sac en cuir', { fulfillment: { acceptedAt: '2026-12-02T05:10:00.000Z' } });
  const ETRANGE = ligne('ord-fils-b-etrange', 'Panier tressé', {
    undelivered: [
      { to: 'ailleurs', fact: 'accepted', since: S_ACC, retrying: true },
      { to: 'sera', fact: 'livre', since: S_ACC, retrying: true },
      { to: 'shop-plus', fact: 'accepted', since: 'pas une date', retrying: true },
      { to: 'sera', fact: 'ready', since: S_ACC, retrying: 'oui' },
    ],
  });
  const PRETE = ligne('ord-fils-b-pret', 'Pagne wax', {
    fulfillment: { acceptedAt: '2026-12-02T05:10:00.000Z', readyAt: '2026-12-02T05:30:00.000Z' },
    undelivered: [
      { to: 'sera', fact: 'ready', since: S_SERA, retrying: true },
      { to: 'shop-plus', fact: 'ready', since: S_SHOP_PRET, retrying: true },
    ],
  });
  const REFUSEE = ligne('ord-fils-b-ref', 'Robe brodée', {
    fulfillment: { refusedAt: '2026-12-02T05:20:00.000Z' },
    undelivered: [{ to: 'shop-plus', fact: 'rejected', since: S_REFUS, retrying: true }],
  });
  const quand = (since: string) => quandOuaga(since, new Date());

  beforeEach(() => {
    wiredEnv();
    storage({ [CLE_OPS]: 'cle-ops' });
  });
  afterEach(() => {
    delete (globalThis as { fetch?: unknown }).fetch;
  });

  it('to whom, which message, since when, and whether Boutik+ still tries — on that order only; a line with nothing late, or words the board does not know, shows none', async () => {
    wire([
      (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [ACCEPTEE, SANS, ETRANGE, PRETE, REFUSEE] } } : null),
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    expect(screen.shows('Bazin riche'), `no board. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Sac en cuir')).toBe(true);
    expect(screen.shows('Panier tressé'), 'a row with unknown words in its late list is still on the board').toBe(true);
    expect(
      screen.shows(`Shop+ n'a pas encore reçu « accepté ». Premier envoi ${quand(S_ACC)}, heure de Ouagadougou.`),
      `the late « accepté » is not on its line. On screen: ${JSON.stringify(screen.texts())}`,
    ).toBe(true);
    expect(screen.shows("Shop+ l'a refusé. Boutik+ ne le renvoie plus.")).toBe(true);
    // « Tous » (BOUTIK-R2 phase 3a): one line per late message, on the three
    // orders that have one — 1 accepted, 2 ready, 1 refusal.
    expect(combien(screen, "n'a pas encore reçu"), 'one line per late message, nowhere else').toBe(4);
    // « En préparation »: the late order and the clean one — only the late one says so.
    await screen.press('En préparation');
    expect(screen.shows('Sac en cuir')).toBe(true);
    expect(combien(screen, "n'a pas encore reçu"), 'only the late order says so').toBe(1);
    expect(combien(screen, 'Boutik+ réessaie tout seul.')).toBe(0);
    // « À accepter »: the row whose late list holds only words the board does
    // not know is on the board, and says nothing.
    await screen.press('À accepter');
    expect(screen.shows('Panier tressé')).toBe(true);
    expect(combien(screen, "n'a pas encore reçu"), 'unknown words shown as a late message').toBe(0);

    await screen.press('Prêt à livrer');
    await screen.settle();
    expect(screen.shows('Pagne wax')).toBe(true);
    expect(screen.shows(`Séra n'a pas encore reçu « prêt ». Premier envoi ${quand(S_SERA)}, heure de Ouagadougou.`), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(`Shop+ n'a pas encore reçu « prêt ». Premier envoi ${quand(S_SHOP_PRET)}, heure de Ouagadougou.`)).toBe(true);
    expect(combien(screen, 'Boutik+ réessaie tout seul.')).toBe(2);
    expect(screen.shows("Boutik+ ne le renvoie plus")).toBe(false);

    await screen.press('Incidents');
    await screen.settle();
    expect(screen.shows('Robe brodée')).toBe(true);
    expect(screen.shows(`Shop+ n'a pas encore reçu le refus. Premier envoi ${quand(S_REFUS)}, heure de Ouagadougou.`), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(combien(screen, 'Boutik+ réessaie tout seul.')).toBe(1);

    for (const brut of ['shop-plus', 'undelivered', 'rejected', 'ailleurs']) {
      expect(screen.texts().some((t) => t.includes(brut)), `« ${brut} » never on screen`).toBe(false);
    }
    screen.unmount();
  });

  it('a late « prêt » to Séra never reads « Shop+ l’a refusé », even from a board that says it is no longer tried; the founder’s own cancellation reads « l’annulation »', async () => {
    const S_ANNUL = iso(-2 * 60 * MINUTE);
    // As a board from before this release may still serve it: a Séra row it says is no longer tried.
    const SERA_GAREE = ligne('ord-fils-b-garee', 'Boubou brodé', {
      fulfillment: { acceptedAt: '2026-12-02T05:10:00.000Z', readyAt: '2026-12-02T05:30:00.000Z' },
      undelivered: [{ to: 'sera', fact: 'ready', since: S_SERA, retrying: false }],
    });
    const ANNULEE = ligne('ord-fils-b-annulee', 'Tissu indigo', {
      fulfillment: { refusedAt: '2026-12-02T05:20:00.000Z', refusPar: 'fondateur' },
      undelivered: [{ to: 'shop-plus', fact: 'rejected', since: S_ANNUL, retrying: true }],
    });
    wire([
      (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [SERA_GAREE, ANNULEE] } } : null),
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();

    await screen.press('Prêt à livrer');
    await screen.settle();
    expect(screen.shows('Boubou brodé'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(`Séra n'a pas encore reçu « prêt ». Premier envoi ${quand(S_SERA)}, heure de Ouagadougou.`), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows("Shop+ l'a refusé"), 'a message to Séra is never said refused by Shop+').toBe(false);
    expect(screen.shows('Boutik+ ne le renvoie plus'), 'nor said no longer sent').toBe(false);

    await screen.press('Incidents');
    await screen.settle();
    expect(screen.shows('Tissu indigo'), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(
      screen.shows(`Shop+ n'a pas encore reçu l'annulation. Premier envoi ${quand(S_ANNUL)}, heure de Ouagadougou.`),
      `his own cancellation is not named. On screen: ${JSON.stringify(screen.texts())}`,
    ).toBe(true);
    expect(screen.shows("Shop+ n'a pas encore reçu le refus"), 'his cancellation is not the supplier’s refusal').toBe(false);
    expect(combien(screen, 'Boutik+ réessaie tout seul.')).toBe(1);
    screen.unmount();
  });

  it('the board read keeps a late message only when it knows to whom, which, since when and whether it is still tried', async () => {
    wire([(path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [ACCEPTEE, SANS, ETRANGE, PRETE, REFUSEE] } } : null)]);
    const lu = await resolveOperationsService()!.listPaidOrders('cle-ops');
    expect(lu.ok, JSON.stringify(lu)).toBe(true);
    const rangs = new Map((lu.ok ? lu.orders : []).map((o) => [o.orderId, o]));
    expect(rangs.size, 'every row read').toBe(5);
    const envoye = (r: object): unknown => (r as Record<string, unknown>)['undelivered'];
    for (const r of [ACCEPTEE, PRETE, REFUSEE]) expect(rangs.get(r.orderId)!.undelivered, r.orderId).toEqual(envoye(r));
    expect(rangs.get(SANS.orderId), 'nothing late, nothing added').not.toHaveProperty('undelivered');
    expect(rangs.get(ETRANGE.orderId), 'an unknown receiver, an unknown message, a date that is not one, a « still tried » that is not yes or no: all dropped').not.toHaveProperty('undelivered');
  });
});
