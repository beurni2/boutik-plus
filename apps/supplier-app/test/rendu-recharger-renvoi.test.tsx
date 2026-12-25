import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Screen } from './rendu';
import { SAlertesSera } from '../src/alertes/section';
import { ouvrirAlerte } from './console-nav';
import { livreLeviers, rider } from './leviers-sera-double';
import { livreLogistique } from './alertes-porte-double';

/**
 * ═══ RENDU-RÉEL — RECHARGER-1: « Renvoyer au vendeur » whose file does not come ═══
 *
 * The way home of a cancelled order's sealed parcel is its own file, loaded on
 * his first press. After a release, a page left open can ask for a file the
 * new version no longer has: the alert's page then says the part did not open
 * and that a new version may have come, with « Recharger la page » first and
 * « Réessayer » — never « Ça n'a pas marché », which tells him to try the
 * very thing that cannot help.
 *
 * ═══ BOUNDS OF THE ONE IMPORT DOUBLE (as in rendu-sections-plus-tard) ═══
 * · It ONLY makes the load fail: its factory throws the error a browser gives
 *   when a lazily loaded file cannot be fetched; it never returns a module.
 * · It is removed before « Réessayer », which loads the real file.
 * · Everything else is the harness's usual boundary — `fetch`, the browser
 *   storage — and the page's own reload (`location.reload`, a host boundary),
 *   recorded and never run.
 * · APPEARANCE: nothing.
 */

const SERA_BASE = 'http://sera.test';
const CLE = 'cle-sera-test';
const ZONE = '../src/coursiers/zone';
const PANNE = (): never => {
  throw new TypeError('Failed to fetch dynamically imported module');
};

const TITRE = 'Commande annulée, mais un coursier a déjà le colis';
const RENVOYER = 'Renvoyer au vendeur';
const QUESTION = 'Renvoyer ce colis au vendeur ?';
const ABSENTE = "Cette partie n'a pas pu s'ouvrir. Une nouvelle version est peut-être arrivée : rechargez la page.";
const ECHEC = "Ça n'a pas marché. Réessayez.";
const RECHARGER = 'Recharger la page';
const REESSAYER = 'Réessayer';
const VU = "J'ai vu";

const AT = new Date(Date.now() - 3_600_000).toISOString();
const lieuAvant = (globalThis as { location?: unknown }).location;
let rechargements = 0;

async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
}

/** The room's hold on the open page, nothing more. */
function Salle() {
  const [page, setPage] = React.useState<string | null>(null);
  return <SAlertesSera page={page} onPage={setPage} onRetour={() => setPage(null)} visible onVoirCommande={() => undefined} />;
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
  storage({ 'boutik.coursiers.cle': CLE });
  rechargements = 0;
  (globalThis as { location?: unknown }).location = { reload: () => { rechargements += 1; } };
});
afterEach(() => {
  vi.doUnmock(ZONE);
  (globalThis as { location?: unknown }).location = lieuAvant;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('the alert of a cancelled order whose parcel a rider holds: the way home\'s file does not come', () => {
  it('the page says the part did not open, « Recharger la page » reloads, « Réessayer » loads the real act on its question, and « J\'ai vu » stays his', async () => {
    const livre = livreLeviers({ cle: CLE, at: AT, riders: [rider('rider-awa', 'Awa', AT)], annulees: [{ orderId: 'ord-annulee' }] });
    const alertes = livreLogistique(SERA_BASE, CLE, [
      { id: 'order_cancelled_after_seal:ord-annulee', scenario: 'order_cancelled_after_seal', orderId: 'ord-annulee', since: new Date(Date.now() - 1_800_000).toISOString() },
    ]);
    wire([alertes.route, ...livre.routes]);
    const s = await mountEcran(<Salle />);
    await attendre(s, () => s.shows(TITRE), 'the alert on screen');
    await ouvrirAlerte(s, TITRE);

    vi.doMock(ZONE, PANNE);
    await s.press(RENVOYER);
    await attendre(s, () => s.shows(ABSENTE), 'the page saying the part did not open');
    expect(s.shows(ECHEC), 'a file that did not come said as an act that failed').toBe(false);
    expect(s.shows(QUESTION), 'the act claimed to have opened').toBe(false);
    expect(s.canPress(VU), 'the alert\'s own act went with the part').toBe(true);
    await s.press(RECHARGER);
    expect(rechargements, '« Recharger la page » reloaded nothing').toBe(1);

    vi.doUnmock(ZONE);
    await s.press(REESSAYER);
    await attendre(s, () => s.shows(QUESTION), 'the real act, on its question, after « Réessayer »');
    expect(s.shows(ABSENTE), 'the line stayed after the part opened').toBe(false);
    s.unmount();
  }, 20_000);
});
