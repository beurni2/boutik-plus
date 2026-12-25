/**
 * ACTUALISER-VRAI-1 — which answer may write a list that is read again and
 * again: when the room opens, by the minute, on « Actualiser la liste », after
 * his act.
 *
 * On a slow line these answers cross. One asked before his act never counts,
 * whatever it says: it may still show what he has just changed. Nor does one
 * older than the list on screen. Any other good answer is shown at once, even
 * while a newer one is on its way. And when the newest gives nothing, the list
 * stays, said to be old, unless he has acted since it was read.
 */
export type Arrivee =
  /** Its answer is the list now. */
  | 'ecrire'
  /** Nothing came: the list on screen stays, said to be old. */
  | 'garder'
  /** Nothing came, and no list read since his act stands on screen. */
  | 'echouer'
  /** Something newer decides. */
  | 'ignorer';

export interface OrdreLectures {
  /** A read leaves: its number, to give back when it lands. */
  demander(): number;
  /** He has acted: the reads asked until now are from before it. */
  acte(): void;
  arrive(n: number, ok: boolean): Arrivee;
  /** The list on screen was read since his last act. */
  tient(): boolean;
}

export function ordreLectures(): OrdreLectures {
  let demandee = 0;
  let affichee = 0;
  let acte = 0;
  const tient = (): boolean => affichee > acte;
  return {
    demander: () => ++demandee,
    acte: () => {
      acte = demandee;
    },
    arrive: (n, ok) => {
      if (n <= affichee || n <= acte) return 'ignorer';
      if (ok) {
        affichee = n;
        return 'ecrire';
      }
      if (n < demandee) return 'ignorer';
      return tient() ? 'garder' : 'echouer';
    },
    tient,
  };
}
