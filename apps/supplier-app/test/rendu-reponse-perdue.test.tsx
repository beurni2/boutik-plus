import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { pageAjout, pageFournisseur } from './fournisseurs-nav';
import { SCommandesReel } from '../src/commandes/screen';
import { SOperations } from '../src/operations/screen';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — REPONSE-PERDUE: no answer is not « it failed » ═══
 *
 * His founder's story: he cancels an order, withdraws one, admits or erases a
 * supplier, withdraws a course or acts on a reseller, and the answer does not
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

/** Holds the book's reads once armed, so the walk can see what is said while it reads again. */
function tenirLivre(): { armer: () => void; lacher: () => void } {
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  let arme = false;
  let lacher: () => void = () => undefined;
  const porte = new Promise<void>((r) => { lacher = r; });
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    if (arme && new URL(input).pathname === '/fulfillment/orders') await porte;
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
    const h = tenirLivre();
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
    const h = tenirLivre();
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

/** Holds his list's reads once armed, so the walk sees what is said while it reads again. */
function tenirListe(): { armer: () => void; lacher: () => void } {
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  let arme = false;
  let lacher: () => void = () => undefined;
  const porte = new Promise<void>((r) => { lacher = r; });
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    if (arme && new URL(input).pathname === '/fulfillment/supplier-codes') await porte;
    return viaWire(input, init);
  };
  return { armer: () => { arme = true; }, lacher: () => lacher() };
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
    const h = tenirListe();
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
    const h = tenirListe();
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
    const h = tenirListe();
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
