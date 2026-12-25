import React, { useEffect, useState } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react-test-renderer';
import { Pressable, Text } from 'react-native';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { avecLimite } from '../src/ui/limite-erreur';
import { direEcranArrete } from '../src/fournisseur/ecran-arrete';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — ECRAN-ARRETE-1: the supplier's page stopped, and says so ═══
 *
 * A page that throws shows « L'écran s'est arrêté » and « Recharger », and
 * until now nobody but the supplier knew. Here the real crash screen and the
 * page's real way of telling it are mounted around a screen that throws on a
 * tap; `fetch` and the browser's storage are the only doubles. What the order
 * service does with it is `ecran-arrete.e2e.test.ts`, and both together are
 * `rendu-ecran-arrete.e2e.test.tsx`.
 *
 * ⚠ WHAT THESE WALKS MAY NEVER CLAIM: appearance.
 */

const CODE = 'AAAA-BBBB-CCCC';
const PORTE = '/fulfillment/ecran-arrete';
const DIT = t('limite.dit');
const RECHARGER = t('limite.recharger');
const FICHIER = 'https://boutik-plus-fournisseur.pages.dev/_expo/static/js/web/index-1a2b3c4d5e6f70819293a4b5c6d7e8f9.js';

/** What the page threw, the way a browser hands it over. */
function erreur(nom: string, message: string, pile: string): Error {
  const e = new Error(message);
  e.name = nom;
  e.stack = pile;
  return e;
}
const SAC = erreur(
  'TypeError',
  "Cannot read properties of undefined (reading 'Awa Traore 70 00 00 01')",
  `TypeError: Cannot read properties of undefined (reading 'Awa Traore 70 00 00 01')
    at Object.render (${FICHIER}:12:3456)
    at ${FICHIER}:98:7`,
);

let lance: unknown = SAC;
function Boum() {
  const [casse, setCasse] = useState(false);
  if (casse) throw lance;
  return (
    <Pressable onPress={() => setCasse(true)} accessibilityRole="button">
      <Text>Déclencher</Text>
    </Pressable>
  );
}
const SaPage = avecLimite(Boum, direEcranArrete);

/** The door, answering what the walk says; `null` is a phone with no network. */
const porte = (reponse: { status: number; json: Record<string, unknown> } | null): Route => (p) => {
  if (p !== PORTE) return null;
  if (reponse === null) throw new TypeError('Failed to fetch');
  return reponse;
};
const OUI = { status: 200, json: { ok: true } };
const dits = (w: Wire): unknown[] => w.calls.filter((c) => c.path === PORTE).map((c) => c.body);

const erreurs = console.error;
beforeEach(() => {
  console.error = () => {};
  lance = SAC;
  wiredEnv();
  storage({ 'boutik.fournisseur.code': CODE });
});
afterEach(() => {
  console.error = erreurs;
  delete (globalThis as { location?: unknown }).location;
  delete (globalThis as { fetch?: unknown }).fetch;
});

async function arreter(): Promise<Screen> {
  const screen = await mountEcran(<SaPage />, { crashAttendu: true });
  await screen.press('Déclencher');
  await laisser(screen);
  return screen;
}
/** Lets an answer already on its way land. */
async function laisser(screen: Screen): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await screen.settle();
  }
}

describe('a supplier’s page that stops tells Boutik+', () => {
  it('once, under the supplier’s code: the error’s name and its places in the code, never its words', async () => {
    const w = wire([porte(OUI)]);
    const screen = await arreter();
    expect(w.calls).toHaveLength(1);
    expect({ methode: w.calls[0]!.method, chemin: w.calls[0]!.path, cle: w.calls[0]!.headers['authorization'], corps: w.calls[0]!.body }).toEqual({
      methode: 'POST', chemin: PORTE, cle: `Bearer ${CODE}`,
      corps: { erreur: 'TypeError', ou: ['index-1a2b3c4d:12:3456', 'index-1a2b3c4d:98:7'] },
    });
    expect(screen.shows(t('limite.titre'))).toBe(true);
    expect(screen.shows(DIT), 'the service took it: the screen may say so').toBe(true);
    screen.unmount();
  });

  it('and « Recharger » stays the one act, whatever became of the message', async () => {
    const reloads: number[] = [];
    (globalThis as { location?: unknown }).location = { reload: () => reloads.push(1) };
    for (const reponse of [OUI, null]) {
      wire([porte(reponse)]);
      const screen = await arreter();
      expect(screen.canPress(RECHARGER)).toBe(true);
      await screen.press(RECHARGER);
      expect(screen.shows(t('limite.titre')), 'the browser opens the page again: the app does not start once more under it').toBe(true);
      screen.unmount();
    }
    expect(reloads).toHaveLength(2);
  });

  it('it leaves even when « Recharger » is touched at once: the browser finishes the call for a page that is gone', async () => {
    wire([porte(OUI)]);
    const envoyer = globalThis.fetch;
    const gardes: unknown[] = [];
    (globalThis as { fetch: unknown }).fetch = (url: string, init?: RequestInit) => {
      gardes.push(init?.keepalive);
      return envoyer(url, init);
    };
    const screen = await arreter();
    expect(gardes).toEqual([true]);
    screen.unmount();
  });

  it('the screen promises nothing the service did not take: refused, too many, broken, no network', async () => {
    const non: readonly [string, Parameters<typeof porte>[0]][] = [
      ['a code cut since', { status: 401, json: { ok: false, reason: 'unauthorized' } }],
      ['a service that does not know this door yet', { status: 404, json: { error: 'not_found' } }],
      ['too many asks', { status: 429, json: { ok: false, reason: 'too_many_requests' } }],
      ['a service that broke', { status: 500, json: {} }],
      ['no network', null],
    ];
    for (const [quoi, reponse] of non) {
      const w = wire([porte(reponse)]);
      const screen = await arreter();
      expect(dits(w), quoi).toHaveLength(1);
      expect(screen.shows(DIT), quoi).toBe(false);
      expect(screen.shows(t('limite.texte')), quoi).toBe(true);
      screen.unmount();
    }
  });

  it('one stop is one stop, however many errors it raised: the first is told, and every one is still written in the browser’s log', async () => {
    function Carte({ n, casse }: { n: number; casse: boolean }) {
      useEffect(() => {
        if (casse) throw erreur(['TypeError', 'RangeError', 'Error'][n]!, 'x', `    at f (${FICHIER}:${n + 1}:1)`);
      }, [n, casse]);
      return <Text>{`Commande ${n}`}</Text>;
    }
    function TroisCartes() {
      const [casse, setCasse] = useState(false);
      return (
        <Pressable onPress={() => setCasse(true)} accessibilityRole="button">
          <Text>Déclencher</Text>
          {[0, 1, 2].map((n) => <Carte key={n} n={n} casse={casse} />)}
        </Pressable>
      );
    }
    const notes: unknown[] = [];
    console.error = (...mots: unknown[]) => { if (mots[0] === '[boutik] écran arrêté') notes.push((mots[1] as Error).name); };
    const Page = avecLimite(TroisCartes, direEcranArrete);
    const w = wire([porte(OUI)]);
    const screen = await mountEcran(<Page />, { crashAttendu: true });
    await screen.press('Déclencher');
    await laisser(screen);
    expect(notes).toEqual(['TypeError', 'RangeError', 'Error']);
    expect(dits(w)).toEqual([{ erreur: 'TypeError', ou: ['index-1a2b3c4d:1:1'] }]);
    expect(screen.shows(DIT)).toBe(true);
    screen.unmount();
  });

  it('nobody signed in: nothing is sent, for nobody could be named', async () => {
    storage();
    const w = wire([porte(OUI)]);
    const screen = await arreter();
    expect(w.calls).toEqual([]);
    expect(screen.shows(DIT)).toBe(false);
    expect(screen.canPress(RECHARGER)).toBe(true);
    screen.unmount();
  });

  it('a page opened again and stopped again says it again; until that answer comes the screen does not say it, and its line is there already', async () => {
    const w = wire([porte(OUI)]);
    const screen = await arreter();
    expect(screen.shows(DIT)).toBe(true);
    const lignes = screen.texts().length;

    const vite = globalThis.fetch;
    let repondre = (): void => {};
    (globalThis as { fetch: unknown }).fetch = async (url: string, init?: RequestInit) => {
      await new Promise<void>((r) => { repondre = r; });
      return vite(url, init);
    };
    // No page to reload here: « Recharger » opens the app again.
    await screen.press(RECHARGER);
    await screen.press('Déclencher');
    await laisser(screen);
    expect(screen.shows(t('limite.titre'))).toBe(true);
    expect(screen.shows(DIT), 'the first answer, left on the new screen').toBe(false);
    expect(screen.texts(), 'a line that comes later would move « Recharger » under a thumb').toHaveLength(lignes);
    repondre();
    await laisser(screen);
    expect(dits(w)).toHaveLength(2);
    expect(screen.shows(DIT)).toBe(true);
    screen.unmount();
  });
});

describe('what is said of an error, whatever threw it', () => {
  const cas: readonly [string, unknown, { erreur: string; ou: string[] }][] = [
    ['Safari and Firefox write the place after the function’s name', erreur('RangeError', 'x', `rendre@${FICHIER}:3:45\n@${FICHIER}:6:7`), { erreur: 'RangeError', ou: ['index-1a2b3c4d:3:45', 'index-1a2b3c4d:6:7'] }],
    ['a part of the page loaded later has its own file', erreur('Error', 'x', `Error: x\n    at a (${FICHIER.replace('index-', 'question-deconnexion-')}:1:2)`), { erreur: 'Error', ou: ['question-deconnexion-1a2b3c4d:1:2'] }],
    ['the first five places are enough', erreur('Error', 'x', Array.from({ length: 9 }, (_, i) => `    at f (${FICHIER}:${i + 1}:1)`).join('\n')), { erreur: 'Error', ou: [1, 2, 3, 4, 5].map((i) => `index-1a2b3c4d:${i}:1`) }],
    ['the browser’s own places are not the page’s', erreur('NotFoundError', 'x', 'NotFoundError: x\n    at Node.removeChild (<anonymous>)\n    at chrome-extension://abcdef/content.js:1:2'), { erreur: 'NotFoundError', ou: [] }],
    ['a name that is not one word is not said', erreur('Awa Traore, 70 00 00 01', 'x', ''), { erreur: 'Error', ou: [] }],
    ['no list of places at all', Object.assign(new Error('x'), { stack: undefined }), { erreur: 'Error', ou: [] }],
    ['a throw that is no error', 'Awa Traore, 70 00 00 01', { erreur: 'Error', ou: [] }],
  ];
  it.each(cas)('%s', async (_nom, jete, attendu) => {
    lance = jete;
    const w = wire([porte(OUI)]);
    const screen = await arreter();
    expect(dits(w)).toEqual([attendu]);
    screen.unmount();
  });

  it('a throw that is no error has no place: the page never gives the place of its own message instead', async () => {
    lance = 'Awa Traore, 70 00 00 01';
    const w = wire([porte(OUI)]);
    const avant = Error.prepareStackTrace;
    Error.prepareStackTrace = () => `Error\n    at lire (${FICHIER}:1:1)`;
    try {
      const screen = await arreter();
      expect(dits(w)).toEqual([{ erreur: 'Error', ou: [] }]);
      screen.unmount();
    } finally {
      Error.prepareStackTrace = avant;
    }
  });
});

describe('only the supplier’s page says it', () => {
  it('the founder’s console says nothing of its own: the person in front of it is the one who would read it', async () => {
    const Console = avecLimite(Boum);
    const w = wire([porte(OUI)]);
    const screen = await mountEcran(<Console />, { crashAttendu: true });
    await screen.press('Déclencher');
    await laisser(screen);
    expect(w.calls).toEqual([]);
    expect(screen.shows(t('limite.titre'))).toBe(true);
    expect(screen.shows(DIT)).toBe(false);
    screen.unmount();
  });

  it('the entry gives the supplier’s page its way of telling, behind the same fold as the page itself', () => {
    const entree = readFileSync(join(import.meta.dirname, '..', 'index.ts'), 'utf8');
    expect(entree).toMatch(/process\.env\.EXPO_PUBLIC_ROOT === 'fournisseur' \? require\('\.\/src\/fournisseur\/ecran-arrete'\)\.direEcranArrete : undefined,?\s*\),?\s*\);/);
  });
});
