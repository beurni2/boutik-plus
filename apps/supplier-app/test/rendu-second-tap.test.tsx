import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Wire } from './rendu';
import { pageFournisseur } from './fournisseurs-nav';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { SOperations } from '../src/operations/screen';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — SECOND-TAP-1: a second tap never does something else ═══
 *
 * On a slow phone people tap twice. The first tap changes the screen, and the
 * second lands on whatever stands there now: on the supplier's page the NEXT
 * order to accept, on the console the « Oui » of a question he has not read.
 * Now what has just arrived under the finger waits one moment before it can be
 * pressed; after it, everything works as before.
 *
 * `tapeAveugle` is that second tap: it lands on the control with this label,
 * right away. WHERE a control stands on a real screen is not claimed here (this
 * harness has no layout): both layouts were measured in a real browser, and
 * these walks hold what the browser then does with the tap.
 */

const CODE = 'FOURN-TAP-1';
const ACCEPTER = t('fournisseur.etape_accepter');
const PHOTO = t('fournisseur.pret_photo');

const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('the supplier’s orders — « Accepter la commande » twice', () => {
  interface Livre { acceptees: string[]; panne: boolean }
  const NOMS = { 'ord-1': 'Pagne wax', 'ord-2': 'Beurre de karité' } as const;
  const routes = (livre: Livre): Route[] => [
    (path) =>
      path !== '/fulfillment/mine' ? null
      : livre.panne ? { status: 503, json: { error: 'unavailable' } }
      : {
          status: 200,
          json: {
            ok: true,
            orders: Object.entries(NOMS).map(([orderId, productName], i) => ({
              orderId, productName, productVersionId: `pv-${orderId}`, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
              paidAt: `2026-12-22T07:0${i}:00.000Z`, zoneTo: 'Gounghin', sellerBasePrice: 9_000,
              ...(livre.acceptees.includes(orderId) ? { fulfillment: { acceptedAt: '2026-12-22T07:10:00.000Z' } } : {}),
            })) as never,
          },
        },
    (path) => (path === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    (path, body) => {
      if (path !== '/fulfillment/accept') return null;
      livre.acceptees.push(String(body?.['orderId']));
      return { status: 200, json: { ok: true, status: 'accepted', acceptedAt: '2026-12-22T07:10:00.000Z' } };
    },
  ];
  const accepts = (w: Wire): unknown[] => w.calls.filter((c) => c.path === '/fulfillment/accept').map((c) => c.body?.['orderId']);

  beforeEach(() => {
    wiredEnv();
    storage({ 'boutik.fournisseur.code': CODE });
  });

  it('the tap that follows the first accepts nothing; the next order is still his to accept, one moment later', async () => {
    const livre: Livre = { acceptees: [], panne: false };
    const w = wire(routes(livre));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    // Same day, oldest paid last: which of the two is first is the page's business.
    await screen.press(ACCEPTER, 0);
    await screen.settle();
    expect(accepts(w)).toHaveLength(1);
    const premiere = accepts(w)[0];
    // The accepted order moved down; the other one now holds the first « Accepter ».
    expect(screen.shows(PHOTO), 'the accepted order went on to its photo').toBe(true);
    await screen.tapeAveugle(ACCEPTER, 0);
    await screen.tapeAveugle(ACCEPTER, 0);
    expect(accepts(w), 'an order he never chose was accepted').toEqual([premiere]);

    // On this real clock, not the harness’s: the pause ends by itself.
    await pause(1_100);
    await screen.settle();
    await screen.tapeAveugle(ACCEPTER, 0);
    expect(accepts(w)).toHaveLength(2);
    expect(new Set(accepts(w))).toEqual(new Set(['ord-1', 'ord-2']));
    screen.unmount();
  });

  it('« Oui, refuser la commande » twice: while the refusal is on its way, and as it ends, the next order is not accepted', async () => {
    const livre: Livre = { acceptees: [], panne: false };
    let refuser: (() => void) | null = null;
    const w = wire([(path) => (path === '/fulfillment/refuse' ? { status: 503, json: { error: 'unavailable' } } : null), ...routes(livre)]);
    const reseau = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes('/fulfillment/refuse')) await new Promise<void>((r) => { refuser = r; });
      return reseau(url, init);
    }) as typeof globalThis.fetch;
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press(t('fournisseur.refus_action'), 0);
    await screen.press(t('fournisseur.refus_oui'));
    expect(refuser, 'the refusal is on its way').not.toBeNull();
    // Its card has just lost a sentence and two buttons: everything under it moved up.
    await screen.tapeAveugle(ACCEPTER, 0);
    await screen.tapeAveugle(ACCEPTER, 1);
    expect(accepts(w), 'an order he never chose was accepted').toEqual([]);

    await screen.laisserPoser();
    await act(async () => { refuser!(); await Promise.resolve(); });
    await screen.settle();
    await screen.tapeAveugle(ACCEPTER, 0);
    await screen.tapeAveugle(ACCEPTER, 1);
    expect(accepts(w), 'and when its answer lands').toEqual([]);
    await screen.press(ACCEPTER, 1); // a person who has read the list
    expect(accepts(w)).toHaveLength(1);
    screen.unmount();
  });

  it('« Réessayer » twice: the orders that arrive under the second tap are not accepted by it', async () => {
    const livre: Livre = { acceptees: [], panne: true };
    const w = wire(routes(livre));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.settle();
    livre.panne = false;
    await screen.press(t('fournisseur.reessayer'));
    await screen.settle();
    expect(screen.shows('Pagne wax'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.tapeAveugle(ACCEPTER, 0);
    expect(accepts(w)).toEqual([]);
    await screen.press(ACCEPTER, 0); // a person who has read the list
    expect(accepts(w)).toHaveLength(1);
    screen.unmount();
  });
});

describe('the console, one supplier’s page — the question that opens under the finger', () => {
  const OPS = 'cle-ops-tap';
  const ID = 'F-0013';
  const NOM = 'Awa Ouédraogo';
  const routes: Route[] = [
    (path) =>
      path === '/fulfillment/supplier-codes'
        ? { status: 200, json: { ok: true, codes: [{ supplierId: ID, mintedAt: '2026-12-01T08:00:00.000Z', revelable: true }] } }
        : null,
    (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [{ supplierId: ID, name: NOM, phone: '' }] } } : null),
    (path) => (path === '/fulfillment/supplier-code' ? { status: 200, json: { ok: true, code: 'BTK-NEUF-1', supplierId: ID, mintedAt: '2026-12-22T08:00:00.000Z' } } : null),
    (path) => (path === '/fulfillment/supplier-code/revoke' ? { status: 200, json: { ok: true, status: 'revoked' } } : null),
  ];
  const actes = (w: Wire): string[] => w.calls.filter((c) => c.method === 'POST').map((c) => c.path);

  beforeEach(() => {
    wiredEnv();
    storage({ 'boutik.operateur.cle': OPS });
  });

  for (const [nom, ouvre, oui, porte] of [
    ['a new code', t('operations.code_changer'), t('fournisseurs.changer_oui'), '/fulfillment/supplier-code'],
    ['a cut', t('operations.code_couper'), t('fournisseurs.couper_oui'), '/fulfillment/supplier-code/revoke'],
  ] as const) {
    it(`${nom}: the second tap does not answer « Oui »; « Annuler » works at once; « Oui » works one moment later`, async () => {
      const w = wire(routes);
      const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
      await pageFournisseur(screen, NOM);

      await screen.press(ouvre);
      await screen.tapeAveugle(oui);
      expect(actes(w), 'an act he had not answered').toEqual([]);
      // The way out never waits.
      expect(screen.canPress(t('coursiers.retrait_annuler'))).toBe(true);
      await screen.tapeAveugle(t('coursiers.retrait_annuler'));
      expect(screen.canPress(ouvre), 'the question closed, nothing changed').toBe(true);
      expect(actes(w)).toEqual([]);

      // Asked again, « Oui » waits again; once read, it acts, once.
      await screen.press(ouvre);
      expect(screen.shows(oui)).toBe(true);
      expect(screen.canPress(oui)).toBe(false);
      await pause(1_100);
      await screen.settle();
      expect(screen.canPress(oui)).toBe(true);
      // Read, closed, then opened again: a question that comes back waits as the first time.
      await screen.tapeAveugle(t('coursiers.retrait_annuler'));
      await screen.press(ouvre);
      await screen.tapeAveugle(oui);
      expect(actes(w), 'the question that came back was answered by a second tap').toEqual([]);
      await screen.press(oui);
      expect(actes(w)).toEqual([porte]);
      screen.unmount();
    });
  }
});
