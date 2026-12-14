import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { pageAjout, pageFournisseur } from './fournisseurs-nav';
import { SOperations } from '../src/operations/screen';

/**
 * ═══ RENDU-RÉEL — he types a NAME; Boutik+ gives the number ═══
 *
 * Founder choice (batch 21): the field takes the supplier's name, the console
 * trims the spaces at either end and sends exactly `{nom, commandId}` — never a
 * number he typed, however much it looks like one — and the number on the new code is
 * the one the book answered. A blank name sends nothing. Any refusal of an
 * admission stays « La création n'est pas passée ».
 *
 * The number still travels to Séra, and the canon allows only letters without
 * accents, digits and dashes: « Redonner un code » checks the STORED number
 * before anything is sent, and a shape refusal the book itself answers is read
 * as the same refusal.
 *
 * CONTRACT-CERTIFIED to the changed door (`services/offer-service`,
 * `test/numero-donne.e2e.test.ts` and `test/numero-fournisseur.e2e.test.ts`
 * prove it on real workerd, with `test/admission-une-fois.e2e.test.ts` for the
 * command id): ops key first (401), exactly `{nom, commandId}` or `{supplierId}`
 * (`malformed`); `{nom}` trimmed, 1–120 characters, answers the next number;
 * `{supplierId}` is judged on the canon shape as sent (`supplier_ref_shape`),
 * then must be a number the book gave (404 `inconnu`). Appearance is NOT
 * claimed here.
 */

const OPS = 'cle-ops-numero';
const OPS_SLOT = 'boutik.operateur.cle';
const CHAMP = 'Nom du fournisseur';
const AIDE = 'Ce nom reste ici, pour vous. Boutik+ lui donne un numéro, comme F-0013.';
const REFUS = 'Ce numéro ne convient pas : seulement des lettres sans accent, des chiffres et des tirets, sans espace.';
const ECHEC = "La création n'est pas passée. Réessayez.";
const CREER = 'Créer cet accès fournisseur';
const FORME = /^[A-Za-z0-9-]{1,256}$/;

/** The number the fake book gives at the next admission. */
const DONNE = 'F-0007';

/**
 * The mint door as the book now answers it. `force` scripts an answer for one
 * name or one number; `connus` are the numbers the book gave (a cut one included).
 */
function porteCode(force: Record<string, { status: number; json: Record<string, unknown> }> = {}, connus: readonly string[] = []): Route {
  return (path, body, _s, headers) => {
    if (path !== '/fulfillment/supplier-code') return null;
    if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
    // The door's two bodies: exactly {nom, commandId} (an admission) or exactly {supplierId}.
    const cles = Object.keys(body ?? {}).sort().join(',');
    if (cles !== 'commandId,nom' && cles !== 'supplierId') return { status: 400, json: { ok: false, reason: 'malformed' } };
    const nom = body?.['nom'];
    if (nom !== undefined) {
      if (typeof nom !== 'string' || nom.trim() === '' || nom.trim().length > 120) return { status: 400, json: { ok: false, reason: 'malformed' } };
      if (typeof body?.['commandId'] !== 'string' || body['commandId'] === '') return { status: 400, json: { ok: false, reason: 'malformed' } };
      if (force[nom] !== undefined) return force[nom]!;
      return { status: 200, json: { ok: true, supplierId: DONNE, code: 'BTK-1234-5678', mintedAt: '2026-12-06T08:00:00.000Z' } };
    }
    const id = body?.['supplierId'];
    if (typeof id !== 'string' || id === '') return { status: 400, json: { ok: false, reason: 'malformed' } };
    if (!FORME.test(id)) return { status: 400, json: { ok: false, reason: 'supplier_ref_shape' } };
    if (force[id] !== undefined) return force[id]!;
    if (!connus.includes(id)) return { status: 404, json: { ok: false, reason: 'inconnu' } };
    return { status: 200, json: { ok: true, supplierId: id, code: 'BTK-1234-5678', mintedAt: '2026-12-06T08:00:00.000Z' } };
  };
}

const autourBoard = (codes: Record<string, unknown>[]): Route[] => [
  (path) => (path === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes } } : null),
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
  (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
];
const coupe = (supplierId: string) => ({ supplierId, mintedAt: '2026-07-02T08:00:00.000Z', revelable: true, revokedAt: '2026-08-11T15:00:00.000Z' });

const monter = () => mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onIncidents={() => {}} onVoirCommande={() => {}} />);
/** Phase 4a — admitting is its own page, « Ajouter un fournisseur ». */
const monterAjout = async () => {
  const screen = await monter();
  await pageAjout(screen);
  return screen;
};

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Créer cet accès fournisseur » — he types a name, and the number is the one Boutik+ gives', () => {
  it('« F 0012 » typed in the name field is a name: it goes out as {nom, commandId}, never as a number, and the card names the number the book gave', async () => {
    const w = wire([porteCode(), ...autourBoard([])]);
    const screen = await monterAjout();
    expect(screen.shows(AIDE), 'the field says Boutik+ gives the number').toBe(true);
    await screen.type('F 0012', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    const envois = w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST');
    expect(envois).toHaveLength(1);
    expect(envois[0]!.body, 'a number he typed never reaches the door as a number').toEqual({ nom: 'F 0012', commandId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) });
    expect(screen.shows(`Nouveau code pour ${DONNE}`), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(REFUS)).toBe(false);
    expect(screen.shows(ECHEC)).toBe(false);
    screen.unmount();
  });

  it('«  Awa Ouédraogo  »: the spaces at either end are dropped, exactly {nom, commandId} goes out, and the code card shows', async () => {
    const w = wire([porteCode(), ...autourBoard([])]);
    const screen = await monterAjout();
    await screen.type('  Awa Ouédraogo  ', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    const envois = w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST');
    expect(envois).toHaveLength(1);
    expect(envois[0]!.body).toEqual({ nom: 'Awa Ouédraogo', commandId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) });
    expect(screen.shows('BTK-1234-5678'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(REFUS)).toBe(false);
    screen.unmount();
  });

  it('a blank name sends NOTHING, and « Créer cet accès fournisseur » stays his', async () => {
    const w = wire([porteCode(), ...autourBoard([])]);
    const screen = await monterAjout();
    await screen.type('   ', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier-code'), 'a blank name was sent').toHaveLength(0);
    expect(screen.shows(ECHEC)).toBe(false);
    expect(screen.canPress(CREER), 'the way on is still there').toBe(true);
    screen.unmount();
  });

  it('a refusal of the admission stays « La création n’est pas passée », and « Créer cet accès fournisseur » stays his', async () => {
    wire([porteCode({ 'Fatou Sawadogo': { status: 400, json: { ok: false, reason: 'malformed' } } }), ...autourBoard([])]);
    const screen = await monterAjout();
    await screen.type('Fatou Sawadogo', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    expect(screen.shows(ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(REFUS)).toBe(false);
    expect(screen.canPress(CREER)).toBe(true);
    screen.unmount();
  });
});

/** The one supplier on the list, by the title his row wears (his number when he has no card). */
const seul = (screen: Screen): string => {
  const i = screen.texts().indexOf('Accès coupé');
  return screen.texts()[i - 1] ?? '';
};

describe('« Redonner un code » checks the stored number the same way', () => {
  it('a cut supplier whose number does not fit: the refusal is said and nothing is sent', async () => {
    const w = wire([porteCode(), ...autourBoard([coupe('Awa Couture')])]);
    const screen = await monter();
    await pageFournisseur(screen, seul(screen));
    await screen.press('Redonner un code');
    await screen.settle();
    expect(screen.shows(REFUS), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier-code')).toHaveLength(0);
    screen.unmount();
  });

  it('a cut supplier whose number fits gets his code back', async () => {
    const w = wire([porteCode({}, ['supplier-coupe-002']), ...autourBoard([coupe('supplier-coupe-002')])]);
    const screen = await monter();
    await pageFournisseur(screen, seul(screen));
    await screen.press('Redonner un code');
    await screen.settle();
    const envois = w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST');
    expect(envois).toHaveLength(1);
    expect(envois[0]!.body).toEqual({ supplierId: 'supplier-coupe-002' });
    expect(screen.shows('BTK-1234-5678'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('a shape refusal the BOOK answers is said as the same refusal; any other 400 stays « La création n’est pas passée »', async () => {
    // A stored id the book's own shape refuses (a space): the stand-in answers as the book does.
    wire([porteCode({}, ['F 0013']), ...autourBoard([coupe('F 0013')])]);
    const screen = await monter();
    await pageFournisseur(screen, seul(screen));
    await screen.press('Redonner un code');
    await screen.settle();
    expect(screen.shows(REFUS), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC)).toBe(false);
    screen.unmount();

    wire([
      porteCode({ 'F-0014': { status: 400, json: { ok: false, reason: 'malformed' } } }, ['F-0014']),
      ...autourBoard([coupe('F-0014')]),
    ]);
    const autre = await monter();
    await pageFournisseur(autre, seul(autre));
    await autre.press('Redonner un code');
    await autre.settle();
    expect(autre.shows(ECHEC), `on screen: ${JSON.stringify(autre.texts())}`).toBe(true);
    expect(autre.shows(REFUS)).toBe(false);
    expect(autre.canPress('Redonner un code')).toBe(true);
    autre.unmount();
  });
});
