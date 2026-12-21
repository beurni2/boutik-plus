import React from 'react';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wiredEnv, type Screen } from './rendu';
import { SOperations } from '../src/operations/screen';
import { SHOP, miniflareDuDepot } from './bundle-voisin';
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
 * « Rouvrir l'accès » and « Voir le code » have no recorded Shop+ form, so the
 * stand-in walks cannot reach them; here they meet the real door. The board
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
type Json = Record<string, unknown>;

const dirs: string[] = [];
let mf: Mf | null = null;
/** The codes the real door handed to the console, in order — read off the wire, never off the screen. */
let codesDonnes: string[] = [];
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
async function inscrire(prenom: string): Promise<{ accountId: string; session: string }> {
  n += 1;
  const i = String(n).padStart(2, '0');
  const r = await shop('/reseller/signup', {
    body: { name: prenom, email: `${prenom.toLowerCase()}${i}@exemple.bf`, phone: `+226 70 11 22 ${i}`, password: MOT_DE_PASSE },
  });
  expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
  return { accountId: String(r.json['accountId']), session: String(r.json['session']) };
}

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
      const res = await livreShop().dispatchFetch(url.toString(), {
        method: init?.method ?? 'GET',
        headers: init?.headers as Record<string, string>,
        ...(typeof init?.body === 'string' ? { body: init.body } : {}),
      });
      const text = await res.text();
      envoisShop.push(`${init?.method ?? 'GET'} ${url.pathname}`);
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

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = BASE;
  storage({ 'boutik.operateur.cle': OPS, 'boutik.livraisons.cle': CLE_C });
  codesDonnes = [];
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

  it('« Ventes » shows the board Shop+ read, and her line opens her page', async () => {
    const ines = await inscrire('Ines');
    await shop('/reseller/accounts/access-code', { bearer: CLE_C, body: { accountId: ines.accountId } }).then(async (r) => {
      expect((await shop('/reseller/admission', { bearer: ines.session, body: { code: r.json['code'] } })).status).toBe(200);
    });
    const screen = await bureau();
    await ongletVentes(screen);
    await laisser(screen, () => screen.canPress('Ines'));
    expect(screen.shows('0 vente(s)'), JSON.stringify(screen.texts())).toBe(true);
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
