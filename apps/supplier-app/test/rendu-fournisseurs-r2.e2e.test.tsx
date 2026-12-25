import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { ajouterFournisseur, pageAjout, pageFournisseur, retourListe } from './fournisseurs-nav';
import { miniflareDuDepot } from './bundle-voisin';
import { SOperations } from '../src/operations/screen';

/**
 * ═══ RENDU-RÉEL + THE SEAM — BOUTIK-R2 phase 4a: the supplier pages on the BUILT offer Worker ═══
 *
 * The founder's whole walk through the new « Fournisseurs » pages, every call
 * routed to the built offer Worker in miniflare, and THE BOOK asked after each
 * act — never the screen's word for it:
 *
 *   1. « Ajouter un fournisseur », his name, « Créer cet accès fournisseur »:
 *      the book holds a new number with that name on its card, and he lands on
 *      that number's page under the code.
 *   2. His card on that page: a number too long is refused by the book (said,
 *      nothing stored); a good number is stored under his name.
 *   3. « Couper l'accès » asks; « Oui » cuts: the book marks the cut.
 *   4. « Redonner un code »: the book holds a live code again.
 *   5. « Changer son code » asks; « Oui » gives a new code: the old one is dead
 *      at the book's own door.
 *   6. VERIFIE-VU-1: « Vérifié par vous » stands beside the supplier whose number
 *      is on his list of checked suppliers, and not beside the one whose number
 *      he typed wrong there.
 *
 * Only `fetch` routing and the browser storage are doubled (rendu.tsx). No app
 * code is stubbed. ⚠ WHAT IT MAY NEVER CLAIM: appearance.
 */

const OFFER_BUNDLE = fileURLToPath(new URL('../../../services/offer-service/dist/worker/worker.mjs', import.meta.url));
const compat = (): string => {
  const toml = readFileSync(fileURLToPath(new URL('../../../services/offer-service/wrangler.toml', import.meta.url)), 'utf8');
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(toml);
  if (found === null) throw new Error('offer-service wrangler.toml has no compatibility_date');
  return found[1]!;
};
const Miniflare = miniflareDuDepot();
type Porte = InstanceType<typeof Miniflare>;

const OPS = 'seam-ops-secret-fournisseurs-r2-kk';
const FULFILL = 'seam-fulfillment-write-fournisseurs-r2';
const OPS_SLOT = 'boutik.operateur.cle';
const AWA = 'Awa Ouédraogo';
const ISSA = 'Issa Kaboré';
/** His list of checked suppliers, as a release gives it to the service: the second number typed in small letters. */
const LISTE_VERIFIES = 'F-0001\nf-0002';

let livre!: Porte;
const dirs: string[] = [];
const previous = globalThis.fetch;

/** NOT A FAKE: every call is ROUTED to the real Worker its host names. */
const routee = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = new URL(String(url));
  if (u.host === 'offer.test') return livre.dispatchFetch(`http://offer${u.pathname}${u.search}`, init as never);
  throw new Error(`the console called a host it has no business calling: ${u.host}`);
}) as unknown as typeof globalThis.fetch;

/** THE BOOK, read with his key — what is stored, not what the screen says. */
async function lire<T>(path: string): Promise<T> {
  const res = await livre.dispatchFetch(`http://offer${path}`, { headers: { Authorization: `Bearer ${OPS}` } });
  const text = await res.text();
  expect(res.status, text).toBe(200);
  return JSON.parse(text) as T;
}
type Code = { supplierId: string; revokedAt?: string; verifie: boolean };
const codes = async (): Promise<Code[]> => (await lire<{ codes: Code[] }>('/fulfillment/supplier-codes')).codes;
type Carte = { supplierId: string; name: string; phone: string };
const cartes = async (): Promise<Carte[]> => (await lire<{ contacts: Carte[] }>('/fulfillment/supplier-contacts')).contacts;

/** The book's own door for a supplier code: does this code open it? */
async function ouvre(code: string): Promise<boolean> {
  const res = await livre.dispatchFetch('http://offer/fulfillment/mine', { headers: { Authorization: `Bearer ${code}` } });
  return res.status === 200;
}

const marques = (screen: Screen): number => screen.texts().filter((x) => x === 'Vérifié par vous').length;

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 200 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** The code on screen, read from the card he copies it from. */
const codeAffiche = (screen: Screen): string => {
  const c = screen.texts().find((x) => /^[A-Z0-9][A-Z0-9-]{9,}$/.test(x) && !x.startsWith('F-'));
  expect(c, `no code on screen: ${JSON.stringify(screen.texts())}`).toBeDefined();
  return c!;
};

beforeAll(async () => {
  if (!existsSync(OFFER_BUNDLE)) throw new Error(`no bundle at ${OFFER_BUNDLE} — pretest builds it`);
  const d = mkdtempSync(join(tmpdir(), 'fournisseurs-r2-offre-'));
  dirs.push(d);
  livre = new Miniflare({
    modules: [{ type: 'ESModule', path: 'offer.mjs', contents: readFileSync(OFFER_BUNDLE, 'utf8') }],
    compatibilityDate: compat(),
    durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
    durableObjectsPersist: d,
    // No Shop+ binding: these acts move no order, so nothing is told to the buyer's side.
    bindings: { FULFILLMENT_OPS_SECRET: OPS, FULFILLMENT_WRITE_SECRET: FULFILL, VERIFIED_SUPPLIERS: LISTE_VERIFIES },
  });
}, 120_000);

afterAll(async () => {
  globalThis.fetch = previous;
  await livre?.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

beforeEach(() => {
  wiredEnv(); // offer at http://offer.test
  storage({ [OPS_SLOT]: OPS });
  globalThis.fetch = routee;
});
afterEach(() => {
  globalThis.fetch = previous;
});

describe('the new supplier pages, on the built offer Worker — the book is asked after every act', () => {
  it('admit on the add page, his card refused then stored, cut with a question, a code given back, a new code with a question', async () => {
    expect(await codes(), 'precondition: an empty book').toEqual([]);
    const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await attendre(screen, () => screen.canPress('Ajouter un fournisseur'), 'his list');

    // 1. The add page admits him; the book gives the number.
    await pageAjout(screen);
    await screen.type(AWA, 'Nom du fournisseur');
    await screen.press('Créer cet accès fournisseur');
    await attendre(screen, () => screen.shows('Nouveau code pour F-'), 'the code to hand over');
    const livres = await codes();
    expect(livres, 'ASK THE BOOK: one supplier was admitted').toHaveLength(1);
    const id = livres[0]!.supplierId;
    expect(livres[0]!.revokedAt).toBeUndefined();
    expect(await cartes(), 'ASK THE BOOK: his name is on the card under the number it gave').toEqual([{ supplierId: id, name: AWA, phone: '' }]);
    expect(screen.shows(`Nouveau code pour ${id} · ${AWA}`)).toBe(true);
    const premier = codeAffiche(screen);
    expect(await ouvre(premier), 'ASK THE DOOR: the code on screen opens his page').toBe(true);
    // He landed on HIS page: his card is there, the add form is not.
    expect(screen.canPress('Créer cet accès fournisseur')).toBe(false);
    await attendre(screen, () => screen.canPress('Enregistrer la fiche'), 'his card on his page');
    await screen.press("C'est noté");

    // 2. His card: refused by the book, then stored.
    await screen.type('7'.repeat(33), 'Numéro de téléphone');
    await screen.press('Enregistrer la fiche');
    await attendre(screen, () => screen.shows("La fiche n'a pas été acceptée. Vérifiez le nom et le numéro."), 'the refusal in words');
    expect((await cartes())[0]!.phone, 'ASK THE BOOK: a refused number is not stored').toBe('');
    await screen.type('70 12 34 56', 'Numéro de téléphone');
    await screen.press('Enregistrer la fiche');
    await attendre(screen, () => screen.shows('Fiche enregistrée.'), 'the card saved');
    expect(await cartes(), 'ASK THE BOOK: the number is stored under his name').toEqual([{ supplierId: id, name: AWA, phone: '70 12 34 56' }]);

    // 3. The cut asks first; one tap changes nothing at the book.
    await screen.press("Couper l'accès");
    expect((await codes())[0]!.revokedAt, 'ASK THE BOOK: the first tap only asked').toBeUndefined();
    await screen.press("Oui, couper l'accès");
    await attendre(screen, () => screen.canPress('Redonner un code'), 'the cut page');
    expect((await codes())[0]!.revokedAt, 'ASK THE BOOK: his access is cut').toEqual(expect.any(String));
    // VERIFIE-VU-1 — cut, and still on the list of checked suppliers: the book says so, and so does the page.
    expect((await codes())[0]!.verifie).toBe(true);
    expect(marques(screen)).toBe(1);
    expect(await ouvre(premier), 'ASK THE DOOR: his old code opens nothing now').toBe(false);

    // 4. His way back.
    await screen.press('Redonner un code');
    await attendre(screen, () => screen.shows(`Nouveau code pour ${id} · ${AWA}`), 'the given-back code');
    const second = codeAffiche(screen);
    expect((await codes())[0]!.revokedAt, 'ASK THE BOOK: his access is live again').toBeUndefined();
    expect(await ouvre(second)).toBe(true);
    await screen.press("C'est noté");

    // 5. A new code asks first; « Oui » kills the old one at the door.
    await screen.press('Changer son code');
    expect(await ouvre(second), 'ASK THE DOOR: the first tap only asked').toBe(true);
    await screen.press('Oui, un nouveau code');
    await attendre(screen, () => screen.shows(`Nouveau code pour ${id} · ${AWA}`), 'the new code');
    const troisieme = codeAffiche(screen);
    expect(troisieme).not.toBe(second);
    expect(await ouvre(troisieme), 'ASK THE DOOR: the new code opens his page').toBe(true);
    expect(await ouvre(second), 'ASK THE DOOR: the old code is dead').toBe(false);
    await screen.press("C'est noté");

    // Back on his list, his row says what the book holds.
    await retourListe(screen);
    expect(screen.canPress('Ajouter un fournisseur')).toBe(true);
    expect(screen.shows(AWA)).toBe(true);
    expect(screen.shows('Accès actif')).toBe(true);
    await pageFournisseur(screen, AWA);
    expect(screen.canPress("Couper l'accès")).toBe(true);

    // 6. His list holds the first number as it stands, the second typed wrong:
    //    only the first is marked, so he sees that the second does not count.
    expect(marques(screen), 'the mark on the page of the supplier on his list').toBe(1);
    await retourListe(screen);
    await ajouterFournisseur(screen, ISSA);
    await attendre(screen, () => screen.shows(`Nouveau code pour F-0002 · ${ISSA}`), 'the second supplier admitted');
    expect((await codes()).map((c) => [c.supplierId, c.verifie]), 'ASK THE BOOK: who his list counts').toEqual([['F-0001', true], ['F-0002', false]]);
    await screen.press("C'est noté");
    expect(marques(screen), 'no mark on the page of the number typed wrong').toBe(0);
    await retourListe(screen);
    expect(screen.shows(ISSA)).toBe(true);
    expect(marques(screen), 'one mark on the whole list').toBe(1);
    screen.unmount();
  }, 90_000);
});
