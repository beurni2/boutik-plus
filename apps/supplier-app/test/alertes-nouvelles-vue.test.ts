import { describe, expect, it } from 'vitest';
import { ligneCommande, phraseArgent, phraseDepuis, phraseGarde, suiteAlerte, titreAlerte } from '../src/alertes/view';
import { httpAlertesService, type AlerteOuverte } from '../src/alertes/service';

/**
 * The words of Séra's two newer alerts, decided purely.
 *
 * · A door payment that came from another account than the one expected: Séra
 *   received it and refused it, did not count it for the order, and the
 *   founder checks with the payment service whether she paid. Who sent it is
 *   never stored or shown.
 * · An order cancelled once a rider already holds the sealed parcel: Séra only
 *   raises the alarm — no custody and no money changes here — and the founder
 *   calls the rider so the parcel goes back to the seller.
 *
 * Each says what happened, which order, since when on the Ouagadougou clock,
 * and the one step he can take. Neither shows a figure.
 */

const MAINTENANT = new Date('2026-12-01T15:00:00.000Z');

const autreCompte: AlerteOuverte = {
  id: 'producer_actor_mismatch:ord-compte',
  scenario: 'producer_actor_mismatch',
  orderId: 'ord-compte',
  orderIds: null,
  depuis: '2026-12-01T14:20:00.000Z',
  detail: null,
};
const annuleeTard: AlerteOuverte = {
  id: 'order_cancelled_after_seal:ord-annulee',
  scenario: 'order_cancelled_after_seal',
  orderId: 'ord-annulee',
  orderIds: null,
  depuis: '2026-11-30T21:05:00.000Z',
  detail: null,
};

describe('the two newer Séra alerts, in his words', () => {
  it('a title each, never the Séra word', () => {
    expect(titreAlerte(autreCompte)).toBe("Paiement à la porte venu d'un autre compte que prévu");
    expect(titreAlerte(annuleeTard)).toBe('Commande annulée, mais un coursier a déjà le colis');
  });
  it('which order, by the reference Séra gave', () => {
    expect(ligneCommande(autreCompte)).toBe('Commande ord-compte');
    expect(ligneCommande(annuleeTard)).toBe('Commande ord-annulee');
  });
  it('since when, said for what Séra did at that moment', () => {
    expect(phraseDepuis(autreCompte, MAINTENANT)).toBe("Reçu et refusé par Séra aujourd'hui à 14 h 20, heure de Ouagadougou.");
    expect(phraseDepuis(annuleeTard, MAINTENANT)).toBe('Annulation reçue par Séra le 30/11 à 21 h 05, heure de Ouagadougou.');
    expect(phraseDepuis({ ...autreCompte, depuis: 'pas une date' }, MAINTENANT), 'an unreadable time is not dressed up as one').toBe('');
  });
  it('the money line only where a payment is in question, with no figure', () => {
    expect(phraseArgent(autreCompte)).toBe("Séra n'a pas compté ce paiement pour cette commande.");
    expect(phraseArgent(autreCompte), 'no figure').not.toMatch(/\d/);
    expect(phraseArgent(annuleeTard), 'the late cancellation moves no money here').toBeNull();
  });
  it('the one step he can take for each', () => {
    expect(suiteAlerte(autreCompte)).toBe('Vérifiez avec le service de paiement si la cliente a payé.');
    expect(suiteAlerte(annuleeTard)).toBe('Appelez le coursier : le colis doit revenir chez le vendeur.');
  });
  it('no custody-file meaning on either', () => {
    expect(phraseGarde(autreCompte.detail)).toBeNull();
    expect(phraseGarde(annuleeTard.detail)).toBeNull();
  });
});

describe('the port reads both lines as Séra\'s book serves them', () => {
  const lire = (alertes: unknown[]) =>
    httpAlertesService('http://sera.test', 'cle-sera', async () => Response.json({ ok: true, alertes })).lire();
  const A = { id: 'producer_actor_mismatch:ord-compte', scenario: 'producer_actor_mismatch', orderId: 'ord-compte', since: '2026-12-01T14:20:00.000Z' };
  const B = {
    id: 'order_cancelled_after_seal:ord-annulee',
    scenario: 'order_cancelled_after_seal',
    orderId: 'ord-annulee',
    since: '2026-11-30T21:05:00.000Z',
  };

  it('each line becomes its alert, nothing skipped', async () => {
    const lu = await lire([B, A]);
    expect(lu.kind).toBe('ok');
    if (lu.kind !== 'ok') return;
    expect(lu.entreesIllisibles, 'a line Séra sent was skipped').toBe(false);
    expect(lu.alertes).toMatchObject([
      { id: B.id, scenario: 'order_cancelled_after_seal', orderId: 'ord-annulee', orderIds: null, depuis: B.since, detail: null },
      { id: A.id, scenario: 'producer_actor_mismatch', orderId: 'ord-compte', orderIds: null, depuis: A.since, detail: null },
    ]);
  });
});
