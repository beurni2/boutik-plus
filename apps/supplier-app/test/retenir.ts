import { act } from 'react-test-renderer';

/**
 * A slow road, held by the walk: from here each call waits until the walk lets
 * it go on, before the service has it, or (`auRetour`) once the service has
 * answered it: an answer already old when it lands. `base`: the road to that
 * service alone. Only `globalThis.fetch` is wrapped, so every call still
 * reaches the walk's own stand-in and its judge.
 */
export function retenir({ auRetour = false, base = '' }: { auRetour?: boolean; base?: string } = {}) {
  const vite = globalThis.fetch;
  const retenus: { url: string; passer: () => void }[] = [];
  let bonne = false;
  (globalThis as { fetch: unknown }).fetch = async (url: string, init?: RequestInit) => {
    if (bonne || !url.startsWith(base)) return vite(url, init);
    const reponse = auRetour ? await vite(url, init) : null;
    await new Promise<void>((r) => { retenus.push({ url, passer: r }); });
    return reponse ?? vite(url, init);
  };
  const de = (porte: string): typeof retenus => retenus.filter((r) => new URL(r.url).pathname === porte);
  const enRoute = (porte: string): number => de(porte).length;
  const relacher = async (porte: string, lequel: 'premier' | 'dernier' = 'premier'): Promise<void> => {
    for (let i = 0; i < 80 && enRoute(porte) === 0; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    const appel = de(porte).at(lequel === 'premier' ? 0 : -1);
    if (appel === undefined) throw new Error(`${porte} was never called`);
    retenus.splice(retenus.indexOf(appel), 1);
    appel.passer();
  };
  /** From here nothing more is held; what already waits still waits, to land after what is asked now. */
  const laisserPasser = (): void => { bonne = true; };
  /** The road is good again: what waited goes on, and nothing waits any more, not even a port that kept this road. */
  const finir = (): void => {
    bonne = true;
    (globalThis as { fetch: unknown }).fetch = vite;
    for (const r of retenus.splice(0)) r.passer();
  };
  return { relacher, enRoute, laisserPasser, finir };
}
