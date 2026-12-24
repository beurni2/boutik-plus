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
 * ═══ RENDU-RÉEL — a locked code reaches the founder as a Séra alert ═══
 *
 * After five refused tries, Séra locks the pickup check, the buyer's code or
 * the return handover, and raises an alert in the founder's book. Each shows
 * on Opérations like Séra's other alerts: what is locked, which order, since
 * when on the Ouagadougou clock, who holds the parcel, and whom to call before
 * unlocking. « J'ai vu » closes it in Séra's book, and only Séra's answer
 * takes it away. BOUTIK-R2 phase 5b (pack F-74, F-84): the row in
 * « Incidents » says what, which order and since when; whom to call and
 * « J'ai vu » are on the alert's own page.
 *
 * The three lines (`{id: '<scenario>:<orderId>:<since>', scenario, orderId,
 * since}`) are served by `alertes-porte-double.ts` through the harness, which
 * judges each answer at Séra's base against the forms Séra's suite recorded
 * (canon 3.39.0).
 *
 * The real console root is mounted and pressed; only `globalThis.fetch` is
 * faked. Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE_SERA = 'boutik.coursiers.cle';
const CLE_OPS = 'boutik.operateur.cle';
const OPS = 'cle-sera-du-fondateur';
const MINUTE = 60_000;
const PERDU = 'Colis perdu en route';
const VU = "J'ai vu";
const ILLISIBLE = "Les alertes Séra n'ont pas pu être lues. La console réessaie toute seule.";

const VERROUS = [
  {
    scenario: 'pickup_check_locked',
    titre: 'Vérification au ramassage bloquée',
    depuis: (quand: string) => `Bloquée par Séra ${quandOuaga(quand, new Date())}, heure de Ouagadougou.`,
    suite: "Cinq essais ont été refusés au ramassage. Le coursier n'a pas pris le colis : le vendeur le garde. Appelez le vendeur et le coursier, puis débloquez dans Livraisons.",
  },
  {
    scenario: 'drop_code_locked',
    titre: 'Code de la cliente bloqué',
    depuis: (quand: string) => `Bloqué par Séra ${quandOuaga(quand, new Date())}, heure de Ouagadougou.`,
    suite: "Cinq mauvais codes ont été tapés. Rien n'a été remis : le coursier garde le colis. Appelez la cliente et le coursier, puis débloquez dans Livraisons.",
  },
  {
    scenario: 'return_handover_locked',
    titre: 'Retour chez le vendeur bloqué',
    depuis: (quand: string) => `Bloqué par Séra ${quandOuaga(quand, new Date())}, heure de Ouagadougou.`,
    suite: 'Cinq essais ont été refusés au retour. Le coursier garde le colis. Appelez le vendeur et le coursier, puis débloquez dans Livraisons.',
  },
] as const;

const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();

/**
 * The alert book answers on the harness's checked path, so each line and each
 * close is judged against Séra's recorded forms. Séra's other doors meet a
 * network fault, as before: an outage is never kinder than a door.
 */
function brancher(lignes: readonly Record<string, unknown>[]): LivreDouble {
  const livre = livreLogistique(SERA_BASE, OPS, lignes);
  wire([livre.route]);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    if (url.origin === new URL(SERA_BASE).origin && url.pathname !== '/ops/alertes' && url.pathname !== '/ops/alertes/ack') {
      throw new TypeError('Failed to fetch');
    }
    return viaWire(input, init);
  };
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

describe('a locked code on Opérations, closed with « J\'ai vu »', () => {
  VERROUS.forEach((v, i) => {
    it(`${v.scenario}: what is locked, which order, since when, and whom to call before unlocking; « J'ai vu » closes it in the book`, async () => {
      const O = `ord-verrou-${i + 1}`;
      const since = iso(-12 * MINUTE);
      const vue = { id: `${v.scenario}:${O}:${since}`, scenario: v.scenario, orderId: O, since };
      const livre = brancher([vue]);
      const screen = await ouvrirOperations();
      await attendre(screen, () => screen.shows(v.titre), 'the alert on screen');
      expect(screen.shows(`Commande ${court(O)}`), 'which order').toBe(true);
      expect(screen.shows(v.depuis(since)), 'since when, on the Ouagadougou clock').toBe(true);
      expect(screen.shows(ILLISIBLE), 'read, not skipped').toBe(false);
      expect(screen.texts().some((t) => t.includes(v.scenario)), 'Séra\'s word never on screen').toBe(false);

      await ouvrirAlerte(screen, v.titre);
      expect(screen.shows(`Commande ${court(O)}`), 'which order, on its page').toBe(true);
      expect(screen.shows(v.suite), 'who holds the parcel and whom to call').toBe(true);
      expect(screen.texts().some((t) => t.includes(v.scenario)), 'nor on its page').toBe(false);

      await screen.press(VU);
      await attendre(screen, () => !screen.shows(v.titre), 'the alert leaving on Séra\'s answer');
      expect(livre.acks, 'ONE close, for that alert, as the founder, on his Séra key').toEqual([{ id: vue.id, by: 'founder', auth: `Bearer ${OPS}` }]);
      expect(livre.ouvertes(), 'ASK THE BOOK: closed').toEqual([]);
      expect(screen.shows(PERDU), 'the tree survived the press').toBe(true);
      screen.unmount();
    }, 20_000);
  });
});
