import React from 'react';
import { act, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { FournisseurApp } from '../src/fournisseur/FournisseurApp';
import { Btn, Panel } from '../src/ui/r2/kit';
import { dateCourte } from '../src/supply/produits-view';
import { bytesToBase64 } from '../src/studio/normalization';
import { t } from '../src/i18n';

// The « prêt » flow loads on the first photo choice (pret-flux.ts); loaded here
// first so a press settles on the screen, not on the runner's first transform.
beforeAll(async () => {
  await import('../src/fournisseur/pret-flux');
});

/**
 * ═══ RENDU-RÉEL — AUDIT FIXES, LANE B: HIS SUPPLIER PAGE ═══
 *
 * Each `describe` is one fix of the audit's lane B, written RED on the code
 * the audit read (f9fe673), then turned green. Only host boundaries are
 * doubled — `fetch`, the browser storage, and for the photo walks the OS photo
 * sheet, the image pipeline and the file reader (as rendu-fournisseur-preuve
 * arms them). Every answer the book gives here is a shape an existing walk or
 * port test already records for that door.
 *
 * Bound: nothing here claims how anything looks. Where a walk reads a prop
 * (a button's `kind`, a text's `numberOfLines`), it reads what the app ASKED
 * for, never what was painted.
 */

const CODE = 'FOURN-AUDIT-B';
const CLE = 'boutik.fournisseur.code';
const T = '2026-12-10T10:00:00.000Z';

function ligne(orderId: string, productName: string, fulfillment?: Record<string, unknown>, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    orderId,
    productName,
    productVersionId: `pv-${orderId}`,
    offerVersion: 'ov-1',
    paymentMode: 'FULL_PREPAY',
    paidAt: '2026-12-10T07:00:00.000Z',
    sellerBasePrice: 6_000,
    ...(fulfillment === undefined ? {} : { fulfillment }),
    ...over,
  };
}

function produit(offerId: string, name: string, assetRefs: string[] = []): Record<string, unknown> {
  return { offerId, productVersionId: `pv-${offerId}`, name, category: 'fashion_bags_fabrics', basePrice: 6_000, available: 3, assetRefs };
}

interface Livre {
  commandes: Record<string, unknown>[];
  produits: Record<string, unknown>[];
  /** /fulfillment/mine answers 503 */
  panne: boolean;
  /** every read answers 401 — his code was cut */
  codeMort: boolean;
}

const livre = (over: Partial<Livre> = {}): Livre => ({ commandes: [], produits: [], panne: false, codeMort: false, ...over });

function lectures(l: Livre): Route[] {
  return [
    (path) => {
      if (path !== '/fulfillment/mine' && path !== '/offers/mine') return null;
      if (l.codeMort) return { status: 401, json: { ok: false, reason: 'unauthorized' } };
      if (path === '/offers/mine') return { status: 200, json: { items: l.produits } };
      return l.panne ? { status: 503, json: { ok: false } } : { status: 200, json: { ok: true, orders: l.commandes } };
    },
  ];
}

/** The marks the book keeps for each order, as /fulfillment/mine shows them. */
function marques(l: Livre, orderId: string): Record<string, unknown> {
  const row = l.commandes.find((c) => c['orderId'] === orderId)!;
  return (row['fulfillment'] ??= {}) as Record<string, unknown>;
}

/** The accept door, first-wins like the real one (rendu-fournisseur-colis). */
function accepte(l: Livre, enPanne: Set<string>): Route {
  return (path, body) => {
    if (path !== '/fulfillment/accept') return null;
    const id = String(body?.['orderId']);
    if (enPanne.has(id)) return { status: 503, json: { ok: false } };
    const m = marques(l, id);
    const status = m['acceptedAt'] === undefined ? 'accepted' : 'already_accepted';
    m['acceptedAt'] ??= T;
    return { status: 200, json: { ok: true, status, acceptedAt: m['acceptedAt'] } };
  };
}

/** A promise the walk resolves by hand — an answer still on its way. */
function enAttente(): { promesse: Promise<void>; lacher: () => void } {
  let lacher = (): void => {};
  const promesse = new Promise<void>((r) => { lacher = r; });
  return { promesse, lacher };
}

/** Hold the next request to `chemin` until the walk lets it go. */
function retenir(chemin: string): { lacher: () => void; tenue: () => boolean } {
  const routee = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
  let arme = true;
  let attente: { promesse: Promise<void>; lacher: () => void } | null = null;
  (globalThis as { fetch: unknown }).fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    if (arme && new URL(url, 'http://boutik.test').pathname === chemin) {
      arme = false;
      attente = enAttente();
      await attente.promesse;
    }
    return routee(url, init);
  };
  return { lacher: () => attente?.lacher(), tenue: () => attente !== null };
}

const appels = (w: Wire, chemin: string): unknown[] => w.calls.filter((c) => c.path === chemin).map((c) => c.body?.['orderId']);

/** A small clean JPEG the app's own privacy strip accepts (rendu-fournisseur-preuve). */
const seg = (marker: number, payload: number[]): number[] => {
  const len = payload.length + 2;
  return [0xff, marker, (len >> 8) & 0xff, len & 0xff, ...payload];
};
const JPEG = new Uint8Array([
  0xff, 0xd8,
  ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
  ...seg(0xc0, [8, 0, 16, 0, 16, 1, 0x11, 0]),
  ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
  ...seg(0xda, [1, 0, 0, 0, 63, 0]),
  0x12, 0x34, 0x56,
  0xff, 0xd9,
]);

/** The readiness doors as the real ones answer (rendu-fournisseur-preuve's book, the parts these walks need). */
function preuve(l: Livre, ready: (orderId: string) => { status: number; json: Record<string, unknown> } | null): Route[] {
  let n = 0;
  return [
    (path) => {
      if (path !== '/fulfillment/ready/challenge') return null;
      n += 1;
      return { status: 200, json: { ok: true, challenge: `srch-00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, expiresAt: '2026-12-10T10:10:00.000Z' } };
    },
    (path) => {
      if (path !== '/fulfillment/media') return null;
      return { status: 201, json: { ref: `media/0f8fad5b-d9cb-469f-a165-${String(n).padStart(12, '0')}`, contentType: 'image/jpeg', width: 16, height: 16, byteLength: JPEG.length } };
    },
    (path, body) => {
      if (path !== '/fulfillment/ready') return null;
      const id = String(body?.['orderId']);
      const voulu = ready(id);
      if (voulu !== null) return voulu;
      const m = marques(l, id);
      m['readyAt'] = T;
      return { status: 200, json: { ok: true, status: 'ready', confirmedAt: T } };
    },
  ];
}

const armerPhoto = (): void => {
  armerSelecteur([{ uri: 'file:///DCIM/colis.jpg', mimeType: 'image/jpeg', fileName: 'colis.jpg' }]);
  armerManipulateur({ base64: bytesToBase64(JPEG), width: 16, height: 16 });
  armerLectureDataUri();
};

/** The kit buttons inside each card, by kind (a button with no kind is primary). */
function primairesParCarte(screen: Screen): string[][] {
  return screen.tree.root.findAllByType(Panel as never).map((carte) =>
    carte.findAllByType(Btn as never)
      .filter((b) => (b.props['kind'] ?? 'primary') === 'primary')
      .map((b) => String(b.props['label'])));
}

/** The `numberOfLines` the app asked for on each text holding this name. */
function coupes(screen: Screen, nom: string): unknown[] {
  return screen.tree.root
    .findAll((n: ReactTestInstance) => (n.type as unknown) === 'Text' && n.children.some((c) => typeof c === 'string' && c.includes(nom)))
    .map((n) => n.props['numberOfLines']);
}

beforeEach(() => {
  wiredEnv();
  storage({ [CLE]: CODE });
});

afterEach(() => {
  vi.useRealTimers();
  desarmerSelecteur();
  armerManipulateur(null);
  desarmerLecture();
  delete (globalThis as { fetch?: unknown }).fetch;
});

/* ─────────────── 1 · S-08 / T10 — « Accepter le colis » never resends what the book accepted ─────────────── */

describe('1 · S-08/T10 — a colis accepted half-way: the card re-reads, says how many, and the next tap sends only what is left', () => {
  const colis = (ids: string[]) => ({ colis: { packageId: 'pkg-a', orderIds: ids } });

  it('two articles, the second lost: « 1 article accepté sur 2 », and the next tap accepts c2 alone', async () => {
    const l = livre({ commandes: [ligne('c1', 'Pagne wax', undefined, colis(['c1', 'c2'])), ligne('c2', 'Sac en cuir', undefined, colis(['c1', 'c2']))] });
    const panne = new Set(['c2']);
    const w = wire([...lectures(l), accepte(l, panne)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Accepter le colis');
    await screen.settle();

    // REPONSE-PERDUE — the answer was lost and the book kept nothing of c2: said so, never « n'a pas marché ».
    expect(screen.shows(t('reponse.rien')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('1 article accepté sur 2.'), `the card did not re-read the book. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    // One article left is « il en reste 1 », never « les autres ».
    expect(screen.shows('Il en reste 1 à accepter.'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Les autres attendent')).toBe(false);
    await screen.laisserPoser();
    expect(screen.canPress('Accepter le colis')).toBe(true);

    panne.clear();
    await screen.press('Accepter le colis');
    expect(appels(w, '/fulfillment/accept'), 'an accepted article was sent again').toEqual(['c1', 'c2', 'c2']);
    await screen.laisserPoser();
    expect(screen.canPress('Choisir la photo du colis')).toBe(true);
    expect(screen.shows('article accepté sur'), 'the partial line outlived the partial state').toBe(false);
    screen.unmount();
  });

  it('three articles, the third lost: « 2 articles acceptés sur 3 »', async () => {
    const ids = ['c1', 'c2', 'c3'];
    const l = livre({ commandes: ids.map((id) => ligne(id, `Article ${id}`, undefined, colis(ids))) });
    wire([...lectures(l), accepte(l, new Set(['c3']))]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Accepter le colis');
    expect(screen.shows('2 articles acceptés sur 3.'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows('Il en reste 1 à accepter.'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('three articles, two lost: « 1 article accepté sur 3. Il en reste 2 à accepter. »', async () => {
    const ids = ['c1', 'c2', 'c3'];
    const l = livre({ commandes: ids.map((id) => ligne(id, `Article ${id}`, undefined, colis(ids))) });
    wire([...lectures(l), accepte(l, new Set(['c2', 'c3']))]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Accepter le colis');
    expect(screen.shows('1 article accepté sur 3. Il en reste 2 à accepter.'), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});

/* ─────────────── 2 · S-04 — « Vous êtes à jour » only on a fresh read ─────────────── */

describe('2 · S-04 — the calm « à jour » never sits under the stale warning', () => {
  it('nothing to do, then a read that fails: the warning shows and « Vous êtes à jour » does not', async () => {
    const l = livre({ commandes: [ligne('l1', 'Panier', { handedOverAt: T, deliveredAt: T })] });
    wire(lectures(l));
    const screen = await mountEcran(<FournisseurApp />);
    expect(screen.shows(t('fournisseur.a_jour'))).toBe(true);
    l.panne = true;
    await screen.press('Produits');
    await screen.press('Accueil');
    expect(screen.shows(t('fournisseur.liste_pas_a_jour')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('fournisseur.a_jour')), 'calm completion shown over a failed read').toBe(false);
    expect(screen.canPress('Voir mes commandes')).toBe(true);
    screen.unmount();
  });

  it('back on Accueil from memory while its own read is still out: no « à jour » until that read answers', async () => {
    const l = livre({ commandes: [ligne('l1', 'Panier', { handedOverAt: T, deliveredAt: T })] });
    wire(lectures(l));
    const screen = await mountEcran(<FournisseurApp />);
    expect(screen.shows(t('fournisseur.a_jour'))).toBe(true);
    await screen.press('Produits');
    const tenue = retenir('/fulfillment/mine');
    await screen.press('Accueil');
    expect(tenue.tenue(), 'the home read is out').toBe(true);
    expect(screen.shows('Panier') || screen.shows(t('fournisseur.voir_commandes')), 'the remembered list is on screen').toBe(true);
    expect(screen.shows(t('fournisseur.a_jour')), '« à jour » said of a list whose read has not answered').toBe(false);
    await act(async () => {
      tenue.lacher();
    });
    await screen.settle();
    expect(screen.shows(t('fournisseur.a_jour')), `once the read answers: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});

/* ─────────────── 3 · S-22 — each finished card says when it ended ─────────────── */

describe('3 · S-22 — Historique: one date line per card, from the row\'s own date', () => {
  it('delivered · returned · refused by him · cancelled by Boutik+ · not taken by the coursier · lost — each its own words and its own day', async () => {
    const jour = (d: number): string => `2026-12-0${d}T10:00:00.000Z`;
    const l = livre({
      commandes: [
        ligne('o1', 'Panier', { acceptedAt: T, readyAt: T, handedOverAt: T, deliveredAt: jour(1) }),
        ligne('o2', 'Bazin', { acceptedAt: T, readyAt: T, handedOverAt: T, returnedAt: jour(2) }),
        ligne('o3', 'Savon', { refusedAt: jour(3) }),
        ligne('o4', 'Sandales', { refusedAt: jour(4), refusPar: 'fondateur' }),
        ligne('o5', 'Chapeau', { acceptedAt: T, readyAt: T, pickupRefusedAt: jour(5) }),
        ligne('o6', 'Couffin', { acceptedAt: T, readyAt: T, handedOverAt: T, lostAt: jour(6) }),
        // a colis delivered over two days: the card ends on its last delivery
        ligne('k1', 'Pagne', { acceptedAt: T, readyAt: T, handedOverAt: T, deliveredAt: jour(7) }, { colis: { packageId: 'pkg-h', orderIds: ['k1', 'k2'] } }),
        ligne('k2', 'Sac', { acceptedAt: T, readyAt: T, handedOverAt: T, deliveredAt: jour(8) }, { colis: { packageId: 'pkg-h', orderIds: ['k1', 'k2'] } }),
      ],
    });
    wire(lectures(l));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Historique');
    const attendu = [
      t('fournisseur.livre_le').replace('{date}', dateCourte(jour(1))),
      t('fournisseur.revenu_le').replace('{date}', dateCourte(jour(2))),
      t('fournisseur.refuse_le').replace('{date}', dateCourte(jour(3))),
      t('fournisseur.annule_le').replace('{date}', dateCourte(jour(4))),
      t('fournisseur.pas_pris_le').replace('{date}', dateCourte(jour(5))),
      t('fournisseur.perdu_le').replace('{date}', dateCourte(jour(6))),
      t('fournisseur.livre_le').replace('{date}', dateCourte(jour(8))),
    ];
    for (const ligneDate of attendu) {
      expect(screen.texts().filter((x) => x === ligneDate), `« ${ligneDate} ». On screen: ${JSON.stringify(screen.texts())}`).toHaveLength(1);
    }
    // one line per card: seven cards, seven date lines
    const prefixes = ['Livré le', 'Revenu le', 'Refusé le', 'Annulé le', 'Pas pris par le coursier le', 'Déclaré perdu le'];
    expect(screen.texts().filter((x) => prefixes.some((p) => x.startsWith(p)))).toHaveLength(7);
    screen.unmount();
  });
});

/* ─────────────── 4 · S-31 / S-05 — the stale list says when it was read ─────────────── */

describe('4 · S-31/S-05 — every « not up to date » warning says when the list she sees was received', () => {
  const LU = '2026-12-14T09:05:00.000Z';
  const recue = (): string => {
    const d = new Date(LU);
    return t('fournisseur.liste_du').replace('{date}', dateCourte(LU)).replace('{heure}', t('sos.heure').replace('{h}', String(d.getHours())).replace('{mm}', String(d.getMinutes()).padStart(2, '0')));
  };

  it('Commandes, the service does not answer: the warning and « Liste reçue le … à … »', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(LU));
    const l = livre({ commandes: [ligne('a1', 'Bazin riche')] });
    wire(lectures(l));
    const screen = await mountEcran(<FournisseurApp />);
    vi.setSystemTime(new Date('2026-12-14T11:40:00.000Z'));
    l.panne = true;
    await screen.press('Commandes');
    expect(screen.shows(t('fournisseur.liste_pas_a_jour')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(recue()), `no time of the last good read. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    // Accueil says it too, from the same remembered read
    await screen.press('Accueil');
    expect(screen.shows(recue()), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('no network: « Voici la dernière liste reçue » says when', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(LU));
    wire(lectures(livre({ commandes: [ligne('a1', 'Bazin riche')] })));
    const screen = await mountEcran(<FournisseurApp />);
    vi.setSystemTime(new Date('2026-12-14T11:40:00.000Z'));
    Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, get: () => false });
    (globalThis as { fetch: unknown }).fetch = async () => { throw new TypeError('Failed to fetch'); };
    try {
      await screen.press('Commandes');
      expect(screen.shows(t('fournisseur.hors_ligne_liste')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(recue())).toBe(true);
    } finally {
      delete (globalThis.navigator as { onLine?: boolean }).onLine;
    }
    screen.unmount();
  });

  it('« Mes produits » kept through a failed refresh says when it was received', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(LU));
    const l = livre({ produits: [produit('o1', 'Pagne wax')] });
    let produitsEnPanne = false;
    wire([(path) => (path === '/offers/mine' && produitsEnPanne ? { status: 503, json: { ok: false } } : null), ...lectures(l)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Produits');
    vi.setSystemTime(new Date('2026-12-14T11:40:00.000Z'));
    produitsEnPanne = true;
    await screen.press('Actualiser');
    expect(screen.shows('Pagne wax')).toBe(true);
    expect(screen.shows(t('fournisseur.liste_pas_a_jour')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(recue())).toBe(true);
    screen.unmount();
  });
});

/* ─────────────── 5 · S-14 — the card's code check and photo choice are its one primary ─────────────── */

describe('5 · S-14 — « Vérifier le code », « Vérifier le code de retour » and « Choisir la photo du colis » are each their card\'s one primary', () => {
  it('à préparer → the photo choice; prête → the pickup check; refused at the door → the return check; one primary per card', async () => {
    const l = livre({
      commandes: [
        ligne('p1', 'Pagne wax', { acceptedAt: T }),
        ligne('r1', 'Sac en cuir', { acceptedAt: T, readyAt: T }),
        ligne('b1', 'Sandales', { acceptedAt: T, readyAt: T, refuseePorteAt: T }),
      ],
    });
    wire(lectures(l));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    const a = primairesParCarte(screen);
    expect(a, JSON.stringify(a)).toEqual([[t('fournisseur.pret_photo')], [t('ramassage.verifier')]]);
    await screen.press('En route');
    const b = primairesParCarte(screen);
    expect(b, JSON.stringify(b)).toEqual([[t('retour.verifier')]]);
    screen.unmount();
  });
});

/* ─────────────── 6 · the door — an empty code is said, never a silent tap ─────────────── */

describe('6 · sign-in — « Ouvrir » with no code says so', () => {
  it('empty, then spaces only: « Tapez d\'abord votre code. »; nothing is stored, nothing is read', async () => {
    const store = storage({});
    const w = wire(lectures(livre()));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Ouvrir');
    expect(screen.shows(t('fournisseur.code_vide')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    await screen.type('   ', 'Votre code');
    expect(screen.shows(t('fournisseur.code_vide')), 'typing clears the sentence').toBe(false);
    await screen.press('Ouvrir');
    expect(screen.shows(t('fournisseur.code_vide'))).toBe(true);
    expect(store.has(CLE)).toBe(false);
    expect(w.calls).toEqual([]);
    screen.unmount();
  });
});

/* ─────────────── 7 · S-02 — a refused code, or a sign-out, leaves nothing in memory ─────────────── */

describe('7 · S-02 — no old list from memory after a refused code or « Me déconnecter »', () => {
  it('his code is refused on Commandes; a tab change shows nothing of the old list while the next read is on its way', async () => {
    const l = livre({ commandes: [ligne('a1', 'Bazin riche')] });
    wire(lectures(l));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    expect(screen.shows('Bazin riche')).toBe(true);
    l.codeMort = true;
    await screen.press('Actualiser la liste');
    expect(screen.shows(t('fournisseur.code_refuse')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    const r = retenir('/fulfillment/mine');
    await screen.press('Accueil');
    expect(r.tenue(), 'Accueil\'s read is on its way').toBe(true);
    expect(screen.shows('Bazin riche'), `an old list was shown from memory after the code was refused: ${JSON.stringify(screen.texts())}`).toBe(false);
    r.lacher();
    await screen.settle();
    screen.unmount();
  });

  it('…and the mirror: refused on Accueil, the Commandes tab shows nothing of the old list while its read is on its way', async () => {
    const l = livre({ commandes: [ligne('a1', 'Bazin riche')] });
    wire(lectures(l));
    const screen = await mountEcran(<FournisseurApp />);
    expect(screen.shows('Bazin riche')).toBe(true);
    l.codeMort = true;
    await screen.press('Produits');
    await screen.press('Accueil');
    expect(screen.shows(t('fournisseur.code_refuse')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    const r = retenir('/fulfillment/mine');
    await screen.press('Commandes');
    expect(r.tenue()).toBe(true);
    expect(screen.shows('Bazin riche'), `an old list was shown from memory after the code was refused: ${JSON.stringify(screen.texts())}`).toBe(false);
    r.lacher();
    await screen.settle();
    screen.unmount();
  });

  it('a Commandes read still on its way when she signs out is never written back: signing in again with no service, she sees no list from memory', async () => {
    const l = livre({ commandes: [ligne('a1', 'Bogolan de Awa')] });
    wire(lectures(l));
    const screen = await mountEcran(<FournisseurApp />);
    const r = retenir('/fulfillment/mine');
    await screen.press('Commandes');
    expect(r.tenue()).toBe(true);
    await screen.press('Me déconnecter');
    await screen.press('Oui, me déconnecter');
    expect(screen.shows('Votre espace Boutik+')).toBe(true);
    r.lacher(); // her late answer lands now
    await screen.settle();
    l.panne = true;
    await screen.type(CODE, 'Votre code');
    await screen.press('Ouvrir');
    expect(screen.shows('Bogolan de Awa'), `a read that landed after « Me déconnecter » was kept: ${JSON.stringify(screen.texts())}`).toBe(false);
    expect(screen.shows(t('fournisseur.echec'))).toBe(true);
    screen.unmount();
  });
});

/* ─────────────── 8 · S-32 — « not yours » is its own sentence ─────────────── */

describe('8 · S-32 — the pickup check answered « not yours or unknown » never reads as « no answer »', () => {
  it('the door answers 404 not_yours_or_unknown: « Ça ne marche pas pour cette commande », not « Pas de réponse »', async () => {
    const l = livre({ commandes: [ligne('r1', 'Sac en cuir', { acceptedAt: T, readyAt: T })] });
    wire([...lectures(l), (path) => (path === '/fulfillment/ramassage/verify' ? { status: 404, json: { ok: false, reason: 'not_yours_or_unknown' } } : null)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.type('RAM-1', 'Code du coursier');
    await screen.press('Vérifier le code');
    expect(screen.shows(t('fournisseur.pret_impossible')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('ramassage.echec_reseau'))).toBe(false);
    expect(screen.shows(t('ramassage.confirme'))).toBe(false);
    screen.unmount();
  });
});

/* ─────────────── 9 · a refusal in flight holds the card's other acts ─────────────── */

describe('9 · while « Oui, refuser » is on its way, the same card\'s accept and send are not pressable', () => {
  const refus = (l: Livre): Route => (path, body) => {
    if (path !== '/fulfillment/refuse') return null;
    marques(l, String(body?.['orderId']))['refusedAt'] = T;
    return { status: 200, json: { ok: true, status: 'refused', refusedAt: T } };
  };

  it('an order to accept', async () => {
    const l = livre({ commandes: [ligne('a1', 'Bazin riche')] });
    wire([...lectures(l), refus(l)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    const r = retenir('/fulfillment/refuse');
    await screen.press('Je ne peux pas fournir');
    await screen.press('Oui, refuser la commande');
    expect(r.tenue()).toBe(true);
    expect(screen.shows(t('fournisseur.refus_encours'))).toBe(true);
    await screen.laisserPoser();
    expect(screen.canPress('Accepter la commande'), 'accept is pressable while the refusal is on its way').toBe(false);
    r.lacher();
    await screen.settle();
    screen.unmount();
  });

  it('a colis to accept: one article\'s refusal on its way holds « Accepter le colis »', async () => {
    const c = { colis: { packageId: 'pkg-r', orderIds: ['c1', 'c2'] } };
    const l = livre({ commandes: [ligne('c1', 'Pagne wax', undefined, c), ligne('c2', 'Sac en cuir', undefined, c)] });
    wire([...lectures(l), refus(l)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    const r = retenir('/fulfillment/refuse');
    await screen.press('Je ne peux pas fournir', 0);
    await screen.press('Oui, refuser la commande');
    expect(r.tenue()).toBe(true);
    await screen.laisserPoser();
    expect(screen.canPress('Accepter le colis'), 'accept is pressable while an article\'s refusal is on its way').toBe(false);
    r.lacher();
    await screen.settle();
    screen.unmount();
  });

  it('an order to prepare with its photo chosen: « Envoyer la preuve » is held', async () => {
    armerPhoto();
    const l = livre({ commandes: [ligne('p1', 'Pagne wax', { acceptedAt: T })] });
    wire([...lectures(l), refus(l), ...preuve(l, () => null)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    expect(screen.canPress('Envoyer la preuve')).toBe(true);
    const r = retenir('/fulfillment/refuse');
    await screen.press('Je ne peux pas fournir');
    await screen.press('Oui, refuser la commande');
    expect(r.tenue()).toBe(true);
    await screen.laisserPoser();
    expect(screen.canPress('Envoyer la preuve'), 'send is pressable while the refusal is on its way').toBe(false);
    r.lacher();
    await screen.settle();
    screen.unmount();
  });
});

/* ─────────────── SECOND-TAP-1 · « Envoyer la preuve » twice ─────────────── */

describe('SECOND-TAP-1 — « Envoyer la preuve » twice', () => {
  it('its card gets smaller as the send leaves: the tap that follows does not accept the order beside it', async () => {
    armerPhoto();
    const l = livre({ commandes: [ligne('p1', 'Pagne wax', { acceptedAt: T }), ligne('p2', 'Sac en cuir')] });
    const w = wire([...lectures(l), ...preuve(l, () => null)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    const r = retenir('/fulfillment/ready/challenge');
    await screen.press('Envoyer la preuve');
    expect(r.tenue()).toBe(true);
    await screen.tapeAveugle('Accepter la commande');
    expect(appels(w, '/fulfillment/accept'), 'an order he never chose was accepted').toEqual([]);
    // Once he has read it, the other order is his to accept: a long send holds nothing.
    await screen.laisserPoser();
    expect(screen.canPress('Accepter la commande')).toBe(true);
    r.lacher();
    await screen.settle();
    screen.unmount();
  });
});

/* ─────────────── 10 · a photo that cannot show says so ─────────────── */

describe('10 · a photo that does not load, or an article with none, says « Photo pas disponible »', () => {
  it('« Mes produits »: the product photo fails to load', async () => {
    wire(lectures(livre({ produits: [produit('o1', 'Pagne wax', ['media/h1'])] })));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Produits');
    expect(screen.shows(t('fournisseur.photo_indisponible'))).toBe(false);
    await screen.imageError(0);
    expect(screen.shows(t('fournisseur.photo_indisponible')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('an order card: its product photo fails to load', async () => {
    wire(lectures(livre({ commandes: [ligne('a1', 'Bazin riche', undefined, { productVersionId: 'pv-o1' })], produits: [produit('o1', 'Bazin riche', ['media/h1'])] })));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    expect(screen.images()).toEqual(['http://media.test/media/h1']);
    await screen.imageError(0);
    expect(screen.shows(t('fournisseur.photo_indisponible')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });

  it('a colis article with no photo says so in its small box, in words short enough for it', async () => {
    const c = { colis: { packageId: 'pkg-p', orderIds: ['c1', 'c2'] } };
    wire(lectures(livre({ commandes: [ligne('c1', 'Pagne wax', undefined, c), ligne('c2', 'Sac en cuir', undefined, c)] })));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    // A 48-point box cannot hold « Photo pas disponible » at the meta size; it says « Sans photo ».
    expect(screen.texts().filter((x) => x === t('produits.sans_photo')), `on screen: ${JSON.stringify(screen.texts())}`).toHaveLength(2);
    expect(screen.texts().filter((x) => x === t('fournisseur.photo_indisponible'))).toHaveLength(0);
    screen.unmount();
  });

  it('the proof preview fails to load: its box says so, and « Envoyer la preuve » stays', async () => {
    armerPhoto();
    const l = livre({ commandes: [ligne('p1', 'Pagne wax', { acceptedAt: T })] });
    wire([...lectures(l), ...preuve(l, () => null)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    const n = screen.images().findIndex((u) => u.startsWith('data:image/jpeg;base64,'));
    expect(n).toBeGreaterThanOrEqual(0);
    await screen.imageError(n);
    expect(screen.shows(t('fournisseur.photo_indisponible')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress('Envoyer la preuve')).toBe(true);
    screen.unmount();
  });
});

/* ─────────────── 11 · empty « Mes produits » has a way on ─────────────── */

describe('11 · an empty « Mes produits » offers « Voir mes commandes », as the empty Accueil does', () => {
  it('no product: the button is there, pressable, and reaches Commandes', async () => {
    wire(lectures(livre({ commandes: [ligne('a1', 'Bazin riche')] })));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Produits');
    expect(screen.shows(t('fournisseur.produits_vide'))).toBe(true);
    await screen.press('Voir mes commandes');
    await screen.laisserPoser();
    expect(screen.canPress('Accepter la commande'), `it did not reach Commandes. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    screen.unmount();
  });
});

/* ─────────────── 12 · a long name is never cut ─────────────── */

describe('12 · long product names: the app asks for no two-line cut', () => {
  const LONG = 'Grand pagne wax hollandais six yards motif bogolan teint à la main à Koudougou';
  it('Accueil row, order card, colis card and product card', async () => {
    const c = { colis: { packageId: 'pkg-l', orderIds: ['c1', 'c2'] } };
    wire(lectures(livre({
      commandes: [ligne('a1', LONG), ligne('c1', `${LONG} (colis)`, undefined, c), ligne('c2', 'Sac', undefined, c)],
      produits: [produit('o1', `${LONG} (produit)`)],
    })));
    const screen = await mountEcran(<FournisseurApp />);
    expect(coupes(screen, LONG).length).toBeGreaterThan(0);
    expect(coupes(screen, LONG), 'Accueil row').toEqual(coupes(screen, LONG).map(() => undefined));
    await screen.press('Commandes');
    expect(coupes(screen, LONG).length).toBe(2);
    expect(coupes(screen, LONG), 'order and colis cards').toEqual([undefined, undefined]);
    await screen.press('Produits');
    expect(coupes(screen, `${LONG} (produit)`), 'product card').toEqual([undefined]);
    screen.unmount();
  });
});

/* ─────────────── 13 · choice D — the return check folds on a card simply on the road ─────────────── */

describe('13 · choice D — on « En route », the return-code box waits behind « Le coursier vous rapporte le colis ? »', () => {
  const retour = (l: Livre): Route => (path, body) => {
    if (path !== '/fulfillment/retour/verify') return null;
    marques(l, String(body?.['orderId']))['returnedAt'] = T;
    return { status: 200, json: { ok: true, verdict: 'confirme' } };
  };

  it('on the road: folded; one tap opens it, and the return check works as before', async () => {
    const l = livre({ commandes: [ligne('e1', 'Bazin', { acceptedAt: T, readyAt: T, handedOverAt: T })] });
    const w = wire([...lectures(l), retour(l)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('En route');
    expect(screen.shows('Bazin')).toBe(true);
    expect(screen.shows(t('retour.verifier')), `the box is open on a parcel simply on the road: ${JSON.stringify(screen.texts())}`).toBe(false);
    await screen.laisserPoser();
    expect(screen.canPress(t('fournisseur.retour_deplier'))).toBe(true);
    await screen.press(t('fournisseur.retour_deplier'));
    expect(screen.canPress(t('retour.verifier'))).toBe(true);
    await screen.type('RTR-1', 'Code de retour du coursier');
    await screen.press(t('retour.verifier'));
    expect(w.calls.find((c) => c.path === '/fulfillment/retour/verify')?.body).toEqual({ orderId: 'e1', codeRetour: 'RTR-1' });
    expect(screen.shows(t('retour.confirme'))).toBe(true);
    screen.unmount();
  });

  it('a colis on the road: folded too', async () => {
    const c = { colis: { packageId: 'pkg-e', orderIds: ['c1', 'c2'] } };
    const route = { acceptedAt: T, readyAt: T, handedOverAt: T };
    wire(lectures(livre({ commandes: [ligne('c1', 'Pagne', { ...route }, c), ligne('c2', 'Sac', { ...route }, c)] })));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('En route');
    expect(screen.shows(t('retour.verifier'))).toBe(false);
    await screen.press(t('fournisseur.retour_deplier'));
    expect(screen.canPress(t('retour.verifier'))).toBe(true);
    screen.unmount();
  });

  it('refused at the door (coming back): open from the start, no fold button', async () => {
    const c = { colis: { packageId: 'pkg-b', orderIds: ['c1', 'c2'] } };
    wire(lectures(livre({
      commandes: [
        ligne('b1', 'Sandales', { acceptedAt: T, readyAt: T, refuseePorteAt: T }),
        ligne('c1', 'Pagne', { acceptedAt: T, readyAt: T, handedOverAt: T, refuseePorteAt: T }, c),
        ligne('c2', 'Sac', { acceptedAt: T, readyAt: T, handedOverAt: T }, c),
      ],
    })));
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('En route');
    await screen.laisserPoser();
    expect(screen.canPress(t('retour.verifier'))).toBe(true);
    expect(screen.tree.root.findAllByType(Btn as never).filter((b) => b.props['label'] === t('retour.verifier'))).toHaveLength(2);
    expect(screen.tree.root.findAllByType(Btn as never).some((b) => b.props['label'] === t('fournisseur.retour_deplier')), 'a fold button over a parcel coming back').toBe(false);
    screen.unmount();
  });
});

/* ─────────────── 14 · proof walks: T11, T12, T14 ─────────────── */

describe('14 · T11/T12/T14 — the readiness send and the pickup check, under stress', () => {
  it('T11 — an expired, then a mismatched challenge: the photo stays in his hand, never « prêt »', async () => {
    armerPhoto();
    const l = livre({ commandes: [ligne('p1', 'Pagne wax', { acceptedAt: T })] });
    const refus = ['challenge_expired', 'challenge_missing_or_mismatched'];
    wire([...lectures(l), ...preuve(l, () => {
      const reason = refus.shift();
      return reason === undefined ? null : { status: 409, json: { ok: false, reason } };
    })]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    for (let i = 0; i < 2; i += 1) {
      await screen.press('Envoyer la preuve');
      expect(screen.shows(t('fournisseur.pret_defi_perime')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
      expect(screen.shows(t('fournisseur.etape_prete'))).toBe(false);
      expect(screen.images().some((u) => u.startsWith('data:image/jpeg;base64,')), 'the photo left his hand').toBe(true);
      await screen.laisserPoser();
      expect(screen.canPress('Envoyer la preuve')).toBe(true);
    }
    expect(marques(l, 'p1')['readyAt']).toBeUndefined();
    screen.unmount();
  });

  it('T12 — two presses of « Envoyer la preuve » in the same frame send ONE request', async () => {
    armerPhoto();
    const l = livre({ commandes: [ligne('p1', 'Pagne wax', { acceptedAt: T })] });
    const w = wire([...lectures(l), ...preuve(l, () => null)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    const envoyer = screen.tree.root.findAll((n) => typeof n.type === 'string' && typeof n.props['onPress'] === 'function' && n.props['accessibilityLabel'] === 'Envoyer la preuve');
    expect(envoyer).toHaveLength(1);
    await act(async () => {
      (envoyer[0]!.props['onPress'] as () => void)();
      (envoyer[0]!.props['onPress'] as () => void)();
    });
    await screen.settle();
    await screen.settle();
    expect(appels(w, '/fulfillment/ready/challenge'), 'a double tap asked two codes').toHaveLength(1);
    expect(w.calls.filter((c) => c.path === '/fulfillment/media'), 'a double tap uploaded twice').toHaveLength(1);
    expect(appels(w, '/fulfillment/ready'), 'a double tap sent « prêt » twice').toHaveLength(1);
    screen.unmount();
  });

  it('T12 — the same for a colis', async () => {
    armerPhoto();
    const c = { colis: { packageId: 'pkg-t', orderIds: ['c1', 'c2'] } };
    const l = livre({ commandes: [ligne('c1', 'Pagne', { acceptedAt: T }, c), ligne('c2', 'Sac', { acceptedAt: T }, c)] });
    const w = wire([...lectures(l), ...preuve(l, () => null)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('Choisir la photo du colis');
    const envoyer = screen.tree.root.findAll((n) => typeof n.type === 'string' && typeof n.props['onPress'] === 'function' && n.props['accessibilityLabel'] === 'Envoyer la preuve');
    await act(async () => {
      (envoyer[0]!.props['onPress'] as () => void)();
      (envoyer[0]!.props['onPress'] as () => void)();
    });
    await screen.settle();
    await screen.settle();
    expect(appels(w, '/fulfillment/ready/challenge')).toHaveLength(1);
    expect(w.calls.filter((c2) => c2.path === '/fulfillment/media')).toHaveLength(1);
    expect(appels(w, '/fulfillment/ready')).toEqual(['c1', 'c2']);
    screen.unmount();
  });

  it('T14 — a pickup code confirmed, then a second check that fails: the old green is gone, on the card and after the card moves on', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const l = livre({ commandes: [ligne('r1', 'Sac en cuir', { acceptedAt: T, readyAt: T })] });
    let reseau = true;
    wire([...lectures(l), (path) => {
      if (path !== '/fulfillment/ramassage/verify') return null;
      if (!reseau) return { status: 503, json: { ok: false, reason: 'sera_unreachable' } };
      marques(l, 'r1')['handedOverAt'] = T;
      return { status: 200, json: { ok: true, verdict: 'confirme' } };
    }]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.type('RAM-1', 'Code du coursier');
    await screen.press('Vérifier le code');
    expect(screen.shows(t('ramassage.confirme'))).toBe(true);
    reseau = false;
    await screen.press('Vérifier le code');
    expect(screen.shows(t('ramassage.echec_reseau')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('ramassage.confirme')), 'the old green stayed on the card after a failed check').toBe(false);
    // the minute refresh moves the card to « En route »: no held green speaks for it
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await screen.settle();
    expect(screen.shows(t('ramassage.titre')), 'the card left « À traiter »').toBe(false);
    expect(screen.shows(t('ramassage.confirme')), `a held green outlived the failed check: ${JSON.stringify(screen.texts())}`).toBe(false);
    screen.unmount();
  });
});

/* ─────────────── 15 · the return check, held to the pickup check's two rules ─────────────── */

describe('15 · the return check: « not yours » is its own sentence, and a failed re-check takes back the old green', () => {
  it('the door answers 404 not_yours_or_unknown: « Ça ne marche pas pour cette commande », not « Pas de réponse »', async () => {
    const l = livre({ commandes: [ligne('e1', 'Bazin', { acceptedAt: T, readyAt: T, handedOverAt: T, refuseePorteAt: T })] });
    wire([...lectures(l), (path) => (path === '/fulfillment/retour/verify' ? { status: 404, json: { ok: false, reason: 'not_yours_or_unknown' } } : null)]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('En route');
    await screen.type('RTR-1', 'Code de retour du coursier');
    await screen.press(t('retour.verifier'));
    expect(screen.shows(t('fournisseur.pret_impossible')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('retour.echec_reseau'))).toBe(false);
    expect(screen.shows(t('retour.confirme'))).toBe(false);
    screen.unmount();
  });

  it('a return code confirmed, then a second check that fails: the old green is gone, on the card and after the card moves on', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const l = livre({ commandes: [ligne('e1', 'Bazin', { acceptedAt: T, readyAt: T, handedOverAt: T, refuseePorteAt: T })] });
    let reseau = true;
    wire([...lectures(l), (path) => {
      if (path !== '/fulfillment/retour/verify') return null;
      if (!reseau) return { status: 503, json: { ok: false, reason: 'sera_unreachable' } };
      marques(l, 'e1')['returnedAt'] = T;
      return { status: 200, json: { ok: true, verdict: 'confirme' } };
    }]);
    const screen = await mountEcran(<FournisseurApp />);
    await screen.press('Commandes');
    await screen.press('En route');
    await screen.type('RTR-1', 'Code de retour du coursier');
    await screen.press(t('retour.verifier'));
    expect(screen.shows(t('retour.confirme'))).toBe(true);
    reseau = false;
    await screen.press(t('retour.verifier'));
    expect(screen.shows(t('retour.echec_reseau')), `on screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.shows(t('retour.confirme')), 'the old green stayed on the card after a failed check').toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await screen.settle();
    expect(screen.shows(t('retour.titre')), 'the card left « En route »').toBe(false);
    expect(screen.shows(t('retour.confirme')), `a held green outlived the failed check: ${JSON.stringify(screen.texts())}`).toBe(false);
    screen.unmount();
  });
});
