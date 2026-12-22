import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — REPONSE-PERDUE on the supplier's page ═══
 *
 * « Accepter la commande », « Accepter le colis » and « Je ne peux pas
 * fournir » said « … n'a pas marché. Réessayez. » whenever the answer did not
 * come back — when the act had often gone through, and a second press of a
 * refusal he never meant twice is no small thing. Now a lost answer says his
 * orders are read again, then what his list holds: done (« c'est bien passé »,
 * and the card has moved on), unchanged (« rien n'a changé », the act there
 * again), or unknown (the read again did not answer either — until a read
 * does). A clear refusal keeps its own sentence, with no read again. The
 * console's own words for this (they name « la console ») never reach his page.
 *
 * His book is doubled at `fetch` only, its doors as offer-service
 * fulfillment-do.ts answers them (accept and refuse are first-wins); « the act
 * went through but its answer was lost » is a door that does the act and
 * answers 503.
 * Bound: nothing here claims how anything LOOKS.
 */

const CODE = 'FOURN-PERDUE-1';
const PKG = 'pkg-perdue-1';
const T = '2026-12-21T08:00:00.000Z';
const PERDUE = { status: 503, json: { ok: false } };
const PAS_A_LUI = { status: 404, json: { ok: false, reason: 'not_yours_or_unknown' } };
const RELECTURE = t('fournisseur.reponse_relecture');
const PASSE = t('reponse.passe');
const RIEN = t('reponse.rien');
const INCONNU = t('fournisseur.reponse_inconnu');
const ACCEPTER_ECHEC = t('fournisseur.accepter_echec');
const REFUS_ECHEC = t('fournisseur.refus_echec');
const ACCEPTER = t('fournisseur.etape_accepter');
const ACCEPTER_COLIS = t('fournisseur.colis_accepter');
const REFUSER = t('fournisseur.refus_action');
const REFUSER_OUI = t('fournisseur.refus_oui');
const PHOTO = t('fournisseur.pret_photo');

interface Article { orderId: string; productName: string; productVersionId: string; colis?: true }
type Perte = 'fait' | 'rien' | 'panne';

const SEUL: Article[] = [{ orderId: 'ord-perdue-1', productName: 'Bazin', productVersionId: 'pv-bazin' }];
const COLIS: Article[] = [
  { orderId: 'c1', productName: 'Pagne wax', productVersionId: 'pv-wax', colis: true },
  { orderId: 'c2', productName: 'Sac en cuir', productVersionId: 'pv-sac', colis: true },
];

/**
 * His book. `perdus` names the acts whose answer is lost ONCE
 * (`accept:<id>`, `refuse:<id>`): `fait` — the book does the act, then 503;
 * `rien` — nothing kept, 503; `panne` — nothing kept, 503, and his list stops
 * answering too.
 */
function livre(articles: Article[], perdus: Map<string, Perte>) {
  const marques: Record<string, { acceptedAt?: string; refusedAt?: string }> = {};
  const etat = { panne: false };
  const marquer = (id: string, k: 'acceptedAt' | 'refusedAt'): void => {
    marques[id] = { ...marques[id], [k]: T };
  };
  const perdre = (cle: string, faire: () => void): typeof PERDUE | null => {
    const p = perdus.get(cle);
    if (p === undefined) return null;
    perdus.delete(cle);
    if (p === 'fait') faire();
    if (p === 'panne') etat.panne = true;
    return PERDUE;
  };
  const ligne = (a: Article) => ({
    orderId: a.orderId, productName: a.productName, productVersionId: a.productVersionId,
    offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: '2026-12-21T07:00:00.000Z', zoneTo: 'Gounghin', sellerBasePrice: 9_000,
    ...(marques[a.orderId] !== undefined ? { fulfillment: marques[a.orderId] } : {}),
    ...(a.colis ? { colis: { packageId: PKG, orderIds: articles.filter((x) => x.colis).map((x) => x.orderId) } } : {}),
  });
  const routes: Route[] = [
    (p) => (p === '/fulfillment/mine' ? (etat.panne ? PERDUE : { status: 200, json: { ok: true, orders: articles.map(ligne) } }) : null),
    (p) => (p === '/offers/mine' ? { status: 200, json: { items: [] } } : null),
    (p, b) => {
      if (p !== '/fulfillment/accept') return null;
      const id = String(b?.['orderId']);
      const perdue = perdre(`accept:${id}`, () => marquer(id, 'acceptedAt'));
      if (perdue !== null) return perdue;
      if (marques[id]?.refusedAt !== undefined) return { status: 409, json: { ok: false, reason: 'refusee' } };
      const status = marques[id]?.acceptedAt === undefined ? 'accepted' : 'already_accepted';
      if (status === 'accepted') marquer(id, 'acceptedAt');
      return { status: 200, json: { ok: true, status, acceptedAt: marques[id]!.acceptedAt } };
    },
    (p, b) => {
      if (p !== '/fulfillment/refuse') return null;
      const id = String(b?.['orderId']);
      const perdue = perdre(`refuse:${id}`, () => marquer(id, 'refusedAt'));
      if (perdue !== null) return perdue;
      const status = marques[id]?.refusedAt === undefined ? 'refused' : 'already_refused';
      if (status === 'refused') marquer(id, 'refusedAt');
      return { status: 200, json: { ok: true, status, refusedAt: T } };
    },
  ];
  return { marques, etat, routes };
}

/** Holds the reads of `path` once armed, so the walk can see what is said while his list is read again. */
function tenir(path: string): { armer: () => void; lacher: () => void } {
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  let arme = false;
  let lacher: () => void = () => undefined;
  const porte = new Promise<void>((r) => { lacher = r; });
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    if (arme && new URL(input).pathname === path) await porte;
    return viaWire(input, init);
  };
  return { armer: () => { arme = true; }, lacher: () => lacher() };
}

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

/** `portes` answer before his book does — a door's clear refusal. */
async function monter(articles: Article[], perdus: Map<string, Perte>, premier: string, portes: Route[] = []) {
  const l = livre(articles, perdus);
  const w = wire([...portes, ...l.routes]);
  const h = tenir('/fulfillment/mine');
  const s = await mountEcran(<FournisseurApp />);
  await s.press('Commandes');
  await s.laisserPoser();
  await attendre(s, () => s.canPress(premier), 'his order');
  return { l, w, h, s };
}

const envois = (w: Wire, path: string): unknown[] => w.calls.filter((c) => c.path === path).map((c) => c.body?.['orderId']);
const lectures = (w: Wire): number => w.calls.filter((c) => c.path === '/fulfillment/mine').length;
/** The console's own words name « la console »: never on his page. */
const motsDeLaConsole = (s: Screen): boolean => s.texts().some((x) => x.includes('console'));

beforeEach(() => {
  wiredEnv();
  storage({ 'boutik.fournisseur.code': CODE });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('REPONSE-PERDUE — « Accepter la commande »', () => {
  it('lost, but done: « on relit vos commandes », then « c’est bien passé », and the card is at the photo step', async () => {
    const { w, h, s } = await monter(SEUL, new Map([['accept:ord-perdue-1', 'fait']]), ACCEPTER);
    h.armer();
    await s.press(ACCEPTER);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ACCEPTER_ECHEC), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    await s.laisserPoser();
    expect(s.canPress(PHOTO), 'the card moved on by itself').toBe(true);
    expect(s.canPress(ACCEPTER)).toBe(false);
    expect(envois(w, '/fulfillment/accept'), 'sent once').toEqual(['ord-perdue-1']);
    expect(s.shows(ACCEPTER_ECHEC) || s.shows(RIEN) || s.shows(INCONNU) || s.shows(RELECTURE) || motsDeLaConsole(s)).toBe(false);
    s.unmount();
  });

  it('lost, and nothing kept: « rien n’a changé », the button is there, and the next press accepts', async () => {
    const { l, w, s } = await monter(SEUL, new Map([['accept:ord-perdue-1', 'rien']]), ACCEPTER);
    await s.press(ACCEPTER);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    await s.laisserPoser();
    expect(s.canPress(ACCEPTER), 'the act again').toBe(true);
    expect(s.shows(ACCEPTER_ECHEC) || s.shows(PASSE) || s.shows(INCONNU) || motsDeLaConsole(s)).toBe(false);
    await s.press(ACCEPTER);
    await s.laisserPoser();
    await attendre(s, () => s.canPress(PHOTO), 'the photo step');
    expect(envois(w, '/fulfillment/accept')).toEqual(['ord-perdue-1', 'ord-perdue-1']);
    expect(l.marques['ord-perdue-1']?.acceptedAt, 'ASK THE BOOK').toBe(T);
    expect(s.shows(RIEN)).toBe(false);
    s.unmount();
  });

  it('lost, and his list does not answer either: « on ne sait pas », until a read answers', async () => {
    const { l, s } = await monter(SEUL, new Map([['accept:ord-perdue-1', 'panne']]), ACCEPTER);
    await s.press(ACCEPTER);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows('Bazin'), 'his list stays').toBe(true);
    expect(s.shows(ACCEPTER_ECHEC) || s.shows(PASSE) || s.shows(RIEN) || motsDeLaConsole(s)).toBe(false);
    l.etat.panne = false;
    await s.press(t('operations.actualiser'));
    await attendre(s, () => !s.shows(INCONNU), 'the read he waited for says it');
    await s.laisserPoser();
    expect(s.canPress(ACCEPTER)).toBe(true);
    s.unmount();
  });

  it('an order that is not his is a clear answer: its own sentence, with no read again', async () => {
    const { w, s } = await monter(SEUL, new Map(), ACCEPTER, [(p) => (p === '/fulfillment/accept' ? PAS_A_LUI : null)]);
    const avant = lectures(w);
    await s.press(ACCEPTER);
    await attendre(s, () => s.shows(ACCEPTER_ECHEC), 'its own sentence');
    expect(lectures(w), 'no read again').toBe(avant);
    expect(s.shows(RELECTURE) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });
});

describe('REPONSE-PERDUE — « Accepter le colis »', () => {
  it('lost on its last article, but done: « c’est bien passé », and the parcel is at the photo step', async () => {
    const { w, h, s } = await monter(COLIS, new Map([['accept:c2', 'fait']]), ACCEPTER_COLIS);
    h.armer();
    await s.press(ACCEPTER_COLIS);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ACCEPTER_ECHEC), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    await s.laisserPoser();
    expect(s.canPress(PHOTO), 'the parcel moved on by itself').toBe(true);
    expect(envois(w, '/fulfillment/accept'), 'each article sent once').toEqual(['c1', 'c2']);
    expect(s.shows(ACCEPTER_ECHEC) || s.shows(RIEN) || s.shows(INCONNU) || s.shows(RELECTURE) || motsDeLaConsole(s)).toBe(false);
    s.unmount();
  });

  it('lost, and nothing kept: « rien n’a changé », what the book accepted is said, and the next press sends only the rest', async () => {
    const { l, w, s } = await monter(COLIS, new Map([['accept:c2', 'rien']]), ACCEPTER_COLIS);
    await s.press(ACCEPTER_COLIS);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.shows('1 article accepté sur 2.')).toBe(true);
    await s.laisserPoser();
    expect(s.canPress(ACCEPTER_COLIS), 'the act again').toBe(true);
    expect(s.shows(ACCEPTER_ECHEC) || s.shows(PASSE) || s.shows(INCONNU) || motsDeLaConsole(s)).toBe(false);
    await s.press(ACCEPTER_COLIS);
    await s.laisserPoser();
    await attendre(s, () => s.canPress(PHOTO), 'the photo step');
    expect(envois(w, '/fulfillment/accept')).toEqual(['c1', 'c2', 'c2']);
    expect(l.marques['c2']?.acceptedAt, 'ASK THE BOOK').toBe(T);
    s.unmount();
  });

  it('lost, and his list does not answer either: « on ne sait pas »', async () => {
    const { s } = await monter(COLIS, new Map([['accept:c2', 'panne']]), ACCEPTER_COLIS);
    await s.press(ACCEPTER_COLIS);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(ACCEPTER_ECHEC) || s.shows(PASSE) || s.shows(RIEN) || motsDeLaConsole(s)).toBe(false);
    s.unmount();
  });
});

describe('REPONSE-PERDUE — « Je ne peux pas fournir »', () => {
  it('lost, but done: « on relit vos commandes », then « c’est bien passé »; the card has left « Commandes » and the archive says so', async () => {
    const { w, h, s } = await monter(SEUL, new Map([['refuse:ord-perdue-1', 'fait']]), REFUSER);
    h.armer();
    await s.press(REFUSER);
    await s.press(REFUSER_OUI);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(t('fournisseur.refus_encours')) || s.shows(REFUS_ECHEC), 'a lost answer told as a failure, or still on its way').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.canPress(ACCEPTER) || s.canPress(REFUSER), 'the refused order still asks for his act').toBe(false);
    expect(envois(w, '/fulfillment/refuse'), 'refused once').toEqual(['ord-perdue-1']);
    expect(s.shows(REFUS_ECHEC) || s.shows(RIEN) || s.shows(INCONNU) || motsDeLaConsole(s)).toBe(false);
    await s.press('Historique');
    await attendre(s, () => s.shows('Vous avez refusé cette commande'), 'the archive says what he did');
    s.unmount();
  });

  it('lost, and nothing kept: « rien n’a changé », and both acts are there again', async () => {
    const { s } = await monter(SEUL, new Map([['refuse:ord-perdue-1', 'rien']]), REFUSER);
    await s.press(REFUSER);
    await s.press(REFUSER_OUI);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    await s.laisserPoser();
    expect(s.canPress(REFUSER), 'the act again').toBe(true);
    expect(s.canPress(ACCEPTER)).toBe(true);
    expect(s.shows(REFUS_ECHEC) || s.shows(PASSE) || s.shows(INCONNU) || motsDeLaConsole(s)).toBe(false);
    s.unmount();
  });

  it('lost, and his list does not answer either: « on ne sait pas »', async () => {
    const { s } = await monter(SEUL, new Map([['refuse:ord-perdue-1', 'panne']]), REFUSER);
    await s.press(REFUSER);
    await s.press(REFUSER_OUI);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(REFUS_ECHEC) || s.shows(PASSE) || s.shows(RIEN) || motsDeLaConsole(s)).toBe(false);
    s.unmount();
  });

  it('one article of a parcel, lost, nothing kept: « rien n’a changé » under that article, the parcel still asks to be accepted', async () => {
    const { s } = await monter(COLIS, new Map([['refuse:c1', 'rien']]), ACCEPTER_COLIS);
    await s.press(REFUSER, 0);
    await s.press(REFUSER_OUI);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    await s.laisserPoser();
    expect(s.canPress(REFUSER), 'the act again').toBe(true);
    expect(s.canPress(ACCEPTER_COLIS)).toBe(true);
    expect(s.shows(REFUS_ECHEC) || s.shows(PASSE) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });

  it('an order that is not his is a clear answer: its own sentence, with no read again', async () => {
    const { w, s } = await monter(SEUL, new Map(), REFUSER, [(p) => (p === '/fulfillment/refuse' ? PAS_A_LUI : null)]);
    const avant = lectures(w);
    await s.press(REFUSER);
    await s.press(REFUSER_OUI);
    await attendre(s, () => s.shows(REFUS_ECHEC), 'its own sentence');
    expect(lectures(w), 'no read again').toBe(avant);
    expect(s.shows(RELECTURE) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });
});
