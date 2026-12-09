import { describe, expect, it } from 'vitest';
import { cheminPage, httpHistoriqueService } from '../src/alertes/historique-service';

/**
 * The history port's reading of one page of Séra's whole alert book: what it
 * asks, with which key, and what it keeps — the seen alerts only, each with
 * when it was seen, and the next page's mark. An answer it cannot read is
 * said as unread, never as « nothing seen ».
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

const OUVERTE = { id: 'ready_package_no_task:o1', scenario: 'ready_package_no_task', orderId: 'o1', since: '2026-12-01T08:00:00.000Z' };
const VUE = { id: 'drop_code_locked:o2', scenario: 'drop_code_locked', orderId: 'o2', since: '2026-12-01T07:00:00.000Z', acknowledgedAt: '2026-12-01T09:05:00.000Z', acknowledgedBy: 'founder' };

describe('the page it asks for', () => {
  it('the first page is the whole book; the next carries Séra’s mark, escaped for the URL and sent back as given', () => {
    expect(cheminPage(null)).toBe('/ops/alertes?tout=1');
    expect(cheminPage('p+200/=')).toBe('/ops/alertes?tout=1&suite=p%2B200%2F%3D');
    expect(new URL(`http://x${cheminPage('a&b=c d')}`).searchParams.get('suite')).toBe('a&b=c d');
  });

  it('on his Séra key in the Authorization header, at the base without its trailing slash, by GET', async () => {
    const s = servi(200, { ok: true, alertes: [] });
    await httpHistoriqueService(BASE, CLE, s.fetch).lirePage('m1');
    expect(s.asks).toEqual([{ url: 'http://sera.test/ops/alertes?tout=1&suite=m1', auth: `Bearer ${CLE}`, method: 'GET' }]);
  });
});

describe('what it keeps of a page', () => {
  it('the seen alerts only, in Séra’s order, each with when it was seen; the next mark when Séra names one', async () => {
    const s = servi(200, { ok: true, alertes: [OUVERTE, VUE, { ...VUE, id: 'drop_code_locked:o3', orderId: 'o3' }], suite: 'm2' });
    const r = await httpHistoriqueService(BASE, CLE, s.fetch).lirePage(null);
    expect(r).toEqual({
      kind: 'ok',
      vues: [
        { id: 'drop_code_locked:o2', scenario: 'drop_code_locked', orderId: 'o2', orderIds: null, depuis: '2026-12-01T07:00:00.000Z', detail: null, vueA: '2026-12-01T09:05:00.000Z' },
        { id: 'drop_code_locked:o3', scenario: 'drop_code_locked', orderId: 'o3', orderIds: null, depuis: '2026-12-01T07:00:00.000Z', detail: null, vueA: '2026-12-01T09:05:00.000Z' },
      ],
      suite: 'm2',
      entreesIllisibles: false,
    });
  });

  it('an open line carrying an empty « seen » (null) is still open, never unread', async () => {
    const s = servi(200, { ok: true, alertes: [{ ...OUVERTE, acknowledgedAt: null }] });
    expect(await httpHistoriqueService(BASE, CLE, s.fetch).lirePage(null)).toEqual({ kind: 'ok', vues: [], suite: null, entreesIllisibles: false });
  });

  it('the last page: no mark, absent or null', async () => {
    for (const fin of [{}, { suite: null }]) {
      const s = servi(200, { ok: true, alertes: [VUE], ...fin });
      const r = await httpHistoriqueService(BASE, CLE, s.fetch).lirePage(null);
      expect(r.kind === 'ok' && r.suite).toBeNull();
    }
  });

  it('a seen entry it cannot read — an unknown problem, a time that is not one, not an entry at all — is said as unread, beside the ones it read', async () => {
    const s = servi(200, { ok: true, alertes: [VUE, { ...VUE, id: 'x:1', scenario: 'un_probleme_nouveau' }, { ...VUE, id: 'y:1', acknowledgedAt: '' }, 'pas-une-alerte'] });
    const r = await httpHistoriqueService(BASE, CLE, s.fetch).lirePage(null);
    expect(r.kind === 'ok' && { n: r.vues.length, illisibles: r.entreesIllisibles }).toEqual({ n: 1, illisibles: true });
  });

  it('a mark it cannot read, or no list at all, makes the page unread — a history cut short never looks like its end', async () => {
    for (const corps of [{ ok: true, alertes: [VUE], suite: 7 }, { ok: true, alertes: [VUE], suite: '  ' }, { ok: true }, null]) {
      const s = servi(200, corps);
      expect(await httpHistoriqueService(BASE, CLE, s.fetch).lirePage(null)).toEqual({ kind: 'refused', reason: 'unreadable' });
    }
  });
});

describe('when Séra does not give a page', () => {
  it('a refused key is a refused key; a refusal keeps Séra’s word; no answer is unreachable', async () => {
    expect(await httpHistoriqueService(BASE, CLE, servi(401, { error: 'unauthorized' }).fetch).lirePage(null)).toEqual({ kind: 'bad_key' });
    expect(await httpHistoriqueService(BASE, CLE, servi(400, { ok: false, reason: 'malformed' }).fetch).lirePage('m')).toEqual({ kind: 'refused', reason: 'malformed' });
    const coupe = async (): Promise<Response> => { throw new TypeError('Failed to fetch'); };
    expect(await httpHistoriqueService(BASE, CLE, coupe).lirePage(null)).toEqual({ kind: 'unreachable' });
  });
});
