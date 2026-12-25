import { SupplierRefSchema } from '@platform/contracts/dist/shapes/common.js';
import type { CodeRow, CodesResult, FinirProduitsResult, MintResult, PaidOrderRow, RetraitResult, RevealResult, RevokeResult } from './service';
import type {
  CodeAccesResult,
  CodeOubliResult,
  CompteActeResult,
  CompteRow,
  ComptesResult,
  SuiviLigne,
  SuiviResult,
  CodeAccesRevealResult,
} from './dispatch-service';

/**
 * CONSOLE-1 — THE ONE DECISION IS PURE (the `produits-view.ts` pattern): a
 * read state goes IN, the sentences and sections come OUT, and a test asserts
 * meaning instead of branch order inside a component.
 *
 * ═══ THE 10-MINUTE LINE IS THE FOUNDER'S, VERBATIM AND DATED ═══
 *
 * 2026-08-01: « after 10 mn if the another supplier get a product sold but
 * still not showing any sign of preparation I will notify them offline
 * myself. » This constant is that ruling — the CONSOLE's chase line, distinct
 * from `fulfillment-service`'s aging POLICY (still its 120-minute safest
 * default; re-tuning that is the fulfillment slice's own change).
 *
 * WHAT CLEARS THE LIST TODAY — AND WHAT DOES NOT (CONSOLE-2):
 * the operator's own relance clears it. He calls the supplier, taps « J'ai
 * appelé le fournisseur », and the order moves to « Déjà relancés ». That is
 * a true record of HIS act.
 *
 * It is NOT a preparation signal, and this file will not pretend otherwise.
 * Canon owns « le produit est prêt » — B+I-06 / B6.2: a
 * `PackageReadinessConfirmation` carrying a photo and the short-TTL
 * `sellerReadinessChallenge`, the supplier's own evidenced act, and the gate
 * that lets a Séra pickup be requested at all. READINESS-WIRE-1a wired that
 * machinery to the book: the row's `fulfillment` mark (acceptedAt/readyAt,
 * server clocks) is the REAL signal, and it supersedes both the chase queue
 * and the call log. « Relancé » still means only « vous avez appelé ».
 */
export const CHASE_AFTER_MIN = 10;

export interface OperationsRow extends PaidOrderRow {
  /** Whole minutes since the order was paid — the chase clock the founder reads. */
  readonly ageMin: number;
}

export type OperationsRead =
  | { readonly kind: 'loading' }
  | { readonly kind: 'not_configured' }
  | { readonly kind: 'bad_key' }
  | { readonly kind: 'failed' }
  /** CROISSANCE-1 — `incomplet`: the page cap stopped the read (said on screen). */
  | { readonly kind: 'ok'; readonly rows: readonly PaidOrderRow[]; readonly incomplet?: boolean };

export type OperationsView =
  | { readonly kind: 'loading'; readonly message: string }
  | { readonly kind: 'not_configured'; readonly message: string }
  | { readonly kind: 'bad_key'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'empty'; readonly message: string }
  | {
      readonly kind: 'board';
      /** Paid ≥ 10 min ago, NO preparation signal, NOT yet called — the
       *  founder's queue, oldest first. */
      readonly relancer: readonly OperationsRow[];
      /** THE REAL SIGNAL (READINESS-WIRE-1a): the supplier accepted and/or
       *  confirmed « Produit prêt ». Supersedes both the chase and the call
       *  log — his 10-minute rule was « no sign of preparation », and this IS
       *  the sign. Most recent signal first. */
      readonly preparation: readonly OperationsRow[];
      /** Called, no preparation signal YET — most recently called first. */
      readonly relances: readonly OperationsRow[];
      /** Paid < 10 min ago, no signal, not called — fresh, newest first. */
      readonly recentes: readonly OperationsRow[];
      /** Rows whose product this platform could not resolve — always shown,
       *  never buried: a paid order without a supplier is the board's loudest
       *  anomaly. (Also present in one of the two lists above.) */
      readonly anomalies: readonly OperationsRow[];
    };

/* ══════════ PURGE-ESSAI — retiring test orders (founder, 2026-08-10) ══════════
 *
 * « products on my ops console and suppliers console that i used for the
 * testing, remove all of them ». Asked what exactly, he ruled: the test
 * ORDERS; the product catalogue stays.
 *
 * THIS IS THE ONLY DESTRUCTIVE CONTROL ON THIS CONSOLE, so its whole shape is
 * a refusal to make deletion easy by accident:
 *   · TWO TAPS, and the second one is checked HERE, by value: `retraitStart`
 *     refuses unless THIS order is the one standing confirmed. A screen that
 *     lost track of its own state cannot delete a row the founder never
 *     pointed at.
 *   · ONE AT A TIME WITHIN A CONTROL — while ITS removal is in flight, the
 *     card that owns this state takes no second tap. (Stated precisely after
 *     a verifier MINOR: each card holds its own `RetraitUi`, so this is not
 *     board-wide mutual exclusion, and claiming otherwise was false. It costs
 *     nothing that it is not: every call names ONE order and is idempotent.)
 *   · The sweep is a LOOP OVER WHAT HE CAN SEE, one named call each, with its
 *     own single confirmation naming the count. The Worker has no
 *     « retirer tout » and must never grow one.
 */
export interface RetraitUi {
  /** Asked, not yet confirmed — the card showing « Retirer cette commande ? ». */
  readonly demande: string | null;
  /** Being removed right now. One at a time, board-wide. */
  readonly busy: string | null;
  /** Whose removal failed. KEYED, so one card's failure never appears on
   *  another's — the relance rule, for a heavier act. */
  readonly echec: string | null;
  /** REMBOURSABLE-1 (F-37) — whose removal the book refused because a refund
   *  notice for it has not reached Shop+ yet. Its own sentence: not a failure
   *  to retry blindly, a wait. */
  readonly enAttente: string | null;
  /** RETRAIT-PAYE-1 — whose removal the book refused because the paid order's
   *  road has not ended. Keyed like the others; said as what to do next. */
  readonly routeEnCours: string | null;
  readonly sweep: SweepUi;
}

/**
 * The sweep's own life. `fini` carries what actually happened rather than a
 * cheerful nothing: a sweep that could not finish must SAY how far it got.
 *
 * ⚠ VERIFIER MAJOR (PURGE-ESSAI round 1) — THE CONFIRMED SET IS CARRIED, NOT
 * RE-READ. The first cut stored only a COUNT and the loop iterated the
 * screen's current rows, so: ask on « À traiter » (3 rows) → switch to
 * « Terminées » (7 rows) → confirm → SEVEN orders were retired against a
 * question about three. A destructive act must remove exactly what the
 * sentence he read named, so the ids he was shown travel with the question.
 */
export type SweepUi =
  | { readonly kind: 'idle' }
  | { readonly kind: 'demande'; readonly orderIds: readonly string[] }
  | { readonly kind: 'encours'; readonly faits: number; readonly total: number }
  | { readonly kind: 'fini'; readonly faits: number; readonly echecs: number };

export const RETRAIT_IDLE: RetraitUi = { demande: null, busy: null, echec: null, enAttente: null, routeEnCours: null, sweep: { kind: 'idle' } };

/** First tap. Returns null when the tap must be IGNORED — a removal is
 *  already in flight, or a sweep is running. */
export function retraitDemande(ui: RetraitUi, orderId: string): RetraitUi | null {
  if (ui.busy !== null || ui.sweep.kind === 'encours') return null;
  return { ...ui, demande: orderId, echec: null, enAttente: null, routeEnCours: null };
}

/** « Annuler » — and the ONLY other way out of a standing question. */
export function retraitAnnule(ui: RetraitUi): RetraitUi {
  return { ...ui, demande: null };
}

/**
 * Second tap. THE GUARD THAT MAKES THE FIRST TAP MEAN SOMETHING: a confirm
 * for an order that is not the one standing confirmed does NOTHING — null,
 * and the caller must not reach the port at all.
 */
export function retraitStart(ui: RetraitUi, orderId: string): RetraitUi | null {
  if (ui.busy !== null || ui.sweep.kind === 'encours') return null;
  if (ui.demande !== orderId) return null;
  return { ...ui, demande: null, busy: orderId, echec: null, enAttente: null, routeEnCours: null };
}

export type RetraitSettlement =
  /** Re-read the board: what he sees must be the BOOK's answer, never this
   *  screen's hope that a row is gone. */
  | { readonly ui: RetraitUi; readonly then: 'refresh' }
  | { readonly ui: RetraitUi; readonly then: 'bad_key' }
  | { readonly ui: RetraitUi; readonly then: 'none' };

export function retraitSettled(orderId: string, result: RetraitResult): RetraitSettlement {
  if (result.ok) return { ui: RETRAIT_IDLE, then: 'refresh' };
  if (result.reason === 'bad_key') return { ui: RETRAIT_IDLE, then: 'bad_key' };
  if (result.reason === 'refus_en_attente') return { ui: { ...RETRAIT_IDLE, enAttente: orderId }, then: 'none' };
  if (result.reason === 'route_en_cours') return { ui: { ...RETRAIT_IDLE, routeEnCours: orderId }, then: 'none' };
  return { ui: { ...RETRAIT_IDLE, echec: orderId }, then: 'none' };
}

/** The sweep asks ONCE, naming the rows he is about to lose — and REMEMBERS
 *  which ones they were. */
export function sweepDemande(ui: RetraitUi, orderIds: readonly string[]): RetraitUi | null {
  if (ui.busy !== null || ui.sweep.kind === 'encours' || orderIds.length === 0) return null;
  return { ...RETRAIT_IDLE, sweep: { kind: 'demande', orderIds: [...orderIds] } };
}

export function sweepAnnule(ui: RetraitUi): RetraitUi {
  return { ...ui, sweep: { kind: 'idle' } };
}

/**
 * Confirmed — only from a standing question, and it RETURNS THE SET to remove
 * so the caller cannot loop anything else. The ids come from the question, not
 * from whatever the screen is showing when the thumb lands.
 */
export function sweepStart(ui: RetraitUi): { ui: RetraitUi; orderIds: readonly string[] } | null {
  if (ui.sweep.kind !== 'demande' || ui.sweep.orderIds.length === 0) return null;
  const orderIds = ui.sweep.orderIds;
  return {
    ui: { ...RETRAIT_IDLE, sweep: { kind: 'encours', faits: 0, total: orderIds.length } },
    orderIds,
  };
}

export function sweepAvance(ui: RetraitUi): RetraitUi {
  if (ui.sweep.kind !== 'encours') return ui;
  return { ...ui, sweep: { kind: 'encours', faits: ui.sweep.faits + 1, total: ui.sweep.total } };
}

/** The end, told truthfully: how many left, how many could not. */
export function sweepFini(ui: RetraitUi, faits: number, echecs: number): RetraitUi {
  return { ...RETRAIT_IDLE, sweep: { kind: 'fini', faits, echecs } };
}

/** Whole minutes between a stored instant and now; never negative — a clock
 *  skew that puts `paidAt` in the future reads as 0, not as a countdown. */
export function ageMinutes(paidAtIso: string, nowMs: number): number {
  const paidMs = Date.parse(paidAtIso);
  if (Number.isNaN(paidMs)) return 0;
  return Math.max(0, Math.floor((nowMs - paidMs) / 60_000));
}

export function operationsView(read: OperationsRead, nowMs: number): OperationsView {
  if (read.kind === 'loading') return { kind: 'loading', message: 'operations.chargement' };
  if (read.kind === 'not_configured') return { kind: 'not_configured', message: 'operations.non_configure' };
  if (read.kind === 'bad_key') return { kind: 'bad_key', message: 'operations.cle_refusee' };
  if (read.kind === 'failed') return { kind: 'failed', message: 'operations.echec' };
  if (read.rows.length === 0) return { kind: 'empty', message: 'operations.vide' };

  const rows: OperationsRow[] = read.rows.map((r) => ({ ...r, ageMin: ageMinutes(r.paidAt, nowMs) }));
  // THE REAL SIGNAL FIRST: an order the supplier has accepted or readied
  // needs neither chasing nor a call reminder — whatever its age, and even
  // if he already called about it.
  const signalOf = (r: OperationsRow): string | undefined =>
    r.fulfillment?.readyAt ?? r.fulfillment?.acceptedAt;
  const preparation = rows
    .filter((r) => signalOf(r) !== undefined)
    .sort((a, b) => (signalOf(a)! < signalOf(b)! ? 1 : -1));
  // REMBOURSABLE-1 (verifier MINOR) — an order already ended (refused by its
  // supplier, cancelled by him, refused at pickup) waits for no one: counting
  // it would keep « attendent un appel » on the board forever after his own
  // « Annuler et rembourser ».
  const unprepared = rows.filter(
    (r) => signalOf(r) === undefined && r.fulfillment?.refusedAt === undefined && r.fulfillment?.pickupRefusedAt === undefined,
  );
  // A called order leaves the queue WHATEVER its age — the founder does not
  // need to be told twice about a supplier he has already phoned.
  const called = unprepared.filter((r) => r.relance !== undefined);
  const uncalled = unprepared.filter((r) => r.relance === undefined);
  const relancer = uncalled.filter((r) => r.ageMin >= CHASE_AFTER_MIN).sort((a, b) => b.ageMin - a.ageMin);
  const recentes = uncalled.filter((r) => r.ageMin < CHASE_AFTER_MIN).sort((a, b) => a.ageMin - b.ageMin);
  const relances = [...called].sort((a, b) => (a.relance!.at < b.relance!.at ? 1 : -1));
  const anomalies = rows.filter((r) => !r.supplierResolved);
  return { kind: 'board', relancer, preparation, relances, recentes, anomalies };
}

/* ──────────── CONSOLE-3 — the code inventory, as PURE decisions ──────────── */

/**
 * The founder's door registry: who holds an active code, since when — and the
 * admission form. Founder choice 2 (batch 21): he types the supplier's NAME and
 * the book gives the number, so a typed number can no longer arm a phantom
 * door; a number nobody was given is refused by the book itself (`inconnu`).
 */
export type CodesRead =
  | { readonly kind: 'loading' }
  | { readonly kind: 'bad_key' }
  | { readonly kind: 'failed' }
  /** `perimee`: « Actualiser la liste » got no answer; what he was reading stays, and is said to be old. */
  | { readonly kind: 'ok'; readonly codes: readonly CodeRow[]; readonly perimee?: true };

export type CodesView =
  | { readonly kind: 'loading'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'empty'; readonly message: string }
  | { readonly kind: 'liste'; readonly codes: readonly CodeRow[] };

/** `bad_key` never renders its own section — the caller escalates the WHOLE
 *  board to its bad-key surface (one door, one sentence, never two). */
export function codesView(read: CodesRead): CodesView | null {
  if (read.kind === 'bad_key') return null;
  if (read.kind === 'loading') return { kind: 'loading', message: 'operations.codes_chargement' };
  if (read.kind === 'failed') return { kind: 'failed', message: 'operations.codes_echec' };
  if (read.codes.length === 0) return { kind: 'empty', message: 'operations.codes_vide' };
  return { kind: 'liste', codes: read.codes };
}

/**
 * The interaction, one act at a time (the relance reducer's shape): a mint or
 * a revoke is in flight, or a fresh code is ON SCREEN (shown once — this app
 * never stores it), or a failure names its order. Law-7 honest: nothing
 * renders as done before the book answers.
 */
export interface CodesUi {
  /** 'mint', or the supplierId being revoked, reread or finished — one act at a time. */
  readonly busy: 'mint' | `revoke:${string}` | `reveal:${string}` | `finir:${string}` | null;
  /** The plaintext on screen, until the founder dismisses it. `revele` marks
   *  a REREAD (CODE-REVU, 2026-08-09) — same card, its own sentence: a
   *  reread code is not « il ne s'affichera plus », he can come back. */
  readonly nouveau: { readonly supplierId: string; readonly code: string; readonly revele?: boolean } | null;
  /** Which act failed — namespaced like `busy`, so a supplier literally
   *  named « mint » can never light the wrong sentence (verifier note). */
  readonly echec: 'mint' | 'numero' | `reveal:${string}` | `anterieur:${string}` | null;
}

/** The supplier number travels to Séra: it must have the canon's shape. A
 *  stored number is checked before a new code is asked for it; the book judges
 *  what it is sent. */
export const numeroConvient = (supplierId: string): boolean => SupplierRefSchema.safeParse(supplierId).success;

export const CODES_IDLE: CodesUi = { busy: null, nouveau: null, echec: null };

/**
 * A LIVE one-time code BLOCKS every other act (verifier MAJOR-1): the
 * plaintext exists nowhere but that card, and « the card leaves only when he
 * says so » was a lie while any next tap silently destroyed it mid-handover.
 * Now the founder must tap « C'est noté » first — the screen says so in words
 * where the buttons were, never a dead tap.
 */
export function mintStart(ui: CodesUi): CodesUi | null {
  if (ui.busy !== null || ui.nouveau !== null) return null;
  return { busy: 'mint', nouveau: null, echec: null };
}

export function revokeStart(ui: CodesUi, supplierId: string): CodesUi | null {
  if (ui.busy !== null || ui.nouveau !== null) return null;
  return { busy: `revoke:${supplierId}`, nouveau: null, echec: null };
}

/** CODE-REVU — the reread act, under the same one-act-at-a-time law. */
export function revealStart(ui: CodesUi, supplierId: string): CodesUi | null {
  if (ui.busy !== null || ui.nouveau !== null) return null;
  return { busy: `reveal:${supplierId}`, nouveau: null, echec: null };
}

export type CodesSettlement =
  | { readonly ui: CodesUi; readonly then: 'refresh' }
  | { readonly ui: CodesUi; readonly then: 'bad_key' }
  | { readonly ui: CodesUi; readonly then: 'none' };

export function mintSettled(result: MintResult): CodesSettlement {
  if (result.ok) {
    // The list refreshes (the row must be the STORED truth) while the
    // plaintext stays on screen until dismissed — the founder is mid-handover.
    return { ui: { busy: null, nouveau: { supplierId: result.supplierId, code: result.code }, echec: null }, then: 'refresh' };
  }
  if (result.reason === 'bad_key') return { ui: CODES_IDLE, then: 'bad_key' };
  if (result.reason === 'numero_refuse') return { ui: { busy: null, nouveau: null, echec: 'numero' }, then: 'none' };
  // The book never gave that number (erased meanwhile): the list is read again, so the row leaves.
  if (result.reason === 'inconnu') return { ui: CODES_IDLE, then: 'refresh' };
  return { ui: { busy: null, nouveau: null, echec: 'mint' }, then: 'none' };
}

/** A lost answer is not settled here: the screen reads his row again first (REPONSE-PERDUE). */
export function revokeSettled(result: Exclude<RevokeResult, { readonly reason: 'unreachable' }>): CodesSettlement {
  // `no_code` re-reads too: the list claimed a code the book no longer holds —
  // the row must leave the screen, and the stored truth is how.
  if (result.ok) return { ui: CODES_IDLE, then: 'refresh' };
  return { ui: CODES_IDLE, then: 'bad_key' };
}

/**
 * CATALOGUE-PAGES-1 — « Terminer »: the product walk only, from the start,
 * never the door act again (a second cut is harmless, but a second MINT would
 * kill the code he just handed over). Not while a one-time code is on screen.
 * WHICH walk is unfinished is kept by the device (`produits-inacheves.ts`),
 * not by this state — it must outlive every other act and a reload.
 */
export function finirStart(ui: CodesUi, supplierId: string): CodesUi | null {
  if (ui.busy !== null || ui.nouveau !== null) return null;
  return { busy: `finir:${supplierId}`, nouveau: null, echec: null };
}

/** `oublier` — nothing is left to finish: the walk reached the end, or his
 *  door changed since and walking on would undo his newer act. */
export function finirSettled(result: FinirProduitsResult): CodesSettlement & { readonly oublier: boolean } {
  if (result.ok && result.complet) return { ui: CODES_IDLE, then: 'refresh', oublier: true };
  if (!result.ok && result.reason === 'bad_key') return { ui: CODES_IDLE, then: 'bad_key', oublier: false };
  if (!result.ok && result.reason === 'acces_change') return { ui: CODES_IDLE, then: 'refresh', oublier: true };
  return { ui: CODES_IDLE, then: 'none', oublier: false };
}

/**
 * CODE-REVU settle: the reread code takes the same full card as a fresh mint
 * (`revele` picks its sentence). `no_code` refreshes — the list claimed a
 * door the book no longer holds. `code_anterieur` lights the honest per-row
 * sentence: only a NEW code can make that supplier rereadable.
 */
export function revealSettled(supplierId: string, result: RevealResult): CodesSettlement {
  if (result.ok) {
    return {
      ui: { busy: null, nouveau: { supplierId: result.supplierId, code: result.code, revele: true }, echec: null },
      then: 'none',
    };
  }
  if (result.reason === 'bad_key') return { ui: CODES_IDLE, then: 'bad_key' };
  if (result.reason === 'no_code') return { ui: CODES_IDLE, then: 'refresh' };
  if (result.reason === 'code_anterieur') {
    return { ui: { busy: null, nouveau: null, echec: `anterieur:${supplierId}` }, then: 'none' };
  }
  return { ui: { busy: null, nouveau: null, echec: `reveal:${supplierId}` }, then: 'none' };
}

export function codesReadOf(result: CodesResult): CodesRead {
  if (result.ok) return { kind: 'ok', codes: result.codes };
  return { kind: result.reason === 'bad_key' ? 'bad_key' : 'failed' };
}

/* ── RESELLER-ACCOUNTS-1c — the roster + suivi, PURE decisions ── */

/**
 * The roster's one-write-at-a-time machine, the SAME discipline as the two
 * code inventories above and for the same reasons — with THREE verbs instead
 * of two, each namespaced by accountId so no account's act can light another
 * account's sentence.
 */

export type ComptesRead =
  | { readonly kind: 'loading' }
  | { readonly kind: 'bad_key' }
  | { readonly kind: 'failed' }
  /** `perimee`: asked again, it got no answer; what he was reading stays, and is said to be old. */
  | { readonly kind: 'ok'; readonly comptes: readonly CompteRow[]; readonly perimee?: true };

export type ComptesVue =
  | { readonly kind: 'loading'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'empty'; readonly message: string }
  | { readonly kind: 'liste'; readonly comptes: readonly CompteRow[] };

export function comptesVue(read: ComptesRead): ComptesVue | null {
  if (read.kind === 'bad_key') return null; // one key, one sentence — the section escalates
  if (read.kind === 'loading') return { kind: 'loading', message: 'comptes.chargement' };
  if (read.kind === 'failed') return { kind: 'failed', message: 'comptes.echec' };
  if (read.comptes.length === 0) return { kind: 'empty', message: 'comptes.vide' };
  return { kind: 'liste', comptes: read.comptes };
}

export type ActeCompte = `code:${string}` | `voir:${string}` | `pause:${string}` | `resume:${string}`;
/** MOT-DE-PASSE-REVENDEUSE-1 — a forgotten password: it holds the others and
 *  is held by them, but it is no act on her access and never travels as one. */
export type ActeOubli = `oubli:${string}`;
/** The echec vocabulary is the acts + `anterieur:` — the honest « ce code ne
 *  peut plus s'afficher » sentence, which a mere network failure must never
 *  wear (its remedy destroys a working code — CODE-REVU verifier BLOCKER-1). */
export type EchecCompte = ActeCompte | ActeOubli | `anterieur:${string}`;

export interface ComptesUi {
  readonly busy: ActeCompte | ActeOubli | null;
  /** The one-time code, until he says he has written it down: her admission's,
   *  or a forgotten password's (`oubli`: her row, for the number to call and
   *  the email she types with it). */
  readonly nouveau: { readonly accountId: string; readonly code: string; readonly revele?: boolean; readonly oubli?: CompteRow } | null;
  readonly echec: EchecCompte | null;
  /** REPONSE-PERDUE — an act whose answer was lost, and what her row read again says of it. */
  readonly perdue?: { readonly acte: ActeCompte; readonly etat: 'relecture' | IssueRelue } | null;
}

/** `incertain`: a new code over one the book can show back leaves her row as
 *  it was whether it was made or not. The book keeps only its latest code,
 *  so « Voir le code » shows the one that works either way. */
export type IssueRelue = 'passe' | 'rien' | 'inconnu' | 'incertain';

/** REPONSE-PERDUE — her row, read again after an act whose answer was lost:
 *  `passe` when it shows the act done, `rien` when it does not, `inconnu`
 *  when the read itself failed. `avant` is her row as he saw it when he acted. */
export function issueRelue(acte: ActeCompte, avant: CompteRow | undefined, lu: ComptesRead | null): IssueRelue {
  if (lu === null || lu.kind !== 'ok') return 'inconnu';
  const id = acte.slice(acte.indexOf(':') + 1);
  const c = lu.comptes.find((r) => r.accountId === id);
  if (acte.startsWith('pause:')) return c?.state === 'paused' ? 'passe' : 'rien';
  if (acte.startsWith('resume:')) return c?.state === 'active' ? 'passe' : 'rien';
  if (c?.state !== 'pending_access' || !c.accessCodePending) return 'rien';
  // Only a code made since the book could show codes back is revelable: over
  // none, or over an older one, a revelable code waiting is the new one.
  if (avant?.accessCodePending !== true || !avant.accessCodeRevelable) return c.accessCodeRevelable ? 'passe' : 'rien';
  return 'incertain';
}

export const COMPTES_IDLE: ComptesUi = { busy: null, nouveau: null, echec: null };

/** A LIVE one-time code blocks every other act — the plaintext exists nowhere
 *  but that card, and a re-render mid-handover destroys it. */
export function acteStart(ui: ComptesUi, acte: ActeCompte | ActeOubli): ComptesUi | null {
  if (ui.busy !== null || ui.nouveau !== null) return null;
  return { busy: acte, nouveau: null, echec: null };
}

export type ComptesSettlement =
  | { readonly ui: ComptesUi; readonly then: 'refresh' }
  | { readonly ui: ComptesUi; readonly then: 'bad_key' }
  | { readonly ui: ComptesUi; readonly then: 'none' };

/** CODE-REVU settle for the admission code: a spent or pre-ruling code
 *  refreshes the roster (the pending flag is the stored truth) with the
 *  honest `anterieur:` sentence; ONLY the network fall-through keeps the
 *  act's own `voir:` echec (« pas de réponse ») — it must never wear the
 *  cannot-show-again sentence, whose remedy destroys a working code. */
export function compteVoirSettled(accountId: string, result: CodeAccesRevealResult): ComptesSettlement {
  if (result.ok) {
    return {
      ui: { busy: null, nouveau: { accountId: result.accountId, code: result.code, revele: true }, echec: null },
      then: 'none',
    };
  }
  if (result.reason === 'bad_key') return { ui: COMPTES_IDLE, then: 'bad_key' };
  if (result.reason === 'no_code' || result.reason === 'code_anterieur' || result.reason === 'not_found') {
    return { ui: { busy: null, nouveau: null, echec: `anterieur:${accountId}` }, then: 'refresh' };
  }
  return { ui: { busy: null, nouveau: null, echec: `voir:${accountId}` }, then: 'none' };
}

export function codeAccesSettled(accountId: string, result: CodeAccesResult): ComptesSettlement {
  if (result.ok) {
    return { ui: { busy: null, nouveau: { accountId: result.accountId, code: result.code }, echec: null }, then: 'refresh' };
  }
  if (result.reason === 'bad_key') return { ui: COMPTES_IDLE, then: 'bad_key' };
  // not_pending / not_found: the LIST was stale about her state — re-read so
  // the row shows the truth; the failure sentence still names the act.
  if (result.reason === 'not_pending' || result.reason === 'not_found') {
    return { ui: { busy: null, nouveau: null, echec: `code:${accountId}` }, then: 'refresh' };
  }
  return { ui: { busy: null, nouveau: null, echec: `code:${accountId}` }, then: 'none' };
}

/** MOT-DE-PASSE-REVENDEUSE-1 — her row never shows this code, so an answer
 *  that was lost leaves nothing to read again: the next code replaces it. */
export function codeOubliSettled(c: CompteRow, result: CodeOubliResult): ComptesSettlement {
  if (result.ok) return { ui: { busy: null, nouveau: { accountId: c.accountId, code: result.code, oubli: c }, echec: null }, then: 'none' };
  if (result.reason === 'bad_key') return { ui: COMPTES_IDLE, then: 'bad_key' };
  return { ui: { busy: null, nouveau: null, echec: `oubli:${c.accountId}` }, then: result.reason === 'not_found' ? 'refresh' : 'none' };
}

export function acteSettled(acte: ActeCompte, result: CompteActeResult): ComptesSettlement {
  if (result.ok) return { ui: COMPTES_IDLE, then: 'refresh' };
  if (result.reason === 'bad_key') return { ui: COMPTES_IDLE, then: 'bad_key' };
  // wrong_state re-reads TOO: the book said her state is not what the list
  // shows, and the stored truth is how the row corrects itself.
  if (result.reason === 'wrong_state' || result.reason === 'not_found') {
    return { ui: { busy: null, nouveau: null, echec: acte }, then: 'refresh' };
  }
  return { ui: { busy: null, nouveau: null, echec: acte }, then: 'none' };
}

export function comptesReadOf(result: ComptesResult): ComptesRead {
  if (result.ok) return { kind: 'ok', comptes: result.comptes };
  return { kind: result.reason === 'bad_key' ? 'bad_key' : 'failed' };
}

/** CODE-ATTENTE-1 — the book just gave her a code: her row says a code waits
 *  at once. Until the roster is read again, the row from before still offered
 *  « Donner son code », and one tap there made a second code without the
 *  question and killed the first, maybe already in her hands. */
export function codeDonne(read: ComptesRead, accountId: string): ComptesRead {
  if (read.kind !== 'ok') return read;
  return {
    ...read,
    comptes: read.comptes.map((c) => (c.accountId === accountId ? { ...c, accessCodePending: true, accessCodeRevelable: true } : c)),
  };
}

/* le suivi — a read-only board; its only decision is the honest shell */

export type SuiviRead =
  | { readonly kind: 'loading' }
  | { readonly kind: 'bad_key' }
  | { readonly kind: 'failed' }
  /** `perimee`: as the accounts above. */
  | { readonly kind: 'ok'; readonly lignes: readonly SuiviLigne[]; readonly total?: number; readonly perimee?: true };

export type SuiviVue =
  | { readonly kind: 'loading'; readonly message: string }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'empty'; readonly message: string }
  /** `partielle` — the roster holds more accounts than the board could read
   *  (SUIVI-PAGES-1): said above the list, « {lues} sur {total} ». */
  | { readonly kind: 'liste'; readonly lignes: readonly SuiviLigne[]; readonly partielle?: { readonly lues: number; readonly total: number } };

export function suiviVue(read: SuiviRead): SuiviVue | null {
  if (read.kind === 'bad_key') return null;
  if (read.kind === 'loading') return { kind: 'loading', message: 'suivi.chargement' };
  if (read.kind === 'failed') return { kind: 'failed', message: 'suivi.echec' };
  if (read.lignes.length === 0) return { kind: 'empty', message: 'suivi.vide' };
  return {
    kind: 'liste',
    lignes: read.lignes,
    ...(read.total !== undefined && read.total > read.lignes.length ? { partielle: { lues: read.lignes.length, total: read.total } } : {}),
  };
}

export function suiviReadOf(result: SuiviResult): SuiviRead {
  if (result.ok) return { kind: 'ok', lignes: result.lignes, ...(result.total !== undefined ? { total: result.total } : {}) };
  return { kind: result.reason === 'bad_key' ? 'bad_key' : 'failed' };
}

/**
 * CLE-FONDATEUR-1 (verifier MINOR) — WHEN THE « OPÉRATIONS » TAB SHOWS.
 *
 * It used to be decided once, at load: a keyless device sent to Opérations by
 * « Ouvrir Opérations » could save its key there and still see no tab, so the
 * photo key, the codes and « Oublier la clé » were out of reach after he left.
 * Now it opens with a stored key or the #operateur hash at load, with a key
 * saved this session, or while he stands on it — and, once open, stays open
 * (the shell remembers it), so a forgotten key never makes the tab vanish.
 */
export function porteOperateurOuverte(dejaOuverte: boolean, opsKey: string | null, surOperations: boolean): boolean {
  return dejaOuverte || opsKey !== null || surOperations;
}
