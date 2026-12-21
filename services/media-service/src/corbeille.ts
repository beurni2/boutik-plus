import { CORBEILLE_PREFIX, corbeilleDe, thumbKeyFor, type MediaCachePurge } from './media.js';
import { isOpaqueMediaKey } from './media-key.js';
import type { MediaStore } from './media-store.js';

/**
 * CORBEILLE-PHOTO-1 — the hidden bin: what waits in it, the hourly sweep, and
 * the way back.
 *
 * A product photograph taken down or replaced is copied to `corbeille/` + its
 * key before it is removed (see `ProductMediaService.revoke`). Nothing here is
 * reachable from a route but the founder's door (`POST /ops/restauration`,
 * behind a key made for one run) and the hourly cron. It moves bytes and
 * nothing else: no offer, stock, money or readiness fact, no event.
 *
 * EVERY BUCKET OR CACHE CALL COUNTS. On the Free plan one invocation may make
 * at most 50 subrequests; each run here stays at 40 or fewer.
 */

/** The founder's window (2026-11-28): « erased after 30 days, the same window as the ledgers ». */
export const CORBEILLE_JOURS_MS = 30 * 24 * 60 * 60 * 1000;

/** R2's own most per list call. */
export const PAGE_LISTE = 1000;

/** Pages one sweep or one look reads: 10 lists and at most 10 batch deletes, 20 calls. */
export const PAGES_PAR_PASSAGE = 10;

/**
 * Photographs one `ramener` call treats. Its one list reads up to 1000 bin
 * entries, and an entry it passes over (a vignette, a key it does not know, a
 * copy older than `depuis`) costs no call, so copies older than `depuis` and
 * vignettes left behind never use up a run, however many sort first. A
 * photograph brought back costs at most 9 calls (is its slot free, read it,
 * put it back, read its vignette, is that slot free, put it back, two cache
 * purges, one delete of the copies); one left because its slot is taken costs
 * 1. So 1 list + 4 × 9 = 37, inside the 40.
 */
export const PHOTOS_PAR_APPEL = 4;

/** The live key a bin key stands for, when it is a photograph's (`media/…`) or its vignette's (`media/…~t`). */
function genre(key: string): { vive: string; photo: boolean } | null {
  const vive = key.slice(CORBEILLE_PREFIX.length);
  if (isOpaqueMediaKey(vive)) return { vive, photo: true };
  const parent = vive.endsWith('~t') ? vive.slice(0, -2) : '';
  return isOpaqueMediaKey(parent) && thumbKeyFor(parent) === vive ? { vive, photo: false } : null;
}

/** The hourly sweep: every copy written more than 30 days before `scheduledTime` is erased, the rest counted. */
export async function effacerLaCorbeille(
  store: MediaStore,
  scheduledTime: number,
): Promise<{ effacees: number; gardees: number; complet: boolean }> {
  const limite = scheduledTime - CORBEILLE_JOURS_MS;
  let effacees = 0;
  let gardees = 0;
  let apres: string | undefined;
  for (let n = 0; n < PAGES_PAR_PASSAGE; n += 1) {
    const page = await store.list(CORBEILLE_PREFIX, PAGE_LISTE, apres);
    const vieilles = page.entries.filter((e) => e.uploadedAt.getTime() < limite).map((e) => e.key);
    await store.removeMany(vieilles);
    effacees += vieilles.length;
    gardees += page.entries.length - vieilles.length;
    if (!page.plusLoin) return { effacees, gardees, complet: true };
    apres = page.entries[page.entries.length - 1]?.key;
  }
  return { effacees, gardees, complet: false };
}

/**
 * Where the last sweep's outcome waits: the same private bucket, outside the
 * bin (so no sweep erases it and no `ramener` lists it) and outside `media/`
 * (so the read route never serves it). One object, written over by each run.
 */
export const BILAN_BALAYAGE = 'etat/corbeille-balayage';

/** A run that finished, one that stopped at its page bound, or one that threw. */
export type IssueBalayage = 'complet' | 'coupe' | 'echec';
export interface BilanBalayage { readonly issue: IssueBalayage; readonly balayage: string }

const ISSUES: ReadonlySet<string> = new Set<IssueBalayage>(['complet', 'coupe', 'echec']);

export async function noterBilan(store: MediaStore, bilan: BilanBalayage): Promise<void> {
  await store.put(BILAN_BALAYAGE, new TextEncoder().encode(JSON.stringify(bilan)), 'application/json');
}

/** The last outcome; `null` only when no run has written one; `illisible` when an object is there but is not an outcome. */
export async function lireBilan(store: MediaStore): Promise<BilanBalayage | 'illisible' | null> {
  const lu = await store.read(BILAN_BALAYAGE);
  if (lu === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(new TextDecoder().decode(lu.bytes));
  } catch {
    return 'illisible';
  }
  if (typeof v !== 'object' || v === null) return 'illisible';
  const { issue, balayage } = v as Record<string, unknown>;
  return typeof issue === 'string' && ISSUES.has(issue) && typeof balayage === 'string'
    ? { issue: issue as IssueBalayage, balayage }
    : 'illisible';
}

/** Counts only: photographs and vignettes, the oldest and newest bin time. Never a key. */
export async function regarderLaCorbeille(store: MediaStore): Promise<{
  photos: number;
  vignettes: number;
  complet: boolean;
  plusAncienne?: string;
  plusRecente?: string;
}> {
  let photos = 0;
  let vignettes = 0;
  let plusAncienne = Number.POSITIVE_INFINITY;
  let plusRecente = Number.NEGATIVE_INFINITY;
  let apres: string | undefined;
  let complet = false;
  for (let n = 0; n < PAGES_PAR_PASSAGE && !complet; n += 1) {
    const page = await store.list(CORBEILLE_PREFIX, PAGE_LISTE, apres);
    for (const { key, uploadedAt } of page.entries) {
      const g = genre(key);
      if (g === null) continue;
      if (g.photo) photos += 1;
      else vignettes += 1;
      plusAncienne = Math.min(plusAncienne, uploadedAt.getTime());
      plusRecente = Math.max(plusRecente, uploadedAt.getTime());
    }
    complet = !page.plusLoin;
    apres = page.entries[page.entries.length - 1]?.key;
  }
  return {
    photos,
    vignettes,
    complet,
    ...(photos + vignettes > 0 ? { plusAncienne: new Date(plusAncienne).toISOString(), plusRecente: new Date(plusRecente).toISOString() } : {}),
  };
}

/**
 * One step of the way back, after the bin key `suite` (from the start without
 * it). Each photograph put in the bin at or after `depuis` returns to its live
 * key with its vignette, both cache entries are purged as a take-down purges
 * them, and the copies put back leave the bin. NEVER OVER A LIVE OBJECT: a
 * photograph whose key holds something is left in the bin and counted in
 * `dejaLa`; a vignette whose slot holds something stays in the bin. A vignette
 * is only ever brought back with its photograph. The answer's `suite` is the
 * last entry examined, present while the bin goes on past it.
 */
export async function ramenerDeLaCorbeille(
  store: MediaStore,
  depuis: number,
  suite: string | undefined,
  purge?: MediaCachePurge,
): Promise<{ ramenees: number; dejaLa: number; suite?: string }> {
  const page = await store.list(CORBEILLE_PREFIX, PAGE_LISTE, suite);
  let ramenees = 0;
  let dejaLa = 0;
  let traitees = 0;
  let vu: string | undefined;
  for (const { key, uploadedAt } of page.entries) {
    // A fifth photograph could pass the 40: the next call goes on after the last entry examined.
    if (traitees === PHOTOS_PAR_APPEL) return { ramenees, dejaLa, suite: vu! };
    vu = key;
    const g = genre(key);
    if (g === null || !g.photo || uploadedAt.getTime() < depuis) continue;
    traitees += 1;
    if ((await store.stat(g.vive)) !== null) {
      dejaLa += 1;
      continue;
    }
    // Null only if the sweep erased it since the list.
    const photo = await store.read(key);
    if (photo === null) continue;
    await store.put(g.vive, photo.bytes, photo.contentType);
    const remises = [key];
    const vignette = await store.read(corbeilleDe(thumbKeyFor(g.vive)));
    if (vignette !== null && (await store.stat(thumbKeyFor(g.vive))) === null) {
      await store.put(thumbKeyFor(g.vive), vignette.bytes, vignette.contentType);
      remises.push(corbeilleDe(thumbKeyFor(g.vive)));
    }
    await purge?.(g.vive);
    await purge?.(`${g.vive}?v=thumb`);
    await store.removeMany(remises);
    ramenees += 1;
  }
  return { ramenees, dejaLa, ...(page.plusLoin ? { suite: vu! } : {}) };
}
