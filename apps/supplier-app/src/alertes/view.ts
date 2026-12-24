import { t } from '../i18n';
import { referenceCourte } from '../commandes/view';
import { quandOuaga } from '../sos/view';
import type { AlerteOuverte } from './service';

const TITRES = {
  ready_package_no_task: 'alertes.titre_pret',
  impossible_custody: 'alertes.titre_garde',
  evidence_not_validated_aging: 'alertes.titre_preuve',
  door_paid_then_refused: 'alertes.titre_porte_refus',
  door_paid_but_course_refused: 'alertes.titre_porte_retour',
  message_not_delivered: 'alertes.titre_message',
  producer_actor_mismatch: 'alertes.titre_autre_compte',
  order_cancelled_after_seal: 'alertes.titre_annulee_scellee',
  pickup_check_locked: 'alertes.titre_verif_bloquee',
  drop_code_locked: 'alertes.titre_code_bloque',
  return_handover_locked: 'alertes.titre_retour_bloque',
} as const;

const DEPUIS = {
  ready_package_no_task: 'alertes.attente_course_depuis',
  impossible_custody: 'alertes.garde_depuis',
  evidence_not_validated_aging: 'alertes.preuve_depuis',
  door_paid_then_refused: 'alertes.porte_refus_depuis',
  door_paid_but_course_refused: 'alertes.porte_retour_depuis',
  message_not_delivered: 'alertes.message_depuis',
  producer_actor_mismatch: 'alertes.autre_compte_depuis',
  order_cancelled_after_seal: 'alertes.annulee_scellee_depuis',
  pickup_check_locked: 'alertes.verif_bloquee_depuis',
  drop_code_locked: 'alertes.code_bloque_depuis',
  return_handover_locked: 'alertes.retour_bloque_depuis',
} as const;

/** What Séra's message to Shop+ says, in plain words. */
const MESSAGES = {
  livraison: 'alertes.message_livraison',
  refus: 'alertes.message_refus',
  transit: 'alertes.message_transit',
  perdu: 'alertes.message_perdu',
} as const;

/** The six ways custody says a file fails to vouch for itself; each has its plain words. */
const GARDES = [
  'existing_command_log_without_chain',
  'head_missing_for_existing_record',
  'chain_tampered',
  'command_log_tampered',
  'replay_diverged',
  'chain_does_not_name_this_object',
];

export function titreAlerte(a: AlerteOuverte): string {
  return t(TITRES[a.scenario]);
}

/** Which order, by its short name; a parcel says how many, under its first. */
export function ligneCommande(a: AlerteOuverte): string {
  const ref = referenceCourte(a.orderId);
  return a.orderIds === null
    ? t('alertes.commande').replace('{ref}', ref)
    : t('alertes.colis').replace('{n}', String(a.orderIds.length)).replace('{ref}', ref);
}

/** Since when, on the Ouagadougou clock; empty when the time cannot be read. */
export function phraseDepuis(a: AlerteOuverte, maintenant: Date): string {
  const quand = quandOuaga(a.depuis, maintenant);
  return quand === '' ? '' : t(DEPUIS[a.scenario]).replace('{quand}', quand);
}

/** What the message that did not get through says; null when Séra names none this console knows. */
export function phraseMessage(a: AlerteOuverte): string | null {
  return a.message !== undefined ? t(MESSAGES[a.message]) : null;
}

/** The custody file's failure in plain words; null when Séra names none this console knows. */
export function phraseGarde(detail: string | null): string | null {
  return detail !== null && GARDES.includes(detail) ? t(`alertes.garde_${detail}`) : null;
}

/**
 * What becomes of what she paid at the door, as Shop+ refunds it (SP6): every
 * paid leg of a course that does not end in her hands goes back except a
 * delivery fee Séra kept, so the door payment always does — once the parcel
 * leaves her. The fee is kept or not by Séra's word, which this alert does not
 * carry, so it is never promised here. Null for the alerts about no payment.
 */
export function phraseArgent(a: AlerteOuverte): string | null {
  if (a.scenario === 'door_paid_then_refused') return t('alertes.argent_porte_refus');
  if (a.scenario === 'door_paid_but_course_refused') return t('alertes.argent_porte_retour');
  // Séra refused a door payment from another account than expected: it counts nothing, and no figure is shown.
  if (a.scenario === 'producer_actor_mismatch') return t('alertes.argent_autre_compte');
  return null;
}

/**
 * The next step, only where this console has one (runbook 03: create the
 * course, hand it to a rider); for a message that did not get through, that
 * nothing is lost — Séra keeps it, and he has nothing to do.
 */
export function suiteAlerte(a: AlerteOuverte): string | null {
  if (a.scenario === 'ready_package_no_task') return t('alertes.suite_pret');
  if (a.scenario === 'message_not_delivered') return t('alertes.suite_message');
  if (a.scenario === 'producer_actor_mismatch') return t('alertes.suite_autre_compte');
  if (a.scenario === 'order_cancelled_after_seal') return t('alertes.suite_annulee_scellee');
  // A locked code: who holds the parcel, whom to call, and where to unlock it.
  if (a.scenario === 'pickup_check_locked') return t('alertes.suite_verif_bloquee');
  if (a.scenario === 'drop_code_locked') return t('alertes.suite_code_bloque');
  if (a.scenario === 'return_handover_locked') return t('alertes.suite_retour_bloque');
  return null;
}
