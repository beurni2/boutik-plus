import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { pageAjout, retourListe } from './fournisseurs-nav';
import { SOperations } from '../src/operations/screen';

/**
 * ═══ RENDU-RÉEL — ONE ADMISSION PER TAP, EVEN WHEN THE ANSWER IS LOST ═══
 *
 * « Créer cet accès fournisseur » (phase 4a: on its own page, « Ajouter un
 * fournisseur ») admits a supplier by name and the book gives the number.
 * When the request reaches the book but its answer never comes back, the
 * console reads his list again (REPONSE-PERDUE): she is on it, and that is
 * said. When the list cannot be read either, a retry must be the SAME
 * admission, not a second supplier with a second number for one person. So
 * each admission carries a command id, kept until the book answers
 * definitely — for the SAME name only (ACTE-NOUVEAU): the book replays a
 * repeated command as its first admission, name and all, so a name he edited
 * sent under it would be kept as the first name while the page said the
 * second. An edited name is a new admission with a new id; so is any
 * admission after a definite answer.
 *
 * The book's door is doubled as the changed door answers (proven on real
 * workerd by `services/offer-service/test/admission-une-fois.e2e.test.ts`):
 * `{nom, commandId}` admits once per command id and answers the same number,
 * code and held name again for a repeat; a repeat whose code was cut since is
 * refused 409 `admission_changee`; `{nom}` alone still admits; a command id
 * that is not a non-empty string is refused `malformed`. Only `fetch` and the
 * browser storage are doubled; no app code is stubbed.
 *
 * ⚠ WHAT IT MAY NEVER CLAIM: appearance.
 */

const OPS = 'cle-ops-admission';
const OPS_SLOT = 'boutik.operateur.cle';
const CHAMP = 'Nom du fournisseur';
const CREER = 'Créer cet accès fournisseur';
const ECHEC = "La création n'est pas passée. Réessayez.";
const VU = "C'est noté";
const PASSE = "Pas de réponse, mais c'est bien passé.";
const INCONNU = "Pas de réponse, et la console n'a pas pu relire. On ne sait pas si c'est passé : attendez la prochaine lecture avant de réessayer.";

/** The book: one supplier per command id, numbers given in order from F-0007. */
function livre() {
  const parCommande = new Map<string, { supplierId: string; code: string; nom: string }>();
  const admis: { nom: string; supplierId: string }[] = [];
  /** Numbers whose code was cut since their admission. */
  const coupes = new Set<string>();
  const donner = (nom: string) => {
    const n = admis.length + 7;
    const r = { supplierId: `F-${String(n).padStart(4, '0')}`, code: `BTK-0000-000${n}`, nom };
    admis.push({ nom, supplierId: r.supplierId });
    return r;
  };
  const route: Route = (path, body, _s, headers) => {
    if (path !== '/fulfillment/supplier-code') return null;
    if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
    const cles = Object.keys(body ?? {});
    const nom = body?.['nom'];
    const commandId = body?.['commandId'];
    if (
      typeof nom !== 'string' || nom.trim() === '' || nom.trim().length > 120 ||
      !cles.every((k) => k === 'nom' || k === 'commandId') ||
      (commandId !== undefined && (typeof commandId !== 'string' || commandId === ''))
    ) {
      return { status: 400, json: { ok: false, reason: 'malformed' } };
    }
    let r = typeof commandId === 'string' ? parCommande.get(commandId) : undefined;
    if (r !== undefined && coupes.has(r.supplierId)) return { status: 409, json: { ok: false, reason: 'admission_changee' } };
    if (r === undefined) {
      r = donner(nom.trim());
      if (typeof commandId === 'string') parCommande.set(commandId, r);
    }
    return { status: 200, json: { ok: true, supplierId: r.supplierId, code: r.code, mintedAt: '2026-12-08T08:00:00.000Z', nom: r.nom } };
  };
  return { admis, coupes, route };
}

/** The rest of his board, read from the same book: each admitted number with its card. `panne.liste`: his list cannot be read. */
const autourBoard = (b: ReturnType<typeof livre>, panne = { liste: false }): Route[] => [
  (path) =>
    path === '/fulfillment/supplier-codes'
      ? panne.liste
        ? { status: 503, json: { ok: false } }
        : { status: 200, json: { ok: true, codes: b.admis.map((a) => ({ supplierId: a.supplierId, mintedAt: '2026-12-08T08:00:00.000Z', revelable: true })) } }
      : null,
  (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
  (path) =>
    path === '/fulfillment/supplier-contacts'
      ? { status: 200, json: { ok: true, contacts: b.admis.map((a) => ({ supplierId: a.supplierId, name: a.nom, phone: '' })) } }
      : null,
];

/** The book records the admission, then the answer is lost on the way back — for the next `n` admissions. */
function perdreReponses(n: { restant: number }): void {
  const vrai = (globalThis as { fetch: (u: string, i?: RequestInit) => Promise<Response> }).fetch;
  (globalThis as { fetch: unknown }).fetch = async (u: string, i?: RequestInit): Promise<Response> => {
    const r = await vrai(u, i);
    if (new URL(u, 'http://x').pathname === '/fulfillment/supplier-code' && i?.method === 'POST' && n.restant > 0) {
      n.restant -= 1;
      throw new TypeError('Network request failed');
    }
    return r;
  };
}

/** Phase 4a — admitting a supplier is its own page: « Ajouter un fournisseur » first. */
const monter = async () => {
  const screen = await mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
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

describe('« Créer cet accès fournisseur » admits once, however many times the answer is lost', () => {
  it('the admission carries a command id; its answer lost, his list read again holds her: said on her page, ONE supplier, one send', async () => {
    const b = livre();
    const w = wire([b.route, ...autourBoard(b)]);
    perdreReponses({ restant: 1 });
    const screen = await monter();
    await screen.type('Awa Ouédraogo', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    expect(screen.shows(PASSE), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(ECHEC)).toBe(false);
    const envois = w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST').map((c) => c.body);
    expect({
      idPorte: typeof envois[0]?.['commandId'] === 'string' && envois[0]?.['commandId'] !== '',
      envois: envois.length,
      livre: b.admis,
    }, 'ASK THE BOOK: one person, one supplier').toEqual({
      idPorte: true,
      envois: 1,
      livre: [{ nom: 'Awa Ouédraogo', supplierId: 'F-0007' }],
    });
    expect(screen.texts(), `on screen: ${JSON.stringify(screen.texts())}`).toEqual(expect.arrayContaining(['Awa Ouédraogo', 'F-0007']));
    screen.unmount();
  });

  it('its answer lost and his list unreadable too: « Réessayez » sends the SAME id and name, and the book holds ONE supplier', async () => {
    const b = livre();
    const panne = { liste: false };
    const w = wire([b.route, ...autourBoard(b, panne)]);
    perdreReponses({ restant: 1 });
    const screen = await monter();
    await screen.type('Awa Ouédraogo', CHAMP);
    panne.liste = true;
    await screen.press(CREER);
    await screen.settle();
    expect(screen.shows(INCONNU), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    panne.liste = false;

    await screen.press(CREER);
    await screen.settle();
    const envois = w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST').map((c) => c.body);
    expect(envois).toHaveLength(2);
    const id = envois[0]?.['commandId'];
    // One look at all three, so a red shows what the book was left holding.
    expect({
      idPorte: typeof id === 'string' && id !== '',
      relance: envois[1],
      livre: b.admis,
    }, 'ASK THE BOOK: one person, one supplier — the retry is the same admission').toEqual({
      idPorte: true,
      relance: { nom: 'Awa Ouédraogo', commandId: id },
      livre: [{ nom: 'Awa Ouédraogo', supplierId: 'F-0007' }],
    });
    expect(screen.shows('Nouveau code pour F-0007'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('after a success, the next admission is a new command', async () => {
    const b = livre();
    const w = wire([b.route, ...autourBoard(b)]);
    const screen = await monter();
    await screen.type('Awa Ouédraogo', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    await screen.press(VU);
    // Admitted, he stands on her page: back to the list, then a new admission.
    await retourListe(screen);
    await pageAjout(screen);
    await screen.type('Fatou Sawadogo', CHAMP);
    await screen.press(CREER);
    await screen.settle();

    const ids = w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST').map((c) => c.body?.['commandId']);
    expect(ids).toHaveLength(2);
    expect(ids.every((x) => typeof x === 'string' && x !== ''), `an admission carried no command id: ${JSON.stringify(ids)}`).toBe(true);
    expect(ids[1], 'a new admission reused the last one\'s command id').not.toBe(ids[0]);
    expect(b.admis.map((a) => a.supplierId)).toEqual(['F-0007', 'F-0008']);
    screen.unmount();
  });

  it('a lost answer, then a name edit, then the retry: a NEW command — the book keeps each name as it was sent, and the page says what it answered', async () => {
    const b = livre();
    const panne = { liste: false };
    const w = wire([b.route, ...autourBoard(b, panne)]);
    perdreReponses({ restant: 1 });
    const screen = await monter();
    await screen.type('Awa Ouédraogo', CHAMP);
    panne.liste = true;
    await screen.press(CREER);
    await screen.settle();
    expect(screen.shows(INCONNU), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    panne.liste = false;

    await screen.type('Awa Ouedraogo', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    const envois = w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST').map((c) => c.body);
    const id = envois[0]?.['commandId'];
    expect(typeof id === 'string' && id !== '', 'the admission carried no command id').toBe(true);
    expect(envois[1]?.['nom']).toBe('Awa Ouedraogo');
    expect(envois[1]?.['commandId'], 'an edited name sent under the first command would be kept as the first name').not.toBe(id);
    expect(b.admis, 'ASK THE BOOK: each act as it was sent').toEqual([
      { nom: 'Awa Ouédraogo', supplierId: 'F-0007' },
      { nom: 'Awa Ouedraogo', supplierId: 'F-0008' },
    ]);
    // What the book answered to the edited name, under the number it gave to it.
    expect(screen.shows('Nouveau code pour F-0008 · Awa Ouedraogo'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Nouveau code pour F-0007 · Awa Ouedraogo')).toBe(false);
    await screen.press(VU);
    await retourListe(screen);
    expect(screen.texts(), `on screen: ${JSON.stringify(screen.texts())}`).toEqual(expect.arrayContaining(['Awa Ouédraogo', 'F-0007', 'Awa Ouedraogo', 'F-0008']));
    screen.unmount();
  });

  it('the admission changed meanwhile (its code was cut): the creation words say it did not pass, and the next tap is a new command', async () => {
    const b = livre();
    const panne = { liste: false };
    const w = wire([b.route, ...autourBoard(b, panne)]);
    perdreReponses({ restant: 1 });
    const screen = await monter();
    await screen.type('Awa Ouédraogo', CHAMP);
    panne.liste = true;
    await screen.press(CREER);
    await screen.settle();
    expect(screen.shows(INCONNU), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    panne.liste = false;
    b.coupes.add('F-0007');
    await screen.press(CREER);
    await screen.settle();
    expect(screen.shows(ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await screen.press(CREER);
    await screen.settle();
    const ids = w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST').map((c) => c.body?.['commandId']);
    expect(ids).toHaveLength(3);
    expect(ids[1], 'the retry after a lost answer is the same command').toBe(ids[0]);
    expect(ids[2], 'a definite answer ends the command: the next tap is a new one').not.toBe(ids[0]);
    expect(b.admis.map((a) => a.supplierId)).toEqual(['F-0007', 'F-0008']);
    screen.unmount();
  });
});
