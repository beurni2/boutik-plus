import { describe, expect, it } from 'vitest';
import { courseRows } from '../src/coursiers/service';
import { t } from '../src/i18n';

/**
 * THE RIDERS DESK CARRIES THE PICKUP CHECK-UP TIME SÉRA'S CUSTODY MEASURED.
 *
 * Séra's `/ops/board` gives it per rider, per order:
 * `manifestes[riderId].custodyReadings[].controleRamassage {dwellSec, withinTarget}`
 * (asserted in Séra's own suite, test/controle-ramassage-tableau.e2e.test.ts).
 * The desk joins it to its course row BY ORDER and only says it: custody
 * judged the target, the desk never does.
 *
 * Port-level for now: the canon's recorded `/ops/board` at this pin carries no
 * `controleRamassage`, so a walk that shows it waits for the pin that records it.
 */

const T = '2026-12-08T09:00:00.000Z';
const lecture = (orderId: string, controle?: unknown) => ({ orderId, reading: 'coursier', asOf: T, ...(controle === undefined ? {} : { controleRamassage: controle }) });

describe('the pickup check-up time, joined by order', () => {
  it('each course row carries its own order\'s time and verdict; another rider\'s reading joins its own order', () => {
    const rows = courseRows({
      board: {
        queued: [{ taskId: 't-3', orderId: 'ord-3' }],
        assignments: [
          { assignmentId: 'a1', taskId: 't-1', orderId: 'ord-1', riderId: 'r-awa' },
          { assignmentId: 'a2', taskId: 't-2', orderId: 'ord-2', riderId: 'r-issa' },
        ],
        manifestes: {
          'r-awa': { custodyReadings: [lecture('ord-1', { dwellSec: 95, withinTarget: true })] },
          'r-issa': { custodyReadings: [lecture('ord-2', { dwellSec: 412, withinTarget: false })] },
        },
      },
    });
    expect(rows).toEqual([
      { orderId: 'ord-1', taskId: 't-1', coursier: 'r-awa', confiee: true, controle: { dwellSec: 95, withinTarget: true } },
      { orderId: 'ord-2', taskId: 't-2', coursier: 'r-issa', confiee: true, controle: { dwellSec: 412, withinTarget: false } },
      { orderId: 'ord-3', taskId: 't-3', confiee: false },
    ]);
  });

  it('a time that is not a number of seconds, or a verdict that is not yes or no, is left out — never guessed', () => {
    for (const controle of [{ dwellSec: -1, withinTarget: true }, { dwellSec: '95', withinTarget: true }, { dwellSec: 95 }, { dwellSec: Number.NaN, withinTarget: false }, null, 'oui']) {
      const rows = courseRows({
        board: {
          assignments: [{ assignmentId: 'a1', taskId: 't-1', orderId: 'ord-1', riderId: 'r-awa' }],
          manifestes: { 'r-awa': { custodyReadings: [lecture('ord-1', controle)] } },
        },
      });
      expect(rows, JSON.stringify(controle)).toEqual([{ orderId: 'ord-1', taskId: 't-1', coursier: 'r-awa', confiee: true }]);
    }
  });

  it('the line the desk shows is the founder\'s, word for word', () => {
    const ligne = (n: number, dans: boolean): string =>
      t('coursiers.controle_ligne')
        .replace('{libelle}', t('coursiers.controle_ramassage'))
        .replace('{ref}', 'ord-1')
        .replace('{n}', String(n))
        .replace('{cible}', t(dans ? 'coursiers.controle_dans_cible' : 'coursiers.controle_hors_cible'));
    expect(ligne(95, true)).toBe('Temps de contrôle au ramassage · Commande ord-1 : 95 s — Dans la cible');
    expect(ligne(412, false)).toBe('Temps de contrôle au ramassage · Commande ord-1 : 412 s — Hors cible');
  });
});
