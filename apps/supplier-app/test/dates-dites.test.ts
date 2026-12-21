import { describe, expect, it } from 'vitest';
import { dateDite } from '../src/ui/dates';

/** DATES-DITES-1 — the day as people say it, on the Ouagadougou clock. */
describe('a day written the way people say it', () => {
  it('« 20 déc. 2026 », and every month has its word', () => {
    expect(dateDite('2026-12-20T09:30:00.000Z')).toBe('20 déc. 2026');
    const mois = Array.from({ length: 12 }, (_, i) => dateDite(`2027-${String(i + 1).padStart(2, '0')}-15T12:00:00.000Z`));
    expect(mois).toEqual([
      '15 janv. 2027', '15 févr. 2027', '15 mars 2027', '15 avr. 2027', '15 mai 2027', '15 juin 2027',
      '15 juil. 2027', '15 août 2027', '15 sept. 2027', '15 oct. 2027', '15 nov. 2027', '15 déc. 2027',
    ]);
  });

  it('the first of the month is « 1er »', () => {
    expect(dateDite('2027-03-01T00:00:00.000Z')).toBe('1er mars 2027');
  });

  it('the Ouagadougou day, whatever the phone\'s clock: late on the 20th there is still the 20th', () => {
    expect(dateDite('2026-12-20T23:59:00.000Z')).toBe('20 déc. 2026');
    expect(dateDite('2026-12-21T00:00:00.000Z')).toBe('21 déc. 2026');
  });

  it('a day that cannot be read says nothing rather than a wrong day', () => {
    expect(dateDite('')).toBe('');
    expect(dateDite('pas une date')).toBe('');
  });
});
