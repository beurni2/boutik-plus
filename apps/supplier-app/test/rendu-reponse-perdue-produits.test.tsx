import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { SProduitsReal } from '../src/v2/produits-real';
import { initialState } from '../src/v2/machine';
import { dateCourte } from '../src/supply/produits-view';

/**
 * ═══ RENDU-RÉEL — REPONSE-PERDUE on his products: an answer that never came
 * is never called a failure ═══
 *
 * « Supprimer ce produit », « Confirmer le stock » and « Prolonger d’un an »
 * can reach the offer service and lose their answer on the way back — no
 * answer at all, a 5xx, or a body that cannot be read. The act may have
 * happened. Saying « n’a pas abouti » then sends him to delete again a
 * product that is gone, or to count again a stock already counted.
 *
 * So a lost answer is said as one (« La console relit… »), the product is
 * READ AGAIN from the same inventory his list reads, and the screen says what
 * that read found: done (and the new state shows), unchanged (and the button
 * is there again), or that the read itself failed. A refusal BY NAME keeps
 * its own sentence — those walks live beside each act (rendu-produits,
 * rendu-stock).
 *
 * Only `globalThis.fetch` and storage are doubled; a door that « throws » is
 * the network failing, which is what a real `fetch` does with no answer. No
 * app code is stubbed. Appearance is NOT claimed here.
 */

const OPS_KEY = 'cle-ops';
const CLE_PHOTOS = 'cle-photos';
const MOI = 'supplier-founder-001';

const RELECTURE = "Pas de réponse. La console relit pour voir si c'est passé…";
const PASSE = "Pas de réponse, mais c'est bien passé.";
const RIEN = "Pas de réponse, et rien n'a changé. Vous pouvez réessayer.";
const INCONNU = "Pas de réponse, et la console n'a pas pu relire. On ne sait pas si c'est passé : attendez la prochaine lecture avant de réessayer.";

const GELE = 'Les revendeuses ne voient plus cette offre';
const AN = 365 * 24 * 60 * 60 * 1000;
const FIN_PASSEE = '2026-08-01T00:00:00.000Z';
const FINIE = `Son année de vente est finie depuis le ${dateCourte(FIN_PASSEE)}.`;

interface Rangee {
  offerId: string;
  productVersionId: string;
  name: string;
  category: string;
  basePrice: number;
  resellerCommission: number;
  available: number;
  assetRefs: string[];
  supplierId: string;
  hiddenReason?: string;
  stockConfirmedAt?: string;
  effective?: string;
  expiry?: string;
}

const rangee = (offerId: string, name: string, extra: Partial<Rangee> = {}): Rangee => ({
  offerId,
  productVersionId: `pv-${offerId}`,
  name,
  category: 'fashion_bags_fabrics',
  basePrice: 10_000,
  resellerCommission: 1_000,
  available: 5,
  assetRefs: [],
  supplierId: MOI,
  ...extra,
});

/**
 * How one door answers the next press:
 *   · `ok`         — it acts and answers, as the real door does.
 *   · `fait_perdu` — it acts, and the answer is lost (500).
 *   · `pas_de_reponse` — nothing reaches it: `fetch` fails, nothing is written.
 *   · `illisible`  — it acts, and answers 200 with a body that names nothing.
 */
type Porte = 'ok' | 'fait_perdu' | 'pas_de_reponse' | 'illisible';

/** The offer service as one book: the inventory his list reads, and the three doors. */
function livre(rangees: Rangee[]) {
  const etat = {
    rangees,
    suppression: [] as Porte[],
    stock: [] as Porte[],
    prolongation: [] as Porte[],
    /** The inventory read failing — the re-read after a lost answer. */
    inventaireEnPanne: false,
    /** Every page names a next one: the read stops at its page cap, short of the end. */
    inventaireSansFin: false,
    prolonges: new Set<string>(),
    revoques: [] as string[],
  };
  /** The scripted answer for this press, after the door's own act ran (or not). */
  const repondre = (porte: Porte, agir: () => { status: number; json: Record<string, unknown> }) => {
    if (porte === 'pas_de_reponse') throw new TypeError('Failed to fetch');
    const reponse = agir();
    if (porte === 'fait_perdu') return { status: 500, json: { error: 'internal_error' } };
    if (porte === 'illisible') return { status: 200, json: {} };
    return reponse;
  };
  const cle = (headers: Record<string, string>) => headers['authorization'] === `Bearer ${OPS_KEY}`;
  const routes: Route[] = [
    (path, _b, _s, headers) => {
      if (path !== '/offers/inventaire') return null;
      if (!cle(headers)) return { status: 401, json: { error: 'unauthorized' } };
      if (etat.inventaireEnPanne) return { status: 503, json: { error: 'unavailable' } };
      return {
        status: 200,
        json: { asOf: '2026-12-20T09:00:00.000Z', items: etat.rangees.map((r) => ({ ...r })) as never, ...(etat.inventaireSansFin ? { next: 'suite' } : {}) },
      };
    },
    (path, body, _s, headers) => {
      if (path !== '/offers/delete') return null;
      if (!cle(headers)) return { status: 401, json: { error: 'unauthorized' } };
      const offerId = String(body?.['offerId'] ?? '');
      return repondre(etat.suppression.shift() ?? 'ok', () => {
        const avant = etat.rangees.length;
        etat.rangees = etat.rangees.filter((r) => r.offerId !== offerId);
        return { status: 200, json: { status: etat.rangees.length < avant ? 'deleted' : 'idempotent', offerId } };
      });
    },
    (path, body, _s, headers) => {
      if (path !== '/offers/stock') return null;
      if (!cle(headers)) return { status: 401, json: { error: 'unauthorized' } };
      const r = etat.rangees.find((x) => x.offerId === body?.['offerId']);
      if (r === undefined) return { status: 404, json: { error: 'not_found' } };
      return repondre(etat.stock.shift() ?? 'ok', () => {
        const available = Number(body?.['available']);
        const status = r.available === available ? 'confirmed' : 'adjusted';
        r.available = available;
        r.stockConfirmedAt = '2026-12-20T10:00:00.000Z';
        if (r.hiddenReason === 'stock_unconfirmed') delete r.hiddenReason;
        return { status: 200, json: { status, available, stockConfirmedAt: r.stockConfirmedAt, compte: available, enAttente: 0 } };
      });
    },
    (path) => (path === '/offers/stock/attente' ? { status: 200, json: { enAttente: 0 } } : null),
    (path, body, _s, headers) => {
      if (path !== '/offers/prolonger') return null;
      if (!cle(headers)) return { status: 401, json: { error: 'unauthorized' } };
      const r = etat.rangees.find((x) => x.offerId === body?.['offerId']);
      if (r === undefined) return { status: 404, json: { error: 'not_found' } };
      const commandId = String(body?.['commandId'] ?? '');
      return repondre(etat.prolongation.shift() ?? 'ok', () => {
        // As the real door: a command already applied adds nothing.
        if (etat.prolonges.has(commandId)) return { status: 200, json: { status: 'idempotent', expiry: r.expiry!, version: 2 } };
        const depart = Math.max(Date.now(), Date.parse(r.expiry ?? '1970-01-01T00:00:00.000Z'));
        r.expiry = new Date(depart + AN).toISOString();
        if (r.hiddenReason === 'offer_not_effective') delete r.hiddenReason;
        etat.prolonges.add(commandId);
        return { status: 200, json: { status: 'prolonge', expiry: r.expiry, version: 2 } };
      });
    },
    (path, body, _s, headers) => {
      if (path !== '/media/revoke') return null;
      if (headers['x-write-key'] !== CLE_PHOTOS) return { status: 401, json: { error: 'unauthorized' } };
      etat.revoques.push(String(body?.['ref'] ?? ''));
      return { status: 200, json: { status: 'revoked', ref: String(body?.['ref'] ?? '') } };
    },
    (path) =>
      path === '/fulfillment/supplier-codes'
        ? { status: 200, json: { ok: true, codes: [{ supplierId: MOI, mintedAt: '2026-08-01T08:00:00.000Z', revelable: true }] } }
        : null,
  ];
  return { routes, etat };
}

/** Hold every request to one path from now on, until `lacher` — only the network is doubled. */
function retenir(chemin: string): () => void {
  const reseau = globalThis.fetch;
  let lacher!: () => void;
  const tenu = new Promise<void>((r) => {
    lacher = r;
  });
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (new URL(input, 'http://boutik.test').pathname === chemin) await tenu;
    return reseau(input, init);
  }) as typeof fetch;
  return lacher;
}

beforeEach(() => {
  wiredEnv();
  storage({ 'boutik.operateur.cle': OPS_KEY, 'boutik.photos.cle': CLE_PHOTOS });
});

afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

const monter = (): Promise<Screen> =>
  mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId={MOI} cache={{ current: { rows: null, asOf: null } }} />);

const appels = (w: { calls: { path: string }[] }, chemin: string): number => w.calls.filter((c) => c.path === chemin).length;

describe('REPONSE-PERDUE — « Supprimer ce produit »', () => {
  it('lost, and it WAS deleted: « la console relit » while the product is read again, then « c’est bien passé », the product gone from his list and its photo destroyed', async () => {
    const svc = livre([rangee('offer-pagne', 'Pagne tissé', { assetRefs: ['media/pagne-1.jpg'] }), rangee('offer-bazin', 'Bazin riche')]);
    svc.etat.suppression.push('fait_perdu');
    const w = wire(svc.routes);
    const screen = await monter();
    await screen.press('Pagne tissé');
    await screen.press('Supprimer ce produit');
    const lacher = retenir('/offers/inventaire');
    await screen.press('Oui, supprimer');

    expect(screen.shows(RELECTURE), `the read again is said while it runs. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('La suppression n’a pas abouti'), 'a lost answer is never called a failure').toBe(false);
    expect(screen.canPress('Oui, supprimer'), 'no second send while the console reads').toBe(false);
    expect(screen.canPress('Supprimer ce produit'), 'no second send while the console reads').toBe(false);

    lacher();
    await screen.settle();
    expect(screen.shows(PASSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.texts().join(' '), 'the deleted product has left his list').not.toContain('Pagne tissé');
    expect(screen.shows('Bazin riche'), 'the list is his list, read again').toBe(true);
    expect(svc.etat.revoques, 'its photograph goes, as after an answered delete').toEqual(['media/pagne-1.jpg']);
    expect(appels(w, '/offers/delete'), 'one press, one send').toBe(1);
    expect(screen.shows('La suppression n’a pas abouti')).toBe(false);
    screen.unmount();
  });

  it('lost, and nothing reached the service: « rien n’a changé », the product is still there and « Supprimer ce produit » is his again — and the retry deletes it', async () => {
    const svc = livre([rangee('offer-pagne', 'Pagne tissé', { assetRefs: ['media/pagne-1.jpg'] })]);
    svc.etat.suppression.push('pas_de_reponse');
    const w = wire(svc.routes);
    const screen = await monter();
    await screen.press('Pagne tissé');
    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');

    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('La suppression n’a pas abouti')).toBe(false);
    expect(screen.shows(PASSE)).toBe(false);
    expect(screen.shows('Pagne tissé'), 'the product is still on his screen').toBe(true);
    expect(screen.canPress('Supprimer ce produit'), 'the button is there again').toBe(true);
    expect(svc.etat.revoques, 'a product still there keeps its photograph').toEqual([]);

    await screen.press('Supprimer ce produit');
    await screen.press('Oui, supprimer');
    expect(appels(w, '/offers/delete')).toBe(2);
    expect(svc.etat.rangees, 'the retry deleted it').toEqual([]);
    expect(svc.etat.revoques).toEqual(['media/pagne-1.jpg']);
    expect(screen.texts().join(' ')).not.toContain('Pagne tissé');
    screen.unmount();
  });

  it('lost, and the read again fails too: « on ne sait pas », the product stays, nothing is claimed, and the button is still his', async () => {
    const svc = livre([rangee('offer-pagne', 'Pagne tissé', { assetRefs: ['media/pagne-1.jpg'] })]);
    svc.etat.suppression.push('illisible');
    wire(svc.routes);
    const screen = await monter();
    await screen.press('Pagne tissé');
    await screen.press('Supprimer ce produit');
    svc.etat.inventaireEnPanne = true;
    await screen.press('Oui, supprimer');

    expect(screen.shows(INCONNU), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PASSE)).toBe(false);
    expect(screen.shows(RIEN)).toBe(false);
    expect(screen.shows('La suppression n’a pas abouti')).toBe(false);
    expect(screen.shows('Pagne tissé'), 'the fiche stays: nobody knows it is gone').toBe(true);
    expect(screen.canPress('Supprimer ce produit')).toBe(true);
    expect(svc.etat.revoques, 'no photograph is destroyed on a guess').toEqual([]);
    screen.unmount();
  });
});

describe('REPONSE-PERDUE — « Supprimer ce produit », read again short of the end', () => {
  it('lost, and the read again stopped before the end of his list without seeing the product: « on ne sait pas », and no photograph goes on a guess', async () => {
    const svc = livre([rangee('offer-pagne', 'Pagne tissé', { assetRefs: ['media/pagne-1.jpg'] }), rangee('offer-bazin', 'Bazin riche')]);
    svc.etat.suppression.push('fait_perdu');
    wire(svc.routes);
    const screen = await monter();
    await screen.press('Pagne tissé');
    await screen.press('Supprimer ce produit');
    svc.etat.inventaireSansFin = true;
    await screen.press('Oui, supprimer');

    expect(screen.shows(INCONNU), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PASSE), 'a list read short of its end cannot say it is gone').toBe(false);
    expect(svc.etat.revoques, 'no photograph is destroyed on a guess').toEqual([]);
    expect(screen.canPress('Supprimer ce produit')).toBe(true);
    screen.unmount();
  });
});

const gele = (): Rangee =>
  rangee('offer-gele', 'Pagne tissé', { hiddenReason: 'stock_unconfirmed', stockConfirmedAt: '2026-09-01T09:30:00.000Z' });

async function compter(screen: Screen, n: string): Promise<void> {
  await screen.press('Confirmer le stock');
  await screen.type(n, 'Combien en avez-vous');
}

describe('REPONSE-PERDUE — « Confirmer le stock »', () => {
  it('lost, and the count WAS written: « la console relit », then « c’est bien passé » and the fiche shows the new date, back on sale', async () => {
    const svc = livre([gele()]);
    svc.etat.stock.push('fait_perdu');
    const w = wire(svc.routes);
    const screen = await monter();
    await screen.press('Pagne tissé');
    await compter(screen, '4');
    const lacher = retenir('/offers/inventaire');
    await screen.press('Envoyer');

    expect(screen.shows(RELECTURE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('La confirmation n’a pas abouti')).toBe(false);
    expect(screen.canPress('Confirmer le stock'), 'no second count while the console reads').toBe(false);

    lacher();
    await screen.settle();
    expect(screen.shows(PASSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(`Stock confirmé le ${dateCourte('2026-12-20T10:00:00.000Z')}`), 'the new state shows').toBe(true);
    expect(screen.shows(GELE), 'the freeze is lifted on the fiche he is looking at').toBe(false);
    expect(screen.canPress('Confirmer le stock'), 'and the act is offered again, for next week').toBe(true);
    expect(appels(w, '/offers/stock')).toBe(1);
    screen.unmount();
  });

  it('lost, and nothing was written: « rien n’a changé », still frozen, and the count can be sent again', async () => {
    const svc = livre([gele()]);
    svc.etat.stock.push('pas_de_reponse');
    const w = wire(svc.routes);
    const screen = await monter();
    await screen.press('Pagne tissé');
    await compter(screen, '4');
    await screen.press('Envoyer');

    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('La confirmation n’a pas abouti')).toBe(false);
    expect(screen.shows(GELE), 'nothing is pretended').toBe(true);
    expect(screen.canPress('Confirmer le stock'), 'the button is there again').toBe(true);

    await compter(screen, '4');
    await screen.press('Envoyer');
    expect(appels(w, '/offers/stock')).toBe(2);
    expect(screen.shows(GELE)).toBe(false);
    expect(screen.shows(RIEN), 'the answered count leaves no lost-answer line behind').toBe(false);
    screen.unmount();
  });

  it('lost, and the read again fails: « on ne sait pas », and the act stays reachable', async () => {
    const svc = livre([gele()]);
    svc.etat.stock.push('illisible');
    wire(svc.routes);
    const screen = await monter();
    await screen.press('Pagne tissé');
    await compter(screen, '4');
    svc.etat.inventaireEnPanne = true;
    await screen.press('Envoyer');

    expect(screen.shows(INCONNU), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PASSE)).toBe(false);
    expect(screen.shows('La confirmation n’a pas abouti')).toBe(false);
    expect(screen.canPress('Confirmer le stock')).toBe(true);
    screen.unmount();
  });
});

const finie = (): Rangee =>
  rangee('offer-fini', 'Pagne tissé', { hiddenReason: 'offer_not_effective', effective: '2025-08-01T00:00:00.000Z', expiry: FIN_PASSEE });

async function prolonger(screen: Screen): Promise<void> {
  await screen.press('Prolonger d’un an');
  await screen.press('Oui, prolonger');
}

describe('REPONSE-PERDUE — « Prolonger d’un an »', () => {
  it('lost, and the year WAS added: « la console relit », then « c’est bien passé » and the fiche says the new end', async () => {
    const svc = livre([finie()]);
    svc.etat.prolongation.push('fait_perdu');
    const w = wire(svc.routes);
    const screen = await monter();
    await screen.press('Pagne tissé');
    const lacher = retenir('/offers/inventaire');
    await prolonger(screen);

    expect(screen.shows(RELECTURE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('La prolongation n’a pas abouti')).toBe(false);

    lacher();
    await screen.settle();
    const fin = svc.etat.rangees[0]!.expiry!;
    expect(screen.shows(PASSE), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(`En ligne jusqu’au ${dateCourte(fin)}`), 'the new state shows').toBe(true);
    expect(screen.shows(FINIE)).toBe(false);
    expect(appels(w, '/offers/prolonger')).toBe(1);
    expect(Date.parse(fin), 'one year, once').toBeLessThan(Date.now() + AN + 60_000);
    screen.unmount();
  });

  it('lost, and nothing reached the service: « rien n’a changé », the year is still over, and the retry adds it once', async () => {
    const svc = livre([finie()]);
    svc.etat.prolongation.push('pas_de_reponse');
    const w = wire(svc.routes);
    const screen = await monter();
    await screen.press('Pagne tissé');
    await prolonger(screen);

    expect(screen.shows(RIEN), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('La prolongation n’a pas abouti')).toBe(false);
    expect(screen.shows(FINIE), 'nothing is pretended').toBe(true);
    expect(screen.canPress('Prolonger d’un an'), 'the button is there again').toBe(true);

    await prolonger(screen);
    expect(appels(w, '/offers/prolonger')).toBe(2);
    expect(screen.shows(FINIE)).toBe(false);
    expect(Date.parse(svc.etat.rangees[0]!.expiry!), 'one year, once').toBeLessThan(Date.now() + AN + 60_000);
    screen.unmount();
  });

  it('lost, and the read again fails: « on ne sait pas », and the retry is the SAME act — the year is added once', async () => {
    const svc = livre([finie()]);
    svc.etat.prolongation.push('illisible');
    const w = wire(svc.routes);
    const screen = await monter();
    await screen.press('Pagne tissé');
    svc.etat.inventaireEnPanne = true;
    await prolonger(screen);

    expect(screen.shows(INCONNU), `On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(PASSE)).toBe(false);
    expect(screen.shows('La prolongation n’a pas abouti')).toBe(false);
    expect(screen.canPress('Prolonger d’un an')).toBe(true);

    svc.etat.inventaireEnPanne = false;
    await prolonger(screen);
    const posts = w.calls.filter((c) => c.path === '/offers/prolonger');
    expect(posts).toHaveLength(2);
    expect(posts[1]?.body?.['commandId'], 'the retry carries the first press’s command').toBe(posts[0]?.body?.['commandId']);
    expect(Date.parse(svc.etat.rangees[0]!.expiry!), 'ONE year from today, never two').toBeLessThan(Date.now() + AN + 60_000);
    screen.unmount();
  });
});
