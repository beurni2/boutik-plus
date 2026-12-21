import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { pageFournisseur } from './fournisseurs-nav';
import { SCommandesReel } from '../src/commandes/screen';
import { SOperations } from '../src/operations/screen';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — REPONSE-PERDUE: four more of his acts ═══
 *
 * « Couper l'accès » on a supplier's page, his card for a supplier (on that
 * supplier's page and on an order's page), and « Noter : j'ai appelé ». Each
 * said « … pas passé(e), réessayez » whenever the answer did not come back —
 * when the act had often gone through. Now a lost answer says the console
 * reads again, then what the book holds: done (« c'est bien passé », and the
 * page shows the new state), unchanged (« rien n'a changé », the act is there
 * again), or unknown (the read again did not answer either). A clear refusal
 * keeps its own sentence, with no read again.
 *
 * The book is doubled at `fetch` only, its doors as offer-service
 * fulfillment-do.ts answers them; « the act went through but its answer was
 * lost » is a door that does the act and answers 503.
 * Bound: nothing here claims how anything LOOKS.
 */

const OPS_SLOT = 'boutik.operateur.cle';
const OPS = 'cle-ops';
const RELECTURE = t('reponse.relecture');
const PASSE = t('reponse.passe');
const RIEN = t('reponse.rien');
const INCONNU = t('reponse.inconnu');
const PERDUE = { status: 503, json: { ok: false } };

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
  storage({ [OPS_SLOT]: OPS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

/* ─────────────── His suppliers: « Couper l'accès », and his card on the supplier's page ─────────────── */

interface Fiche { supplierId: string; nom: string; telephone: string; revokedAt?: string }

/** His supplier list as the book holds it — code rows and cards; `panne` fails both reads. */
function registre(fiches: Fiche[]) {
  const etat = { fiches: fiches.map((f) => ({ ...f })), panne: false };
  const lectures: Route[] = [
    (p) =>
      p === '/fulfillment/supplier-codes'
        ? etat.panne
          ? PERDUE
          : {
              status: 200,
              json: {
                ok: true,
                codes: etat.fiches.map((f) => ({
                  supplierId: f.supplierId, mintedAt: '2026-11-01T08:00:00.000Z', revelable: true, ...(f.revokedAt !== undefined ? { revokedAt: f.revokedAt } : {}),
                })),
              },
            }
        : null,
    (p) =>
      p === '/fulfillment/supplier-contacts'
        ? etat.panne ? PERDUE : { status: 200, json: { ok: true, contacts: etat.fiches.map((f) => ({ supplierId: f.supplierId, name: f.nom, phone: f.telephone })) } }
        : null,
    (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
  ];
  return { etat, lectures };
}

const AWA: Fiche = { supplierId: 'F-0003', nom: 'Awa Ouédraogo', telephone: '' };
const monterFournisseurs = (): Promise<Screen> =>
  mountEcran(<SOperations zone="fournisseurs" opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />);

describe('REPONSE-PERDUE — « Couper l’accès »', () => {
  const ECHEC = "La coupure n'est pas passée. Réessayez.";
  const couper = (r: ReturnType<typeof registre>): void => {
    r.etat.fiches[0]!.revokedAt = '2026-12-21T08:00:00.000Z';
  };
  async function aller(s: Screen): Promise<void> {
    await s.settle();
    await pageFournisseur(s, 'Awa Ouédraogo');
    await s.press("Couper l'accès");
    await s.press("Oui, couper l'accès");
  }

  it('lost, but done: « relit », his products are walked off sale, then « c’est bien passé » and his access shown cut', async () => {
    const r = registre([AWA]);
    const w = wire([
      (p) => (p === '/fulfillment/supplier-code/revoke' ? (couper(r), PERDUE) : null),
      (p) => (p === '/fulfillment/supplier-acces/suite' ? { status: 200, json: { ok: true, produits: 3 } } : null),
      ...r.lectures,
    ]);
    const h = tenir('/fulfillment/supplier-codes');
    const s = await monterFournisseurs();
    await s.settle();
    h.armer();
    await aller(s);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ECHEC), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.texts()).toContain('Accès coupé');
    expect(s.canPress('Redonner un code'), 'the way back of a cut access').toBe(true);
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier-code/revoke'), 'sent once').toHaveLength(1);
    expect(
      w.calls.filter((c) => c.path === '/fulfillment/supplier-acces/suite').map((c) => c.body),
      'his products are walked off sale, as after an answer',
    ).toEqual([{ supplierId: 'F-0003', acte: 'revoke' }]);
    expect(s.shows(ECHEC) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });

  it('lost, but done, and the walk of his products does not answer: said on his page, with « Terminer »', async () => {
    const r = registre([AWA]);
    wire([
      (p) => (p === '/fulfillment/supplier-code/revoke' ? (couper(r), PERDUE) : null),
      (p) => (p === '/fulfillment/supplier-acces/suite' ? PERDUE : null),
      ...r.lectures,
    ]);
    const s = await monterFournisseurs();
    await aller(s);
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.texts()).toContain('Son accès est coupé, mais certains de ses produits sont encore en vente.');
    expect(s.canPress('Terminer')).toBe(true);
    s.unmount();
  });

  it('lost, and his access still open: « rien n’a changé », and « Couper l’accès » is there again — no walk', async () => {
    const r = registre([AWA]);
    const w = wire([(p) => (p === '/fulfillment/supplier-code/revoke' ? PERDUE : null), ...r.lectures]);
    const s = await monterFournisseurs();
    await aller(s);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.texts()).toContain('Accès actif');
    expect(s.canPress("Couper l'accès"), 'the act again').toBe(true);
    expect(w.calls.some((c) => c.path === '/fulfillment/supplier-acces/suite'), 'a walk for an access never cut').toBe(false);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(ECHEC)).toBe(false);
    s.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas »', async () => {
    const r = registre([AWA]);
    wire([(p) => (p === '/fulfillment/supplier-code/revoke' ? ((r.etat.panne = true), PERDUE) : null), ...r.lectures]);
    const s = await monterFournisseurs();
    await aller(s);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(ECHEC)).toBe(false);
    s.unmount();
  });
});

describe('REPONSE-PERDUE — his card, on a supplier’s page', () => {
  const ECHEC = "La fiche n'a pas été enregistrée. Réessayez.";
  /** The book keeps a card as its door does: trimmed. */
  const garder = (r: ReturnType<typeof registre>, b: Record<string, unknown> | null | undefined): void => {
    const f = r.etat.fiches.find((x) => x.supplierId === b?.['supplierId'])!;
    f.nom = String(b?.['name']).trim();
    f.telephone = String(b?.['phone']).trim();
  };
  async function enregistrer(s: Screen): Promise<void> {
    await s.settle();
    await pageFournisseur(s, 'Awa Ouédraogo');
    await s.type('Awa O.', 'Nom du fournisseur');
    await s.type('76 54 32 10', 'Numéro de téléphone');
    await s.press('Enregistrer la fiche');
  }

  it('lost, but kept: « relit », then « c’est bien passé », and his page carries the name he gave', async () => {
    const r = registre([AWA]);
    const w = wire([(p, b) => (p === '/fulfillment/supplier-contact' ? (garder(r, b), PERDUE) : null), ...r.lectures]);
    const h = tenir('/fulfillment/supplier-codes');
    const s = await monterFournisseurs();
    await s.settle();
    h.armer();
    await enregistrer(s);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ECHEC), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.texts(), 'his page is titled by the name the book now holds').toContain('Awa O.');
    expect(r.etat.fiches[0], 'ASK THE BOOK').toMatchObject({ nom: 'Awa O.', telephone: '76 54 32 10' });
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier-contact'), 'sent once').toHaveLength(1);
    expect(s.shows(ECHEC) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });

  it('lost, and the card unchanged: « rien n’a changé », and « Enregistrer la fiche » is there again', async () => {
    const r = registre([AWA]);
    wire([(p) => (p === '/fulfillment/supplier-contact' ? PERDUE : null), ...r.lectures]);
    const s = await monterFournisseurs();
    await enregistrer(s);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Enregistrer la fiche'), 'the act again').toBe(true);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(ECHEC)).toBe(false);
    s.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas »', async () => {
    const r = registre([AWA]);
    wire([(p) => (p === '/fulfillment/supplier-contact' ? ((r.etat.panne = true), PERDUE) : null), ...r.lectures]);
    const s = await monterFournisseurs();
    await enregistrer(s);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(ECHEC)).toBe(false);
    s.unmount();
  });
});

/* ─────────────── An order's page: « Noter : j'ai appelé », and his card ─────────────── */

const ATTENTE = {
  orderId: 'ord-attente', productVersionId: 'pv-bazin', productName: 'Bazin riche', productPhotoRef: '',
  offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', paidAt: '2026-12-21T07:00:00.000Z', zoneTo: 'Gounghin',
  sellerBasePrice: 9_000, supplierId: 'sup-1', supplierResolved: true, registeredAt: '2026-12-21T07:00:01.000Z',
};

/** His book for one order: its call mark and his cards; `panne` fails both reads. */
function livre() {
  const etat: { relance?: { at: string; count: number }; contacts: { supplierId: string; name: string; phone: string }[]; panne: boolean } = { contacts: [], panne: false };
  const lectures: Route[] = [
    (p) =>
      p === '/fulfillment/orders'
        ? etat.panne ? PERDUE : { status: 200, json: { ok: true, orders: [{ ...ATTENTE, ...(etat.relance !== undefined ? { relance: etat.relance } : {}) }] } }
        : null,
    (p) => (p === '/fulfillment/supplier-contacts' ? (etat.panne ? PERDUE : { status: 200, json: { ok: true, contacts: etat.contacts } }) : null),
  ];
  return { etat, lectures };
}

async function ouvrirCommande(): Promise<Screen> {
  const s = await mountEcran(<SCommandesReel />);
  await attendre(s, () => s.canPress('Bazin riche'), 'the book');
  await s.press('Bazin riche');
  return s;
}

describe('REPONSE-PERDUE — « Noter : j’ai appelé »', () => {
  const NOTER = 'Noter : j’ai appelé';
  const ECHEC = "L'appel n'a pas été noté. Réessayez.";

  it('lost, but noted: « relit », then « c’est bien passé », and the order shows the call noted', async () => {
    const l = livre();
    const w = wire([(p) => (p === '/fulfillment/relance' ? ((l.etat.relance = { at: '2026-12-21T09:00:00.000Z', count: 1 }), PERDUE) : null), ...l.lectures]);
    const h = tenir('/fulfillment/orders');
    const s = await ouvrirCommande();
    h.armer();
    await s.press(NOTER);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ECHEC), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    await attendre(s, () => s.shows('Vous avez déjà appelé pour cette commande.'), 'the order shows the call noted');
    expect(s.texts()).toContain('Appel noté');
    expect(w.calls.filter((c) => c.path === '/fulfillment/relance'), 'noted once').toHaveLength(1);
    expect(s.shows(ECHEC) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });

  it('lost, and nothing noted: « rien n’a changé », and « Noter : j’ai appelé » is there again', async () => {
    const l = livre();
    wire([(p) => (p === '/fulfillment/relance' ? PERDUE : null), ...l.lectures]);
    const s = await ouvrirCommande();
    await s.press(NOTER);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress(NOTER), 'the act again').toBe(true);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(ECHEC) || s.shows('Appel noté')).toBe(false);
    s.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas »', async () => {
    const l = livre();
    wire([(p) => (p === '/fulfillment/relance' ? ((l.etat.panne = true), PERDUE) : null), ...l.lectures]);
    const s = await ouvrirCommande();
    await s.press(NOTER);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(ECHEC)).toBe(false);
    s.unmount();
  });
});

describe('REPONSE-PERDUE — his card, on an order’s page', () => {
  const ECHEC = "La fiche n'a pas été enregistrée. Réessayez.";
  async function enregistrer(s: Screen): Promise<void> {
    await s.type('Awa Couture', 'Nom du fournisseur');
    await s.type('70 11 22 33', 'Numéro de téléphone');
    await s.press('Enregistrer la fiche');
  }

  it('lost, but kept: « relit », then « c’est bien passé », and the page offers to call him by the name he gave', async () => {
    const l = livre();
    const w = wire([
      (p, b) =>
        p === '/fulfillment/supplier-contact'
          ? ((l.etat.contacts = [{ supplierId: String(b?.['supplierId']), name: String(b?.['name']).trim(), phone: String(b?.['phone']).trim() }]), PERDUE)
          : null,
      ...l.lectures,
    ]);
    const h = tenir('/fulfillment/supplier-contacts');
    const s = await ouvrirCommande();
    h.armer();
    await enregistrer(s);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(ECHEC), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    await attendre(s, () => s.canPress('Appeler Awa Couture'), 'the page offers to call him');
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier-contact'), 'sent once').toHaveLength(1);
    expect(s.shows(ECHEC) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });

  it('lost, and no card kept: « rien n’a changé », and « Enregistrer la fiche » is there again', async () => {
    const l = livre();
    wire([(p) => (p === '/fulfillment/supplier-contact' ? PERDUE : null), ...l.lectures]);
    const s = await ouvrirCommande();
    await enregistrer(s);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Enregistrer la fiche'), 'the act again').toBe(true);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(ECHEC)).toBe(false);
    s.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas »', async () => {
    const l = livre();
    wire([(p) => (p === '/fulfillment/supplier-contact' ? ((l.etat.panne = true), PERDUE) : null), ...l.lectures]);
    const s = await ouvrirCommande();
    await enregistrer(s);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(ECHEC)).toBe(false);
    s.unmount();
  });

  it('a supplier the book does not know is a clear answer: its own sentence, with no read again', async () => {
    const l = livre();
    const w = wire([(p) => (p === '/fulfillment/supplier-contact' ? { status: 409, json: { ok: false, reason: 'inconnu' } } : null), ...l.lectures]);
    const s = await ouvrirCommande();
    const lectures = w.calls.filter((c) => c.path === '/fulfillment/supplier-contacts').length;
    await enregistrer(s);
    await attendre(s, () => s.shows(ECHEC), 'its own sentence');
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier-contacts').length, 'no read again').toBe(lectures);
    expect(s.shows(RELECTURE) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });
});
