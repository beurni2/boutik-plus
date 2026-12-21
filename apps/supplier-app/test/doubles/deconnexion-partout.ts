/**
 * ═══ RENDU-RÉEL — the browser's `storage` event, stood in (DECONNEXION-PARTOUT) ═══
 *
 * The supplier page ships to a browser, where one person may have it open in
 * two tabs. When one tab changes what the site keeps in the browser storage,
 * the browser tells every OTHER tab of the site with a `storage` event on
 * `window`, naming the key that changed (`null` when the whole storage was
 * cleared). That is a host boundary, like the storage `rendu.tsx` stands in
 * for, so it is doubled here — and installed only by the walks that need it
 * (a `window` in every walk would change what other code sees).
 *
 * ═══ BOUNDS (§9.8) ═══
 *
 * · `storage` LISTENERS AND THE EVENT'S `key`, NOTHING ELSE. No `oldValue`,
 *   `newValue` or `storageArea`: the app reads the storage itself, as it
 *   would after the event.
 * · THE OTHER TAB WRITES FIRST. A browser fires the event after the other
 *   tab's write has landed in the shared storage; a walk changes the storage
 *   double first, then calls `autreOnglet`, in that order.
 * · NEVER IN THE TAB THAT WROTE. A browser does not tell the tab that made the
 *   change: nothing here fires on the app's own writes.
 * · No history, no location. APPEARANCE: nothing.
 */
type Ecouteur = (e: { readonly key: string | null }) => void;

export interface Onglets {
  /** Another tab's change of `key` has landed: every listener hears it. */
  autreOnglet(key: string | null): void;
  /** The `storage` listeners the page holds right now. */
  readonly ecouteurs: number;
}

export function installerOnglets(): Onglets {
  const ecouteurs = new Set<Ecouteur>();
  (globalThis as { window?: unknown }).window = {
    addEventListener: (type: string, f: Ecouteur) => {
      if (type === 'storage') ecouteurs.add(f);
    },
    removeEventListener: (type: string, f: Ecouteur) => {
      if (type === 'storage') ecouteurs.delete(f);
    },
  };
  return {
    autreOnglet: (key) => {
      for (const f of [...ecouteurs]) f({ key });
    },
    get ecouteurs() {
      return ecouteurs.size;
    },
  };
}

export function retirerOnglets(): void {
  delete (globalThis as { window?: unknown }).window;
}
