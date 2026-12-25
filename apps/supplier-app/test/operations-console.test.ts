import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bloc } from './_region.js';
import { DELIVERY_FAILURE_REASONS } from '@platform/contracts';
import {
  DISPATCH_TIMEOUT_MS,
  MOTIFS_GRAVES,
  MOTIFS_ORDINAIRES,
  MOTIFS_REFUS,
  PREMIER_GRAVE,
  clearStoredCleC,
  libelleMotif,
  readStoredCleC,
  resolveDispatchService,
  resolveComptesService,
  resolveRefusService,
  storeCleC,
} from '../src/operations/dispatch-service';
import {
  COMPTES_IDLE,
  acteSettled,
  acteStart,
  codeAccesSettled,
  codeDonne,
  codeOubliSettled,
  compteVoirSettled,
  comptesVue,
  type ComptesUi,
} from '../src/operations/view';
import {
  clearStoredOpsKey,
  operateurHashPresent,
  readStoredOpsKey,
  resolveOperationsService,
  storeOpsKey,
  type PaidOrderRow,
} from '../src/operations/service';
import {
  CHASE_AFTER_MIN,
  CODES_IDLE,
  ageMinutes,
  codesReadOf,
  codesView,
  mintSettled,
  mintStart,
  operationsView,
  revealSettled,
  revokeSettled,
  revokeStart,
} from '../src/operations/view';
import { catalog } from '../src/i18n';

/**
 * CONSOLE-1 — the founder's operator board (founder directive 2026-08-01).
 *
 * The decision (`operations/view.ts`) is tested BY VALUE — real rows in, real
 * sections out — because the one number that matters here is HIS: « after
 * 10 mn … I will notify them offline myself. » A board that files a
 * 10-minute-old order under « à l'instant » would silently cancel that ruling.
 *
 * The port (`operations/service.ts`) is tested against a stubbed fetch: the
 * key travels as the Bearer (and only when ASKED — it is never read from any
 * env), 401 is its own honest sentence, and a malformed row is dropped, never
 * rendered half-formed. Screen-level properties are `[source-text check]`s —
 * this repo has no RN renderer (standing rule, JOURNAL 2026-07-25).
 */

/** BOUTIK-R2 phase 4b — the Revendeuses desk is drawn by its own file, loaded with the room. */
const revendeusesSource = (): string =>
  readFileSync(join(import.meta.dirname, '..', 'src/operations/revendeuses.tsx'), 'utf8');
const parametresSource = (): string =>
  readFileSync(join(import.meta.dirname, '..', 'src/operations/parametres.tsx'), 'utf8');

const NOW = Date.parse('2026-08-01T12:00:00.000Z');

function rowAt(orderId: string, paidAt: string, over: Partial<PaidOrderRow> = {}): PaidOrderRow {
  return {
    orderId,
    productVersionId: 'pv-1',
    productName: 'Pagne tissé',
    productPhotoRef: '',
    offerVersion: 'ov-1',
    paymentMode: 'FULL_PREPAY',
    paidAt,
    zoneTo: 'Gounghin',
    sellerBasePrice: 10_000,
    supplierId: 'supplier-2',
    supplierResolved: true,
    registeredAt: paidAt,
    ...over,
  };
}

/** paidAt exactly `min` whole minutes (plus `extraMs`) before NOW. */
function paidAgo(min: number, extraMs = 0): string {
  return new Date(NOW - min * 60_000 - extraMs).toISOString();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/* ────────────────────────── the decision, by value ────────────────────────── */

describe('THE 10-MINUTE LINE — the founder’s ruling, at its exact boundary', () => {
  it('the constant IS his number', () => {
    expect(CHASE_AFTER_MIN).toBe(10);
  });

  it('paid EXACTLY 10 minutes ago → À RELANCER; one millisecond younger → recentes', () => {
    const view = operationsView(
      { kind: 'ok', rows: [rowAt('ord-on-line', paidAgo(10)), rowAt('ord-just-under', paidAgo(10, -1))] },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(`expected board, got ${view.kind}`);
    expect(view.relancer.map((r) => r.orderId)).toEqual(['ord-on-line']);
    expect(view.recentes.map((r) => r.orderId)).toEqual(['ord-just-under']);
  });

  it('REMBOURSABLE-1 — an order already ENDED (refused, cancelled by him, refused at pickup) waits for no call, however old', () => {
    const base = rowAt('x', paidAgo(60));
    const view = operationsView(
      {
        kind: 'ok',
        rows: [
          rowAt('attend', paidAgo(60)),
          { ...base, orderId: 'annulee', fulfillment: { refusedAt: paidAgo(30), refusPar: 'fondateur' } },
          { ...base, orderId: 'refusee', fulfillment: { refusedAt: paidAgo(30) } },
        ],
      },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    expect(view.relancer.map((r) => r.orderId)).toEqual(['attend']);
  });

  it('relancer is OLDEST FIRST (the longest-waiting supplier is called first); recentes newest first', () => {
    const view = operationsView(
      {
        kind: 'ok',
        rows: [
          rowAt('r-15', paidAgo(15)), rowAt('r-60', paidAgo(60)), rowAt('r-10', paidAgo(10)),
          rowAt('f-3', paidAgo(3)), rowAt('f-0', paidAgo(0)), rowAt('f-9', paidAgo(9)),
        ],
      },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    expect(view.relancer.map((r) => r.orderId)).toEqual(['r-60', 'r-15', 'r-10']);
    expect(view.recentes.map((r) => r.orderId)).toEqual(['f-0', 'f-3', 'f-9']);
  });

  it('an UNRESOLVED supplier is an anomaly AND still sits in its age section — never dropped from the board', () => {
    const view = operationsView(
      { kind: 'ok', rows: [rowAt('ord-ghost', paidAgo(20), { supplierId: '', supplierResolved: false })] },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    expect(view.anomalies.map((r) => r.orderId)).toEqual(['ord-ghost']);
    expect(view.relancer.map((r) => r.orderId)).toEqual(['ord-ghost']);
  });
});

describe('CONSOLE-2 — the relance clears the queue, and claims nothing about preparation', () => {
  it('a CALLED order leaves « À relancer » whatever its age — he is not told twice about one supplier', () => {
    const view = operationsView(
      {
        kind: 'ok',
        rows: [
          rowAt('ord-called', paidAgo(45), { relance: { at: paidAgo(2), count: 1 } }),
          rowAt('ord-uncalled', paidAgo(45)),
        ],
      },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    expect(view.relancer.map((r) => r.orderId)).toEqual(['ord-uncalled']);
    expect(view.relances.map((r) => r.orderId)).toEqual(['ord-called']);
    expect(view.recentes).toHaveLength(0); // called ≠ « à l'instant »
  });

  it('a call on a FRESH order also moves it out of « à l’instant » — one place per order, never two', () => {
    const view = operationsView(
      { kind: 'ok', rows: [rowAt('ord-fresh-called', paidAgo(2), { relance: { at: paidAgo(1), count: 1 } })] },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    expect(view.recentes).toHaveLength(0);
    expect(view.relancer).toHaveLength(0);
    expect(view.relances.map((r) => r.orderId)).toEqual(['ord-fresh-called']);
  });

  it('« Déjà appelés » is ordered by WHEN HE CALLED — and the fixture can tell that apart from BOTH age orderings', () => {
    // The first cut of this fixture had « most recently called » and « newest
    // order » coincide, so sorting by age DESCENDING passed it — the likelier
    // bug, since that line sits two lines above in the source. Now the call
    // order is the REVERSE of the age order in both directions: only a sort on
    // `relance.at` can produce the expected sequence.
    const view = operationsView(
      {
        kind: 'ok',
        rows: [
          // Call order is NON-MONOTONIC in age on purpose: with any monotonic
          // fixture one of the two age sorts still coincides with call order
          // (my first two attempts each did). Here neither can.
          rowAt('ord-age300-call45', paidAgo(300), { relance: { at: paidAgo(45), count: 1 } }),
          rowAt('ord-age120-call1', paidAgo(120), { relance: { at: paidAgo(1), count: 2 } }),
          rowAt('ord-age20-call90', paidAgo(20), { relance: { at: paidAgo(90), count: 3 } }),
        ],
      },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    const byCall = ['ord-age120-call1', 'ord-age300-call45', 'ord-age20-call90'];
    expect(view.relances.map((r) => r.orderId)).toEqual(byCall);
    // …and prove the fixture is discriminating: neither age ordering matches.
    const byAgeDesc = [...view.relances].sort((a, b) => b.ageMin - a.ageMin).map((r) => r.orderId);
    const byAgeAsc = [...view.relances].sort((a, b) => a.ageMin - b.ageMin).map((r) => r.orderId);
    expect(byAgeDesc).not.toEqual(byCall);
    expect(byAgeAsc).not.toEqual(byCall);
  });

  it('an ANOMALY that has been called is still an anomaly — a phone call resolves no supplier', () => {
    const view = operationsView(
      {
        kind: 'ok',
        rows: [rowAt('ord-ghost', paidAgo(30), { supplierId: '', supplierResolved: false, relance: { at: paidAgo(1), count: 1 } })],
      },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    expect(view.anomalies.map((r) => r.orderId)).toEqual(['ord-ghost']);
  });

  it('NOTHING THE FOUNDER READS CLAIMS THE PRODUCT IS READY — every relance label is ABOUT THE CALL, and readiness is named as the SUPPLIER’s own future act', () => {
    // Asserted on the RENDERED strings, not on source characters: a code
    // comment that says « never prêt » is the right comment, and scanning raw
    // source for the word punishes it (the B+I-15 false-positive class).
    //
    // And asserted as a POSITIVE boundary, not a blacklist: a verifier showed
    // that « Colis annoncés par le fournisseur » — a readiness claim in plain
    // French, attributing the act to the supplier, exactly the confusion
    // B+I-06 exists to prevent — sailed past a « prêt »/« prépar » word ban.
    // Requiring « appel » in every relance label cannot be walked past: a
    // string that claims the supplier's act cannot also be about the call.
    const fr = new Map(catalog.map((e) => [e.key, e.fr]));
    // REMBOURSABLE-1 — the four « appelé il y a… » sentences left with the dead
    // board card that rendered them (AUDIT-B+2 F-10).
    for (const k of ['operations.relance_action', 'operations.relances_titre', 'operations.relance_rappeler']) {
      const s = (fr.get(k) ?? '').toLowerCase();
      expect(s, k).not.toBe('');
      expect(s, `${k} must speak of the CALL`).toMatch(/appel/);
      expect(s.includes('prêt') || s.includes('prépar'), `${k} must not claim readiness`).toBe(false);
    }
    // …and the one string that DOES mention « prêt » says the supplier will
    // confirm it himself — the honest boundary, in the founder's own screen.
    const sens = fr.get('operations.relance_sens') ?? '';
    expect(sens.toLowerCase()).toContain('prêt');
    expect(sens.toLowerCase()).toContain('fournisseur');
  });
});

describe('READINESS-WIRE-1a — the REAL signal supersedes the chase AND the call log', () => {
  it('an ACCEPTED order leaves « À relancer » whatever its age — the 10-minute rule was « no sign of preparation », and this is the sign', () => {
    const view = operationsView(
      {
        kind: 'ok',
        rows: [
          rowAt('ord-accepted-old', paidAgo(90), { fulfillment: { acceptedAt: paidAgo(5) } }),
          rowAt('ord-silent-old', paidAgo(90)),
        ],
      },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    expect(view.relancer.map((r) => r.orderId)).toEqual(['ord-silent-old']);
    expect(view.preparation.map((r) => r.orderId)).toEqual(['ord-accepted-old']);
  });

  it('a CALLED order that then shows a real signal moves from the call log to « En préparation » — the true state wins', () => {
    const view = operationsView(
      {
        kind: 'ok',
        rows: [
          rowAt('ord-called-then-ready', paidAgo(60), {
            relance: { at: paidAgo(30), count: 1 },
            fulfillment: { acceptedAt: paidAgo(10), readyAt: paidAgo(2) },
          }),
          rowAt('ord-called-still-silent', paidAgo(60), { relance: { at: paidAgo(30), count: 1 } }),
        ],
      },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    expect(view.preparation.map((r) => r.orderId)).toEqual(['ord-called-then-ready']);
    expect(view.relances.map((r) => r.orderId)).toEqual(['ord-called-still-silent']);
  });

  it('« En préparation » sorts by the MOST RECENT signal — and readyAt IS the key when both clocks exist', () => {
    // Discriminating on the key preference itself (the relance-sort lesson):
    // the both-clock row wins ONLY if readyAt (5 min) is its key; a mutation
    // preferring acceptedAt (20 min) would rank the single-clock row (10 min)
    // first instead.
    const view = operationsView(
      {
        kind: 'ok',
        rows: [
          rowAt('ord-accepted-only', paidAgo(200), { fulfillment: { acceptedAt: paidAgo(10) } }),
          rowAt('ord-ready', paidAgo(30), { fulfillment: { acceptedAt: paidAgo(20), readyAt: paidAgo(5) } }),
        ],
      },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    expect(view.preparation.map((r) => r.orderId)).toEqual(['ord-ready', 'ord-accepted-only']);
  });

  it('a fresh order with a signal leaves « à l’instant » too — one place per order, always', () => {
    const view = operationsView(
      { kind: 'ok', rows: [rowAt('ord-fresh-accepted', paidAgo(2), { fulfillment: { acceptedAt: paidAgo(1) } })] },
      NOW,
    );
    if (view.kind !== 'board') throw new Error(view.kind);
    expect(view.recentes).toHaveLength(0);
    expect(view.preparation.map((r) => r.orderId)).toEqual(['ord-fresh-accepted']);
  });

  it('a MALFORMED preparation mark is dropped by the reader — « Accepté »/« Prêt » is true or absent', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const base = rowAt('ord-1', '2026-08-01T11:00:00.000Z');
    for (const bad of [
      'nope', 42, {}, { acceptedAt: '' }, { acceptedAt: 'pas-une-date' }, { readyAt: 12345 },
    ]) {
      stubFetch(async () => new Response(JSON.stringify({ ok: true, orders: [{ ...base, fulfillment: bad }] })));
      const res = await resolveOperationsService()!.listPaidOrders('k');
      if (!res.ok) throw new Error(res.reason);
      expect(res.orders[0]!.fulfillment, JSON.stringify(bad)).toBeUndefined();
      expect(res.orders[0]!.orderId).toBe('ord-1'); // the ORDER survives
    }
    // a half-valid mark keeps its valid clock and drops the rotten one
    stubFetch(async () => new Response(JSON.stringify({ ok: true, orders: [{ ...base, fulfillment: { acceptedAt: '2026-08-01T11:10:00.000Z', readyAt: 'pourri' } }] })));
    const res = await resolveOperationsService()!.listPaidOrders('k');
    if (!res.ok) throw new Error(res.reason);
    expect(res.orders[0]!.fulfillment).toEqual({ acceptedAt: '2026-08-01T11:10:00.000Z' });
  });


});

describe('the relance port — only the id crosses, and every refusal keeps its own name', () => {
  it('POSTs to /fulfillment/relance with the Bearer and a body of EXACTLY {orderId} — no client clock', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const spy = stubFetch(async () => new Response(JSON.stringify({ ok: true, relance: { at: 'x', count: 1 } })));
    const res = await resolveOperationsService()!.recordRelance('cle-b', 'ord-7');
    expect(res).toEqual({ ok: true });
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('https://offer.example/fulfillment/relance');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer cle-b');
    expect(JSON.parse(String(init?.body))).toEqual({ orderId: 'ord-7' });
  });

  it('401 → bad_key · 404 → unknown_order · 500 and a thrown fetch → unreachable', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const port = resolveOperationsService()!;
    for (const [reply, expected] of [
      [async () => new Response('no', { status: 401 }), 'bad_key'],
      [async () => new Response('no', { status: 404 }), 'unknown_order'],
      [async () => new Response('no', { status: 500 }), 'unreachable'],
      [() => Promise.reject(new Error('down')), 'unreachable'],
    ] as const) {
      stubFetch(reply as () => Promise<Response>);
      expect(await port.recordRelance('k', 'ord-1'), expected).toEqual({ ok: false, reason: expected });
    }
  });

  it('a MALFORMED relance mark on a row is dropped — « vous avez appelé » is never shown on a guess', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const base = rowAt('ord-1', '2026-08-01T11:00:00.000Z');
    for (const bad of [{ count: 1 }, { at: '', count: 1 }, { at: 'x' }, { at: 'x', count: 0 }, { at: 'x', count: 1.5 }, 'nope', null,
      // an UNPARSEABLE instant: `ageMinutes` reads it as 0, which would render
      // « Appelé à l'instant » about a call whose time is unknown.
      { at: 'pas-une-date', count: 1 }]) {
      stubFetch(async () => new Response(JSON.stringify({ ok: true, orders: [{ ...base, relance: bad }] })));
      const res = await resolveOperationsService()!.listPaidOrders('k');
      if (!res.ok) throw new Error(res.reason);
      expect(res.orders[0]!.relance, JSON.stringify(bad)).toBeUndefined();
      expect(res.orders[0]!.orderId).toBe('ord-1'); // the ORDER survives; only the mark is dropped
    }
    // …and a true mark is carried through verbatim
    stubFetch(async () => new Response(JSON.stringify({ ok: true, orders: [{ ...base, relance: { at: '2026-08-01T11:30:00.000Z', count: 2 } }] })));
    const good = await resolveOperationsService()!.listPaidOrders('k');
    if (!good.ok) throw new Error(good.reason);
    expect(good.orders[0]!.relance).toEqual({ at: '2026-08-01T11:30:00.000Z', count: 2 });
  });
});

describe('ageMinutes — whole minutes, never a countdown', () => {
  it('floors to whole minutes', () => {
    expect(ageMinutes(paidAgo(9, 59_999), NOW)).toBe(9); // 9:59.999 is still 9 min
    expect(ageMinutes(paidAgo(10), NOW)).toBe(10);
  });

  it('a paidAt in the FUTURE (clock skew) reads 0 — and an unparseable one reads 0, not NaN', () => {
    expect(ageMinutes(new Date(NOW + 120_000).toISOString(), NOW)).toBe(0);
    expect(ageMinutes('not-a-clock', NOW)).toBe(0);
  });
});

describe('the honest states — each read failure keeps its own sentence', () => {
  it('loading / not_configured / bad_key / failed / empty each map to their own kind and catalog key', () => {
    const keys = new Set(catalog.map((e) => e.key));
    for (const [read, kind, message] of [
      [{ kind: 'loading' }, 'loading', 'operations.chargement'],
      [{ kind: 'not_configured' }, 'not_configured', 'operations.non_configure'],
      [{ kind: 'bad_key' }, 'bad_key', 'operations.cle_refusee'],
      [{ kind: 'failed' }, 'failed', 'operations.echec'],
      [{ kind: 'ok', rows: [] }, 'empty', 'operations.vide'],
    ] as const) {
      const view = operationsView(read, NOW);
      expect(view.kind, message).toBe(kind);
      expect('message' in view && view.message, kind).toBe(message);
      expect(keys.has(message), `${message} missing from catalog`).toBe(true);
    }
  });

  it('[source-text check] every operations.* key the screen renders exists in the catalog', () => {
    const source = readFileSync(join(import.meta.dirname, '..', 'src/operations/screen.tsx'), 'utf8');
    const used = [...source.matchAll(/t\('(operations\.[a-z_.]+)'\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(5); // the extraction itself must see the screen
    const keys = new Set(catalog.map((e) => e.key));
    for (const k of used) expect(keys.has(k), `${k} rendered but not in catalog`).toBe(true);
  });
});

/* ─────────────────────────── the port, stubbed fetch ─────────────────────────── */

function stubFetch(reply: () => Promise<Response>) {
  const spy = vi.fn((_url: string, _init?: RequestInit) => reply());
  vi.stubGlobal('fetch', spy);
  return spy;
}

describe('the resolver — unset means NOTHING, never demo (standing law of this app’s ports)', () => {
  it('no EXPO_PUBLIC_OFFER_BASE → null; the screen shows « non configuré », not a fake board', () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', '');
    expect(resolveOperationsService()).toBeNull();
  });

  it('the key travels as the Bearer on the fulfillment route — from the ARGUMENT, no env fallback for it', () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example/');
    const spy = stubFetch(async () => new Response(JSON.stringify({ ok: true, orders: [] })));
    return resolveOperationsService()!.listPaidOrders('cle-du-fondateur').then((res) => {
      expect(res).toEqual({ ok: true, orders: [], illisibles: 0 });
      expect(spy).toHaveBeenCalledOnce();
      const [url, init] = spy.mock.calls[0]!;
      // CROISSANCE-1 — the board asks for its first page by name
      expect(url).toBe('https://offer.example/fulfillment/orders?limit=100'); // trailing slash trimmed
      expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer cle-du-fondateur');
    });
  });

  it('401 is BAD_KEY — its own sentence, distinct from network trouble', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    stubFetch(async () => new Response('unauthorized', { status: 401 }));
    expect(await resolveOperationsService()!.listPaidOrders('k')).toEqual({ ok: false, reason: 'bad_key' });
  });

  it('a thrown fetch, a 500, and a 2xx of the wrong shape are all UNREACHABLE — never a silent empty board', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const port = resolveOperationsService()!;
    for (const reply of [
      () => Promise.reject(new Error('down')),
      async () => new Response('boom', { status: 500 }),
      async () => new Response('not json'),
      async () => new Response(JSON.stringify({ ok: true, orders: 'not-a-list' })),
    ]) {
      stubFetch(reply as () => Promise<Response>);
      expect(await port.listPaidOrders('k')).toEqual({ ok: false, reason: 'unreachable' });
    }
  });

  it('a MALFORMED row is dropped, the true rows survive — no half-formed line ever renders', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const good = rowAt('ord-true', '2026-08-01T11:00:00.000Z', { productPhotoRef: 'media/hero-good' });
    // A row registered BEFORE the productName enrichment, AND served by a
    // Worker built before the PHOTO-À-TRAITER join: no productName, no
    // offerVersion, no productPhotoRef AT ALL. It must SURVIVE with '' on all
    // three — the screen then falls back to the pv id instead of a blank
    // title, and renders no thumbnail instead of a broken <Image>.
    // ⚠ `productPhotoRef` is stripped, not set to '' (verifier MAJOR): a
    // fixture that carries the field cannot prove the ABSENT-field branch the
    // port's own comment promises.
    const {
      productName: _pn,
      offerVersion: _ov,
      productPhotoRef: _pp,
      ...legacy
    } = rowAt('ord-legacy', '2026-08-01T10:00:00.000Z');
    stubFetch(async () =>
      new Response(JSON.stringify({
        ok: true,
        orders: [
          good,
          legacy,
          { orderId: '' },                                  // empty id
          { ...good, orderId: 'ord-franc', sellerBasePrice: 10_000.5 }, // fractional francs
          { ...good, orderId: 'ord-bool', supplierResolved: 'yes' },    // wrong type
          null,
        ],
      })),
    );
    const res = await resolveOperationsService()!.listPaidOrders('k');
    if (!res.ok) throw new Error(res.reason);
    expect(res.orders.map((r) => r.orderId)).toEqual(['ord-true', 'ord-legacy']);
    expect(res.orders[1]!.productName).toBe(''); // normalized, never undefined
    expect(res.orders[1]!.offerVersion).toBe('');
    expect(res.orders[1]!.productPhotoRef).toBe('');
    // …and a row that DOES carry one keeps it VERBATIM, so the normalization
    // above is proven to be a fallback rather than a blanket ''.
    expect(res.orders[0]!.productPhotoRef).toBe('media/hero-good');
  });
});

describe('the founder’s key — his device only, and honest when storage is absent', () => {
  it('no localStorage in this runtime → read is null, store/clear do not throw', () => {
    expect(readStoredOpsKey()).toBeNull();
    expect(() => storeOpsKey('k')).not.toThrow();
    expect(() => clearStoredOpsKey()).not.toThrow();
  });

  it('with a browser store: round-trips, empty-string reads as null, clear removes', () => {
    const bag = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => bag.get(k) ?? null,
      setItem: (k: string, v: string) => void bag.set(k, v),
      removeItem: (k: string) => void bag.delete(k),
    });
    storeOpsKey('cle-b');
    expect(readStoredOpsKey()).toBe('cle-b');
    expect([...bag.keys()]).toEqual(['boutik.operateur.cle']); // one key, named in French, no secret leaks into another slot
    bag.set('boutik.operateur.cle', '');
    expect(readStoredOpsKey()).toBeNull();
    clearStoredOpsKey();
    expect(bag.size).toBe(0);
  });

  it('the #operateur door: absent window → false; the exact hash → true; any other → false', () => {
    expect(operateurHashPresent()).toBe(false);
    vi.stubGlobal('window', { location: { hash: '#operateur' } });
    expect(operateurHashPresent()).toBe(true);
    vi.stubGlobal('window', { location: { hash: '#produits' } });
    expect(operateurHashPresent()).toBe(false);
  });
});

/* ═══════════ CONSOLE-3 — the code inventory, decisions BY VALUE ═══════════ */

describe('CONSOLE-3 — the code inventory: honest states, the mint pre-flight, one act at a time', () => {
  const codeRow = (supplierId: string, mintedAt = '2026-08-01T10:00:00.000Z') => ({ supplierId, mintedAt, revelable: true });

  it('codesView: loading/failed/empty each keep their own catalog sentence; bad_key returns NULL (the board escalates, one door one sentence)', () => {
    const keys = new Set(catalog.map((e) => e.key));
    expect(codesView({ kind: 'bad_key' })).toBeNull();
    for (const [read, kind, message] of [
      [{ kind: 'loading' }, 'loading', 'operations.codes_chargement'],
      [{ kind: 'failed' }, 'failed', 'operations.codes_echec'],
      [{ kind: 'ok', codes: [] }, 'empty', 'operations.codes_vide'],
    ] as const) {
      const vue = codesView(read);
      if (vue === null) throw new Error(kind);
      expect(vue.kind, message).toBe(kind);
      expect('message' in vue && vue.message, kind).toBe(message);
      expect(keys.has(message), `${message} missing from catalog`).toBe(true);
    }
    const liste = codesView({ kind: 'ok', codes: [codeRow('supplier-2')] });
    expect(liste).toEqual({ kind: 'liste', codes: [codeRow('supplier-2')] });
  });

  it('the footgun guard, now the book\'s (founder choice 2, batch 21): he admits by NAME and the book gives the number; a number nobody was given is « inconnu », and the list is read again', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    // the admission names no number at all: EXACTLY {nom, commandId}
    let spy = stubFetch(async () => new Response(JSON.stringify({ ok: true, code: 'BF-N', supplierId: 'F-0013', mintedAt: 't' })));
    const admis = await resolveOperationsService()!.admettreFournisseur('cle-ops', 'Awa Ouédraogo', 'cmd-admission-1');
    if (!admis.ok) throw new Error(admis.reason);
    expect(admis.supplierId).toBe('F-0013');
    expect(JSON.parse(String(stubCall(spy)?.body))).toEqual({ nom: 'Awa Ouédraogo', commandId: 'cmd-admission-1' });
    // a typed or stale number the book never gave arms nothing: the book's 404 is named
    spy = stubFetch(async () => new Response(JSON.stringify({ ok: false, reason: 'inconnu' }), { status: 404 }));
    expect(await resolveOperationsService()!.mintCode('cle-ops', 'supplier-typo')).toEqual({ ok: false, reason: 'inconnu' });
    // any other 404 is no answer at all, never « inconnu »
    stubFetch(async () => new Response('no', { status: 404 }));
    expect(await resolveOperationsService()!.mintCode('cle-ops', 'supplier-typo')).toEqual({ ok: false, reason: 'unreachable' });
    // the row that named it leaves on the re-read of the stored list
    expect(mintSettled({ ok: false, reason: 'inconnu' })).toEqual({ ui: CODES_IDLE, then: 'refresh' });
  });

  it('the reducer: one act at a time; a fresh code STAYS on screen through the refresh (the founder is mid-handover); failures name their act', () => {
    expect(mintStart(CODES_IDLE)).toEqual({ busy: 'mint', nouveau: null, echec: null });
    expect(mintStart({ busy: 'mint', nouveau: null, echec: null })).toBeNull();
    expect(revokeStart({ busy: 'mint', nouveau: null, echec: null }, 'supplier-2')).toBeNull();
    expect(revokeStart(CODES_IDLE, 'supplier-2')).toEqual({ busy: 'revoke:supplier-2', nouveau: null, echec: null });

    const minted = mintSettled({ ok: true, code: 'BF-AAAA-BBBB-CCCC-DDDD', supplierId: 'supplier-2', mintedAt: 'x' });
    expect(minted.then).toBe('refresh'); // the row must be the STORED truth
    expect(minted.ui.nouveau).toEqual({ supplierId: 'supplier-2', code: 'BF-AAAA-BBBB-CCCC-DDDD' });

    expect(mintSettled({ ok: false, reason: 'bad_key' })).toEqual({ ui: CODES_IDLE, then: 'bad_key' });
    expect(mintSettled({ ok: false, reason: 'unreachable' }).ui.echec).toBe('mint');

    expect(revokeSettled({ ok: true, status: 'revoked' })).toEqual({ ui: CODES_IDLE, then: 'refresh' });
    // no_code refreshes too: the list claimed a door the book no longer holds
    expect(revokeSettled({ ok: true, status: 'no_code' })).toEqual({ ui: CODES_IDLE, then: 'refresh' });
    expect(revokeSettled({ ok: false, reason: 'bad_key' })).toEqual({ ui: CODES_IDLE, then: 'bad_key' });
    // REPONSE-PERDUE — a cut whose answer was lost is never settled as a failure:
    // the screen reads his row again (walked in rendu-reponse-perdue-actes.test.tsx).
  });

  it('a LIVE one-time code BLOCKS every other act — the plaintext exists nowhere else, and only « C\'est noté » may end the handover (verifier MAJOR-1)', () => {
    const holding = mintSettled({ ok: true, code: 'BF-AAAA-BBBB-CCCC-DDDD', supplierId: 'supplier-a', mintedAt: 'x' }).ui;
    expect(holding.nouveau).not.toBeNull();
    // day-one batch provisioning is exactly this sequence: mint A, then reach
    // for B — the reducer refuses until the card is dismissed
    expect(mintStart(holding)).toBeNull();
    expect(revokeStart(holding, 'supplier-b')).toBeNull();
    // dismissal (CODES_IDLE) reopens both acts
    expect(mintStart(CODES_IDLE)).not.toBeNull();
    expect(revokeStart(CODES_IDLE, 'supplier-b')).not.toBeNull();
  });

  it('codesReadOf: ok carries the rows; bad_key and unreachable keep their own kinds', () => {
    expect(codesReadOf({ ok: true, codes: [codeRow('s')] })).toEqual({ kind: 'ok', codes: [codeRow('s')] });
    expect(codesReadOf({ ok: false, reason: 'bad_key' })).toEqual({ kind: 'bad_key' });
    expect(codesReadOf({ ok: false, reason: 'unreachable' })).toEqual({ kind: 'failed' });
  });

  it('the port: Bearer on the inventory GET; mint body is EXACTLY {supplierId}; malformed rows dropped; 401 → bad_key everywhere', async () => {
    vi.stubEnv('EXPO_PUBLIC_OFFER_BASE', 'https://offer.example');
    const good = codeRow('supplier-2');
    let spy = stubFetch(async () =>
      new Response(JSON.stringify({ ok: true, codes: [good, { supplierId: '' }, { supplierId: 's', mintedAt: 'pas une date', revelable: true }, null] })),
    );
    const list = await resolveOperationsService()!.listCodes('cle-ops');
    if (!list.ok) throw new Error(list.reason);
    expect(list.codes).toEqual([good]);
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('https://offer.example/fulfillment/supplier-codes');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer cle-ops');

    spy = stubFetch(async () => new Response(JSON.stringify({ ok: true, code: 'BF-X', supplierId: 'supplier-2', mintedAt: 't' })));
    const mint = await resolveOperationsService()!.mintCode('cle-ops', 'supplier-2');
    if (!mint.ok) throw new Error(mint.reason);
    expect(mint.code).toBe('BF-X');
    expect(JSON.parse(String(stubCall(spy)?.body))).toEqual({ supplierId: 'supplier-2' });

    // the revoke WIRE is pinned like the mint's (verifier MINOR-5): the exact
    // path, and a body of EXACTLY {supplierId} — the book's exact-key check
    // refuses anything more, so a port that smuggled would fail every revoke
    spy = stubFetch(async () => new Response(JSON.stringify({ ok: true, status: 'no_code' })));
    expect(await resolveOperationsService()!.revokeCode('cle-ops', 'supplier-x')).toEqual({ ok: true, status: 'no_code' });
    const [revokeUrl, revokeInit] = spy.mock.calls[0]!;
    // CATALOGUE-PAGES-1 — the cut asks for its product walk a page at a time
    expect(revokeUrl).toBe('https://offer.example/fulfillment/supplier-code/revoke?limit=20');
    expect(JSON.parse(String(revokeInit?.body))).toEqual({ supplierId: 'supplier-x' });

    for (const call of [
      () => resolveOperationsService()!.listCodes('k'),
      () => resolveOperationsService()!.mintCode('k', 's'),
      () => resolveOperationsService()!.revokeCode('k', 's'),
    ]) {
      stubFetch(async () => new Response('no', { status: 401 }));
      expect(await call()).toEqual({ ok: false, reason: 'bad_key' });
    }
  });

  it('[source-text check] the screen wires the decisions and keeps them honest: settle re-reads the STORED list, and the section exists on the EMPTY board too (day-one mint)', () => {
    const source = readFileSync(join(import.meta.dirname, '..', 'src/operations/screen.tsx'), 'utf8');
    expect(source).toMatch(/then === 'refresh'\) await loadCodes\(\)/);
    expect(source).toContain("view.kind === 'board' || view.kind === 'empty'");
    // bad_key from the codes read escalates the WHOLE board
    expect(source).toMatch(/read\.kind === 'bad_key'\) setRead\(\{ kind: 'bad_key' \}\)/);
    // the plaintext renders from the reducer's one-time state, never from a store
    // (BOUTIK-R2 phase 4a: inside the supplier desk's own file)
    const fournisseurs = readFileSync(join(import.meta.dirname, '..', 'src/operations/fournisseurs.tsx'), 'utf8');
    expect(fournisseurs).toContain('p.ui.nouveau.code');
    // which codes read writes the section is `ordreLectures`' to say (verifier
    // MAJOR-2, then ACTUALISER-VRAI-1; walked in rendu-lectures-croisees-bureau)
    expect(source).toContain("const sort = ordreCodes.arrive(n, read.kind === 'ok');");
    // REPONSE-PERDUE — a stale read still hands its lists back to the act that asked; it writes nothing.
    expect(source).toContain("if (sort === 'ignorer') return dit;");
    // founder choice 2 (batch 21): the field admits by NAME — no pre-flight
    // guesses about a typed number remain; the book gives the number
    // ACTE-NOUVEAU — under the command kept for that very name only
    expect(source).toContain('service.admettreFournisseur(opsKey, nom, commande.id)');
    expect(source).not.toContain('mintAvis');
    // while a one-time code is live, the other acts show the noter-d'abord
    // sentence in place of their buttons — never a dead tap (MAJOR-1's UI half).
    // BOUTIK-R2 phase 4a: the supplier desk is drawn by its own file — the
    // admission page and each supplier's page say it, once each.
    expect((fournisseurs.match(/code_noter_dabord/g) ?? []).length).toBe(2);
  });
});

function stubCall(spy: ReturnType<typeof vi.fn>): RequestInit | undefined {
  return spy.mock.calls[0]?.[1] as RequestInit | undefined;
}

/* ══════════ BC-1c — the Livraisons door (Shop+ read, key C) ══════════ */

describe('BC-1c — the dispatch view: its own key, its own honest states, dispatchable means CONFIRMED + contact', () => {
  const lrow = (orderId: string, state: string, createdAt: string, contact: { phone: string; quartier: string; repere: string } | null = { phone: '70 12 34 56', quartier: 'Gounghin', repere: 'Face à la pharmacie' }) =>
    ({ orderId, state, createdAt, contact, productVersionId: 'pv-1', zoneTo: 'Ouagadougou' });

  it('the port: key C travels as Bearer to /checkout/dispatch on the SHOP base; 401 → bad_key; a malformed CONTACT drops the whole row', async () => {
    vi.stubEnv('EXPO_PUBLIC_SHOP_CHECKOUT_BASE', 'https://shop.example/');
    const good = lrow('ord-ok', 'confirmed', '2026-08-02T08:00:00.000Z');
    const spy = stubFetch(async () =>
      new Response(JSON.stringify({ ok: true, orders: [
        good,
        { ...lrow('ord-halfphone', 'confirmed', '2026-08-02T08:00:00.000Z'), contact: { phone: '', quartier: 'G', repere: '' } },
        { ...lrow('ord-junk', 'confirmed', 'pas une date') },
        null,
      ] })),
    );
    const res = await resolveDispatchService()!.listLivraisons('cle-c');
    if (!res.ok) throw new Error(res.reason);
    expect(res.rows).toEqual([good]);
    const [url, init] = spy.mock.calls[0]!;
    // DISPATCH-PAGES-1 — one page asked; the old Worker ignores the query
    expect(url).toBe('https://shop.example/checkout/dispatch?limit=40');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer cle-c');
    stubFetch(async () => new Response('no', { status: 401 }));
    expect(await resolveDispatchService()!.listLivraisons('k')).toEqual({ ok: false, reason: 'bad_key' });
  });

  it('GEO-ACHAT-2 — the pin arrives exactly, an empty quartier is lawful beside it, and a malformed pin drops the whole row', async () => {
    vi.stubEnv('EXPO_PUBLIC_SHOP_CHECKOUT_BASE', 'https://shop.example/');
    // The phone-only road: Shop+ stores quartier '' only beside a pin.
    const telSeul = {
      ...lrow('ord-tel-seul', 'confirmed', '2026-08-02T08:00:00.000Z'),
      contact: { phone: '70 12 34 63', quartier: '', repere: '', pin: { lat: 12.371532, lng: -1.519931, accuracy: 12 } },
    };
    stubFetch(async () =>
      new Response(JSON.stringify({ ok: true, orders: [
        telSeul,
        // a wrong coordinate handed to the founder is worse than a missing
        // row: off-globe, smuggled key, and an array all drop WHOLE.
        { ...lrow('ord-pole', 'confirmed', '2026-08-02T08:00:00.000Z'), contact: { phone: '70 00 00 01', quartier: 'G', repere: '', pin: { lat: 91, lng: 0 } } },
        { ...lrow('ord-clef', 'confirmed', '2026-08-02T08:00:00.000Z'), contact: { phone: '70 00 00 02', quartier: 'G', repere: '', pin: { lat: 12.3, lng: -1.5, alt: 300 } } },
        { ...lrow('ord-tableau', 'confirmed', '2026-08-02T08:00:00.000Z'), contact: { phone: '70 00 00 03', quartier: 'G', repere: '', pin: [12.3, -1.5] } },
      ] })),
    );
    const res = await resolveDispatchService()!.listLivraisons('cle-c');
    if (!res.ok) throw new Error(res.reason);
    expect(res.rows).toEqual([telSeul]);
    expect(res.rows[0]!.contact!.pin).toEqual({ lat: 12.371532, lng: -1.519931, accuracy: 12 });
  });

  it('unset base resolves to NOTHING — never demo; and key C has its own storage slot, never the board key’s', () => {
    vi.stubEnv('EXPO_PUBLIC_SHOP_CHECKOUT_BASE', '');
    expect(resolveDispatchService()).toBeNull();
    const bag = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => bag.get(k) ?? null,
      setItem: (k: string, v: string) => void bag.set(k, v),
      removeItem: (k: string) => void bag.delete(k),
    });
    storeCleC('cle-c-valeur');
    expect([...bag.keys()]).toEqual(['boutik.livraisons.cle']);
    expect(readStoredCleC()).toBe('cle-c-valeur');
    clearStoredCleC();
    expect(bag.size).toBe(0);
  });

  it('[source-text check] REMBOURSABLE-1 (F-69): the Revendeuses section reads NO buyer contact, its refused key re-enters ITS OWN door, and every livraisons.* key rendered exists', () => {
    const source = readFileSync(join(import.meta.dirname, '..', 'src/operations/screen.tsx'), 'utf8');
    // The Livraisons read pulled every buyer's phone and pin to feed one flag;
    // the three reseller reads on the same key answer that flag now.
    expect(source).not.toContain('listLivraisons');
    expect(source).toContain('setCleRefusee(true);');
    expect(source).toContain('clearStoredCleC();');
    // BOUTIK-R2 phase 4b: the desk's door and its sentences are drawn by its own file.
    const desk = revendeusesSource();
    expect(desk).not.toContain('listLivraisons');
    const used = [...desk.matchAll(/t\('(livraisons\.[a-z_.]+)'\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(2);
    const keys = new Set(catalog.map((e) => e.key));
    for (const k of used) expect(keys.has(k), `${k} rendered but not in catalog`).toBe(true);
  });
});

/* ═══ BC-1c r2 — the section can NEVER sit on « Lecture… » forever ═══ */

describe('BC-1c — every read ends in a NAMED state (founder-found: the door sat on « Lecture des livraisons… »)', () => {
  it('a HANGING service is bounded: the wait aborts and the screen gets « unreachable », never an eternal loading', async () => {
    vi.stubEnv('EXPO_PUBLIC_SHOP_CHECKOUT_BASE', 'https://shop.example');
    vi.useFakeTimers();
    try {
      // a fetch that never answers but HONOURS the abort signal — exactly what
      // the browser's own fetch does on a dead link
      vi.stubGlobal('fetch', (_url: string, init?: RequestInit) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new Error('aborted')));
        }));
      const pending = resolveDispatchService()!.listLivraisons('cle-c');
      await vi.advanceTimersByTimeAsync(DISPATCH_TIMEOUT_MS + 50);
      expect(await pending).toEqual({ ok: false, reason: 'unreachable' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('the timeout is REAL time, not a knob a slow link can widen — and it is bounded well under a minute', () => {
    expect(DISPATCH_TIMEOUT_MS).toBeGreaterThanOrEqual(5_000);
    expect(DISPATCH_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });
});

/* ═════ SP6.3 — recording ONE doorstep refusal from the console (§6.4) ═════ */

describe('SP6.3 — the refusal vocabulary the console offers: canon’s, minus the one reason that is not hers', () => {
  it('MOTIFS_REFUS is EXACTLY canon’s delivery-failure set minus provider_failure — a canon addition turns this red rather than silently un-recordable', () => {
    // DERIVED, NOT RESTATED. The console's list is hand-ordered (a tired thumb
    // meets the everyday reasons first), so its ORDER is ours — but its
    // MEMBERSHIP is canon's, and this is where the two are held together. The
    // day `DELIVERY_FAILURE_REASONS` grows an eighth buyer reason, the operator
    // must be able to pick it; without this line he simply never could.
    const canon = DELIVERY_FAILURE_REASONS.filter((r) => r !== 'provider_failure');
    expect(new Set(MOTIFS_REFUS)).toEqual(new Set(canon));
    expect(MOTIFS_REFUS).toHaveLength(canon.length); // no duplicates hiding in the set
  });

  it('provider_failure is NOT offerable — our own provider dying is never a reason to move HER standing', () => {
    // §6.4: « Honest absence / provider failure do NOT escalate ». honest_absence
    // is on the list because a rider must be able to record a true absence;
    // provider_failure is not, because it is not a thing that happened at her
    // door and no operator standing there should be able to name it.
    expect((MOTIFS_REFUS as readonly string[]).includes('provider_failure')).toBe(false);
    expect(DELIVERY_FAILURE_REASONS).toContain('provider_failure'); // …and canon DOES have it: the exclusion is a choice, not an omission
  });

  it('the two GRAVE reasons are last and contiguous, and PREMIER_GRAVE points at the seam the screen draws', () => {
    expect(MOTIFS_GRAVES).toEqual(['repeated_abuse', 'fraud']);
    // the composition, not a re-typed list: ordinary block, then grave block
    expect(MOTIFS_REFUS).toEqual([...MOTIFS_ORDINAIRES, ...MOTIFS_GRAVES]);
    // …and no grave reason leaks into the ordinary block, which is what makes
    // « the last two » a true description of where the divider goes
    for (const grave of MOTIFS_GRAVES) expect(MOTIFS_ORDINAIRES).not.toContain(grave);
    expect(PREMIER_GRAVE).toBe(MOTIFS_GRAVES[0]);
    expect(MOTIFS_REFUS.indexOf(PREMIER_GRAVE)).toBe(MOTIFS_ORDINAIRES.length);
    // the seam is not at either end: there IS an ordinary block above it and a
    // grave block below (a fixture where MOTIFS_ORDINAIRES were empty would
    // make the index assertion above pass while the divider meant nothing)
    expect(MOTIFS_ORDINAIRES.length).toBeGreaterThan(0);
    expect(MOTIFS_GRAVES.length).toBeGreaterThan(0);
  });

  it('conformity_mismatch IS offerable and sits in the ORDINARY block — an operator facing a wrong article must have a true option', () => {
    // §6.4 never counts it against her (pinned in commerce-core). If it were
    // missing here, an honest operator would reach for « elle a changé d'avis »
    // and a buyer would take a fault for OUR mistake; if it were down among the
    // grave two, the screen would frame our error as her abuse.
    expect(MOTIFS_ORDINAIRES).toContain('conformity_mismatch');
    expect(MOTIFS_GRAVES).not.toContain('conformity_mismatch');
    expect(MOTIFS_REFUS.indexOf('conformity_mismatch')).toBeLessThan(MOTIFS_REFUS.indexOf(PREMIER_GRAVE));
  });

  it('every reason has its own catalog sentence — distinct, non-empty, and none of them naming the system’s word for it', () => {
    const fr = new Map(catalog.map((e) => [e.key, e.fr]));
    const labels: string[] = [];
    for (const motif of MOTIFS_REFUS) {
      const key = libelleMotif(motif);
      expect(key, motif).toBe(`refus.${motif}`);
      const label = fr.get(key);
      expect(label, `${key} missing from catalog`).toBeTruthy();
      // the operator reads French, never the wire code: a label that leaked
      // « conformity_mismatch » onto the screen would fail the 5-second test
      expect(label, key).not.toContain(motif);
      labels.push(label!);
    }
    // two reasons that read identically would make the grave tap invisible
    expect(new Set(labels).size).toBe(MOTIFS_REFUS.length);
  });

  it('the wrong-article reassurance exists and says it does NOT count against her — the sentence that makes the true reason the easy one', () => {
    const fr = new Map(catalog.map((e) => [e.key, e.fr]));
    const note = (fr.get('refus.note_conformite') ?? '').toLowerCase();
    expect(note).not.toBe('');
    expect(note).toContain('jamais');
    expect(note).toContain('elle');
  });
});

describe('SP6.3 — the refusal port: one field crosses, and the buyer is never one of them', () => {
  const CHECKOUT = 'EXPO_PUBLIC_SHOP_CHECKOUT_BASE';

  it('POSTs to /checkout/dispatch/{orderId}/refusal on the SHOP base with key C, and a body of EXACTLY {reason}', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example/');
    const spy = stubFetch(async () => new Response(JSON.stringify({ ok: true })));
    expect(await resolveRefusService()!.signalerRefus('cle-c', 'ord-7', 'change_of_mind')).toEqual({ ok: true });
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('https://shop.example/checkout/dispatch/ord-7/refusal'); // trailing slash trimmed
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer cle-c');
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body).toEqual({ reason: 'change_of_mind' });
    // THE CONTROL ASSERTION, and the reason this route exists in this shape:
    // the buyer is keyed from the ORDER server-side, so no field here may name
    // her. `toEqual` above already forbids extras — this states it as the
    // property, so a future field added « harmlessly » reads as the violation
    // it is rather than as a fixture that needs updating.
    expect(Object.keys(body)).toEqual(['reason']);
    expect(Object.keys(body)).not.toContain('phone');
  });

  it('the orderId is percent-encoded — a slash in an id can never walk out of its path segment', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    const spy = stubFetch(async () => new Response(JSON.stringify({ ok: true })));
    await resolveRefusService()!.signalerRefus('k', 'ord/../evil', 'fraud');
    expect(spy.mock.calls[0]![0]).toBe('https://shop.example/checkout/dispatch/ord%2F..%2Fevil/refusal');
  });

  it('401 → bad_key · BOTH 422s → sans_contact · 400/500/thrown → unreachable, and none of them claims success', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    const port = resolveRefusService()!;
    for (const [reply, expected] of [
      [async () => new Response('no', { status: 401 }), 'bad_key'],
      // the route's two named 422s mean the same thing to a console: there is
      // no buyer to key a ladder to, and retrying will not change that
      [async () => new Response(JSON.stringify({ ok: false, reason: 'no_contact_on_order' }), { status: 422 }), 'sans_contact'],
      [async () => new Response(JSON.stringify({ ok: false, reason: 'phone_not_keyable' }), { status: 422 }), 'sans_contact'],
      [async () => new Response(JSON.stringify({ ok: false, reason: 'unknown_field' }), { status: 400 }), 'unreachable'],
      [async () => new Response(JSON.stringify({ ok: false, reason: 'not_found' }), { status: 404 }), 'unreachable'],
      [async () => new Response(JSON.stringify({ ok: false, reason: 'ladder_unavailable' }), { status: 503 }), 'unreachable'],
      [async () => new Response('boom', { status: 500 }), 'unreachable'],
      [() => Promise.reject(new Error('down')), 'unreachable'],
      // REFUS-IDEMPOTENCE-1 — 409 is a DELIBERATE server answer (« this order
      // already carries a different note »), so calling it « unreachable »
      // would send him to check a network that is working perfectly.
      [
        async () =>
          new Response(JSON.stringify({ ok: false, reason: 'already_recorded', recorded: 'change_of_mind' }), { status: 409 }),
        'deja_note',
      ],
    ] as const) {
      stubFetch(reply as () => Promise<Response>);
      expect(await port.signalerRefus('k', 'ord-1', 'honest_absence'), expected).toEqual({ ok: false, reason: expected });
    }
  });

  /**
   * REFUS-IDEMPOTENCE-1 — THE RETRY THIS SLICE MAKES SAFE.
   *
   * The route answers a replay of the SAME reason 200 (carrying `replay:
   * true`), so the client must land on plain success. A client that treated
   * the extra field as an anomaly would turn the one outcome the key exists to
   * produce into an error on screen.
   */
  it('A REPLAY READS AS SUCCESS — a retry after a lost response is not an error to report', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    stubFetch(async () =>
      new Response(JSON.stringify({ ok: true, replay: true, rung: 'first_fault_recorded', record: {} })),
    );
    expect(await resolveRefusService()!.signalerRefus('k', 'ord-1', 'change_of_mind')).toEqual({ ok: true });
  });

  it('a HANGING write is bounded like the read — « un instant… » can never be forever', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', (_url: string, init?: RequestInit) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new Error('aborted')));
        }));
      const pending = resolveRefusService()!.signalerRefus('cle-c', 'ord-1', 'fraud');
      await vi.advanceTimersByTimeAsync(DISPATCH_TIMEOUT_MS + 50);
      expect(await pending).toEqual({ ok: false, reason: 'unreachable' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('unset base resolves to NOTHING — the row shows no refusal action rather than a dead one', () => {
    vi.stubEnv(CHECKOUT, '');
    expect(resolveRefusService()).toBeNull();
  });
});

describe('SP6.3 — [source-text checks] the fold, and a lost answer never invites an instant re-tap', () => {
  // REMBOURSABLE-1 (AUDIT-B+2 F-10) — the fold moved to the Commandes tab's
  // Incidents card. The pin that stood here (« every dispatchable card carries
  // the refusal fold ») passed for seven weeks over a component nothing
  // mounted; its mount is now proven by a walk that presses a real reason
  // (`rendu-commandes-rembourser.test.tsx`), never by the text of a file.
  const screenSource = () =>
    readFileSync(join(import.meta.dirname, '..', 'src/commandes/signaler.tsx'), 'utf8');

  it('no number, no key, no service → the fold renders NOTHING (an action that could only fail is worse than none)', () => {
    const source = screenSource();
    // No key or no service: nothing at all, before even a recorded fault's « take back ».
    expect(source).toContain('if (cleC === null || service === null) return null;');
    expect(source.indexOf('if (cleC === null || service === null) return null;')).toBeLessThan(source.indexOf('if (signalement !== null) {'));
    // No number: no reason list. Taking back a fault already recorded needs none.
    expect(source).toContain('if (!aUnNumero) return null;');
    expect(source.indexOf('if (!aUnNumero) return null;')).toBeLessThan(source.indexOf("{etat === 'repos' &&\n        MOTIFS_REFUS.map((motif) => ("));
  });

  it('THE REASON LIST DISAPPEARS AFTER A FAILED ATTEMPT — a lost response may mean the note landed, and two ordinary faults cost her a month', () => {
    const source = screenSource();
    // `etat === 'repos'`, never `etat !== 'envoi'`: the second form re-offers
    // all seven buttons under the failure banner, one tap from double-counting
    // a refusal that already reached the ladder.
    expect(source).toContain("{etat === 'repos' &&\n        MOTIFS_REFUS.map((motif) => (");
    expect(source).not.toContain("{etat !== 'envoi' &&");
    // …and he is TOLD what to do, rather than left to guess at a dead form.
    //
    // REFUS-IDEMPOTENCE-1 CHANGED WHAT IS TRUE HERE, so it changed the
    // sentence and this pin with it. Before the key, a lost response meant « we
    // cannot know whether it landed » and the copy had to say « peut-être ».
    // Now the route derives its key from the order: re-sending the SAME reason
    // is answered with the first decision and counts once. The copy must offer
    // the retry, and must still never claim the note was not recorded — that
    // remains unknowable from here.
    const fr = new Map(catalog.map((e) => [e.key, e.fr]));
    const echec = (fr.get('refus.echec') ?? '').toLowerCase();
    expect(echec).not.toBe('');
    expect(echec).toContain('réessayer');
    expect(echec).not.toContain("rien n'a été");
    // AND THE GUARANTEE THE RETRY RESTS ON IS THE SERVER'S, not this
    // sentence's: the ladder refuses to count the same order twice. Pinned at
    // the client seam so the copy cannot outlive the behaviour it promises.
    const service = readFileSync(join(import.meta.dirname, '..', 'src/operations/dispatch-service.ts'), 'utf8');
    expect(service).toContain("if (res.status === 409) return { ok: false, reason: 'deja_note' };");
  });

  it('« DÉJÀ NOTÉ » IS ITS OWN DESIGNED STATE — never a success, never « check your network »', () => {
    const source = screenSource();
    // the mapping, and the render — a state decided but not painted is not a state
    expect(source).toContain("setEtat(res.reason === 'deja_note' ? 'deja' : 'echec')");
    expect(source).toContain("{etat === 'deja' && <Notice");
    expect(source).toContain("{t('refus.deja')}");
    const fr = new Map(catalog.map((e) => [e.key, e.fr]));
    const deja = (fr.get('refus.deja') ?? '').toLowerCase();
    expect(deja).not.toBe('');
    // it must say the new choice did NOT take — the whole failure it prevents
    // is an operator believing his correction landed
    expect(deja).toContain("n'a rien changé");
  });

  it('the divider is DERIVED from the grave block — reordering the list can never leave the gap on the wrong row', () => {
    const source = screenSource();
    expect(source).toContain('marginTop: motif === PREMIER_GRAVE ? SP.x4 : 0');
    expect(source).not.toContain("motif === 'repeated_abuse' ?"); // the old hand-typed seam
  });

  it('every refus.* key the fold renders exists in the catalog — including the seven reached through libelleMotif', () => {
    const source = screenSource();
    const keys = new Set(catalog.map((e) => e.key));
    const litteraux = [...source.matchAll(/t\('(refus\.[a-z_.]+)'\)/g)].map((m) => m[1]!);
    expect(litteraux.length).toBeGreaterThan(4); // the extraction itself must see the fold
    for (const k of litteraux) expect(keys.has(k), `${k} rendered but not in catalog`).toBe(true);
    // the reason labels never appear as literals — they are computed. The list
    // regex above cannot see them, so they are checked through the SAME
    // function the screen calls.
    expect(source).toContain('t(libelleMotif(motif))');
    for (const motif of MOTIFS_REFUS) {
      expect(keys.has(libelleMotif(motif)), `${libelleMotif(motif)} missing`).toBe(true);
    }
  });
});

/* ═════ RESELLER-ACCOUNTS-1c — the roster, the pause, the suivi ═════ */

describe('RESELLER-ACCOUNTS — the roster decides, one act at a time, and the code card owns the screen', () => {
  const ROW: import('../src/operations/dispatch-service').CompteRow = {
    accountId: 'rs-1234', name: 'Awa Traoré', email: 'awa@example.bf', phone: '+226 70 00 00 01',
    state: 'pending_access', createdAt: '2026-08-04T10:00:00.000Z', accessCodePending: false,
        accessCodeRevelable: false,
  };

  it('every read state maps to a designed sentence; bad_key renders NOTHING (one key, one sentence)', () => {
    expect(comptesVue({ kind: 'loading' })).toEqual({ kind: 'loading', message: 'comptes.chargement' });
    expect(comptesVue({ kind: 'failed' })).toEqual({ kind: 'failed', message: 'comptes.echec' });
    expect(comptesVue({ kind: 'ok', comptes: [] })).toEqual({ kind: 'empty', message: 'comptes.vide' });
    expect(comptesVue({ kind: 'bad_key' })).toBeNull();
    expect(comptesVue({ kind: 'ok', comptes: [ROW] })).toEqual({ kind: 'liste', comptes: [ROW] });
  });

  it('her code just given shows on her row alone, and a list said to be old stays said so', () => {
    const autre = { ...ROW, accountId: 'rs-9' };
    const apres = { ...ROW, accessCodePending: true, accessCodeRevelable: true };
    expect(codeDonne({ kind: 'ok', comptes: [ROW, autre] }, 'rs-1234')).toEqual({ kind: 'ok', comptes: [apres, autre] });
    expect(codeDonne({ kind: 'ok', comptes: [ROW], perimee: true }, 'rs-1234')).toEqual({ kind: 'ok', comptes: [apres], perimee: true });
  });

  it('a LIVE one-time code blocks every other act — pause included: a paused row mid-handout would strand the code', () => {
    const vivant: ComptesUi = { busy: null, nouveau: { accountId: 'rs-1', code: 'SPA-XXXX' }, echec: null };
    for (const acte of ['code:rs-2', 'pause:rs-2', 'resume:rs-2'] as const) {
      expect(acteStart(vivant, acte), acte).toBeNull();
    }
    const occupe: ComptesUi = { busy: 'pause:rs-9', nouveau: null, echec: null };
    expect(acteStart(occupe, 'code:rs-1')).toBeNull();
    // CONTROL — from idle every verb starts
    expect(acteStart(COMPTES_IDLE, 'pause:rs-1')).toEqual({ busy: 'pause:rs-1', nouveau: null, echec: null });
  });

  it('a minted code stays on screen AND the list refreshes — the roster must show « code en route » from stored truth', () => {
    const s = codeAccesSettled('rs-1', { ok: true, accountId: 'rs-1', code: 'SPA-AAAA' });
    expect(s.then).toBe('refresh');
    expect(s.ui.nouveau).toEqual({ accountId: 'rs-1', code: 'SPA-AAAA' });
  });

  it('wrong_state / not_pending / not_found all RE-READ — the list was stale about her, and the stored truth corrects the row', () => {
    expect(acteSettled('pause:rs-1', { ok: false, reason: 'wrong_state' }).then).toBe('refresh');
    expect(acteSettled('resume:rs-1', { ok: false, reason: 'not_found' }).then).toBe('refresh');
    expect(codeAccesSettled('rs-1', { ok: false, reason: 'not_pending' }).then).toBe('refresh');
    // a network failure does NOT re-read — nothing changed, the sentence is enough
    expect(acteSettled('pause:rs-1', { ok: false, reason: 'unreachable' }).then).toBe('none');
    // and the failure marker is namespaced to the exact act
    expect(acteSettled('pause:rs-1', { ok: false, reason: 'unreachable' }).ui.echec).toBe('pause:rs-1');
  });

  it('MOT-DE-PASSE-REVENDEUSE-1 — the code of a forgotten password carries whose it is; a lost answer only asks for another try', () => {
    // Her number and email ride with the code: a roster that cannot be read
    // again must not leave a code on screen with nobody to call.
    expect(codeOubliSettled(ROW, { ok: true, code: 'SPM-AAAA' })).toEqual({
      ui: { busy: null, nouveau: { accountId: 'rs-1234', code: 'SPM-AAAA', oubli: ROW }, echec: null }, then: 'none',
    });
    expect(codeOubliSettled(ROW, { ok: false, reason: 'unreachable' })).toEqual({
      ui: { busy: null, nouveau: null, echec: 'oubli:rs-1234' }, then: 'none',
    });
    // The book does not know her: the list was stale, and is read again.
    expect(codeOubliSettled(ROW, { ok: false, reason: 'not_found' })).toEqual({
      ui: { busy: null, nouveau: null, echec: 'oubli:rs-1234' }, then: 'refresh',
    });
    expect(codeOubliSettled(ROW, { ok: false, reason: 'bad_key' })).toEqual({ ui: COMPTES_IDLE, then: 'bad_key' });
  });

  it('a refused key on any act escalates the SECTION, never a local sentence', () => {
    expect(acteSettled('pause:rs-1', { ok: false, reason: 'bad_key' }).then).toBe('bad_key');
    expect(codeAccesSettled('rs-1', { ok: false, reason: 'bad_key' }).then).toBe('bad_key');
  });
});

describe('RESELLER-ACCOUNTS — the ports parse strictly and answer honestly', () => {
  const CHECKOUT = 'EXPO_PUBLIC_SHOP_CHECKOUT_BASE';

  it('the roster read drops a malformed row and NEVER invents a state', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    stubFetch(async () => new Response(JSON.stringify({ ok: true, accounts: [
      { accountId: 'rs-1', name: 'Awa', email: 'a@b.bf', phone: '70', state: 'active', createdAt: 'x', accessCodePending: false },
      { accountId: 'rs-2', name: 'Fanta', email: 'f@b.bf', phone: '70', state: 'banned', createdAt: 'x' },
      { accountId: '', name: 'Vide', email: '', phone: '', state: 'active', createdAt: 'x' },
      null,
    ] })));
    const res = await resolveComptesService()!.listComptes('k');
    if (!res.ok) throw new Error(res.reason);
    // « banned » is not a state this console knows — rendering it would offer
    // an act the server must refuse; DROPPED beats guessed
    expect(res.comptes.map((c) => c.accountId)).toEqual(['rs-1']);
  });

  it('pause/resume: 409 is wrong_state (honest), 404 not_found, 401 bad_key — and the suivi sorts by the COUNT it shows', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    const port = resolveComptesService()!;
    stubFetch(async () => new Response(JSON.stringify({ ok: false, reason: 'wrong_state' }), { status: 409 }));
    expect(await port.pause('k', 'rs-1')).toEqual({ ok: false, reason: 'wrong_state' });
    stubFetch(async () => new Response('no', { status: 401 }));
    expect(await port.resume('k', 'rs-1')).toEqual({ ok: false, reason: 'bad_key' });

    stubFetch(async () => new Response(JSON.stringify({ ok: true, lignes: [
      { accountId: 'rs-a', name: 'A', state: 'active', ventes: 1, netFcfa: 9_000, incomplet: false },
      { accountId: 'rs-b', name: 'B', state: 'active', ventes: 3, netFcfa: 2_000, incomplet: false },
      { accountId: 'rs-c', name: 'C', state: 'active', ventes: 3, netFcfa: 5_000, incomplet: true },
    ] })));
    const suivi = await port.listSuivi('k');
    if (!suivi.ok) throw new Error(suivi.reason);
    // COUNT DESC first — a bigger net never outranks more delivered-real sales
    // (the reputation law's spirit: the count is the truth, money is detail) —
    // then net desc, then id, so the board never reshuffles between reads.
    // SUIVI-PAGES-1 (AUDIT-B+2 F-72): a row NOT fully read (rs-c) is never
    // ranked against whole ones — its count is « at least », so it goes last.
    // This pin used to put rs-c FIRST on its partial count: the defect itself.
    expect(suivi.lignes.map((l) => l.accountId)).toEqual(['rs-b', 'rs-a', 'rs-c']);
  });

  it('a suivi line with a NEGATIVE or fractional franc is dropped — a monitoring board must never display an impossible figure', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    stubFetch(async () => new Response(JSON.stringify({ ok: true, lignes: [
      { accountId: 'rs-ok', name: 'A', state: 'active', ventes: 1, netFcfa: 500, incomplet: false },
      { accountId: 'rs-neg', name: 'B', state: 'active', ventes: 1, netFcfa: -500, incomplet: false },
      { accountId: 'rs-frac', name: 'C', state: 'active', ventes: 0.5, netFcfa: 100, incomplet: false },
    ] })));
    const suivi = await resolveComptesService()!.listSuivi('k');
    if (!suivi.ok) throw new Error(suivi.reason);
    expect(suivi.lignes.map((l) => l.accountId)).toEqual(['rs-ok']);
  });

  it('the mint body is EXACTLY {accountId} — the DO refuses a second field by name', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    const spy = stubFetch(async () => new Response(JSON.stringify({ ok: true, accountId: 'rs-1', code: 'SPA-1' })));
    await resolveComptesService()!.codeAcces('cle-c', 'rs-1');
    const body = JSON.parse(String(spy.mock.calls[0]![1]?.body)) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(['accountId']);
  });

  it('unset base resolves to NOTHING', () => {
    vi.stubEnv(CHECKOUT, '');
    expect(resolveComptesService()).toBeNull();
  });
});

describe('RESELLER-ACCOUNTS — [source-text checks] the sections load when the key is known', () => {
  const screenSource = () =>
    readFileSync(join(import.meta.dirname, '..', 'src/operations/screen.tsx'), 'utf8');

  it('EVERY key-C section loads on mount AND on key entry — the stranded-loading defect, pinned at both call sites', () => {
    const source = screenSource();
    // the mount effect and the key button must EACH ask for every read — a
    // section shipped without this once and sat on « Lecture… » forever
    for (const call of ['void loadComptes(stored)', 'void loadSuivi(stored)',
                        'void loadComptes(v)', 'void loadSuivi(v)']) {
      expect(source, call).toContain(call);
    }
  });

  it('her page offers the acts of her state only, and the board renders the net through formatF', () => {
    // BOUTIK-R2 phase 4b: the acts moved from the row to her own page, one
    // branch per state; each is walked in `rendu-revendeuses-r2` (the two
    // that cannot be taken back quietly, and their way back, ask first).
    const source = revendeusesSource();
    expect(source).toMatch(/\} else if \(c\.state === 'pending_access'\) \{\n\s+actes = c\.accessCodePending \?/);
    expect(source).toContain("<Btn label={t('comptes.donner_code')} onPress={() => acte(`code:${id}`)} />");
    expect(source).toContain("<Btn kind=\"secondary\" label={t('comptes.nouveau_code')} onPress={() => setQuestion('nouveau')} />");
    expect(source).toMatch(/\} else if \(c\.state === 'active'\) \{\n\s+actes = \(\n[^\n]*\n\s+<Btn kind="secondary" label=\{t\('comptes\.couper'\)\} onPress=\{\(\) => setQuestion\('couper'\)\} \/>/);
    expect(source).toContain("<Btn label={t('comptes.rouvrir')} icon=\"retry\" onPress={() => setQuestion('rouvrir')} />");
    expect(source).toContain('formatF(l.netFcfa)');
  });

  it('every comptes.* and suivi.* key the console renders exists in the catalog', () => {
    const keys = new Set(catalog.map((e) => e.key));
    const used = [...(revendeusesSource() + parametresSource()).matchAll(/t\('((?:comptes|suivi|clientes|revendeuses|parametres)\.[a-z_]+)'\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(12);
    for (const k of used) expect(keys.has(k), `${k} rendered but not in catalog`).toBe(true);
  });
});

/* ═════ CONSOLE-GT-1 — the console is structured, not piled (founder order,
   2026-08-05: « well disciplined and well structurally setup ») ═════ */

describe('CONSOLE-GT-1 — one column, one masthead, four zones', () => {
  const screenSource = () =>
    readFileSync(join(import.meta.dirname, '..', 'src/operations/screen.tsx'), 'utf8');

  it('the four zones exist, each reachable from the console menu, each label from the catalog', () => {
    const source = screenSource();
    // BOUTIK-R2 phase 2a: the zone chips retired — the console's own menu
    // (src/v2/cadre.tsx) now leads to each room, and the room names itself.
    const cadre = readFileSync(join(import.meta.dirname, '..', 'src/v2/cadre.tsx'), 'utf8');
    const keys = new Set(catalog.map((e) => e.key));
    // RB-1 (founder order 2026-08-08): commandes and livraisons moved to the
    // app's Commandes TAB — the console keeps its four remaining rooms.
    for (const zone of ['revendeuses', 'fournisseurs', 'fonds'] as const) {
      expect(keys.has(`console.zone_${zone}`), `console.zone_${zone} in catalog`).toBe(true);
      expect(cadre, zone).toContain(`'console.zone_${zone}'`);
    }
    for (const zone of ['revendeuses', 'fournisseurs'] as const) expect(source, zone).toContain(`${zone}: 'console.zone_${zone}'`);
    // BOUTIK-R2 phase 5a (pack F-65): the menu still says « Fonds »; the room's
    // page is named for what it holds, « Fonds de protection ».
    expect(source).toContain("fonds: 'fonds.carte_titre'");
    expect(keys.has('fonds.carte_titre')).toBe(true);
    // the riders' room is named « Livraisons » in the menu and on its page
    expect(source).toContain("coursiers: 'console.zone_livraisons'");
    expect(cadre).toContain("case 'livraisons': return { tab: 'operations', zone: 'coursiers' };");
    expect(source).not.toContain('<ChipCategory');
  });

  it('every console.* key the screen renders exists in the catalog', () => {
    const keys = new Set(catalog.map((e) => e.key));
    const used = [...(screenSource() + revendeusesSource() + parametresSource()).matchAll(/t\('(console\.[a-z_]+)'\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(5); // the extraction itself must see the masthead + nav
    for (const k of used) expect(keys.has(k), `${k} rendered but not in catalog`).toBe(true);
  });

  it('the content is width-disciplined: one measured column, applied to the board AND the key screen', () => {
    const source = screenSource();
    // BOUTIK-R2 phase 4a — the pack's reading measure (760), left under the
    // page's title as on every redesigned page.
    expect(source).toMatch(/<View style=\{\{ width: '100%', maxWidth: LAYOUT\.maxReading \}\}>/);
    expect(source).toMatch(/<Panel style=\{\{ gap: SP\.x3, maxWidth: LAYOUT\.maxReading \}\}>/);
    // both screens stand on the one page frame — a masthead on one screen and
    // full-bleed text on the other would be two consoles, not one
    expect([...source.matchAll(/<PageBureau/g)].length).toBeGreaterThanOrEqual(2);
  });

  /**
   * THE STATE-SAFETY LAW OF THE ZONE NAV: SLivraisons owns key C, four reads,
   * and — the one that matters most — a LIVE ONE-TIME ACCESS CODE. A zone
   * switch that unmounted it would destroy that code while the founder reads
   * it out. So the component is mounted for every zone and returns null
   * itself; the mount site carries no zone condition.
   */
  it('SLivraisons stays mounted across zones — it hides itself, it is never unmounted', () => {
    const source = screenSource();
    // RB-1: the livraisons arm retired with its zone; the guard names only
    // the rooms it draws (BOUTIK-R2 phase 4c: Paramètres shares key C and the
    // live codes). The unconditional mount below is the claim that matters
    // and it is UNCHANGED.
    expect(source).toContain("if (zone !== 'revendeuses' && zone !== 'parametres') return null;");
    // THE WHOLE LINE, anchored — a mutation run proved a substring match lets
    // `zone !== 'commandes' && …` ride in front of the gate unseen, and that
    // one word is the code-destroyer this pin exists to refuse.
    //
    // CONSOLE-REV-1 — the pinned spelling used to carry
    // `{(view.kind === 'board' || view.kind === 'empty') && …}`, and a verifier
    // showed that guard was itself a code-destroyer: the 60-second board
    // refresh turns any network fault into `failed`, which unmounted this
    // component and the live one-time code inside it. The mount now carries NO
    // condition at all, which is a STRICTER claim than the one this line made
    // before — nothing may ride in front of it, zone or view. (Phase 4c: its
    // props run onto the next lines; the tag still opens a line of its own.)
    expect(source).toMatch(/^\s*<SLivraisons\n\s+zone=\{zone\}\n/m);
    expect([...source.matchAll(/<SLivraisons\b/g)].length).toBe(1);
  });

  it("the roster is FREED from the dispatch list's read — only bad_key still silences the zone", () => {
    // BOUTIK-R2 phase 4b: the console mounts the desk with nothing but its own
    // room in front of it, and inside the desk only key C — absent or refused
    // — stands before the accounts and the board. A failed livraisons read and
    // an unread roster are different questions on the same key.
    const source = screenSource();
    const garde = source.indexOf("if (zone !== 'revendeuses' && zone !== 'parametres') return null;");
    expect(garde).toBeGreaterThan(-1);
    expect(source.slice(garde)).toMatch(/^if \(zone !== 'revendeuses' && zone !== 'parametres'\) return null;\n\n  const oublierCleC[\s\S]{0,3200}?<SectionPlusTard\n\s+charger=\{sectionBureauShop\}\n[^\n]*\n\s+titre=\{t\('console.zone_revendeuses'\)\}/);
    // Each desk's drawing comes with its room, never with the console's first
    // load (the signed size limit): only their types are imported up front,
    // and both come in ONE late file — two late files sharing Revendeuses'
    // parts would have the web build move those parts into the first load.
    expect(source).toContain("import('./bureau-shop')");
    expect(source).not.toMatch(/import\('\.\/(revendeuses|parametres)'\)/);
    for (const f of ['revendeuses', 'parametres', 'bureau-shop']) {
      expect(source).not.toMatch(new RegExp(`^import (?!type )[^;]*from '\\./${f}';`, 'm'));
    }
    const barrel = readFileSync(join(import.meta.dirname, '..', 'src/operations/bureau-shop.ts'), 'utf8');
    expect(barrel).toContain("export { ZoneRevendeuses } from './revendeuses';");
    expect(barrel).toContain("export { ZoneParametres } from './parametres';");
    const desk = revendeusesSource();
    // (PAGE-EN-HAUT-1: the open page is read above the door, for the phone's Back; the desk starts at the roster)
    const debutDuBureau = desk.indexOf("  const comptes = p.comptesRead.kind === 'ok' ? p.comptesRead.comptes : null;");
    expect(debutDuBureau).toBeGreaterThan(-1);
    const corps = desk.slice(desk.indexOf('export function ZoneRevendeuses('), debutDuBureau);
    // the one return before the desk is key C's door or its refusal, and nothing else
    expect([...corps.matchAll(/\breturn\b/g)].length).toBe(1);
    // (phase 4c review) the live codes stay drawn above the door or its refusal
    expect(corps).toContain('const porte = porteShop(p);\n');
    expect(corps).toContain('  // The live codes stay above key C\'s door: a refusal never hides one.\n  if (porte !== null) return <><CartesCodes {...p} />{porte}</>;');
    const porte = desk.slice(desk.indexOf('export function porteShop('), desk.indexOf('export function CartesCodes('));
    expect(porte).toContain('if (p.cleC === null) return <PorteCleC');
    expect(porte).toContain('if (!p.cleRefusee) return null;');
    // « Ressaisir la clé » forgets key C: held, and said, under the same rule as every forget of it
    // (CLE-UNE-SEULE: it forgets only the refused key — a newer one typed meanwhile is taken).
    expect(porte).toContain(': <Btn label={t(\'livraisons.cle_ressaisir\')} icon="retry" onPress={p.onRessaisirCle} />}');
    expect(porte).toContain('const attente = attenteOubliC(p);');
    expect(desk).not.toContain('listLivraisons');
  });

  /**
   * CONSOLE-REV-1 — ONE OF THE THREE AT A TIME (founder order 2026-08-05:
   * « you tap on revendeuses and the 3 options comes … and you select the one
   * you want and the screen shows that »).
   *
   * The zone used to stack the roster, the suivi and the codes on one scroll,
   * and two of the three ask the same question in different words. He read the
   * result as « confusing and mixed up » twice.
   */
  it('each of the three sections renders behind its OWN choice — never stacked', () => {
    // BOUTIK-R2 phase 4b: the choices are the desk's tabs, always in view,
    // and ONE body is drawn — the tab's, or her page. He lands on the
    // accounts, the pack's root page. Phase 4c: the third choice, « Aider une
    // cliente », is a tab of Paramètres now, on the same key C.
    const desk = revendeusesSource();
    expect(desk).toContain('if (compte !== null) corps = <PageCompte key={compte} {...p} id={compte} onRetour={retour} />;');
    expect(desk).toContain("else if (onglet === 'ventes') corps = <Ventes {...p} />;");
    // CROISSANCE-2: the list draws its lines a step at a time, held by the desk.
    expect(desk).toContain('else corps = <ListeComptes {...p} montrees={montrees} vu={vu.current} onSuite={setMontrees} />;');
    expect([...desk.matchAll(/\{corps\}/g)].length).toBe(1);
    for (const o of ['comptes', 'ventes']) {
      expect(desk, `the « ${o} » tab`).toContain(`onPress: () => versOnglet('${o}')`);
    }
    expect(desk).toContain('p.onPage({ onglet, compte: null });');
    expect(desk).not.toContain("onglet: 'clientes'");
    const reglages = parametresSource();
    expect(reglages).toContain('corps = porteShop(p) ?? <AiderCliente {...p} />;');
    expect([...reglages.matchAll(/\{corps\}/g)].length).toBe(1);
    for (const o of ['acces', 'clientes', 'limite', 'services']) expect(reglages, `the « ${o} » tab`).toMatch(new RegExp(`onglet\\('${o}', t\\(`));
    // CODES-RETIRES-1 — the old codes desk stays retired
    expect(desk).not.toContain("onglet: 'acces'");
    expect(screenSource()).toContain("const PAGE_REV_DEPART: PageRevendeuses = { onglet: 'comptes', compte: null };");
    expect(screenSource()).toContain('useState<PageRevendeuses>(PAGE_REV_DEPART)');
  });

  it('EVERY read asking with key C escalates a refused key — one key, one sentence', () => {
    // This one is written because the mutation that removed it SURVIVED the
    // first round: `loadAcces` used to keep `bad_key` to itself while its two
    // siblings escalated, and `accesVue` answers null for that state — so a
    // refused key rendered the Codes section as NOTHING. Stacked that quietly
    // lost one section of three; chosen from a menu it is the whole screen.
    // AUDIT-B+1 F5 — THE CONDITION IS PINNED WITH THE ACTION, and comments are
    // stripped first. The first spelling grepped the body for the literal
    // `setRead({ kind: 'bad_key' })` alone, and the audit killed it twice over:
    // a DEAD branch — `if (read.kind === ('__never__' as typeof read.kind))` —
    // satisfied it while the user-visible defect returned in full, and so did
    // the same line commented out. A string being present is not a behaviour.
    // (This app has no component renderer, so a true behavioural drive would
    // mean adding one; pinning the whole statement is the strongest check the
    // existing architecture affords, and it kills both proven evasions.)
    const source = screenSource().replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    for (const loader of ['loadComptes', 'loadSuivi'] as const) {
      const start = source.indexOf(`const ${loader} = async`);
      expect(start, `${loader} moved — this pin is watching nothing`).toBeGreaterThan(-1);
      const body = bloc(source, `const ${loader} = async`, '\n  };');
      expect(body, `${loader} swallows a refused key instead of escalating`).toContain(
        "if (read.kind === 'bad_key') setCleRefusee(true);",
      );
    }
  });

  /**
   * AUDIT-B+1 F19 — THE FOURNISSEUR CODE CARD SURVIVES A FAILED BOARD READ.
   *
   * `SCodes` was mounted only on `view.kind === 'board' || 'empty'`, while a
   * 60-second refresh turns any network fault into `failed`. One dropped
   * request pulled a live one-time supplier code off the screen mid-handover.
   *
   * The audit reported this as the code being DESTROYED. It is not: `codesUi`
   * is `SBoard` state and `SBoard` stays mounted while a key is stored, so the
   * plaintext survives and returns when the board recovers. The defect is a
   * disappearance, not a loss — recorded because the opposite error (a freeze
   * against an impossible destruction) shipped here one day earlier.
   */
  it('the fournisseur code card is mounted for EVERY view.kind — a failed board cannot hide a live code', () => {
    const source = screenSource();
    // the zone still gates it; the board's health no longer does
    expect(source).toMatch(/\{zone === 'fournisseurs' && \(\s*<ZoneFournisseurs/);
    expect(source).not.toMatch(/zone === 'fournisseurs' && \(view\.kind/);
    // THE CONTROL: the refresh that made this reachable is still installed, so
    // this pin cannot pass because the interval quietly disappeared
    // (CROISSANCE-1: it runs through the visibility-aware helper now)
    expect(source).toContain('rafraichirQuandVisible(');
    expect(source).toContain('REFRESH_EVERY_MS');
  });

  it('each tab opens with its section OWN sentence — nothing new to learn between the tap and the screen', () => {
    const desk = revendeusesSource() + parametresSource();
    for (const [fn, k] of [['ListeComptes', 'comptes.sens'], ['Ventes', 'suivi.sens'], ['AiderCliente', 'clientes.sens']] as const) {
      const debut = desk.search(new RegExp(`function ${fn}\\(p: Zone(Revendeuses|Parametres)Props( & \\{[^}]*\\})?\\) \\{`));
      expect(debut, fn).toBeGreaterThan(-1);
      expect(desk.slice(debut, debut + 900), `${k} opens its tab`).toContain(`<Meta>{t('${k}')}</Meta>`);
    }
  });

  /**
   * THE WAY BACK IS UNCONDITIONAL — and this pin exists because I first made it
   * conditional, on a defect that did not exist.
   *
   * I froze « Retour » behind a live one-time code, believing that leaving a
   * section destroyed its plaintext. A verifier disproved it: `comptesUi` and
   * `accesUi` are SLivraisons' OWN state, so unmounting `SComptes`/`SAcces`
   * cannot touch them and returning re-renders the same code. The freeze bought
   * nothing and took away his only exit while he held the one thing he must not
   * lose. §9.1 — a fix proposed without reading what it was fixing.
   */
  it('« Retour » is ALWAYS offered — no live-code freeze on the way back', () => {
    // BOUTIK-R2 phase 4b: her page opens with « Retour » on both of its roads
    // (her row read, or not), and it returns to the tab she was opened from.
    // (PAGE-EN-HAUT-1: the desk holds that way back, one for « Retour » and
    // for the phone's Back; nothing stands between it and her page.)
    const desk = revendeusesSource();
    const page = desk.slice(desk.indexOf('function PageCompte('), desk.indexOf('function Question('));
    const zone = desk.slice(desk.indexOf('export function ZoneRevendeuses('), desk.indexOf('function PageCompte('));
    expect(zone).toMatch(/const retour = usePage\(\n[^\n]*\n\s+\(\) => p\.onPage\(\{ onglet, compte: null \}\),\n/);
    expect(page).toContain('const { id, comptesUi: ui, onRetour: retour } = p;');
    expect([...page.matchAll(/<TeteDePage [^\n]*onRetour=\{retour\} \/>/g)].length).toBe(2);
    // the retracted freeze, refused by name in BOTH spellings it could return in
    expect(page).not.toMatch(/nouveau !== null[\s\S]{0,120}?<TeteDePage/);
    expect(page).not.toMatch(/<TeteDePage[\s\S]{0,120}?nouveau !== null/);
  });

  /**
   * THE REAL CODE-DESTROYER, and it was never navigation.
   *
   * `SLivraisons` holds the plaintext one-time code; the Worker keeps only its
   * SHA-256. Its mount used to be gated on `view.kind === 'board' || 'empty'` —
   * the COMMANDES read — while a 60-second interval re-reads that board and
   * turns any network fault into `failed`. One dropped request unmounted the
   * component and took the code with it, mid-sentence, while he read it down
   * the phone. The component owns its own door, its own key and its own four
   * reads; it never needed the board to be healthy.
   */
  it('SLivraisons is mounted for EVERY view.kind — a failed board refresh cannot destroy a live code', () => {
    const source = screenSource();
    // the mount carries NO view.kind condition — whole-line anchored, because a
    // substring match would let a reintroduced guard ride in front of it unseen
    expect(source).toMatch(/^\s*<SLivraisons\n\s+zone=\{zone\}\n/m);
    expect(source).not.toMatch(/view\.kind === '(board|empty)'[^\n]*<SLivraisons/);
    // the zone chips survive the same failure — doors that lock when the board
    // is unreachable would strand him in whichever room he was standing in
    expect(source).not.toMatch(/view\.kind === 'board' \|\| view\.kind === 'empty'\) && \(\s*<View[^\n]*\n\s*<ChipCategory/);
    // THE CONTROL: the interval that made this reachable is still there, so the
    // pin is not passing because the refresh quietly disappeared
    // (CROISSANCE-1: it runs through the visibility-aware helper now)
    expect(source).toContain('rafraichirQuandVisible(');
    expect(source).toContain('REFRESH_EVERY_MS');
  });

  it('the urgent line is honest and navigational: board-only, count > 0, absent inside its own zone', () => {
    const source = screenSource();
    // RB-1: the commandes ZONE is gone, so there is nothing to navigate to in
    // the console — the line stays board-only and count-gated, and it now
    // points at the app's Commandes TAB by name.
    expect(source).toContain("view.kind === 'board' && view.relancer.length > 0 &&");
    // French Voice: one order is « attend », several « attendent » — never « (s) ».
    expect(source).toContain("view.relancer.length === 1 ? t('console.urgent_onglet_un') : t('console.urgent_onglet_n').replace('{n}', String(view.relancer.length))");
  });

  it('the one-time code renders through ONE ceremonial card everywhere a plaintext exists once', () => {
    const source = screenSource();
    // three mints, one discipline — comptes, fournisseur codes, and
    // (COMPTE-CLIENTE-2) a Shop+ buyer's recovery code (CODES-RETIRES-1
    // removed the old feed-code desk, the fourth)
    // BOUTIK-R2 phase 4a/4b: each desk draws its card in its own file, and
    // the console screen draws none.
    expect(source).not.toContain('nouveau.code');
    const desk = revendeusesSource();
    expect([...desk.matchAll(/<CodeAffiche\n/g)].length).toBe(2);
    // THE PLAINTEXT REACHES THE SCREEN ONLY AS THE CARD'S PROP — a mutation
    // run proved counting mounts alone lets a plain duplicate render ride
    // beside a dead ceremonial one. Every occurrence of the plaintext must be
    // the prop form, and there must be exactly the two of them in that desk…
    expect([...desk.matchAll(/nouveau\.code/g)].length).toBe(2);
    expect(desk).toContain('code={nouveau.code}');
    expect(desk).toContain('code={p.recupUi.nouveau.code}');
    expect([...desk.matchAll(/selectable>\{code\}<\/Text>/g)].length).toBe(1);
    expect(desk).not.toContain('{false &&');
    // …and exactly ONE in the supplier desk, inside its one card.
    const fournisseurs = readFileSync(join(import.meta.dirname, '..', 'src/operations/fournisseurs.tsx'), 'utf8');
    expect([...fournisseurs.matchAll(/ui\.nouveau\.code/g)].length).toBe(1);
    expect(fournisseurs).toContain('selectable>{p.ui.nouveau.code}</Text>');
    // …and no branch is switched off instead of deleted
    expect(source).not.toContain('{false &&');
    expect(fournisseurs).not.toContain('{false &&');
  });
});

/**
 * ═══ CODE-REVU — a network hiccup NEVER wears the « code antérieur » sentence ═══
 *
 * The verifier's one blocker on this slice: on two desks, an unreachable
 * Worker settled into the same echec as `code_anterieur`, whose on-screen
 * remedy — « give a new code » — destroys the working code the person already
 * holds. The three settle functions must keep the two roads apart for ever:
 * `anterieur:` is the honest cannot-show-again refusal; the network
 * fall-through keeps the act's own retryable echec.
 */
describe('CODE-REVU — the reveal settle splits the honest refusal from the network failure, on every desk', () => {
  it('supplier desk: code_anterieur → anterieur:, unreachable → reveal:, no_code → silent refresh', () => {
    expect(revealSettled('s1', { ok: false, reason: 'code_anterieur' })).toEqual({
      ui: { busy: null, nouveau: null, echec: 'anterieur:s1' }, then: 'none',
    });
    expect(revealSettled('s1', { ok: false, reason: 'unreachable' })).toEqual({
      ui: { busy: null, nouveau: null, echec: 'reveal:s1' }, then: 'none',
    });
    expect(revealSettled('s1', { ok: false, reason: 'no_code' })).toEqual({ ui: CODES_IDLE, then: 'refresh' });
  });

  it('admission desk: spent/pre-ruling/stale → anterieur: + refresh; unreachable keeps the retryable voir:', () => {
    for (const reason of ['no_code', 'code_anterieur', 'not_found'] as const) {
      expect(compteVoirSettled('a1', { ok: false, reason }), reason).toEqual({
        ui: { busy: null, nouveau: null, echec: 'anterieur:a1' }, then: 'refresh',
      });
    }
    expect(compteVoirSettled('a1', { ok: false, reason: 'unreachable' })).toEqual({
      ui: { busy: null, nouveau: null, echec: 'voir:a1' }, then: 'none',
    });
  });

  it('the screens render the two sentences from DIFFERENT keys — the false instruction cannot come back by render', () => {
    const source = readFileSync(join(import.meta.dirname, '..', 'src/operations/screen.tsx'), 'utf8');
    // BOUTIK-R2 phase 4a: the supplier desk is drawn by its own file.
    const fournisseurs = readFileSync(join(import.meta.dirname, '..', 'src/operations/fournisseurs.tsx'), 'utf8');
    // Each desk's network echec names its retry sentence…
    expect(fournisseurs).toContain("ui.echec === `reveal:${id}`");
    expect(fournisseurs).toContain("t('operations.code_voir_echec')");
    // BOUTIK-R2 phase 4b: the reseller desk is drawn by its own file too.
    expect(source).not.toContain('comptes.voir_echec');
    const desk = revendeusesSource();
    expect(desk).toContain("{ui.echec === `voir:${id}` && <Text style={ALERTE}>{t('comptes.voir_echec')}</Text>}");
    // …and each desk's anterieur echec renders its own honest sentence.
    expect(fournisseurs).toContain("ui.echec === `anterieur:${id}`");
    expect(desk).toContain("{ui.echec === `anterieur:${id}` && <Meta>{t('comptes.code_anterieur')}</Meta>}");
  });
});
