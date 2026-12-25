import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SOperations } from '../src/operations/screen';
import { pageFournisseur, retourListe } from './fournisseurs-nav';

/**
 * ═══ RENDU-RÉEL — VERIFIE-VU-1: his console says which suppliers he has checked ═══
 *
 * He writes their numbers in a list on GitHub, and a release gives it to the
 * order service. No screen said what the service had read: a number typed wrong
 * vouched for somebody else, or for nobody, without a word. « Vérifié par vous »
 * now stands beside each supplier the service counts as checked, in his list and
 * on their page. The service decides; the screen repeats it, and claims nothing
 * the service did not say.
 *
 * CONTRACT-CERTIFIED to the book (`une-commande-a-la-fois.e2e.test.ts` and
 * `rendu-fournisseurs-r2.e2e.test.tsx` prove it on the real service): each row
 * of `GET /fulfillment/supplier-codes` carries `verifie`, true or false.
 * Appearance is NOT claimed here.
 */

const OPS = 'cle-ops-verifie';
const MARQUE = 'Vérifié par vous';
const T = '2026-12-20T09:00:00.000Z';

const ligne = (supplierId: string, plus: Record<string, unknown>) => ({ supplierId, mintedAt: T, revelable: true, commandesOuvertes: 0, ...plus });
const NOMS: Record<string, string> = { 'F-0001': 'Awa Ouédraogo', 'F-0002': 'Issa Kaboré', 'F-0003': 'Fatou Zongo', 'F-0004': 'Salif Compaoré' };

function livre(codes: () => readonly { supplierId: string }[]): Route {
  return (path) => {
    if (path === '/fulfillment/supplier-codes') return { status: 200, json: { ok: true, codes: codes() } };
    if (path === '/fulfillment/orders') return { status: 200, json: { ok: true, orders: [] } };
    if (path === '/fulfillment/supplier-contacts') {
      return { status: 200, json: { ok: true, contacts: codes().map((c) => ({ supplierId: c.supplierId, name: NOMS[c.supplierId], phone: '' })) } };
    }
    return null;
  };
}
async function ouvrir(): Promise<Screen> {
  const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
  await screen.settle();
  return screen;
}
const marques = (screen: Screen): number => screen.texts().filter((x) => x === MARQUE).length;
/** The texts from this supplier's name to the next one's: his row. */
const rangee = (screen: Screen, nom: string): readonly string[] => {
  const textes = screen.texts();
  const debut = textes.indexOf(nom);
  expect(debut, `« ${nom} » is not on the list: ${JSON.stringify(textes)}`).toBeGreaterThanOrEqual(0);
  const suite = textes.slice(debut + 1).findIndex((x) => Object.values(NOMS).includes(x));
  return suite === -1 ? textes.slice(debut) : textes.slice(debut, debut + 1 + suite);
};

beforeEach(() => {
  wiredEnv();
  storage({ 'boutik.operateur.cle': OPS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Vérifié par vous », beside each supplier the service counts as checked', () => {
  it('on their row and on their page, and on nobody else’s', async () => {
    wire([livre(() => [ligne('F-0001', { verifie: true }), ligne('F-0002', { verifie: false })])]);
    const screen = await ouvrir();
    expect(rangee(screen, 'Awa Ouédraogo')).toContain(MARQUE);
    expect(rangee(screen, 'Issa Kaboré')).not.toContain(MARQUE);

    await pageFournisseur(screen, 'Awa Ouédraogo');
    expect(marques(screen), JSON.stringify(screen.texts())).toBe(1);
    await retourListe(screen);
    await pageFournisseur(screen, 'Issa Kaboré');
    expect(marques(screen), JSON.stringify(screen.texts())).toBe(0);
    screen.unmount();
  });

  it('a supplier whose access he cut keeps the mark: their number is on his list until he changes it', async () => {
    wire([livre(() => [ligne('F-0001', { verifie: true, revokedAt: T })])]);
    const screen = await ouvrir();
    const sienne = rangee(screen, 'Awa Ouédraogo');
    expect(sienne).toContain('Accès coupé');
    expect(sienne).toContain(MARQUE);
    await pageFournisseur(screen, 'Awa Ouédraogo');
    expect(screen.canPress('Redonner un code'), 'the page of a cut supplier').toBe(true);
    expect(marques(screen), JSON.stringify(screen.texts())).toBe(1);
    screen.unmount();
  });

  it('a service that does not say it, or says it badly, marks nobody', async () => {
    wire([livre(() => [ligne('F-0001', {}), ligne('F-0002', { verifie: 'oui' }), ligne('F-0003', { verifie: 1 }), ligne('F-0004', { verifie: null })])]);
    const screen = await ouvrir();
    expect(rangee(screen, 'Salif Compaoré')).toContain('Accès actif');
    expect(marques(screen)).toBe(0);
    screen.unmount();
  });

  it('the list he reads after a release is the one that counts: the mark follows it', async () => {
    let codes = [ligne('F-0001', { verifie: false }), ligne('F-0002', { verifie: true })];
    wire([livre(() => codes)]);
    const screen = await ouvrir();
    expect(rangee(screen, 'Issa Kaboré')).toContain(MARQUE);
    codes = [ligne('F-0001', { verifie: true }), ligne('F-0002', { verifie: false })];
    await screen.press('Actualiser la liste');
    await screen.settle();
    expect(rangee(screen, 'Awa Ouédraogo')).toContain(MARQUE);
    expect(rangee(screen, 'Issa Kaboré')).not.toContain(MARQUE);
    screen.unmount();
  });
});
