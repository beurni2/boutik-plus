import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SZoneCoursiers } from '../src/coursiers/zone';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — CLE-UNE-SEULE · CLE-SECRETE-1, DRIVEN ═══
 *
 * One device, two tabs, one kept key. A room refused the key it was holding
 * may wipe that key only while it is still the one kept: another tab may have
 * kept a newer one since, and wiping it would lock him out with a key that
 * works. The newer key is taken up and the room reads again with it. The key
 * he asks to forget is forgotten, whatever another tab did. And the box he
 * types a key into keeps it exactly as typed, and the browser never offers it
 * back from its form memory.
 *
 * Only `globalThis.fetch` and the browser storage are doubled; « another tab »
 * is that same storage written behind this one's back, as a browser does.
 * Bound: nothing here claims how anything LOOKS — the key box is asked for the
 * props the app hands the browser, never for a size or a colour.
 */

const CLE_SLOT = 'boutik.coursiers.cle';
const CODE_SLOT = 'boutik.fournisseur.code';

const RIDER = {
  riderId: 'rider-awa',
  displayName: 'Awa',
  phoneAlias: 'alias-awa',
  certified: true,
  privacyAck: { ackAt: '2026-09-27T07:00:00.000Z', noticeVersion: 'privacy-notice.v1' },
  shift: { status: 'on_shift', startedAt: '2026-09-27T07:00:05.000Z', confirmedBy: 'server' },
  assignable: true,
};

/** Séra's desk doors, open only to the keys in `acceptees`: any other key is
 *  answered 401, as the door answers a key it does not hold. */
function desk(acceptees: Set<string>): Route {
  return (path, _b, _s, headers) => {
    if (!path.startsWith('/ops/')) return null;
    if (!acceptees.has((headers['authorization'] ?? '').replace(/^Bearer /, ''))) {
      return { status: 401, json: { error: 'unauthorized' } };
    }
    if (path === '/ops/riders') return { status: 200, json: { ok: true, riders: [RIDER] } as never };
    if (path === '/ops/rider-codes') return { status: 200, json: { ok: true, codes: [] } as never };
    if (path === '/ops/riders/exclusions') return { status: 200, json: { ok: true, exclusions: [] } as never };
    if (path === '/ops/board') {
      return {
        status: 200,
        json: { ok: true, board: { queued: [], riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {} } } as never,
      };
    }
    return null;
  };
}

/** « Restrictions » loads its part when he opens it: wait as he would, a little at a time. */
async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** The props the app hands the browser for the box labelled `label`. */
function boite(screen: Screen, label: string): Record<string, unknown> {
  const champs = screen.tree.root.findAll(
    (n) => (n.type as unknown) === 'TextInput' && n.props['accessibilityLabel'] === label,
  );
  expect(champs, `no box labelled « ${label} »`).toHaveLength(1);
  return champs[0]!.props as Record<string, unknown>;
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
});
afterEach(() => {
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('CLE-UNE-SEULE — the Séra key: a refusal never wipes a newer key another tab kept', () => {
  it('key A is refused after key B was typed in another tab: B stays kept, the desk reads again with B and works', async () => {
    const appareil = storage({ [CLE_SLOT]: 'cle-A' });
    const acceptees = new Set(['cle-A']);
    const w = wire([desk(acceptees)]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await screen.press('Coursiers');
    expect(screen.shows('Awa'), `the desk did not open on key A. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    // Another tab: he types key B there, and Séra holds B, no longer A.
    appareil.set(CLE_SLOT, 'cle-B');
    acceptees.delete('cle-A');
    acceptees.add('cle-B');
    const avant = w.calls.length;
    // This tab still holds A: the next door it knocks on refuses it.
    await screen.press('Restrictions');
    await attendre(screen, () => w.calls.slice(avant).some((c) => c.path === '/ops/riders/exclusions'), 'the Restrictions read on key A');
    await attendre(screen, () => w.calls.slice(avant).some((c) => c.path === '/ops/riders') || !appareil.has(CLE_SLOT), 'the answer to the refusal');

    expect(appareil.get(CLE_SLOT), 'the refusal of A wiped the newer key B').toBe('cle-B');
    expect(screen.shows(t('coursiers.cle_placeholder')), 'he was sent to the key door while a good key is kept').toBe(false);
    const relus = w.calls.slice(avant).filter((c) => c.path === '/ops/riders');
    expect(relus.map((c) => c.headers['authorization']), 'the desk did not read again with the kept key').toContain('Bearer cle-B');
    await screen.press('Coursiers');
    expect(screen.shows('Awa'), `the desk does not work with B. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('the key refused IS the kept one: it is wiped, and the key door asks for his key', async () => {
    const appareil = storage({ [CLE_SLOT]: 'cle-A' });
    wire([desk(new Set())]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    await screen.settle();
    expect(appareil.has(CLE_SLOT), 'a refused key stayed kept').toBe(false);
    expect(screen.shows(t('coursiers.cle_placeholder')), `no key door. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('« Oublier la clé sur cet appareil » forgets the key, even when another tab kept a newer one', async () => {
    const appareil = storage({ [CLE_SLOT]: 'cle-A' });
    wire([desk(new Set(['cle-A', 'cle-B']))]);
    const screen = await mountEcran(<SZoneCoursiers />);
    await screen.settle();
    appareil.set(CLE_SLOT, 'cle-B');
    await screen.press(t('console.oublier_cle'));
    await screen.settle();
    expect(appareil.has(CLE_SLOT), 'he asked to forget the key and it is still kept').toBe(false);
    expect(screen.shows(t('coursiers.cle_placeholder')), `no key door. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});

describe('CLE-SECRETE-1 — the Séra key box keeps the key as typed and out of the form memory', () => {
  it('the box asks the browser for no capital, no correction, no spelling check and no remembered value', async () => {
    storage({});
    wire([desk(new Set())]);
    const screen = await mountEcran(<SZoneCoursiers />);
    const props = boite(screen, t('coursiers.cle_placeholder'));
    expect(props['autoCapitalize']).toBe('none');
    expect(props['autoCorrect']).toBe(false);
    expect(props['spellCheck']).toBe(false);
    expect(props['autoComplete']).toBe('off');
    screen.unmount();
  });
});

describe('CLE-UNE-SEULE — the supplier page: a refused code never wipes a newer code another tab kept', () => {
  /** His list doors, open only to the codes in `acceptes`. */
  function livre(acceptes: Set<string>): Route[] {
    const garde = (headers: Record<string, string>) =>
      acceptes.has((headers['authorization'] ?? '').replace(/^Bearer /, ''))
        ? null
        : { status: 401, json: { ok: false, reason: 'unauthorized' } };
    return [
      (path, _b, _s, headers) => (path === '/fulfillment/mine' ? garde(headers) ?? { status: 200, json: { ok: true, orders: [] } } : null),
      (path, _b, _s, headers) => (path === '/offers/mine' ? garde(headers) ?? { status: 200, json: { items: [] } } : null),
    ];
  }

  it('code A is refused, code B was kept in another tab meanwhile: « Entrer le code à nouveau » leaves B kept', async () => {
    const appareil = storage({ [CODE_SLOT]: 'FOURN-A' });
    wire(livre(new Set(['FOURN-B'])));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.settle();
    expect(screen.shows(t('fournisseur.code_refuse')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    appareil.set(CODE_SLOT, 'FOURN-B');
    await screen.press(t('fournisseur.code_ressaisir'));
    expect(appareil.get(CODE_SLOT), 'the refusal of A wiped the newer code B').toBe('FOURN-B');
    expect(screen.shows(t('fournisseur.porte_titre')), 'he is not at the code door').toBe(true);
    screen.unmount();
  });

  // The same button stands on his products and on his orders, each read on
  // its own: each must leave a newer code another tab kept.
  for (const [onglet, ou] of [['fournisseur.nav_produits', 'his products'], ['fournisseur.onglet_commandes', 'his orders']] as const) {
    it(`on ${ou}: code A is refused, code B was kept in another tab meanwhile: « Entrer le code à nouveau » there leaves B kept`, async () => {
      const appareil = storage({ [CODE_SLOT]: 'FOURN-A' });
      wire(livre(new Set(['FOURN-B'])));
      const screen = await mountEcran(<FournisseurApp />);
      await screen.settle();
      await screen.press(t(onglet));
      await screen.settle();
      expect(screen.shows(t('fournisseur.code_refuse')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);

      appareil.set(CODE_SLOT, 'FOURN-B');
      await screen.press(t('fournisseur.code_ressaisir'));
      expect(appareil.get(CODE_SLOT), 'the refusal of A wiped the newer code B').toBe('FOURN-B');
      expect(screen.shows(t('fournisseur.porte_titre')), 'he is not at the code door').toBe(true);
      screen.unmount();
    });
  }

  it('the code refused IS the kept one: « Entrer le code à nouveau » wipes it and opens the door', async () => {
    const appareil = storage({ [CODE_SLOT]: 'FOURN-A' });
    wire(livre(new Set()));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.settle();
    await screen.press(t('fournisseur.code_ressaisir'));
    expect(appareil.has(CODE_SLOT), 'a refused code stayed kept').toBe(false);
    expect(screen.shows(t('fournisseur.porte_titre'))).toBe(true);
    screen.unmount();
  });
});
