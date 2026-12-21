import type { MediaRefInput } from '../supply/assets';
import type { FournisseurServicePort } from './service';
import { pretIssue, type CommandeVue, type PretIssue } from './view';

/**
 * COLIS-FOURNISSEUR-1 — « Colis prêt »: ONE short-TTL challenge for the parcel
 * (CODE-COLIS-1, founder ruling 2026-09-29, canon 3.26.0: « one code per
 * parcel »), then the photo, then for every article still to make ready the
 * strict canon confirmation repeating THAT article's locked terms, under that
 * one challenge and the one photo. Kept apart from the screen because the
 * capture pipeline in front of it cannot be walked; this half can be driven
 * whole.
 *
 * THE CODE COMES BEFORE THE PHOTO. `photo` uploads it and is called only once
 * the book has handed a code: a parcel Boutik+ cancelled after her list was
 * read sends no photograph anywhere.
 *
 * An article the book already holds as ready is not a stop: after a send that
 * failed half-way, the card still lists the confirmed ones (it refreshes only
 * on success), and the next tap must finish the bag in one go. The challenge
 * is asked naming the first article still to prepare; one the book answers
 * `already_ready` or `annulee` for is passed over — named for no code and sent
 * no « prêt » — and the next is named. A ready or cancelled article the card
 * lists AFTER the named one is sent its « prêt » and answers so, which moves on
 * too. Any other refusal stops with its own sentence.
 */
export async function pretColis(
  service: Pick<FournisseurServicePort, 'challenge' | 'ready'>,
  code: string,
  packageId: string,
  articles: readonly CommandeVue[],
  /** Uploads the photo on his card; `null` when it could not leave,
   *  `bad_code` when the door refused his code. */
  photo: () => Promise<MediaRefInput | 'bad_code' | null>,
  /** The photo on his card — kept through a refusal a retry can cure (F-22). */
  previewUri?: string,
): Promise<PretIssue> {
  let issue = pretIssue(packageId, { ok: false, reason: 'unreachable' }, previewUri);
  const aPreparer = articles.filter((x) => x.etape === 'a_preparer');
  let challenge: string | null = null;
  const passes = new Set<string>();
  for (const a of aPreparer) {
    const ch = await service.challenge(code, a.orderId);
    if (ch.ok) {
      challenge = ch.challenge;
      break;
    }
    issue = pretIssue(packageId, { ok: false, reason: ch.reason }, previewUri);
    if (ch.reason !== 'already_ready' && ch.reason !== 'annulee') return issue;
    passes.add(a.orderId);
  }
  // every article was already ready or cancelled: no photo leaves, and the card re-reads it
  if (challenge === null) return issue;
  const photoRef = await photo();
  if (photoRef === null) return pretIssue(packageId, { ok: false, reason: 'photo_echec' }, previewUri);
  if (photoRef === 'bad_code') return pretIssue(packageId, { ok: false, reason: 'bad_code' }, previewUri);
  for (const a of aPreparer) {
    if (passes.has(a.orderId)) continue;
    issue = pretIssue(
      packageId,
      await service.ready(code, {
        orderId: a.orderId,
        photoRef,
        readinessChallenge: challenge,
        qty: 1,
        variant: a.productVersionId,
        availableConfirmed: true,
        at: new Date().toISOString(),
      }),
      previewUri,
    );
    if (issue.then !== 'refresh') return issue;
  }
  return issue;
}
