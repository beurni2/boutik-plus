import { t } from '../i18n';

/** The month words, as the catalog holds them (janvier first). */
const MOIS = [
  'date.janv', 'date.fevr', 'date.mars', 'date.avr', 'date.mai', 'date.juin',
  'date.juil', 'date.aout', 'date.sept', 'date.oct', 'date.nov', 'date.dec',
] as const;

/**
 * DATES-DITES-1 — a day written the way people say it: « 20 déc. 2026 »,
 * « 1er mars 2027 ». Raw « 2026-12-20 » was what several rooms showed. The day
 * is the Ouagadougou day: Burkina Faso keeps UTC all year (`sos/view.ts` says
 * why), so the UTC fields give the same day on his phone in any time zone.
 * Empty when the date cannot be read.
 */
export function dateDite(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const jour = d.getUTCDate() === 1 ? t('date.premier') : String(d.getUTCDate());
  return `${jour} ${t(MOIS[d.getUTCMonth()]!)} ${d.getUTCFullYear()}`;
}
