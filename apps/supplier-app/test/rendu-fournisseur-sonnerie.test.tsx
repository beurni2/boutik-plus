import React from 'react';
import { generateKeyPairSync } from 'node:crypto';
import { act, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { installerOnglets, retirerOnglets } from './doubles/deconnexion-partout';
import { installerDocument, retirerDocument } from './doubles/document';
import { installerIphone, installerTelephone, retirerPartie, retirerTelephone, Telephone } from './doubles/telephone';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — SONNERIE-1: « Me prévenir ici » ═══
 *
 * A supplier who sells at a market stall does not sit in front of a page. She
 * asks once, her phone says yes, and from then on it rings for a new order,
 * page open or not. This walk drives everything she can meet on the page:
 * yes, no, later, no network, a phone that cannot, a shared phone, and the
 * order that comes while she is looking.
 *
 * Doubled: `fetch`, the browser storage, and the browser's own notification
 * parts (doubles/telephone.ts, its bounds at its top). The order service's
 * doors are played here by a small book that answers as the real one; the
 * real one is crossed in rendu-fournisseur-sonnerie.e2e.test.tsx. Nothing
 * here claims how anything LOOKS, nor that a real phone rang.
 */

const AWA = 'BF-QZHG-XAUP-B7QL-UCRK';
const ISSA = 'BF-MNPQ-RSTU-VWXY-Z234';
const CLE_CODE = 'boutik.fournisseur.code';
const MARQUE = 'boutik.fournisseur.sonnerie';
const GOOGLE = 'https://fcm.googleapis.com/fcm/send/';
/** Said of a phone that is warned, never of one that could be. */
const DEJA = 'vous prévient';

/** A public key as the order service makes them. */
const cleNeuve = (): string => {
  const j = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(j.x!, 'base64url'), Buffer.from(j.y!, 'base64url')]).toString('base64url');
};
const CLE = cleNeuve();
const AUTRE_CLE = cleNeuve();

const commande = (orderId: string, productName: string): Record<string, unknown> => ({
  orderId,
  productName,
  productVersionId: `pv-${orderId}`,
  offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY',
  paidAt: '2026-12-24T07:00:00.000Z',
  sellerBasePrice: 6_000,
});

/** The order book's ring doors, and what the walk may make them answer. */
interface Livre {
  cle: string;
  /** The phones the book rings, by supplier code. */
  readonly adresses: Map<string, Set<string>>;
  commandes: Record<string, unknown>[];
  /** Doors that do not answer: the network's, not the service's. */
  muettes: Set<'lire' | 'poser' | 'arreter'>;
  /** The book does what « poser » asks, and its answer is lost on the way. */
  perdue: boolean;
  /** Doors that answer « too many asks » (429, the front door's ceiling). */
  debordees: Set<'arreter'>;
  /** The next answer of « poser », once. */
  refus: { status: number; json: Record<string, unknown> } | null;
  /** Six other phones already ring for her. */
  pleine: boolean;
  /** Codes the service no longer knows. */
  readonly coupes: Set<string>;
}

let livre: Livre;
let w: Wire;
let appareil: Map<string, string>;
let tel: Telephone;

const portes: Route = (path, body, _s, headers) => {
  const code = (headers['authorization'] ?? '').replace(/^Bearer /, '');
  const connu = (code === AWA || code === ISSA) && !livre.coupes.has(code);
  if (!connu) return { status: 401, json: { ok: false, reason: 'unauthorized' } };
  if (path === '/fulfillment/mine') return { status: 200, json: { ok: true, orders: code === AWA ? livre.commandes : [] } };
  if (path === '/offers/mine') return { status: 200, json: { items: [] } };
  if (path === '/fulfillment/sonnerie/arreter') {
    if (livre.muettes.has('arreter')) throw new TypeError('network');
    if (livre.debordees.has('arreter')) return { status: 429, json: { ok: false, reason: 'too_many_requests' } };
    livre.adresses.get(code)?.delete(String(body?.['endpoint']));
    return { status: 200, json: { ok: true } };
  }
  if (path !== '/fulfillment/sonnerie') return null;
  if (body === null) {
    if (livre.muettes.has('lire')) throw new TypeError('network');
    return { status: 200, json: { ok: true, cle: livre.cle } };
  }
  if (livre.muettes.has('poser')) throw new TypeError('network');
  if (livre.refus !== null) {
    const r = livre.refus;
    livre.refus = null;
    return r;
  }
  if (livre.pleine) return { status: 409, json: { ok: false, reason: 'trop_de_telephones' } };
  if (body['cle'] !== livre.cle) return { status: 409, json: { ok: false, reason: 'cle_changee', cle: livre.cle } };
  const siennes = livre.adresses.get(code) ?? new Set<string>();
  siennes.add(String(body['endpoint']));
  livre.adresses.set(code, siennes);
  if (livre.perdue) throw new TypeError('network');
  return { status: 200, json: { ok: true } };
};

const sonnent = (code = AWA): string[] => [...(livre.adresses.get(code) ?? [])];
/** What the page asked of the ring doors, in order. */
const demandes = (): string[] => w.calls.filter((c) => c.path.startsWith('/fulfillment/sonnerie')).map((c) => `${c.method} ${c.path.replace('/fulfillment/sonnerie', '') || '/'}`);

beforeEach(() => {
  wiredEnv();
  livre = { cle: CLE, adresses: new Map(), commandes: [], muettes: new Set(), perdue: false, debordees: new Set(), refus: null, pleine: false, coupes: new Set() };
  appareil = storage({ [CLE_CODE]: AWA });
  w = wire([portes]);
  tel = installerTelephone(new Telephone());
});
afterEach(() => {
  retirerTelephone();
  retirerDocument();
  retirerOnglets();
  vi.useRealTimers();
  delete (globalThis as { fetch?: unknown }).fetch;
});

/** Let every request, promise and effect on its way land. */
async function laisser(screen: Screen): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => { await new Promise((r) => setImmediate(r)); });
  }
  await screen.settle();
}
const vu = (screen: Screen, cle: string, quoi: string): void =>
  expect(screen.shows(t(cle)), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
const pasVu = (screen: Screen, cle: string, quoi: string): void =>
  expect(screen.shows(t(cle)), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(false);

/** Her page, opened and read. */
async function ouvrir(): Promise<Screen> {
  const screen = await mountEcran(<FournisseurApp />);
  await laisser(screen);
  return screen;
}
/** She asks, and says yes to the phone's question. */
async function allumer(screen: Screen): Promise<void> {
  await screen.press(t('sonnerie.allumer'));
  await act(async () => { tel.repondre('granted'); });
  await laisser(screen);
}
/** One door's answers (all, or the first `combien`) wait until they are let go: the book has done the thing, and the page does not know yet. */
function retenir(chemin: string, combien = Infinity, methode: 'GET' | 'POST' = 'POST'): () => void {
  const vrai = globalThis.fetch;
  let lacher!: () => void;
  const attente = new Promise<void>((r) => { lacher = r; });
  globalThis.fetch = async (u, init) => {
    const reponse = await vrai(u, init);
    if ((init?.method ?? 'GET') === methode && String(u).endsWith(chemin) && combien-- > 0) await attente;
    return reponse;
  };
  return lacher;
}
/** The door, and a code typed at it. */
async function entrer(screen: Screen, code: string): Promise<void> {
  await screen.type(code, t('fournisseur.code_libelle'));
  await screen.press(t('fournisseur.code_ouvrir'));
  await laisser(screen);
}
async function partir(screen: Screen): Promise<void> {
  await screen.press(t('fournisseur.deconnexion'));
  await screen.press(t('fournisseur.deconnexion_oui'));
  await laisser(screen);
}
/** Her page as a later visit finds it: the ring was turned on before. */
function dejaEnMarche(cle = CLE): string {
  const endpoint = `${GOOGLE}telephone-deja`;
  tel.permission = 'granted';
  tel.dejaAbonne(endpoint, cle);
  appareil.set(MARQUE, cle);
  livre.adresses.set(AWA, new Set([endpoint]));
  return endpoint;
}

describe('SONNERIE-1 — she asks, and her phone is rung', () => {
  it('Accueil offers it once her list is read; her tap asks the phone at once; her yes puts this phone in the book, and Accueil says it is on', async () => {
    const screen = await ouvrir();
    vu(screen, 'sonnerie.titre', 'Accueil does not offer the ring');
    vu(screen, 'sonnerie.promesse', 'what it does is not said');
    expect(screen.shows(DEJA), `the card says this phone warns her, and she has not asked. On screen: ${JSON.stringify(screen.texts())}`).toBe(false);
    const textes = screen.texts();
    expect(textes.indexOf(t('fournisseur.prochaines_actions')), 'the parcels that wait for her come first').toBeLessThan(textes.indexOf(t('sonnerie.titre')));
    expect(demandes(), 'nothing was asked of the ring doors before she asked').toEqual([]);
    expect(tel.questions).toBe(0);

    await screen.press(t('sonnerie.allumer'));
    expect(tel.questions, 'the phone was not asked').toBe(1);
    vu(screen, 'sonnerie.question', 'she is not told what the phone asks');
    expect(demandes(), 'the key is read after her yes, never before').toEqual([]);

    await act(async () => { tel.repondre('granted'); });
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'her yes changed nothing');
    expect(sonnent(), 'the book does not hold this phone').toEqual([tel.abonnement!.endpoint]);
    expect(tel.abonnement!.cle).toBe(CLE);
    expect(demandes()).toEqual(['GET /', 'POST /']);
    expect(appareil.get(MARQUE)).toBe(CLE);
    expect(screen.sansNom()).toEqual([]);

    // Said once: the next visit to Accueil is about her parcels again.
    await screen.press(t('fournisseur.nav_produits'));
    await screen.press(t('fournisseur.nav_accueil'));
    await laisser(screen);
    pasVu(screen, 'sonnerie.titre', 'the card came back once it was on');
    screen.unmount();
    expect(tel.ecouteurs, 'the page left its ear on the worker').toBe(0);
  });

  it('the phone is asked inside the tap itself: browsers refuse a question that comes later', async () => {
    const screen = await ouvrir();
    const bouton = screen.tree.root.findAll((n: ReactTestInstance) => typeof n.type === 'string' && typeof n.props['onPress'] === 'function' && n.props['accessibilityLabel'] === t('sonnerie.allumer'));
    expect(bouton).toHaveLength(1);
    let pendant = -1;
    await act(async () => {
      (bouton[0]!.props['onPress'] as () => void)();
      pendant = tel.questions;
    });
    expect(pendant, 'the question waited for something else first').toBe(1);
    screen.unmount();
  });

  it('she said yes before: no question is announced, because none will come', async () => {
    tel.permission = 'granted';
    const screen = await ouvrir();
    // A browser takes a moment to say what was decided.
    (globalThis as unknown as { Notification: object }).Notification = { permission: 'granted', requestPermission: () => new Promise(() => undefined) };
    await screen.press(t('sonnerie.allumer'));
    vu(screen, 'fournisseur.chargement', 'nothing answers her tap');
    pasVu(screen, 'sonnerie.question', 'she is told to answer a question that never comes');
    screen.unmount();
  });

  it('she says no: the page says where to allow it; she does, and it goes on by itself', async () => {
    const screen = await ouvrir();
    await screen.press(t('sonnerie.allumer'));
    await act(async () => { tel.repondre('denied'); });
    await laisser(screen);
    vu(screen, 'sonnerie.refusee', 'a refusal says nothing');
    await screen.laisserPoser();
    expect(screen.canPress(t('fournisseur.reessayer'))).toBe(true);
    expect(sonnent()).toEqual([]);

    await act(async () => { tel.reglage('granted'); });
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'allowed in the settings, and nothing followed');
    expect(sonnent()).toHaveLength(1);
    screen.unmount();
  });

  it('she says no, allows it later, and « Réessayer » is enough where the browser does not tell the page', async () => {
    const screen = await ouvrir();
    await screen.press(t('sonnerie.allumer'));
    await act(async () => { tel.repondre('denied'); });
    await laisser(screen);
    tel.permission = 'granted';
    await screen.press(t('fournisseur.reessayer'));
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', '« Réessayer » led nowhere');
    expect(sonnent()).toHaveLength(1);
    screen.unmount();
  });

  it('she said no before: Accueil does not insist, Aide says how to allow it', async () => {
    tel.permission = 'denied';
    const screen = await ouvrir();
    pasVu(screen, 'sonnerie.titre', 'Accueil insists after a no');
    await screen.press(t('fournisseur.nav_aide'));
    vu(screen, 'sonnerie.refusee', 'Aide does not say how to allow it');
    screen.unmount();
  });

  it('she closes the question: the button is there again, and asks again', async () => {
    const screen = await ouvrir();
    await screen.press(t('sonnerie.allumer'));
    await act(async () => { tel.laisserPasser(); });
    await laisser(screen);
    pasVu(screen, 'sonnerie.question', 'the page still waits for a question that is gone');
    await screen.press(t('sonnerie.allumer'));
    expect(tel.questions).toBe(2);
    await act(async () => { tel.repondre('granted'); });
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'the second yes did nothing');
    screen.unmount();
  });

  it('she leaves the question open and taps again: one phone in the book, asked for once', async () => {
    const screen = await ouvrir();
    await screen.press(t('sonnerie.allumer'));
    await screen.press(t('sonnerie.allumer'));
    await act(async () => { tel.repondre('granted'); });
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'two taps left it nowhere');
    expect(demandes(), 'two taps, two subscriptions').toEqual(['GET /', 'POST /']);
    expect(sonnent()).toHaveLength(1);
    screen.unmount();
  });

  it('the browser stops waiting, her yes comes later: it goes on by itself', async () => {
    const screen = await ouvrir();
    await screen.press(t('sonnerie.allumer'));
    await act(async () => { tel.laisserPasser(); });
    await laisser(screen);
    await act(async () => { tel.reglage('granted'); });
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'her late yes was lost');
    expect(sonnent()).toHaveLength(1);
    screen.unmount();
  });

  it('the browser says her yes twice, as her answer and as a change of its settings: one phone, asked for once', async () => {
    let donner!: () => void;
    tel.fabricant = () => new Promise((r) => { donner = () => r(`${GOOGLE}une-fois`); });
    const screen = await ouvrir();
    await allumer(screen);
    await act(async () => { tel.reglage('granted'); });
    await act(async () => { donner(); });
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'her yes was lost');
    expect(demandes()).toEqual(['GET /', 'POST /']);
    expect(sonnent()).toEqual([tel.abonnement!.endpoint]);
    screen.unmount();
  });

  it('once the page is gone, a change in the settings asks nothing for it', async () => {
    const screen = await ouvrir();
    await screen.press(t('sonnerie.allumer'));
    await act(async () => { tel.laisserPasser(); });
    screen.unmount();
    tel.reglage('granted');
    await new Promise((r) => setTimeout(r, 50));
    expect(demandes()).toEqual([]);
  });

  it('a browser that does not say when its settings change rings all the same', async () => {
    for (const permissions of [undefined, { query: async () => { throw new TypeError('notifications'); } }]) {
      installerTelephone(tel = new Telephone());
      Object.defineProperty(globalThis.navigator, 'permissions', { configurable: true, value: permissions });
      const screen = await ouvrir();
      await allumer(screen);
      vu(screen, 'sonnerie.allumee', 'her yes was lost');
      screen.unmount();
      appareil.delete(MARQUE);
    }
  });

  it('a look at the phone that ends late says nothing over what she did meanwhile', async () => {
    const screen = await ouvrir();
    // An address somebody left, which the phone is slow to let go.
    tel.dejaAbonne(`${GOOGLE}reste`, CLE);
    let dire!: () => void;
    tel.lacher = () => new Promise((r) => { tel.lacher = async () => true; dire = () => r(true); });
    await act(async () => { tel.reglage('granted'); });
    await laisser(screen);
    await screen.press(t('sonnerie.allumer'));
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'the walk did not turn it on');
    await act(async () => { dire(); });
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'it rings, and the card says it is off');
    screen.unmount();
  });

  it('a yes she never asked the page for turns nothing on', async () => {
    const screen = await ouvrir();
    await act(async () => { tel.reglage('granted'); });
    await laisser(screen);
    expect(demandes()).toEqual([]);
    await screen.laisserPoser();
    expect(screen.canPress(t('sonnerie.allumer'))).toBe(true);
    screen.unmount();
  });
});

describe('SONNERIE-1 — what fails says so, leaves nothing half made, and can be tried again', () => {
  const pannes: readonly (readonly [string, () => void, () => void])[] = [
    ['the key does not come', () => livre.muettes.add('lire'), () => livre.muettes.delete('lire')],
    ['the phone maker does not answer', () => { tel.fabricant = () => { throw new Error('push service error'); }; }, () => { tel.fabricant = () => `${GOOGLE}apres`; }],
    ['the book does not take the address', () => livre.muettes.add('poser'), () => livre.muettes.delete('poser')],
    ['the book takes it and its answer is lost: it is asked to forget it', () => { livre.perdue = true; }, () => { livre.perdue = false; }],
    ['the service is down', () => { livre.refus = { status: 503, json: {} }; }, () => undefined],
    ['the key changes between the two asks', () => { livre.refus = { status: 409, json: { ok: false, reason: 'cle_changee', cle: AUTRE_CLE } }; }, () => undefined],
  ];
  for (const [quoi, panne, repare] of pannes) {
    it(`${quoi}: said, undone, and « Réessayer » works`, async () => {
      const screen = await ouvrir();
      panne();
      await allumer(screen);
      vu(screen, 'sonnerie.echec', 'the failure is silent');
      pasVu(screen, 'sonnerie.allumee', 'it says it is on');
      expect(tel.abonnement, 'an address nobody rings stayed on the phone').toBeNull();
      expect(appareil.has(MARQUE)).toBe(false);
      expect(sonnent()).toEqual([]);
      repare();
      await screen.press(t('fournisseur.reessayer'));
      await laisser(screen);
      vu(screen, 'sonnerie.allumee', '« Réessayer » led nowhere');
      expect(sonnent()).toEqual([tel.abonnement!.endpoint]);
      screen.unmount();
    });
  }

  const silences: readonly (readonly [string, () => void, () => void])[] = [
    ['the page has no worker yet', () => { tel.worker = false; }, () => tel.installer()],
    ['the phone maker takes the ask and stays silent', () => { tel.fabricant = () => new Promise(() => undefined); }, () => { tel.fabricant = () => `${GOOGLE}apres`; }],
  ];
  for (const [quoi, silence, repare] of silences) {
    it(`${quoi}: it waits, and says so when nothing comes, instead of waiting for ever`, async () => {
      silence();
      const screen = await ouvrir();
      await screen.laisserPoser();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await screen.press(t('sonnerie.allumer'));
      await act(async () => { tel.repondre('granted'); });
      await laisser(screen);
      vu(screen, 'fournisseur.chargement', 'the wait is not said');
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      await laisser(screen);
      vu(screen, 'sonnerie.echec', 'it waits for ever');
      await screen.laisserPoser();
      vi.useRealTimers();
      repare();
      await screen.press(t('fournisseur.reessayer'));
      await laisser(screen);
      vu(screen, 'sonnerie.allumee', 'it answers now, and « Réessayer » led nowhere');
      screen.unmount();
    });
  }

  it('six phones already ring for her: said, nothing half made, and it works once one is turned off', async () => {
    livre.pleine = true;
    const screen = await ouvrir();
    await allumer(screen);
    vu(screen, 'sonnerie.pleine', 'the refusal is silent');
    expect(tel.abonnement).toBeNull();
    expect(appareil.has(MARQUE)).toBe(false);
    livre.pleine = false;
    await screen.press(t('fournisseur.reessayer'));
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'one place came free, and « Réessayer » led nowhere');
    screen.unmount();
  });

  it('a phone maker the book does not know: the page says this phone cannot, there where she tapped', async () => {
    livre.refus = { status: 400, json: { ok: false, reason: 'service_inconnu' } };
    const screen = await ouvrir();
    await allumer(screen);
    vu(screen, 'sonnerie.impossible', 'her tap ended in silence');
    expect(tel.abonnement).toBeNull();
    screen.unmount();
  });
});

describe('SONNERIE-1 — she turns it off, or leaves the phone to someone else', () => {
  it('Aide says it is on, that a phone switched off cannot ring, and turns it off: the book and the phone both let go', async () => {
    const endpoint = dejaEnMarche();
    const screen = await ouvrir();
    await screen.press(t('fournisseur.nav_aide'));
    vu(screen, 'sonnerie.allumee', 'Aide does not say it is on');
    vu(screen, 'sonnerie.eteint', 'the limit is not said');
    await screen.press(t('sonnerie.eteindre'));
    await laisser(screen);
    expect(sonnent(), 'the book still rings this phone').toEqual([]);
    expect(tel.rendues).toEqual([endpoint]);
    expect(appareil.has(MARQUE)).toBe(false);
    await screen.laisserPoser();
    expect(screen.canPress(t('sonnerie.allumer')), `no way to turn it on again. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('turned off, it stays off: blocking and allowing the notifications later does not turn it on again', async () => {
    const screen = await ouvrir();
    await allumer(screen);
    await screen.press(t('fournisseur.nav_aide'));
    await screen.press(t('sonnerie.eteindre'));
    await laisser(screen);
    await act(async () => { tel.reglage('denied'); });
    await act(async () => { tel.reglage('granted'); });
    await laisser(screen);
    expect(sonnent()).toEqual([]);
    expect(tel.abonnement).toBeNull();
    screen.unmount();
  });

  it('the browser had already dropped the address: there is nothing to let go, and it is off', async () => {
    dejaEnMarche();
    const screen = await ouvrir();
    await screen.press(t('fournisseur.nav_aide'));
    tel.abonnement = null;
    await screen.press(t('sonnerie.eteindre'));
    await laisser(screen);
    pasVu(screen, 'sonnerie.echec', 'it says it failed, for ever');
    expect(appareil.has(MARQUE)).toBe(false);
    screen.unmount();
  });

  it('the end of a double tap on « Ne plus me prévenir ici » does not turn it on again', async () => {
    dejaEnMarche();
    const screen = await ouvrir();
    await screen.press(t('fournisseur.nav_aide'));
    await screen.press(t('sonnerie.eteindre'));
    await laisser(screen);
    await screen.tapeAveugle(t('sonnerie.allumer'));
    await laisser(screen);
    expect(sonnent()).toEqual([]);
    expect(tel.abonnement).toBeNull();
    screen.unmount();
  });

  it('no network: the phone alone lets go, and that is enough', async () => {
    dejaEnMarche();
    livre.muettes.add('arreter');
    const screen = await ouvrir();
    await screen.press(t('fournisseur.nav_aide'));
    await screen.press(t('sonnerie.eteindre'));
    await laisser(screen);
    pasVu(screen, 'sonnerie.allumee', 'it says it is still on');
    expect(tel.abonnement).toBeNull();
    screen.unmount();
  });

  for (const quoi of ['muette', 'debordee'] as const) it(`neither lets go (the book's door is ${quoi}): it still rings, and the page says it did not work`, async () => {
    dejaEnMarche();
    const dire = quoi === 'muette' ? livre.muettes : livre.debordees;
    dire.add('arreter');
    tel.lacher = async () => false;
    const screen = await ouvrir();
    await screen.press(t('fournisseur.nav_aide'));
    await screen.press(t('sonnerie.eteindre'));
    await laisser(screen);
    vu(screen, 'sonnerie.echec', 'the failure is silent');
    expect(appareil.get(MARQUE)).toBe(CLE);
    await screen.press(t('fournisseur.deconnexion'));
    vu(screen, 'sonnerie.deconnexion', 'it still rings, and the question does not speak of it');
    await screen.press(t('fournisseur.deconnexion_annuler'));
    dire.delete('arreter');
    await screen.press(t('sonnerie.eteindre'));
    await laisser(screen);
    expect(sonnent(), 'the second try led nowhere').toEqual([]);
    pasVu(screen, 'sonnerie.echec', 'it still says it failed');
    screen.unmount();
  });

  it('« Me déconnecter ? » says the ring stops too; « Oui » stops it, with her code, before the code is gone', async () => {
    const endpoint = dejaEnMarche();
    const screen = await ouvrir();
    await screen.press(t('fournisseur.deconnexion'));
    vu(screen, 'sonnerie.deconnexion', 'the question does not say the ring stops');
    await screen.press(t('fournisseur.deconnexion_oui'));
    await laisser(screen);
    vu(screen, 'fournisseur.porte_titre', 'not at the door');
    expect(sonnent(), 'the book still rings a phone she left').toEqual([]);
    expect(tel.rendues).toEqual([endpoint]);
    expect([...appareil.keys()], 'something of hers stayed on the phone').toEqual([]);
    screen.unmount();
  });

  it('when the ring is off, « Me déconnecter ? » does not speak of it, and asks nothing of the ring doors', async () => {
    const screen = await ouvrir();
    await screen.press(t('fournisseur.deconnexion'));
    pasVu(screen, 'sonnerie.deconnexion', 'it speaks of a ring that is off');
    await screen.press(t('fournisseur.deconnexion_oui'));
    await laisser(screen);
    expect(demandes()).toEqual([]);
    screen.unmount();
  });

  it('she leaves while it is being turned on: the late answer leaves no phone ringing for her', async () => {
    let donner!: (adresse: string) => void;
    tel.fabricant = () => new Promise((r) => { donner = r; });
    const screen = await ouvrir();
    await allumer(screen);
    vu(screen, 'fournisseur.chargement', 'nothing is on its way');
    await screen.press(t('fournisseur.deconnexion'));
    await screen.press(t('fournisseur.deconnexion_oui'));
    await act(async () => { donner(`${GOOGLE}trop-tard`); });
    await laisser(screen);
    expect(tel.abonnement, 'the phone kept an address for someone who left').toBeNull();
    expect(demandes(), 'her address went to the book after she left').not.toContain('POST /');
    expect([...appareil.keys()]).toEqual([]);
    screen.unmount();
  });

  it('…and the same when it is the book that answers late', async () => {
    const donner = retenir('/fulfillment/sonnerie');
    const screen = await ouvrir();
    await allumer(screen);
    vu(screen, 'fournisseur.chargement', 'nothing is on its way');
    await partir(screen);
    await act(async () => { donner(); });
    await laisser(screen);
    expect(tel.abonnement).toBeNull();
    expect(sonnent()).toEqual([]);
    expect([...appareil.keys()], 'the phone still says it rings for her').toEqual([]);
    screen.unmount();
  });

  const attentes: readonly (readonly [string, () => () => void])[] = [
    ['the key', () => retenir('/fulfillment/sonnerie', 1, 'GET')],
    ['the phone, letting an older address go', () => {
      tel.dejaAbonne(`${GOOGLE}ancienne`, AUTRE_CLE);
      let dire!: () => void;
      tel.lacher = () => new Promise((r) => { tel.lacher = async () => true; dire = () => r(true); });
      return () => dire();
    }],
    ['the book', () => retenir('/fulfillment/sonnerie', 1)],
  ];
  for (const [quoi, faireAttendre] of attentes) it(`she leaves while her ask waits for ${quoi}, and the next person turns it on: her late answer takes nothing from them`, async () => {
    const screen = await ouvrir();
    const donner = faireAttendre();
    await allumer(screen);
    vu(screen, 'fournisseur.chargement', 'nothing is on its way');
    await partir(screen);
    await entrer(screen, ISSA);
    await screen.press(t('sonnerie.allumer'));
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'the walk did not turn it on for him');
    const sien = tel.abonnement!.endpoint;
    await act(async () => { donner(); });
    await laisser(screen);
    expect(tel.abonnement?.endpoint, 'the screen says on, and his phone holds nothing').toBe(sien);
    expect(appareil.get(MARQUE), 'at the next visit the page would let it go').toBe(CLE);
    expect(sonnent(ISSA)).toEqual([sien]);
    screen.unmount();
  });

  it('she leaves, and someone else opens the page: what she had asked is neither said nor done to them', async () => {
    // Her ask fails once Issa is on the page: not Issa's failure to read.
    let casser!: () => void;
    tel.fabricant = () => new Promise((_, non) => { casser = () => non(new Error('push service error')); });
    const screen = await ouvrir();
    await allumer(screen);
    await partir(screen);
    await entrer(screen, ISSA);
    await act(async () => { casser(); });
    await laisser(screen);
    pasVu(screen, 'sonnerie.echec', 'Issa reads a failure that is not theirs');
    await screen.laisserPoser();
    expect(screen.canPress(t('sonnerie.allumer'))).toBe(true);
    // Her « yes, warn me » was hers: a change in the settings turns nothing on for Issa.
    tel.fabricant = () => `${GOOGLE}issa`;
    await act(async () => { tel.reglage('granted'); });
    await laisser(screen);
    expect(sonnent(ISSA)).toEqual([]);
    screen.unmount();
  });

  it('she turns it off and leaves; the book answers once the next person has turned it on: theirs stays on', async () => {
    dejaEnMarche();
    tel.lacher = async () => false;
    const donner = retenir('/fulfillment/sonnerie/arreter');
    const screen = await ouvrir();
    await screen.press(t('fournisseur.nav_aide'));
    await screen.press(t('sonnerie.eteindre'));
    await partir(screen);
    await entrer(screen, ISSA);
    await screen.press(t('sonnerie.allumer'));
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'the walk is not on a ring turned on by the next person');
    await act(async () => { donner(); });
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'it says it is off, and Issa’s phone rings');
    expect(appareil.get(MARQUE)).toBe(CLE);
    screen.unmount();
  });

  it('she leaves while the page tells the book again: nothing more is asked for her', async () => {
    dejaEnMarche(AUTRE_CLE);
    const donner = retenir('/fulfillment/sonnerie');
    const screen = await ouvrir();
    await partir(screen);
    await act(async () => { donner(); });
    await laisser(screen);
    expect(demandes()).toEqual(['POST /', 'POST /arreter']);
    expect(tel.abonnement).toBeNull();
    screen.unmount();
  });

  it('a refused code: the way back to the door lets the phone go too', async () => {
    dejaEnMarche();
    livre.coupes.add(AWA);
    const screen = await ouvrir();
    await screen.press(t('fournisseur.code_ressaisir'));
    await laisser(screen);
    expect(tel.abonnement).toBeNull();
    expect([...appareil.keys()]).toEqual([]);
    screen.unmount();
  });

  it('she leaves in another tab: this one lets go as well', async () => {
    dejaEnMarche();
    const onglets = installerOnglets();
    const screen = await ouvrir();
    appareil.clear();
    await act(async () => { onglets.autreOnglet(null); });
    await laisser(screen);
    expect(tel.abonnement).toBeNull();
    screen.unmount();
  });

  it('a tab left behind, its ask still out, learns late that someone came in elsewhere: the ring turned on there stays on', async () => {
    const onglets = installerOnglets();
    const screen = await ouvrir();
    const donner = retenir('/fulfillment/sonnerie', 1);
    await allumer(screen);
    // In the other tab: « Me déconnecter », Issa's code, and « Me prévenir ici ».
    const ailleurs = `${GOOGLE}autre-onglet`;
    tel.permission = 'granted';
    tel.dejaAbonne(ailleurs, CLE);
    appareil.set(CLE_CODE, ISSA);
    appareil.set(MARQUE, CLE);
    await act(async () => { onglets.autreOnglet(CLE_CODE); });
    await laisser(screen);
    vu(screen, 'fournisseur.deconnecte_ailleurs', 'the walk is not at the door');
    await act(async () => { donner(); });
    await laisser(screen);
    expect(tel.abonnement?.endpoint, 'the phone turned on in the other tab holds nothing').toBe(ailleurs);
    expect(appareil.get(MARQUE)).toBe(CLE);
    expect(sonnent(), 'the book still rings this phone for her').toEqual([]);
    screen.unmount();
  });

  it('what someone who left kept on the phone is let go: at the door, and by the next person', async () => {
    tel.permission = 'granted';
    tel.dejaAbonne(`${GOOGLE}reste`, CLE);
    appareil.clear();
    const porte = await ouvrir();
    expect(tel.abonnement, 'at the door, the phone still holds an address').toBeNull();
    porte.unmount();

    tel.dejaAbonne(`${GOOGLE}reste-2`, CLE);
    appareil.set(CLE_CODE, ISSA);
    const screen = await ouvrir();
    expect(tel.abonnement, 'the next person inherited it').toBeNull();
    await screen.laisserPoser();
    expect(screen.canPress(t('sonnerie.allumer'))).toBe(true);
    expect(sonnent(ISSA)).toEqual([]);
    screen.unmount();
  });

  it('another supplier’s code typed over hers forgets that this phone rang for her', async () => {
    dejaEnMarche();
    appareil.delete(CLE_CODE);
    // Her tab never saw her code go: the door opens, the mark is still there.
    const screen = await ouvrir();
    appareil.set(CLE_CODE, AWA);
    appareil.set(MARQUE, CLE);
    await entrer(screen, ISSA);
    expect(sonnent(ISSA), 'her phone was put in his name without a word from him').toEqual([]);
    expect(appareil.has(MARQUE)).toBe(false);
    screen.unmount();
  });

  it('…and her own code typed again there keeps it on', async () => {
    dejaEnMarche();
    appareil.delete(CLE_CODE);
    const screen = await ouvrir();
    appareil.set(CLE_CODE, AWA);
    appareil.set(MARQUE, CLE);
    await entrer(screen, AWA);
    expect(appareil.get(MARQUE)).toBe(CLE);
    pasVu(screen, 'sonnerie.titre', 'it was on, and she is asked again');
    screen.unmount();
  });
});

describe('SONNERIE-1 — a refused code rings nowhere, and the page says so', () => {
  it('it was on, and the code was changed since: Aide no longer says it is on', async () => {
    dejaEnMarche();
    livre.coupes.add(AWA);
    livre.adresses.clear();
    const screen = await ouvrir();
    await screen.press(t('fournisseur.nav_aide'));
    pasVu(screen, 'sonnerie.allumee', 'it says it is on, and no order rings');
    vu(screen, 'fournisseur.code_refuse', 'it does not say why');
    screen.unmount();
  });

  it('cut while she is on Accueil: her tap is told it is the code, not her network', async () => {
    const screen = await ouvrir();
    livre.coupes.add(AWA);
    await allumer(screen);
    vu(screen, 'fournisseur.code_refuse', 'her tap does not say why it failed');
    pasVu(screen, 'sonnerie.echec', 'she is sent to look at her network');
    expect(tel.abonnement).toBeNull();
    screen.unmount();
  });

  it('…and the same when it is cut between the two asks', async () => {
    const screen = await ouvrir();
    tel.fabricant = () => { livre.coupes.add(AWA); return `${GOOGLE}trop-tard`; };
    await allumer(screen);
    vu(screen, 'fournisseur.code_refuse', 'her tap does not say why it failed');
    pasVu(screen, 'sonnerie.echec', 'she is sent to look at her network');
    expect(tel.abonnement).toBeNull();
    screen.unmount();
  });
});

describe('SONNERIE-1 — a later visit keeps it true', () => {
  it('it is on: Accueil says nothing, and the book is told this phone’s address again, once', async () => {
    const endpoint = dejaEnMarche();
    const screen = await ouvrir();
    pasVu(screen, 'sonnerie.titre', 'Accueil speaks of what already works');
    expect(demandes()).toEqual(['POST /']);
    expect(sonnent()).toEqual([endpoint]);
    screen.unmount();
  });

  it('the book had forgotten this phone: opening the page puts it back', async () => {
    const endpoint = dejaEnMarche();
    livre.adresses.clear();
    const screen = await ouvrir();
    expect(sonnent()).toEqual([endpoint]);
    screen.unmount();
  });

  it('no network at the visit: it stays on, and nothing is said', async () => {
    dejaEnMarche();
    livre.muettes.add('poser');
    const screen = await ouvrir();
    pasVu(screen, 'sonnerie.titre', 'a missed courtesy became an alarm');
    await screen.press(t('fournisseur.nav_aide'));
    vu(screen, 'sonnerie.allumee', 'Aide says it is off');
    screen.unmount();
  });

  it('the book signs with another key now: the phone subscribes again with it, by itself', async () => {
    dejaEnMarche(AUTRE_CLE);
    const screen = await ouvrir();
    expect(tel.abonnement!.cle).toBe(CLE);
    expect(sonnent()).toContain(tel.abonnement!.endpoint);
    expect(appareil.get(MARQUE)).toBe(CLE);
    pasVu(screen, 'sonnerie.titre', 'a repair nobody needs to hear about');
    screen.unmount();
  });

  it('the book holds six others now: Accueil says this phone no longer rings', async () => {
    dejaEnMarche();
    livre.pleine = true;
    const screen = await ouvrir();
    vu(screen, 'sonnerie.pleine', 'this phone went silent without a word');
    expect(tel.abonnement).toBeNull();
    expect(appareil.has(MARQUE)).toBe(false);
    screen.unmount();
  });

  it('the phone lost its address: a new one is asked for, by itself; when that fails, Accueil says so', async () => {
    dejaEnMarche();
    tel.abonnement = null;
    const screen = await ouvrir();
    expect(sonnent()).toContain(tel.abonnement!.endpoint);
    pasVu(screen, 'sonnerie.titre', 'a repair nobody needs to hear about');
    screen.unmount();

    tel.abonnement = null;
    tel.fabricant = () => { throw new Error('push service error'); };
    const apres = await ouvrir();
    vu(apres, 'sonnerie.echec', 'her phone went silent without a word');
    tel.fabricant = () => `${GOOGLE}revenu`;
    await apres.press(t('fournisseur.reessayer'));
    await laisser(apres);
    vu(apres, 'sonnerie.allumee', '« Réessayer » led nowhere');
    apres.unmount();
  });

  it('…asked for once, even when the settings change while the page is still looking', async () => {
    dejaEnMarche();
    tel.abonnement = null;
    const conteneur = (globalThis.navigator as unknown as { serviceWorker: { getRegistration: () => Promise<unknown> } }).serviceWorker;
    const vraie = conteneur.getRegistration;
    let donner!: () => void;
    const attente = new Promise<void>((r) => { donner = r; });
    conteneur.getRegistration = async () => { await attente; return vraie(); };
    const screen = await ouvrir();
    await act(async () => { tel.reglage('granted'); });
    await act(async () => { donner(); });
    await laisser(screen);
    expect(demandes()).toEqual(['GET /', 'POST /']);
    expect(sonnent()).toContain(tel.abonnement!.endpoint);
    screen.unmount();
  });

  it('blocked in the settings after it was on: Accueil says so; allowed again, it rings again by itself', async () => {
    dejaEnMarche();
    await act(async () => { tel.reglage('denied'); });
    const screen = await ouvrir();
    vu(screen, 'sonnerie.refusee', 'her phone went silent without a word');
    await act(async () => { tel.reglage('granted'); });
    await laisser(screen);
    pasVu(screen, 'sonnerie.refusee', 'it still says it is blocked');
    expect(sonnent()).toContain(tel.abonnement!.endpoint);
    screen.unmount();
  });

  it('allowed again, the page says it is at work: no button for a second ask beside its own', async () => {
    dejaEnMarche();
    await act(async () => { tel.reglage('denied'); });
    const screen = await ouvrir();
    await screen.laisserPoser();
    expect(screen.canPress(t('fournisseur.reessayer'))).toBe(true);
    const donner = retenir('/fulfillment/sonnerie');
    await act(async () => { tel.reglage('granted'); });
    await laisser(screen);
    pasVu(screen, 'sonnerie.refusee', 'it still says it is blocked');
    vu(screen, 'fournisseur.chargement', 'it does not say it is at work');
    await act(async () => { donner(); });
    await laisser(screen);
    expect(sonnent()).toContain(tel.abonnement!.endpoint);
    pasVu(screen, 'fournisseur.chargement', 'it says for ever that it is at work');
    screen.unmount();
  });

  it('blocked while the page is open: Accueil says so at once', async () => {
    dejaEnMarche();
    const screen = await ouvrir();
    await act(async () => { tel.reglage('denied'); });
    await laisser(screen);
    vu(screen, 'sonnerie.refusee', 'her phone went silent without a word');
    screen.unmount();
  });

  it('the browser forgot her yes: the page offers it again', async () => {
    dejaEnMarche();
    tel.reglage('default');
    const screen = await ouvrir();
    await screen.laisserPoser();
    expect(screen.canPress(t('sonnerie.allumer')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});

describe('SONNERIE-1 — phones that cannot, or not yet', () => {
  it('an iPhone in Safari: Accueil and Aide give the three steps, and no button that could not work', async () => {
    retirerTelephone();
    installerIphone(new Telephone(), false);
    const screen = await ouvrir();
    for (const cle of ['sonnerie.iphone', 'sonnerie.iphone_1', 'sonnerie.iphone_2', 'sonnerie.iphone_3']) vu(screen, cle, 'a step is missing on Accueil');
    expect(screen.canPress(t('sonnerie.allumer'))).toBe(false);
    expect(screen.shows(DEJA), 'the card says this phone warns her, and it cannot yet').toBe(false);
    await screen.press(t('fournisseur.nav_aide'));
    vu(screen, 'sonnerie.iphone_3', 'a step is missing in Aide');
    screen.unmount();
  });

  it('an iPhone too old to ring, home screen or not (before iOS 16.4): no steps for nothing, and Aide says what to do', async () => {
    for (const version of ['15_8_3', '16_3', '9_3']) {
      retirerTelephone();
      installerIphone(new Telephone(), false, version);
      const screen = await ouvrir();
      pasVu(screen, 'sonnerie.titre', `iOS ${version}: Accueil sends her through steps that lead nowhere`);
      await screen.press(t('fournisseur.nav_aide'));
      vu(screen, 'sonnerie.impossible_iphone', `iOS ${version}: Aide does not say it`);
      expect(screen.shows('Chrome'), `iOS ${version}: Chrome cannot do it either`).toBe(false);
      screen.unmount();
    }
    // The first that can, one whose name says 18 whatever its real version, and an iPad that passes for a Mac.
    for (const version of ['16_4', '16_10', '18_7', '26_1', null]) {
      retirerTelephone();
      installerIphone(new Telephone(), false, version);
      const screen = await ouvrir();
      vu(screen, 'sonnerie.iphone_1', `iOS ${version ?? '(an iPad)'}: the steps are not given`);
      screen.unmount();
    }
  });

  it('an iPhone that still cannot from its home screen is told so, and never sent to Chrome', async () => {
    installerIphone(tel, true, null);
    retirerPartie('PushManager');
    const screen = await ouvrir();
    await screen.press(t('fournisseur.nav_aide'));
    vu(screen, 'sonnerie.impossible_iphone', 'Aide does not say it');
    expect(screen.shows('Chrome')).toBe(false);
    screen.unmount();
  });

  it('an iPhone that opens Boutik+ from its home screen asks, and rings; a no there names the phone’s own settings', async () => {
    installerIphone(tel, true);
    const screen = await ouvrir();
    await screen.press(t('sonnerie.allumer'));
    await act(async () => { tel.repondre('denied'); });
    await laisser(screen);
    vu(screen, 'sonnerie.refusee_installee', 'it points at an address bar that is not there');
    pasVu(screen, 'sonnerie.refusee', 'it points at an address bar that is not there');
    await act(async () => { tel.reglage('granted'); });
    await laisser(screen);
    vu(screen, 'sonnerie.allumee', 'allowed, and nothing followed');
    screen.unmount();
  });

  it('a browser that cannot ring: Accueil does not speak of it, Aide says what to do instead', async () => {
    retirerTelephone();
    const screen = await ouvrir();
    pasVu(screen, 'sonnerie.titre', 'Accueil promises what this phone cannot do');
    await screen.press(t('fournisseur.nav_aide'));
    vu(screen, 'sonnerie.impossible', 'Aide says nothing');
    expect(demandes()).toEqual([]);
    screen.unmount();
  });

  it('a browser that has only part of it cannot ring either: many inside other apps are so', async () => {
    for (const partie of ['serviceWorker', 'PushManager', 'Notification'] as const) {
      installerTelephone(new Telephone());
      retirerPartie(partie);
      const screen = await ouvrir();
      pasVu(screen, 'sonnerie.titre', `without ${partie}, Accueil promises what this phone cannot do`);
      await screen.press(t('fournisseur.nav_aide'));
      vu(screen, 'sonnerie.impossible', `without ${partie}, Aide says nothing`);
      screen.unmount();
    }
    expect(demandes()).toEqual([]);
  });

  it('an Android phone that opens Boutik+ from its home screen: a no names the phone’s own settings', async () => {
    installerTelephone(tel, true);
    const screen = await ouvrir();
    await screen.press(t('sonnerie.allumer'));
    await act(async () => { tel.repondre('denied'); });
    await laisser(screen);
    vu(screen, 'sonnerie.refusee_installee', 'it points at an address bar that is not there');
    pasVu(screen, 'sonnerie.refusee', 'it points at an address bar that is not there');
    screen.unmount();
  });

  it('a page not connected to the service speaks of no ring', async () => {
    delete process.env['EXPO_PUBLIC_OFFER_BASE'];
    const screen = await ouvrir();
    await screen.press(t('fournisseur.nav_aide'));
    pasVu(screen, 'sonnerie.titre', 'it offers what it cannot do');
    screen.unmount();
  });

  it('the list is not read yet, or its code is refused: Accueil offers no ring over it', async () => {
    livre.coupes.add(AWA);
    const screen = await ouvrir();
    vu(screen, 'fournisseur.code_refuse', 'the walk is not on a refused code');
    pasVu(screen, 'sonnerie.titre', 'the ring is offered over a refused code');
    screen.unmount();
  });
});

describe('SONNERIE-1 — the ring and the page say the same thing', () => {
  it('the phone rings while Accueil is in front of her: the new order is there at once, not a minute later', async () => {
    const screen = await ouvrir();
    vu(screen, 'fournisseur.a_jour', 'the walk does not start from an empty list');
    livre.commandes = [commande('ord-neuve', 'Pagne tissé')];
    await act(async () => { tel.message({ sonnerie: 'nouvelle' }); });
    await laisser(screen);
    expect(screen.shows('Pagne tissé'), `her phone rang and the page says otherwise. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    pasVu(screen, 'fournisseur.a_jour', 'the page still says nothing waits for her');
    vu(screen, 'fournisseur.prochaines_actions', 'the ring took her away from what she was reading');
    screen.unmount();
  });

  it('…and the same on Commandes; a page nobody looks at reads nothing until it is in front of her', async () => {
    const doc = installerDocument();
    const screen = await ouvrir();
    await screen.press(t('fournisseur.onglet_commandes'));
    await laisser(screen);
    livre.commandes = [commande('ord-neuve', 'Pagne tissé')];
    await act(async () => { tel.message({ sonnerie: 'nouvelle' }); });
    await laisser(screen);
    expect(screen.shows('Pagne tissé'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);

    await act(async () => { doc.cacher(); });
    const lues = (): number => w.calls.filter((c) => c.path === '/fulfillment/mine').length;
    const avant = lues();
    await act(async () => { tel.message({ sonnerie: 'nouvelle' }); });
    await laisser(screen);
    expect(lues(), 'a hidden page read for nobody').toBe(avant);
    await act(async () => { doc.montrer(); });
    await laisser(screen);
    expect(lues()).toBe(avant + 1);
    screen.unmount();
  });

  it('she touches the notification: the page, wherever it was, shows the order with its « Accepter »', async () => {
    const screen = await ouvrir();
    await screen.press(t('fournisseur.nav_aide'));
    livre.commandes = [commande('ord-neuve', 'Pagne tissé')];
    await act(async () => { tel.message({ sonnerie: 'ouvrir' }); });
    await laisser(screen);
    expect(screen.shows('Pagne tissé'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.laisserPoser();
    expect(screen.canPress(t('fournisseur.etape_accepter')), 'the order is there and cannot be accepted').toBe(true);

    // From « En route » too: the new order waits under « À traiter ».
    await screen.press(t('fournisseur.onglet_en_route'));
    await laisser(screen);
    await act(async () => { tel.message({ sonnerie: 'ouvrir' }); });
    await laisser(screen);
    expect(screen.shows('Pagne tissé'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('at the door, a touched notification waits for her code, then shows the order; another message of the worker is not a ring', async () => {
    appareil.clear();
    livre.commandes = [commande('ord-neuve', 'Pagne tissé')];
    const screen = await ouvrir();
    await act(async () => { tel.message({ sonnerie: 'ouvrir' }); });
    await laisser(screen);
    vu(screen, 'fournisseur.porte_titre', 'the door left the screen');
    await entrer(screen, AWA);
    await screen.laisserPoser();
    expect(screen.canPress(t('fournisseur.etape_accepter')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    const avant = w.calls.length;
    await act(async () => { tel.message(null); tel.message({ autre: 'nouvelle' }); tel.message('nouvelle'); });
    await laisser(screen);
    expect(w.calls.length).toBe(avant);
    screen.unmount();
  });
});
