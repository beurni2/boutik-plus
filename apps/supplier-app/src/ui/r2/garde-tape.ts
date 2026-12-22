import { useEffect, useState } from 'react';

/**
 * SECOND-TAP-1 — a tap that was already on its way when the screen moved is
 * not a choice about what now stands under the finger.
 *
 * One second: long enough for the end of a double tap and for an impatient
 * second one, short enough that a person who has read the new screen never
 * meets it. Browsers hold the « allow » button of their own permission
 * questions the same way, for the same reason.
 */
export const GARDE_MS = 1_000;

/**
 * True while what stands on screen — named by `repere` — has not stood still
 * for GARDE_MS. True from the very render that shows it, never one render
 * later. `null` = nothing on screen to guard; what comes after it is new.
 */
export function useGardeTape(repere: string | null): boolean {
  const [pose, setPose] = useState<string | null>(null);
  useEffect(() => {
    if (repere === null) return undefined;
    const minuteur = setTimeout(() => setPose(repere), GARDE_MS);
    // Forgotten as soon as it changes: a screen that comes back to what it was is new again.
    return () => {
      clearTimeout(minuteur);
      setPose(null);
    };
  }, [repere]);
  return repere !== null && repere !== pose;
}
