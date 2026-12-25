import { t } from '../i18n';
import { quandOuaga } from '../sos/view';
import type { FenetrePassage, FinArticle, NextOwner, RenvoiColis, Verrou } from './service';

/**
 * Founder choice 12 — the four rescue buttons of the riders desk, as pure
 * decisions: what Séra's board lists for them, what each refusal is called,
 * the window he types, and the one act on the wire. No fetch, no clock of its
 * own; every string is a catalog key or a sentence built from one.
 *
 * Mirrors Séra's dispatch console, which holds the same four buttons: the same
 * board fields, the same refusal names, the same « one command per attempt,
 * reused on a retry ». Only the clock differs: the founder's window is typed
 * and said in Ouagadougou hours, whatever his phone is set to.
 */

/** One locked code on Séra's board. */
export interface CodeBloque {
  readonly assignmentId: string;
  readonly riderName: string;
  /** SUIVI-VRAI-1 — that rider's number; absent when Séra gave none. */
  readonly riderTel?: string | undefined;
  readonly orderIds: readonly string[];
  /** The instant Séra locked it, or '' when the board gave none it can read. */
  readonly depuis: string;
  /** Absent: the buyer's code. */
  readonly verrou?: Verrou | undefined;
}

/** A course whose next passage is his to fix. */
export interface PassageAFixer {
  readonly orderId: string;
  readonly riderName?: string | undefined;
  readonly riderTel?: string | undefined;
  readonly reasonCode: string;
  readonly recordedAt: string;
  /** Part of its package already rides home: home is the only road left. */
  readonly retourSeul?: true | undefined;
}

/** A course already on its next passage, with the window he fixed when the board carries one. */
export interface DeuxiemePassage {
  readonly orderId: string;
  readonly riderName?: string | undefined;
  readonly riderTel?: string | undefined;
  readonly fenetre: FenetrePassage | null;
}

/** What one rider holds, and the shift end already allowed for him. */
export interface GardeCoursier {
  readonly packageIds: readonly string[];
  readonly enAttente: NextOwner['kind'] | null;
}

export interface TableauLeviers {
  readonly bloques: readonly CodeBloque[];
  /** Séra could not read every locked code: the list may be short. */
  readonly partiel: boolean;
  readonly aFixer: readonly PassageAFixer[];
  readonly deuxiemes: readonly DeuxiemePassage[];
  /** By rider id. */
  readonly gardes: Readonly<Record<string, GardeCoursier>>;
  /** Courses in progress by rider id: the board's live assignments, one per order. */
  readonly courses: Readonly<Record<string, number>>;
}

const VERROUS: readonly Verrou[] = ['pickup_check', 'return_handover'];
const OWNERS: readonly NextOwner['kind'][] = ['return_to_hub_task', 'reassignment'];

const pick = (v: unknown, k: string): unknown => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined);
const liste = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const lisible = (iso: string): boolean => iso !== '' && Number.isFinite(Date.parse(iso));

/** The board, read defensively: a row that cannot name what a button acts on is dropped, never offered. */
export function tableauLeviers(body: unknown): TableauLeviers {
  const board = pick(body, 'board');
  const noms = new Map<string, string>();
  const tels = new Map<string, string>();
  for (const r of liste(pick(board, 'riders'))) {
    const riderId = texte(pick(r, 'riderId'));
    if (riderId === '') continue;
    noms.set(riderId, texte(pick(r, 'displayName')) || riderId);
    const tel = texte(pick(r, 'phoneAlias'));
    if (tel !== '') tels.set(riderId, tel);
  }
  const nom = (riderId: string): string | undefined => (riderId === '' ? undefined : (noms.get(riderId) ?? riderId));
  const tel = (riderId: string): { riderTel?: string } => {
    const riderTel = tels.get(riderId);
    return riderTel === undefined ? {} : { riderTel };
  };

  const bloques: CodeBloque[] = [];
  const lire = (e: unknown, verrou?: Verrou): void => {
    const assignmentId = texte(pick(e, 'assignmentId'));
    const orderIds = liste(pick(e, 'orderIds')).map(texte).filter((id) => id !== '');
    if (assignmentId === '' || orderIds.length === 0) return;
    const depuis = texte(pick(e, 'depuis'));
    const riderId = texte(pick(e, 'riderId'));
    bloques.push({
      assignmentId,
      riderName: nom(riderId) ?? '',
      ...tel(riderId),
      orderIds,
      depuis: lisible(depuis) ? depuis : '',
      ...(verrou !== undefined ? { verrou } : {}),
    });
  };
  for (const e of liste(pick(board, 'codesBloques'))) lire(e);
  // A lock this desk cannot name is never offered a button.
  for (const e of liste(pick(board, 'verrousBloques'))) {
    const verrou = VERROUS.find((v) => v === pick(e, 'verrou'));
    if (verrou !== undefined) lire(e, verrou);
  }

  const aFixer: PassageAFixer[] = [];
  for (const e of liste(pick(board, 'aReprogrammer'))) {
    const orderId = texte(pick(e, 'orderId'));
    if (orderId === '') continue;
    const riderId = texte(pick(e, 'riderId'));
    const riderName = nom(riderId);
    aFixer.push({
      orderId,
      ...(riderName !== undefined ? { riderName } : {}),
      ...tel(riderId),
      reasonCode: texte(pick(e, 'reasonCode')),
      recordedAt: texte(pick(e, 'recordedAt')),
      ...(pick(e, 'retourSeul') === true ? { retourSeul: true as const } : {}),
    });
  }

  const deuxiemes: DeuxiemePassage[] = [];
  for (const e of liste(pick(board, 'enDeuxiemePassage'))) {
    const orderId = texte(pick(e, 'orderId'));
    if (orderId === '') continue;
    const riderId = texte(pick(e, 'riderId'));
    const riderName = nom(riderId);
    const start = texte(pick(pick(e, 'window'), 'start'));
    const end = texte(pick(pick(e, 'window'), 'end'));
    deuxiemes.push({
      orderId,
      ...(riderName !== undefined ? { riderName } : {}),
      ...tel(riderId),
      fenetre: lisible(start) && lisible(end) ? { start, end } : null,
    });
  }

  const gardes: Record<string, GardeCoursier> = {};
  const manifestes = pick(board, 'manifestes');
  const fins = pick(board, 'finDeService');
  if (manifestes !== null && typeof manifestes === 'object') {
    for (const [riderId, m] of Object.entries(manifestes as Record<string, unknown>)) {
      if (riderId === '') continue;
      const kind = OWNERS.find((k) => k === pick(pick(pick(fins, riderId), 'nextOwner'), 'kind'));
      gardes[riderId] = {
        packageIds: liste(pick(m, 'custodyInventory')).map(texte).filter((id) => id !== ''),
        enAttente: kind ?? null,
      };
    }
  }

  const commandesPar = new Map<string, Set<string>>();
  for (const e of liste(pick(board, 'assignments'))) {
    const riderId = texte(pick(e, 'riderId'));
    const orderId = texte(pick(e, 'orderId'));
    if (riderId === '' || orderId === '') continue;
    commandesPar.set(riderId, (commandesPar.get(riderId) ?? new Set<string>()).add(orderId));
  }
  const courses = Object.fromEntries([...commandesPar].map(([riderId, ids]) => [riderId, ids.size]));

  const parOrdre = <T extends { orderId: string }>(rows: T[]): T[] => rows.sort((a, b) => (a.orderId < b.orderId ? -1 : 1));
  return { bloques, partiel: pick(board, 'codesBloquesPartiel') === true, aFixer: parOrdre(aFixer), deuxiemes: parOrdre(deuxiemes), gardes, courses };
}

/** Each locked row's own key: two locks of one course never share a question, a refusal or a command id. */
export function cleRemise(row: CodeBloque): string {
  return row.verrou === undefined ? row.assignmentId : `${row.verrou}:${row.assignmentId}`;
}

/** ACTUALISER-VRAI-1 — a board that could not read every lock may hide some: those he already sees (`avant`) stay with it. */
export function completer(tableau: TableauLeviers, avant: TableauLeviers | null): TableauLeviers {
  if (!tableau.partiel || avant === null) return tableau;
  const lus = new Set(tableau.bloques.map(cleRemise));
  return { ...tableau, bloques: [...tableau.bloques, ...avant.bloques.filter((b) => !lus.has(cleRemise(b)))] };
}

/** Each kind of lock in its own words; the buyer's code keeps its own. */
export function remiseMots(verrou?: Verrou): {
  readonly genre: string;
  readonly intro: string;
  readonly avant: string;
  readonly debloquer: string;
  readonly question: string;
  readonly fait: string;
  readonly refus: string;
} {
  if (verrou === 'pickup_check') {
    return {
      genre: 'remise.genre_ramassage', intro: 'remise.ramassage_intro', avant: 'remise.avant_vendeur', debloquer: 'remise.debloquer_ramassage',
      question: 'remise.confirmer_ramassage', fait: 'remise.fait_ramassage', refus: 'remise.refus_ramassage',
    };
  }
  if (verrou === 'return_handover') {
    return {
      genre: 'remise.genre_retour', intro: 'remise.retour_intro', avant: 'remise.avant_vendeur', debloquer: 'remise.debloquer_retour',
      question: 'remise.confirmer_retour', fait: 'remise.fait_retour', refus: 'remise.refus_retour',
    };
  }
  return {
    genre: 'remise.genre_cliente', intro: 'remise.intro', avant: 'remise.avant', debloquer: 'remise.debloquer',
    question: 'remise.confirmer_question', fait: 'remise.fait', refus: 'remise.refus',
  };
}

const RAISONS: Readonly<Record<string, string>> = {
  honest_absence: 'reprog.raison_honest_absence',
  unusable_location: 'reprog.raison_unusable_location',
  provider_failure: 'reprog.raison_provider_failure',
};

export function raisonKey(reasonCode: string): string {
  return RAISONS[reasonCode] ?? 'reprog.raison_autre';
}

/** The fix door's refusals, as Séra's console names them. The intake gate's six
 *  collapse into one: his next act is the same for all (check the payment and
 *  the seller, then read again). */
const REFUS_FIXER: Readonly<Record<string, string>> = {
  order_not_rescheduled: 'reprog.refus_order_not_rescheduled',
  course_non_acceptee: 'reprog.refus_course_non_acceptee',
  no_active_course: 'reprog.refus_no_active_course',
  prior_task_missing: 'reprog.refus_no_active_course',
  prior_task_mismatch: 'reprog.refus_prior_task_mismatch',
  fenetre_passee: 'reprog.saisie_passee',
  fenetre_invalide: 'reprog.saisie_fin_avant_debut',
  funding_projection_stale: 'reprog.refus_pas_prete',
  not_funded_for_mode: 'reprog.refus_pas_prete',
  order_cancelled: 'reprog.refus_pas_prete',
  readiness_projection_stale: 'reprog.refus_pas_prete',
  not_readiness_confirmed: 'reprog.refus_pas_prete',
  payment_mode_not_available_e1: 'reprog.refus_pas_prete',
  colis_en_retour: 'reprog.colis_retour_seul',
};

export function refusFixerKey(reason: string): string {
  return REFUS_FIXER[reason] ?? 'reprog.refus_autre';
}

/** The send-home door's refusals, as Séra's console names them. */
const REFUS_RENVOI: Readonly<Record<string, string>> = {
  course_non_reprogrammee: 'reprog.refus_order_not_rescheduled',
  no_active_course: 'reprog.refus_no_active_course',
  course_non_acceptee: 'reprog.refus_course_non_acceptee',
  retour_deja_ouvert: 'reprog.renvoi_deja_en_route',
  custody_non_relie: 'reprog.renvoi_garde_muette',
  custody_unreachable: 'reprog.renvoi_garde_muette',
  custody_refused: 'reprog.renvoi_refuse',
};

export function refusRenvoiKey(reason: string): string {
  return REFUS_RENVOI[reason] ?? 'reprog.refus_autre';
}

export function refusFinKey(reason: string): string {
  if (reason === 'rider_not_carrying') return 'fin_service.refus_pas_de_colis';
  if (reason === 'custody_unverifiable') return 'fin_service.refus_garde_illisible';
  return 'fin_service.echec';
}

export function nextOwnerKey(kind: NextOwner['kind']): string {
  return kind === 'return_to_hub_task' ? 'fin_service.base' : 'fin_service.autre_coursier';
}

/** « Un autre coursier reprend » names WHICH one, or nothing is sent. */
export function refReprise(saisie: string): string | null {
  const qui = saisie.trim();
  return qui === '' ? null : qui;
}

const FINS: Readonly<Record<FinArticle, string>> = {
  livree: 'reprog.renvoi_article_livre',
  en_retour: 'reprog.renvoi_article_en_retour',
  retournee: 'reprog.renvoi_article_rendu',
  perdue: 'reprog.renvoi_article_perdu',
  non_enlevee: 'reprog.renvoi_article_non_enleve',
};

/** A package sent home, one line per article: what went home first, then what had already ended. */
export function renvoiArticles(colis: RenvoiColis): readonly { readonly orderId: string; readonly key: string }[] {
  return [
    ...colis.renvoyes.map((orderId) => ({ orderId, key: 'reprog.renvoi_article_part' })),
    ...colis.termines.map(({ orderId, fin }) => ({ orderId, key: FINS[fin] })),
  ];
}

// ── the window, in Ouagadougou hours (UTC all year) ──────────────────────────

/** What he typed: a day (`JJ/MM` or `JJ/MM/AAAA`) and two hours (`10:00`, `10h`, `10 h 30`). */
export interface FenetreSaisie {
  readonly jour: string;
  readonly debut: string;
  readonly fin: string;
}

export const SAISIE_VIDE: FenetreSaisie = { jour: '', debut: '', fin: '' };

export type FenetreComposee =
  | { readonly ok: true; readonly fenetre: FenetrePassage }
  | { readonly ok: false; readonly reason: 'incomplete' | 'fin_avant_debut' | 'passee' };

const JOUR = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/;
const HEURE = /^(\d{1,2})(?:\s*[:hH]\s*(\d{2})?)?$/;

function heure(saisie: string): { h: number; mm: number } | null {
  const m = HEURE.exec(saisie.trim());
  if (m === null) return null;
  const h = Number(m[1]);
  const mm = m[2] === undefined ? 0 : Number(m[2]);
  return h <= 23 && mm <= 59 ? { h, mm } : null;
}

/**
 * The two instants Séra's door takes, from his day and hours read on the
 * Ouagadougou clock. A day typed without its year is this year's, or next
 * year's once this year's has gone by. Refused by name when incomplete,
 * reversed, or already over — the door refuses the same three, and saying it
 * here saves him the trip.
 */
export function composerFenetre(saisie: FenetreSaisie, maintenant: Date): FenetreComposee {
  const j = JOUR.exec(saisie.jour.trim());
  const de = heure(saisie.debut);
  const a = heure(saisie.fin);
  if (j === null || de === null || a === null) return { ok: false, reason: 'incomplete' };
  const jour = Number(j[1]);
  const mois = Number(j[2]) - 1;
  const aujourdhui = Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate());
  let annee = j[3] !== undefined ? Number(j[3]) : maintenant.getUTCFullYear();
  if (j[3] === undefined && Date.UTC(annee, mois, jour) < aujourdhui) annee += 1;
  const date = new Date(Date.UTC(annee, mois, jour));
  // 31/02 is not a day: the calendar would quietly move it to March.
  if (date.getUTCFullYear() !== annee || date.getUTCMonth() !== mois || date.getUTCDate() !== jour) return { ok: false, reason: 'incomplete' };
  const start = Date.UTC(annee, mois, jour, de.h, de.mm);
  const end = Date.UTC(annee, mois, jour, a.h, a.mm);
  if (start >= end) return { ok: false, reason: 'fin_avant_debut' };
  if (end <= maintenant.getTime()) return { ok: false, reason: 'passee' };
  return { ok: true, fenetre: { start: new Date(start).toISOString(), end: new Date(end).toISOString() } };
}

export function saisieKey(reason: 'incomplete' | 'fin_avant_debut' | 'passee'): string {
  return `reprog.saisie_${reason}`;
}

const deux = (n: number): string => String(n).padStart(2, '0');
const heureOuaga = (d: Date): string => t('sos.heure').replace('{h}', String(d.getUTCHours())).replace('{mm}', deux(d.getUTCMinutes()));

/** « C'est fixé pour le 09/12, de 10 h 00 à 12 h 00, heure de Ouagadougou. » */
export function phraseFenetre(f: FenetrePassage): string {
  const start = new Date(f.start);
  const end = new Date(f.end);
  return t('reprog.fait')
    .replace('{date}', `${deux(start.getUTCDate())}/${deux(start.getUTCMonth() + 1)}`)
    .replace('{debut}', heureOuaga(start))
    .replace('{fin}', heureOuaga(end));
}

/** « Bloqué depuis … » / « Depuis … », on the Ouagadougou clock; '' when the instant is unreadable. */
export function phraseDepuis(key: 'remise.depuis' | 'reprog.depuis', iso: string, maintenant: Date): string {
  const quand = quandOuaga(iso, maintenant);
  return quand === '' ? '' : t(key).replace('{quand}', quand);
}

// ── one act on the wire ──────────────────────────────────────────────────────

/** `remise:<row key>` · `fixer:<order>` · `renvoi:<order>` · `fin:<rider>`. */
export type Acte = `remise:${string}` | `fixer:${string}` | `renvoi:${string}` | `fin:${string}`;

export type Fait =
  // Séra's own answer: 'pas_bloque' means someone unlocked it first, and nothing changed.
  // `sansReponse`: the answer was lost and the board, read again, had the lock gone.
  | {
      readonly kind: 'remise';
      readonly cle: string;
      readonly orderIds: readonly string[];
      readonly status: 'debloque' | 'pas_bloque';
      readonly verrou?: Verrou | undefined;
      readonly sansReponse?: true | undefined;
    }
  | { readonly kind: 'fixer'; readonly orderId: string; readonly fenetre: FenetrePassage }
  | { readonly kind: 'renvoi'; readonly orderId: string; readonly colis: RenvoiColis | null }
  | { readonly kind: 'fin'; readonly riderId: string };

/** ACTUALISER-VRAI-1 — what an act's question rests on, as the board lists it; '' once it lists it no more. */
export function surQuoi(acte: Acte, tableau: TableauLeviers): string {
  const cle = acte.slice(acte.indexOf(':') + 1);
  if (acte.startsWith('fin:')) {
    const garde = tableau.gardes[cle];
    return garde === undefined || garde.enAttente !== null || garde.packageIds.length === 0 ? '' : JSON.stringify(garde.packageIds);
  }
  const rangee = acte.startsWith('remise:')
    ? tableau.bloques.find((b) => cleRemise(b) === cle)
    : (tableau.aFixer.find((c) => c.orderId === cle) ?? tableau.deuxiemes.find((c) => c.orderId === cle));
  return rangee === undefined ? '' : JSON.stringify(rangee);
}

export interface LeviersUi {
  /** The act whose question is open: one at a time. */
  readonly demande: Acte | null;
  /** What that question was asked about (`surQuoi`), as he saw it then. */
  readonly posee: string;
  /** The act on the wire: one at a time across the four buttons. */
  readonly enVol: Acte | null;
  /** The command each act's attempt rides on, kept until Séra says yes; a fix keeps it only for the same window. */
  readonly commandes: Readonly<Record<string, { readonly id: string; readonly empreinte: string }>>;
  /** A refusal's catalog key, by act. */
  readonly echecs: Readonly<Record<string, string>>;
  /** A button pressed while another act was on the wire: said under it. */
  readonly attente: Acte | null;
  /** What Séra said yes to this session, in the order he did it. */
  readonly faits: readonly Fait[];
}

export const LEVIERS_IDLE: LeviersUi = { demande: null, posee: '', enVol: null, commandes: {}, echecs: {}, attente: null, faits: [] };

/** Open an act's question. Never while another act is on the wire: the press is answered, not swallowed. */
export function demander(ui: LeviersUi, acte: Acte, posee = ''): LeviersUi {
  if (ui.enVol !== null) return { ...ui, attente: acte };
  const { [acte]: dit, ...autres } = ui.echecs;
  return { ...ui, demande: acte, posee, echecs: dit === 'coursiers.question_changee' ? autres : ui.echecs, attente: null };
}

/**
 * ACTUALISER-VRAI-1 — a question holds for the row he was shown. A board that
 * has it otherwise closes the question, said where he asked it; one that no
 * longer lists it takes the button away with it. An act on the wire keeps its
 * question until its own answer.
 */
export function questionRelue(ui: LeviersUi, tableau: TableauLeviers): LeviersUi {
  if (ui.demande === null || ui.demande === ui.enVol) return ui;
  const la = surQuoi(ui.demande, tableau);
  if (la === ui.posee) return ui;
  return { ...ui, demande: null, echecs: la === '' ? ui.echecs : { ...ui.echecs, [ui.demande]: 'coursiers.question_changee' } };
}

export function annuler(ui: LeviersUi): LeviersUi {
  return ui.enVol !== null && ui.enVol === ui.demande ? ui : { ...ui, demande: null };
}

/**
 * The ONE send. A question act leaves only from its open question — his « oui »
 * is the consent. The command is minted once and sent again on every retry of
 * the same act, so a lost answer retried is Séra's replay, never a second act.
 * The end-of-shift question stays open on the wire and after a refusal; the
 * others close and give the button back.
 */
export function commencer(ui: LeviersUi, acte: Acte, mint: () => string, empreinte = ''): { readonly ui: LeviersUi; readonly commandId: string } | null {
  if (ui.enVol !== null) return null;
  if (!acte.startsWith('fixer:') && ui.demande !== acte) return null;
  const prior = ui.commandes[acte];
  const id = prior !== undefined && prior.empreinte === empreinte ? prior.id : mint();
  const { [acte]: _refus, ...echecs } = ui.echecs;
  return {
    ui: {
      ...ui,
      enVol: acte,
      demande: acte.startsWith('fin:') ? ui.demande : ui.demande === acte ? null : ui.demande,
      commandes: { ...ui.commandes, [acte]: { id, empreinte } },
      echecs,
      attente: null,
    },
    commandId: id,
  };
}

/** A refusal said by its key, on the act — locally (nothing sent) or from Séra. */
export function echoue(ui: LeviersUi, acte: Acte, key: string): LeviersUi {
  return { ...ui, enVol: ui.enVol === acte ? null : ui.enVol, echecs: { ...ui.echecs, [acte]: key } };
}

export function reussi(ui: LeviersUi, acte: Acte, fait: Fait): LeviersUi {
  const { [acte]: _id, ...commandes } = ui.commandes;
  const { [acte]: _refus, ...echecs } = ui.echecs;
  return { ...ui, enVol: null, demande: ui.demande === acte ? null : ui.demande, commandes, echecs, faits: [...ui.faits, fait] };
}

/** REPONSE-PERDUE — the board read again after a lost answer; null when what came is not one. */
export function tableauRelu(body: unknown): TableauLeviers | null {
  return Array.isArray(pick(pick(body, 'board'), 'assignments')) ? tableauLeviers(body) : null;
}

/**
 * REPONSE-PERDUE — the unlock's answer never came, so Séra's board is read
 * again: the lock still listed, nothing changed; gone from a board read whole,
 * it was unlocked. No board, or a partial one, cannot tell — never « passé »
 * on a guess.
 */
export function remiseApresPerte(tableau: TableauLeviers | null, cle: string): 'passe' | 'rien' | 'inconnu' {
  if (tableau === null) return 'inconnu';
  if (tableau.bloques.some((b) => cleRemise(b) === cle)) return 'rien';
  return tableau.partiel ? 'inconnu' : 'passe';
}

/**
 * What a board says of the unlocks already told. A lock listed again drops its
 * « débloqué », so a re-locked row never sits under a stale yes. And one
 * nobody could speak for (« attendez la prochaine lecture ») is settled: still
 * listed, nothing changed; gone from a board read whole, its row has gone too.
 */
export function remiseRelue(ui: LeviersUi, tableau: TableauLeviers): LeviersUi {
  const relistees = new Set(tableau.bloques.map(cleRemise));
  const echecs: Record<string, string> = {};
  for (const [acte, dit] of Object.entries(ui.echecs)) {
    const su = dit === 'reponse.inconnu' ? remiseApresPerte(tableau, acte.slice('remise:'.length)) : null;
    if (su !== 'passe') echecs[acte] = su === 'rien' ? 'reponse.rien' : dit;
  }
  return { ...ui, echecs, faits: ui.faits.filter((f) => f.kind !== 'remise' || !relistees.has(f.cle)) };
}
