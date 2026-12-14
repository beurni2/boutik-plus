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
