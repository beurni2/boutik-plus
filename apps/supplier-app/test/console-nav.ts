import { act } from 'react-test-renderer';
import type { Screen } from './rendu';

/**
 * BOUTIK-R2 phase 2 — how a walk opens a destination of the console: the way
 * his thumb does it on a phone (the walks mount at 360 px wide): « Menu »,
 * then the destination's word. The work the menu covers is out of reach while
 * it is open (the harness refuses to press a control behind
 * `pointerEvents="none"`), so the link pressed is the reachable one.
 */
export async function ouvrir(screen: Screen, destination: string): Promise<void> {
  await screen.press('Menu');
  // Phase 5c: the open-alerts line sits above every page, and its « Voir dans
  // Incidents » carries the word too — under the open menu, out of reach. The
  // menu's link is the first control with that word his thumb CAN reach; a
  // control off screen or dead still fails loudly.
  for (let i = 0; ; i += 1) {
    try {
      await screen.press(destination, i);
      return;
    } catch (e) {
      if (!(e instanceof Error) || !e.message.includes('unreachable')) throw e;
    }
  }
}

/**
 * BOUTIK-R2 phase 5b — how a walk opens one of Séra's open alerts in the
 * Incidents room (pack F-74, F-84): its row, by the alert's title, then its
 * own page, whose act is « J'ai vu ». Fails, saying what was on screen, if
 * the page never comes.
 */
export async function ouvrirAlerte(screen: Screen, titre: string): Promise<void> {
  await screen.press(titre);
  for (let i = 0; i < 80 && !screen.canPress(VU); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  if (!screen.canPress(VU)) throw new Error(`the page of « ${titre} » never opened. On screen: ${JSON.stringify(screen.texts())}`);
}

/** Back from a page of the console: the page's own « Retour ». */
export async function retour(screen: Screen): Promise<void> {
  await screen.press('Retour');
}

const VU = "J'ai vu";
