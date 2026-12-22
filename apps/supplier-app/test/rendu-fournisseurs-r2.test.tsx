import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen } from './rendu';
import { pageAjout, pageFournisseur, retourListe } from './fournisseurs-nav';
import { SOperations, type ZoneConsole } from '../src/operations/screen';

/**
 * ═══ RENDU-RÉEL — BOUTIK-R2 phase 4a: « Fournisseurs » is a list, an add page, and one page per supplier ═══
 *
 * Pack F-35 to F-42 and F-89. The founder's desk opens on his list of
 * suppliers. A row opens that supplier's own page; « Retour » brings the list
 * back. « Ajouter un fournisseur » is its own page, and an admission lands on
 * the new supplier's page with the code to hand over above it. On a page the
 * two acts that hurt — a new code (the old one dies) and a cut (his products
 * leave sale) — ask once before they send anything. The code on screen is the
 * only copy: it outlives « Retour » and a trip to another part of the desk,
 * and while it is there no other act can run. His card for the supplier
 * (name and number) saves through the same door as the card on an order's
 * page, and a refusal keeps what he typed.
 *
 * CONTRACT-CERTIFIED to the book (`services/offer-service`): admission
 * `{nom, commandId}` and a new code `{supplierId}` → 200 with the code, a
 * number nobody holds → 404 `inconnu`; a cut → 200 `revoked`; a card → 400
 * `malformed` when the name is empty or over 120 or the number over 32, 409
 * `inconnu` for a number the book never gave, else 200 `saved`. The seam file
 * `rendu-fournisseurs-r2.e2e.test.tsx` drives the same walk on the built
 * Worker. Appearance is NOT claimed here.
 */

const OPS = 'cle-ops-r2-fournisseurs';
const OPS_SLOT = 'boutik.operateur.cle';
const AWA = 'Awa Ouédraogo';
const MARIAM = 'Mariam Sawadogo';
const ACTIF = 'F-0013';
const COUPE = 'F-0014';
const AJOUTER = 'Ajouter un fournisseur';
const CREER = 'Créer cet accès fournisseur';
const COUPER = "Couper l'accès";
const COUPER_OUI = "Oui, couper l'accès";
const COUPER_Q = 'Couper son accès ? Il ne pourra plus ouvrir sa page fournisseur.';
const COUPER_EFFET = "Couper l'accès retire aussi ses produits de la vente.";
const CHANGER = 'Changer son code';
const CHANGER_OUI = 'Oui, un nouveau code';
const CHANGER_Q = 'Lui donner un nouveau code ? Son code actuel ne marchera plus.';
const ANNULER = 'Annuler';
const REDONNER = 'Redonner un code';
const VU = "C'est noté";
const NOTER = "Notez d'abord le code affiché.";
const ENREGISTRER = 'Enregistrer la fiche';
const TEL = 'Numéro de téléphone';
const NOM_CARTE = 'Nom du fournisseur';
const CARTE_OK = 'Fiche enregistrée.';
const CARTE_ECHEC = "La fiche n'a pas été enregistrée. Réessayez.";
const RIEN = "Pas de réponse, et rien n'a changé. Vous pouvez réessayer.";
const CARTE_MAL = "La fiche n'a pas été acceptée. Vérifiez le nom et le numéro.";
const INTROUVABLE = "Ce fournisseur n'est plus sur la liste.";

interface Ligne { supplierId: string; name?: string; phone?: string; revokedAt?: string }

/** The book as the offer Worker answers it — codes, cards, the code door, the cut, the card door. */
function livre(depart: Ligne[]): { routes: Route[]; lignes: Ligne[]; etat: { panneCarte: boolean; panneAdmission: boolean; cleCarteRefusee: boolean } } {
  const lignes = depart.map((l) => ({ ...l }));
  const etat = { panneCarte: false, panneAdmission: false, cleCarteRefusee: false };
  let n = 13 + lignes.length;
  let code = 0;
  const routes: Route[] = [
    (path, body, _s, headers) => {
      if (path !== '/fulfillment/supplier-code') return null;
      if (headers['authorization'] !== `Bearer ${OPS}`) return { status: 401, json: { error: 'unauthorized' } };
      const cles = Object.keys(body ?? {}).sort().join(',');
      code += 1;
      const mintedAt = '2026-12-14T08:00:00.000Z';
      if (cles === 'commandId,nom') {
        if (etat.panneAdmission) return { status: 503, json: { error: 'unavailable' } };
        const nom = String(body?.['nom'] ?? '').trim();
        if (nom === '' || nom.length > 120) return { status: 400, json: { ok: false, reason: 'malformed' } };
        const supplierId = `F-${String(n).padStart(4, '0')}`;
        n += 1;
        lignes.push({ supplierId, name: nom, phone: '' });
        return { status: 200, json: { ok: true, code: `BTK-ADMIS-${code}`, supplierId, mintedAt } };
      }
      if (cles !== 'supplierId') return { status: 400, json: { ok: false, reason: 'malformed' } };
      const l = lignes.find((x) => x.supplierId === body?.['supplierId']);
      if (l === undefined) return { status: 404, json: { ok: false, reason: 'inconnu' } };
      delete l.revokedAt;
      return { status: 200, json: { ok: true, code: `BTK-CHANGE-${code}`, supplierId: l.supplierId, mintedAt, produits: 0 } };
    },
    (path, body) => {
      if (path !== '/fulfillment/supplier-code/revoke') return null;
      const l = lignes.find((x) => x.supplierId === body?.['supplierId']);
      if (l === undefined || l.revokedAt !== undefined) return { status: 200, json: { ok: true, status: 'no_code', supplierId: String(body?.['supplierId']) } };
      l.revokedAt = '2026-12-14T09:00:00.000Z';
      return { status: 200, json: { ok: true, status: 'revoked', supplierId: l.supplierId, produits: 0 } };
    },
    (path, body) => {
      if (path !== '/fulfillment/supplier-contact') return null;
      if (etat.cleCarteRefusee) return { status: 401, json: { error: 'unauthorized' } };
      if (etat.panneCarte) return { status: 503, json: { error: 'unavailable' } };
      const nom = body?.['name'];
      const tel = body?.['phone'];
      if (typeof nom !== 'string' || nom.trim() === '' || nom.length > 120) return { status: 400, json: { ok: false, reason: 'malformed' } };
      if (typeof tel !== 'string' || tel.length > 32) return { status: 400, json: { ok: false, reason: 'malformed' } };
      const l = lignes.find((x) => x.supplierId === body?.['supplierId']);
      if (l === undefined) return { status: 409, json: { ok: false, reason: 'inconnu' } };
      l.name = nom;
      l.phone = tel;
      return { status: 200, json: { ok: true, status: 'saved' } };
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
              })),
            },
          }
        : null,
    (path) =>
      path === '/fulfillment/supplier-contacts'
        ? {
            status: 200,
            json: { ok: true, contacts: lignes.filter((l) => l.name !== undefined).map((l) => ({ supplierId: l.supplierId, name: l.name, phone: l.phone ?? '' })) },
          }
        : null,
    (path) => (path === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
    (path) => (path === '/fulfillment/limite-provisoire' ? { status: 200, json: { ok: true, actif: false } } : null),
  ];
  return { routes, lignes, etat };
}

const DEUX: Ligne[] = [
  { supplierId: ACTIF, name: AWA, phone: '' },
  { supplierId: COUPE, name: MARIAM, phone: '70 11 22 33', revokedAt: '2026-12-10T08:00:00.000Z' },
];

const ecran = (zone: ZoneConsole = 'fournisseurs') => <SOperations zone={zone} opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />;
const appels = (w: ReturnType<typeof wire>, chemin: string) => w.calls.filter((c) => c.path === chemin && c.method === 'POST');
const surLaListe = (screen: Screen): boolean => screen.canPress(AJOUTER);

/** Hold every call to one door until the walk lets it go: an act on its way. */
function tenir(chemin: string): () => void {
  const repondre = globalThis.fetch;
  let lacher: () => void = () => {};
  const tenue = new Promise<void>((r) => { lacher = r; });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (new URL(url, 'http://x').pathname === chemin) await tenue;
    return repondre(url, init);
  }) as unknown as typeof globalThis.fetch;
  return lacher;
}

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: OPS });
});
afterEach(() => {
  delete (globalThis as { fetch?: unknown }).fetch;
});

describe('F-35 / F-37 — the list opens a page per supplier, and « Retour » brings the list back', () => {
  it('his row opens his page (state, acts, his card), the list leaves; « Retour » shows the list again', async () => {
    wire(livre(DEUX).routes);
    const screen = await mountEcran(ecran());
    expect(surLaListe(screen), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Accès actif')).toBe(true);
    expect(screen.shows('Accès coupé')).toBe(true);
    // The list carries no act on a supplier: each lives on his page.
    expect(screen.canPress(COUPER)).toBe(false);
    expect(screen.canPress(CHANGER)).toBe(false);

    await pageFournisseur(screen, AWA);
    expect(surLaListe(screen), 'the page replaced the list').toBe(false);
    expect(screen.shows(ACTIF), 'his number is under his name').toBe(true);
    expect(screen.shows('Accès actif')).toBe(true);
    expect(screen.shows('Coordonnées')).toBe(true);
    for (const acte of ['Voir le code', CHANGER, COUPER, ENREGISTRER]) expect(screen.canPress(acte), acte).toBe(true);
    expect(screen.shows(MARIAM), 'another supplier is not on his page').toBe(false);

    await retourListe(screen);
    expect(surLaListe(screen)).toBe(true);
    expect(screen.shows(MARIAM)).toBe(true);

    // A cut supplier's page has his way back, and no cut.
    await pageFournisseur(screen, MARIAM);
    expect(screen.canPress(REDONNER)).toBe(true);
    expect(screen.canPress(COUPER)).toBe(false);
    // No erase without the photo key on this device: said, not offered.
    expect(screen.canPress('Supprimer définitivement')).toBe(false);
    expect(screen.shows("Pour supprimer, enregistrez d'abord la clé des photos dans Paramètres.")).toBe(true);
    screen.unmount();
  });
});

describe('F-36 / F-89 — « Ajouter un fournisseur » is its own page, and an admission lands on the new page', () => {
  it('the add page admits by name; he lands on the new supplier\'s page under the code, his card already named', async () => {
    const { routes, lignes } = livre([]);
    const w = wire(routes);
    const screen = await mountEcran(ecran());
    expect(screen.shows('Aucun fournisseur pour l\'instant. Ajoutez le premier.'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await pageAjout(screen);
    expect(screen.shows('Avec ce code, il ouvre sa page fournisseur : ses produits et les commandes à préparer.')).toBe(true);
    // An empty name sends nothing.
    await screen.press(CREER);
    expect(appels(w, '/fulfillment/supplier-code')).toHaveLength(0);

    await screen.type(AWA, NOM_CARTE);
    await screen.press(CREER);
    await screen.settle();
    expect(appels(w, '/fulfillment/supplier-code')).toHaveLength(1);
    expect(lignes.map((l) => l.supplierId)).toEqual([ACTIF]);
    expect(screen.shows(`Nouveau code pour ${ACTIF} · ${AWA}`), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('BTK-ADMIS-1')).toBe(true);
    // He is on HIS page: his state and his card, not the add form.
    expect(screen.canPress(CREER)).toBe(false);
    expect(screen.shows('Accès actif')).toBe(true);
    expect(screen.shows('Coordonnées')).toBe(true);
    // The card opened with the name the book keeps: saving it as is sends that name.
    await screen.press(ENREGISTRER);
    await screen.settle();
    expect(appels(w, '/fulfillment/supplier-contact').map((c) => c.body)).toEqual([{ supplierId: ACTIF, name: AWA, phone: '' }]);
    expect(screen.shows(CARTE_OK)).toBe(true);

    await screen.press(VU);
    expect(screen.shows('BTK-ADMIS-1'), 'the code leaves once he says he noted it').toBe(false);
    expect(screen.canPress(COUPER), 'his acts come back once the code is noted').toBe(true);
    screen.unmount();
  });
});

describe('F-40 — a new code and a cut each ask once; one tap sends nothing', () => {
  it('« Couper l\'accès »: the question and what it does; « Annuler » sends nothing; « Oui » cuts HIM, once', async () => {
    const { routes, lignes } = livre(DEUX);
    const w = wire(routes);
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, AWA);

    await screen.press(COUPER);
    expect(appels(w, '/fulfillment/supplier-code/revoke'), 'the first tap only asks').toHaveLength(0);
    expect(screen.shows(COUPER_Q)).toBe(true);
    expect(screen.shows(COUPER_EFFET), 'what a cut does is said before it is done').toBe(true);
    await screen.laisserPoser();
    expect(screen.canPress(COUPER_OUI)).toBe(true);
    await screen.press(ANNULER);
    expect(screen.shows(COUPER_Q)).toBe(false);
    expect(screen.canPress(COUPER)).toBe(true);
    expect(appels(w, '/fulfillment/supplier-code/revoke')).toHaveLength(0);

    await screen.press(COUPER);
    await screen.press(COUPER_OUI);
    await screen.settle();
    expect(appels(w, '/fulfillment/supplier-code/revoke').map((c) => c.body)).toEqual([{ supplierId: ACTIF }]);
    expect(lignes.find((l) => l.supplierId === COUPE)?.revokedAt, 'the other supplier is untouched').toBe('2026-12-10T08:00:00.000Z');
    expect(screen.shows('Accès coupé'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress(REDONNER), 'the cut page offers his way back').toBe(true);
    expect(screen.canPress(COUPER)).toBe(false);
    screen.unmount();
  });

  it('« Changer son code »: the question first; « Annuler » sends nothing; « Oui, un nouveau code » sends HIS number once', async () => {
    const w = wire(livre(DEUX).routes);
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, AWA);
    await screen.press(CHANGER);
    expect(appels(w, '/fulfillment/supplier-code')).toHaveLength(0);
    expect(screen.shows(CHANGER_Q)).toBe(true);
    await screen.press(ANNULER);
    expect(screen.shows(CHANGER_Q)).toBe(false);
    expect(appels(w, '/fulfillment/supplier-code')).toHaveLength(0);

    await screen.press(CHANGER);
    await screen.press(CHANGER_OUI);
    await screen.settle();
    expect(appels(w, '/fulfillment/supplier-code').map((c) => c.body)).toEqual([{ supplierId: ACTIF }]);
    expect(screen.shows(`Nouveau code pour ${ACTIF} · ${AWA}`)).toBe(true);
    expect(screen.shows('BTK-CHANGE-1')).toBe(true);
    expect(screen.shows(CHANGER_Q), 'no question is left armed under the code').toBe(false);
    screen.unmount();
  });
});

describe('the code on screen is the only copy — it outlives « Retour » and a trip elsewhere, and holds every other act', () => {
  it('Retour, another supplier\'s page, another part of the desk and back: the code is still there and nothing else can run until « C\'est noté »', async () => {
    const w = wire(livre(DEUX).routes);
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, AWA);
    await screen.press(CHANGER);
    await screen.press(CHANGER_OUI);
    await screen.settle();
    expect(screen.shows('BTK-CHANGE-1')).toBe(true);

    await retourListe(screen);
    expect(surLaListe(screen)).toBe(true);
    expect(screen.shows('BTK-CHANGE-1'), 'Retour did not lose the only copy').toBe(true);

    await pageFournisseur(screen, MARIAM);
    expect(screen.shows('BTK-CHANGE-1')).toBe(true);
    expect(screen.canPress(REDONNER), 'a second code may not start while the first is on screen').toBe(false);
    expect(screen.shows(NOTER)).toBe(true);

    await screen.rerender(ecran('incidents'));
    expect(screen.shows('BTK-CHANGE-1')).toBe(false);
    await screen.rerender(ecran('fournisseurs'));
    expect(surLaListe(screen), 'the menu brings him back to his list').toBe(true);
    expect(screen.shows('BTK-CHANGE-1'), 'the trip elsewhere did not lose it').toBe(true);

    await screen.press(VU);
    expect(screen.shows('BTK-CHANGE-1')).toBe(false);
    await pageFournisseur(screen, MARIAM);
    expect(screen.canPress(REDONNER)).toBe(true);
    expect(appels(w, '/fulfillment/supplier-code'), 'one new code, no more').toHaveLength(1);
    screen.unmount();
  });
});

describe('F-38 — his card for the supplier: saved, refused, or not reached — what he typed stays', () => {
  it('saved: the number he typed goes out with the name, the book keeps it, and he is told', async () => {
    const { routes, lignes } = livre(DEUX);
    const w = wire(routes);
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, AWA);
    const lectures = w.calls.filter((c) => c.path === '/fulfillment/supplier-contacts').length;
    await screen.type('70 00 00 00', TEL);
    await screen.press(ENREGISTRER);
    await screen.settle();
    expect(appels(w, '/fulfillment/supplier-contact').map((c) => c.body)).toEqual([{ supplierId: ACTIF, name: AWA, phone: '70 00 00 00' }]);
    expect(lignes.find((l) => l.supplierId === ACTIF)?.phone).toBe('70 00 00 00');
    expect(screen.shows(CARTE_OK)).toBe(true);
    expect(w.calls.filter((c) => c.path === '/fulfillment/supplier-contacts').length, 'the cards are read again').toBeGreaterThan(lectures);
    screen.unmount();
  });

  it('refused (number too long): said in words, and the next tap sends what he typed — nothing was cleared', async () => {
    const w = wire(livre(DEUX).routes);
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, AWA);
    const long = '7'.repeat(33);
    await screen.type(long, TEL);
    await screen.press(ENREGISTRER);
    await screen.settle();
    expect(screen.shows(CARTE_MAL), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress(ENREGISTRER)).toBe(true);
    await screen.press(ENREGISTRER);
    await screen.settle();
    expect(appels(w, '/fulfillment/supplier-contact').map((c) => c.body?.['phone'])).toEqual([long, long]);
    screen.unmount();
  });

  // REPONSE-PERDUE — not reached is read again: the cards hold no new one, and that is what is said.
  it('not reached: the cards are read again and « rien n’a changé » is said; when the book answers again, the same tap saves what he typed', async () => {
    const { routes, etat, lignes } = livre(DEUX);
    const w = wire(routes);
    etat.panneCarte = true;
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, AWA);
    await screen.type('Awa O.', NOM_CARTE);
    await screen.type('76 54 32 10', TEL);
    await screen.press(ENREGISTRER);
    await screen.settle();
    expect(screen.shows(RIEN), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(CARTE_ECHEC) || screen.shows(CARTE_OK)).toBe(false);
    etat.panneCarte = false;
    await screen.press(ENREGISTRER);
    await screen.settle();
    expect(appels(w, '/fulfillment/supplier-contact').map((c) => c.body)).toEqual([
      { supplierId: ACTIF, name: 'Awa O.', phone: '76 54 32 10' },
      { supplierId: ACTIF, name: 'Awa O.', phone: '76 54 32 10' },
    ]);
    expect(lignes.find((l) => l.supplierId === ACTIF)).toMatchObject({ name: 'Awa O.', phone: '76 54 32 10' });
    expect(screen.shows(CARTE_OK)).toBe(true);
    expect(screen.shows(RIEN), 'the last tap was answered').toBe(false);
    screen.unmount();
  });

  it('an empty name sends nothing', async () => {
    const w = wire(livre(DEUX).routes);
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, AWA);
    await screen.type('', NOM_CARTE);
    await screen.press(ENREGISTRER);
    await screen.settle();
    expect(appels(w, '/fulfillment/supplier-contact')).toHaveLength(0);
    screen.unmount();
  });
});

describe('a page whose supplier left the book says so, and keeps his way back', () => {
  it('erased elsewhere: « Redonner un code » meets 404 inconnu, the list is read again, the page says he is gone, « Retour » works', async () => {
    const { routes, lignes } = livre(DEUX);
    const w = wire(routes);
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, MARIAM);
    // Another tab erased him in the meantime.
    lignes.splice(lignes.findIndex((l) => l.supplierId === COUPE), 1);
    await screen.press(REDONNER);
    await screen.settle();
    expect(appels(w, '/fulfillment/supplier-code').map((c) => c.body)).toEqual([{ supplierId: COUPE }]);
    expect(screen.shows(INTROUVABLE), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress(REDONNER)).toBe(false);
    expect(screen.shows('BTK-')).toBe(false);
    await retourListe(screen);
    expect(surLaListe(screen)).toBe(true);
    expect(screen.shows(MARIAM)).toBe(false);
    expect(screen.shows(AWA)).toBe(true);
    screen.unmount();
  });
});

describe('one supplier\'s page never carries another\'s card', () => {
  it('he leaves the add page while the book is still answering and opens Mariam\'s page; the admission lands on the NEW page, whose card holds the new name — never Mariam\'s', async () => {
    const w = wire(livre(DEUX).routes);
    const repondre = globalThis.fetch;
    let lacher: () => void = () => {};
    const tenue = new Promise<void>((r) => { lacher = r; });
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (new URL(url, 'http://x').pathname === '/fulfillment/supplier-code') await tenue;
      return repondre(url, init);
    }) as unknown as typeof globalThis.fetch;
    const screen = await mountEcran(ecran());
    await pageAjout(screen);
    await screen.type('Fatou Kaboré', NOM_CARTE);
    await screen.press(CREER);
    // The book has not answered yet; he goes to look at Mariam meanwhile.
    await retourListe(screen);
    await pageFournisseur(screen, MARIAM);
    expect(screen.shows('70 11 22 33') || screen.canPress(ENREGISTRER), 'precondition: Mariam\'s page with her card').toBe(true);
    lacher();
    await screen.settle();
    expect(screen.shows('Nouveau code pour F-0015 · Fatou Kaboré'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('F-0015'), 'he is on the new page').toBe(true);
    await screen.press(VU);
    await screen.press(ENREGISTRER);
    await screen.settle();
    expect(
      appels(w, '/fulfillment/supplier-contact').map((c) => c.body),
      'the new page saved Mariam\'s name and number under the new number',
    ).toEqual([{ supplierId: 'F-0015', name: 'Fatou Kaboré', phone: '' }]);
    screen.unmount();
  });
});

describe('a question never outlives another act', () => {
  it('he opens « Couper son accès ? », then presses « Terminer » on his unfinished walk: while it runs nothing can be cut, and when it ends the question is gone — the next cut asks again', async () => {
    storage({ [OPS_SLOT]: OPS, 'boutik.produits.inacheves': JSON.stringify([{ supplierId: ACTIF, acte: 'mint' }]) });
    const { routes } = livre(DEUX);
    let lacher: () => void = () => {};
    const tenue = new Promise<void>((r) => { lacher = r; });
    let pas = 0;
    const w = wire([
      (path, body) => {
        if (path !== '/fulfillment/supplier-acces/suite') return null;
        pas += 1;
        return { status: 200, json: { ok: true, supplierId: String(body?.['supplierId']), produits: 4 } };
      },
      ...routes,
    ]);
    const repondre = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (new URL(url, 'http://x').pathname === '/fulfillment/supplier-acces/suite') await tenue;
      return repondre(url, init);
    }) as unknown as typeof globalThis.fetch;
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, AWA);
    await screen.press(COUPER);
    expect(screen.shows(COUPER_Q)).toBe(true);
    await screen.press('Terminer');
    expect(screen.canPress(COUPER_OUI), 'nothing can be cut while « Terminer » runs').toBe(false);
    lacher();
    await screen.settle();
    expect(pas, 'precondition: the walk ran').toBe(1);
    expect(screen.shows(COUPER_Q), 'the question did not come back by itself').toBe(false);
    expect(screen.canPress(COUPER)).toBe(true);
    expect(appels(w, '/fulfillment/supplier-code/revoke')).toHaveLength(0);
    screen.unmount();
  });
});

describe('verifier findings, walked — a sentence or an armed act stays where it belongs', () => {
  // REPONSE-PERDUE — the admission's answer is lost and his list, read again, holds nothing new: said there only.
  it('a lost admission is said on the add page only — not on Mariam\'s page after « Retour »', async () => {
    const { routes, etat } = livre(DEUX);
    wire(routes);
    etat.panneAdmission = true;
    const screen = await mountEcran(ecran());
    await pageAjout(screen);
    await screen.type('Fatou Kaboré', NOM_CARTE);
    await screen.press(CREER);
    await screen.settle();
    const ECHEC = "Pas de réponse, et rien n'a changé. Vous pouvez réessayer.";
    expect(screen.shows(ECHEC), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await retourListe(screen);
    await pageFournisseur(screen, MARIAM);
    expect(screen.shows(ECHEC), 'another page said the admission\'s refusal').toBe(false);
    await retourListe(screen);
    await pageFournisseur(screen, AWA);
    expect(screen.shows(ECHEC)).toBe(false);
    screen.unmount();
  });

  it('an armed erase never outlives another act: armed, then « Redonner », « C\'est noté », a cut — the page is NOT one tap from erasing', async () => {
    storage({ [OPS_SLOT]: OPS, 'boutik.photos.cle': 'cle-photos-r2' });
    wire(livre(DEUX).routes);
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, MARIAM);
    await screen.press('Supprimer définitivement');
    expect(screen.canPress('Oui, tout effacer'), 'precondition: armed').toBe(true);
    await screen.press(REDONNER);
    await screen.settle();
    expect(screen.shows('BTK-CHANGE-1')).toBe(true);
    expect(screen.canPress('Oui, tout effacer'), 'no erase while a code is on screen').toBe(false);
    await screen.press(VU);
    await screen.press(COUPER);
    await screen.press(COUPER_OUI);
    await screen.settle();
    expect(screen.shows('Accès coupé')).toBe(true);
    expect(screen.canPress('Oui, tout effacer'), 'the cut page opened already armed').toBe(false);
    expect(screen.canPress('Supprimer définitivement')).toBe(true);
    screen.unmount();
  });

  it('while a cut runs, the add page says to wait instead of offering a tap that does nothing; then « Créer » comes back', async () => {
    wire(livre(DEUX).routes);
    const lacher = tenir('/fulfillment/supplier-code/revoke');
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, AWA);
    await screen.press(COUPER);
    await screen.press(COUPER_OUI);
    await retourListe(screen);
    await pageAjout(screen);
    expect(screen.canPress(CREER), 'a tap that could only be ignored').toBe(false);
    expect(screen.shows('Un instant…'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    lacher();
    await screen.settle();
    expect(screen.canPress(CREER)).toBe(true);
    screen.unmount();
  });

  it('a refused key on his card takes him to the key door, and the card does not claim a failure of its own', async () => {
    const { routes, etat } = livre(DEUX);
    wire(routes);
    etat.cleCarteRefusee = true;
    const screen = await mountEcran(ecran());
    await pageFournisseur(screen, AWA);
    await screen.type('70 00 00 00', TEL);
    await screen.press(ENREGISTRER);
    await screen.settle();
    expect(screen.shows("Cette clé n'a pas été acceptée"), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(CARTE_ECHEC)).toBe(false);
    screen.unmount();
  });

  it('an admission that answers after he left Fournisseurs keeps the code for him, and the menu still brings him to his list', async () => {
    wire(livre(DEUX).routes);
    const lacher = tenir('/fulfillment/supplier-code');
    const screen = await mountEcran(ecran());
    await pageAjout(screen);
    await screen.type('Fatou Kaboré', NOM_CARTE);
    await screen.press(CREER);
    await screen.rerender(ecran('incidents'));
    lacher();
    await screen.settle();
    await screen.rerender(ecran('fournisseurs'));
    expect(surLaListe(screen), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Nouveau code pour F-0015 · Fatou Kaboré'), 'the code waited for him').toBe(true);
    screen.unmount();
  });

  it('the device\'s photos still to destroy are said on the list and on a cut supplier\'s page — never on a live supplier\'s page as if they were his', async () => {
    storage({ [OPS_SLOT]: OPS, 'boutik.photos.restantes': JSON.stringify(['media/a', 'media/b']) });
    wire(livre(DEUX).routes);
    const screen = await mountEcran(ecran());
    const PHOTOS = "2 photos ou vidéos n'ont pas pu être effacées";
    expect(screen.shows(PHOTOS), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await pageFournisseur(screen, AWA);
    expect(screen.shows(PHOTOS)).toBe(false);
    await retourListe(screen);
    await pageFournisseur(screen, MARIAM);
    expect(screen.shows(PHOTOS)).toBe(true);
    screen.unmount();
  });
});
