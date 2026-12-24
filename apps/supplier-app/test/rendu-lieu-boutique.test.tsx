import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { confierArrive } from './confier-nav';
import { ajouterFournisseur, pageFournisseur, retourListe } from './fournisseurs-nav';
import { SCommandesReel } from '../src/commandes/screen';
import { SOperations } from '../src/operations/screen';
import { CartePin } from '../src/commandes/carte-pin';
import { Btn } from '../src/ui/r2/kit';

/**
 * ═══ RENDU-RÉEL — LIEU-BOUTIQUE-1: the founder writes where each shop is, once,
 * and every course he creates carries it to the rider ═══
 *
 * Founder card, 2026-12-24: « Yes, before the first customer ». Two screens
 * hold the one form. On the supplier's page he writes the quartier, a landmark
 * and, when he has one, the map point. On an order ready to leave, the page
 * says where the rider will collect; when nobody wrote it yet, writing it is
 * the page's main act, and « Créer sans le lieu » is the only way to send a
 * course without it. While he writes, no course can leave with the older place;
 * and a card he saved is on the page at once, whatever the next read answers.
 *
 * CONTRACT-CERTIFIED to the book (`services/offer-service`,
 * `test/lieu-boutique.e2e.test.ts`): the place's door takes exactly
 * `{supplierId, lieu}`, the canon's Location with trimmed words of at most 200
 * characters and numbers on the globe, else 400 `malformed`; 409 `inconnu` for
 * a supplier with no card; else 200 `saved`. The card's own door keeps the
 * place. Séra's `/ops/task` answers its recorded form. The seam file
 * `rendu-lieu-boutique.e2e.test.tsx` drives both screens on the real services.
 * Appearance is NOT claimed here.
 */

const OPS_SLOT = 'boutik.operateur.cle';
const C_SLOT = 'boutik.livraisons.cle';
const SERA_SLOT = 'boutik.coursiers.cle';
const AWA = 'Boutique Test Un';
const BEA = 'Boutique Test Deux';
const QUARTIER = 'Quartier de la boutique';
const REPERE = 'Repère';
const POINT = 'Point sur la carte (facultatif)';
const ENREGISTRER = 'Enregistrer le lieu';
const OK = 'Lieu enregistré pour les prochaines courses. Celles déjà créées ne changent pas.';
const A_ECRIRE = 'Lieu de la boutique à écrire';
const SANS_FICHE = "Écrivez d'abord sa fiche, sur sa page dans « Fournisseurs ».";
const FICHE_DESSUS = "Écrivez d'abord sa fiche, ci-dessus.";
const PAS_LU = "La fiche du fournisseur n'a pas pu être lue.";
const ABSENT = "Le lieu de la boutique n'est pas écrit. Le coursier ne saura pas où aller, et n'aura pas de numéro à appeler.";
const NUMERO = 'Numéro donné au coursier : 70 00 00 01';
const SANS_NUMERO = "Le coursier n'aura pas de numéro à appeler. Écrivez-en un seul, sans autre mot, sur la fiche du fournisseur.";
const LOIN = 'Ce point est loin de Ouagadougou. Vérifiez les deux nombres, et le signe - devant le deuxième.';
const ON_NE_SAIT_PAS = 'Pas de réponse. Réessayez : enregistrer deux fois ne change rien.';
const MUETTE = 'Séra ne répond pas. Réessayez.';
const ECRIRE = 'Écrire le lieu';
const CORRIGER = 'Corriger le lieu';
const CREER = 'Créer la course';
const CREER_SANS = 'Créer sans le lieu';
const FERMER = 'Fermer';
const RELIRE_PHOTO = 'Relire la photo';
const SANS_PHOTO = 'Créer sans la photo';
const SANS_PHOTO_NI_LIEU = 'Créer sans la photo ni le lieu';
const CHOISIR = 'Choisissez un coursier libre. Il verra la course sur son application Séra.';
const RECENTRER = 'Recentrer';
const EXISTAIT = "Cette course existait déjà. Si vous avez écrit ou corrigé le lieu depuis, dites-le au coursier : la course ne l'a pas.";

const LIEU = {
  pin: { lat: 12.3714, lng: -1.5197 },
  zone: 'Gounghin',
  landmark: 'À côté de la pharmacie, portail bleu',
  directions: '',
  maskedRelay: '',
};
const { pin: _pin, ...SANS_POINT } = LIEU;

interface Fiche { supplierId: string; name: string; phone: string; lieu?: unknown }

/** The book's cards, as the offer Worker keeps them. */
function carnet(fiches: Fiche[], codes: { supplierId: string; revokedAt?: string }[]) {
  const etat = { lecture: 200, lieu: 200, garderSurPanne: false };
  const routes: Route[] = [
    (p) => (p === '/fulfillment/supplier-contacts'
      ? etat.lecture === 200 ? { status: 200, json: { ok: true, contacts: fiches.map((f) => ({ ...f })) } } : { status: etat.lecture, json: {} }
      : null),
    (p, body) => {
      if (p !== '/fulfillment/supplier-lieu') return null;
      const l = body?.['lieu'] as Record<string, unknown> | undefined;
      const fiche = fiches.find((f) => f.supplierId === body?.['supplierId']);
      const garder = (): void => { if (fiche !== undefined) fiche.lieu = l; };
      if (etat.lieu === 401) return { status: 401, json: { error: 'unauthorized' } };
      if (etat.lieu === 503) {
        if (etat.garderSurPanne) garder();
        return { status: 503, json: {} };
      }
      const mots = ['zone', 'landmark', 'directions', 'maskedRelay'].map((k) => l?.[k]);
      const pin = l?.['pin'] as Record<string, unknown> | undefined;
      const autres = Object.keys(l ?? {}).filter((k) => !['zone', 'landmark', 'directions', 'maskedRelay', 'pin'].includes(k));
      const malformee =
        Object.keys(body ?? {}).sort().join(',') !== 'lieu,supplierId' ||
        autres.length > 0 ||
        mots.some((m) => typeof m !== 'string' || m.length > 200) ||
        [mots[0], mots[1]].some((m) => (m as string).trim() === '' || (m as string).trim() !== m) ||
        (pin !== undefined && (Object.keys(pin).sort().join(',') !== 'lat,lng' ||
          typeof pin['lat'] !== 'number' || typeof pin['lng'] !== 'number' || Math.abs(pin['lat']) > 90 || Math.abs(pin['lng']) > 180));
      if (malformee) return { status: 400, json: { ok: false, reason: 'malformed' } };
      if (fiche === undefined) return { status: 409, json: { ok: false, reason: 'inconnu' } };
      garder();
      return { status: 200, json: { ok: true, status: 'saved' } };
    },
    (p, body) => {
      if (p !== '/fulfillment/supplier-contact') return null;
      const id = String(body?.['supplierId']);
      const fiche = fiches.find((f) => f.supplierId === id);
      const neuve = { supplierId: id, name: String(body?.['name']), phone: String(body?.['phone']) };
      if (fiche === undefined) fiches.push(neuve);
      else Object.assign(fiche, neuve);
      return { status: 200, json: { ok: true, status: 'saved' } };
    },
    (p) => (p === '/fulfillment/supplier-codes'
      ? { status: 200, json: { ok: true, codes: codes.map((c) => ({ mintedAt: '2026-12-01T08:00:00.000Z', revelable: true, commandesOuvertes: 0, ...c })) } }
      : null),
    (p) => (p === '/fulfillment/limite-provisoire' ? { status: 200, json: { ok: true, actif: false } } : null),
  ];
  return { routes, fiches, etat };
}

const envoisLieu = (w: Wire) => w.calls.filter((c) => c.path === '/fulfillment/supplier-lieu').map((c) => c.body);

/** Hold every call to one door until the walk lets it go. */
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

/** The page reads itself again every minute. Only its clock is set, never what it reads. */
const horlogeDeLaPage = (): void => { vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); };
async function uneMinute(s: Screen): Promise<void> {
  await act(async () => { vi.advanceTimersByTime(60_000); });
  await s.settle();
}

/** The acts the page puts first: there is one, whatever is missing. */
const principaux = (s: Screen): string[] =>
  s.tree.root.findAllByType(Btn as never).filter((b) => (b.props['kind'] ?? 'primary') === 'primary').map((b) => String(b.props['label']));

/** The points drawn on a map, and the tiles each one asked for. */
const points = (s: Screen) => s.tree.root.findAllByType(CartePin as never).map((c) => ({ lat: c.props['lat'], lng: c.props['lng'] }));
const tuiles = (s: Screen): string[] => s.images().filter((u) => u.includes('/tiles/'));

/** A later file has come once its fields, or its buttons, stand on the page. */
async function arrive(s: Screen, quoi: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (s.canPress(quoi) || s.shows(quoi)) return;
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    await s.settle();
  }
  throw new Error(`« ${quoi} » never came: ${JSON.stringify(s.texts())}`);
}

const champ = (s: Screen, label: string): unknown =>
  s.tree.root.findAllByType('TextInput' as never).find((i) => i.props['accessibilityLabel'] === label)?.props['value'];

beforeEach(() => {
  wiredEnv();
  storage({ [OPS_SLOT]: 'cle-ops', [C_SLOT]: 'cle-c', [SERA_SLOT]: 'cle-sera' });
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { fetch?: unknown }).fetch;
});

/* ═════════════════════════ the supplier's page ═════════════════════════ */

describe('the supplier\'s page: the shop\'s place, written once', () => {
  const bureau = () => (
    <SOperations zone="fournisseurs" opsKey="cle-ops" onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />
  );
  const deux = (lieuA?: unknown) => carnet(
    [
      { supplierId: 'F-0001', name: AWA, phone: '70000001', ...(lieuA !== undefined ? { lieu: lieuA } : {}) },
      { supplierId: 'F-0002', name: BEA, phone: '' },
    ],
    [{ supplierId: 'F-0001' }, { supplierId: 'F-0002', revokedAt: '2026-12-10T08:00:00.000Z' }],
  );
  const lignes = (s: Screen): number => s.texts().filter((x) => x === A_ECRIRE).length;
  const poste = (c: ReturnType<typeof carnet>): Wire =>
    wire([...c.routes, (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null)]);

  async function surSaPage(c: ReturnType<typeof carnet>, nom = AWA): Promise<{ s: Screen; w: Wire }> {
    const w = poste(c);
    const s = await mountEcran(bureau());
    await pageFournisseur(s, nom);
    await arrive(s, ENREGISTRER);
    return { s, w };
  }

  it('the list says which open shops have no place; he writes it, the book gets the place alone, and the line leaves the list', async () => {
    const c = deux();
    const w = poste(c);
    const s = await mountEcran(bureau());
    expect(lignes(s), `the open shop, never the cut one: ${JSON.stringify(s.texts())}`).toBe(1);
    await pageFournisseur(s, AWA);
    await arrive(s, ENREGISTRER);
    expect(s.shows(NUMERO), 'without a place, a course carries no number either').toBe(false);
    expect(principaux(s), 'the page keeps its own main act').not.toContain(ENREGISTRER);

    await s.type('  Gounghin ', QUARTIER);
    await s.type(`${LIEU.landmark} `, REPERE);
    expect(s.canPress(RECENTRER), 'no point typed, no map').toBe(false);
    await s.type('12.3714, -1.5197', POINT);
    expect(s.canPress(RECENTRER), 'the point is seen on the map before it is saved').toBe(true);
    await s.press(ENREGISTRER);
    await s.settle();
    expect(envoisLieu(w), 'trimmed, and never the name or the number').toEqual([{ supplierId: 'F-0001', lieu: LIEU }]);
    expect(s.shows(OK), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(NUMERO), 'what the rider will be able to call').toBe(true);

    await retourListe(s);
    expect(lignes(s), 'nothing left to write').toBe(0);
    s.unmount();
  });

  it('a point far from the city (the minus sign he forgot) is said under its map, and never stops the save', async () => {
    const { s, w } = await surSaPage(deux());
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    await s.type('12.3714, 1.5197', POINT);
    expect(s.shows(LOIN), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(RECENTRER), 'the map is there to look at').toBe(true);
    await s.type('12.3714, -1.5197', POINT);
    expect(s.shows(LOIN)).toBe(false);
    // The two ends of the city's own surroundings, then a town far away: said, and right all the same.
    await s.type('12.75, -1.15', POINT);
    expect(s.shows(LOIN)).toBe(false);
    for (const loin of ['12.8, -1.52', '11.9, -1.52', '12.37, -1.95', '11.1771, -4.2979']) {
      await s.type(loin, POINT);
      expect(s.shows(LOIN), loin).toBe(true);
    }
    await s.press(ENREGISTRER);
    await s.settle();
    expect(envoisLieu(w)).toEqual([{ supplierId: 'F-0001', lieu: { ...SANS_POINT, pin: { lat: 11.1771, lng: -4.2979 } } }]);
    s.unmount();
  });

  it('saved, and the cards read right after get no answer: the form opened again holds what he saved, and nothing older goes back', async () => {
    const c = deux(LIEU);
    const { s } = await surSaPage(c);
    await s.type('En face de la mosquée', REPERE);
    c.etat.lecture = 503;
    await s.press(ENREGISTRER);
    await s.settle();
    expect(s.shows(OK)).toBe(true);
    await retourListe(s);
    await pageFournisseur(s, AWA);
    await arrive(s, ENREGISTRER);
    expect(champ(s, REPERE)).toBe('En face de la mosquée');
    await s.type('Gounghin nord', QUARTIER);
    await s.press(ENREGISTRER);
    await s.settle();
    expect(c.fiches[0]!.lieu).toEqual({ ...LIEU, zone: 'Gounghin nord', landmark: 'En face de la mosquée' });
    expect(champ(s, REPERE)).toBe('En face de la mosquée');
    s.unmount();
  });

  it('his cards are read again after a save: a number he changed meanwhile on his other device is the one the rider will call', async () => {
    const c = deux(LIEU);
    const { s } = await surSaPage(c);
    expect(s.shows(NUMERO)).toBe(true);
    c.fiches[0]!.phone = '76000002';
    await s.press(ENREGISTRER);
    await s.settle();
    expect(s.shows('Numéro donné au coursier : 76 00 00 02'), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(NUMERO)).toBe(false);
    s.unmount();
  });

  it('a card he has, with no place on it, keeps its line on the list when a later reading gets no answer', async () => {
    const c = deux();
    c.fiches.push({ supplierId: 'F-0003', name: 'Boutique Test Trois', phone: '' });
    const w = wire([
      (p) => (p === '/fulfillment/supplier-codes'
        ? { status: 200, json: { ok: true, codes: ['F-0001', 'F-0003'].map((supplierId) => ({ supplierId, mintedAt: '2026-12-01T08:00:00.000Z', revelable: true, commandesOuvertes: 0 })) } }
        : null),
      ...c.routes,
      (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
    ]);
    const s = await mountEcran(bureau());
    expect(lignes(s)).toBe(2);
    await pageFournisseur(s, AWA);
    await arrive(s, ENREGISTRER);
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    c.etat.lecture = 503;
    await s.press(ENREGISTRER);
    await s.settle();
    expect(envoisLieu(w)).toHaveLength(1);
    await retourListe(s);
    expect(lignes(s), `the other one's: ${JSON.stringify(s.texts())}`).toBe(1);
    s.unmount();
  });

  it('a supplier he just admitted, whose card could not be read yet: never « write his card first »; read again, his form is there', async () => {
    const codes = [{ supplierId: 'F-0001' }];
    const c = carnet([{ supplierId: 'F-0001', name: AWA, phone: '70000001', lieu: LIEU }], codes);
    wire([
      (p, body) => {
        if (p !== '/fulfillment/supplier-code') return null;
        const nom = String(body?.['nom']);
        // The book writes his card with his number; the cards read right after get no answer.
        codes.push({ supplierId: 'F-0002' });
        c.fiches.push({ supplierId: 'F-0002', name: nom, phone: '' });
        c.etat.lecture = 503;
        return { status: 200, json: { ok: true, supplierId: 'F-0002', code: 'BTK-0000-0002', mintedAt: '2026-12-08T08:00:00.000Z', nom } };
      },
      ...c.routes,
      (p) => (p === '/fulfillment/orders' ? { status: 200, json: { ok: true, orders: [] } } : null),
    ]);
    const s = await mountEcran(bureau());
    await ajouterFournisseur(s, BEA);
    await s.settle();
    expect(s.shows(PAS_LU), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(FICHE_DESSUS)).toBe(false);
    c.etat.lecture = 200;
    await s.press('Réessayer');
    await s.settle();
    await arrive(s, ENREGISTRER);
    s.unmount();
  });

  it('what the book holds is in the boxes; without its point, the place is saved without one', async () => {
    const { s, w } = await surSaPage(deux(LIEU));
    expect([champ(s, QUARTIER), champ(s, REPERE), champ(s, POINT)]).toEqual(['Gounghin', LIEU.landmark, '12.3714, -1.5197']);
    await s.type('', POINT);
    await s.press(ENREGISTRER);
    await s.settle();
    expect(envoisLieu(w)).toEqual([{ supplierId: 'F-0001', lieu: SANS_POINT }]);
    s.unmount();
  });

  it('an empty quartier or landmark sends nothing and says so; the words leave with the next keystroke', async () => {
    const { s, w } = await surSaPage(deux());
    await s.type('Gounghin', QUARTIER);
    await s.type('   ', REPERE);
    await s.press(ENREGISTRER);
    expect(s.shows('Écrivez le quartier et le repère.')).toBe(true);
    expect(envoisLieu(w)).toEqual([]);
    await s.type('portail', REPERE);
    expect(s.shows('Écrivez le quartier et le repère.')).toBe(false);
    s.unmount();
  });

  it.each([
    ['https://maps.app.goo.gl/AbCdEf123', 'Ce lien ne donne pas le point. Ouvrez-le, puis copiez les deux nombres du point.'],
    ['près du marché', "Écrivez deux nombres, comme dans l'exemple."],
    ['-1.5197, 12.3714', "Ce point n'est pas au Burkina Faso. Vérifiez les deux nombres et leur ordre."],
  ])('a point it cannot use (%s): said why, the save waits, and an emptied box gives it back', async (texte, phrase) => {
    const { s, w } = await surSaPage(deux());
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    await s.type(texte, POINT);
    expect(s.shows(phrase), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(ENREGISTRER)).toBe(false);
    expect(s.canPress(RECENTRER)).toBe(false);
    await s.type('', POINT);
    expect(s.shows(phrase)).toBe(false);
    await s.press(ENREGISTRER);
    await s.settle();
    expect(envoisLieu(w)).toEqual([{ supplierId: 'F-0001', lieu: SANS_POINT }]);
    s.unmount();
  });

  it('REPONSE-PERDUE — no answer: the cards read again say it is saved, or that nothing changed, or that nobody knows', async () => {
    const RIEN = "Pas de réponse, et rien n'a changé. Vous pouvez réessayer.";
    for (const [garder, lecture, phrase, avant] of [
      [true, 200, "Pas de réponse, mais c'est bien passé.", undefined],
      [false, 200, RIEN, undefined],
      // The book still holds the older place: the quartier, the landmark or the point alone tells them apart.
      [false, 200, RIEN, { ...SANS_POINT, zone: 'Pissy' }],
      [false, 200, RIEN, { ...SANS_POINT, landmark: 'En face de la mosquée' }],
      [false, 200, RIEN, LIEU],
      // Nobody can tell, and nothing reads this page again by itself: saving twice is safe, and said.
      [false, 503, ON_NE_SAIT_PAS, undefined],
      [true, 503, ON_NE_SAIT_PAS, undefined],
    ] as const) {
      const c = deux(avant);
      const { s, w } = await surSaPage(c);
      c.etat.lieu = 503;
      c.etat.garderSurPanne = garder;
      c.etat.lecture = lecture;
      await s.type('Gounghin', QUARTIER);
      await s.type(LIEU.landmark, REPERE);
      await s.type('', POINT);
      await s.press(ENREGISTRER);
      await s.settle();
      expect(s.shows(phrase), `${phrase} — on screen: ${JSON.stringify(s.texts())}`).toBe(true);
      expect(s.shows(OK)).toBe(false);
      expect(champ(s, REPERE), 'what he typed stays').toBe(LIEU.landmark);
      expect(s.canPress(ENREGISTRER), 'a way out').toBe(true);
      expect(envoisLieu(w), 'never sent twice on its own').toHaveLength(1);
      s.unmount();
    }
  });

  it('refused words are said, a supplier gone from the list is said, a refused key goes to the key door', async () => {
    const c = deux();
    const { s, w } = await surSaPage(c);
    await s.type('Gounghin', QUARTIER);
    await s.type('x'.repeat(201), REPERE);
    await s.press(ENREGISTRER);
    await s.settle();
    expect(s.shows("Le lieu n'a pas été accepté. Écrivez un quartier et un repère plus courts.")).toBe(true);
    await s.type(LIEU.landmark, REPERE);
    const [awa] = c.fiches.splice(0, 1);
    await s.press(ENREGISTRER);
    await s.settle();
    expect(s.shows("Ce fournisseur n'est plus sur la liste.")).toBe(true);
    c.fiches.push(awa!);
    c.etat.lieu = 401;
    await s.press(ENREGISTRER);
    await s.settle();
    expect(envoisLieu(w)).toHaveLength(3);
    expect(s.shows("Cette clé n'a pas été acceptée."), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress('Saisir la clé à nouveau')).toBe(true);
    expect(s.shows(OK)).toBe(false);
    s.unmount();
  });

  it('no card yet: said, no form; once his card is saved the form is there', async () => {
    const c = carnet([], [{ supplierId: 'F-0009' }]);
    const w = poste(c);
    const s = await mountEcran(bureau());
    await pageFournisseur(s, 'F-0009');
    expect(s.shows(FICHE_DESSUS), `the card is on this very page: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(ENREGISTRER)).toBe(false);
    await s.type(AWA, 'Nom du fournisseur');
    await s.press('Enregistrer la fiche');
    await s.settle();
    await arrive(s, ENREGISTRER);
    expect(s.shows(FICHE_DESSUS)).toBe(false);
    expect(s.shows(SANS_NUMERO), 'a card with no number: said').toBe(true);
    expect(envoisLieu(w)).toEqual([]);
    s.unmount();
  });

  it('cards that could not be read are never « no place »: the list stays silent, the page says so and reads again', async () => {
    const c = deux(LIEU);
    c.etat.lecture = 503;
    poste(c);
    const s = await mountEcran(bureau());
    expect(lignes(s)).toBe(0);
    await pageFournisseur(s, 'F-0001');
    expect(s.shows(PAS_LU), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(FICHE_DESSUS)).toBe(false);
    c.etat.lecture = 200;
    await s.press('Réessayer');
    await s.settle();
    await arrive(s, ENREGISTRER);
    expect(champ(s, REPERE)).toBe(LIEU.landmark);
    s.unmount();
  });
});

/* ═════════════════════════ the course he creates ═════════════════════════ */

const PRET = {
  orderId: 'p1', productVersionId: 'pv-p1', productName: 'Sac en cuir', productPhotoRef: '', offerVersion: 'ov-1',
  paymentMode: 'FULL_PREPAY', paidAt: '2026-12-01T07:00:00.000Z', zoneTo: 'Ouagadougou', sellerBasePrice: 9_000,
  supplierId: 'F-0001', supplierResolved: true, registeredAt: '2026-12-01T07:00:01.000Z',
  fulfillment: { acceptedAt: '2026-12-01T07:10:00.000Z', readyAt: '2026-12-01T07:40:00.000Z' },
};
/** A second order ready at the same supplier's. */
const PRET_2 = { ...PRET, orderId: 'p2', productVersionId: 'pv-p2', productName: 'Pagne tissé' };
const LIGNE_SHOP = {
  ok: true, exists: true, orderId: 'p1', state: 'confirmed', createdAt: '2026-12-01T07:00:00.000Z',
  contact: { phone: '70 00 00 00', quartier: 'Zogona', repere: "À l'échangeur, portail vert" },
  productVersionId: 'pv-p1', zoneTo: 'Ouagadougou', remboursement: null, aVerifier: null,
  refusParAcheteuse: false, colis: null, signalement: null,
};

describe('a course to create: the rider gets the shop\'s place, or the founder is told he will not', () => {
  beforeEach(() => {
    process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'] = 'http://shop.test';
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = 'http://logistics.test';
  });
  afterEach(() => {
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  });

  function monde(fiches: Fiche[], { preuve = { status: 404, json: { ok: false, reason: 'not_ready' } }, ordres = [PRET] }: {
    preuve?: { status: number; json: Record<string, unknown> };
    ordres?: readonly (typeof PRET)[];
  } = {}) {
    const c = carnet(fiches, []);
    /** Whether his book and Séra's board answer; and « Créer la course »: answered, done with its answer lost, or never arrived. */
    const etat: { livre: number; tableau: number; tache: 'repond' | 'perdue' | 'coupee' } = { livre: 200, tableau: 200, tache: 'repond' };
    /** The courses Séra holds: one is there once she admitted it. */
    const enFile: Record<string, unknown>[] = [];
    const w = wire([
      ...c.routes,
      (p) => (p === '/fulfillment/orders' ? (etat.livre === 200 ? { status: 200, json: { ok: true, orders: ordres } } : { status: etat.livre, json: {} }) : null),
      (p) => (p === '/fulfillment/order-evidence' ? preuve : null),
      (p) => (p.endsWith('/gains') ? { status: 200, json: { ok: true, gains: [] } } : null),
      (p) => (p.endsWith('/dlq') ? { status: 200, json: { ok: true, held: 0, dropped: 0, oversize: 0 } } : null),
      (p) => (p.endsWith('/dispatch') ? { status: 200, json: { ok: true, orders: ordres.map((o) => ({ ...LIGNE_SHOP, orderId: o.orderId, productVersionId: o.productVersionId })) } } : null),
      (p) =>
        p === '/ops/board'
          ? etat.tableau === 200
            ? { status: 200, json: { ok: true, board: { queued: enFile, riders: [], assignments: [], aReprogrammer: [], enDeuxiemePassage: [], manifestes: {}, finDeService: {}, colisEnCourse: {} } } }
            : { status: etat.tableau, json: {} }
          : null,
      (p, body) => {
        if (p !== '/ops/task') return null;
        const { orderId, location, window } = body ?? {};
        const duplicate = enFile.some((q) => q['orderId'] === orderId);
        const taskId = `t-${String(orderId)}`;
        if (!duplicate) enFile.push({ taskId, orderId, location, window, admittedAt: '2026-12-01T08:00:00.000Z' });
        return { status: 200, json: { ok: true, admitted: true, duplicate, taskId } };
      },
    ]);
    // Séra's port keeps the network function it finds when the page opens: her doors break in this one.
    const repondre = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const tache = new URL(url, 'http://x').pathname === '/ops/task';
      if (tache && etat.tache === 'coupee') throw new TypeError('Failed to fetch');
      const r = await repondre(url, init);
      if (tache && etat.tache === 'perdue') throw new TypeError('Failed to fetch');
      return r;
    }) as unknown as typeof globalThis.fetch;
    return { c, w, etat, enFile };
  }
  const fiche = (plus: Partial<Fiche> = {}): Fiche => ({ supplierId: 'F-0001', name: AWA, phone: '70000001', ...plus });
  const courses = (w: Wire) => w.calls.filter((x) => x.path === '/ops/task').map((x) => x.body ?? {});

  const lieuParti = (w: Wire) => courses(w).map((b) => (b['ramassage'] as { location: { landmark: string } } | undefined)?.location.landmark);

  async function commande(): Promise<Screen> {
    const s = await mountEcran(<SCommandesReel />);
    await s.settle();
    await s.press('Prêt à livrer');
    await s.press('Sac en cuir · Ouagadougou');
    await s.settle();
    await confierArrive(s);
    return s;
  }

  it('a place he wrote: shown as it leaves, and the course carries exactly it with the number', async () => {
    const { w } = monde([fiche({ lieu: LIEU })]);
    const s = await commande();
    expect(s.shows(ABSENT)).toBe(false);
    for (const vu of ['Gounghin, Ouagadougou', LIEU.landmark, NUMERO]) {
      expect(s.shows(vu), `${vu} — on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    }
    expect(points(s), 'the point leaves with it: he sees it first').toEqual([LIEU.pin]);
    expect(principaux(s)).toEqual([CREER]);
    expect(s.canPress(CREER_SANS)).toBe(false);
    await s.press(CREER);
    await s.settle();
    expect(s.shows(CHOISIR), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(EXISTAIT), 'a new course').toBe(false);
    expect(courses(w).map((b) => b['ramassage'])).toEqual([
      { location: { ...LIEU, zone: 'Gounghin, Ouagadougou' }, telephone: '70 00 00 01' },
    ]);
    // The buyer's own place is untouched beside it.
    expect(courses(w)[0]!['location']).toMatchObject({ zone: 'Zogona, Ouagadougou', landmark: LIGNE_SHOP.contact.repere });
    s.unmount();
  });

  it('no place yet: said, writing it is the main act; saved here, the course carries it before the page has read it again', async () => {
    const { c, w } = monde([fiche()]);
    const s = await commande();
    expect(s.shows(ABSENT), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(NUMERO), 'no place, no number: neither leaves').toBe(false);
    expect(s.canPress(CREER), 'never a course that leaves without it unasked').toBe(false);
    expect(s.canPress(CREER_SANS)).toBe(true);
    expect(principaux(s)).toEqual([ECRIRE]);
    await s.press(ECRIRE);
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    await s.type('12.3714, -1.5197', POINT);
    const lacher = tenir('/fulfillment/orders');
    await s.press(ENREGISTRER);
    await s.settle();
    expect(c.fiches[0]!.lieu, 'the book holds it').toEqual(LIEU);
    expect(s.shows(ABSENT)).toBe(false);
    expect(s.canPress(ENREGISTRER), 'the form closed by itself').toBe(false);
    expect(s.canPress(CREER), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press(CREER);
    await act(async () => { lacher(); });
    await s.settle();
    expect(courses(w).map((b) => b['ramassage'])).toEqual([
      { location: { ...LIEU, zone: 'Gounghin, Ouagadougou' }, telephone: '70 00 00 01' },
    ]);
    s.unmount();
  });

  it('the page read again after his save is the truth: a place corrected meanwhile on his other device is shown, and leaves', async () => {
    const { c, w } = monde([fiche()]);
    const s = await commande();
    await s.press(ECRIRE);
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    const lacher = tenir('/fulfillment/supplier-contacts');
    await s.press(ENREGISTRER);
    await s.settle();
    expect(s.shows(LIEU.landmark), 'what he saved here, until the page has read').toBe(true);
    c.fiches[0]!.lieu = { ...SANS_POINT, landmark: 'En face de la mosquée' };
    await act(async () => { lacher(); });
    await s.settle();
    expect(s.shows('En face de la mosquée'), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(LIEU.landmark)).toBe(false);
    await s.press(CREER);
    await s.settle();
    expect(courses(w).map((b) => (b['ramassage'] as { location: { landmark: string } }).location.landmark)).toEqual(['En face de la mosquée']);
    s.unmount();
  });

  it('saved here, then the cards cannot be read: what he wrote stays on the page, and leaves', async () => {
    const { c, w } = monde([fiche()]);
    const s = await commande();
    await s.press(ECRIRE);
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    c.etat.lecture = 503; // the save goes through; the reading right after it does not
    await s.press(ENREGISTRER);
    await s.settle();
    expect(s.canPress(CORRIGER), 'his card stands: it can be corrected again').toBe(true);
    expect(s.shows(PAS_LU), `on screen: ${JSON.stringify(s.texts())}`).toBe(false);
    expect(s.shows(LIEU.landmark)).toBe(true);
    await s.press(CREER);
    await s.settle();
    expect(courses(w).map((b) => b['ramassage'])).toEqual([{ location: { ...SANS_POINT, zone: 'Gounghin, Ouagadougou' }, telephone: '70 00 00 01' }]);
    s.unmount();
  });

  it('another point, another map: what he sees before he saves is the point in the box', async () => {
    monde([fiche({ lieu: LIEU })]);
    const s = await commande();
    const ouaga = tuiles(s);
    expect(ouaga.length).toBeGreaterThan(0);
    await s.press(CORRIGER);
    expect(points(s), 'one map while he writes: the point in the box').toEqual([LIEU.pin]);
    await s.type('11.1771, -4.2979', POINT);
    expect(tuiles(s).length).toBeGreaterThan(0);
    expect(tuiles(s).filter((u) => ouaga.includes(u))).toEqual([]);
    await s.press(ENREGISTRER);
    await s.settle();
    expect(points(s), 'then the point that leaves').toEqual([{ lat: 11.1771, lng: -4.2979 }]);
    expect(tuiles(s).filter((u) => ouaga.includes(u))).toEqual([]);
    s.unmount();
  });

  it.each([
    [ECRIRE, undefined],
    [CORRIGER, LIEU],
  ])('« %s »: while he writes, no course can leave with the older place, and while it is saved nothing can lose the answer', async (bouton, lieu) => {
    const { w } = monde([fiche(lieu !== undefined ? { lieu } : {})]);
    const s = await commande();
    await s.press(bouton);
    await s.type('Pissy', QUARTIER);
    await s.type('En face de la mosquée', REPERE);
    expect(principaux(s), 'saving is the one main act').toEqual([ENREGISTRER]);
    for (const b of [CREER, CREER_SANS]) expect(s.canPress(b), b).toBe(false);
    expect(s.canPress(FERMER), 'a way out').toBe(true);
    const lacher = tenir('/fulfillment/supplier-lieu');
    await s.press(ENREGISTRER);
    for (const b of [CREER, CREER_SANS, FERMER, ENREGISTRER]) expect(s.canPress(b), `${b}, the save on its way`).toBe(false);
    await act(async () => { lacher(); });
    await s.settle();
    expect(principaux(s), `on screen: ${JSON.stringify(s.texts())}`).toEqual([CREER]);
    await s.press(CREER);
    await s.settle();
    expect(lieuParti(w)).toEqual(['En face de la mosquée']);
    s.unmount();
  });

  it('his save gets no answer: what the cards read again hold is said where he writes, « Fermer » waits for it', async () => {
    const { c } = monde([fiche({ lieu: LIEU })]);
    const s = await commande();
    await s.press(CORRIGER);
    await s.type('En face de la mosquée', REPERE);
    c.etat.lieu = 503;
    const lacher = tenir('/fulfillment/supplier-contacts');
    await s.press(ENREGISTRER);
    expect(s.shows("Pas de réponse. La console relit pour voir si c'est passé…"), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    for (const b of [CREER, FERMER, ENREGISTRER]) expect(s.canPress(b), b).toBe(false);
    await act(async () => { lacher(); });
    await s.settle();
    expect(s.shows("Pas de réponse, et rien n'a changé. Vous pouvez réessayer.")).toBe(true);
    expect(champ(s, REPERE)).toBe('En face de la mosquée');
    await s.press(FERMER);
    expect(s.shows(LIEU.landmark), 'closed: the place that leaves is the one his book holds').toBe(true);
    expect(principaux(s)).toEqual([CREER]);
    s.unmount();
  });

  it('his save gets no answer, and the cards read again hold it: the form closes, and the course carries the new place', async () => {
    const { c, w } = monde([fiche({ lieu: LIEU })]);
    const s = await commande();
    await s.press(CORRIGER);
    await s.type('En face de la mosquée', REPERE);
    c.etat.lieu = 503;
    c.etat.garderSurPanne = true;
    await s.press(ENREGISTRER);
    await s.settle();
    expect(envoisLieu(w), 'never sent twice on its own').toHaveLength(1);
    expect(principaux(s), `on screen: ${JSON.stringify(s.texts())}`).toEqual([CREER]);
    expect(s.shows('En face de la mosquée')).toBe(true);
    await s.press(CREER);
    await s.settle();
    expect(lieuParti(w)).toEqual(['En face de la mosquée']);
    s.unmount();
  });

  it('the minute\'s read passes while his save is on the road, and the next one gets no answer: what he saved is on the page, and leaves', async () => {
    horlogeDeLaPage();
    const { w, etat } = monde([fiche({ lieu: LIEU })]);
    const s = await commande();
    await s.press(CORRIGER);
    await s.type('En face de la mosquée', REPERE);
    const lacher = tenir('/fulfillment/supplier-lieu');
    await s.press(ENREGISTRER);
    await uneMinute(s);
    etat.livre = 503;
    await act(async () => { lacher(); });
    await s.settle();
    expect(s.shows('En face de la mosquée'), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(LIEU.landmark)).toBe(false);
    await s.press(CREER);
    await s.settle();
    expect(lieuParti(w)).toEqual(['En face de la mosquée']);
    s.unmount();
  });

  it('a newer place was read, then a minute without the cards: the newest one known stays, never the one he saved before it', async () => {
    horlogeDeLaPage();
    const { c, w } = monde([fiche()]);
    const s = await commande();
    await s.press(ECRIRE);
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    await s.press(ENREGISTRER);
    await s.settle();
    c.fiches[0]!.lieu = { ...SANS_POINT, landmark: 'En face de la mosquée' }; // his other device
    await uneMinute(s);
    expect(s.shows('En face de la mosquée')).toBe(true);
    c.etat.lecture = 503;
    await uneMinute(s);
    expect(s.shows('En face de la mosquée'), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press(CREER);
    await s.settle();
    expect(lieuParti(w)).toEqual(['En face de la mosquée']);
    s.unmount();
  });

  it('he is typing when a minute\'s read has no cards: the form stays, and what he typed with it', async () => {
    horlogeDeLaPage();
    const { c } = monde([fiche()]);
    const s = await commande();
    await s.press(ECRIRE);
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    c.etat.lecture = 503;
    await uneMinute(s);
    expect([champ(s, QUARTIER), champ(s, REPERE)], `on screen: ${JSON.stringify(s.texts())}`).toEqual(['Gounghin', LIEU.landmark]);
    await s.press(ENREGISTRER);
    await s.settle();
    expect(c.fiches[0]!.lieu).toEqual(SANS_POINT);
    s.unmount();
  });

  it('two orders at one supplier\'s: the place written on the first is on the second at once, whatever the read after it answers', async () => {
    const { w, etat } = monde([fiche()], { ordres: [PRET, PRET_2] });
    const s = await commande();
    await s.press(ECRIRE);
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    etat.livre = 503;
    await s.press(ENREGISTRER);
    await s.settle();
    await s.press('Retour');
    await s.press('Pagne tissé · Ouagadougou');
    await s.settle();
    await confierArrive(s);
    expect(s.shows(ABSENT), `on screen: ${JSON.stringify(s.texts())}`).toBe(false);
    await s.press(CREER);
    await s.settle();
    expect(lieuParti(w)).toEqual([LIEU.landmark]);
    s.unmount();
  });

  it('« Créer la course » gets no answer: the board says whether the course is there; there, he goes on; not there, he is told to try again', async () => {
    const { w, etat, enFile } = monde([fiche({ lieu: LIEU })]);
    const s = await commande();
    etat.tache = 'perdue';
    await s.press(CREER);
    await s.settle();
    expect(enFile, 'Séra took it').toHaveLength(1);
    expect(s.shows(MUETTE), 'never « try again » for a course that exists').toBe(false);
    expect(s.shows(CHOISIR), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    s.unmount();

    // It never reached her: said, and the act is still there.
    enFile.splice(0);
    etat.tache = 'coupee';
    const encore = await commande();
    await encore.press(CREER);
    await encore.settle();
    expect(encore.shows(MUETTE), `on screen: ${JSON.stringify(encore.texts())}`).toBe(true);
    expect(encore.canPress(CREER), 'a way out').toBe(true);
    expect(courses(w), 'never sent twice on its own').toHaveLength(1);
    etat.tache = 'repond';
    await encore.press(CREER);
    await encore.settle();
    expect(encore.shows(CHOISIR)).toBe(true);
    expect(encore.shows(MUETTE), 'she answered').toBe(false);
    encore.unmount();
  });

  it('his first request reaches Séra late, after he corrected the place: the course it made is kept, and he is told', async () => {
    const { w, etat, enFile } = monde([fiche({ lieu: LIEU })]);
    const s = await commande();
    etat.tache = 'coupee';
    await s.press(CREER);
    await s.settle();
    expect(s.shows(MUETTE)).toBe(true);
    await s.press(CORRIGER);
    await s.type('En face de la mosquée', REPERE);
    await s.press(ENREGISTRER);
    await s.settle();
    // It arrives now, with the place it left with.
    const vraie = { taskId: 't-p1', orderId: 'p1', location: { zone: 'Zogona, Ouagadougou', landmark: LIGNE_SHOP.contact.repere, directions: '', maskedRelay: '' }, window: { start: '2026-12-01T08:00:00.000Z', end: '2026-12-01T14:00:00.000Z' }, admittedAt: '2026-12-01T08:00:00.000Z' };
    enFile.push(vraie);
    etat.tache = 'repond';
    await s.press(CREER);
    await s.settle();
    expect(lieuParti(w)).toEqual(['En face de la mosquée']);
    expect(s.shows(EXISTAIT), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(MUETTE)).toBe(false);
    expect(s.shows(CHOISIR), 'and he goes on').toBe(true);
    s.unmount();
  });

  it('no answer, and the board cannot be read either: said, with the way to read it again', async () => {
    const { etat } = monde([fiche({ lieu: LIEU })]);
    const s = await commande();
    etat.tache = 'perdue';
    etat.tableau = 503;
    await s.press(CREER);
    await s.settle();
    expect(s.shows(MUETTE), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    etat.tableau = 200;
    await s.press('Réessayer');
    await s.settle();
    expect(s.shows(CHOISIR)).toBe(true);
    expect(s.shows(MUETTE), 'the course is there').toBe(false);
    s.unmount();
  });

  it('« Créer sans le lieu »: the course leaves, and names no place at all', async () => {
    const { w } = monde([fiche()]);
    const s = await commande();
    await s.press(CREER_SANS);
    await s.settle();
    expect(courses(w)).toHaveLength(1);
    expect(Object.keys(courses(w)[0]!)).not.toContain('ramassage');
    s.unmount();
  });

  it('he opens the form while his course is on the road: once Séra has it, the page goes on to the riders', async () => {
    const { w } = monde([fiche()]);
    const lacher = tenir('/ops/task'); // before the page opens: Séra's port keeps the function it finds then
    const s = await commande();
    await s.press(CREER_SANS);
    await s.press(ECRIRE);
    expect(s.canPress(ENREGISTRER), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await act(async () => { lacher(); });
    await s.settle();
    expect(courses(w)).toHaveLength(1);
    expect(s.shows(CHOISIR), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(ENREGISTRER)).toBe(false);
    s.unmount();
  });

  it('« Fermer » closes the form and writes nothing', async () => {
    const { w } = monde([fiche()]);
    const s = await commande();
    await s.press(ECRIRE);
    await s.press(FERMER);
    expect(s.canPress(ECRIRE)).toBe(true);
    expect(s.canPress(CREER_SANS), 'and the course can be created again').toBe(true);
    expect(s.canPress(ENREGISTRER)).toBe(false);
    expect(envoisLieu(w)).toEqual([]);
    s.unmount();
  });

  it('« Corriger le lieu »: the new place is shown and leaves with the course', async () => {
    const { w } = monde([fiche({ lieu: LIEU })]);
    const s = await commande();
    await s.press(CORRIGER);
    await s.type('En face de la mosquée', REPERE);
    await s.press(ENREGISTRER);
    await s.settle();
    expect(s.shows('En face de la mosquée'), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(LIEU.landmark)).toBe(false);
    await s.press(CREER);
    await s.settle();
    expect(courses(w).map((b) => (b['ramassage'] as { location: { landmark: string } }).location.landmark)).toEqual(['En face de la mosquée']);
    s.unmount();
  });

  it('a number nobody could dial: said, and the course leaves with none instead of being refused by Séra', async () => {
    const { w } = monde([fiche({ phone: '70 00 00 01 / 76 00 00 02', lieu: LIEU })]);
    const s = await commande();
    expect(s.shows(SANS_NUMERO), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press(CREER);
    await s.settle();
    expect(courses(w).map((b) => (b['ramassage'] as { telephone: string }).telephone)).toEqual(['']);
    s.unmount();
  });

  it('cards that could not be read: said, never « not written »; « Réessayer » reads them and the place is there', async () => {
    const { c, w } = monde([fiche({ lieu: LIEU })]);
    c.etat.lecture = 503;
    const s = await commande();
    expect(s.shows(PAS_LU), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.shows(ABSENT)).toBe(false);
    expect(s.canPress(CREER), 'never a course that leaves without it unasked').toBe(false);
    expect(principaux(s)).toEqual(['Réessayer']);
    c.etat.lecture = 200;
    await s.press('Réessayer');
    await s.settle();
    expect(s.shows(LIEU.landmark), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    await s.press(CREER);
    await s.settle();
    expect(Object.keys(courses(w)[0]!)).toContain('ramassage');
    s.unmount();
  });

  it('a supplier with no card: where to write it is said, and the course can still leave', async () => {
    const { w } = monde([]);
    const s = await commande();
    expect(s.shows(SANS_FICHE), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    expect(s.canPress(ECRIRE)).toBe(false);
    await s.press(CREER_SANS);
    await s.settle();
    expect(courses(w)).toHaveLength(1);
    s.unmount();
  });

  it.each([
    ['the place is written', LIEU, 200, SANS_PHOTO, SANS_PHOTO_NI_LIEU],
    ['no place either', undefined, 200, SANS_PHOTO_NI_LIEU, SANS_PHOTO],
    ['and the cards could not be read either', LIEU, 503, SANS_PHOTO_NI_LIEU, SANS_PHOTO],
  ])('a photo that could not be read, %s: the button names all that stays behind, and reading the photo again is the one main act', async (_quoi, lieu, lecture, bouton, autre) => {
    const { c, w } = monde([fiche(lieu !== undefined ? { lieu } : {})], { preuve: { status: 503, json: {} } });
    c.etat.lecture = lecture;
    const s = await commande();
    expect(principaux(s), `on screen: ${JSON.stringify(s.texts())}`).toEqual([RELIRE_PHOTO]);
    expect(s.texts()).toContain(bouton);
    expect(s.texts()).not.toContain(autre);
    expect(s.canPress(CREER_SANS)).toBe(false);
    await s.press(bouton);
    await s.settle();
    expect(courses(w)).toHaveLength(1);
    expect('ramassage' in courses(w)[0]!, 'what the button said').toBe(bouton === SANS_PHOTO);
    s.unmount();
  });

  it('the photo cannot be read and he writes the place: only the form is offered, then the photo\'s two choices are back', async () => {
    const { w } = monde([fiche()], { preuve: { status: 503, json: {} } });
    const s = await commande();
    await s.press(ECRIRE);
    expect(principaux(s)).toEqual([ENREGISTRER]);
    for (const b of [RELIRE_PHOTO, SANS_PHOTO]) expect(s.canPress(b), b).toBe(false);
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    await s.press(ENREGISTRER);
    await s.settle();
    expect(principaux(s)).toEqual([RELIRE_PHOTO]);
    expect(s.texts()).toContain(SANS_PHOTO);
    await s.press(SANS_PHOTO);
    await s.settle();
    expect(lieuParti(w)).toEqual([LIEU.landmark]);
    s.unmount();
  });

  it('a refused order-book key goes to the key door, which says so; the right key opens the book again', async () => {
    const { c } = monde([fiche()]);
    const s = await commande();
    await s.press(ECRIRE);
    await s.type('Gounghin', QUARTIER);
    await s.type(LIEU.landmark, REPERE);
    c.etat.lieu = 401;
    await s.press(ENREGISTRER);
    await s.settle();
    expect(s.shows(REPERE), `on screen: ${JSON.stringify(s.texts())}`).toBe(false);
    expect(globalThis.localStorage.getItem(OPS_SLOT), 'the refused key is forgotten').toBeNull();
    expect(s.shows("Cette clé n'a pas été acceptée. Vérifiez-la et saisissez-la à nouveau."), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    c.etat.lieu = 200;
    await s.type('cle-ops-neuve', 'Collez la clé');
    await s.press('Ouvrir');
    await s.settle();
    expect(s.canPress('Prêt à livrer'), `on screen: ${JSON.stringify(s.texts())}`).toBe(true);
    s.unmount();
  });

  it('no key on this device yet: the key door blames no key', async () => {
    monde([fiche()]);
    storage({});
    const s = await mountEcran(<SCommandesReel />);
    expect(s.shows("Cette clé n'a pas été acceptée.")).toBe(false);
    expect(s.shows('Votre clé d’opérateur')).toBe(true);
    s.unmount();
  });
});
