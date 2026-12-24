import React from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { ouvrir, ouvrirAlerte, retour } from './console-nav';
import { AppV2 } from '../src/v2/AppV2';
import { quandOuaga } from '../src/sos/view';
import { SERA, miniflareDuDepot } from './bundle-voisin';
import { court } from './nom-court';

/**
 * ═══ RENDU-RÉEL + SEAM — a message to Shop+ that has not got through, from
 * Séra's REAL alert book to the founder's console, closed with « J'ai vu » ═══
 *
 * Séra raises `message_not_delivered` when a message it sends Shop+ about a
 * parcel (delivered, refused, on the way, lost) has not got through. The alert
 * arrives on logistics' own `/produce/alerte` as a `reconciliation.alert.v1`;
 * the book then serves the founder ONE line `{ id:
 * 'message_not_delivered:<orderId>:<message>', scenario, orderId, message,
 * since }`, `message` one of four words. This walk mounts the REAL console
 * root, opens Opérations, and routes its fetch into Séra's OWN logistics
 * bundle on workerd — no app code stubbed, no stand-in at all. The line the
 * book serves is checked equal to the row the console walk feeds its double
 * (`rendu-fils-console.test.tsx`), and after each act it ASKS THE BOOK.
 *
 * ⚠ The bundle lives in the Séra repo: skipped, with the reason in the title,
 * where no clone sits beside this one.
 *
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS = 'test-sera-ops-fils-walk';
const INTAKE = 'test-sera-intake-fils-walk';
/** The key on logistics' `/produce/` door. */
const LIVREE = 'test-sera-livree-fils-walk';
const BASE = 'http://sera.test';
const CLE_SERA = 'boutik.coursiers.cle';
const CLE_OPS = 'boutik.operateur.cle';
const MINUTE = 60_000;

const PERDU = 'Colis perdu en route';
const VU = "J'ai vu";
const ILLISIBLE = "Les alertes Séra n'ont pas pu être lues. La console réessaie toute seule.";
const SUITE_COURSE = 'Créez sa course dans Commandes, puis confiez-la à un coursier.';
const TITRE = "Shop+ n'a pas encore reçu un message de Séra";
const MESSAGES = {
  livraison: 'Le message dit : colis livré.',
  refus: 'Le message dit : colis refusé.',
  transit: 'Le message dit : colis en route ou arrivé chez la cliente.',
  perdu: 'Le message dit : colis perdu.',
} as const;
type Mot = keyof typeof MESSAGES;
const SUITE = 'Séra garde ce message et le renvoie.';
const depuis = (since: string) => `Séra l'a signalé ${quandOuaga(since, new Date())}, heure de Ouagadougou, après une heure d'essais.`;

/** The row the console walk's double serves: the real book must serve exactly this. */
const vueMessage = (orderId: string, message: string, since: string) => ({
  id: `message_not_delivered:${orderId}:${message}`,
  scenario: 'message_not_delivered',
  orderId,
  message,
  since,
});

const Miniflare = miniflareDuDepot();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type Json = Record<string, unknown>;
const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();

interface Livre {
  /** The alert posted on logistics' own door, as a `reconciliation.alert.v1`. */
  signaler(orderId: string, message: Mot, serverTime: string): Promise<void>;
  /** The book's open lines, whole, as Séra serves them to the founder. */
  entrees(): Promise<Json[]>;
  /** Who closed it, as Séra's stored row says; null when Séra holds no such alert. */
  fermeePar(id: string): Promise<string | null>;
}

async function livre(): Promise<Livre> {
  SERA.exigerAJour();
  const dir = mkdtempSync(join(tmpdir(), 'fils-walk-'));
  dirs.push(dir);
  const mf = new Miniflare({
    modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
    durableObjects: { LOGISTICS: 'LogisticsDO' },
    durableObjectsPersist: dir,
    bindings: { SERA_OPS_SECRET: OPS, SERA_INTAKE_SECRET: INTAKE, SERA_COURSE_LIVREE_SECRET: LIVREE },
  });

  // ONLY globalThis.fetch is replaced: the console's own ports call it.
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (!url.startsWith(BASE)) throw new TypeError('Failed to fetch');
    return (await mf.dispatchFetch(url, init as never)) as unknown as Response;
  };

  const direct = async (path: string, key: string, body?: unknown): Promise<{ status: number; json: Json }> => {
    const r = (await mf.dispatchFetch(`${BASE}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })) as unknown as Response;
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Json };
  };
  const ok = async (path: string, key: string, body?: unknown): Promise<Json> => {
    const r = await direct(path, key, body);
    expect(r.status, `${path}: ${JSON.stringify(r.json)}`).toBe(200);
    return r.json;
  };

  return {
    signaler: async (orderId, message, serverTime) => {
      const r = await ok('/produce/alerte', LIVREE, {
        name: 'reconciliation.alert.v1',
        envelope: { command_id: `alerte-message-${orderId}-${message}`, correlation_id: `corr-${orderId}`, aggregateVersion: 0, actor: 'custody-service:ops-monitor', serverTime, version: '1' },
        payload: { scenario: 'message_not_delivered', order_id: orderId, message },
      });
      expect(r['duplicate']).toBe(false);
    },
    entrees: async () => (await ok('/ops/alertes', OPS))['alertes'] as Json[],
    fermeePar: async (id) => {
      const r = await direct('/ops/alertes/ack', OPS, { id, by: 'le-livre-seulement' });
      if (r.status === 404) return null;
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json['duplicate'], 'asked of a row already closed').toBe(true);
      return (r.json['alerte'] as Json)['acknowledgedBy'] as string;
    },
  };
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = BASE;
  (globalThis as { window?: unknown }).window = { location: { hash: '#operateur' } };
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete (globalThis as { window?: unknown }).window;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
});

/** Real I/O runs outside React's microtasks: wait, inside act, until it lands. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** His console, opened on Opérations with both his keys on this browser. */
async function ouvrirOperations(): Promise<Screen> {
  storage({ [CLE_OPS]: 'cle-ops-boutik', [CLE_SERA]: OPS });
  const screen = await mountEcran(<AppV2 />);
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  await screen.settle();
  await ouvrir(screen, 'Incidents');
  await attendre(screen, () => screen.shows(PERDU), 'Opérations reached');
  return screen;
}

const combien = (screen: Screen, fragment: string): number => screen.texts().filter((t) => t.includes(fragment)).length;

describe.skipIf(SERA.raisonSaut !== null)(SERA.titre('FILS — a message to Shop+ that has not got through, from the real Séra book to Opérations'), () => {
  it('the book serves the console\'s row; the card says which order, what the message says, since when, that it waits at Séra; « J\'ai vu » closes it in the book', async () => {
    const l = await livre();
    const O = 'ord-fils-walk-1';
    const signale = iso(-5 * MINUTE);
    await l.signaler(O, 'livraison', signale);
    const vue = vueMessage(O, 'livraison', signale);
    expect((await l.entrees()).find((a) => a['id'] === vue.id), 'the double, certified against the real line').toEqual(vue);

    const screen = await ouvrirOperations();
    await attendre(screen, () => screen.shows(TITRE), 'the alert on screen');
    expect(screen.shows(`Commande ${court(O)}`), 'which order').toBe(true);
    expect(screen.shows(depuis(signale)), 'since when, on the Ouagadougou clock').toBe(true);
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
    expect((await l.entrees()).map((a) => a['id']), 'ASK THE BOOK: closed').not.toContain(vue.id);
    expect(await l.fermeePar(vue.id), 'ASK THE BOOK: by the founder').toBe('founder');
    expect(screen.shows(PERDU), 'the tree survived the press').toBe(true);
    screen.unmount();
  }, 60_000);

  it('each of the four words: the book\'s line is the console\'s row, and each card says its message in its own words', async () => {
    const l = await livre();
    const mots: Mot[] = ['livraison', 'refus', 'transit', 'perdu'];
    const vues = [];
    for (const [i, mot] of mots.entries()) {
      const signale = iso(-(40 - i * 10) * MINUTE);
      const O = `ord-fils-walk-m${i + 1}`;
      await l.signaler(O, mot, signale);
      vues.push(vueMessage(O, mot, signale));
    }
    const entrees = await l.entrees();
    for (const vue of vues) expect(entrees.find((a) => a['id'] === vue.id), `the real line for « ${vue.message} »`).toEqual(vue);

    const screen = await ouvrirOperations();
    await attendre(screen, () => combien(screen, TITRE) === 4, 'the four alerts on screen');
    for (const [i, mot] of mots.entries()) {
      await ouvrirAlerte(screen, `Commande WALKM${i + 1}`);
      expect(combien(screen, MESSAGES[mot]), MESSAGES[mot]).toBe(1);
      expect(combien(screen, SUITE)).toBe(1);
      for (const vue of vues) expect(screen.texts().some((t) => t.includes(vue.id)), `« ${vue.id} » never on screen`).toBe(false);
      await retour(screen);
      await attendre(screen, () => combien(screen, TITRE) === 4, 'back on the list');
    }
    for (const vue of vues) expect(screen.texts().some((t) => t.includes(vue.id)), `« ${vue.id} » never on screen`).toBe(false);
    expect(screen.texts().some((t) => t.includes('message_not_delivered')), 'no Séra word on screen').toBe(false);
    expect(screen.shows(ILLISIBLE), 'every entry read').toBe(false);
    screen.unmount();
  }, 60_000);
});
