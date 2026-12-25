import { describe, expect, it } from 'vitest';
import { encoreInscrit, questionDepassee, rangeeRelue, reponsePerdue } from '../src/coursiers/view';
import type { CourseRow } from '../src/coursiers/service';
import { remiseApresPerte, tableauRelu } from '../src/coursiers/leviers-vue';

/**
 * REPONSE-PERDUE — the riders desk's pure decisions after an act whose answer
 * never came: which answers count as lost, and what Séra's board or roster,
 * read again, says. The walks beside this file drive the screens; the answers
 * here are the ones no walk can give, because the harness only lets Séra's
 * stand-in say recorded forms — and a body nobody can read (a portal's page,
 * a cut answer) is exactly what must never pass for « it has left ».
 */

const tableau = (b: Record<string, unknown>): unknown => ({ ok: true, board: { queued: [], assignments: [], manifestes: {}, colisEnCourse: {}, ...b } });
const affectation = (orderId: string, assignmentId: string): Record<string, unknown> => ({ orderId, taskId: `task-${orderId}`, riderId: 'rider-awa', assignmentId });

describe('REPONSE-PERDUE — which answers are lost', () => {
  it('nothing came, or the answer names nothing: lost. A refusal by name, a yes or a refused key: not lost', () => {
    expect(reponsePerdue({ kind: 'unreachable' })).toBe(true);
    expect(reponsePerdue({ kind: 'refused', reason: 'unknown' })).toBe(true);
    // A 200 whose body does not say what was done (the unlock's « status »).
    expect(reponsePerdue({ kind: 'refused', reason: 'reponse_sans_statut' })).toBe(true);
    expect(reponsePerdue({ kind: 'refused', reason: 'custody_unreachable' })).toBe(false);
    expect(reponsePerdue({ kind: 'refused', reason: 'malformed' })).toBe(false);
    expect(reponsePerdue({ kind: 'ok', value: null })).toBe(false);
    expect(reponsePerdue({ kind: 'bad_key' })).toBe(false);
  });
});

describe('REPONSE-PERDUE — the board read again', () => {
  it('an answer that is not a board says nothing: never « it has left »', () => {
    expect(rangeeRelue(null, 'ord-1')).toBeNull();
    expect(rangeeRelue('<html>portail</html>', 'ord-1')).toBeNull();
    expect(rangeeRelue({ ok: true }, 'ord-1')).toBeNull();
    expect(rangeeRelue({ ok: true, board: { queued: [] } }, 'ord-1')).toBeNull();
    expect(rangeeRelue({ ok: true, board: { assignments: [] } }, 'ord-1')).toBeNull();
  });

  it('a board without the order: it left. Waiting: its row, not carried. On a rider: carried', () => {
    expect(rangeeRelue(tableau({}), 'ord-1')).toBeUndefined();
    expect(rangeeRelue(tableau({ queued: [{ orderId: 'ord-1', taskId: 'task-ord-1' }] }), 'ord-1')?.confiee).toBe(false);
    expect(rangeeRelue(tableau({ assignments: [affectation('ord-1', 'asg-1')] }), 'ord-1')?.confiee).toBe(true);
  });

  it('an article of a package a rider carries is found under its course', () => {
    const b = tableau({ assignments: [affectation('ord-1', 'asg-1')], colisEnCourse: { 'asg-1': { orderIds: ['ord-1', 'ord-2'] } } });
    expect(rangeeRelue(b, 'ord-2')?.orderId).toBe('ord-1');
    expect(rangeeRelue(b, 'ord-2')?.confiee).toBe(true);
  });
});

describe('ACTUALISER-VRAI-1 — what an open question about a course rests on', () => {
  const course: CourseRow = { orderId: 'ord-1', taskId: 'task-ord-1', confiee: true, coursier: 'rider-awa', colis: ['ord-1', 'ord-2'], reprendre: 'asg-1' };
  const autre: CourseRow = { orderId: 'ord-9', taskId: 'task-ord-9', confiee: false };

  it('the same course: it holds, whatever became of the others, and whatever the board says that he was not asked about', () => {
    expect(questionDepassee([course], [{ ...course, coursierNom: 'Awa K.', controle: { dwellSec: 40, withinTarget: true } }])).toBe(false);
    expect(questionDepassee([course], [autre, course])).toBe(false);
  });

  const CHANGES: readonly (readonly [string, Partial<CourseRow>])[] = [
    ['nobody has it any more', { confiee: false }],
    ['another rider has it', { coursier: 'rider-issa' }],
    ['it is only offered to her: she has not said yes', { proposee: true }],
    ['it carries other articles', { colis: ['ord-1', 'ord-3'] }],
    ['Séra cannot take it back any more', { reprendre: undefined }],
  ];
  CHANGES.forEach(([quoi, change]) => {
    it(`${quoi}: it is over`, () => {
      expect(questionDepassee([course], [{ ...course, ...change }])).toBe(true);
    });
  });

  it('asked about several, one of them changed or gone is enough', () => {
    expect(questionDepassee([course, autre], [course, autre])).toBe(false);
    expect(questionDepassee([course, autre], [course, { ...autre, confiee: true, coursier: 'rider-issa' }])).toBe(true);
    expect(questionDepassee([course, autre], [course])).toBe(true);
  });
});

describe('REPONSE-PERDUE — the roster read again', () => {
  it('still listed, gone, or not a roster at all', () => {
    expect(encoreInscrit({ ok: true, riders: [{ riderId: 'rider-boss' }] }, 'rider-boss')).toBe(true);
    expect(encoreInscrit({ ok: true, riders: [] }, 'rider-boss')).toBe(false);
    expect(encoreInscrit(null, 'rider-boss')).toBeNull();
    expect(encoreInscrit('<html>portail</html>', 'rider-boss')).toBeNull();
    expect(encoreInscrit({ ok: true }, 'rider-boss')).toBeNull();
  });
});

describe('REPONSE-PERDUE — the unlock read again', () => {
  const bloque = { assignmentId: 'asg-c', riderId: 'rider-awa', orderIds: ['ord-c'], depuis: '' };

  it('the lock still listed: nothing changed. Gone from a whole board: unlocked', () => {
    expect(remiseApresPerte(tableauRelu(tableau({ codesBloques: [bloque] })), 'asg-c')).toBe('rien');
    expect(remiseApresPerte(tableauRelu(tableau({})), 'asg-c')).toBe('passe');
  });

  it('each lock by its own key: the stall check of the same course is not the buyer’s code', () => {
    const b = tableauRelu(tableau({ verrousBloques: [{ ...bloque, verrou: 'pickup_check' }] }));
    expect(remiseApresPerte(b, 'pickup_check:asg-c')).toBe('rien');
    expect(remiseApresPerte(b, 'asg-c')).toBe('passe');
  });

  it('a partial board, or an answer that is not a board, cannot tell', () => {
    expect(remiseApresPerte(tableauRelu(tableau({ codesBloquesPartiel: true })), 'asg-c')).toBe('inconnu');
    for (const pas of [null, '<html>portail</html>', { ok: true }]) expect(remiseApresPerte(tableauRelu(pas), 'asg-c')).toBe('inconnu');
  });
});
