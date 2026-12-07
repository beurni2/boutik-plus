import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENREGISTREMENTS, refusDuSubstitut } from '@platform/recorded-answers';
import { httpCoursiersService } from '../src/coursiers/service';
import { resolveOperationsService } from '../src/operations/service';

/**
 * « Le coursier ne revient pas » — the two wires, pinned.
 *
 * Séra's half: every answer the spy gives is first certified against the
 * forms Séra's own suite recorded for `POST /ops/course/coursier-absent`, so
 * the port is read against what the real door says and nothing kinder.
 *
 * The book's half: the answers are the ones the book's door gives on real
 * workerd (`services/offer-service/test/coursier-absent.e2e.test.ts`), and
 * the 401 is the shared `unauthorized()` body.
 */

const PORTES_SERA = ENREGISTREMENTS.filter((p) => p.producteur === 'sera');
const ABSENT = '/ops/course/coursier-absent';

function certifie(status: number, json: Record<string, unknown>): { status: number; json: Record<string, unknown> } {
  expect(refusDuSubstitut(PORTES_SERA, 'POST', ABSENT, status, json), `${status} ${JSON.stringify(json)}`).toBeNull();
  return { status, json };
}

function espion(reponse: { status: number; json: Record<string, unknown> }) {
  return vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify(reponse.json), { status: reponse.status, headers: { 'Content-Type': 'application/json' } }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env['EXPO_PUBLIC_OFFER_BASE'];
});

describe('Séra\'s half — exactly what its door takes, read the way it answers', () => {
  it('POSTs the door with the Séra Bearer and a body of {command_id, orderId}, and reads the articles it annulled', async () => {
    const spy = espion(certifie(200, { ok: true, status: 'annule', orderIds: ['ord-1', 'ord-2'] }));
    const port = httpCoursiersService('https://sera.example/', 'cle-sera', spy as never);
    const answer = await port.coursierAbsent('ord-1', 'cmd-abs-1');
    expect(answer).toEqual({ kind: 'ok', value: { orderIds: ['ord-1', 'ord-2'] } });
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe(`https://sera.example${ABSENT}`);
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer cle-sera');
    expect(JSON.parse(String(init?.body))).toEqual({ command_id: 'cmd-abs-1', orderId: 'ord-1' });
  });

  it('Séra\'s duplicate (the same command id again) is the same yes', async () => {
    const spy = espion(certifie(200, { ok: true, status: 'annule', orderIds: ['ord-1'], duplicate: true }));
    const answer = await httpCoursiersService('https://sera.example', 'k', spy as never).coursierAbsent('ord-1', 'cmd');
    expect(answer).toEqual({ kind: 'ok', value: { orderIds: ['ord-1'] } });
  });

  it('each recorded refusal reaches the screen by its name; the 401 is the key door', async () => {
    const cas: [number, Record<string, unknown>, unknown][] = [
      [401, { error: 'unauthorized' }, { kind: 'bad_key' }],
      [409, { ok: false, reason: 'pickup_not_verified' }, { kind: 'refused', reason: 'pickup_not_verified' }],
      [409, { ok: false, reason: 'custody_begun', orderIds: ['ord-1'] }, { kind: 'refused', reason: 'custody_begun' }],
      [503, { ok: false, reason: 'custody_unreachable' }, { kind: 'refused', reason: 'custody_unreachable' }],
      [503, { ok: false, reason: 'custody_unverifiable' }, { kind: 'refused', reason: 'custody_unverifiable' }],
      [503, { ok: false, reason: 'custody_non_relie' }, { kind: 'refused', reason: 'custody_non_relie' }],
      [400, { ok: false, reason: 'malformed' }, { kind: 'refused', reason: 'malformed' }],
    ];
    for (const [status, json, attendu] of cas) {
      const spy = espion(certifie(status, json));
      expect(await httpCoursiersService('https://sera.example', 'k', spy as never).coursierAbsent('ord-1', 'cmd'), `${status}`).toEqual(attendu);
    }
  });

  it('no answer at all is « unreachable », never a refusal', async () => {
    const spy = vi.fn(async () => {
      throw new TypeError('network');
    });
    expect(await httpCoursiersService('https://sera.example', 'k', spy as never).coursierAbsent('ord-1', 'cmd')).toEqual({ kind: 'unreachable' });
  });
});

describe('the book\'s half — his own door, his console key, the order alone', () => {
  it('POSTs /fulfillment/order/coursier-absent with HIS Bearer and a body of {orderId} only', async () => {
    process.env['EXPO_PUBLIC_OFFER_BASE'] = 'https://offer.example/';
    const spy = espion({ status: 200, json: { ok: true, orderIds: ['ord-1'] } });
    vi.stubGlobal('fetch', spy);
    const answer = await resolveOperationsService()!.annulerRemise('cle-ops', 'ord-1');
    expect(answer).toEqual({ ok: true, orderIds: ['ord-1'] });
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('https://offer.example/fulfillment/order/coursier-absent');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer cle-ops');
    expect(JSON.parse(String(init?.body))).toEqual({ orderId: 'ord-1' });
  });

  it('nothing left to clear (a repeat) is still a yes', async () => {
    process.env['EXPO_PUBLIC_OFFER_BASE'] = 'https://offer.example';
    vi.stubGlobal('fetch', espion({ status: 200, json: { ok: true, orderIds: [] } }));
    expect(await resolveOperationsService()!.annulerRemise('k', 'ord-1')).toEqual({ ok: true, orderIds: [] });
  });

  it('a refused key is the key door; the book\'s three named refusals reach the card by their names', async () => {
    process.env['EXPO_PUBLIC_OFFER_BASE'] = 'https://offer.example';
    vi.stubGlobal('fetch', espion({ status: 401, json: { error: 'unauthorized' } }));
    expect(await resolveOperationsService()!.annulerRemise('k', 'ord-1')).toEqual({ ok: false, reason: 'bad_key' });
    for (const [status, json] of [
      [409, { ok: false, reason: 'past_stall' }],
      [409, { ok: false, reason: 'commande_finie' }],
      [404, { ok: false, reason: 'unknown_order' }],
    ] as const) {
      vi.stubGlobal('fetch', espion({ status, json }));
      expect(await resolveOperationsService()!.annulerRemise('k', 'ord-1'), `${status} ${json.reason}`).toEqual({ ok: false, reason: json.reason });
    }
  });

  it('any other refusal or silence is « not cleared », for the card to offer again', async () => {
    process.env['EXPO_PUBLIC_OFFER_BASE'] = 'https://offer.example';
    for (const [status, json] of [
      [503, {}],
      [503, { ok: false, reason: 'past_stall' }],
      [409, { ok: false, reason: 'autre_chose' }],
      [409, {}],
      [404, {}],
      [400, { ok: false, reason: 'malformed' }],
    ] as const) {
      vi.stubGlobal('fetch', espion({ status, json }));
      expect(await resolveOperationsService()!.annulerRemise('k', 'ord-1'), `${status} ${JSON.stringify(json)}`).toEqual({ ok: false, reason: 'unreachable' });
    }
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('network');
    }));
    expect(await resolveOperationsService()!.annulerRemise('k', 'ord-1')).toEqual({ ok: false, reason: 'unreachable' });
  });
});
