import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SZoneFonds } from '../src/fonds/zone';
import { formatF } from '../src/v2/money';
import { t } from '../src/i18n';
import { FONDS_ACTEUR, livreFondsSubstitut, preuveDe, motifDe, reclamation, type FauteStockee, type ReclamationStockee } from './livre-fonds-substitut';

/**
 * ═══ RENDU-RÉEL — ACTE-NOUVEAU + REPONSE-PERDUE in « Fonds » ═══
 *
 * His founder's story: he declares the fund's balance, opens a claim or moves
 * one on, and the answer does not come back. The room used to say « Le
 * registre ne répond pas », and his second try was told « Cette commande a
 * déjà sa réclamation » or « Une réclamation avance pas à pas, jamais en
 * arrière » — when the first try had gone through. Worse: he fixed the
 * balance and pressed again, the second try carried the first one's id, the
 * book kept the first figure, and the page closed as if the new one was in.
 *
 * Now a lost answer reads the book again before anything is said, then says
 * what it holds: done (« c'est bien passé », and the page goes where a
 * success goes), unchanged (« rien n'a changé », the form still there), or
 * unknown (the read failed too). The same form sent again keeps its id; a
 * changed form is a new act with a new id, so the book never keeps one
 * figure while the page shows another.
 *
 * The book is doubled at `fetch` only, and plays the real book's own rules
 * (protection-service FondsDO): one claim per order, the first one kept; a
 * claim only moves forward; a declaration id it has seen answers as that
 * first act and appends nothing. Its reads are the certified stand-in's,
 * built from what it holds at that moment.
 * Bound: nothing here claims how anything LOOKS.
 */

const CLE_FONDS = 'cle-fonds-acte';
const FONDS_SLOT = 'boutik.fonds.cle';
const RELECTURE = t('reponse.relecture');
const PASSE = t('reponse.passe');
const RIEN = t('reponse.rien');
const INCONNU = t('reponse.inconnu');
const DEJA = t('fonds.deja_ouverte');
const PAS_EN_ARRIERE = t('fonds.pas_en_arriere');
const INJOIGNABLE = t('fonds.injoignable');

/** How an act's answer is lost: the book did it or not, and the line dropped or answered 503 with no word. */
interface Perte {
  readonly fait: boolean;
  readonly comment: 'jette' | '503';
  /** What else happens at that moment (the book's reads start failing, …). */
  readonly puis?: () => void;
}
interface Reponse { status: number; json: Record<string, unknown> }

const avance = (de: string, vers: string): boolean => {
  if (de === 'resolved' || de === 'closed_no_payout') return false;
  if (vers === 'closed_no_payout') return true;
  const chaine = ['opened', 'under_review', 'resolved'];
  return chaine.indexOf(vers) === chaine.indexOf(de) + 1;
};

function registre(claims: ReclamationStockee[] = [], declarations: Record<string, unknown>[] = []) {
  let horloge = 0;
  const maintenant = (): string => `2026-12-01T08:${String(horloge++).padStart(2, '0')}:00.000Z`;
  const etat = {
    claims,
    declarations,
    consommes: new Set<string>(),
    /** The next answer of an act (`declarer`, `ouvrir`, `avancer`) is lost this way. */
    perdre: new Map<string, Perte>(),
    illisible: false,
  };
  const repondre = (acte: string, faire: () => Reponse, refus?: Reponse): Reponse => {
    const p = etat.perdre.get(acte);
    if (p === undefined) return refus ?? faire();
    etat.perdre.delete(acte);
    if (p.fait && refus === undefined) faire();
    p.puis?.();
    if (p.comment === 'jette') throw new TypeError('Network request failed');
    return { status: 503, json: {} };
  };
  const route: Route = (path, body, search, headers) => {
    if (headers['authorization'] !== `Bearer ${CLE_FONDS}`) return { status: 401, json: { error: 'unauthorized' } };
    if (body === null) {
      if (path !== '/claims' && path !== '/fund') return null;
      if (etat.illisible) return { status: 503, json: {} };
      const lu = livreFondsSubstitut({ cle: CLE_FONDS, claims: etat.claims, mode: 'pages' }).repondre(path, search.toString(), headers['authorization']);
      if (path !== '/fund' || lu === null) return lu;
      const derniere = etat.declarations[etat.declarations.length - 1] ?? null;
      const engages = lu.json['committedClaimsAmountFcfa'] as number;
      const reste = derniere === null ? null : (derniere['balanceFcfa'] as number) - engages;
      return {
        status: 200,
        json: {
          ...lu.json,
          declaration: derniere,
          declarationCount: etat.declarations.length,
          solvency: { state: reste === null ? null : reste < 0 ? 'CRITICAL' : 'HEALTHY', availableAfterCommitmentsFcfa: reste },
        },
      };
    }
    if (path === '/fund') {
      const commandId = String(body['commandId']);
      // An id the book has seen is that first act again: nothing appended.
      if (etat.consommes.has(commandId)) return repondre('declarer', () => ({ status: 200, json: { ok: true, duplicate: true } }));
      return repondre('declarer', () => {
        const declaration = {
          seq: etat.declarations.length + 1,
          balanceFcfa: body['balanceFcfa'],
          ...(body['openingFundCapitalFcfa'] !== undefined ? { openingFundCapitalFcfa: body['openingFundCapitalFcfa'] } : {}),
          declaredAt: maintenant(),
          declaredBy: FONDS_ACTEUR,
        };
        etat.declarations.push(declaration);
        etat.consommes.add(commandId);
        return { status: 201, json: { ok: true, declaration } };
      });
    }
    if (path === '/claims') {
      const orderId = String(body['orderId']).trim();
      const existante = etat.claims.find((c) => c.claim.orderId === orderId);
      // One claim per order, the first one kept.
      const refus = existante === undefined ? undefined : { status: 409, json: { error: 'duplicate', claim: existante.claim } };
      return repondre('ouvrir', () => {
        const base = reclamation({ orderId, faute: body['faultClass'] as FauteStockee, etat: 'opened', ouverteLe: maintenant(), montantFcfa: body['amountFcfa'] as number });
        const nouvelle: ReclamationStockee = {
          ...base,
          claim: { ...base.claim, reason: String(body['reason']), evidenceBundleId: String(body['evidenceBundleId']) },
          ...(base.refundRequired !== undefined ? { refundRequired: { ...base.refundRequired, reason: String(body['reason']) } } : {}),
        };
        etat.claims = [...etat.claims, nouvelle];
        return { status: 201, json: { ok: true, claim: nouvelle.claim, refundRequired: nouvelle.refundRequired ?? null } };
      }, refus);
    }
    const pas = /^\/claims\/([^/]+)\/advance$/.exec(path);
    if (pas !== null) {
      const orderId = decodeURIComponent(pas[1] ?? '');
      const stockee = etat.claims.find((c) => c.claim.orderId === orderId);
      if (stockee === undefined) return { status: 404, json: { error: 'claim_unknown' } };
      const de = stockee.claim.state;
      const vers = String(body['to']);
      const refus = avance(de, vers) ? undefined : { status: 409, json: { error: 'not_forward', from: de, to: vers } };
      return repondre('avancer', () => {
        const pasFait = {
          to: vers as ReclamationStockee['claim']['state'],
          at: maintenant(),
          by: FONDS_ACTEUR,
          ...(vers === 'resolved' ? { settlementRef: String(body['settlementRef']).trim() } : {}),
          ...(vers === 'closed_no_payout' ? { closedReason: String(body['closedReason']).trim() } : {}),
        };
        etat.claims = etat.claims.map((c) =>
          c.claim.orderId === orderId ? { ...c, claim: { ...c.claim, state: pasFait.to }, advanced: [...c.advanced, pasFait] } : c,
        );
        return { status: 200, json: { ok: true, state: vers } };
      }, refus);
    }
    return null;
  };
  return { etat, route };
}

/** Holds the book's reads of `path` once armed, so the walk sees what is said while it reads again. */
function tenir(path: string): { armer: () => void; lacher: () => void } {
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  let arme = false;
  let lacher: () => void = () => undefined;
  const porte = new Promise<void>((r) => { lacher = r; });
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    if (arme && (init?.method ?? 'GET') === 'GET' && new URL(input).pathname === path) await porte;
    return viaWire(input, init);
  };
  return { armer: () => { arme = true; }, lacher: () => lacher() };
}

async function attendre(screen: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 100 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await screen.settle();
  }
  expect(fait(), `${quoi}. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
}

beforeEach(() => {
  wiredEnv();
  process.env['EXPO_PUBLIC_PROTECTION_BASE'] = 'http://fonds.test';
  storage({ [FONDS_SLOT]: CLE_FONDS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
  delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
});

async function salle(): Promise<Screen> {
  const s = await mountEcran(<SZoneFonds />);
  await attendre(s, () => s.canPress('Ouvrir une réclamation'), 'the room read');
  return s;
}

const declarations = (w: ReturnType<typeof wire>) => w.calls.filter((c) => c.path === '/fund' && c.method === 'PUT');

describe('« Déclarer le solde » — a lost answer, and a changed form is a new act', () => {
  async function declarer(s: Screen, solde: string): Promise<void> {
    await s.press('Déclarer le solde');
    await s.type(solde, 'Solde du compte en francs');
    await s.press('Enregistrer le solde daté');
  }

  it('lost, but done: « relit », then « c’est bien passé » on the list, which shows his balance — never « ne répond pas »', async () => {
    const b = registre();
    const w = wire([b.route]);
    const h = tenir('/fund');
    const s = await salle();
    b.etat.perdre.set('declarer', { fait: true, comment: 'jette' });
    h.armer();
    await declarer(s, '500000');
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(INJOIGNABLE), 'a lost answer told as a failure').toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.shows(formatF(500_000)), 'the list shows the balance the book holds').toBe(true);
    expect(s.canPress('Enregistrer le solde daté'), 'the page closed as on a success').toBe(false);
    expect(declarations(w), 'sent once').toHaveLength(1);
    expect(b.etat.declarations).toHaveLength(1);
    s.unmount();
  });

  it('lost, and the book holds nothing new: « rien n’a changé », his figure still typed and the act there again', async () => {
    const b = registre();
    wire([b.route]);
    const s = await salle();
    b.etat.perdre.set('declarer', { fait: false, comment: '503' });
    await declarer(s, '500000');
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Enregistrer le solde daté')).toBe(true);
    expect(s.tree.root.findAll((n) => typeof n.type === 'string' && n.props['value'] === '500000').length, 'what he typed is kept').toBeGreaterThan(0);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(INJOIGNABLE)).toBe(false);
    s.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas »', async () => {
    const b = registre();
    wire([b.route]);
    const s = await salle();
    b.etat.perdre.set('declarer', { fait: true, comment: '503', puis: () => { b.etat.illisible = true; } });
    await declarer(s, '500000');
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(INJOIGNABLE)).toBe(false);
    expect(s.canPress('Enregistrer le solde daté'), 'his form is still there').toBe(true);
    s.unmount();
  });

  it('the same figure as the last declaration, lost and not recorded: « rien n’a changé » — the figure alone does not make it his', async () => {
    const b = registre([], [{ seq: 1, balanceFcfa: 500_000, declaredAt: '2026-11-25T08:00:00.000Z', declaredBy: FONDS_ACTEUR }]);
    wire([b.route]);
    const s = await salle();
    b.etat.perdre.set('declarer', { fait: false, comment: '503' });
    await declarer(s, '500000');
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.shows(PASSE)).toBe(false);
    expect(s.canPress('Enregistrer le solde daté')).toBe(true);
    expect(b.etat.declarations).toHaveLength(1);
    s.unmount();
  });

  it('the SAME form sent again after a lost answer keeps its id: the book appends it once, and the list shows it', async () => {
    const b = registre();
    const w = wire([b.route]);
    const s = await salle();
    b.etat.perdre.set('declarer', { fait: true, comment: 'jette', puis: () => { b.etat.illisible = true; } });
    await declarer(s, '500000');
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    b.etat.illisible = false;
    await s.press('Enregistrer le solde daté');
    await attendre(s, () => s.canPress('Ouvrir une réclamation') && s.shows(formatF(500_000)), 'the list, with his balance');
    const [premier, second] = declarations(w).map((c) => c.body?.['commandId']);
    expect(typeof premier).toBe('string');
    expect(second, 'the same act: the same id').toBe(premier);
    expect(b.etat.declarations, 'appended once').toHaveLength(1);
    s.unmount();
  });

  it('a form CHANGED after a lost answer is a new act: a new id reaches the book, and the list shows the figure the book holds', async () => {
    const b = registre();
    const w = wire([b.route]);
    const s = await salle();
    b.etat.perdre.set('declarer', { fait: true, comment: 'jette', puis: () => { b.etat.illisible = true; } });
    await declarer(s, '500000');
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    b.etat.illisible = false;
    // He fixes the figure and records it.
    await s.type('600000', 'Solde du compte en francs');
    await s.press('Enregistrer le solde daté');
    await attendre(s, () => s.canPress('Ouvrir une réclamation'), 'back on the list');
    const envois = declarations(w).map((c) => ({ id: c.body?.['commandId'], solde: c.body?.['balanceFcfa'] }));
    expect(envois.map((e) => e.solde)).toEqual([500_000, 600_000]);
    expect(envois[1]?.id, 'a changed form goes with a new id').not.toBe(envois[0]?.id);
    expect(b.etat.declarations.map((d) => d['balanceFcfa']), 'the book holds his new figure last').toEqual([500_000, 600_000]);
    await attendre(s, () => s.shows(formatF(600_000)), 'the list shows the figure the book holds');
    expect(s.shows(formatF(500_000))).toBe(false);
    s.unmount();
  });
});

describe('« Ouvrir une réclamation » — a lost answer, and the book’s one claim per order', () => {
  const COMMANDE = 'ord-perdue';
  async function ouvrir(s: Screen, montant = '7000'): Promise<void> {
    await s.press('Ouvrir une réclamation');
    await s.type(COMMANDE, 'Commande concernée');
    await s.type(montant, 'Montant en francs');
    await s.type(motifDe(COMMANDE), "Ce qui s'est passé");
    await s.press('Faute cliente');
    await s.type(preuveDe(COMMANDE), 'Référence de la preuve');
    await s.press('Enregistrer la réclamation');
  }

  it('lost, but done: « relit », then « c’est bien passé » on the new claim’s own page', async () => {
    const b = registre();
    const w = wire([b.route]);
    const h = tenir('/fund');
    const s = await salle();
    b.etat.perdre.set('ouvrir', { fait: true, comment: 'jette' });
    h.armer();
    await ouvrir(s);
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(INJOIGNABLE) || s.shows(DEJA)).toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.shows(COMMANDE) && s.canPress('Passer en examen'), 'the claim’s own page, its next step offered').toBe(true);
    expect(w.calls.filter((c) => c.path === '/claims' && c.method === 'POST'), 'sent once').toHaveLength(1);
    s.unmount();
  });

  it('lost, and the book holds no claim for it: « rien n’a changé », the form still there', async () => {
    const b = registre();
    wire([b.route]);
    const s = await salle();
    b.etat.perdre.set('ouvrir', { fait: false, comment: '503' });
    await ouvrir(s);
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Enregistrer la réclamation')).toBe(true);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(DEJA)).toBe(false);
    s.unmount();
  });

  it('lost, the read fails, and the same form sent again is refused « déjà » by the book holding his first: read again, « c’est bien passé » — never « déjà sa réclamation »', async () => {
    const b = registre();
    wire([b.route]);
    const s = await salle();
    b.etat.perdre.set('ouvrir', { fait: true, comment: '503', puis: () => { b.etat.illisible = true; } });
    await ouvrir(s);
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    b.etat.illisible = false;
    await s.press('Enregistrer la réclamation');
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.shows(DEJA), 'his own first try told as somebody else’s claim').toBe(false);
    expect(s.canPress('Passer en examen'), 'the claim’s own page').toBe(true);
    expect(b.etat.claims, 'one claim').toHaveLength(1);
    s.unmount();
  });

  it('lost, and the book really holds another claim for this order: that is what is said', async () => {
    const b = registre([reclamation({ orderId: COMMANDE, faute: 'buyer', etat: 'opened', ouverteLe: '2026-11-30T08:00:00.000Z', montantFcfa: 3_000 })]);
    wire([b.route]);
    const s = await salle();
    b.etat.perdre.set('ouvrir', { fait: false, comment: 'jette' });
    await ouvrir(s, '7000');
    await attendre(s, () => s.shows(DEJA), 'the claim the book holds');
    expect(s.shows(PASSE) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });
});

describe('a claim moved on — a lost answer never ends on « jamais en arrière » when it went through', () => {
  const COMMANDE = 'ord-examen';
  const OUVERTE = reclamation({ orderId: COMMANDE, faute: 'buyer', etat: 'opened', ouverteLe: '2026-11-30T08:00:00.000Z' });
  const EN_EXAMEN = reclamation({ orderId: COMMANDE, faute: 'buyer', etat: 'under_review', ouverteLe: '2026-11-30T08:00:00.000Z' });
  async function saPage(s: Screen): Promise<void> {
    await s.press(COMMANDE);
    await attendre(s, () => s.canPress('Retour'), 'the claim’s own page');
  }

  it('« Passer en examen » lost, but done: « relit », then « c’est bien passé », the claim in review and its next step offered', async () => {
    const b = registre([OUVERTE]);
    wire([b.route]);
    const h = tenir('/fund');
    const s = await salle();
    await saPage(s);
    b.etat.perdre.set('avancer', { fait: true, comment: 'jette' });
    h.armer();
    await s.press('Passer en examen');
    await attendre(s, () => s.shows(RELECTURE), 'the read again said');
    expect(s.shows(INJOIGNABLE)).toBe(false);
    h.lacher();
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.shows('En examen')).toBe(true);
    expect(s.canPress('Marquer réglée'), 'the next step').toBe(true);
    expect(s.canPress('Passer en examen')).toBe(false);
    s.unmount();
  });

  it('lost, and the claim unchanged: « rien n’a changé », and « Passer en examen » is there again', async () => {
    const b = registre([OUVERTE]);
    wire([b.route]);
    const s = await salle();
    await saPage(s);
    b.etat.perdre.set('avancer', { fait: false, comment: '503' });
    await s.press('Passer en examen');
    await attendre(s, () => s.shows(RIEN), '« rien n’a changé »');
    expect(s.canPress('Passer en examen')).toBe(true);
    expect(s.shows(PASSE) || s.shows(INCONNU) || s.shows(PAS_EN_ARRIERE)).toBe(false);
    s.unmount();
  });

  it('lost, the read fails, and the same step sent again is refused « not forward » by the book that took the first: read again, « c’est bien passé »', async () => {
    const b = registre([OUVERTE]);
    wire([b.route]);
    const s = await salle();
    await saPage(s);
    b.etat.perdre.set('avancer', { fait: true, comment: '503', puis: () => { b.etat.illisible = true; } });
    await s.press('Passer en examen');
    await attendre(s, () => s.shows(INCONNU), '« on ne sait pas »');
    b.etat.illisible = false;
    await s.press('Passer en examen');
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.shows(PAS_EN_ARRIERE), 'his own first step told as a step backwards').toBe(false);
    expect(s.canPress('Marquer réglée')).toBe(true);
    s.unmount();
  });

  it('« Confirmer — payée hors ligne » lost, but done: « c’est bien passé », with the reference the book keeps', async () => {
    const b = registre([EN_EXAMEN]);
    wire([b.route]);
    const s = await salle();
    await saPage(s);
    await s.press('Marquer réglée');
    await s.type('OM-4471', 'Référence du paiement fait hors ligne');
    b.etat.perdre.set('avancer', { fait: true, comment: 'jette' });
    await s.press('Confirmer — payée hors ligne');
    await attendre(s, () => s.shows(PASSE), '« c’est bien passé »');
    expect(s.shows('Payé hors ligne — référence : OM-4471')).toBe(true);
    s.unmount();
  });

  it('a clear « not forward », with no lost answer before it, keeps its own sentence and reads nothing again', async () => {
    // His page still shows it open; the book has it in review already.
    const b = registre([OUVERTE]);
    const w = wire([b.route]);
    const s = await salle();
    await saPage(s);
    b.etat.claims = [EN_EXAMEN];
    const lus = w.calls.filter((c) => c.path === '/fund').length;
    await s.press('Passer en examen');
    await attendre(s, () => s.shows(PAS_EN_ARRIERE), 'the refusal said');
    expect(w.calls.filter((c) => c.path === '/fund').length, 'no read again for a refusal').toBe(lus);
    expect(s.shows(RELECTURE) || s.shows(PASSE) || s.shows(RIEN) || s.shows(INCONNU)).toBe(false);
    s.unmount();
  });
});
