import { useLayoutEffect, useRef } from 'react';
import { useCouche } from './retour-web';

/**
 * PAGE-EN-HAUT-1 — A PAGE OPENS AT ITS TOP, AND HIS LIST COMES BACK WHERE HE
 * LEFT IT.
 *
 * A room of the console draws its list, then the page of one row, in the SAME
 * scroller, and a scroller keeps its height whatever it holds. With forty rows
 * on a phone, a page tapped far down its list opened hundreds of pixels down,
 * its name and « Retour » above the screen; so did the next room; and a list
 * that stands on a frame of its own came back at its top, his place lost.
 *
 * THE RULE:
 *   · a page that opens stands at its top;
 *   · closed by HIM (« Retour », the phone's Back), it gives the list back
 *     where he left it. A list being read again has no rows to come back to:
 *     he stands at its top, and his place comes with them, unless he has moved
 *     meanwhile. (Some browsers hold a page still while rows come in above it;
 *     iPhones before iOS 27 do not, and nothing here counts on it.);
 *   · closed by itself (the course has left, the supplier is erased), it leaves
 *     the list at its top: what there is to say is said there;
 *   · a one-time code stands at the head of whatever he looks at, so that page,
 *     or that list, goes to its top for it.
 *
 * Moved at once, never gliding, and before the browser paints: he never sees a
 * list run past. Without a browser it does nothing: there is no height to read.
 *
 * CONSOLE-ONLY, on purpose: the supplier page does not have this, and ships
 * every line of a file it imports.
 */

/** The scroller under a page: in a browser, the element itself. */
interface Cadre {
  readonly scrollTop?: number;
  scrollTo(o: { y: number; animated: boolean }): void;
}

/** The one on screen: the console shows one page at a time. */
let cadre: Cadre | null = null;

/** The `ref` of every frame a list stands on. */
export const cadreDePage = (c: Cadre | null): void => {
  cadre = c;
};

const defiler = (y: number): void => {
  cadre?.scrollTo({ y, animated: false });
};

/**
 * Where the scroller stands as `vue` opens over a list and closes (`null`: the
 * list). `enTete`: a one-time code is on screen. `lue`: `null` while the list
 * he left is read again without its rows, `true` once they are there; `false`,
 * it could not be read or is no longer the one on screen, ends the wait where
 * he stands. Answers « he is leaving », called just before the page closes:
 * any other close is the page's own.
 */
export function usePlace(vue: string | null, enTete = false, lue: boolean | null = true): () => void {
  const r = useRef({ dessinee: vue, posee: vue, place: 0, parLui: false, attend: false, code: false }).current;
  // Read here because the list is still drawn: once the page has taken its
  // room, a shorter page has already pulled the height down.
  if (r.dessinee !== vue) {
    if (r.dessinee === null) r.place = cadre?.scrollTop ?? 0;
    r.dessinee = vue;
  }
  useLayoutEffect(() => {
    // A code moves the page once, as it comes: read or noted, nothing moves under his thumb.
    const code = enTete && !r.code;
    r.code = enTete;
    if (r.posee !== vue || code) {
      const rendue = vue === null && r.parLui && !enTete;
      r.posee = vue;
      r.parLui = false;
      r.attend = rendue && lue === null;
      defiler(rendue && !r.attend ? r.place : 0);
    } else if (r.attend) {
      // The reading he waited on is over.
      r.attend = false;
      if (lue && cadre?.scrollTop === 0) defiler(r.place);
    }
  }, [r, vue, enTete, lue]);
  return () => {
    r.parLui = true;
  };
}

/** A page over a list, whole: the layer the browser's Back closes, and the
 *  place. Answers what its « Retour » does; `fermer` alone is a page that
 *  closes by itself. */
export function usePage(cle: string | null, fermer: () => void, enTete = false, lue: boolean | null = true): () => void {
  const parLui = usePlace(cle, enTete, lue);
  const retour = (): void => {
    parLui();
    fermer();
  };
  useCouche(cle, retour);
  return retour;
}

/** Another room in the same scroller opens at its top. */
export function useSalle(salle: string): void {
  useLayoutEffect(() => defiler(0), [salle]);
}
