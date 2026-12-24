import type { BoardSera } from '../commandes/sera-service';
import { sansReponse } from '../coursiers/service';
import type { GainRow, LivraisonRow } from '../operations/dispatch-service';

/**
 * RB-3 — the Gains tab's pure decisions (founder direction 2026-08-08:
 * « the money share well explained […] and which rider delivered »).
 *
 * NOTHING HERE TOUCHES A FRANC. The split is rendered field by field off the
 * frozen Quote the Shop+ Worker served; these helpers only order rows and
 * name the rider — the two facts that are NOT money.
 */

/** Newest sale first — a deterministic order (date, then id), so the list
 *  never reshuffles between reads. */
export function ordonnerGains(rows: readonly GainRow[]): GainRow[] {
  return [...rows].sort(
    (a, b) =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.orderId < b.orderId ? -1 : 1),
  );
}

/**
 * Who is carrying this order, by Séra's OWN book — the board's live
 * assignments joined to its roster for the display name. No assignment on
 * the board is an honest `null`, never a guess: an order confied before this
 * read, or delivered and settled, simply has no live carrier to show yet
 * (« livrée » truth arrives with SE-LIVE-5).
 */
export function nomCoursierPour(orderId: string, board: BoardSera | null): string | null {
  if (board === null) return null;
  const affectation = board.affectations.find((a) => a.orderId === orderId);
  if (affectation === undefined) return null;
  const rider = board.riders.find((r) => r.riderId === affectation.riderId);
  return rider !== undefined ? rider.displayName : affectation.riderId;
}

/** SUIVI-VRAI-1 — the rider a sale's own page names: one who said yes, never one only asked. */
export const coursierDeLaVente = (orderId: string, board: BoardSera | null): string | null =>
  board !== null && board.affectations.some((a) => a.orderId === orderId && !sansReponse(a.status)) ? nomCoursierPour(orderId, board) : null;

/**
 * BOUTIK-R2 phase 5a (pack F-64) — the refunds Shop+ is carrying, from the
 * one key-C read the Commandes tab already makes. A refund that cannot finish
 * by itself first, then those under way, then those done; newest first in
 * each. « Rien à rembourser » is not a refund and is left out.
 */
export function remboursementsDe(rows: readonly LivraisonRow[]): LivraisonRow[] {
  const rang = (r: LivraisonRow): number => (r.remboursement?.etat === 'bloque' ? 0 : r.remboursement?.etat === 'en_cours' ? 1 : 2);
  return rows
    .filter((r) => r.remboursement !== undefined && r.remboursement.etat !== 'rien')
    .sort((a, b) => rang(a) - rang(b) || Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.orderId < b.orderId ? -1 : 1));
}

/** What the key-C read of Shop+'s orders gave this screen. */
export type LectureShop =
  | { readonly kind: 'lecture' }
  | { readonly kind: 'echec' }
  | { readonly kind: 'lu'; readonly rows: readonly LivraisonRow[]; readonly incomplet: boolean; readonly illisibles: number };
