import { describe, expect, it } from 'vitest';
import {
  LEVIERS_IDLE,
  annuler,
  commencer,
  completer,
  composerFenetre,
  demander,
  echoue,
  phraseFenetre,
  questionRelue,
  refusFinKey,
  refusFixerKey,
  refusRenvoiKey,
  remiseRelue,
  renvoiArticles,
  reussi,
  surQuoi,
  tableauLeviers,
  type Acte,
  type LeviersUi,
  type TableauLeviers,
} from '../src/coursiers/leviers-vue';

const tableau = (t: Partial<TableauLeviers>): TableauLeviers => ({ bloques: [], partiel: false, aFixer: [], deuxiemes: [], gardes: {}, courses: {}, ...t });

/**
 * The four rescue buttons' pure decisions, tested directly. The refusal names
 * below are Séra's dispatch console's, every one of them; the ones Séra's suite
 * has not recorded yet (« course not accepted », a prior task missing or
 * changed, the six intake reasons) are proven HERE, on the mapping, and never
 * by a stand-in at Séra's base, which may only say what Séra was recorded
 * saying.
 */

describe('the fix door\'s refusals, as Séra\'s console names them', () => {
  it.each([
    ['order_not_rescheduled', 'reprog.refus_order_not_rescheduled'],
    ['course_non_acceptee', 'reprog.refus_course_non_acceptee'],
    ['no_active_course', 'reprog.refus_no_active_course'],
    ['prior_task_missing', 'reprog.refus_no_active_course'],
    ['prior_task_mismatch', 'reprog.refus_prior_task_mismatch'],
    ['fenetre_passee', 'reprog.saisie_passee'],
    ['fenetre_invalide', 'reprog.saisie_fin_avant_debut'],
    ['funding_projection_stale', 'reprog.refus_pas_prete'],
    ['not_funded_for_mode', 'reprog.refus_pas_prete'],
    ['order_cancelled', 'reprog.refus_pas_prete'],
    ['readiness_projection_stale', 'reprog.refus_pas_prete'],
    ['not_readiness_confirmed', 'reprog.refus_pas_prete'],
    ['payment_mode_not_available_e1', 'reprog.refus_pas_prete'],
    ['colis_en_retour', 'reprog.colis_retour_seul'],
    ['reponse_sans_tache', 'reprog.refus_autre'],
    ['malformed', 'reprog.refus_autre'],
  ])('%s → %s', (reason, key) => {
    expect(refusFixerKey(reason)).toBe(key);
  });
});

describe('the send-home door\'s refusals, as Séra\'s console names them', () => {
  it.each([
    ['course_non_reprogrammee', 'reprog.refus_order_not_rescheduled'],
    ['no_active_course', 'reprog.refus_no_active_course'],
    ['course_non_acceptee', 'reprog.refus_course_non_acceptee'],
    ['retour_deja_ouvert', 'reprog.renvoi_deja_en_route'],
    ['custody_non_relie', 'reprog.renvoi_garde_muette'],
    ['custody_unreachable', 'reprog.renvoi_garde_muette'],
    ['custody_refused', 'reprog.renvoi_refuse'],
    ['reponse_sans_decision', 'reprog.refus_autre'],
  ])('%s → %s', (reason, key) => {
    expect(refusRenvoiKey(reason)).toBe(key);
  });
});

describe('a package sent home, article by article', () => {
  it('what went home first, then each article that had already ended, in its own words', () => {
    expect(renvoiArticles({ renvoyes: ['ord-1'], termines: [{ orderId: 'ord-2', fin: 'livree' }, { orderId: 'ord-3', fin: 'non_enlevee' }] })).toEqual([
      { orderId: 'ord-1', key: 'reprog.renvoi_article_part' },
      { orderId: 'ord-2', key: 'reprog.renvoi_article_livre' },
      { orderId: 'ord-3', key: 'reprog.renvoi_article_non_enleve' },
    ]);
  });
});

describe('the shift-end door\'s refusals', () => {
  it.each([
    ['rider_not_carrying', 'fin_service.refus_pas_de_colis'],
    ['custody_unverifiable', 'fin_service.refus_garde_illisible'],
    ['unknown_rider', 'fin_service.echec'],
  ])('%s → %s', (reason, key) => {
    expect(refusFinKey(reason)).toBe(key);
  });
});

describe('the window he types, read on the Ouagadougou clock', () => {
  const maintenant = new Date('2026-12-08T15:00:00.000Z');
  const saisie = (jour: string, debut: string, fin: string) => ({ jour, debut, fin });

  it('a day and two hours become two UTC instants, whatever way he writes the hours', () => {
    expect(composerFenetre(saisie('09/12', '10:00', '12:00'), maintenant)).toEqual({
      ok: true, fenetre: { start: '2026-12-09T10:00:00.000Z', end: '2026-12-09T12:00:00.000Z' },
    });
    expect(composerFenetre(saisie(' 9/12 ', '9h', '10 h 30'), maintenant)).toEqual({
      ok: true, fenetre: { start: '2026-12-09T09:00:00.000Z', end: '2026-12-09T10:30:00.000Z' },
    });
    expect(composerFenetre(saisie('09/12/2026', '16', '18h15'), maintenant)).toEqual({
      ok: true, fenetre: { start: '2026-12-09T16:00:00.000Z', end: '2026-12-09T18:15:00.000Z' },
    });
  });

  it('a day without its year that has gone by this year is next year\'s', () => {
    expect(composerFenetre(saisie('05/01', '10:00', '12:00'), maintenant)).toEqual({
      ok: true, fenetre: { start: '2027-01-05T10:00:00.000Z', end: '2027-01-05T12:00:00.000Z' },
    });
  });

  it('today with hours already over is refused as over, never moved to next year', () => {
    expect(composerFenetre(saisie('08/12', '10:00', '12:00'), maintenant)).toEqual({ ok: false, reason: 'passee' });
    expect(composerFenetre(saisie('08/12', '14:00', '16:00'), maintenant)).toEqual({
      ok: true, fenetre: { start: '2026-12-08T14:00:00.000Z', end: '2026-12-08T16:00:00.000Z' },
    });
  });

  it('a day or an hour missing or unreadable is incomplete; an end at or before the start is said as such', () => {
    expect(composerFenetre(saisie('', '10:00', '12:00'), maintenant)).toEqual({ ok: false, reason: 'incomplete' });
    expect(composerFenetre(saisie('09/12', '', '12:00'), maintenant)).toEqual({ ok: false, reason: 'incomplete' });
    expect(composerFenetre(saisie('31/02', '10:00', '12:00'), maintenant)).toEqual({ ok: false, reason: 'incomplete' });
    expect(composerFenetre(saisie('09/12', '25:00', '26:00'), maintenant)).toEqual({ ok: false, reason: 'incomplete' });
    expect(composerFenetre(saisie('09/12', '12:00', '10:00'), maintenant)).toEqual({ ok: false, reason: 'fin_avant_debut' });
    expect(composerFenetre(saisie('09/12', '10:00', '10:00'), maintenant)).toEqual({ ok: false, reason: 'fin_avant_debut' });
  });

  it('the fixed window is said on the Ouagadougou clock', () => {
    expect(phraseFenetre({ start: '2026-12-09T09:05:00.000Z', end: '2026-12-09T11:00:00.000Z' }))
      .toBe("C'est fixé pour le 09/12, de 9 h 05 à 11 h 00, heure de Ouagadougou.");
  });
});

describe('one act on the wire, one command per attempt', () => {
  const ids = (): (() => string) => {
    let n = 0;
    return () => `cmd-${(n += 1)}`;
  };

  it('a question act leaves only from its open question, and nothing leaves while another act is out', () => {
    const mint = ids();
    expect(commencer(LEVIERS_IDLE, 'renvoi:ord-1', mint), 'no question asked: nothing sent').toBeNull();
    const ouvert = demander(LEVIERS_IDLE, 'renvoi:ord-1');
    const parti = commencer(ouvert, 'renvoi:ord-1', mint)!;
    expect(parti.commandId).toBe('cmd-1');
    expect(parti.ui.demande, 'the question closes once he said yes').toBeNull();
    expect(commencer(parti.ui, 'fixer:ord-2', mint), 'a second act while one is out').toBeNull();
    const pendant = demander(parti.ui, 'remise:asg-3');
    expect(pendant.demande, 'no question opens while an act is out').toBeNull();
    expect(pendant.attente, 'the press is answered').toBe('remise:asg-3');
  });

  it('a retry after a refusal rides the same command; Séra\'s yes frees it', () => {
    const mint = ids();
    const a = commencer(demander(LEVIERS_IDLE, 'remise:asg-1'), 'remise:asg-1', mint)!;
    const refuse = echoue(a.ui, 'remise:asg-1', 'remise.refus');
    expect(refuse.enVol).toBeNull();
    const b = commencer(demander(refuse, 'remise:asg-1'), 'remise:asg-1', mint)!;
    expect(b.commandId, 'the same act').toBe(a.commandId);
    expect(b.ui.echecs['remise:asg-1'], 'the old refusal is cleared').toBeUndefined();
    const fait = reussi(b.ui, 'remise:asg-1', { kind: 'remise', cle: 'asg-1', orderIds: ['ord-1'], status: 'debloque' });
    const c = commencer(demander(fait, 'remise:asg-1'), 'remise:asg-1', mint)!;
    expect(c.commandId, 'a new act after a yes').not.toBe(a.commandId);
  });

  it('a fix keeps its command only for the same window', () => {
    const mint = ids();
    const a = commencer(LEVIERS_IDLE, 'fixer:ord-1', mint, 'w1')!;
    const refuse = echoue(a.ui, 'fixer:ord-1', 'reprog.injoignable');
    expect(commencer(refuse, 'fixer:ord-1', mint, 'w1')!.commandId).toBe(a.commandId);
    expect(commencer(refuse, 'fixer:ord-1', mint, 'w2')!.commandId).not.toBe(a.commandId);
  });

  it('the shift-end question stays open on the wire and after a refusal; « Annuler » waits for the answer', () => {
    const mint = ids();
    const ouvert = demander(LEVIERS_IDLE, 'fin:rider-1');
    const a = commencer(ouvert, 'fin:rider-1', mint)!;
    expect(a.ui.demande).toBe('fin:rider-1');
    expect(annuler(a.ui).demande, 'not while the act is out').toBe('fin:rider-1');
    const refuse = echoue(a.ui, 'fin:rider-1', 'fin_service.refus_pas_de_colis');
    expect(refuse.demande).toBe('fin:rider-1');
    expect(commencer(refuse, 'fin:rider-1', mint)!.commandId).toBe(a.commandId);
    expect(reussi(a.ui, 'fin:rider-1', { kind: 'fin', riderId: 'rider-1' }).demande, 'his yes closes it').toBeNull();
  });

  it('a lock listed again loses its « débloqué »', () => {
    const ui: LeviersUi = { ...LEVIERS_IDLE, faits: [{ kind: 'remise', cle: 'pickup_check:asg-1', orderIds: ['ord-1'], status: 'debloque', verrou: 'pickup_check' }] };
    const row = { assignmentId: 'asg-1', riderName: 'Awa', orderIds: ['ord-1'], depuis: '', verrou: 'pickup_check' as const };
    expect(remiseRelue(ui, tableau({ bloques: [row] })).faits).toEqual([]);
    expect(remiseRelue(ui, tableau({ bloques: [{ ...row, verrou: undefined }] })).faits, 'another lock of the same course leaves it').toHaveLength(1);
  });
});

describe('ACTUALISER-VRAI-1 — an open question and the boards the minute brings', () => {
  const verrou = { assignmentId: 'asg-1', riderName: 'Awa', orderIds: ['ord-1'], depuis: '2026-12-08T09:00:00.000Z' };
  const aFixer = { orderId: 'ord-1', reasonCode: 'honest_absence', recordedAt: 'x' };
  const deuxieme = { orderId: 'ord-1', fenetre: null };
  const garde = (packageIds: readonly string[], enAttente: 'reassignment' | null = null) => ({ 'rider-1': { packageIds, enAttente } });
  /** Each act, the board he asked it on, the same row changed, and a board where nothing is left to ask. */
  const CAS: readonly (readonly [Acte, Partial<TableauLeviers>, Partial<TableauLeviers>, Partial<TableauLeviers>])[] = [
    ['remise:asg-1', { bloques: [verrou] }, { bloques: [{ ...verrou, depuis: '2026-12-08T10:00:00.000Z' }] }, { bloques: [{ ...verrou, verrou: 'pickup_check' }] }],
    ['renvoi:ord-1', { aFixer: [aFixer] }, { deuxiemes: [deuxieme] }, { aFixer: [{ ...aFixer, orderId: 'ord-2' }] }],
    ['renvoi:ord-1', { deuxiemes: [deuxieme] }, { aFixer: [aFixer] }, {}],
    ['fin:rider-1', { gardes: garde(['pkg-1']) }, { gardes: garde(['pkg-1', 'pkg-2']) }, { gardes: garde([]) }],
    ['fin:rider-1', { gardes: garde(['pkg-1']) }, { gardes: garde(['pkg-2']) }, { gardes: garde(['pkg-1'], 'reassignment') }],
  ];

  it.each(CAS)('%s: held while its row is the same, closed and said when it is not, closed without a word once it is gone', (acte, avant, change, parti) => {
    const ui = demander(LEVIERS_IDLE, acte, surQuoi(acte, tableau(avant)));
    expect(questionRelue(ui, tableau({ ...avant, partiel: true }))).toBe(ui);
    const change1 = questionRelue(ui, tableau(change));
    expect(change1.demande).toBeNull();
    expect(change1.echecs).toEqual({ [acte]: 'coursiers.question_changee' });
    expect(demander(change1, acte).echecs, 'asked again: said no more').toEqual({});
    const parti1 = questionRelue(ui, tableau(parti));
    expect(parti1.demande).toBeNull();
    expect(parti1.echecs).toEqual({});
  });

  it('on the wire, its own answer closes it; no question, nothing to close', () => {
    const parti = commencer(demander(LEVIERS_IDLE, 'fin:rider-1', surQuoi('fin:rider-1', tableau({ gardes: garde(['pkg-1']) }))), 'fin:rider-1', () => 'cmd-1')!;
    expect(questionRelue(parti.ui, tableau({}))).toBe(parti.ui);
    expect(questionRelue(LEVIERS_IDLE, tableau({}))).toBe(LEVIERS_IDLE);
  });

  it('asked again after a refusal, the refusal stays said', () => {
    const refuse = echoue(LEVIERS_IDLE, 'fin:rider-1', 'fin_service.refus_garde_illisible');
    expect(demander(refuse, 'fin:rider-1').echecs).toEqual({ 'fin:rider-1': 'fin_service.refus_garde_illisible' });
  });

  it('a board that could not read every lock keeps those he sees, once each; a whole one does not', () => {
    const autre = { ...verrou, assignmentId: 'asg-2' };
    const neuf = { ...verrou, depuis: '2026-12-08T10:00:00.000Z' };
    const avant = tableau({ bloques: [verrou, autre] });
    expect(completer(tableau({ bloques: [neuf], partiel: true }), avant).bloques).toEqual([neuf, autre]);
    expect(completer(tableau({ bloques: [neuf] }), avant).bloques).toEqual([neuf]);
    expect(completer(tableau({ bloques: [neuf], partiel: true }), null).bloques).toEqual([neuf]);
  });

  it('an unlock nobody could speak for is settled by the next board that can', () => {
    const perdu = echoue(echoue(LEVIERS_IDLE, 'remise:asg-1', 'reponse.inconnu'), 'remise:asg-9', 'remise.refus');
    const refus = { 'remise:asg-9': 'remise.refus' };
    expect(remiseRelue(perdu, tableau({ bloques: [verrou] })).echecs).toEqual({ 'remise:asg-1': 'reponse.rien', ...refus });
    expect(remiseRelue(perdu, tableau({})).echecs, 'gone: it went').toEqual(refus);
    expect(remiseRelue(perdu, tableau({ partiel: true })).echecs, 'still nobody knows').toEqual({ 'remise:asg-1': 'reponse.inconnu', ...refus });
  });
});

describe('Séra\'s board, read for the four buttons', () => {
  it('names what each button acts on; a row that cannot is dropped, never offered', () => {
    const t = tableauLeviers({
      ok: true,
      board: {
        riders: [{ riderId: 'rider-awa', displayName: 'Awa' }],
        codesBloques: [
          { assignmentId: 'asg-1', depuis: '2026-12-08T09:00:00.000Z', orderIds: ['ord-1'], riderId: 'rider-awa' },
          { assignmentId: '', depuis: '2026-12-08T09:00:00.000Z', orderIds: ['ord-x'], riderId: 'rider-awa' },
          { assignmentId: 'asg-y', depuis: 'hier', orderIds: [], riderId: 'rider-awa' },
        ],
        verrousBloques: [
          { assignmentId: 'asg-2', depuis: 'pas une date', orderIds: ['ord-2'], riderId: 'rider-zed', verrou: 'pickup_check' },
          { assignmentId: 'asg-3', depuis: '2026-12-08T09:00:00.000Z', orderIds: ['ord-3'], riderId: 'rider-awa', verrou: 'autre_verrou' },
        ],
        codesBloquesPartiel: true,
        aReprogrammer: [{ assignmentId: 'a', orderId: 'ord-b', reasonCode: 'honest_absence', recordedAt: 'x', riderId: 'rider-awa', taskId: 't', retourSeul: true }],
        enDeuxiemePassage: [{ assignmentId: 'a', orderId: 'ord-c', passage: 2, riderId: '', taskId: 't', window: { start: 'x', end: 'y' } }],
        manifestes: { 'rider-awa': { custodyInventory: ['pkg-1', ''] }, 'rider-zed': { custodyInventory: [] } },
        finDeService: { 'rider-zed': { nextOwner: { kind: 'reassignment', ref: 'rider-awa' } } },
      },
    });
    expect(t.bloques).toEqual([
      { assignmentId: 'asg-1', riderName: 'Awa', orderIds: ['ord-1'], depuis: '2026-12-08T09:00:00.000Z' },
      { assignmentId: 'asg-2', riderName: 'rider-zed', orderIds: ['ord-2'], depuis: '', verrou: 'pickup_check' },
    ]);
    expect(t.partiel).toBe(true);
    expect(t.aFixer).toEqual([{ orderId: 'ord-b', riderName: 'Awa', reasonCode: 'honest_absence', recordedAt: 'x', retourSeul: true }]);
    expect(t.deuxiemes).toEqual([{ orderId: 'ord-c', fenetre: null }]);
    expect(t.gardes).toEqual({ 'rider-awa': { packageIds: ['pkg-1'], enAttente: null }, 'rider-zed': { packageIds: [], enAttente: 'reassignment' } });
  });
});
