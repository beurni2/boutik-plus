import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { installerHistorique, retirerHistorique } from './doubles/historique';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { t } from '../src/i18n';

/**
 * ═══ RENDU-RÉEL — ONE PHONE, TWO SUPPLIERS: « Me déconnecter » ═══
 *
 * A supplier page lives on whatever phone is at hand, and a phone in a market
 * is often shared. The page keeps the code on the phone so nobody retypes it;
 * so the person holding the phone must also be able to take her code off it,
 * leave her products behind, and hand the phone to the next person, who then
 * sees only his own.
 *
 * Only native and host boundaries are doubled: `fetch` and the browser
 * storage. The page, its ports, its row readers and the catalog are the
 * shipped files. The stand-in grants each code its own rows and nothing else.
 */

const AWA = 'BF-QZHG-XAUP-B7QL-UCRK';
const ISSA = 'BF-MNPQ-RSTU-VWXY-Z234';
const CLE = 'boutik.fournisseur.code';

const produit = (offerId: string, name: string): Record<string, unknown> => ({
  offerId,
  productVersionId: `pv-${offerId}`,
  name,
  category: 'fashion_bags_fabrics',
  basePrice: 6_000,
  available: 4,
  assetRefs: [],
});

const RANGEES: Record<string, Record<string, unknown>[]> = {
  [AWA]: [produit('o-awa', 'Pagne de Awa')],
  [ISSA]: [produit('o-issa', 'Sac de Issa')],
};

/** Each code reads its own products, and an unknown code is refused — the real door's rule. */
const lectures: Route[] = [
  (path, _b, _s, headers) => {
    if (path !== '/offers/mine' && path !== '/fulfillment/mine') return null;
    const code = (headers['authorization'] ?? '').replace(/^Bearer /, '');
    const rangees = RANGEES[code];
    if (rangees === undefined) return { status: 401, json: { ok: false, reason: 'unauthorized' } };
    return path === '/offers/mine' ? { status: 200, json: { items: rangees } } : { status: 200, json: { ok: true, orders: [] } };
  },
];

beforeEach(() => {
  wiredEnv();
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Me déconnecter » — the next person on the same phone starts at the door', () => {
  it('she leaves; the door comes back, the phone forgets her code, a reload keeps the door; he enters his code and sees only his products', async () => {
    const store = storage({ [CLE]: AWA });
    const w = wire(lectures);
    const avant = await mountEcran(<FournisseurApp />);
    await avant.press('Produits');
    expect(avant.shows('Pagne de Awa'), `on screen: ${JSON.stringify(avant.texts())}`).toBe(true);

    // The way out is on her page, pressable, and wired — and it asks first
    // (pack S-30), saying what leaving does on this phone.
    expect(avant.canPress('Me déconnecter'), `on screen: ${JSON.stringify(avant.texts())}`).toBe(true);
    await avant.press('Me déconnecter');
    expect(avant.shows('Me déconnecter ?'), `no question. On screen: ${JSON.stringify(avant.texts())}`).toBe(true);
    expect(avant.shows(t('fournisseur.deconnexion_efface'))).toBe(true);
    expect(avant.shows(t('fournisseur.deconnexion_garde'))).toBe(true);
    expect(store.get(CLE), 'asking changed nothing yet').toBe(AWA);
    // « Annuler » changes nothing: her page, her code, nothing sent.
    const avantAnnuler = w.calls.length;
    await avant.press('Annuler');
    await avant.settle();
    expect(avant.shows('Me déconnecter ?'), 'the question stayed open').toBe(false);
    expect(avant.shows('Pagne de Awa'), 'she was taken off her page by « Annuler »').toBe(true);
    expect(store.get(CLE)).toBe(AWA);
    expect(w.calls.length, '« Annuler » sent something').toBe(avantAnnuler);
    // The second time she means it.
    await avant.press('Me déconnecter');
    await avant.press('Oui, me déconnecter');
    await avant.settle();
    expect(avant.shows('Votre espace Boutik+'), `the door did not come back. On screen: ${JSON.stringify(avant.texts())}`).toBe(true);
    expect(avant.shows('Pagne de Awa'), 'her products stayed on screen after she left').toBe(false);
    expect(store.has(CLE), 'the phone still holds her code').toBe(false);
    const apresDepart = w.calls.length;
    avant.unmount();

    // A reload: the page opens at the door, and nothing is asked with her code.
    const recharge = await mountEcran(<FournisseurApp />);
    expect(recharge.shows('Votre espace Boutik+'), `a reload opened her page again. On screen: ${JSON.stringify(recharge.texts())}`).toBe(true);
    expect(recharge.shows('Pagne de Awa')).toBe(false);

    // The next person: his code, his products, and only his.
    await recharge.type(ISSA, 'Votre code');
    await recharge.press('Ouvrir');
    await recharge.settle();
    await recharge.press('Produits');
    expect(recharge.shows('Sac de Issa'), `on screen: ${JSON.stringify(recharge.texts())}`).toBe(true);
    expect(recharge.shows('Pagne de Awa'), 'her product is on his page').toBe(false);
    expect(store.get(CLE)).toBe(ISSA);
    const apres = w.calls.slice(apresDepart);
    expect(apres.length, 'nothing was read after she left').toBeGreaterThan(0);
    expect(apres.filter((c) => (c.headers['authorization'] ?? '').includes(AWA)), 'a request after she left carried her code').toEqual([]);
    recharge.unmount();
  });

  it('the same page, never reloaded: she leaves from « Commandes » with a read still on its way; he enters on that same page and sees only his products and his orders, nothing of hers', async () => {
    const commande = (orderId: string, productName: string): Record<string, unknown> => ({
      orderId, productName, productVersionId: `pv-${orderId}`, offerVersion: 'ov-1', paymentMode: 'FULL_PREPAY',
      paidAt: '2026-12-08T07:00:00.000Z', zoneTo: '', sellerBasePrice: 6_000,
    });
    const COMMANDES: Record<string, Record<string, unknown>[]> = {
      [AWA]: [commande('ord-awa', 'Bogolan de Awa')],
      [ISSA]: [commande('ord-issa', 'Panier de Issa')],
    };
    const store = storage({ [CLE]: AWA });
    wire([
      (path, _b, _s, headers) => {
        if (path !== '/fulfillment/mine') return null;
        const rangees = COMMANDES[(headers['authorization'] ?? '').replace(/^Bearer /, '')];
        return rangees === undefined ? { status: 401, json: { ok: false, reason: 'unauthorized' } } : { status: 200, json: { ok: true, orders: rangees } };
      },
      ...lectures,
    ]);
    // Her read of « En route » is held until he is in: its late answer is hers.
    const routee = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    let tenir = false;
    const tenue: { lacher: (() => void) | null } = { lacher: null };
    /** Every request, with the code it carried, at the moment it was SENT. */
    const envoyes: string[] = [];
    (globalThis as { fetch: unknown }).fetch = async (url: string, init?: RequestInit): Promise<Response> => {
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      envoyes.push(auth);
      if (tenir && auth.includes(AWA) && new URL(url, 'http://boutik.test').pathname === '/fulfillment/mine') {
        tenir = false;
        await new Promise<void>((r) => { tenue.lacher = r; });
      }
      return routee(url, init);
    };

    const page = await mountEcran(<FournisseurApp />);
    await page.press('Produits');
    expect(page.shows('Pagne de Awa'), `on screen: ${JSON.stringify(page.texts())}`).toBe(true);
    await page.press('Commandes');
    await page.settle();
    expect(page.shows('Bogolan de Awa'), `her order. On screen: ${JSON.stringify(page.texts())}`).toBe(true);
    tenir = true;
    await page.press('Commandes');
    await page.press('En route');
    await page.settle();
    expect(tenue.lacher, 'her « En route » read is on its way').not.toBeNull();

    await page.press('Me déconnecter');
    await page.press('Oui, me déconnecter');
    await page.settle();
    expect(page.shows('Votre espace Boutik+'), `the door did not come back. On screen: ${JSON.stringify(page.texts())}`).toBe(true);
    expect(store.has(CLE), 'the phone still holds her code').toBe(false);
    const depart = envoyes.length;

    // The next person, on the SAME page: no reload, no remount.
    await page.type(ISSA, 'Votre code');
    await page.press('Ouvrir');
    await page.settle();
    await page.press('Produits');
    expect(page.shows('Sac de Issa'), `he lands on his products. On screen: ${JSON.stringify(page.texts())}`).toBe(true);
    tenue.lacher?.(); // her late answer arrives now
    await page.settle();
    await page.press('Commandes');
    await page.settle();
    expect(page.shows('Panier de Issa'), `his order. On screen: ${JSON.stringify(page.texts())}`).toBe(true);
    for (const sien of ['Pagne de Awa', 'Bogolan de Awa']) {
      expect(page.shows(sien), `« ${sien} » is on his page`).toBe(false);
    }
    expect(store.get(CLE)).toBe(ISSA);
    const apres = envoyes.slice(depart);
    expect(apres.length, 'his page read after she left').toBeGreaterThan(0);
    expect(apres.filter((a) => a.includes(AWA)), 'a request sent after she left carried her code').toEqual([]);
    page.unmount();
  });

  it('the phone\'s Back closes the question and nothing else: she stays on her page, with her code', async () => {
    const store = storage({ [CLE]: AWA });
    wire(lectures);
    const nav = installerHistorique();
    try {
      const page = await mountEcran(<FournisseurApp />);
      await page.press('Produits');
      expect(page.shows('Pagne de Awa'), `on screen: ${JSON.stringify(page.texts())}`).toBe(true);
      await page.press('Me déconnecter');
      expect(page.shows('Me déconnecter ?')).toBe(true);
      expect(nav.entrees, 'the question is a layer: one entry').toBe(1);
      nav.retour();
      await page.settle();
      await page.settle();
      expect(page.shows('Me déconnecter ?'), 'Back did not close the question').toBe(false);
      expect(page.shows('Pagne de Awa'), 'Back took her off her page').toBe(true);
      expect(store.get(CLE), 'Back signed her out').toBe(AWA);
      expect(nav.sorties, 'Back left the page').toBe(0);
      expect(nav.traverseesMultiples).toBe(0);
      // Saying yes after a Back works the same: the layer re-arms.
      await page.press('Me déconnecter');
      await page.press('Oui, me déconnecter');
      await page.settle();
      expect(page.shows('Votre espace Boutik+')).toBe(true);
      expect(nav.entrees, 'the closed question left no entry behind').toBe(0);
      expect(nav.traverseesMultiples).toBe(0);
      page.unmount();
    } finally {
      retirerHistorique();
    }
  });

  it('Escape on a keyboard, or the Android back key, closes the question the way « Annuler » does: no write, nothing sent', async () => {
    const store = storage({ [CLE]: AWA });
    const w = wire(lectures);
    const page = await mountEcran(<FournisseurApp />);
    await page.press('Produits');
    await page.press('Me déconnecter');
    expect(page.shows('Me déconnecter ?')).toBe(true);
    const avant = w.calls.length;
    // The dialog's own close request: what Escape (web) and the back key (Android) call.
    // (The Modal stand-in draws its host element only while it is open.)
    const ouvertes = page.tree.root.findAll((x) => x.type === ('Modal' as never));
    expect(ouvertes, 'one open layer: the question').toHaveLength(1);
    const question = ouvertes[0];
    if (question === undefined) throw new Error('no open question');
    await act(async () => { (question.props['onRequestClose'] as () => void)(); });
    await page.settle();
    expect(page.shows('Me déconnecter ?'), 'the question closed').toBe(false);
    expect(page.shows('Pagne de Awa'), 'she is still on her page').toBe(true);
    expect(store.get(CLE), 'her code is still on the phone').toBe(AWA);
    expect(w.calls.length, 'nothing was sent').toBe(avant);
    page.unmount();
  });

  it('there is no way out before anyone is in: the door shows no « Me déconnecter »', async () => {
    storage();
    wire(lectures);
    const porte = await mountEcran(<FournisseurApp />);
    expect(porte.shows('Votre espace Boutik+')).toBe(true);
    expect(porte.shows('Me déconnecter')).toBe(false);
    porte.unmount();
  });
});
