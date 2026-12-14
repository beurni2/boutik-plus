import type { Screen } from './rendu';

/**
 * BOUTIK-R2 phase 4a (pack F-35 to F-42, F-89) — « Fournisseurs » opens on its
 * list. A walk that tests one supplier's acts first goes where the founder
 * goes: his row, then his page. Admitting a supplier is its own page. These
 * are his own taps, pressed through the harness like every other — no state
 * is set behind the screen.
 */
export async function pageFournisseur(screen: Screen, nomOuNumero: string): Promise<void> {
  await screen.press(nomOuNumero);
}

export async function pageAjout(screen: Screen): Promise<void> {
  await screen.press('Ajouter un fournisseur');
}

/** « Ajouter un fournisseur », his name, « Créer cet accès fournisseur ». */
export async function ajouterFournisseur(screen: Screen, nom: string): Promise<void> {
  await pageAjout(screen);
  await screen.type(nom, 'Nom du fournisseur');
  await screen.press('Créer cet accès fournisseur');
}

/** Back to the list from a page. */
export async function retourListe(screen: Screen): Promise<void> {
  await screen.press('Retour');
}
