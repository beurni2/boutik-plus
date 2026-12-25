import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { mountEcran, storage, wire, wiredEnv, type Route, type Screen, type Wire } from './rendu';
import { rider } from './leviers-sera-double';
import { SOperations, type ZoneConsole } from '../src/operations/screen';

/**
 * ═══ HIS DESK LEFT OPEN — what its walks share ═══
 *
 * His own desk is mounted, as the console mounts it, and left open, as he
 * leaves it: the minute passes, Séra's day goes on behind his screen. Only
 * `fetch`, the browser's storage and the minute's clock are doubled; what the
 * stand-ins for Séra and Shop+ say is judged by the harness against what each
 * of them recorded.
 * Bound: nothing here claims how anything LOOKS.
 */

export const SERA = 'http://sera.test';
export const SHOP = 'http://shop.test';
export const OPS = 'cle-ops';
export const CLE_SERA = 'cle-sera';
export const CLE_C = 'cle-c';
export const T = '2026-12-25T07:00:00.000Z';
const MAINTENANT = new Date('2026-12-25T09:30:00.000Z');

export const PAS_A_JOUR = "La liste n'a pas pu être mise à jour. Elle a peut-être changé depuis.";
export const ACTUALISER = 'Actualiser la liste';

export type Json = Record<string, unknown>;
export const AWA = rider('rider-awa', 'Awa', T);
export const ISSA = rider('rider-issa', 'Issa', T);

// ── the rows of Séra's board ─────────────────────────────────────────────────
/** A course that waits for a rider; `colis`: the orders of its package. */
export const attend = (orderId: string, colis?: readonly string[]): Json => ({
  admittedAt: T, location: { directions: '', landmark: "À l'échangeur", maskedRelay: '', zone: 'Zogona' }, orderId, taskId: `task-${orderId}`, window: { start: T, end: '2026-12-25T18:00:00.000Z' },
  ...(colis !== undefined ? { colis: { orderIds: [...colis] } } : {}),
});
/** A course a rider has accepted. */
export const confiee = (orderId: string, riderId: string, assignmentId: string): Json => ({
  ackDeadline: T, assignedAt: T, assignmentId, correlationId: `corr-${assignmentId}`, dispatcherId: 'fondateur', lease: { riderId, taskId: `task-${orderId}`, version: 1 }, orderId, riderId, status: 'acknowledged', taskId: `task-${orderId}`,
});
export const bloque = (orderId: string, depuis = T): Json => ({ assignmentId: `asg-${orderId}`, depuis, orderIds: [orderId], riderId: 'rider-awa' });
/** A course whose next passage is his to fix, and the same one once it is fixed. */
export const aFixer = (orderId: string): Json => ({ assignmentId: `asg-${orderId}`, orderId, riderId: 'rider-awa', taskId: `task-${orderId}`, reasonCode: 'honest_absence', recordedAt: T });
export const fixee = (orderId: string): Json => ({ assignmentId: `asg-${orderId}`, orderId, riderId: 'rider-awa', taskId: `task-${orderId}-p2`, passage: 2, window: { start: '2026-12-26T10:00:00.000Z', end: '2026-12-26T12:00:00.000Z' } });
export const jamais = (supplierId: string): Json => ({ at: T, riderId: 'rider-issa', supplierId });

/** Séra's desk doors as ONE book: a walk changes it behind his screen, as Séra's own day does. */
export function sera() {
  const livre = {
    cle: CLE_SERA,
    riders: [AWA, ISSA] as Json[],
    codes: [{ mintedAt: T, revelable: true, riderId: 'rider-awa' }] as Json[],
    bloques: [bloque('ord-b')] as Json[],
    /** Séra could not read every locked code. */
    partiel: false,
    enAttente: [attend('ord-1')] as Json[],
    confiees: [] as Json[],
    /** The package each course on the road carries, by its assignment. */
    colis: {} as Record<string, readonly string[]>,
    /** The courses whose rider has left the stall with the parcel. */
    partis: new Set<string>(),
    /** The courses Séra keeps: their buyer paid. */
    payees: new Set<string>(),
    aFixer: [] as Json[],
    fixees: [] as Json[],
    /** What custody places with each rider. */
    tient: {} as Record<string, readonly string[]>,
    exclusions: [jamais('fatou')] as Json[],
    /** The doors that give no answer. */
    muettes: new Set<string>(),
  };
  /** Each rider's round: the stall stop stays on it while he has not left with the parcel. */
  const manifestes = (): Json =>
    Object.fromEntries(
      [...new Set([...livre.confiees.map((a) => a['riderId'] as string), ...Object.keys(livre.tient)])].map((riderId) => {
        const courses = livre.confiees.filter((a) => a['riderId'] === riderId);
        const stops = courses.flatMap((a) =>
          (livre.partis.has(a['orderId'] as string) ? ['livraison'] : ['ramassage', 'livraison']).map((kind) => ({
            stopId: `${kind}-${String(a['assignmentId'])}`, kind, assignmentId: a['assignmentId'], taskId: a['taskId'], orderId: a['orderId'],
          })),
        );
        const parti = (a: Json): boolean => livre.partis.has(a['orderId'] as string);
        return [riderId, {
          id: `man-${riderId}`, riderId, version: 1, orderedStops: stops.map((x) => x.stopId), custodyInventory: [...(livre.tient[riderId] ?? [])], status: 'active', stops, currentStop: stops[0] ?? null,
          custodyReadings: courses.map((a) => (parti(a) ? { orderId: a['orderId'], reading: 'coursier', asOf: T } : { orderId: a['orderId'], reading: 'inconnue', asOf: null })),
        }];
      }),
    );
  const lire: Readonly<Record<string, () => Json>> = {
    '/ops/riders': () => ({ ok: true, riders: [...livre.riders] }),
    '/ops/rider-codes': () => ({ ok: true, codes: [...livre.codes] }),
    '/ops/riders/exclusions': () => ({ ok: true, exclusions: [...livre.exclusions] }),
    '/ops/alertes': () => ({ ok: true, alertes: [] }),
    '/ops/alertes?tout=1': () => ({ ok: true, alertes: [], suite: null }),
    '/ops/board': () => ({
      ok: true,
      board: {
        queued: [...livre.enAttente], riders: [...livre.riders], assignments: [...livre.confiees], aReprogrammer: [...livre.aFixer], enDeuxiemePassage: [...livre.fixees], manifestes: manifestes(), finDeService: {},
        colisEnCourse: Object.fromEntries(Object.entries(livre.colis).map(([a, orderIds]) => [a, { orderIds: [...orderIds], packageId: `col-${a}`, reglement: {} }])),
        ...(livre.bloques.length > 0 ? { codesBloques: [...livre.bloques] } : {}),
        ...(livre.partiel ? { codesBloquesPartiel: true } : {}),
      },
    }),
  };
  const faire: Readonly<Record<string, (b: Json) => Json | { status: number; json: Json }>> = {
    '/ops/order/retirer': (b) => {
      const orderId = b['orderId'] as string;
      if (livre.payees.has(orderId)) return { status: 409, json: { ok: false, reason: 'commande_payee_en_cours', orderIds: [orderId] } };
      const course = livre.confiees.find((a) => a['orderId'] === orderId);
      const articles = course === undefined ? undefined : livre.colis[course['assignmentId'] as string];
      if (articles !== undefined && b['colisEntier'] !== true) return { status: 409, json: { ok: false, reason: 'colis_en_course', orderIds: [...articles] } };
      livre.enAttente = livre.enAttente.filter((q) => q['orderId'] !== orderId);
      livre.confiees = livre.confiees.filter((a) => a !== course);
      const pris = course === undefined ? 0 : 1;
      return { ok: true, status: 'retire', removed: { tasks: 1, assignments: pris, leases: pris, briefs: 0, ramassage: 0, codesVerification: 0, custodyOutbox: 0, funding: 1, readiness: 1 } };
    },
    '/ops/assignment/take-back': (b) => {
      const course = livre.confiees.find((a) => a['assignmentId'] === b['assignmentId']);
      if (course === undefined) return { status: 404, json: { ok: false, reason: 'unknown_assignment' } };
      const { assignmentId, taskId, orderId, riderId } = course;
      if (livre.partis.has(orderId as string)) return { status: 409, json: { ok: false, reason: 'custody_begun', orderIds: [orderId as string] } };
      // Off the board: the order is ready to be given to a rider again (`courses-reprendre.e2e.test.ts`).
      livre.confiees = livre.confiees.filter((a) => a !== course);
      return { ok: true, duplicate: false, leaseReleased: true, assignment: { assignmentId, taskId, orderId, riderId, status: 'taken_back_by_dispatch', takenBackAt: T, takenBackBy: 'fondateur' } };
    },
    '/ops/shift/exception': (b) => ({ ok: true, status: 'autorisee', at: T, nextOwner: b['nextOwner'], packageIds: [...(livre.tient[b['riderId'] as string] ?? [])] }),
    '/ops/riders/remove': (b) => {
      if (b['custodyNotBegun'] !== true) return { status: 428, json: { ok: false, reason: 'custody_bound_not_asserted' } };
      livre.riders = livre.riders.filter((r) => r['riderId'] !== b['riderId']);
      livre.codes = livre.codes.filter((c) => c['riderId'] !== b['riderId']);
      return { ok: true, status: 'removed', codeRevoked: true };
    },
    '/ops/rider-code/revoke': (b) => {
      livre.codes = livre.codes.filter((c) => c['riderId'] !== b['riderId']);
      return { ok: true, status: 'revoked' };
    },
    '/ops/rider-code/mint': (b) => ({ ok: true, riderId: b['riderId'], code: 'SERA-NEUF-1', mintedAt: T }),
    '/ops/remise/debloquer': (b) => {
      livre.bloques = livre.bloques.filter((x) => !(x['orderIds'] as string[]).includes(b['orderId'] as string));
      return { ok: true, status: 'debloque' };
    },
    '/ops/riders/exclusions': (b) => {
      const { riderId, supplierId } = b;
      const autres = livre.exclusions.filter((x) => x['riderId'] !== riderId || x['supplierId'] !== supplierId);
      const paire = { at: T, riderId, supplierId };
      livre.exclusions = b['exclu'] === true ? [...autres, paire] : autres;
      return b['exclu'] === true ? { ok: true, status: 'exclu', ...paire, duplicate: false } : { ok: true, status: 'retire', riderId, supplierId, duplicate: false };
    },
    // Lost on the road: the course is over, and custody places nothing with its rider.
    '/ops/colis/perdu': (b) => {
      const course = livre.confiees.find((a) => a['orderId'] === b['orderId']);
      livre.confiees = livre.confiees.filter((a) => a !== course);
      if (course !== undefined) delete livre.tient[course['riderId'] as string];
      return { ok: true, status: 'declare' };
    },
  };
  const route: Route = (path, body, search, headers) => {
    if (livre.muettes.has(path)) return { status: 503, json: {} };
    const q = search.toString();
    const porte = body === null ? lire[q === '' ? path : `${path}?${q}`] : faire[path];
    if (porte === undefined) return null;
    if (headers['authorization'] !== `Bearer ${livre.cle}`) return { status: 401, json: { error: 'unauthorized' } };
    const dit = porte(body ?? {});
    return typeof dit['status'] === 'number' ? (dit as { status: number; json: Json }) : { status: 200, json: dit as Json };
  };
  return { livre, route };
}

/** What his own book says to the desk: no order waits, and the suppliers he admitted. `muettes`: the doors that give no answer; `refuse`: the ones that say no, and the name they say it by. */
export function boutik() {
  const admis = [{ supplierId: 'fatou', nom: 'Fatou Sawadogo' }];
  const muettes = new Set<string>();
  const refuse = new Map<string, readonly [status: number, reason: string]>();
  const coupes = new Set<string>();
  const route: Route = (path, body) => {
    if (muettes.has(path)) return { status: 503, json: {} };
    const refus = refuse.get(path);
    if (refus !== undefined) return { status: refus[0], json: { ok: false, reason: refus[1] } };
    if (path === '/fulfillment/supplier-code/revoke') {
      coupes.add(String(body?.['supplierId']));
      return { status: 200, json: { ok: true, status: 'revoked', supplierId: body?.['supplierId'], produits: 0 } };
    }
    // A course taken back: the book lets go of its supplier's handover.
    if (path === '/fulfillment/order/coursier-absent') return { status: 200, json: { ok: true, orderIds: [body?.['orderId']] } };
    if (path === '/fulfillment/orders') return { status: 200, json: { ok: true, orders: [] } };
    if (path === '/fulfillment/retards') return { status: 200, json: { retards: [], total: 0, ecrans: [] } };
    if (path === '/fulfillment/supplier-codes') return { status: 200, json: { ok: true, codes: admis.map((a) => ({ supplierId: a.supplierId, mintedAt: T, revelable: true, commandesOuvertes: 0, ...(coupes.has(a.supplierId) ? { revokedAt: T } : {}) })) } };
    if (path === '/fulfillment/supplier-contacts') return { status: 200, json: { ok: true, contacts: admis.map((a) => ({ supplierId: a.supplierId, name: a.nom, phone: '' })) } };
    return null;
  };
  return { admis, muettes, refuse, route };
}

/** Shop+'s two doors « À vérifier » draws from: the orders it flags, and how many payment messages it refused. */
export const SIGNALEES = '/checkout/dispatch';
export const REFUSES = '/checkout/dlq';

/** An order Shop+ flags: a refund the payment company has not confirmed. */
const signalee = (orderId: string) => ({
  ok: true, exists: true, orderId, state: 'confirmed', createdAt: T, contact: { phone: '70123456', quartier: 'Gounghin', repere: 'Face à la pharmacie' },
  productVersionId: `pv-${orderId}`, zoneTo: 'Gounghin', remboursement: { etat: 'bloque', raison: 'sans_confirmation' },
  aVerifier: { coupees: 0, elements: [{ classe: 'stuck_remboursement', le: T }] },
  refusParAcheteuse: false, colis: null, signalement: null,
});

/** Shop+'s order rows, on its own key. `refuses`: the payment messages held. `muettes`: the doors that give no answer. */
export function shop() {
  const livre = { cle: CLE_C, signalees: [] as string[], refuses: 0, muettes: new Set<string>() };
  const route: Route = (path, _b, search, headers) => {
    if (path !== SIGNALEES && path !== REFUSES) return null;
    if (livre.muettes.has(path)) return { status: 503, json: {} };
    if (headers['authorization'] !== `Bearer ${livre.cle}`) return { status: 401, json: { error: 'unauthorized' } };
    if (path === REFUSES) return search.toString() === 'compte=1' ? { status: 200, json: { ok: true, held: livre.refuses, dropped: 0, oversize: 0 } } : null;
    return { status: 200, json: { ok: true, orders: livre.signalees.map(signalee) as never } };
  };
  return { livre, route };
}

/** A door this walk does not serve did not answer: never a 404 the real one would not give. */
export const PANNE: Route = () => ({ status: 503, json: {} });

/** The road to one service is cut, until the walk repairs it. */
export function couper(base: string): () => void {
  const vite = globalThis.fetch as (url: string, init?: RequestInit) => Promise<Response>;
  (globalThis as { fetch: unknown }).fetch = async (url: string, init?: RequestInit) => {
    if (url.startsWith(base)) throw new TypeError('Failed to fetch');
    return vite(url, init);
  };
  return () => { (globalThis as { fetch: unknown }).fetch = vite; };
}

/** The service does what he asked, once, and its answer never comes back. */
export function perdreLaReponse(porte: string): void {
  const vite = globalThis.fetch as (url: string, init?: RequestInit) => Promise<Response>;
  let perdue = false;
  (globalThis as { fetch: unknown }).fetch = async (url: string, init?: RequestInit) => {
    const reponse = await vite(url, init);
    if (perdue || init?.method !== 'POST' || new URL(url).pathname !== porte) return reponse;
    perdue = true;
    throw new TypeError('Failed to fetch');
  };
}

export const bureau = (zone: ZoneConsole): React.ReactElement => (
  <SOperations zone={zone} opsKey={OPS} onKeySaved={() => {}} onKeyCleared={() => {}} onVoirCommande={() => {}} />
);
export async function attendre(s: Screen, fait: () => boolean, quoi: string): Promise<void> {
  for (let i = 0; i < 80 && !fait(); i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
  expect(fait(), `${quoi} never happened. On screen: ${JSON.stringify(s.texts())}`).toBe(true);
}
/** Long enough for whatever was asked to be answered and drawn. */
export async function laisser(s: Screen): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    await s.settle();
  }
}
/** One minute goes by on his console. */
export async function uneMinute(s: Screen): Promise<void> {
  await act(async () => { vi.advanceTimersByTime(60_000); });
  await laisser(s);
}
export const lues = (w: Wire, porte: string): number => w.calls.filter((c) => c.path === porte && c.method === 'GET').length;
/** What was sent to one of the doors that act. */
export const envoyes = (w: Wire, porte: string): Json[] => w.calls.filter((c) => c.path === porte && c.method === 'POST').map((c) => c.body ?? {});
/** How many times a sentence stands on his screen. */
export const fois = (s: Screen, texte: string): number => s.texts().filter((x) => x === texte).length;
/** The tabs as he hears them: « Courses, 1 ». */
export const onglets = (s: Screen): string[] => [
  ...new Set(s.tree.root.findAll((n) => n.props['accessibilityRole'] === 'tab').map((n) => String(n.props['accessibilityLabel'] ?? ''))),
];

/** « Livraisons », open over Séra's book as the walk wants it (`avant`), and his own. `entrer`: what he does at its door, when no key is kept. */
export async function ouvrirLivraisons(avant: (livre: ReturnType<typeof sera>['livre']) => void = () => {}, entrer: (s: Screen) => Promise<void> = async () => {}) {
  const { livre, route } = sera();
  avant(livre);
  const b = boutik();
  const w = wire([route, b.route, PANNE]);
  const s = await mountEcran(bureau('coursiers'));
  await entrer(s);
  await attendre(s, () => ['Courses, ', 'Coursiers, '].every((o) => onglets(s).some((x) => x.startsWith(o))), 'the room read Séra');
  return { livre, b, w, s };
}

/** His browser, his keys and the minute's clock, before and after each walk. */
export function preparerBureau(): void {
  // Each room's file loads when he opens it; loaded here first, the real modules,
  // so a walk waits for answers, never for the runner's first transform. The cold
  // load itself is walked in rendu-sections-plus-tard.test.tsx.
  beforeAll(async () => {
    await Promise.all([import('../src/coursiers/zone'), import('../src/coursiers/exclusions'), import('../src/incidents/zone'), import('../src/fonds/zone'), import('../src/operations/bureau-shop')]);
  }, 60_000);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: MAINTENANT });
    wiredEnv();
    process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA;
    storage({ 'boutik.operateur.cle': OPS, 'boutik.coursiers.cle': CLE_SERA, 'boutik.livraisons.cle': CLE_C, 'boutik.fonds.cle': 'cle-fonds' });
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
    delete process.env['EXPO_PUBLIC_SHOP_CHECKOUT_BASE'];
    delete process.env['EXPO_PUBLIC_PROTECTION_BASE'];
    delete (globalThis as { fetch?: unknown }).fetch;
  });
}
