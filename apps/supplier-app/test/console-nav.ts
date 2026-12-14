import { act } from 'react-test-renderer';
import type { Screen } from './rendu';

/**
 * BOUTIK-R2 phase 2 — how a walk opens a destination of the console: the way
 * his thumb does it on a phone (the walks mount at 360 px wide): « Menu »,
 * then the destination's word. The menu is drawn before the work, so its link
 * is the first control carrying that word; the work it covers is out of reach
 * while it is open (the harness refuses to press a control behind
 * `pointerEvents="none"`).
 */
export async function ouvrir(screen: Screen, destination: string): Promise<void> {
  await screen.press('Menu');
  await screen.press(destination, 0);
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
