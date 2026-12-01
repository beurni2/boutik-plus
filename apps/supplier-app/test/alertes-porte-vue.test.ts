import { describe, expect, it } from 'vitest';
import { ligneCommande, phraseArgent, phraseDepuis, phraseGarde, suiteAlerte, titreAlerte } from '../src/alertes/view';
import { httpAlertesService, type AlerteOuverte } from '../src/alertes/service';
import { vueLogistique } from './alertes-porte-double';

/**
 * The words of Séra's two door-payment alerts, decided purely. Each says what
 * happened, which order, since when on the Ouagadougou clock, and what becomes
 * of what she paid at the door — as Shop+ decides it, never an amount — and
 * neither has a next step: the return is Séra's, the refund Shop+'s own.
 *
 * What goes back is Shop+'s rule (Shop-Plus-Build-Spec SP6): every paid leg of
 * a delivery Séra refuses home goes back, except the delivery fee when Séra
 * kept it — so what she paid at the door always comes back once the parcel
 * does not stay with her, and the delivery fee is not promised either way.
 */

const MAINTENANT = new Date('2026-12-01T15:00:00.000Z');

const avis: AlerteOuverte = {
  id: 'door_paid_then_refused:ord-avis',
  scenario: 'door_paid_then_refused',
  orderId: 'ord-avis',
  orderIds: null,
  depuis: '2026-12-01T14:20:00.000Z',
  detail: null,
};
const nonLivre: AlerteOuverte = {
  id: 'door_paid_but_course_refused:ord-non-livre',
  scenario: 'door_paid_but_course_refused',
  orderId: 'ord-non-livre',
  orderIds: null,
  depuis: '2026-11-30T21:05:00.000Z',
  detail: null,
};
const anciennes: AlerteOuverte[] = [
  { id: 'ready_package_no_task:ord-1:2026-12-01T13:55:00.000Z', scenario: 'ready_package_no_task', orderId: 'ord-1', orderIds: null, depuis: '2026-12-01T13:55:00.000Z', detail: null },
  { id: 'impossible_custody:ord-2', scenario: 'impossible_custody', orderId: 'ord-2', orderIds: null, depuis: '2026-12-01T13:00:00.000Z', detail: 'chain_tampered' },
  { id: 'evidence_not_validated_aging:ord-3', scenario: 'evidence_not_validated_aging', orderId: 'ord-3', orderIds: null, depuis: '2026-12-01T09:04:00.000Z', detail: null },
];

describe('the two door-payment alerts, in his words', () => {
  it('a title each, never the Séra word', () => {
    expect(titreAlerte(avis)).toBe("Colis payé à la porte, puis la cliente a changé d'avis");
    expect(titreAlerte(nonLivre)).toBe('Colis payé à la porte, mais il ne sera pas livré');
  });
  it('which order, by the reference Séra gave', () => {
    expect(ligneCommande(avis)).toBe('Commande ord-avis');
    expect(ligneCommande(nonLivre)).toBe('Commande ord-non-livre');
  });
  it('since when, said for what Séra noted at that moment', () => {
    expect(phraseDepuis(avis, MAINTENANT)).toBe("Refus noté par Séra aujourd'hui à 14 h 20, heure de Ouagadougou.");
    expect(phraseDepuis(nonLivre, MAINTENANT)).toBe('Séra a appris ce paiement le 30/11 à 21 h 05, heure de Ouagadougou.');
    expect(phraseDepuis({ ...avis, depuis: 'pas une date' }, MAINTENANT), 'an unreadable time is not dressed up as one').toBe('');
  });
  it('what becomes of her door payment: back if the parcel leaves her, back for the one that will not be delivered; no amount, no fee promised', () => {
    expect(phraseArgent(avis)).toBe("Si le colis repart, elle sera remboursée de ce qu'elle a payé à la porte pour cette commande.");
    expect(phraseArgent(nonLivre)).toBe("La cliente sera remboursée de ce qu'elle a payé à la porte pour cette commande.");
    for (const p of [phraseArgent(avis), phraseArgent(nonLivre)]) {
      expect(p, 'no figure').not.toMatch(/\d/);
      expect(p, 'no delivery fee promised').not.toMatch(/livraison/);
    }
  });
  it('no next step, and no custody meaning: this console takes no act on either', () => {
    expect(suiteAlerte(avis)).toBeNull();
    expect(suiteAlerte(nonLivre)).toBeNull();
    expect(phraseGarde(avis.detail)).toBeNull();
    expect(phraseGarde(nonLivre.detail)).toBeNull();
  });
  it('the three alerts it already knew carry no money line', () => {
    for (const a of anciennes) expect(phraseArgent(a), a.scenario).toBeNull();
  });
});

describe('the port reads both lines exactly as Séra\'s book serves them', () => {
  const lire = (alertes: unknown[]) =>
    httpAlertesService('http://sera.test', 'cle-sera', async () => Response.json({ ok: true, alertes })).lire();
  const A = vueLogistique('door_paid_then_refused', 'ord-avis', '2026-12-01T14:20:00.000Z');
  const B = vueLogistique('door_paid_but_course_refused', 'ord-non-livre', '2026-11-30T21:05:00.000Z');

  it('each line becomes its alert, nothing skipped', async () => {
    expect(await lire([B, A])).toEqual({
      kind: 'ok',
      alertes: [
        { id: B.id, scenario: 'door_paid_but_course_refused', orderId: 'ord-non-livre', orderIds: null, depuis: B.since, detail: null },
        { id: A.id, scenario: 'door_paid_then_refused', orderId: 'ord-avis', orderIds: null, depuis: A.since, detail: null },
      ],
      entreesIllisibles: false,
    });
  });
  it('beside a scenario it still does not know: the door alert read, the other said as skipped', async () => {
    const inconnu = { id: 'un_probleme_nouveau:ord-9', scenario: 'un_probleme_nouveau', orderId: 'ord-9', since: '2026-12-01T14:00:00.000Z' };
    expect(await lire([A, inconnu])).toEqual({
      kind: 'ok',
      alertes: [{ id: A.id, scenario: 'door_paid_then_refused', orderId: 'ord-avis', orderIds: null, depuis: A.since, detail: null }],
      entreesIllisibles: true,
    });
  });
});
