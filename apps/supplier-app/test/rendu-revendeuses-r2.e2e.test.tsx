import React from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { SOperations } from '../src/operations/screen';
import { SHOP, miniflareDuDepot } from './bundle-voisin';
import { parLeNavigateur } from './par-le-navigateur';
import { bureauRevendeuses, ongletVentes, pageRevendeuse } from './revendeuses-nav';

/**
 * ═══ THE SEAM: the founder's Revendeuses desk against the REAL Shop+ Worker ═══
 *
 * BOUTIK-R2 phase 4b. The desk is mounted as he opens it, and ONLY
 * globalThis.fetch is replaced: the console's own reseller port calls Shop+'s
 * own Worker (its accounts book and its board, on workerd), and every
 * outcome is asked of the BOOK — the roster his key C reads, and her own
 * admission — never believed from the screen.
 *
 * « Rouvrir l'accès », « Voir le code » and the code of a forgotten password
 * have no recorded Shop+ form, so the stand-in walks cannot reach them; here
 * they meet the real door, asked as his browser asks it. The board
 * reads of the console's other rooms (Boutik+'s own offer service) are not
 * under test and answer empty.
 *
 * ⚠ SKIPPED WHEN THE SHOP+ BUNDLE IS ABSENT, with the reason in the title
 * (`bundle-voisin.ts`); under CI, which builds it beside this clone, nothing
 * skips. A bundle older than Shop+'s source is refused.
 */

const Miniflare = miniflareDuDepot();
type Mf = { dispatchFetch(url: string, init?: unknown): Promise<Response>; dispose(): Promise<void> };

const OPS = 'cle-ops';
const CLE_C = 'test-cle-c-revendeuses-r2';
const BASE = 'http://shop.test';
const MOT_DE_PASSE = 'grain-de-nere-77';
const NOUVEAU_MOT_DE_PASSE = 'beurre-de-karite-88';
const PORTE_OUBLI = '/reseller/accounts/recovery-code';
type Json = Record<string, unknown>;

const dirs: string[] = [];
let mf: Mf | null = null;
/** The codes the real door handed to the console, in order — read off the wire, never off the screen. */
let codesDonnes: string[] = [];
/** The same, for a forgotten password. */
let codesOubli: string[] = [];
/** The next answers of that door to lose on the way back, once Shop+ has written. */
let perdreOubli = 0;
/** The next reads of the accounts that find no line. */
let perdreComptes = 0;
/** Every call the desk made to Shop+, as « METHOD /path ». */
let envoisShop: string[] = [];

function livreShop(): Mf {
  if (mf !== null) return mf;
  SHOP.exigerAJour();
  const dir = mkdtempSync(join(tmpdir(), 'revendeuses-r2-'));
  dirs.push(dir);
  mf = new Miniflare({
    // The bundle is handed over as CONTENTS: workerd refuses a scriptPath that
    // lies outside the directory it starts in (the clone beside this one).
    modules: [{ type: 'ESModule', path: 'shop.mjs', contents: readFileSync(SHOP.bundle, 'utf8') }],
    durableObjects: {
      STOREFRONT: 'StorefrontDO',
      LISTING: 'ListingDO',
      CHECKOUT: 'CheckoutDO',
      ORDER: 'OrderDO',
      ATTRIBUTION_LOCK: 'AttributionLockDO',
      LADDER: 'BuyerLadderDO',
      DISPATCH: 'DispatchIndexDO',
      RESELLER: 'ResellerFeedDO',
      COMPTES: 'ResellerAccountsDO',
    },
    durableObjectsPersist: dir,
    bindings: { PAYMENT_WEBHOOK_SECRET: 'test-webhook-revendeuses-r2', CHECKOUT_OPS_SECRET: CLE_C },
    serviceBindings: { OFFER: async () => Response.json({ status: 'not_found' }, { status: 404 }) },
  }) as Mf;
  return mf;
}

afterAll(async () => {
  if (mf !== null) await mf.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function shop(chemin: string, o: { bearer?: string; body?: unknown } = {}): Promise<{ status: number; json: Json }> {
  const res = await livreShop().dispatchFetch(`${BASE}${chemin}`, {
    method: o.body === undefined ? 'GET' : 'POST',
    headers: { ...(o.bearer === undefined ? {} : { Authorization: `Bearer ${o.bearer}` }), 'Content-Type': 'application/json' },
    ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
}

/** She signs up in her own app: the account exists, closed until his code. */
let n = 0;
async function inscrire(prenom: string): Promise<{ accountId: string; session: string; email: string; phone: string }> {
  n += 1;
  const i = String(n).padStart(2, '0');
  const email = `${prenom.toLowerCase()}${i}@exemple.bf`;
  const phone = `+226 70 11 22 ${i}`;
  const r = await shop('/reseller/signup', { body: { name: prenom, email, phone, password: MOT_DE_PASSE } });
  expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
  return { accountId: String(r.json['accountId']), session: String(r.json['session']), email, phone };
}
/** His code, typed in her app: her account is open. */
async function admise(elle: { accountId: string; session: string }): Promise<void> {
  const r = await shop('/reseller/accounts/access-code', { bearer: CLE_C, body: { accountId: elle.accountId } });
  expect((await shop('/reseller/admission', { bearer: elle.session, body: { code: r.json['code'] } })).status).toBe(200);
}
/** Her app, on « Mot de passe oublié ? »: her email, his code, the password she chooses. */
const retrouver = (email: string, code: string) => shop('/reseller/recover', { body: { email, code, newPassword: NOUVEAU_MOT_DE_PASSE } });
const connexion = async (email: string, password: string): Promise<number> => (await shop('/reseller/login', { body: { email, password } })).status;

/** THE LEDGER — her row as his key C reads it from Shop+'s book. */
async function livre(accountId: string): Promise<Json> {
  const r = await shop('/reseller/accounts', { bearer: CLE_C });
  const row = (r.json['accounts'] as Json[] | undefined)?.find((a) => a['accountId'] === accountId);
  if (row === undefined) throw new Error(`${accountId} is not in the book`);
  return row;
}

function brancher(): void {
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.origin === BASE) {
      if (url.pathname === '/reseller/accounts' && perdreComptes > 0) {
        perdreComptes -= 1;
        throw new TypeError('Failed to fetch');
      }
      const res = await parLeNavigateur({ fetch: (u, i) => livreShop().dispatchFetch(u, i) }, url.toString(), init);
      const text = await res.text();
      envoisShop.push(`${init?.method ?? 'GET'} ${url.pathname}`);
      if (url.pathname === PORTE_OUBLI && res.status === 200) {
        codesOubli.push(String((JSON.parse(text) as Json)['code']));
        if (perdreOubli > 0) {
          perdreOubli -= 1;
          throw new TypeError('the answer was lost on the way back');
        }
      }
      if (url.pathname === '/reseller/accounts/access-code' && res.status === 200) {
        codesDonnes.push(String((JSON.parse(text) as Json)['code']));
      }
      return new Response(text, { status: res.status, headers: { 'Content-Type': 'application/json' } });
    }
    const vide: Json | null =
      url.pathname === '/fulfillment/orders' ? { ok: true, orders: [] }
        : url.pathname === '/fulfillment/supplier-contacts' ? { ok: true, contacts: [] }
          : url.pathname === '/fulfillment/supplier-codes' ? { ok: true, codes: [] }
            : null;
    if (vide === null) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(vide), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

async function bureau(): Promise<Screen> {
  const screen = await mountEcran(<SOperations zone="revendeuses" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
  await bureauRevendeuses(screen);
  for (let i = 0; i < 100 && screen.shows('Lecture des comptes'); i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    await screen.settle();
  }
  return screen;
}

/** Let the real Worker answer: a few rounds of the event loop, then React. */
async function laisser(screen: Screen, jusqua: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !jusqua(); i += 1) {
    await new Promise((r) => setTimeout(r, 5));
    await screen.settle();
  }
}

/** « Créer un code »: her row is read again, then the question comes. */
async function demanderCode(screen: Screen): Promise<void> {
  await screen.press('Créer un code');
  await laisser(screen, () => screen.shows('pour le donner, jamais à un autre numéro.'));
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = BASE;
  storage({ 'boutik.operateur.cle': OPS, 'boutik.livraisons.cle': CLE_C });
  codesDonnes = [];
  codesOubli = [];
  perdreOubli = 0;
  perdreComptes = 0;
  envoisShop = [];
  brancher();
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe.skipIf(SHOP.raisonSaut !== null)(SHOP.titre('BOUTIK-R2 phase 4b — the Revendeuses desk on the REAL Shop+ Worker'), () => {
  it('« Donner son code » then « Voir le code » show the code the book gave, and that code opens her account', async () => {
    const awa = await inscrire('Awa');
    expect((await livre(awa.accountId))['state']).toBe('pending_access');
    const screen = await bureau();
    expect(screen.canPress('Awa'), JSON.stringify(screen.texts())).toBe(true);
    await pageRevendeuse(screen, 'Awa');
    await screen.press('Donner son code');
    await laisser(screen, () => codesDonnes.length === 1 && screen.shows(codesDonnes[0]!));
    const code = codesDonnes[0]!;
    expect(screen.shows(code), 'the code the book gave is the one on his screen').toBe(true);
    expect((await livre(awa.accountId))['accessCodePending'], 'the book holds a code waiting for her').toBe(true);
    await screen.press("C'est noté");
    expect(screen.shows(code)).toBe(false);
    // Her row says a code waits at once, without waiting for the roster's read.
    expect(screen.canPress('Donner son code'), 'a tap here would kill the code she was given').toBe(false);
    expect(screen.canPress('Voir le code')).toBe(true);

    // « Voir le code » — read back from the book, not from memory.
    await screen.press('Voir le code');
    await laisser(screen, () => screen.shows(code));
    expect(screen.shows(code), 'the same code, read back').toBe(true);
    expect(screen.shows('Vous pouvez le revoir ici tant qu\'il n\'est pas utilisé.')).toBe(true);
    await screen.press("C'est noté");
    screen.unmount();

    // She types it in her own app: the book opens her account.
    const entree = await shop('/reseller/admission', { bearer: awa.session, body: { code } });
    expect(entree.status, JSON.stringify(entree.json)).toBe(200);
    const apres = await livre(awa.accountId);
    expect(apres['state']).toBe('active');
    expect(apres['accessCodePending']).toBe(false);

    // His page, opened again, says what the book says.
    const encore = await bureau();
    await pageRevendeuse(encore, 'Awa');
    expect(encore.shows('Accès ouvert')).toBe(true);
    expect(encore.canPress("Couper l'accès")).toBe(true);
    expect(encore.canPress('Voir le code'), 'a code she used cannot be shown again').toBe(false);
    encore.unmount();
  });

  it('« Couper l\'accès » and « Rouvrir l\'accès » each ask once; « Annuler » writes nothing; the book follows each « Oui »', async () => {
    const mariam = await inscrire('Mariam');
    await shop('/reseller/accounts/access-code', { bearer: CLE_C, body: { accountId: mariam.accountId } }).then(async (r) => {
      expect((await shop('/reseller/admission', { bearer: mariam.session, body: { code: r.json['code'] } })).status).toBe(200);
    });
    const screen = await bureau();
    await pageRevendeuse(screen, 'Mariam');
    await screen.press("Couper l'accès");
    await screen.press('Annuler');
    expect((await livre(mariam.accountId))['state'], '« Annuler » wrote nothing').toBe('active');
    await screen.press("Couper l'accès");
    await screen.press("Oui, couper l'accès");
    await laisser(screen, () => screen.canPress("Rouvrir l'accès"));
    expect((await livre(mariam.accountId))['state']).toBe('paused');
    expect(screen.shows('Accès coupé')).toBe(true);

    await screen.press("Rouvrir l'accès");
    expect(screen.shows('Elle pourra vendre de nouveau, tout de suite.')).toBe(true);
    await screen.press('Annuler');
    expect((await livre(mariam.accountId))['state'], '« Annuler » wrote nothing').toBe('paused');
    await screen.press("Rouvrir l'accès");
    await screen.press("Oui, rouvrir l'accès");
    await laisser(screen, () => screen.canPress("Couper l'accès"));
    expect((await livre(mariam.accountId))['state']).toBe('active');
    expect(screen.shows('Accès ouvert')).toBe(true);
    // What the desk sent, not only what the book holds: one cut, one reopen.
    expect(envoisShop.filter((e) => e === 'POST /reseller/accounts/pause')).toHaveLength(1);
    expect(envoisShop.filter((e) => e === 'POST /reseller/accounts/resume')).toHaveLength(1);
    screen.unmount();
  });

  it('a new code asks first, and once given the old one no longer opens her account — the new one does', async () => {
    const fati = await inscrire('Fati');
    const screen = await bureau();
    await pageRevendeuse(screen, 'Fati');
    await screen.press('Donner son code');
    await laisser(screen, () => codesDonnes.length === 1 && screen.shows(codesDonnes[0]!));
    await screen.press("C'est noté");
    await laisser(screen, () => screen.canPress('Donner un nouveau code'));
    await screen.press('Donner un nouveau code');
    expect(codesDonnes).toHaveLength(1);
    await screen.press('Oui, un nouveau code');
    await laisser(screen, () => codesDonnes.length === 2 && screen.shows(codesDonnes[1]!));
    const [ancien, nouveau] = codesDonnes as [string, string];
    expect(nouveau).not.toBe(ancien);
    screen.unmount();
    expect((await shop('/reseller/admission', { bearer: fati.session, body: { code: ancien } })).status, 'the old code is dead').not.toBe(200);
    expect((await livre(fati.accountId))['state']).toBe('pending_access');
    expect((await shop('/reseller/admission', { bearer: fati.session, body: { code: nouveau } })).status).toBe(200);
    expect((await livre(fati.accountId))['state']).toBe('active');
  });

  it('she forgot her password: one question names the only number to call, « Annuler » makes nothing, and with the code on his screen she is back in', async () => {
    const aline = await inscrire('Aline');
    await admise(aline);
    const screen = await bureau();
    await pageRevendeuse(screen, 'Aline');
    await demanderCode(screen);
    expect(screen.shows(`Appelez-la au ${aline.phone} pour le donner, jamais à un autre numéro.`), JSON.stringify(screen.texts())).toBe(true);
    await screen.press('Annuler');
    expect(envoisShop, '« Annuler » made a code').not.toContain(`POST ${PORTE_OUBLI}`);

    await demanderCode(screen);
    await screen.press('Oui, créer le code');
    await laisser(screen, () => codesOubli.length === 1 && screen.shows(codesOubli[0]!));
    const code = codesOubli[0]!;
    expect(screen.texts(), 'the code the book made is the one on his screen').toContain(code);
    expect(screen.texts(), 'whose it is').toContain(`Nouveau mot de passe pour Aline · ${aline.accountId}`);
    expect(screen.shows(`Appelez-la au ${aline.phone}.`), 'the number to call').toBe(true);
    expect(screen.shows(`son email ${aline.email}, puis ce code`), 'what she types with it').toBe(true);
    expect(screen.shows('Notez-le avant de changer de page : il ne s’affiche qu’une fois.')).toBe(true);
    // One code at a time: no other act until he has written this one down.
    expect(screen.canPress("Couper l'accès") || screen.canPress('Créer un code')).toBe(false);
    expect(screen.shows("Notez d'abord le code")).toBe(true);
    await screen.press("C'est noté");
    expect(screen.shows(code)).toBe(false);
    expect(screen.canPress('Créer un code'), 'the way to another one').toBe(true);

    // Nothing has moved for her until she uses it.
    expect(await connexion(aline.email, MOT_DE_PASSE), 'the code alone shut her out').toBe(200);
    const retour = await retrouver(aline.email, code);
    expect(retour.status, JSON.stringify(retour.json)).toBe(200);
    expect(await connexion(aline.email, NOUVEAU_MOT_DE_PASSE), 'her new password').toBe(200);
    expect(await connexion(aline.email, MOT_DE_PASSE), 'the old one').toBe(401);
    expect((await shop('/reseller/session', { bearer: aline.session })).status, 'the phone she had before').toBe(401);
    expect((await retrouver(aline.email, code)).status, 'one code, one return').toBe(401);
    expect((await livre(aline.accountId))['state']).toBe('active');
    screen.unmount();
  });

  it('she changed her number while his console was open: the question and the code name today\'s number, never the one she gave up', async () => {
    const zalissa = await inscrire('Zalissa');
    await admise(zalissa);
    const screen = await bureau();
    await pageRevendeuse(screen, 'Zalissa');
    expect(screen.shows(`${zalissa.accountId} · ${zalissa.phone}`), JSON.stringify(screen.texts())).toBe(true);
    const NOUVEAU = '+226 76 55 44 33';
    const change = await shop('/reseller/profile', { bearer: zalissa.session, body: { phone: NOUVEAU, currentPassword: MOT_DE_PASSE } });
    expect(change.status, JSON.stringify(change.json)).toBe(200);

    await demanderCode(screen);
    expect(screen.shows(`Appelez-la au ${NOUVEAU} pour le donner, jamais à un autre numéro.`), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.shows(zalissa.phone), 'the number she gave up is still on the page').toBe(false);
    await screen.press('Oui, créer le code');
    await laisser(screen, () => codesOubli.length === 1 && screen.shows(codesOubli[0]!));
    expect(screen.shows(`Appelez-la au ${NOUVEAU}.`), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.shows(zalissa.phone)).toBe(false);
    screen.unmount();
  });

  it('her row cannot be read again when he asks: her page stays, no question and no code, the reason said, and asking again leads back to it', async () => {
    const habibou = await inscrire('Habibou');
    await admise(habibou);
    const screen = await bureau();
    await pageRevendeuse(screen, 'Habibou');
    await screen.press("Couper l'accès"); // a question he leaves for this one
    perdreComptes = 1;
    await screen.press('Créer un code');
    await laisser(screen, () => screen.shows("Ça n'a pas abouti. Réessayez."));
    expect(screen.shows("Ça n'a pas abouti. Réessayez."), JSON.stringify(screen.texts())).toBe(true);
    expect(screen.shows("La liste n'a pas pu être mise à jour. Elle a peut-être changé depuis.")).toBe(true);
    expect(screen.canPress("Couper l'accès"), 'her page').toBe(true);
    expect(screen.canPress('Oui, créer le code'), 'a question over a number nobody could check').toBe(false);
    expect(screen.shows('jamais à un autre numéro.') || screen.canPress('Annuler'), 'a question came back by itself').toBe(false);
    await demanderCode(screen);
    expect(screen.shows(`Appelez-la au ${habibou.phone} pour le donner`), JSON.stringify(screen.texts())).toBe(true);
    expect(envoisShop, 'a code was made without his yes').not.toContain(`POST ${PORTE_OUBLI}`);
    screen.unmount();
  });

  it('« Actualiser la liste » brings the seller who signed up since, and her line of the sales', async () => {
    const screen = await bureau();
    const lineda = await inscrire('Lineda');
    await admise(lineda);
    expect(screen.canPress('Lineda'), 'precondition: she signed up after he opened the page').toBe(false);
    await screen.press('Actualiser la liste');
    await laisser(screen, () => screen.canPress('Lineda'));
    expect(screen.canPress('Lineda'), JSON.stringify(screen.texts())).toBe(true);
    await ongletVentes(screen);
    await laisser(screen, () => screen.canPress('Lineda'));
    expect(screen.canPress('Lineda'), JSON.stringify(screen.texts())).toBe(true);
    screen.unmount();
  });

  it('the answer was lost after Shop+ made the code: the page says to try again, and the new code is the one that works', async () => {
    const rasmata = await inscrire('Rasmata');
    const screen = await bureau();
    await pageRevendeuse(screen, 'Rasmata');
    const ECHEC = 'Le code n’a pas pu s’afficher. Réessayez : un nouveau code remplace l’ancien.';
    perdreOubli = 1;
    // Before he has let her in at all: she can have forgotten it already.
    await demanderCode(screen);
    await screen.press('Oui, créer le code');
    await laisser(screen, () => screen.shows(ECHEC));
    expect(screen.texts()).toContain(ECHEC);
    expect(screen.shows(codesOubli[0]!), 'a code nobody received').toBe(false);
    expect(screen.canPress('Donner son code'), 'her other acts are free again').toBe(true);
    await demanderCode(screen);
    await screen.press('Oui, créer le code');
    await laisser(screen, () => codesOubli.length === 2 && screen.shows(codesOubli[1]!));
    expect(screen.shows(ECHEC), 'a failure that is over is still said').toBe(false);
    expect((await retrouver(rasmata.email, codesOubli[0]!)).status, 'the lost code').toBe(401);
    expect((await retrouver(rasmata.email, codesOubli[1]!)).status, 'the code on his screen').toBe(200);
    expect((await livre(rasmata.accountId))['state'], 'a password lets nobody in').toBe('pending_access');
    screen.unmount();
  });

  it('a seller whose access he cut can have her password back, and her access stays cut', async () => {
    const korotimi = await inscrire('Korotimi');
    await admise(korotimi);
    expect((await shop('/reseller/accounts/pause', { bearer: CLE_C, body: { accountId: korotimi.accountId } })).status).toBe(200);
    const screen = await bureau();
    await pageRevendeuse(screen, 'Korotimi');
    await demanderCode(screen);
    await screen.press('Oui, créer le code');
    await laisser(screen, () => codesOubli.length === 1 && screen.shows(codesOubli[0]!));
    expect(screen.shows('Accès coupé')).toBe(true);
    await screen.press("C'est noté");
    expect(screen.canPress("Rouvrir l'accès")).toBe(true);
    screen.unmount();
    expect((await retrouver(korotimi.email, codesOubli[0]!)).status).toBe(200);
    expect((await livre(korotimi.accountId))['state'], 'a new password opened what he had cut').toBe('paused');
  });

  it('« Ventes » shows the board Shop+ read, and her line opens her page', async () => {
    const ines = await inscrire('Ines');
    await shop('/reseller/accounts/access-code', { bearer: CLE_C, body: { accountId: ines.accountId } }).then(async (r) => {
      expect((await shop('/reseller/admission', { bearer: ines.session, body: { code: r.json['code'] } })).status).toBe(200);
    });
    const screen = await bureau();
    await ongletVentes(screen);
    await laisser(screen, () => screen.canPress('Ines'));
    expect(screen.shows('0 vente · 0'), JSON.stringify(screen.texts())).toBe(true);
    await pageRevendeuse(screen, 'Ines');
    expect(screen.canPress("Couper l'accès")).toBe(true);
    await screen.press('Retour');
    expect(screen.shows('Ventes confirmées et gains nets, par revendeuse.')).toBe(true);
    screen.unmount();
  });

  it('a key Shop+ refuses silences the desk with its own sentence', async () => {
    storage({ 'boutik.operateur.cle': OPS, 'boutik.livraisons.cle': 'une-autre-cle' });
    const screen = await bureau();
    await laisser(screen, () => screen.shows("Cette clé n'est pas la bonne."));
    expect(screen.shows("Cette clé n'est pas la bonne. Vérifiez ce que vous avez tapé.")).toBe(true);
    expect(screen.canPress('Awa')).toBe(false);
    screen.unmount();
  });
});
