import type { Screen } from './rendu';

/**
 * BOUTIK-R2 phase 4c (pack F-79 to F-82) — « Paramètres » is drawn by a file
 * that comes with the room, and opens on its first tab, « Accès et sécurité ».
 * A walk waits for the desk to arrive, then presses the tab the founder
 * presses — his own taps, through the harness, no state set behind the screen.
 */
export async function bureauParametres(screen: Screen): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (screen.texts().includes('Accès et sécurité')) return;
    await new Promise((r) => setTimeout(r, 5));
    await screen.settle();
  }
  throw new Error(`the Paramètres desk never arrived: ${JSON.stringify(screen.texts())}`);
}

export async function onglet(screen: Screen, nom: 'Accès et sécurité' | 'Arrêter les ventes' | 'Aider une cliente' | 'Limite provisoire' | 'État des services'): Promise<void> {
  await screen.press(nom);
  await screen.settle();
}
