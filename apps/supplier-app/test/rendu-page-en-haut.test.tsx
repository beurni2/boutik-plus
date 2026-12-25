import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, type Route, type Screen } from './rendu';
import { ScrollView, type CadreDefilant } from './doubles/react-native';
import { installerHistorique, retirerHistorique, type Navigateur } from './doubles/historique';
import { ouvrir as ouvrirParLeMenu } from './console-nav';
import { descendre, hauteur, sansGlisser } from './defilement';
import { livreHistorique, ouverte, vue } from './alertes-historique-double';
import { livreLogistique } from './alertes-porte-double';
import { livreFondsSubstitut, reclamation } from './livre-fonds-substitut';
import { retenir } from './retenir';
import { SCommandesReel } from '../src/commandes/screen';
import { SGainsReel, type VueFinances } from '../src/gains/screen';
import { SProduitsReal, type ProduitsCache } from '../src/v2/produits-real';
import { AppV2 } from '../src/v2/AppV2';
import { initialState } from '../src/v2/machine';
import { poserActe } from '../src/colis-perdu/acte';
import { cadreDePage, usePage, useSalle } from '../src/ui/haut-de-page';
import { t } from '../src/i18n';
import {
  ACTUALISER, CLE_C, CLE_SERA, OPS, PANNE, SERA, SHOP, T, attend, attendre, boutik, bureau, confiee, laisser, preparerBureau, sera, shop, uneMinute,
  type Json,
} from './bureau-ouvert';

/**
 * ═══ RENDU-RÉEL — PAGE-EN-HAUT-1: A PAGE OPENS AT ITS TOP, AND HIS LIST COMES
 * BACK WHERE HE LEFT IT ═══
 *
 * His console on a phone, with forty rows in every list: he taps one far down.
 * Measured in a real browser, its page opened hundreds of pixels down, its name
 * and « Retour » above the screen; from other rooms he came back to the top of
 * the list, his place in it lost; and on two of them the phone's Back left the
 * console. The rule, walked here on every list that opens a page:
 *   · the page opens at its top;
 *   · « Retour » and the phone's Back bring the list back where he left it, be
 *     it only once its rows are there again;
 *   · a page that closes by itself leaves the list at its top;
 *   · another room, or the other half of a room, opens at its top;
 *   · a code that shows only once is at the head of the page he then sees.
 *
 * Only `fetch`, the browser's storage, its history and its scroller are
 * doubled. The scroller is ONE NUMBER (`test/doubles/react-native.tsx`): what
 * is in sight, and how a browser moves by itself, were measured in a real one.
 */

/** Far down a list of forty rows, and a little down a page. */
const LOIN = 2_400;
const PLUS_BAS = 300;
const FONDS = 'http://fonds.test';

preparerBureau();
let nav: Navigateur;
beforeEach(() => {
  process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = SHOP;
  nav = installerHistorique();
});
afterEach(() => {
  poserActe(null);
  retirerHistorique();
});

// ── what the services answer ─────────────────────────────────────────────────
const compte = (accountId: string, name: string, state: string, enRoute = false): Json => ({
  accessCodePending: enRoute, accessCodeRevelable: enRoute, accountId, createdAt: T, email: `${accountId}@exemple.bf`, name, phone: '+22670112233', state,
});
/** Shop+'s resellers: one to let in, and the codes he can give. */
const revendeuses: Route = (path, body, _s, headers) => {
  if (!path.startsWith('/reseller/') && !path.startsWith('/buyer/')) return null;
  if (headers['authorization'] !== `Bearer ${CLE_C}`) return { status: 401, json: { error: 'unauthorized' } };
  if (path === '/reseller/accounts') return { status: 200, json: { ok: true, accounts: [compte('rs-0001', 'Mariam', 'active'), compte('rs-0002', 'Fati', 'pending_access')] } };
  if (path === '/reseller/suivi') return { status: 200, json: { ok: true, total: 1, lignes: [{ accountId: 'rs-0001', incomplet: false, name: 'Mariam', netFcfa: 1_500, state: 'active', ventes: 1 }] } };
  if (path === '/reseller/accounts/access-code') return { status: 200, json: { ok: true, accountId: body?.['accountId'], code: 'SPA-FATI-0001' } };
  if (path === '/buyer/accounts/recovery-code') return { status: 200, json: { ok: true, code: 'SPR-ABCD-EFGH-IJKL-MNOP', expiresAt: '2026-12-26T08:00:00.000Z' } };
  return null;
};
const gain = (orderId: string): Json => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: T, productVersionId: `pv-${orderId}`, zoneTo: 'Gounghin', livree: false, obligations: [],
  split: { sellerBasePrice: 10_000, sellerFundedCommission: 1_000, resellerMarkup: 1_500, deliveryFee: 1_000, productSubtotal: 11_500, buyerTotal: 12_500, sellerPlatformFee: 0, sellerNet: 9_000, resellerPlatformFee: 0, resellerNet: 2_500 },
});
const gains: Route = (path) => (path.endsWith('/gains') ? { status: 200, json: { ok: true, gains: [gain('ord-vente')] as never } } : null);
const commande = (orderId: string, productName: string): Json => ({
  productPhotoRef: '', offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY', zoneTo: 'Gounghin', sellerBasePrice: 9_000, supplierId: 'fatou', supplierResolved: true,
  registeredAt: T, paidAt: T, orderId, productVersionId: `pv-${orderId}`, productName,
});
/** His own order book: what a walk takes out of it has left the list. */
const carnet = (lignes: Json[]): Route => (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [...lignes] as never } } : null);
/** His catalogue, one product in it until he deletes it. `muet`: it cannot be read. */
function catalogue(etat = { muet: false }): Route {
  const lignes: Json[] = [{ offerId: 'o1', productVersionId: 'pv-1', name: 'Pagne wax', category: 'fashion_bags_fabrics', basePrice: 7_000, resellerCommission: 700, available: 9, assetRefs: [], supplierId: 'fatou' }];
  return (path, body) => {
    if (path === '/offers/inventaire') return etat.muet ? { status: 503, json: { ok: false } } : { status: 200, json: { asOf: T, items: [...lignes] as never } };
    if (path === '/offers/stock/attente') return { status: 200, json: { enAttente: 0 } };
    if (path === '/offers/stock') {
      const available = body?.['available'] as number;
      lignes[0] = { ...lignes[0], available, stockConfirmedAt: T };
      return { status: 200, json: { status: 'adjusted', available, compte: available, enAttente: 0, stockConfirmedAt: T } };
    }
    if (path !== '/offers/delete') return null;
    lignes.splice(0, 1);
    return { status: 200, json: { status: 'deleted', offerId: 'o1' } };
  };
}

// ── every list that opens a page ─────────────────────────────────────────────
const enPage = (s: Screen): boolean => s.texts().includes('Retour');
const surUnePage = (s: Screen): Promise<void> => attendre(s, () => enPage(s), 'his page');
const surLaListe = (s: Screen, dit: string): Promise<void> => attendre(s, () => !enPage(s) && s.shows(dit), 'back on his list');

async function salle(zone: Parameters<typeof bureau>[0], routes: Route[], dit: string, avant: () => void = () => {}): Promise<Screen> {
  avant();
  wire([...routes, PANNE]);
  const s = await mountEcran(bureau(zone));
  await attendre(s, () => s.shows(dit), `« ${dit} »`);
  return s;
}
/** « Livraisons » on one of its tabs, Séra's book as the walk wants it. */
async function livraisons(onglet: string, dit: string, livre = sera()): Promise<Screen> {
  const s = await salle('coursiers', [livre.route, boutik().route], 'À régler');
  await s.press(onglet);
  await attendre(s, () => s.shows(dit), `« ${dit} »`);
  return s;
}
const fonds = (claims = [reclamation({ orderId: 'ord-fonds', faute: 'buyer', etat: 'opened', ouverteLe: T })], dit = 'ord-fonds'): Promise<Screen> =>
  salle('fonds', [livreFondsSubstitut({ cle: 'cle-fonds', claims, mode: 'pages' }).route], dit, () => {
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = FONDS;
  });
/** « Incidents », with one alert Séra holds open, one he has seen, one parcel on the road, and one order Shop+ flags. */
function incidents(livre = sera()): Promise<Screen> {
  livre.livre.confiees = [confiee('ord-colis', 'rider-awa', 'asg-colis')];
  livre.livre.partis.add('ord-colis');
  livre.livre.tient = { 'rider-awa': ['ord-colis'] };
  const s = shop();
  s.livre.signalees = ['ord-signalee'];
  const alertes = livreHistorique(CLE_SERA, [ouverte('drop_code_locked', 'ord-code', T), vue('ready_package_no_task', 'ord-vu', T, T)]);
  return salle('incidents', [alertes.route, livre.route, s.route, boutik().route], 'Voir les éléments à vérifier').then(async (e) => {
    await attendre(e, () => e.shows('Code de la cliente bloqué') && e.shows('Déclarer ce colis perdu'), 'the whole room');
    return e;
  });
}
async function ventes(livre = gains): Promise<Screen & { vers: (v: VueFinances) => Promise<void> }> {
  wire([livre, shop().route, PANNE]);
  let changer: (v: VueFinances) => void = () => {};
  function Hote() {
    const [v, setV] = React.useState<VueFinances>('ventes');
    changer = setV;
    return <SGainsReel vue={v} />;
  }
  const s = await mountEcran(<Hote />);
  await attendre(s, () => s.shows('ord-vente'), 'the paid sales');
  return { ...s, vers: async (v) => { await act(async () => changer(v)); await s.settle(); } };
}
async function commandes(lignes: Json[] = [commande('ord-sac', 'Sac en cuir')]): Promise<Screen> {
  wire([carnet(lignes), boutik().route, PANNE]);
  const s = await mountEcran(<SCommandesReel />);
  await attendre(s, () => s.shows('Sac en cuir'), 'his orders');
  return s;
}
async function produits(etat?: { muet: boolean }): Promise<Screen> {
  wire([catalogue(etat), boutik().route, PANNE]);
  const s = await mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId="supplier-founder-001" cache={{ current: { rows: null, asOf: null } }} />);
  await attendre(s, () => s.shows('Pagne wax'), 'his products');
  return s;
}

const LISTES: readonly { readonly nom: string; readonly ouvrir: () => Promise<Screen>; readonly ligne: string; readonly dit: string }[] = [
  { nom: 'Fournisseurs', ouvrir: () => salle('fournisseurs', [boutik().route], 'Fatou Sawadogo'), ligne: 'Fatou Sawadogo', dit: 'Ajouter un fournisseur' },
  { nom: 'Fournisseurs, « Ajouter un fournisseur »', ouvrir: () => salle('fournisseurs', [boutik().route], 'Fatou Sawadogo'), ligne: 'Ajouter un fournisseur', dit: 'Fatou Sawadogo' },
  { nom: 'Revendeuses, « Comptes »', ouvrir: () => salle('revendeuses', [revendeuses, boutik().route], 'Fati'), ligne: 'Fati', dit: 'Mariam' },
  {
    nom: 'Revendeuses, « Ventes »',
    ouvrir: async () => {
      const s = await salle('revendeuses', [revendeuses, boutik().route], 'Fati');
      await s.press('Ventes');
      return s;
    },
    ligne: 'Mariam',
    dit: 'Ventes confirmées et gains nets', // what that tab alone says: he is back on it
  },
  { nom: 'Livraisons, « Courses »', ouvrir: () => livraisons('Courses', 'ord-1'), ligne: 'ord-1', dit: 'ord-1' },
  { nom: 'Livraisons, « Coursiers »', ouvrir: () => livraisons('Coursiers', 'Issa'), ligne: 'Issa', dit: 'Awa' },
  { nom: 'Livraisons, « Inscrire »', ouvrir: () => livraisons('Coursiers', 'Issa'), ligne: 'Inscrire un coursier', dit: 'Awa' },
  { nom: 'Fonds', ouvrir: () => fonds(), ligne: 'ord-fonds', dit: 'ord-fonds' },
  { nom: 'Fonds, « Ouvrir une réclamation »', ouvrir: () => fonds(), ligne: 'Ouvrir une réclamation', dit: 'ord-fonds' },
  { nom: 'Fonds, « Déclarer le solde »', ouvrir: () => fonds(), ligne: 'Déclarer le solde', dit: 'ord-fonds' },
  { nom: 'Incidents, une alerte de Séra', ouvrir: incidents, ligne: 'Code de la cliente bloqué', dit: 'Voir les éléments à vérifier' },
  { nom: 'Incidents, « Alertes déjà vues »', ouvrir: incidents, ligne: 'Voir les alertes déjà vues', dit: 'Voir les éléments à vérifier' },
  { nom: 'Incidents, « Colis perdu en route »', ouvrir: incidents, ligne: 'Déclarer ce colis perdu', dit: 'Voir les éléments à vérifier' },
  { nom: 'Incidents, « À vérifier »', ouvrir: incidents, ligne: 'Voir les éléments à vérifier', dit: 'Code de la cliente bloqué' },
  { nom: 'Commandes', ouvrir: () => commandes(), ligne: 'Sac en cuir', dit: 'Sac en cuir' },
  { nom: 'Catalogue', ouvrir: () => produits(), ligne: 'Pagne wax', dit: 'en ligne' },
  { nom: 'Finances, « Ventes payées »', ouvrir: () => ventes(), ligne: 'ord-vente', dit: 'ord-vente' },
];

describe('PAGE-EN-HAUT-1 — a page opens at its top, and he finds his list where he left it', () => {
  it.each(LISTES)('$nom', async ({ ouvrir, ligne, dit }) => {
    const s = await ouvrir();
    descendre(s, LOIN);
    await s.press(ligne);
    await surUnePage(s);
    expect(hauteur(s), 'the page opens at its top').toBe(0);

    descendre(s, PLUS_BAS); // he reads it down
    await s.press('Retour');
    await surLaListe(s, dit);
    expect(hauteur(s), '« Retour »: his list, where he left it').toBe(LOIN);

    await s.press(ligne);
    await surUnePage(s);
    expect(hauteur(s), 'and again at its top').toBe(0);
    nav.retour();
    await s.settle();
    await laisser(s);
    expect(nav.sorties, 'the phone’s Back stays in the console').toBe(0);
    await surLaListe(s, dit);
    expect(hauteur(s), 'the phone’s Back: his list, where he left it').toBe(LOIN);
    expect(nav.entrees, 'nothing is left behind in his history').toBe(0);
    expect(nav.traverseesMultiples).toBe(0);
    sansGlisser(s);
    s.unmount();
  }, 30_000);

  it('« Alertes déjà vues », a page over a page: each « Retour », and each Back, gives back its own place', async () => {
    const s = await incidents();
    descendre(s, LOIN);
    await s.press('Voir les alertes déjà vues');
    await attendre(s, () => s.shows('Colis prêt, sans course'), 'the seen alerts');
    expect(hauteur(s)).toBe(0);

    for (const revenir of [() => s.press('Retour'), async () => { nav.retour(); await s.settle(); await laisser(s); }]) {
      descendre(s, 900);
      await s.press('Colis prêt, sans course');
      await attendre(s, () => !s.shows('Alertes déjà vues') && enPage(s), 'one seen alert');
      expect(hauteur(s), 'its page opens at its top').toBe(0);
      descendre(s, PLUS_BAS);
      await revenir();
      await attendre(s, () => s.shows('Alertes déjà vues'), 'back on the seen alerts');
      expect(hauteur(s), 'the seen alerts, where he left them').toBe(900);
    }

    await s.press('Retour');
    await surLaListe(s, 'Voir les éléments à vérifier');
    expect(hauteur(s), 'the room, where he left it').toBe(LOIN);
    expect([nav.sorties, nav.entrees, nav.traverseesMultiples]).toEqual([0, 0, 0]);
    s.unmount();
  }, 30_000);

  it('a lost parcel: the page that says it is final opens at its top; Séra’s answer comes where he pressed', async () => {
    const s = await incidents();
    descendre(s, LOIN);
    await s.press('Déclarer ce colis perdu');
    await surUnePage(s);
    await s.type('15 000', 'Commande');
    descendre(s, PLUS_BAS);
    await s.press('Continuer');
    await attendre(s, () => s.canPress('Oui, déclarer perdu'), 'the last question');
    expect(hauteur(s), 'the question is read from its top').toBe(0);

    descendre(s, PLUS_BAS);
    await s.press('Oui, déclarer perdu');
    await attendre(s, () => s.shows('Séra a déclaré le colis perdu.'), 'Séra’s answer');
    expect(hauteur(s), 'nothing moves under his eyes while Séra answers').toBe(PLUS_BAS);
    const lent = retenir({ base: SERA });
    await s.press('Retour');
    await surLaListe(s, t('perdu.chargement'));
    expect(hauteur(s), 'the parcels are being read again: nothing to come back to yet').toBe(0);
    lent.finir();
    await attendre(s, () => s.shows(t('perdu.vide')), 'the parcels, read again');
    expect(hauteur(s), 'the room, where he left it').toBe(LOIN);
    s.unmount();
  }, 30_000);
});

describe('PAGE-EN-HAUT-1 — he goes back while his list is being read again: its top, then his place once its rows are there', () => {
  const parRetour = (s: Screen): Promise<void> => s.press('Retour');
  const parLeTelephone = async (s: Screen): Promise<void> => {
    nav.retour();
    await s.settle();
    await s.settle();
  };

  /** Catalogue: he counts a product found far down, and leaves its page before the list has been read again. */
  async function compterEtRevenir(s: Screen, revenir: (s: Screen) => Promise<void>): Promise<ReturnType<typeof retenir>> {
    descendre(s, LOIN);
    await s.press('Pagne wax');
    await surUnePage(s);
    await s.press(t('produits.stock_confirmer'));
    await s.type('8', t('produits.stock_combien'));
    const lent = retenir();
    await s.press(t('produits.stock_envoyer'));
    await lent.relacher('/offers/stock');
    await attendre(s, () => lent.enRoute('/offers/inventaire') === 1, 'the count is written, his list asked again');
    await revenir(s);
    await surLaListe(s, t('produits.chargement'));
    expect(hauteur(s), 'no row yet: its top').toBe(0);
    return lent;
  }
  it.each([['« Retour »', parRetour], ['the phone’s Back', parLeTelephone]] as const)('Catalogue, a stock he has just counted, %s', async (_nom, revenir) => {
    const s = await produits();
    const lent = await compterEtRevenir(s, revenir);
    lent.finir();
    await attendre(s, () => s.shows('Pagne wax'), 'his products');
    expect(hauteur(s)).toBe(LOIN);
    expect([nav.sorties, nav.entrees]).toEqual([0, 0]);
    s.unmount();
  }, 30_000);

  it('Catalogue, and the reading fails: he stays at the top, where it is said', async () => {
    const etat = { muet: false };
    const s = await produits(etat);
    const lent = await compterEtRevenir(s, parRetour);
    etat.muet = true;
    lent.finir();
    await attendre(s, () => s.shows(t('produits.lecture_echec')) && s.shows('Pagne wax'), 'the list he had, and that it was not read');
    expect(hauteur(s), 'his place would hide why the list is old').toBe(0);
    etat.muet = false;
    await s.press('Réessayer');
    await attendre(s, () => !s.shows(t('produits.lecture_echec')) && s.shows('Pagne wax'), 'his products');
    expect(hauteur(s), 'and nothing pulls him down later').toBe(0);
    s.unmount();
  }, 30_000);

  /** « Coursiers »: he takes Awa's code back, and leaves her page before Séra's list has been read again. */
  async function coursiersRelus(livre = sera()): Promise<{ s: Screen; lent: ReturnType<typeof retenir> }> {
    const s = await livraisons('Coursiers', 'Issa', livre);
    descendre(s, LOIN);
    await s.press('Awa');
    await surUnePage(s);
    await s.press('Retirer le code');
    const lent = retenir({ base: SERA });
    await s.press('Oui, retirer le code');
    await lent.relacher('/ops/rider-code/revoke');
    await attendre(s, () => lent.enRoute('/ops/riders') === 1, 'the riders asked again');
    descendre(s, PLUS_BAS);
    await s.press('Retour');
    await surLaListe(s, t('coursiers.chargement'));
    expect(hauteur(s), 'no row yet: its top').toBe(0);
    return { s, lent };
  }
  it('Livraisons, « Coursiers », a code he has just taken back', async () => {
    const { s, lent } = await coursiersRelus();
    lent.finir();
    await attendre(s, () => s.shows('Issa'), 'the riders');
    expect(hauteur(s)).toBe(LOIN);
    sansGlisser(s);
    s.unmount();
  }, 30_000);

  it('the same, and he has moved meanwhile: nothing moves under his thumb', async () => {
    const { s, lent } = await coursiersRelus();
    descendre(s, PLUS_BAS);
    lent.finir();
    await attendre(s, () => s.shows('Issa'), 'the riders');
    expect(hauteur(s)).toBe(PLUS_BAS);
    s.unmount();
  }, 30_000);

  it('the same, and he is on another tab when the riders come: that tab stays at its top, and theirs too', async () => {
    const { s, lent } = await coursiersRelus();
    await s.press('Courses');
    await attendre(s, () => s.shows('ord-1'), 'the courses');
    expect(hauteur(s), 'the riders’ place is not this tab’s').toBe(0);
    lent.finir();
    await laisser(s);
    expect(hauteur(s)).toBe(0);
    await s.press('Coursiers');
    await attendre(s, () => s.shows('Issa'), 'the riders');
    expect(hauteur(s)).toBe(0);
    s.unmount();
  }, 30_000);

  it('the same, and he opens another page meanwhile: it opens at its top, and gives back where he was then', async () => {
    const { s, lent } = await coursiersRelus();
    descendre(s, PLUS_BAS);
    await s.press('Inscrire un coursier');
    await surUnePage(s);
    lent.finir();
    await laisser(s);
    expect(hauteur(s), 'the riders have come: this page is not theirs to move').toBe(0);
    await s.press('Retour');
    await surLaListe(s, 'Issa');
    expect(hauteur(s)).toBe(PLUS_BAS);
    s.unmount();
  }, 30_000);

  it('the same, and Séra does not answer: he stays at the top, and « Réessayer » leaves him there', async () => {
    const livre = sera();
    const { s, lent } = await coursiersRelus(livre);
    livre.livre.muettes.add('/ops/riders');
    lent.finir();
    await attendre(s, () => s.shows(t('coursiers.echec')), 'the riders were not read');
    expect(hauteur(s)).toBe(0);
    livre.livre.muettes.clear();
    await s.press('Réessayer');
    await attendre(s, () => s.shows('Issa'), 'the riders');
    expect(hauteur(s)).toBe(0);
    s.unmount();
  }, 30_000);

  it('Incidents, a parcel he has just declared lost, and Séra’s board does not answer: he stays at the top, and the next minute leaves him there', async () => {
    const livre = sera();
    const s = await incidents(livre);
    descendre(s, LOIN);
    await s.press('Déclarer ce colis perdu');
    await s.type('15 000', 'Commande');
    await s.press('Continuer');
    await s.press('Oui, déclarer perdu');
    await attendre(s, () => s.shows('Séra a déclaré le colis perdu.'), 'Séra’s answer');
    livre.livre.muettes.add('/ops/board');
    await s.press('Retour');
    await surLaListe(s, t('perdu.echec_lecture'));
    expect(hauteur(s)).toBe(0);
    livre.livre.muettes.clear();
    await uneMinute(s);
    expect(s.shows(t('perdu.vide')), 'the parcels, read by the minute').toBe(true);
    expect(hauteur(s)).toBe(0);
    s.unmount();
  }, 30_000);

  it('Incidents: the parcels on the road are not read again for a page he opened and closed: his place is there at once', async () => {
    const s = await incidents();
    descendre(s, LOIN);
    await s.press('Voir les éléments à vérifier');
    await surUnePage(s);
    expect(s.shows('Déclarer ce colis perdu'), 'the page is alone on screen').toBe(false);
    const lent = retenir({ base: SERA });
    await s.press('Retour');
    await surLaListe(s, 'Voir les éléments à vérifier');
    expect(s.shows('Déclarer ce colis perdu'), `the parcels above his place are drawn with it. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(lent.enRoute('/ops/board')).toBe(0);
    expect(hauteur(s)).toBe(LOIN);
    lent.finir();
    s.unmount();
  }, 30_000);
});

describe('PAGE-EN-HAUT-1 — the same, when something went wrong meanwhile', () => {
  it('Catalogue, while its reading fails: the list he already had, his place in it, and its page at its top', async () => {
    const cache: { current: ProduitsCache } = { current: { rows: null, asOf: null } };
    const monter = (): Promise<Screen> => mountEcran(<SProduitsReal st={initialState()} d={() => {}} supplierId="supplier-founder-001" cache={cache} />);
    wire([catalogue(), boutik().route, PANNE]);
    const lue = await monter();
    await attendre(lue, () => lue.shows('Pagne wax'), 'his products');
    lue.unmount();
    wire([(path) => (path === '/offers/inventaire' ? { status: 503, json: { ok: false } } : null), boutik().route, PANNE]);
    const s = await monter();
    await attendre(s, () => s.canPress('Réessayer') && s.shows('Pagne wax'), 'the list he had, and that it was not read');
    descendre(s, LOIN);
    await s.press('Pagne wax');
    await surUnePage(s);
    expect(hauteur(s)).toBe(0);
    descendre(s, PLUS_BAS);
    await s.press('Retour');
    await surLaListe(s, 'Pagne wax');
    expect(hauteur(s)).toBe(LOIN);
    s.unmount();
  }, 30_000);

  it('Commandes: « c’est bien passé », said on the order’s page, is not said again by the list when the phone’s Back leaves it', async () => {
    const sac = commande('ord-sac', 'Sac en cuir');
    const lignes = [sac];
    const perdue: Route = (path) => {
      if (path !== '/fulfillment/order/annuler') return null;
      lignes[0] = { ...sac, fulfillment: { refusedAt: '2026-12-25T09:00:00.000Z', refusPar: 'fondateur' } };
      return { status: 503, json: { ok: false } };
    };
    wire([perdue, carnet(lignes), boutik().route, PANNE]);
    const s = await mountEcran(<SCommandesReel />);
    await attendre(s, () => s.shows('Sac en cuir'), 'his orders');
    await s.press('Sac en cuir');
    await s.press('Annuler et rembourser');
    await s.press('Oui, annuler et rembourser');
    await attendre(s, () => s.shows(t('reponse.passe')), '« c’est bien passé »');
    nav.retour();
    await s.settle();
    await laisser(s);
    await attendre(s, () => !enPage(s), 'back on his list');
    expect(s.shows(t('reponse.passe')), 'his page has said it').toBe(false);
    s.unmount();
  }, 30_000);

  it('Fournisseurs: he adds one and the answer is lost: her page, found by the list read again, opens at its top; then his place', async () => {
    const b = boutik();
    const perdue: Route = (path, body) => {
      if (path !== '/fulfillment/supplier-code') return null;
      b.admis.push({ supplierId: 'awa', nom: String(body?.['nom']) });
      return { status: 503, json: { ok: false } };
    };
    const s = await salle('fournisseurs', [perdue, b.route], 'Fatou Sawadogo');
    descendre(s, LOIN);
    await s.press('Ajouter un fournisseur');
    await surUnePage(s);
    await s.type('Awa Ouédraogo', 'Nom du fournisseur');
    descendre(s, PLUS_BAS);
    await s.press('Créer cet accès fournisseur');
    await attendre(s, () => s.shows(t('reponse.passe')) && s.shows('Awa Ouédraogo'), 'her page');
    expect(hauteur(s)).toBe(0);
    await s.press('Retour');
    await surLaListe(s, 'Fatou Sawadogo');
    expect(hauteur(s)).toBe(LOIN);
    expect([nav.sorties, nav.entrees]).toEqual([0, 0]);
    s.unmount();
  }, 30_000);

  it('Revendeuses: the key refused on her page: the key’s door stands at the top, and it is no page to go back from', async () => {
    let refusee = false;
    const s = await salle('revendeuses', [(path) => (refusee && path.startsWith('/reseller/') ? { status: 401, json: { error: 'unauthorized' } } : null), revendeuses, boutik().route], 'Fati');
    descendre(s, LOIN);
    await s.press('Fati');
    await surUnePage(s);
    descendre(s, PLUS_BAS);
    refusee = true;
    await s.press('Donner son code');
    await attendre(s, () => s.canPress('Ressaisir la clé'), 'the key refused');
    await laisser(s);
    expect(hauteur(s)).toBe(0);
    expect(nav.entrees).toBe(0);
    s.unmount();
  }, 30_000);

  it('moved before the browser draws: he never sees a page at the height of his list, nor his list at the height of a page', async () => {
    const dessinee: number[] = [];
    let cadre: CadreDefilant | null = null;
    let revenir: () => void = () => {};
    // A layout effect placed after the rule's own sees what the browser is about to draw.
    function Salle({ salle: nom, page, fermer }: { salle: string; page: string | null; fermer: () => void }) {
      useSalle(nom);
      revenir = usePage(page, fermer);
      React.useLayoutEffect(() => { dessinee.push(cadre?.scrollTop ?? -1); });
      return <ScrollView ref={(c: CadreDefilant | null) => { cadre = c; cadreDePage(c); }} />;
    }
    function Hote() {
      const [page, setPage] = React.useState<string | null>(null);
      const [nom, setNom] = React.useState('a');
      ouvrirPage = setPage;
      changerDeSalle = setNom;
      return <Salle salle={nom} page={page} fermer={() => setPage(null)} />;
    }
    let ouvrirPage: (p: string) => void = () => {};
    let changerDeSalle: (n: string) => void = () => {};
    const s = await mountEcran(<Hote />);
    cadre!.scrollTop = LOIN;
    await act(async () => ouvrirPage('p'));
    await act(async () => revenir());
    await act(async () => changerDeSalle('b'));
    expect(dessinee, 'the room, its page, the room again where he left it, the next room').toEqual([0, 0, LOIN, 0]);
    s.unmount();
  });

  it('a « Retour » that comes once his page has closed by itself: the next page still opens at its top', async () => {
    let ouvrirPage: (p: string | null) => void = () => {};
    let revenir: () => void = () => {};
    function Salle() {
      const [page, setPage] = React.useState<string | null>(null);
      ouvrirPage = setPage;
      revenir = usePage(page, () => setPage(null));
      return <ScrollView ref={cadreDePage} />;
    }
    const s = await mountEcran(<Salle />);
    descendre(s, LOIN);
    await act(async () => ouvrirPage('a'));
    const sonRetour = revenir;
    await act(async () => ouvrirPage(null)); // it closes by itself, his thumb already on its way
    await act(async () => sonRetour());
    descendre(s, LOIN);
    await act(async () => ouvrirPage('b'));
    expect(hauteur(s)).toBe(0);
    s.unmount();
  });
});

describe('PAGE-EN-HAUT-1 — a page that closes by itself leaves his list at its top: what there is to say is said there', () => {
  /** From far down `s`, he opens `ligne` and reads it down; then something closes his page. */
  async function ouvrirEtLire(s: Screen, ligne: string): Promise<void> {
    descendre(s, LOIN);
    await s.press(ligne);
    await surUnePage(s);
    descendre(s, PLUS_BAS);
  }
  const enHaut = async (s: Screen, dit: string): Promise<void> => {
    await surLaListe(s, dit);
    expect(hauteur(s), `his list, from its top: « ${dit} »`).toBe(0);
    expect([nav.sorties, nav.entrees, nav.traverseesMultiples]).toEqual([0, 0, 0]);
    s.unmount();
  };

  it('a course Séra no longer holds', async () => {
    const livre = sera();
    const s = await livraisons('Courses', 'ord-1', livre);
    await ouvrirEtLire(s, 'ord-1');
    livre.livre.enAttente = [];
    await uneMinute(s);
    await enHaut(s, "Cette course n'est plus sur le tableau.");
  }, 30_000);

  it('the same after a « Retour » of his: that one is over', async () => {
    const livre = sera();
    const s = await livraisons('Courses', 'ord-1', livre);
    await ouvrirEtLire(s, 'ord-1');
    await s.press('Retour');
    await surLaListe(s, 'ord-1');
    expect(hauteur(s)).toBe(LOIN);
    await ouvrirEtLire(s, 'ord-1');
    livre.livre.enAttente = [];
    await uneMinute(s);
    await enHaut(s, "Cette course n'est plus sur le tableau.");
  }, 30_000);

  it('a rider Séra no longer lists', async () => {
    const livre = sera();
    const s = await livraisons('Coursiers', 'Issa', livre);
    await ouvrirEtLire(s, 'Issa');
    livre.livre.riders = livre.livre.riders.filter((r) => r['riderId'] !== 'rider-issa');
    await uneMinute(s);
    await enHaut(s, "Ce coursier n'est plus dans la liste.");
  }, 30_000);

  it('a course he has just taken back from its rider', async () => {
    const livre = sera();
    livre.livre.enAttente = [];
    livre.livre.confiees = [confiee('ord-7', 'rider-awa', 'asg-awa')];
    livre.livre.payees.add('ord-7');
    const s = await livraisons('Courses', 'ord-7', livre);
    await ouvrirEtLire(s, 'ord-7');
    await s.press('Retirer cette course');
    await s.press('Oui, retirer');
    await attendre(s, () => s.canPress('Reprendre'), 'Séra kept the course: its buyer paid');
    await s.press('Reprendre');
    await s.press('Non, reprendre la course');
    await enHaut(s, 'Course reprise : ');
  }, 30_000);

  it('an alert closed from another screen', async () => {
    const alertes = livreLogistique(SERA, CLE_SERA, [{ id: 'drop_code_locked:ord-code', scenario: 'drop_code_locked', orderId: 'ord-code', since: T }]);
    const s = await salle('incidents', [alertes.route, sera().route, boutik().route], 'Code de la cliente bloqué');
    await ouvrirEtLire(s, 'Code de la cliente bloqué');
    await alertes.repondre(`${SERA}/ops/alertes/ack`, { method: 'POST', headers: { Authorization: `Bearer ${CLE_SERA}` }, body: JSON.stringify({ id: 'drop_code_locked:ord-code', by: 'founder' }) });
    await uneMinute(s);
    await enHaut(s, 'Cette alerte n’est plus ouverte chez Séra.');
  }, 30_000);

  it('a claim of the older page, once the fund’s book is read again without that page', async () => {
    const reglee = (i: number) => reclamation({ orderId: `ord-f${i}`, faute: 'buyer', etat: 'closed_no_payout', ouverteLe: T, fermeeLe: new Date(Date.parse(T) + i * 60_000).toISOString() });
    const s = await fonds(Array.from({ length: 21 }, (_, i) => reglee(i + 10)), 'ord-f30');
    await s.press('Voir les réclamations plus anciennes');
    await attendre(s, () => s.canPress('ord-f10'), 'the oldest claim');
    const lent = retenir({ base: FONDS });
    await s.press(ACTUALISER);
    await ouvrirEtLire(s, 'ord-f10');
    lent.finir();
    await enHaut(s, 'ord-f30');
  }, 30_000);

  it('a sale that a later reading no longer holds', async () => {
    let encore = true;
    const s = await ventes((path, body, search, headers) => (path.endsWith('/gains') && !encore ? { status: 200, json: { ok: true, gains: [] } } : gains(path, body, search, headers)));
    const lent = retenir({ base: SHOP });
    encore = false;
    await s.press(ACTUALISER);
    await ouvrirEtLire(s, 'ord-vente');
    lent.finir();
    await enHaut(s, 'Pas encore de vente payée.');
  }, 30_000);

  it('an alert he has just seen', async () => {
    const alertes = livreLogistique(SERA, CLE_SERA, [{ id: 'drop_code_locked:ord-code', scenario: 'drop_code_locked', orderId: 'ord-code', since: T }]);
    const s = await salle('incidents', [alertes.route, sera().route, boutik().route], 'Code de la cliente bloqué');
    await ouvrirEtLire(s, 'Code de la cliente bloqué');
    await s.press("J'ai vu");
    await enHaut(s, 'Séra a noté que vous avez vu l’alerte.');
  }, 30_000);

  it('an order that left his book', async () => {
    const lignes = [commande('ord-sac', 'Sac en cuir'), commande('ord-pagne', 'Pagne wax')];
    const s = await commandes(lignes);
    await ouvrirEtLire(s, 'Sac en cuir');
    lignes.splice(0, 1);
    await uneMinute(s);
    await enHaut(s, 'Cette commande a quitté la liste.');
  }, 30_000);

  it('a supplier he has erased', async () => {
    const b = boutik();
    const erase: Route = (path) => {
      if (path !== '/fulfillment/supplier/effacer') return null;
      b.admis.splice(0, 1);
      return { status: 200, json: { ok: true, supplierId: 'fatou', supprimes: 0, refs: [] } };
    };
    b.admis.push({ supplierId: 'salif', nom: 'Salif Kaboré' });
    storage({ 'boutik.operateur.cle': OPS, 'boutik.photos.cle': 'cle-photos' });
    const s = await salle('fournisseurs', [erase, b.route], 'Fatou Sawadogo');
    await ouvrirEtLire(s, 'Fatou Sawadogo');
    await s.press("Couper l'accès");
    await s.press("Oui, couper l'accès");
    await attendre(s, () => s.shows('Supprimer définitivement'), 'his access is cut');
    await s.press('Supprimer définitivement');
    await s.press('Oui, tout effacer');
    await enHaut(s, 'Salif Kaboré');
  }, 30_000);

  it('a product he has deleted', async () => {
    const s = await produits();
    await ouvrirEtLire(s, 'Pagne wax');
    await s.press('Supprimer ce produit');
    await s.press('Oui, supprimer');
    await enHaut(s, 'Lister un produit');
  }, 30_000);

  it('the fund’s balance he has declared', async () => {
    const livre = livreFondsSubstitut({ cle: 'cle-fonds', claims: [reclamation({ orderId: 'ord-fonds', faute: 'buyer', etat: 'opened', ouverteLe: T })], mode: 'pages' });
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = FONDS;
    const s = await salle('fonds', [(path, body) => (path === '/fund' && body !== null ? { status: 200, json: { ok: true } } : null), livre.route], 'ord-fonds');
    await ouvrirEtLire(s, 'Déclarer le solde');
    await s.type('500000', 'Solde du compte en francs');
    await s.press('Enregistrer le solde daté');
    await enHaut(s, 'ord-fonds');
  }, 30_000);
});

describe('PAGE-EN-HAUT-1 — another room opens at its top', () => {
  it('from far down « Fournisseurs », every other room of the desk; and « Fournisseurs » again', async () => {
    process.env['EXPO_PUBLIC_PROTECTION_BASE'] = FONDS;
    const s = await salle('fournisseurs', [sera().route, shop().route, revendeuses, boutik().route], 'Fatou Sawadogo');
    for (const zone of ['coursiers', 'revendeuses', 'incidents', 'fonds', 'parametres', 'fournisseurs'] as const) {
      descendre(s, LOIN);
      await s.rerender(bureau(zone));
      await laisser(s);
      expect(hauteur(s), zone).toBe(0);
    }
    s.unmount();
  }, 30_000);

  it('a room he leaves on one of its pages: the next opens at its top, and nothing is left behind in his history', async () => {
    const s = await salle('fournisseurs', [sera().route, revendeuses, boutik().route], 'Fatou Sawadogo');
    descendre(s, LOIN);
    await s.press('Fatou Sawadogo');
    await surUnePage(s);
    expect(nav.entrees, 'his page is one layer').toBe(1);
    descendre(s, PLUS_BAS);
    await s.rerender(bureau('revendeuses'));
    await attendre(s, () => s.shows('Fati'), 'the resellers');
    expect(hauteur(s)).toBe(0);
    expect(nav.entrees, 'the page he left took its entry with it').toBe(0);
    s.unmount();
  }, 30_000);

  it('« Revendeuses » keeps her page while he is elsewhere: it is there again, at its top, and « Retour » is the list’s top', async () => {
    const s = await salle('revendeuses', [sera().route, revendeuses, boutik().route], 'Fati');
    descendre(s, LOIN);
    await s.press('Fati');
    await surUnePage(s);
    await s.rerender(bureau('coursiers'));
    await attendre(s, () => s.shows('À régler'), 'the riders’ desk');
    descendre(s, 700);
    await s.rerender(bureau('revendeuses'));
    await attendre(s, () => enPage(s) && s.shows('rs-0002'), 'her page again');
    expect(hauteur(s)).toBe(0);
    await s.press('Retour');
    await surLaListe(s, 'Mariam');
    expect(hauteur(s), 'never the height of another room').toBe(0);
    s.unmount();
  }, 30_000);

  it('Finances: from far down the paid sales, the refunds open at their top; and the sales again', async () => {
    const s = await ventes();
    for (const vueDe of ['remboursements', 'ventes'] as const) {
      descendre(s, LOIN);
      await s.vers(vueDe);
      expect(hauteur(s), vueDe).toBe(0);
    }
    s.unmount();
  }, 30_000);
});

describe('PAGE-EN-HAUT-1 — a code that shows is at the head of the page he then sees', () => {
  const codeFournisseur: Route = (path) =>
    path === '/fulfillment/supplier-code' ? { status: 200, json: { ok: true, supplierId: 'fatou', code: 'BTK-NEUF-0001', mintedAt: '2026-12-25T09:30:00.000Z' } } : null;
  const nouveauCode = async (s: Screen): Promise<void> => {
    await s.press('Changer son code');
    await s.press('Oui, un nouveau code');
  };

  it('Fournisseurs: the new code, then the list while it still shows, then his place once it is noted', async () => {
    const s = await salle('fournisseurs', [codeFournisseur, boutik().route], 'Fatou Sawadogo');
    descendre(s, LOIN);
    await s.press('Fatou Sawadogo');
    await surUnePage(s);
    descendre(s, PLUS_BAS);
    await nouveauCode(s);
    await attendre(s, () => s.shows('BTK-NEUF-0001'), 'the new code');
    expect(hauteur(s), 'the code is where he looks').toBe(0);

    // Back on the list with the code still to note: it stands at the head of the list.
    await s.press('Retour');
    await surLaListe(s, 'BTK-NEUF-0001');
    expect(hauteur(s), 'not his place: the code would be out of sight').toBe(0);

    await s.press('Fatou Sawadogo');
    await surUnePage(s);
    descendre(s, PLUS_BAS);
    await s.press("C'est noté");
    expect(s.shows('BTK-NEUF-0001')).toBe(false);
    expect(hauteur(s), 'noted: nothing moves under his thumb').toBe(PLUS_BAS);
    s.unmount();
  }, 30_000);

  it('Fournisseurs: a code noted on his page, then « Retour »: the list, where he left it', async () => {
    const s = await salle('fournisseurs', [codeFournisseur, boutik().route], 'Fatou Sawadogo');
    descendre(s, LOIN);
    await s.press('Fatou Sawadogo');
    await surUnePage(s);
    await nouveauCode(s);
    await attendre(s, () => s.shows('BTK-NEUF-0001'), 'the new code');
    await s.press("C'est noté");
    await s.press('Retour');
    await surLaListe(s, 'Ajouter un fournisseur');
    expect(hauteur(s)).toBe(LOIN);
    s.unmount();
  }, 30_000);

  it('Fournisseurs: he went back before the code came: the list goes to it', async () => {
    const s = await salle('fournisseurs', [codeFournisseur, boutik().route], 'Fatou Sawadogo');
    descendre(s, LOIN);
    await s.press('Fatou Sawadogo');
    await surUnePage(s);
    const route = retenir({ base: 'http' });
    await nouveauCode(s);
    await s.press('Retour');
    await surLaListe(s, 'Ajouter un fournisseur');
    expect(hauteur(s), 'no code yet: his place').toBe(LOIN);
    route.finir();
    await attendre(s, () => s.shows('BTK-NEUF-0001'), 'the code, late');
    expect(hauteur(s)).toBe(0);
    s.unmount();
  }, 30_000);

  it('Revendeuses: her code, and « Retour » while it shows', async () => {
    const s = await salle('revendeuses', [revendeuses, boutik().route], 'Fati');
    descendre(s, LOIN);
    await s.press('Fati');
    await surUnePage(s);
    descendre(s, PLUS_BAS);
    await s.press('Donner son code');
    await attendre(s, () => s.shows('SPA-FATI-0001'), 'her code');
    expect(hauteur(s)).toBe(0);
    await s.press('Retour');
    await surLaListe(s, 'SPA-FATI-0001');
    expect(hauteur(s)).toBe(0);
    s.unmount();
  }, 30_000);

  it('Paramètres: a buyer’s code, then the next buyer’s', async () => {
    const s = await salle('parametres', [revendeuses, boutik().route], 'Aider une cliente');
    await s.press('Aider une cliente');
    for (const numero of ['70 12 34 56', '76 54 32 10']) {
      await s.type(numero, 'Numéro de la cliente');
      await s.press('Créer le code');
      descendre(s, PLUS_BAS);
      await s.press('Oui, créer le code');
      await attendre(s, () => s.shows('SPR-ABCD-EFGH-IJKL-MNOP'), 'her code');
      expect(hauteur(s), numero).toBe(0);
      await s.press('C’est fait');
    }
    s.unmount();
  }, 30_000);

  it('a code still to note stands at the head of the next room too; one that comes late, at the head of the room he is in', async () => {
    const s = await salle('parametres', [revendeuses, boutik().route], 'Aider une cliente');
    await s.press('Aider une cliente');
    await s.type('70 12 34 56', 'Numéro de la cliente');
    await s.press('Créer le code');
    await s.press('Oui, créer le code');
    await attendre(s, () => s.shows('SPR-ABCD-EFGH-IJKL-MNOP'), 'the buyer’s code');
    await s.rerender(bureau('revendeuses'));
    await attendre(s, () => s.shows('Fati') && s.shows('SPR-ABCD-EFGH-IJKL-MNOP'), 'the resellers, under it');
    descendre(s, LOIN);
    await s.press('Fati');
    await surUnePage(s);
    await s.press('Retour');
    await surLaListe(s, 'Mariam');
    expect(hauteur(s), 'not his place: the buyer’s code would be out of sight').toBe(0);
    await s.press('C’est fait');

    await s.press('Fati');
    await surUnePage(s);
    const route = retenir({ base: SHOP });
    await s.press('Donner son code');
    await s.rerender(bureau('parametres'));
    await attendre(s, () => s.shows('Aider une cliente'), 'the settings');
    descendre(s, PLUS_BAS);
    route.finir();
    await attendre(s, () => s.shows('SPA-FATI-0001'), 'her code, late');
    expect(hauteur(s)).toBe(0);
    s.unmount();
  }, 30_000);

  it('Livraisons: a rider’s code takes the whole desk, from its top; noted, his page is at its top', async () => {
    const s = await livraisons('Coursiers', 'Issa');
    descendre(s, LOIN);
    await s.press('Issa');
    await surUnePage(s);
    descendre(s, PLUS_BAS);
    await s.press('Donner un code');
    await attendre(s, () => s.shows('SERA-NEUF-1'), 'his code');
    expect(hauteur(s)).toBe(0);
    await s.press("C'est noté");
    await surUnePage(s);
    expect(hauteur(s)).toBe(0);
    await s.press('Retour');
    await surLaListe(s, 'Awa');
    expect(hauteur(s), 'and his place in the list was kept').toBe(LOIN);
    s.unmount();
  }, 30_000);

  it('Livraisons: a rider’s code is on screen when the riders arrive: nothing moves under his thumb', async () => {
    const s = await livraisons('Coursiers', 'Issa');
    await s.press('Issa');
    await surUnePage(s);
    const lent = retenir({ base: SERA });
    await s.press('Donner un code');
    await lent.relacher('/ops/rider-code/mint');
    await attendre(s, () => s.shows('SERA-NEUF-1') && lent.enRoute('/ops/riders') === 1, 'his code, and the riders asked again');
    expect(hauteur(s)).toBe(0);
    descendre(s, PLUS_BAS);
    lent.finir();
    await laisser(s);
    expect(hauteur(s)).toBe(PLUS_BAS);
    s.unmount();
  }, 30_000);
});

describe('PAGE-EN-HAUT-1 — on his whole console, by its menu', () => {
  async function console_(...routes: Route[]): Promise<Screen> {
    // No SOS is open: the riders' strip, which has a scroller of its own, stays off his page.
    const calme: Route = (path) => (path === '/ops/sos' ? { status: 200, json: { ok: true, incidents: [] } } : null);
    wire([calme, ...routes, sera().route, shop().route, revendeuses, boutik().route, PANNE]);
    const s = await mountEcran(<AppV2 />);
    await act(async () => { await new Promise((r) => setTimeout(r, 800)); }); // his 750 ms boot
    await s.settle();
    return s;
  }

  it('« Lister un produit »: each step opens at its top, forward and back', async () => {
    const s = await console_(catalogue());
    await ouvrirParLeMenu(s, 'Catalogue');
    await attendre(s, () => s.canPress('Lister un produit'), 'his products');
    await s.press('Lister un produit');
    await attendre(s, () => s.shows('Étape 1 sur 4'), 'the form');
    await s.type('Pagne wax tissé', 'Nom du produit');
    descendre(s, LOIN);
    await s.press('Continuer');
    await attendre(s, () => s.shows('Étape 2 sur 4'), 'the offer');
    expect(hauteur(s), '« Prix de base » is the first thing he sees').toBe(0);

    descendre(s, PLUS_BAS);
    await s.press('Continuer');
    expect(s.shows('Étape 2 sur 4') && s.shows('Avant de continuer, corrigez'), 'nothing typed yet: he stays').toBe(true);
    expect(hauteur(s), 'the same step: nothing moves under his thumb').toBe(PLUS_BAS);

    await s.press('Retour');
    await attendre(s, () => s.shows('Étape 1 sur 4'), 'the step before');
    expect(hauteur(s)).toBe(0);
    s.unmount();
  }, 30_000);

  it('the phone’s Back closes the supplier’s page and leaves him on his list; the next room opens at its top', async () => {
    const s = await console_();
    await ouvrirParLeMenu(s, 'Fournisseurs');
    await attendre(s, () => s.shows('Fatou Sawadogo'), 'his suppliers');
    descendre(s, LOIN);
    await s.press('Fatou Sawadogo');
    await surUnePage(s);
    expect(hauteur(s)).toBe(0);
    nav.retour();
    await s.settle();
    await laisser(s);
    expect(nav.sorties, 'he is still on his console').toBe(0);
    await surLaListe(s, 'Ajouter un fournisseur');
    expect(hauteur(s)).toBe(LOIN);

    await ouvrirParLeMenu(s, 'Livraisons');
    await attendre(s, () => s.shows('À régler'), 'the riders’ desk');
    expect(hauteur(s)).toBe(0);
    expect([nav.entrees, nav.traverseesMultiples]).toEqual([0, 0]);
    s.unmount();
  }, 30_000);
});
