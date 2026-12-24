import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { pageAjout, pageFournisseur } from './fournisseurs-nav';
import { bureauRevendeuses } from './revendeuses-nav';
import { SCommandesReel } from '../src/commandes/screen';
import { ConfierCoursier } from '../src/commandes/confier';
import { SOperations } from '../src/operations/screen';
import type { PaidOrderRow } from '../src/operations/service';
import type { LivraisonRow } from '../src/operations/dispatch-service';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — REPONSE-PERDUE: no answer is not « it failed » ═══
 *
 * His founder's story: he cancels an order, retires one, admits or erases a
 * supplier, retires a course or acts on a reseller, and the answer does not
 * come back (the line drops, the service answers 503). The console used to say
 * « ça n'a pas abouti, réessayez » — when the act had often gone through. He
 * tried again on something already done, or believed a cancel had not
 * happened. Now a lost answer says the console reads again, then what the book
 * holds: done (« c'est bien passé », and the page shows the new state),
 * unchanged (« rien n'a changé », the button is back), or unknown (the read
 * again did not answer either). A clear refusal keeps its own sentence.
 *
 * The book is doubled at `fetch` only; « the act went through but its answer
 * was lost » is a door that does the act and answers 503.
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS_SLOT = 'boutik.operateur.cle';
const RELECTURE = t('reponse.relecture');
const PASSE = t('reponse.passe');
const RIEN = t('reponse.rien');
const INCONNU = t('reponse.inconnu');
const PERDUE: { status: number; json: Record<string, unknown> } = { status: 503, json: { ok: false } };

const T = '2026-09-26T07:00:00.000Z';
const commande = (orderId: string, productName: string, fulfillment?: Record<string, unknown>) => ({
  orderId, productVersionId: `pv-${orderId}`, productName, productPhotoRef: '', offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY', paidAt: T, zoneTo: 'Gounghin', sellerBasePrice: 9_000,
  supplierId: 'sup-1', supplierResolved: true, registeredAt: T,
  ...(fulfillment !== undefined ? { fulfillment } : {}),
});
const ATTENTE = commande('ord-attente', 'Bazin riche');
const AUTRE = commande('ord-autre', 'Sac en cuir');
const ANNULEE = { ...ATTENTE, fulfillment: { refusedAt: '2026-09-26T12:00:00.000Z', refusPar: 'fondateur' } };

/** His book: `etat.rows` is what it holds; `etat.panne` makes its read fail. */
function livre(rows: unknown[]): { routes: Route[]; etat: { rows: unknown[]; panne: boolean } } {
  const etat = { rows, panne: false };
  return {
    etat,
    routes: [
      (p) => (p === '/fulfillment/orders' ? (etat.panne ? PERDUE : { status: 200, json: { ok: true, orders: etat.rows as never } }) : null),
      (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
      (p) => (p === '/fulfillment/order-evidence' ? { status: 404, json: { ok: false, reason: 'not_ready' } } : null),
    ],
  };
}

/** Holds the reads of `path` once armed, so the walk can see what is said while it reads again. */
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

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('REPONSE-PERDUE — « Annuler et rembourser »', () => {
  async function annuler(s: Screen): Promise<void> {
    await attendre(s, () => s.canPress('Bazin riche'), 'the book');
    await s.press('Bazin riche');
    await s.press('Annuler et rembourser');
    await s.press('Oui, annuler et rembourser');
  }

  it('lost, but done: « relit », then « c’est bien passé » with the order shown cancelled — never « n’a pas abouti »', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    const b = livre([ATTENTE, AUTRE]);
    const w = wire([
      (p) => (p === '/fulfillment/order/annuler' ? ((b.etat.rows = [ANNULEE, AUTRE]), PERDUE) : null),
      ...b.routes,
    ]);
    const h = tenir('/fulfillment/orders');
    const s = await mountEcran(<SCommandesReel />);
    await attendre(s, () => s.canPress('Bazin riche'), 'the book');
    h.armer();
    await annuler(s);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows("L'annulation n'a pas abouti. Réessayez."), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    await attendre(s, () => s.shows('Vous avez annulé cette commande. La cliente sera remboursée.'), 'the page shows the order cancelled');
    expect(s.canPress('Annuler et rembourser'), 'no cancel offered on a cancelled order').toBe(false);
    expect(w.calls.filter((c) => c.path === '/fulfillment/order/annuler'), 'sent once').toHaveLength(1);
    s.unmount();
  });

  it('lost, and the book shows nothing changed: « rien n’a changé », and the button is there again', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    const b = livre([ATTENTE]);
    wire([(p) => (p === '/fulfillment/order/annuler' ? PERDUE : null), ...b.routes]);
    const s = await mountEcran(<SCommandesReel />);
    await annuler(s);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Annuler et rembourser'), 'the button again').toBe(true);
    expect(s.shows(PASSE) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas »', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    const b = livre([ATTENTE]);
    wire([(p) => (p === '/fulfillment/order/annuler' ? ((b.etat.panne = true), PERDUE) : null), ...b.routes]);
    const s = await mountEcran(<SCommandesReel />);
    await annuler(s);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN)).toBe(false);
    s.unmount();
  });

  it('a clear refusal keeps its own sentence, with no read again', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    const b = livre([ATTENTE]);
    const w = wire([(p) => (p === '/fulfillment/order/annuler' ? { status: 409, json: { ok: false, reason: 'already_ready' } } : null), ...b.routes]);
    const s = await mountEcran(<SCommandesReel />);
    await annuler(s);
    await attendre(s, () => s.shows('Le colis est déjà prêt : il ne peut plus être annulé ici.'), 'the refusal said');
    const lectures = w.calls.filter((c) => c.path === '/fulfillment/orders').length;
    await s.settle();
    expect(w.calls.filter((c) => c.path === '/fulfillment/orders').length, 'no read again for a refusal').toBe(lectures);
    expect(s.shows(RELECTURE) || s.shows(RIEN)).toBe(false);
    s.unmount();
  });
});

describe('REPONSE-PERDUE — « Retirer cette commande »', () => {
  async function retirer(s: Screen): Promise<void> {
    await attendre(s, () => s.canPress('Bazin riche'), 'the book');
    await s.press('Bazin riche');
    await s.press('Retirer cette commande');
    await s.press('Oui, retirer');
  }

  it('lost, but done: « relit », then the page closes on the list, which says « c’est bien passé » and that the order left', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    const b = livre([ATTENTE, AUTRE]);
    wire([(p) => (p === '/fulfillment/order/retirer' ? ((b.etat.rows = [AUTRE]), PERDUE) : null), ...b.routes]);
    const h = tenir('/fulfillment/orders');
    const s = await mountEcran(<SCommandesReel />);
    await attendre(s, () => s.canPress('Bazin riche'), 'the book');
    h.armer();
    await retirer(s);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows("Cette commande n'a pas été retirée. Réessayez."), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE) && s.shows('Cette commande a quitté la liste.'), 'the list says it');
    expect(s.canPress('Bazin riche'), 'the order is gone from the list').toBe(false);
    expect(s.canPress('Sac en cuir'), 'the list is there').toBe(true);
    s.unmount();
  });

  it('lost, but done: while the list reads his book after it, his page says « c’est bien passé » only — never « rien n’a changé », never « Retirer » again', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    const b = livre([ATTENTE, AUTRE]);
    wire([(p) => (p === '/fulfillment/order/retirer' ? ((b.etat.rows = [AUTRE]), PERDUE) : null), ...b.routes]);
    const s = await mountEcran(<SCommandesReel />);
    await attendre(s, () => s.canPress('Bazin riche'), 'the book');
    // The read again answers; the list's own read that follows it is held, and his page stays open meanwhile.
    const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
    let lues = 0;
    let lacher: () => void = () => undefined;
    const porte = new Promise<void>((r) => { lacher = r; });
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (new URL(input).pathname === '/fulfillment/orders' && (lues += 1) > 1) await porte;
      return viaWire(input, init);
    };
    await retirer(s);
    await attendre(s, () => s.shows(PASSE), 'the book read again shows it done');
    expect(lues, 'the list reads his book after the read again').toBe(2);
    expect(s.shows(RIEN), '« rien n’a changé » beside « c’est bien passé »').toBe(false);
    expect(s.canPress('Retirer cette commande'), '« Retirer » offered again on an order already retired').toBe(false);
    lacher();
    await attendre(s, () => s.shows('Cette commande a quitté la liste.'), 'the list says it');
    s.unmount();
  });

  it('lost, and the order still in the book: « rien n’a changé », and « Retirer cette commande » is there again', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    const b = livre([ATTENTE]);
    wire([(p) => (p === '/fulfillment/order/retirer' ? PERDUE : null), ...b.routes]);
    const s = await mountEcran(<SCommandesReel />);
    await retirer(s);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Retirer cette commande')).toBe(true);
    s.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas »', async () => {
    storage({ [OPS_SLOT]: 'cle-ops' });
    const b = livre([ATTENTE]);
    wire([(p) => (p === '/fulfillment/order/retirer' ? ((b.etat.panne = true), PERDUE) : null), ...b.routes]);
    const s = await mountEcran(<SCommandesReel />);
    await retirer(s);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN)).toBe(false);
    s.unmount();
  });
});

/* ─────────────── His suppliers: admitting, a new code, erasing ─────────────── */

const OPS = 'cle-ops';
const PHOTOS_SLOT = 'boutik.photos.cle';
const CHAMP = 'Nom du fournisseur';
const CREER = 'Créer cet accès fournisseur';
const ECHEC_CREATION = "La création n'est pas passée. Réessayez.";
const ECHEC_SUPPRESSION = "La suppression n'a pas abouti. Réessayez.";

interface Fiche { supplierId: string; nom: string; mintedAt: string; revokedAt?: string; carteSeule?: true }

/** His supplier list as the book holds it: code rows and contact cards. `panne` fails both reads. */
function registre(fiches: Fiche[]) {
  const etat = { fiches: fiches.map((f) => ({ ...f })), panne: false };
  const commandes = new Map<string, string>();
  let dernier = 6;
  /** The book's admission: one number per command id; a repeated command gets its first admission back, name and all. */
  const admettre = (nom: string, commandId: string): Fiche => {
    const deja = commandes.get(commandId);
    const f = deja === undefined ? undefined : etat.fiches.find((x) => x.supplierId === deja);
    if (f !== undefined) return f;
    dernier += 1;
    const n: Fiche = { supplierId: `F-${String(dernier).padStart(4, '0')}`, nom: nom.trim(), mintedAt: '2026-12-08T08:00:00.000Z' };
    etat.fiches.push(n);
    commandes.set(commandId, n.supplierId);
    return n;
  };
  const lectures: Route[] = [
    (p) =>
      p === '/fulfillment/supplier-codes'
        ? etat.panne
          ? PERDUE
          : {
              status: 200,
              json: {
                ok: true,
                codes: etat.fiches.filter((f) => f.carteSeule !== true).map((f) => ({
                  supplierId: f.supplierId, mintedAt: f.mintedAt, revelable: true, ...(f.revokedAt !== undefined ? { revokedAt: f.revokedAt } : {}),
                })),
              },
            }
        : null,
    (p) =>
      p === '/fulfillment/supplier-contacts'
        ? etat.panne ? PERDUE : { status: 200, json: { ok: true, contacts: etat.fiches.map((f) => ({ supplierId: f.supplierId, name: f.nom, phone: '' })) } }
        : null,
    (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
  ];
  return { etat, admettre, lectures };
}

const monterFournisseurs = (): Promise<Screen> =>
  mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);

describe('REPONSE-PERDUE — « Créer cet accès fournisseur »', () => {
  it('lost, but done: « relit », then his new supplier’s page says « c’est bien passé » — never « n’est pas passée »', async () => {
    storage({ [OPS_SLOT]: OPS });
    const r = registre([]);
    wire([
      (p, b) => (p === '/fulfillment/supplier-code' ? (r.admettre(String(b?.['nom']), String(b?.['commandId'])), PERDUE) : null),
      ...r.lectures,
    ]);
    const h = tenir('/fulfillment/supplier-codes');
    const s = await monterFournisseurs();
    await s.settle();
    await pageAjout(s);
    await s.type('Awa Ouédraogo', CHAMP);
    h.armer();
    await s.press(CREER);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ECHEC_CREATION), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    // Her own page, under the number the book gave: the code is there to show.
    expect(s.texts(), `On screen: ${JSON.stringify(s.texts())}`).toEqual(expect.arrayContaining(['Awa Ouédraogo', 'F-0007', 'Accès actif']));
    expect(s.canPress('Voir le code')).toBe(true);
    expect(s.shows(ECHEC_CREATION)).toBe(false);
    expect(r.etat.fiches.map((f) => f.supplierId), 'ASK THE BOOK: one supplier').toEqual(['F-0007']);
    s.unmount();
  });

  it('lost, and his list shows nothing new: « rien n’a changé », and « Créer » is there again', async () => {
    storage({ [OPS_SLOT]: OPS });
    const r = registre([{ supplierId: 'F-0003', nom: 'Awa Ouédraogo', mintedAt: '2026-11-01T08:00:00.000Z' }]);
    wire([(p) => (p === '/fulfillment/supplier-code' ? PERDUE : null), ...r.lectures]);
    const s = await monterFournisseurs();
    await s.settle();
    await pageAjout(s);
    // The same name is already on his list: only a NEW number under it would be this admission.
    await s.type('Awa Ouédraogo', CHAMP);
    await s.press(CREER);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress(CREER), 'the act again').toBe(true);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(ECHEC_CREATION)).toBe(false);
    s.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas »', async () => {
    storage({ [OPS_SLOT]: OPS });
    const r = registre([]);
    wire([(p) => (p === '/fulfillment/supplier-code' ? ((r.etat.panne = true), PERDUE) : null), ...r.lectures]);
    const s = await monterFournisseurs();
    await s.settle();
    await pageAjout(s);
    await s.type('Awa Ouédraogo', CHAMP);
    await s.press(CREER);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(ECHEC_CREATION)).toBe(false);
    s.unmount();
  });
});

describe('REPONSE-PERDUE — « Redonner un code »', () => {
  const COUPEE: Fiche = { supplierId: 'F-0005', nom: 'Mariam Kaboré', mintedAt: '2026-11-01T08:00:00.000Z', revokedAt: '2026-11-20T08:00:00.000Z' };
  const redonner = (r: ReturnType<typeof registre>) => {
    const f = r.etat.fiches.find((x) => x.supplierId === 'F-0005');
    if (f === undefined) throw new Error('F-0005 left the book');
    f.mintedAt = '2026-12-08T09:00:00.000Z';
    delete f.revokedAt;
  };
  async function aller(s: Screen): Promise<void> {
    await s.settle();
    await pageFournisseur(s, 'Mariam Kaboré');
    await s.press('Redonner un code');
  }

  it('lost, but done: « relit », his products are walked back, then « c’est bien passé » and his access is open', async () => {
    storage({ [OPS_SLOT]: OPS });
    const r = registre([COUPEE]);
    const w = wire([
      (p, b) => (p === '/fulfillment/supplier-code' && b?.['supplierId'] === 'F-0005' ? (redonner(r), PERDUE) : null),
      (p) => (p === '/fulfillment/supplier-acces/suite' ? { status: 200, json: { ok: true, produits: 2 } } : null),
      ...r.lectures,
    ]);
    const h = tenir('/fulfillment/supplier-codes');
    const s = await monterFournisseurs();
    await s.settle();
    h.armer();
    await aller(s);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ECHEC_CREATION), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.texts()).toContain('Accès actif');
    expect(s.canPress('Voir le code'), 'the code he did not see can be shown').toBe(true);
    expect(
      w.calls.filter((c) => c.path === '/fulfillment/supplier-acces/suite').map((c) => c.body),
      'the products his cut retired are walked back, as after an answer',
    ).toEqual([{ supplierId: 'F-0005', acte: 'mint' }]);
    expect(s.shows("Son accès est rendu, mais certains de ses produits ne sont pas encore remis en vente.")).toBe(false);
    s.unmount();
  });

  it('lost, but done, and the products walk does not answer: it is said on his page with « Terminer »', async () => {
    storage({ [OPS_SLOT]: OPS });
    const r = registre([COUPEE]);
    wire([
      (p, b) => (p === '/fulfillment/supplier-code' && b?.['supplierId'] === 'F-0005' ? (redonner(r), PERDUE) : null),
      (p) => (p === '/fulfillment/supplier-acces/suite' ? PERDUE : null),
      ...r.lectures,
    ]);
    const s = await monterFournisseurs();
    await aller(s);
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.texts()).toContain("Son accès est rendu, mais certains de ses produits ne sont pas encore remis en vente.");
    expect(s.canPress('Terminer')).toBe(true);
    s.unmount();
  });

  it('lost, and his row unchanged: « rien n’a changé », and « Redonner un code » is there again — no walk', async () => {
    storage({ [OPS_SLOT]: OPS });
    const r = registre([COUPEE]);
    const w = wire([(p) => (p === '/fulfillment/supplier-code' ? PERDUE : null), ...r.lectures]);
    const s = await monterFournisseurs();
    await aller(s);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Redonner un code')).toBe(true);
    expect(w.calls.some((c) => c.path === '/fulfillment/supplier-acces/suite'), 'a walk for a code never given').toBe(false);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(ECHEC_CREATION)).toBe(false);
    s.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas »', async () => {
    storage({ [OPS_SLOT]: OPS });
    const r = registre([COUPEE]);
    wire([(p) => (p === '/fulfillment/supplier-code' ? ((r.etat.panne = true), PERDUE) : null), ...r.lectures]);
    const s = await monterFournisseurs();
    await aller(s);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(ECHEC_CREATION)).toBe(false);
    s.unmount();
  });
});

describe('REPONSE-PERDUE — « Supprimer définitivement », and a card left alone', () => {
  const COUPEE: Fiche = { supplierId: 'F-0005', nom: 'Mariam Kaboré', mintedAt: '2026-11-01T08:00:00.000Z', revokedAt: '2026-11-20T08:00:00.000Z' };
  const AUTRE: Fiche = { supplierId: 'F-0002', nom: 'Salif Ouédraogo', mintedAt: '2026-10-01T08:00:00.000Z' };
  const CARTE: Fiche = { supplierId: 'F-0004', nom: 'Rasmata Zongo', mintedAt: '2026-10-01T08:00:00.000Z', carteSeule: true };
  /** The erase door: the read-only sweep answers, then the erase page does `faire` and its answer is lost. */
  const effacer = (faire: () => void): Route => (p, b) => {
    if (p !== '/fulfillment/supplier/effacer') return null;
    if (b?.['etape'] === 'verifier') return { status: 200, json: { ok: true, supplierId: b['supplierId'], verifie: true } };
    faire();
    return PERDUE;
  };
  const sans = (r: ReturnType<typeof registre>, id: string) => () => { r.etat.fiches = r.etat.fiches.filter((f) => f.supplierId !== id); };
  async function supprimer(s: Screen): Promise<void> {
    await s.settle();
    await pageFournisseur(s, 'Mariam Kaboré');
    await s.press('Supprimer définitivement');
    await s.press('Oui, tout effacer');
  }

  it('lost, but done: « relit », then his page closes on the list, which says « c’est bien passé » — never « n’a pas abouti »', async () => {
    storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: 'cle-photos' });
    const r = registre([AUTRE, COUPEE]);
    wire([effacer(sans(r, 'F-0005')), ...r.lectures]);
    const h = tenir('/fulfillment/supplier-codes');
    const s = await monterFournisseurs();
    await s.settle();
    h.armer();
    await supprimer(s);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ECHEC_SUPPRESSION), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.canPress('Mariam Kaboré'), 'the erased supplier is gone from the list').toBe(false);
    expect(s.canPress('Salif Ouédraogo'), 'the list is there').toBe(true);
    expect(s.shows(ECHEC_SUPPRESSION)).toBe(false);
    s.unmount();
  });

  it('lost, and he is still on the list: « rien n’a changé », and the erase is there again', async () => {
    storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: 'cle-photos' });
    const r = registre([COUPEE]);
    wire([effacer(() => undefined), ...r.lectures]);
    const s = await monterFournisseurs();
    await supprimer(s);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Supprimer définitivement')).toBe(true);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(ECHEC_SUPPRESSION)).toBe(false);
    s.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas »', async () => {
    storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: 'cle-photos' });
    const r = registre([COUPEE]);
    wire([effacer(() => { r.etat.panne = true; }), ...r.lectures]);
    const s = await monterFournisseurs();
    await supprimer(s);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(ECHEC_SUPPRESSION)).toBe(false);
    s.unmount();
  });

  it('a card left alone: lost but done says « c’est bien passé » with « Carte effacée »; lost and unchanged says « rien n’a changé » on the card', async () => {
    storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: 'cle-photos' });
    const r = registre([AUTRE, CARTE]);
    let faite = false;
    wire([effacer(() => { if (faite) r.etat.fiches = r.etat.fiches.filter((f) => f.supplierId !== 'F-0004'); }), ...r.lectures]);
    const s = await monterFournisseurs();
    await attendre(s, () => s.canPress('Effacer cette carte'), 'the card left alone');
    await s.press('Effacer cette carte');
    await s.press('Oui, tout effacer');
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé » on the card');
    expect(s.texts()).toContain('Rasmata Zongo');
    expect(s.canPress('Effacer cette carte'), 'the act again').toBe(true);
    expect(s.shows(ECHEC_SUPPRESSION)).toBe(false);

    faite = true;
    await s.press('Effacer cette carte');
    await s.press('Oui, tout effacer');
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.texts()).toContain('Carte effacée. Son nom et son numéro ne sont plus ici.');
    expect(s.shows('Rasmata Zongo')).toBe(false);
    s.unmount();
  });

  it('a card left alone, lost, and the list cannot be read again: « on ne sait pas » above the list', async () => {
    storage({ [OPS_SLOT]: OPS, [PHOTOS_SLOT]: 'cle-photos' });
    const r = registre([AUTRE, CARTE]);
    wire([effacer(() => { r.etat.panne = true; }), ...r.lectures]);
    const s = await monterFournisseurs();
    await attendre(s, () => s.canPress('Effacer cette carte'), 'the card left alone');
    await s.press('Effacer cette carte');
    await s.press('Oui, tout effacer');
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(ECHEC_SUPPRESSION)).toBe(false);
    // The next read that answers is the one he was told to wait for: the list says it, and the sentence goes.
    r.etat.panne = false;
    await s.press('Réessayer');
    await attendre(s, () => s.canPress('Salif Ouédraogo'), 'the list read again');
    expect(s.shows(INCONNU), 'a read that answered, under « la console n’a pas pu relire »').toBe(false);
    s.unmount();
  });
});

/* ─────────────── « Confier »: a course retired from Séra's board ─────────────── */

describe('REPONSE-PERDUE — « Retirer la course » on « Confier »', () => {
  const CLE_SLOT = 'boutik.coursiers.cle';
  const ECHEC_COURSE = "Cette course n'a pas été retirée. Réessayez.";
  const ROW = commande('ord-course', 'Pagne tissé') as PaidOrderRow;
  const ARTICLE = { ...commande('ord-colis-b', 'Pagne tissé'), colis: { packageId: 'col-1', orderIds: ['ord-colis-a', 'ord-colis-b'] } } as PaidOrderRow;
  const BUYER = (orderId: string): LivraisonRow => ({
    orderId, state: 'paid', createdAt: T, contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: 'Portail vert' }, productVersionId: `pv-${orderId}`, zoneTo: 'Gounghin',
  });
  const SANS_MOT = { status: 503, json: { ok: false } };
  /** The course as the board shows it while a rider has it. */
  const affectation = (orderId: string) => ({
    ackDeadline: T, assignedAt: T, assignmentId: `asg-${orderId}`, correlationId: `corr-asg-${orderId}`, dispatcherId: 'fondateur',
    lease: { riderId: 'rider-boss', taskId: `task-${orderId}`, version: 1 }, orderId, riderId: 'rider-boss', status: 'acknowledged', taskId: `task-${orderId}`,
  });
  const manifeste = (orderId: string) => {
    const arret = (kind: string) => ({ stopId: `${kind}-asg-${orderId}`, kind, assignmentId: `asg-${orderId}`, taskId: `task-${orderId}`, orderId });
    return {
      id: 'man-rider-boss', riderId: 'rider-boss', version: 1, orderedStops: [`ramassage-asg-${orderId}`, `livraison-asg-${orderId}`], custodyInventory: [], status: 'active',
      stops: [arret('ramassage'), arret('livraison')], currentStop: arret('ramassage'), custodyReadings: [{ orderId, reading: 'inconnue', asOf: null }],
    };
  };
  /** Séra's board, read after read: `lectures[i]` is the i-th read (the last one repeats) — the course on it, absent, or a read that fails. */
  function tableau(orderId: string, lectures: ('avec' | 'sans' | 'panne')[]): Route {
    let n = 0;
    return (path) => {
      if (path !== '/ops/board') return null;
      const quoi = lectures[Math.min(n++, lectures.length - 1)];
      if (quoi === 'panne') return SANS_MOT;
      const avec = quoi === 'avec';
      return {
        status: 200,
        json: {
          ok: true,
          board: {
            queued: [], riders: [], assignments: avec ? [affectation(orderId)] : [], aReprogrammer: [], enDeuxiemePassage: [],
            manifestes: avec ? { 'rider-boss': manifeste(orderId) } : {}, finDeService: {}, colisEnCourse: {},
          },
        },
      };
    };
  }
  /** The compose door, answering the certified refusal: this order already has a course at Séra. */
  const dejaUneCourse: Route = (path) =>
    path === '/ops/task' ? { status: 409, json: { ok: false, reason: 'order_already_has_task', taskId: 'task-x', status: 'assigned' } } : null;
  const retraits = (w: ReturnType<typeof wire>) => w.calls.filter((c) => c.path === '/ops/order/retirer' && c.method === 'POST');

  beforeEach(() => {
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    storage({ [CLE_SLOT]: 'cle-sera' });
  });
  afterEach(() => {
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  });

  async function retirerApresRefus(s: Screen): Promise<void> {
    await s.settle();
    await s.press('Créer la course');
    await s.press('Retirer la course');
    await s.press('Oui, retirer');
  }

  it('lost (an answer with no word in it), and the board never showed the course: « on ne sait pas », and the act is there again — never « pas été retirée »', async () => {
    const w = wire([tableau('ord-course', ['sans']), dejaUneCourse, (p) => (p === '/ops/order/retirer' ? SANS_MOT : null)]);
    const s = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER('ord-course')} />);
    await retirerApresRefus(s);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(retraits(w)).toHaveLength(1);
    expect(s.shows(ECHEC_COURSE), 'a lost answer told as a failure').toBe(false);
    expect(s.canPress('Retirer la course'), 'Séra’s « retirer » ends the same way when sent again').toBe(true);
    expect(s.shows(PASSE) || s.shows(RIEN)).toBe(false);
    s.unmount();
  });

  it('lost (no answer at all), and the board read again shows the course: « rien n’a changé », and the act is there again', async () => {
    wire([tableau('ord-course', ['sans', 'avec']), dejaUneCourse]);
    // The « retirer » never answers: the line drops.
    const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (new URL(input).pathname === '/ops/order/retirer') throw new TypeError('Network request failed');
      return viaWire(input, init);
    };
    const s = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER('ord-course')} />);
    await retirerApresRefus(s);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Retirer la course')).toBe(true);
    expect(s.shows(ECHEC_COURSE) || s.shows('Séra ne répond pas. Réessayez.')).toBe(false);
    s.unmount();
  });

  it('lost, and the board read again fails too: « on ne sait pas »', async () => {
    wire([tableau('ord-course', ['sans', 'panne']), dejaUneCourse, (p) => (p === '/ops/order/retirer' ? SANS_MOT : null)]);
    const s = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER('ord-course')} />);
    await retirerApresRefus(s);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(ECHEC_COURSE)).toBe(false);
    s.unmount();
  });

  it('a bag the board showed with its rider, lost, and gone when read again: « relit », then « c’est bien passé » and the bag is retired', async () => {
    const retirer: Route = (p, b) =>
      p !== '/ops/order/retirer' ? null
      : b?.['colisEntier'] === true ? SANS_MOT
      : { status: 409, json: { ok: false, reason: 'colis_en_course', orderIds: ['ord-colis-a', 'ord-colis-b'] } };
    const w = wire([tableau('ord-colis-b', ['sans', 'avec', 'sans']), dejaUneCourse, retirer]);
    const h = tenir('/ops/board');
    const s = await mountEcran(<ConfierCoursier row={ARTICLE} buyer={BUYER('ord-colis-b')} />);
    await retirerApresRefus(s);
    // Refused by name; the board read again shows the bag with its rider.
    await attendre(s, () => s.canPress('Retirer tout le colis'), 'the bag offered whole');
    h.armer();
    await s.press('Retirer tout le colis');
    await s.press('Oui, retirer');
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ECHEC_COURSE), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.shows('Le colis est retiré du tableau Séra')).toBe(true);
    expect(retraits(w).map((c) => c.body?.['colisEntier'])).toEqual([undefined, true]);
    expect(s.canPress('Retirer tout le colis')).toBe(false);
    s.unmount();
  });

  it('a refusal Séra names keeps its own sentence, with no read again', async () => {
    const w = wire([tableau('ord-course', ['sans']), dejaUneCourse, (p) => (p === '/ops/order/retirer' ? { status: 409, json: { ok: false, reason: 'custody_begun', orderIds: ['ord-course'] } } : null)]);
    const s = await mountEcran(<ConfierCoursier row={ROW} buyer={BUYER('ord-course')} />);
    await retirerApresRefus(s);
    await attendre(s, () => s.shows(ECHEC_COURSE), 'the refusal said');
    const lectures = w.calls.filter((c) => c.path === '/ops/board').length;
    await s.settle();
    expect(w.calls.filter((c) => c.path === '/ops/board').length, 'no read again for a refusal').toBe(lectures);
    expect(s.shows(RELECTURE) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });
});

describe('REPONSE-PERDUE — a reseller act: « Couper l’accès », « Rouvrir l’accès », her code', () => {
  const CLE_C = 'cle-c-perdue';
  const ACTE_ECHEC = "Ça n'a pas abouti. Réessayez.";
  /** « Her row cannot tell » — and « Voir le code » shows the code the book holds now, whichever it is. */
  const INCERTAIN = t('comptes.code_incertain');
  const compte = (accountId: string, name: string, state: string, code = false, revelable = code): Record<string, unknown> => ({
    accessCodePending: code, accessCodeRevelable: revelable, accountId, createdAt: '2026-09-20T08:00:00.000Z',
    email: `${accountId}@exemple.bf`, name, phone: '+22670000000', state,
  });
  /** Shop+'s roster as a book: `etat.comptes` is what it holds, `etat.panne` makes its read fail. */
  function registre(comptes: Record<string, unknown>[]) {
    const etat = { comptes, panne: false };
    const routes: Route[] = [
      (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
      (p) => (p === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [] } } : null),
      (p) => (p === '/fulfillment/supplier-codes' ? { status: 200, json: { ok: true, codes: [] } } : null),
      (p) => (p === '/reseller/accounts' ? (etat.panne ? PERDUE : { status: 200, json: { ok: true, accounts: etat.comptes } }) : null),
      (p) =>
        p === '/reseller/suivi'
          ? {
              status: 200,
              json: {
                ok: true,
                total: etat.comptes.length,
                lignes: etat.comptes.map((c) => ({ accountId: c['accountId'], incomplet: false, name: c['name'], netFcfa: 0, state: c['state'], ventes: 0 })),
              },
            }
          : null,
    ];
    /** Her row in the book, moved as an act that went through moves it. */
    const bouger = (accountId: string, champs: Record<string, unknown>): void => {
      etat.comptes = etat.comptes.map((c) => (c['accountId'] === accountId ? { ...c, ...champs } : c));
    };
    return { etat, routes, bouger };
  }
  const lus = (w: ReturnType<typeof wire>, path: string) => w.calls.filter((c) => c.path === path && c.method === 'GET').length;

  beforeEach(() => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    storage({ [OPS_SLOT]: 'cle-ops', 'boutik.livraisons.cle': CLE_C });
  });
  afterEach(() => {
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
  });

  async function saPage(nom: string): Promise<Screen> {
    const s = await mountEcran(<SOperations zone="revendeuses" opsKey="cle-ops" onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);
    await bureauRevendeuses(s);
    await attendre(s, () => s.canPress(nom), 'her row');
    await s.press(nom);
    await s.settle();
    return s;
  }

  it('« Couper l’accès » lost, but done: « relit », then « c’est bien passé », her access shown cut and « Rouvrir » offered — never « n’a pas abouti »', async () => {
    const b = registre([compte('rs-0001', 'Awa', 'active')]);
    const w = wire([(p) => (p === '/reseller/accounts/pause' ? (b.bouger('rs-0001', { state: 'paused' }), PERDUE) : null), ...b.routes]);
    const s = await saPage('Awa');
    const suivisAvant = lus(w, '/reseller/suivi');
    const h = tenir('/reseller/accounts');
    h.armer();
    await s.press("Couper l'accès");
    await s.press("Oui, couper l'accès");
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ACTE_ECHEC), 'a lost answer told as a failure').toBe(false);
    // « Actualiser la liste » meanwhile never takes the read his act waits for.
    const comptesLus = lus(w, '/reseller/accounts');
    await s.press('Actualiser la liste');
    expect(lus(w, '/reseller/accounts'), 'a second read put the act\'s own aside').toBe(comptesLus);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.shows('Accès coupé'), 'her page shows her access cut').toBe(true);
    expect(s.canPress("Rouvrir l'accès"), 'the act her new state offers').toBe(true);
    expect(s.shows(ACTE_ECHEC) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    expect(w.calls.filter((c) => c.path === '/reseller/accounts/pause'), 'sent once').toHaveLength(1);
    await attendre(s, () => lus(w, '/reseller/suivi') > suivisAvant, 'her sales board read again');
    s.unmount();
  });

  it('« Rouvrir l’accès » lost (no answer at all), and her access still cut: « rien n’a changé », and « Rouvrir » is there again', async () => {
    const b = registre([compte('rs-0003', 'Mariam', 'paused')]);
    wire(b.routes);
    // The line drops: « Rouvrir » never answers.
    const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      if (new URL(input).pathname === '/reseller/accounts/resume') throw new TypeError('Network request failed');
      return viaWire(input, init);
    };
    const s = await saPage('Mariam');
    await s.press("Rouvrir l'accès");
    await s.press("Oui, rouvrir l'accès");
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.shows('Accès coupé')).toBe(true);
    expect(s.canPress("Rouvrir l'accès"), 'the button again').toBe(true);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(ACTE_ECHEC)).toBe(false);
    s.unmount();
  });

  it('« Couper l’accès » lost, and the roster read again fails too: « on ne sait pas »; the next read that answers lets it go', async () => {
    const b = registre([compte('rs-0001', 'Awa', 'active')]);
    wire([(p) => (p === '/reseller/accounts/pause' ? ((b.etat.panne = true), PERDUE) : null), ...b.routes]);
    const s = await saPage('Awa');
    await s.press("Couper l'accès");
    await s.press("Oui, couper l'accès");
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(ACTE_ECHEC)).toBe(false);
    b.etat.panne = false;
    await s.press('Réessayer');
    await attendre(s, () => s.shows('Accès ouvert'), 'her row read again');
    expect(s.shows(INCONNU), 'the read it told him to wait for has come').toBe(false);
    expect(s.canPress("Couper l'accès")).toBe(true);
    s.unmount();
  });

  it('« Donner son code » lost, but the book made it: « c’est bien passé », her code shown waiting, and « Voir le code » offered', async () => {
    const b = registre([compte('rs-0002', 'Fati', 'pending_access')]);
    const w = wire([(p) => (p === '/reseller/accounts/access-code' ? (b.bouger('rs-0002', { accessCodePending: true, accessCodeRevelable: true }), PERDUE) : null), ...b.routes]);
    const s = await saPage('Fati');
    await s.press('Donner son code');
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.shows('Code déjà donné, pas encore utilisé')).toBe(true);
    expect(s.canPress('Voir le code'), 'the code the book made, to be seen again').toBe(true);
    expect(s.shows(ACTE_ECHEC) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    expect(w.calls.filter((c) => c.path === '/reseller/accounts/access-code'), 'sent once').toHaveLength(1);
    s.unmount();
  });

  it('« Donner son code » lost, and no code waits: « rien n’a changé », and « Donner son code » is there again', async () => {
    const b = registre([compte('rs-0002', 'Fati', 'pending_access')]);
    wire([(p) => (p === '/reseller/accounts/access-code' ? PERDUE : null), ...b.routes]);
    const s = await saPage('Fati');
    await s.press('Donner son code');
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Donner son code'), 'the button again').toBe(true);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(ACTE_ECHEC)).toBe(false);
    s.unmount();
  });

  it('a new code over one the book could not show back, lost, and a code it can show waits now: « c’est bien passé »', async () => {
    const b = registre([compte('rs-0002', 'Fati', 'pending_access', true, false)]);
    wire([(p) => (p === '/reseller/accounts/access-code' ? (b.bouger('rs-0002', { accessCodeRevelable: true }), PERDUE) : null), ...b.routes]);
    const s = await saPage('Fati');
    expect(s.canPress('Voir le code'), 'an older code is never shown back').toBe(false);
    await s.press('Donner un nouveau code');
    await s.press('Oui, un nouveau code');
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.canPress('Voir le code'), 'the new code, to be seen again').toBe(true);
    expect(s.shows(RIEN) || s.shows(INCONNU) || s.shows(INCERTAIN)).toBe(false);
    s.unmount();
  });

  it('a new code over one the book shows back, lost: her row cannot tell which waits, so neither « passé » nor « rien » — he is sent to « Voir le code », never to make yet another code', async () => {
    const b = registre([compte('rs-0002', 'Fati', 'pending_access', true)]);
    const w = wire([(p) => (p === '/reseller/accounts/access-code' ? PERDUE : null), ...b.routes]);
    const s = await saPage('Fati');
    await s.press('Donner un nouveau code');
    await s.press('Oui, un nouveau code');
    await attendre(s, () => s.shows(INCERTAIN), 'no answer, and nothing claimed');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(INCONNU) || s.shows(ACTE_ECHEC)).toBe(false);
    expect(s.shows(t('comptes.voir_echec')), '« Réessayez » here sends him to make yet another code').toBe(false);
    // The book keeps only its latest code (Shop+ reseller-accounts-do.ts: each
    // new code overwrites the one it shows back), so the act the sentence
    // names shows the code that works. Its door has no recorded answer yet,
    // so this walk stops at the act being there to press.
    expect(s.canPress('Voir le code'), 'the act the sentence names').toBe(true);
    expect(w.calls.filter((c) => c.path === '/reseller/accounts/access-code'), 'no second new code').toHaveLength(1);
    s.unmount();
  });

  it('a clear refusal keeps its own sentence, with no « Pas de réponse »', async () => {
    const b = registre([compte('rs-0001', 'Awa', 'active')]);
    wire([(p) => (p === '/reseller/accounts/pause' ? { status: 409, json: { ok: false, reason: 'wrong_state', state: 'pending_access' } } : null), ...b.routes]);
    const s = await saPage('Awa');
    await s.press("Couper l'accès");
    await s.press("Oui, couper l'accès");
    await attendre(s, () => s.shows(ACTE_ECHEC), 'the refusal said');
    expect(s.shows(RELECTURE) || s.shows(PASSE) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });
});
