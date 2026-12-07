import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route } from './rendu';
import { SOperations } from '../src/operations/screen';
import { SCommandesReel } from '../src/commandes/screen';

/**
 * ═══ RENDU-RÉEL — he types a name; Boutik+ gives the number ═══
 *
 * The founder admits a supplier by the name he knows him by. « Créer le code »
 * sends that name alone; the book answers with the number it gave (F-0013 on
 * his book) and the code. The new-code card names the number; his list then
 * reads « F-0013 · Awa Ouédraogo » — the name from his own contact card, never
 * sent anywhere else. A name with spaces and accents is a name, not a refused
 * number. « Changer son code » on a live row sends that row's number alone.
 * A supplier he checked carries « Vérifié » on his row. The card written at
 * admission has his name and no phone yet: his Commandes card says so in
 * words, offers no call button, and lets him add the number.
 *
 * CONTRACT-CERTIFIED to the book (`services/offer-service`,
 * `test/numero-donne.e2e.test.ts` and `test/une-commande-a-la-fois.e2e.test.ts`
 * prove it on real workerd): `{nom}` alone → 200 with the number given;
 * `{supplierId}` of a number in use → 200; of a number nobody was given → 404
 * `inconnu`; anything else → 400 `malformed`; the codes list carries `verifie`;
 * the contact list carries the name under the number. Appearance is NOT
 * claimed here.
 */

const OPS = 'cle-ops-donne';
const OPS_SLOT = 'boutik.operateur.cle';
const CHAMP = 'Nom du fournisseur';
const AIDE = 'Ce nom reste ici, pour vous. Boutik+ lui donne un numéro, comme F-0013.';
const CREER = 'Créer le code';
const ECHEC = "La création n'est pas passée. Réessayez.";
const REFUS_NUMERO = 'Ce numéro ne convient pas';
const AVIS_INCONNU = 'Aucune commande ne porte ce numéro';
const FORME = /^[A-Za-z0-9-]{1,256}$/;

interface Ligne { supplierId: string; name?: string; revokedAt?: string; verifie?: boolean }

/** The book as the e2e proves it: the codes list, the contact cards, and the door. */
function livre(depart: Ligne[], prochain = 13): { routes: Route[]; lignes: Ligne[] } {
  const lignes = depart.map((l) => ({ ...l }));
  let n = prochain;
  let code = 0;
  const routes: Route[] = [
    (path, body, _s, headers) => {
      if (path !== '/fulfillment/supplier-code') return null;
      if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
      const cles = Object.keys(body ?? {});
      if (cles.length !== 1) return { status: 400, json: { ok: false, reason: 'malformed' } };
      code += 1;
      const mintedAt = '2026-12-07T08:00:00.000Z';
      if (cles[0] === 'nom') {
        const nom = body?.['nom'];
        if (typeof nom !== 'string' || nom.trim() === '' || nom.length > 120) return { status: 400, json: { ok: false, reason: 'malformed' } };
        const supplierId = `F-${String(n).padStart(4, '0')}`;
        n += 1;
        lignes.push({ supplierId, name: nom.trim(), verifie: false });
        return { status: 200, json: { ok: true, code: `BTK-DONNE-${code}`, supplierId, mintedAt } };
      }
      const id = body?.['supplierId'];
      if (typeof id !== 'string' || id === '') return { status: 400, json: { ok: false, reason: 'malformed' } };
      if (!FORME.test(id)) return { status: 400, json: { ok: false, reason: 'supplier_ref_shape' } };
      const l = lignes.find((x) => x.supplierId === id);
      if (l === undefined) return { status: 404, json: { ok: false, reason: 'inconnu' } };
      delete l.revokedAt;
      return { status: 200, json: { ok: true, code: `BTK-CHANGE-${code}`, supplierId: id, mintedAt, produits: 0 } };
    },
    (path) =>
      path === '/fulfillment/supplier-codes'
        ? {
            status: 200,
            json: {
              ok: true,
              codes: lignes.map((l) => ({
                supplierId: l.supplierId,
                mintedAt: '2026-12-01T08:00:00.000Z',
                ...(l.revokedAt !== undefined ? { revokedAt: l.revokedAt } : {}),
                revelable: true,
                commandesOuvertes: 0,
                verifie: l.verifie === true,
              })),
            },
          }
        : null,
    (path) =>
      path === '/fulfillment/supplier-contacts'
        ? {
            status: 200,
            json: { ok: true, contacts: lignes.filter((l) => l.name !== undefined).map((l) => ({ supplierId: l.supplierId, name: l.name, phone: '' })) },
          }
        : null,
    (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
    (path) => (path === '/fulfillment/limite-provisoire' ? { status: 200, json: { ok: true, actif: false } } : null),
  ];
  return { routes, lignes };
}

const monter = () => mountEcran(<SOperations opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} />);
const envois = (w: ReturnType<typeof wire>) => w.calls.filter((c) => c.path === '/fulfillment/supplier-code' && c.method === 'POST');

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('« Créer le code » — he types the name, Boutik+ gives the number', () => {
  it('the field asks for the name and says Boutik+ gives the number; the name goes out alone; the card names F-0013; his list reads « F-0013 · Awa Ouédraogo »', async () => {
    const { routes } = livre([]);
    const w = wire(routes);
    const screen = await monter();
    expect(screen.shows(AIDE), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.type('Awa Ouédraogo', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    expect(envois(w)).toHaveLength(1);
    expect(envois(w)[0]!.body).toEqual({ nom: 'Awa Ouédraogo' });
    expect(screen.shows(REFUS_NUMERO), 'a name was refused as a number').toBe(false);
    expect(screen.shows(AVIS_INCONNU)).toBe(false);
    expect(screen.shows('BTK-DONNE-1'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('F-0013'), 'the card does not name the number he was given').toBe(true);
    await screen.press("C'est noté");
    await screen.settle();
    expect(screen.texts(), `on screen: ${JSON.stringify(screen.texts())}`).toContain('F-0013 · Awa Ouédraogo');
    expect(screen.canPress(CREER), 'the way on is still there').toBe(true);
    screen.unmount();
  });

  it('a lost answer says so, and « Créer le code » presses again', async () => {
    const w = wire([(path) => (path === '/fulfillment/supplier-code' ? { status: 503, json: { ok: false } } : null), ...livre([]).routes]);
    const screen = await monter();
    await screen.type('Issa Kaboré', CHAMP);
    await screen.press(CREER);
    await screen.settle();
    expect(envois(w)).toHaveLength(1);
    expect(screen.shows(ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress(CREER)).toBe(true);
    screen.unmount();
  });
});

describe('his list of suppliers', () => {
  it('« Changer son code » on a live row sends that row\'s number alone and shows the new code', async () => {
    const { routes } = livre([{ supplierId: 'F-0013', name: 'Awa Ouédraogo' }]);
    const w = wire(routes);
    const screen = await monter();
    expect(screen.texts(), `on screen: ${JSON.stringify(screen.texts())}`).toContain('F-0013 · Awa Ouédraogo');
    await screen.press('Changer son code');
    await screen.settle();
    expect(envois(w)).toHaveLength(1);
    expect(envois(w)[0]!.body).toEqual({ supplierId: 'F-0013' });
    expect(screen.shows('BTK-CHANGE-1'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('« Redonner un code » on a cut row still sends that row\'s number', async () => {
    const { routes } = livre([{ supplierId: 'F-0012', name: 'Mariam Sawadogo', revokedAt: '2026-11-20T08:00:00.000Z' }]);
    const w = wire(routes);
    const screen = await monter();
    await screen.press('Redonner un code');
    await screen.settle();
    expect(envois(w)[0]?.body).toEqual({ supplierId: 'F-0012' });
    expect(screen.shows('BTK-CHANGE-1'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('a supplier he checked carries « Vérifié » on his row, and only he does', async () => {
    const { routes } = livre([
      { supplierId: 'F-0001', name: 'Issa Kaboré', verifie: true },
      { supplierId: 'F-0002', name: 'Fatou Zongo', verifie: false },
    ]);
    wire(routes);
    const screen = await monter();
    const textes = screen.texts();
    expect(textes, `on screen: ${JSON.stringify(textes)}`).toContain('F-0001 · Issa Kaboré');
    expect(textes).toContain('F-0002 · Fatou Zongo');
    expect(textes.filter((t) => t === 'Vérifié'), 'one checked supplier, one tag').toHaveLength(1);
    expect(textes.indexOf('Vérifié'), 'the tag sits on the checked supplier\'s row').toBeGreaterThan(textes.indexOf('F-0001 · Issa Kaboré'));
    expect(textes.indexOf('Vérifié')).toBeLessThan(textes.indexOf('F-0002 · Fatou Zongo'));
    screen.unmount();
  });

  it('a number with no contact card reads as the number alone', async () => {
    const { routes } = livre([{ supplierId: 'supplier-aicha-002' }]);
    wire(routes);
    const screen = await monter();
    expect(screen.texts(), `on screen: ${JSON.stringify(screen.texts())}`).toContain('supplier-aicha-002');
    expect(screen.shows('supplier-aicha-002 ·')).toBe(false);
    screen.unmount();
  });
});

describe('the contact card written at admission: a name, no phone yet', () => {
  it('his Commandes card names the supplier, offers no call, says there is no number, and he can add it — then « Appeler » is there', async () => {
    let carte = { supplierId: 'F-0013', name: 'Awa Ouédraogo', phone: '' };
    const w = wire([
      (path) =>
        path === '/fulfillment/orders'
          ? {
              status: 200,
              json: {
                ok: true,
                orders: [{
                  orderId: 'ord-donne-1', productVersionId: 'pv-donne-1', productName: 'Pagne tissé', productPhotoRef: '', offerVersion: 'ov-1',
                  paymentMode: 'FULL_PREPAY', paidAt: '2026-12-07T07:00:00.000Z', zoneTo: 'Gounghin', sellerBasePrice: 9_000,
                  supplierId: 'F-0013', supplierResolved: true, registeredAt: '2026-12-07T07:00:01.000Z',
                }],
              },
            }
          : null,
      (path) => (path === '/fulfillment/supplier-contacts' ? { status: 200, json: { ok: true, contacts: [carte] } } : null),
      (path, body, _s, headers) => {
        if (path !== '/fulfillment/supplier-contact') return null;
        if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
        carte = body as typeof carte;
        return { status: 200, json: { ok: true, status: 'saved' } };
      },
    ]);
    const screen = await mountEcran(<SCommandesReel />);
    await screen.settle();
    expect(screen.shows('Awa Ouédraogo'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.press('Pagne tissé');
    expect(screen.shows('Pas de numéro pour ce fournisseur. Ajoutez-le ci-dessous.'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Appeler'), 'a call button with no number behind it').toBe(false);
    expect(screen.texts().filter((x) => x.trim() === ''), 'an empty value is on screen').toEqual([]);
    await screen.type('70 11 22 33', 'Numéro de téléphone');
    await screen.press('Enregistrer la fiche');
    await screen.settle();
    const envoi = w.calls.filter((c) => c.path === '/fulfillment/supplier-contact');
    expect(envoi).toHaveLength(1);
    expect(envoi[0]!.body).toEqual({ supplierId: 'F-0013', name: 'Awa Ouédraogo', phone: '70 11 22 33' });
    expect(screen.canPress('Appeler Awa Ouédraogo'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});
