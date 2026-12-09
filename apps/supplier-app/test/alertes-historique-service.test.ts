import { describe, expect, it } from 'vitest';
import { cheminPage, httpHistoriqueService, plusRecentesDAbord, type AlerteVue } from '../src/alertes/historique-service';

/**
 * The history port's reading of one page of Séra's whole alert book: what it
 * asks, with which key, and what it keeps — the seen alerts only, each with
 * when it was seen, and the next page's mark. An answer it cannot read is
 * said as unread, never as « nothing seen »; an answer with no `suite` comes
 * from a Séra that ignores the whole-book read, and is unread too. The order
 * the desk shows — newest seen first — is made here, never taken from Séra.
 */

const BASE = 'http://sera.test/';
const CLE = 'cle-sera-du-fondateur';

function servi(status: number, corps: unknown): { fetch: (i: string, init?: RequestInit) => Promise<Response>; asks: { url: string; auth: string | null; method: string }[] } {
  const asks: { url: string; auth: string | null; method: string }[] = [];
  return {
    asks,
    fetch: async (url, init) => {
      asks.push({ url, auth: new Headers(init?.headers).get('Authorization'), method: init?.method ?? 'GET' });
      return Response.json(corps, { status });
    },
  };
}

const OUVERTE = { id: 'pickup_check_locked:o1', scenario: 'pickup_check_locked', orderId: 'o1', since: '2026-12-01T08:00:00.000Z' };
const VUE = { id: 'drop_code_locked:o2', scenario: 'drop_code_locked', orderId: 'o2', since: '2026-12-01T07:00:00.000Z', acknowledgedAt: '2026-12-01T09:05:00.000Z', acknowledgedBy: 'founder' };

describe('the page it asks for', () => {
  it('the first page is the whole book; the next carries Séra’s mark as « apres », escaped for the URL and sent back as given', () => {
    expect(cheminPage(null)).toBe('/ops/alertes?tout=1');
    expect(cheminPage('alerte:v1:drop_code_locked:o2')).toBe('/ops/alertes?tout=1&apres=alerte%3Av1%3Adrop_code_locked%3Ao2');
    const lu = new URL(`http://x${cheminPage('a&b=c d+/')}`).searchParams;
    expect([lu.get('tout'), lu.get('apres'), lu.has('suite')]).toEqual(['1', 'a&b=c d+/', false]);
  });

  it('on his Séra key in the Authorization header, at the base without its trailing slash, by GET', async () => {
    const s = servi(200, { ok: true, alertes: [], suite: null });
    await httpHistoriqueService(BASE, CLE, s.fetch).lirePage('m1');
    expect(s.asks).toEqual([{ url: 'http://sera.test/ops/alertes?tout=1&apres=m1', auth: `Bearer ${CLE}`, method: 'GET' }]);
  });
});

describe('what it keeps of a page', () => {
  it('the seen alerts only, as the page holds them, each with when it was seen; the next mark when Séra names one', async () => {
    const s = servi(200, { ok: true, alertes: [OUVERTE, VUE, { ...VUE, id: 'drop_code_locked:o3', orderId: 'o3' }], suite: 'alerte:v1:drop_code_locked:o3' });
    const r = await httpHistoriqueService(BASE, CLE, s.fetch).lirePage(null);
    expect(r).toEqual({
      kind: 'ok',
      vues: [
        { id: 'drop_code_locked:o2', scenario: 'drop_code_locked', orderId: 'o2', orderIds: null, depuis: '2026-12-01T07:00:00.000Z', detail: null, vueA: '2026-12-01T09:05:00.000Z' },
        { id: 'drop_code_locked:o3', scenario: 'drop_code_locked', orderId: 'o3', orderIds: null, depuis: '2026-12-01T07:00:00.000Z', detail: null, vueA: '2026-12-01T09:05:00.000Z' },
      ],
      suite: 'alerte:v1:drop_code_locked:o3',
      entreesIllisibles: false,
    });
  });

  it('the last page says `suite: null`', async () => {
    const r = await httpHistoriqueService(BASE, CLE, servi(200, { ok: true, alertes: [VUE], suite: null }).fetch).lirePage('m');
    expect(r.kind === 'ok' && { n: r.vues.length, suite: r.suite }).toEqual({ n: 1, suite: null });
  });

  it('an answer with no `suite` is an older Séra answering its open list: unread, never the end of the book', async () => {
    const r = await httpHistoriqueService(BASE, CLE, servi(200, { ok: true, alertes: [OUVERTE] }).fetch).lirePage(null);
    expect(r).toEqual({ kind: 'refused', reason: 'unreadable' });
  });

  it('a seen entry it cannot read — an unknown problem, a time that is not one, an empty « seen », not an entry at all — is said as unread, beside the ones it read', async () => {
    const s = servi(200, {
      ok: true,
      alertes: [VUE, { ...VUE, id: 'x:1', scenario: 'un_probleme_nouveau' }, { ...VUE, id: 'y:1', acknowledgedAt: '' }, { ...VUE, id: 'z:1', acknowledgedAt: null }, 'pas-une-alerte'],
      suite: null,
    });
    const r = await httpHistoriqueService(BASE, CLE, s.fetch).lirePage(null);
    expect(r.kind === 'ok' && { n: r.vues.length, illisibles: r.entreesIllisibles }).toEqual({ n: 1, illisibles: true });
  });

  it('a mark it cannot read, or no list at all, makes the page unread — a history cut short never looks like its end', async () => {
    for (const corps of [{ ok: true, alertes: [VUE], suite: 7 }, { ok: true, alertes: [VUE], suite: '' }, { ok: true, suite: null }, null]) {
      expect(await httpHistoriqueService(BASE, CLE, servi(200, corps).fetch).lirePage(null)).toEqual({ kind: 'refused', reason: 'unreadable' });
    }
  });
});

describe('the order the desk shows', () => {
  const v = (id: string, vueA: string): AlerteVue => ({ id, scenario: 'drop_code_locked', orderId: id, orderIds: null, depuis: '', detail: null, vueA });

  it('newest seen first, whatever order the pages came in; two seen at the same moment by id', () => {
    const lues = [v('b', '2026-11-02T08:00:00.000Z'), v('d', '2026-11-20T08:00:00.000Z'), v('c', '2026-11-20T08:00:00.000Z'), v('a', '2026-11-25T10:00:00Z')];
    expect(plusRecentesDAbord(lues).map((x) => x.id)).toEqual(['a', 'c', 'd', 'b']);
    expect(lues.map((x) => x.id), 'what was read is left as read').toEqual(['b', 'd', 'c', 'a']);
  });
});

describe('when Séra does not give a page', () => {
  it('a refused key is a refused key; a refusal keeps Séra’s word; no answer is unreachable', async () => {
    expect(await httpHistoriqueService(BASE, CLE, servi(401, { error: 'unauthorized' }).fetch).lirePage(null)).toEqual({ kind: 'bad_key' });
    expect(await httpHistoriqueService(BASE, CLE, servi(400, { ok: false, reason: 'malformed', field: 'apres' }).fetch).lirePage('m')).toEqual({ kind: 'refused', reason: 'malformed' });
    const coupe = async (): Promise<Response> => { throw new TypeError('Failed to fetch'); };
    expect(await httpHistoriqueService(BASE, CLE, coupe).lirePage(null)).toEqual({ kind: 'unreachable' });
  });
});
