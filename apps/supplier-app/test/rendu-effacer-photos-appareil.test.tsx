import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { pageFournisseur } from './fournisseurs-nav';
import { SOperations } from '../src/operations/screen';

/**
 * ═══ RENDU-RÉEL — « SUPPRIMER DÉFINITIVEMENT » DOES NOT NEED THE PAGE TO STAY OPEN ═══
 *
 * Erasing a supplier hands the console the photographs his products carried,
 * and the console destroys them one by one on the photo key he typed. Those
 * photographs can only be destroyed from here: the product service no longer
 * knows them once it has erased the products. So if the page closes half-way
 * (a dead battery, a closed tab), the ones not yet destroyed must still be
 * known to this device, and « Réessayer d'effacer les photos » must finish them
 * the next time he opens Opérations.
 *
 * The walk: the second photograph's call never answers; he closes the page
 * right then. What the device holds at that moment is kept, and the console is
 * opened again on exactly that. Only `fetch` and the browser storage are
 * doubled (rendu.tsx); no app code is stubbed.
 *
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance.
 */

const OPS = 'cle-ops-fondateur';
const PHOTOS = 'cle-photos-fondateur';
const OPS_SLOT = 'boutik.operateur.cle';
const PHOTOS_SLOT = 'boutik.photos.cle';
const RESTANTES = 'boutik.photos.restantes';
const COUPE = 'supplier-coupe-002';
const R1 = 'media/1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a';
const R2 = 'media/2b2b2b2b-2b2b-4b2b-8b2b-2b2b2b2b2b2b';
const R3 = 'media/3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c';

/** The media Worker's revoke door, on the photo key's value. */
const porteRevoke: Route = (path, body, _s, headers) => {
  if (path !== '/media/revoke') return null;
  if (headers['x-write-key'] !== PHOTOS) return { status: 401, json: { error: 'unauthorized' } };
  return { status: 200, json: { status: 'revoked', ref: String(body?.['ref'] ?? '') } };
};
const autourBoard: Route[] = [
  (path) =>
    path === '/fulfillment/supplier-codes'
      ? { status: 200, json: { ok: true, codes: [{ supplierId: COUPE, mintedAt: '2026-07-02T08:00:00.000Z', revelable: true, revokedAt: '2026-08-11T15:00:00.000Z' }] } }
      : null,
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
];
const effacer: Route = (path) =>
  path === '/fulfillment/supplier/effacer' ? { status: 200, json: { ok: true, supplierId: COUPE, supprimes: 3, refs: [R1, R2, R3] } } : null;

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_MEDIA_WRITE_KEY'] = 'cle-media-upload'; // the media port resolves only with its upload key
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Supprimer définitivement » — the photographs not yet destroyed are kept by the device as it goes', () => {
  it('the page closes while the second photograph is on its way: the device still knows the two left, and « Réessayer » finishes them', async () => {
    const appareil = storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: PHOTOS });
    const fil = wire([effacer, porteRevoke, ...autourBoard]);
    // The second photograph's call never answers until the test lets it go.
    const routee = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    const tenue: { lacher: ((e: Error) => void) | null } = { lacher: null };
    let revocations = 0;
    (globalThis as { fetch: unknown }).fetch = async (url: string, init?: RequestInit): Promise<Response> => {
      if (new URL(url, 'http://boutik.test').pathname === '/media/revoke') {
        revocations += 1;
        if (revocations === 2) {
          await new Promise<never>((_, refuser) => {
            tenue.lacher = refuser;
            init?.signal?.addEventListener('abort', () => refuser(new Error('aborted')));
          });
        }
      }
      return routee(url, init);
    };

    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await pageFournisseur(screen, COUPE);
    await screen.press('Supprimer définitivement');
    await screen.press('Oui, tout effacer');
    await attendre(screen, () => revocations === 2, 'the second photograph reaching the media door');

    // He closes the page now. What the device holds is all that survives.
    screen.unmount();
    const ferme = Object.fromEntries(appareil);
    // Let the abandoned page's work end before the next one opens, so it cannot write into it.
    tenue.lacher?.(new Error('page fermée'));
    for (let i = 0; i < 10; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });

    expect(
      JSON.parse(ferme[RESTANTES] ?? '[]'),
      'the device forgot the photographs it had not destroyed yet — nothing can reach them again',
    ).toEqual([R2, R3]);

    // He opens Opérations again, on the device as it was left.
    const reouvert = storage(ferme);
    const fil2 = wire([porteRevoke, ...autourBoard]);
    const retour = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    expect(retour.shows("2 photos ou vidéos n'ont pas pu être effacées")).toBe(true);
    expect(retour.canPress("Réessayer d'effacer les photos"), 'the way to finish is there and pressable').toBe(true);
    await retour.press("Réessayer d'effacer les photos");
    await retour.settle();
    expect(fil2.calls.filter((c) => c.path === '/media/revoke').map((c) => c.body?.['ref'])).toEqual([R2, R3]);
    expect(reouvert.has(RESTANTES), 'nothing left to remember').toBe(false);
    expect(retour.shows("n'ont pas pu être effacées")).toBe(false);
    expect(fil.calls.filter((c) => c.path === '/fulfillment/supplier/effacer'), 'the erase itself was asked once').toHaveLength(1);
    retour.unmount();
  });

  it('when every photograph goes, the device keeps nothing', async () => {
    const appareil = storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: PHOTOS });
    const fil = wire([effacer, porteRevoke, ...autourBoard]);
    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
    await pageFournisseur(screen, COUPE);
    await screen.press('Supprimer définitivement');
    await screen.press('Oui, tout effacer');
    await screen.settle();
    expect(fil.calls.filter((c) => c.path === '/media/revoke').map((c) => c.body?.['ref'])).toEqual([R1, R2, R3]);
    expect(appareil.has(RESTANTES)).toBe(false);
    expect(screen.shows("n'ont pas pu être effacées")).toBe(false);
    screen.unmount();
  });
});
