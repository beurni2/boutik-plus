import type { Screen } from './rendu';

/**
 * BOUTIK-R2 phase 4b (pack F-43 to F-47) — « Revendeuses » is drawn by a file
 * that comes with the room, and opens on its first tab, « Comptes ». A walk
 * waits for the desk to arrive, then goes where the founder goes: a tab, a
 * row, her page. These are his own taps, pressed through the harness like
 * every other — no state is set behind the screen.
 */
export async function bureauRevendeuses(screen: Screen): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    const tx = screen.texts();
    // the desk itself, its key door, or its refused-key sentence
    if (tx.includes('Comptes') || tx.includes('Collez la clé Shop+') || screen.shows("Cette clé n'est pas la bonne")) return;
    await new Promise((r) => setTimeout(r, 5));
    await screen.settle();
  }
  throw new Error(`the Revendeuses desk never arrived: ${JSON.stringify(screen.texts())}`);
}

export async function ongletVentes(screen: Screen): Promise<void> {
  await screen.press('Ventes');
}

export async function ongletClientes(screen: Screen): Promise<void> {
  await screen.press('Aider une cliente');
}

/** Her row (on « Comptes » or « Ventes »), then her page. */
export async function pageRevendeuse(screen: Screen, nom: string): Promise<void> {
  await screen.press(nom);
}
