import { CORBEILLE_JOURS_MS, PAGE_LISTE } from './corbeille.js';
import { isOpaqueMediaKey } from './media-key.js';
import { ProductMediaService } from './media.js';
import type { MediaStore } from './media-store.js';

/**
 * PHOTO-PROVISOIRE-1 — an upload nothing claimed does not stay forever.
 *
 * A photograph or clip that enters through `PhotoDepot` (the founder's console
 * and a supplier's « prêt », both through offer-service) is PROVISIONAL: beside
 * it, a mark at `provisoire/` + its ref records when it came (the mark's own
 * write time, which is what the sweep reads). offer-service claims a ref
 * (`POST /media/garder`) before it stores it anywhere, and the claim removes
 * the mark. Whatever is still marked 30 days later (« 30 days, the same as
 * the hidden bin », the founder) goes the way a take-down goes: a photograph and its
 * vignette to the hidden bin, a clip erased. An upload through the public key
 * door is never marked, so a Séra rider's proof photograph is never swept.
 *
 * EVERY BUCKET CALL COUNTS (corbeille.ts): the hourly run gives the bin's sweep
 * at most 20 calls and its outcome 1; this sweep takes at most 3 lists, 6
 * calls per take-down (read, copy, read the vignette, copy, two removes) for
 * 2 of them, and 1 batch delete of their marks — 16, so the run stays at 37.
 */
export const PROVISOIRE_PREFIX = 'provisoire/';
export const marqueDe = (ref: string): string => `${PROVISOIRE_PREFIX}${ref}`;

/** Lists one run reads looking for old marks: young ones sort among them by their random token. */
const PAGES_PROVISOIRES = 3;

/** Old uploads one run takes down; the next run goes on, and a run that leaves some says « coupe ». */
export const PROVISOIRES_PAR_PASSAGE = 2;

export async function marquerProvisoire(store: MediaStore, ref: string, at: string): Promise<void> {
  await store.put(marqueDe(ref), new TextEncoder().encode(at), 'text/plain');
}

/** A claimed ref keeps its object: only its mark goes. A ref with no mark is already kept. */
export async function garderLesProvisoires(store: MediaStore, refs: readonly string[]): Promise<void> {
  await store.removeMany(refs.map(marqueDe));
}

/** The hourly run's second part: every mark written more than 30 days before `scheduledTime`, at most two a run. */
export async function balayerLesProvisoires(
  store: MediaStore,
  scheduledTime: number,
): Promise<{ provisoires: number; complet: boolean }> {
  const limite = scheduledTime - CORBEILLE_JOURS_MS;
  const vieilles: string[] = [];
  let toutLu = false;
  let apres: string | undefined;
  for (let n = 0; n < PAGES_PROVISOIRES && vieilles.length <= PROVISOIRES_PAR_PASSAGE; n += 1) {
    const page = await store.list(PROVISOIRE_PREFIX, PAGE_LISTE, apres);
    for (const e of page.entries) if (e.uploadedAt.getTime() < limite) vieilles.push(e.key);
    if (!page.plusLoin) {
      toutLu = true;
      break;
    }
    apres = page.entries[page.entries.length - 1]?.key;
  }
  const traitees = vieilles.slice(0, PROVISOIRES_PAR_PASSAGE);
  // No cache purge: nothing served in its first hour is still at the edge 30 days on.
  const service = new ProductMediaService(store);
  for (const marque of traitees) {
    const ref = marque.slice(PROVISOIRE_PREFIX.length);
    if (isOpaqueMediaKey(ref)) await service.revoke(ref);
  }
  await store.removeMany(traitees);
  return { provisoires: traitees.length, complet: toutLu && vieilles.length <= PROVISOIRES_PAR_PASSAGE };
}
