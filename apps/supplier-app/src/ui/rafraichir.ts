/**
 * CROISSANCE-1 (AUDIT-B+2 F-04 d) — THE MINUTE REFRESH RUNS ONLY WHILE
 * SOMEONE IS LOOKING.
 *
 * His page and the founder's console re-read the order book every minute, and
 * a tab left open behind others re-read it all day for nobody: every one of
 * those reads counts against the account's daily allowance (Free plan,
 * account-wide — when it runs out, every storage read on the account fails
 * until midnight UTC). A hidden page now reads nothing; the moment it is in
 * front of him again it reads once at once — so he never looks at a stale
 * list — and then every minute as before.
 *
 * THE BROWSER ONLY. On a phone app there is no `document`, and the refresh
 * keeps its old rhythm there (the audit's finding is the web pages; the
 * native apps are not on this road today).
 *
 * This lowers how often a page reads; it does not bound what one read costs —
 * that is the order book's own work (CROISSANCE-1, `fulfillment-do.ts`).
 *
 * CROISSANCE-2 — A READ STILL ON ITS WAY HOLDS THE MINUTE. On a slow line a
 * read can outlast the minute, and each minute used to start another one on
 * top of it: the reads piled up, slowed each other and spent the account's
 * allowance for nothing. A read handed over as a promise now holds the
 * refresh until it ends; a minute, or the tab coming back, that finds it on
 * its way starts none and is not made up later. Every read through
 * `fetchBorne` ends within its ceiling, so the hold always lets go. A read
 * that returns nothing keeps the old rhythm.
 *
 * SONNERIE-1 — ANOTHER REASON TO READ NOW (`signal`): the supplier's phone rang
 * for a new order. A page in front of her reads at once; a hidden one does not:
 * it reads when it is in front of her again, as it already did.
 */
type DocumentVisible = {
  readonly visibilityState?: string;
  addEventListener?(type: 'visibilitychange', listener: () => void): void;
  removeEventListener?(type: 'visibilitychange', listener: () => void): void;
};

/** Start the refresh; the returned function stops it (an effect's cleanup). `signal` starts listening, and hands back what stops it. */
export function rafraichirQuandVisible(charger: () => void | Promise<unknown>, chaqueMs: number, signal?: (lire: () => void) => () => void): () => void {
  const doc = (globalThis as { document?: DocumentVisible }).document;
  const cachee = (): boolean => doc?.visibilityState === 'hidden';
  let h: ReturnType<typeof setInterval> | null = null;
  let enCours = false;
  const lire = (): void => {
    if (enCours) return;
    const lecture = charger();
    if (lecture instanceof Promise) {
      enCours = true;
      const fin = (): void => {
        enCours = false;
      };
      lecture.then(fin, fin);
    }
  };
  const demarrer = (): void => {
    if (h === null) h = setInterval(lire, chaqueMs);
  };
  const arreter = (): void => {
    if (h !== null) {
      clearInterval(h);
      h = null;
    }
  };
  const surChangement = (): void => {
    if (cachee()) {
      arreter();
    } else if (h === null) {
      lire();
      demarrer();
    }
  };
  if (!cachee()) demarrer();
  doc?.addEventListener?.('visibilitychange', surChangement);
  const arreterSignal = signal?.(() => { if (!cachee()) lire(); });
  return () => {
    arreter();
    arreterSignal?.();
    doc?.removeEventListener?.('visibilitychange', surChangement);
  };
}
