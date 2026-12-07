import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SOperations } from '../src/operations/screen';

/**
 * ═══ RENDU-RÉEL — the supplier number he types has the canon's shape ═══
 *
 * The number travels to Séra, and the canon allows only letters without
 * accents, digits and dashes. The console trims the spaces at either end of
 * what he typed, then checks it: a number that does not fit is refused on his
 * screen in words, and NOTHING is sent. « Redonner un code » checks the stored
 * number the same way. A refusal the book itself answers is read as the same
 * refusal; every other failure stays « La création n'est pas passée ».
 *
 * CONTRACT-CERTIFIED to the changed door (`services/offer-service`,
 * `test/numero-fournisseur.e2e.test.ts` proves it on real workerd): ops key
 * first (401), the exact-key body (`malformed`), then the canon shape as sent
 * (`supplier_ref_shape`), then the code. Appearance is NOT claimed here.
 */

const OPS = 'cle-ops-numero';
const OPS_SLOT = 'boutik.operateur.cle';
const CHAMP = 'Numéro du fournisseur';
const AIDE = 'Lettres, chiffres et tirets, sans espace. Exemple : F-0012';
const REFUS = 'Ce numéro ne convient pas : seulement des lettres sans accent, des chiffres et des tirets, sans espace.';
const ECHEC = "La création n'est pas passée. Réessayez.";
const CREER = 'Créer le code';
const FORME = /^[A-Za-z0-9-]{1,256}$/;

/** The mint door as the book now answers it. `force` scripts an answer for one number. */
function porteCode(force: Record<string, { status: number; json: Record<string, unknown> }> = {}): Route {
  return (path, body, _s, headers) => {
    if (path !== '/fulfillment/supplier-code') return null;
    if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
    const id = body?.['supplierId'];
    if (typeof id !== 'string' || id === '' || Object.keys(body ?? {}).length !== 1) return { status: 400, json: { ok: false, reason: 'malformed' } };
    if (force[id] !== undefined) return force[id]!;
    if (!FORME.test(id)) return { status: 400, json: { ok: false, reason: 'supplier_ref_shape' } };
    return { status: 200, json: { ok: true, supplierId: id, code: 'BTK-1234-5678', mintedAt: '2026-12-06T08:00:00.000Z' } };
  };
}

const autourBoard = (codes: Record<string, unknown>[]): Route[] => [
  (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes } } : null),
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
];
const coupe = (supplierId: string) => ({ supplierId, mintedAt: '2026-07-02T08:00:00.000Z', revelable: true, revokedAt: '2026-08-11T15:00:00.000Z' });

const monter = () => mountEcran(<SOperations opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} />);

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Créer le code » — the supplier number is checked before anything is sent', () => {
  it('« F 0012 »: the refusal is said, NOTHING goes to the door, and « Créer le code » stays his', async () => {
    const w = wire([porteCode(), ...autourBoard([])]);
    const screen = await monter();
    expect(screen.shows(AIDE), 'the field says what a number may hold').toBe(true);
    await screen.type('F 0012', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    expect(screen.shows(REFUS), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier-code'), 'a number that does not fit was sent').toHaveLength(0);
    expect(screen.shows(ECHEC)).toBe(false);
    expect(screen.canPress(CREER), 'the way on is still there').toBe(true);
    screen.unmount();
  });

  it('«  F-0012  »: the spaces at either end are dropped, « F-0012 » goes out, and the code card shows', async () => {
    const w = wire([porteCode(), ...autourBoard([])]);
    const screen = await monter();
    await screen.type('  F-0012  ', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    const envois = w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST');
    expect(envois).toHaveLength(1);
    expect(envois[0]!.body).toEqual({ supplierId: 'F-0012' });
    expect(screen.shows('BTK-1234-5678'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(REFUS)).toBe(false);
    screen.unmount();
  });

  it('a refusal the BOOK answers is said as the same refusal; any other 400 stays « La création n’est pas passée »', async () => {
    wire([
      porteCode({
        'F-0013': { status: 400, json: { ok: false, reason: 'supplier_ref_shape' } },
        'F-0014': { status: 400, json: { ok: false, reason: 'malformed' } },
      }),
      ...autourBoard([]),
    ]);
    const screen = await monter();
    await screen.type('F-0013', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    expect(screen.shows(REFUS), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC)).toBe(false);

    await screen.type('F-0014', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    expect(screen.shows(ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(REFUS)).toBe(false);
    expect(screen.canPress(CREER)).toBe(true);
    screen.unmount();
  });
});

describe('« Redonner un code » checks the stored number the same way', () => {
  it('a cut supplier whose number does not fit: the refusal is said and nothing is sent', async () => {
    const w = wire([porteCode(), ...autourBoard([coupe('Awa Couture')])]);
    const screen = await monter();
    await screen.press('Redonner un code');
    await screen.settle();
    expect(screen.shows(REFUS), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier-code')).toHaveLength(0);
    screen.unmount();
  });

  it('a cut supplier whose number fits gets his code back', async () => {
    const w = wire([porteCode(), ...autourBoard([coupe('supplier-coupe-002')])]);
    const screen = await monter();
    await screen.press('Redonner un code');
    await screen.settle();
    const envois = w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST');
    expect(envois).toHaveLength(1);
    expect(envois[0]!.body).toEqual({ supplierId: 'supplier-coupe-002' });
    expect(screen.shows('BTK-1234-5678'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});
