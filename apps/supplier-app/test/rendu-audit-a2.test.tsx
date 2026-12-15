import React from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SCommandesReel } from '../src/commandes/screen';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { SZoneFonds } from '../src/fonds/zone';
import { SOperations } from '../src/operations/screen';
import { livreLeviers, rider } from './leviers-sera-double';
import { livreFondsSubstitut, reclamation, type FauteStockee } from './livre-fonds-substitut';
import { pageCoursier } from './livraisons-nav';
import { pageFournisseur } from './fournisseurs-nav';
import { SERA, miniflareDuDepot } from './bundle-voisin';

/**
 * ═══ RENDU-RÉEL — audit lane A2: the founder's console says only what it knows ═══
 *
 * Commandes, the riders desk, the protection fund room and the desk warning
 * line, each mounted and pressed:
 *   · Commandes names the day each stage was reached, from the book's own marks;
 *   · « Débloquer » that found nothing locked says so, without a success;
 *   · the fund room never says « Aucune réclamation » over lines it could not read;
 *   · a partial board never says « Aucun code bloqué » nor counts the work;
 *   · a rider still holding parcels cannot be removed from the list;
 *   · each rider's row says how many courses he has in progress;
 *   · the warning line counts its orders in plain French, one or many;
 *   · « Certifier ce coursier » sends Séra's door its exact request (real Séra);
 *   · a new code whose product half stops says what is left.
 *
 * Only `fetch` and the browser storage are doubled; every Séra answer a
 * stand-in gives is judged against Séra's recordings by the harness, and the
 * certification walk runs on Séra's own bundle. The fund room's unreadable
 * line is the stand-in's claim with one fault class this console does not
 * know (the case its « mettre la console à jour » line exists for): every
 * other field is the real book's. No app code is stubbed.
 * Bound: nothing here claims how anything LOOKS.
 */

const SERA_BASE = 'http://sera.test';
const CLE_SERA = 'cle-sera-audit-a2';
const OPS = 'cle-ops-audit-a2';
const OPS_SLOT = 'boutik.operateur.cle';
const T = '2026-12-10T09:00:00.000Z';

async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
}

/** The tabs as a screen reader hears them (« À régler, 3 »). */
function onglets(s: Screen): string[] {
  const portant = s.tree.root.findAll((n) => n.props['accessibilityRole'] === 'tab' && typeof n.props['onPress'] === 'function');
  const tabs = portant.filter((h) => !portant.some((o) => o !== h && h.findAll((x) => x === o).length > 0));
  return tabs.map((n) => String(n.props['accessibilityLabel'] ?? ''));
}

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
});

/* ─────────────────────── Commandes: the day each stage was reached ─────────────────────── */

describe('Commandes names the day each stage was reached, from the book', () => {
  const BASE = {
    productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', zoneTo: 'Gounghin', sellerBasePrice: 9_000,
    supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-01T07:00:01.000Z', paidAt: '2026-12-01T07:00:00.000Z',
  };
  const commande = (orderId: string, productName: string, fulfillment?: Record<string, unknown>) => ({
    ...BASE, orderId, productVersionId: `pv-${orderId}`, productName, ...(fulfillment !== undefined ? { fulfillment } : {}),
  });
  const ORDERS = [
    commande('ord-neuve', 'Bazin neuf'),
    commande('ord-acceptee', 'Sac en cuir', { acceptedAt: '2026-12-01T10:00:00.000Z' }),
    commande('ord-prete', 'Pagne wax', { acceptedAt: '2026-12-02T10:00:00.000Z', readyAt: '2026-12-03T10:00:00.000Z' }),
    commande('ord-livree', 'Chaussures', {
      acceptedAt: '2026-12-04T10:00:00.000Z', readyAt: '2026-12-05T10:00:00.000Z',
      handedOverAt: '2026-12-05T11:00:00.000Z', deliveredAt: '2026-12-06T10:00:00.000Z',
    }),
  ];
  const routes: Route[] = [
    (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: ORDERS as never } } : null),
    (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
    (path) => (path === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
  ];

  beforeEach(() => wiredEnv());

  it('each row says « Acceptée le », « Prête le », « Livrée le » for the stages it reached, and nothing for one not reached', async () => {
    storage({ [OPS_SLOT]: OPS });
    wire(routes);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    const textes = s.texts();
    expect(s.shows('Acceptée le 01/12/2026'), `On screen: ${JSON.stringify(textes)}`).toBe(true);
    expect(s.shows('Acceptée le 02/12/2026')).toBe(true);
    expect(s.shows('Prête le 03/12/2026')).toBe(true);
    expect(s.shows('Acceptée le 04/12/2026')).toBe(true);
    expect(s.shows('Prête le 05/12/2026')).toBe(true);
    expect(s.shows('Livrée le 06/12/2026')).toBe(true);
    // The order not accepted yet has no date to say: its row ends at its number.
    const neuve = textes.indexOf('ord-neuve');
    expect(neuve, 'the new order is listed').toBeGreaterThanOrEqual(0);
    const suivante = textes.findIndex((t, i) => i > neuve && t.startsWith('ord-'));
    const sienne = textes.slice(neuve, suivante === -1 ? undefined : suivante);
    expect(sienne.some((t) => / le \d\d\/\d\d\/\d{4}/.test(t)), `no date on the new order: ${JSON.stringify(sienne)}`).toBe(false);
    s.unmount();
  });

  it('the delivered order\'s own page says all three days', async () => {
    storage({ [OPS_SLOT]: OPS });
    wire(routes);
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press('Terminées');
    await s.press('Chaussures');
    expect(s.canPress('Retour'), 'its own page').toBe(true);
    expect(s.shows('Acceptée le 04/12/2026'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Prête le 05/12/2026')).toBe(true);
    expect(s.shows('Livrée le 06/12/2026')).toBe(true);
    s.unmount();
  });
});

/* ─────────────────────── The riders desk ─────────────────────── */

const AWA = rider('rider-awa', 'Awa', T);
const ISSA = rider('rider-issa', 'Issa', T);
const MOUSSA = rider('rider-moussa', 'Moussa', T);

/** A live assignment as Séra's board lists it (the shape the « coursier absent » walk records). */
function affectation(orderId: string, riderId: string): Record<string, unknown> {
  const assignmentId = `asg-${orderId}`;
  const taskId = `task-${orderId}`;
  return {
    ackDeadline: T, assignedAt: T, assignmentId, correlationId: `corr-${assignmentId}`, dispatcherId: 'fondateur',
    lease: { riderId, taskId, version: 1 }, orderId, riderId, status: 'acknowledged', taskId,
  };
}

/** The roster, no codes, and one board; `board` null answers the board with an outage. */
function bureau(riders: readonly Record<string, unknown>[], board: Record<string, unknown> | null): Route[] {
  return [
    (path, body) => (path === '/ops/riders' && body === null ? { status: 200, json: { ok: true, riders: [...riders] } as never } : null),
    (path) => (path === '/ops/rider-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
    (path) =>
      path !== '/ops/board'
        ? null
        : board === null
          ? { status: 503, json: { ok: false } }
          : {
              status: 200,
              json: {
                ok: true,
                board: { queued: [], riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {}, ...board },
              } as never,
            },
  ];
}

describe('the riders desk says only what Séra\'s board says', () => {
  beforeEach(() => {
    wiredEnv();
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
    storage({ 'boutik.coursiers.cle': CLE_SERA });
  });

  it('« Débloquer » on a code someone else unlocked meanwhile: Séra\'s « not locked » is said as nothing changed, never as a success', async () => {
    const b = livreLeviers({ cle: CLE_SERA, at: T, riders: [AWA], bloques: [{ assignmentId: 'asg-c', riderId: 'rider-awa', orderIds: ['ord-c'], depuis: T }] });
    wire(b.routes);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Débloquer le code'), 'the unlock lever');
    await s.press('Débloquer le code');
    // Séra's own dispatch console unlocks it through the same door, before his « oui ».
    const ailleurs = await fetch(`${SERA_BASE}/ops/remise/debloquer`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${CLE_SERA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command_id: 'cmd-console-sera', orderId: 'ord-c' }),
    });
    expect(((await ailleurs.json()) as { status?: string }).status).toBe('debloque');
    await s.press('Oui, débloquer');
    await attendre(s, () => b.appels.length === 2 && !s.shows('Débloquage en cours'), 'Séra answered his « oui »');
    await s.settle();
    expect(s.shows("Ce code n'était plus bloqué. Rien n'a changé."), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Code débloqué. Le coursier peut retaper le code.'), 'no success over nothing done').toBe(false);
    expect(s.canPress('Relire'), 'the desk is still usable').toBe(true);
    s.unmount();
  });

  it('« Débloquer » that unlocked it keeps its success words', async () => {
    const b = livreLeviers({ cle: CLE_SERA, at: T, riders: [AWA], bloques: [{ assignmentId: 'asg-c', riderId: 'rider-awa', orderIds: ['ord-c'], depuis: T }] });
    wire(b.routes);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.canPress('Débloquer le code'), 'the unlock lever');
    await s.press('Débloquer le code');
    await s.press('Oui, débloquer');
    await attendre(s, () => s.shows('Code débloqué. Le coursier peut retaper le code.'), 'the success said');
    expect(s.shows("Ce code n'était plus bloqué.")).toBe(false);
    s.unmount();
  });

  it('a board Séra could not read whole: no « Aucun code bloqué », and « À régler » carries no count', async () => {
    wire(bureau([AWA], { codesBloquesPartiel: true }));
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.shows("Cette liste n'est peut-être pas complète."), 'the partial read said');
    expect(s.shows('Aucun code bloqué.'), `On screen: ${JSON.stringify(s.texts())}`).toBe(false);
    expect(onglets(s)[0], 'no number over a partial read').toBe('À régler');
    s.unmount();
  });

  it('a board read whole with nothing locked says so, and counts', async () => {
    wire(bureau([AWA], {}));
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => s.shows('Aucun code bloqué.'), 'the empty list said');
    expect(onglets(s)[0]).toBe('À régler, 0');
    s.unmount();
  });

  it('a rider still holding parcels: the removal question names them and « Oui, le retirer » cannot be pressed; the end of service is the way', async () => {
    const b = livreLeviers({ cle: CLE_SERA, at: T, riders: [AWA], inventaires: { 'rider-awa': ['ord-1', 'ord-2'] } });
    const w = wire(b.routes);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => b.lectures() > 0 && s.canPress('Coursiers'), 'the board read');
    await pageCoursier(s, 'Awa');
    await attendre(s, () => s.canPress('Autoriser la fin de service'), 'the end-of-service lever on his page');
    await s.press('Retirer ce coursier');
    expect(s.shows("Il tient encore ces colis : ord-1 · ord-2. Autorisez d'abord la fin de service, plus haut."), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress('Oui, le retirer'), 'no removal over parcels he holds').toBe(false);
    expect(s.canPress('Annuler'), 'the way out of the question').toBe(true);
    expect(s.canPress('Autoriser la fin de service'), 'the act that can help').toBe(true);
    expect(w.calls.filter((c) => c.path === '/ops/riders/remove'), 'nothing sent').toEqual([]);
    s.unmount();
  });

  it('a rider holding nothing: the removal question is as before, « Oui, le retirer » pressable', async () => {
    const b = livreLeviers({ cle: CLE_SERA, at: T, riders: [AWA], inventaires: { 'rider-awa': [] } });
    wire(b.routes);
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => b.lectures() > 0 && s.canPress('Coursiers'), 'the board read');
    await pageCoursier(s, 'Awa');
    await s.press('Retirer ce coursier');
    expect(s.shows('Il ne doit plus avoir de colis en main.'), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Il tient encore ces colis')).toBe(false);
    expect(s.canPress('Oui, le retirer')).toBe(true);
    s.unmount();
  });

  it('each rider\'s row says how many courses he has in progress, from the board; none at zero', async () => {
    wire(bureau([AWA, ISSA, MOUSSA], {
      assignments: [affectation('ord-1', 'rider-awa'), affectation('ord-2', 'rider-awa'), affectation('ord-3', 'rider-issa')],
    }));
    const s = await mountEcran(<SZoneCoursiers />);
    await attendre(s, () => onglets(s)[0] === 'À régler, 0', 'the board read');
    await s.press('Coursiers');
    const textes = s.texts();
    const ligne = (nom: string): string[] => {
      const debut = textes.indexOf(nom);
      expect(debut, `${nom}'s row. On screen: ${JSON.stringify(textes)}`).toBeGreaterThanOrEqual(0);
      const fin = textes.findIndex((t, i) => i > debut && ['Awa', 'Issa', 'Moussa'].includes(t));
      return textes.slice(debut, fin === -1 ? undefined : fin);
    };
    expect(ligne('Awa'), JSON.stringify(textes)).toContain('2 courses en cours');
    expect(ligne('Issa')).toContain('1 course en cours');
    expect(ligne('Moussa').some((t) => t.includes('en cours')), 'nothing at zero').toBe(false);
    s.unmount();
  });

  it('no count on any row when the board read failed or came back partial', async () => {
    for (const board of [null, { codesBloquesPartiel: true, assignments: [affectation('ord-1', 'rider-awa')] }]) {
      wire(bureau([AWA], board));
      const s = await mountEcran(<SZoneCoursiers />);
      await attendre(s, () => s.canPress('Coursiers') && (board === null ? s.shows('Le tableau de Séra') || s.texts().length > 0 : true), 'the desk');
      await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
      await s.settle();
      await s.press('Coursiers');
      expect(s.shows('Awa')).toBe(true);
      expect(s.shows('en cours'), `${board === null ? 'failed' : 'partial'} read. On screen: ${JSON.stringify(s.texts())}`).toBe(false);
      s.unmount();
    }
  });
});

/* ─────────────────────── The protection fund room ─────────────────────── */

describe('the fund room never calls a book with unreadable lines empty', () => {
  const CLE_FONDS = 'cle-fonds-audit-a2';
  beforeEach(() => {
    wiredEnv();
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
  });

  it('only an unreadable line: never « Aucune réclamation », and the count says lines are missing', async () => {
    storage({ 'boutik.fonds.cle': CLE_FONDS });
    const inconnue = reclamation({ orderId: 'ord-nouvelle-faute', faute: 'courier' as FauteStockee, etat: 'opened', ouverteLe: T });
    const livre = livreFondsSubstitut({ cle: CLE_FONDS, claims: [inconnue], mode: 'pages' });
    wire([livre.route]);
    const s = await mountEcran(<SZoneFonds />);
    await attendre(s, () => s.canPress('Ouvrir une réclamation'), 'the book read');
    expect(s.shows("Des lignes du registre ne s'affichent pas ici"), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Aucune réclamation'), 'not an empty book').toBe(false);
    // The zeros are said as what was READ, never as the book's whole count, and with no broken plural.
    expect(s.shows("Dans les lignes lues — Ouvertes : 0 · En examen : 0. Les autres lignes n'ont pas pu être lues."), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.texts().some((x) => x.startsWith('Ouvertes : 0')), 'never a plain zero').toBe(false);
    s.unmount();
  });

  it('readable claims beside an unreadable line: the count is « at least »', async () => {
    storage({ 'boutik.fonds.cle': CLE_FONDS });
    const livre = livreFondsSubstitut({
      cle: CLE_FONDS,
      claims: [
        reclamation({ orderId: 'ord-a', faute: 'buyer', etat: 'opened', ouverteLe: T }),
        reclamation({ orderId: 'ord-b', faute: 'courier' as FauteStockee, etat: 'opened', ouverteLe: T }),
      ],
      mode: 'pages',
    });
    wire([livre.route]);
    const s = await mountEcran(<SZoneFonds />);
    await attendre(s, () => s.shows('ord-a'), 'the claims');
    expect(s.shows("Dans les lignes lues — Ouvertes : 1 · En examen : 0. Les autres lignes n'ont pas pu être lues."), `On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('1 ouvertes'), 'a broken plural').toBe(false);
    s.unmount();
  });

  it('an empty book read whole is still the encouraging empty, with its plain count', async () => {
    storage({ 'boutik.fonds.cle': CLE_FONDS });
    wire([livreFondsSubstitut({ cle: CLE_FONDS, claims: [], mode: 'pages' }).route]);
    const s = await mountEcran(<SZoneFonds />);
    await attendre(s, () => s.canPress('Ouvrir une réclamation'), 'the book read');
    expect(s.shows('Aucune réclamation')).toBe(true);
    expect(s.shows('Ouvertes : 0 · En examen : 0')).toBe(true);
    s.unmount();
  });
});

/* ─────────────────────── The desk warning line ─────────────────────── */

describe('the warning line counts its orders in plain French', () => {
  const ordre = (i: number) => ({
    orderId: `ord-${String(i).padStart(3, '0')}`, productVersionId: `pv-${i}`, productName: `Article ${i}`,
    productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
    paidAt: `2026-09-20T0${i}:00:00.000Z`, zoneTo: 'Gounghin', sellerBasePrice: 10_000,
    supplierId: 'sup-1', supplierResolved: true, registeredAt: `2026-09-20T0${i}:00:01.000Z`,
  });
  const routes = (n: number): Route[] => [
    (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: Array.from({ length: n }, (_, i) => ordre(i + 1)) as never } } : null),
    (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
    (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
  ];
  beforeEach(() => wiredEnv());

  it('one order: « 1 commande attend un appel »; two: « 2 commandes attendent un appel » — never « (s) »', async () => {
    for (const [n, phrase] of [[1, '1 commande attend un appel — ouvrez Commandes.'], [2, '2 commandes attendent un appel — ouvrez Commandes.']] as const) {
      storage({ [OPS_SLOT]: OPS });
      wire(routes(n));
      const s = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
      await s.settle();
      expect(s.shows(phrase), `On screen: ${JSON.stringify(s.texts().slice(0, 8))}`).toBe(true);
      expect(s.texts().some((t) => t.includes('(s)')), 'no « (s) »').toBe(false);
      s.unmount();
    }
  });
});

/* ─────────────────────── A new code whose product half stops ─────────────────────── */

describe('« Redonner un code » whose product half stops: the page says what is done and what is left', () => {
  const COUPE = 'F-0014';
  beforeEach(() => wiredEnv());

  it('the new code is shown, the access is open, and his page says some products are not back on sale, with « Terminer »', async () => {
    storage({ [OPS_SLOT]: OPS });
    let redonne = false;
    const w = wire([
      (path, body) => {
        if (path !== '/fulfillment/supplier-code') return null;
        if (Object.keys(body ?? {}).join(',') !== 'supplierId') return { status: 400, json: { ok: false, reason: 'malformed' } };
        redonne = true;
        return { status: 200, json: { ok: true, code: 'BTK-REDONNE-1', supplierId: COUPE, mintedAt: '2026-12-14T08:00:00.000Z', produits: 20, suite: 'offer-019' } };
      },
      (path) => (path === '/fulfillment/supplier-acces/suite' ? { status: 503, json: { ok: false } } : null),
      (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
      (path) =>
        path === '/fulfillment/supplier-codes'
          ? {
              status: 200,
              json: {
                ok: true,
                codes: [{
                  supplierId: COUPE, mintedAt: redonne ? '2026-12-14T08:00:00.000Z' : '2026-08-01T08:00:00.000Z', revelable: true, commandesOuvertes: 0,
                  ...(redonne ? {} : { revokedAt: '2026-11-27T08:00:00.000Z' }),
                }],
              },
            }
          : null,
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
    ]);
    const s = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await s.settle();
    await pageFournisseur(s, COUPE);
    await s.press('Redonner un code');
    await s.settle();
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier-acces/suite').length, 'the product half was tried').toBeGreaterThan(0);
    expect(s.shows('BTK-REDONNE-1'), `the code. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    const RESTE = 'Son accès est rendu, mais certains de ses produits ne sont pas encore remis en vente.';
    expect(s.shows(RESTE), 'what is left, said with the code').toBe(true);
    await s.press("C'est noté");
    expect(s.shows(RESTE), `still said after the code. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows('Accès actif'), 'the part that is done').toBe(true);
    expect(s.canPress('Terminer'), 'the way to finish what is left').toBe(true);
    expect(s.shows('Ses produits ne sont plus en vente'), 'the old cut sentence is gone').toBe(false);
    s.unmount();
  });
});

/* ─────────────────────── Certification, on Séra's own Worker ─────────────────────── */

const Miniflare = miniflareDuDepot();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe.skipIf(SERA.raisonSaut !== null)(SERA.titre('« Certifier ce coursier », pressed against the real Séra Worker'), () => {
  const OPS_SERA = 'test-sera-ops-certifier-walk';
  const RIDER = 'rider-certifier-walk';
  const NOM = 'Salif Certif';

  beforeEach(() => {
    wiredEnv();
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA_BASE;
    storage({ 'boutik.coursiers.cle': OPS_SERA });
  });

  it('the press sends exactly { riderId, certified: true } to /ops/riders/certify on his key; Séra\'s book has him certified, and his page says so', async () => {
    SERA.exigerAJour();
    const dir = mkdtempSync(join(tmpdir(), 'certifier-walk-'));
    dirs.push(dir);
    const mf = new Miniflare({
      modules: [{ type: 'ESModule', path: 'sera-logistics.mjs', contents: readFileSync(SERA.bundle, 'utf8') }],
      durableObjects: { LOGISTICS: 'LogisticsDO' },
      durableObjectsPersist: dir,
      bindings: { SERA_OPS_SECRET: OPS_SERA, SERA_INTAKE_SECRET: 'test-sera-intake-certifier-walk' },
    });
    try {
      const appels: { method: string; path: string; body: unknown; auth: string | null }[] = [];
      (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        if (!url.startsWith(SERA_BASE)) throw new Error(`unexpected call ${url}`);
        const headers = new Headers(init?.headers);
        appels.push({
          method: init?.method ?? 'GET',
          path: new URL(url).pathname,
          body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
          auth: headers.get('authorization'),
        });
        return (await mf.dispatchFetch(url, init as never)) as unknown as Response;
      };
      const inscrit = (await mf.dispatchFetch(`${SERA_BASE}/ops/riders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPS_SERA}` },
        body: JSON.stringify({ riderId: RIDER, displayName: NOM, phoneAlias: '70 22 33 44' }),
      })) as unknown as Response;
      expect(inscrit.status).toBe(200);

      const s = await mountEcran(<SZoneCoursiers />);
      await attendre(s, () => s.canPress('Coursiers'), 'the desk');
      await s.press('Coursiers');
      await attendre(s, () => s.canPress(NOM), 'his row in the roster');
      await s.press(NOM);
      await attendre(s, () => s.canPress('Certifier ce coursier'), 'the certification act');
      expect(s.shows('Pas encore certifié')).toBe(true);

      await s.press('Certifier ce coursier');
      await attendre(s, () => !s.canPress('Certifier ce coursier') && s.shows('Pas en ligne'), 'his page after Séra answered');
      const certifs = appels.filter((a) => a.path === '/ops/riders/certify');
      expect(certifs.map((a) => ({ method: a.method, body: a.body })), 'one call, exactly this body').toEqual([{ method: 'POST', body: { riderId: RIDER, certified: true } }]);
      expect(certifs[0]!.auth, 'his Séra key').toBe(`Bearer ${OPS_SERA}`);

      // ASK THE BOOK, not the screen.
      const liste = (await mf.dispatchFetch(`${SERA_BASE}/ops/riders`, { headers: { Authorization: `Bearer ${OPS_SERA}` } })) as unknown as Response;
      const riders = ((await liste.json()) as { riders: { riderId: string; certified: boolean }[] }).riders;
      expect(riders.find((r) => r.riderId === RIDER)?.certified, 'Séra\'s book has him certified').toBe(true);
      expect(s.shows('Pas encore certifié'), 'the page follows the book').toBe(false);
      expect(s.shows('Pas en ligne. Il doit passer en ligne dans son application Séra.'), 'the next thing that stands between him and a course').toBe(true);
      s.unmount();
    } finally {
      await mf.dispose();
    }
  }, 60_000);
});
