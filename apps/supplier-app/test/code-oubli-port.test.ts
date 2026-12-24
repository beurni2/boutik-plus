import { afterEach, describe, expect, it, vi } from 'vitest';
import { DISPATCH_TIMEOUT_MS, resolveComptesService } from '../src/operations/dispatch-service';

/**
 * MOT-DE-PASSE-REVENDEUSE-1 — the port behind « Mot de passe oublié »: Shop+
 * makes a one-time code for ONE seller's account, and he gives it by calling
 * the number on that account.
 *
 * Only `globalThis.fetch` is stood in. Its answers are Shop+'s door
 * `/reseller/accounts/recovery-code` as it answers them — CERTIFIED against
 * shop-plus services/storefront-service at 7555ddc (worker/index.ts, the
 * account doors; `/recovery-code` in worker/reseller-accounts-do.ts), and
 * walked on the real Worker in rendu-revendeuses-r2.e2e.test.tsx:
 *   · 200 {ok:true, accountId, code, expiresAt}
 *   · 400 {ok:false, reason:'malformed'} · 401 {error:'unauthorized'}
 *   · 404 {ok:false, reason:'not_found'} · 503 {ok:false, reason:'accounts_unavailable'}
 */

const SHOP = 'EXPO_PUBLIC_SHOP_CHECKOUT_BASE';
const CODE = 'SPM-ABCD-EFGH-IJKL-MNOP';
const fait = { ok: true, accountId: 'rs-0001', code: CODE, expiresAt: '2026-12-25T15:42:10.000Z' };

function stubFetch(reply: () => Promise<Response>) {
  const spy = vi.fn((_url: string, _init?: RequestInit) => reply());
  vi.stubGlobal('fetch', spy);
  return spy;
}
const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Mot de passe oublié — the port asks Shop+ for one account\'s code, with key C', () => {
  it('a POST of EXACTLY {accountId}, and only the code comes back', async () => {
    vi.stubEnv(SHOP, 'https://shop.example/');
    const spy = stubFetch(json(200, fait));
    expect(await resolveComptesService()!.codeOubli('cle-c', 'rs-0001')).toEqual({ ok: true, code: CODE });
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('https://shop.example/reseller/accounts/recovery-code');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe('{"accountId":"rs-0001"}');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer cle-c');
  });

  it('a refused key and an unknown account are said as such; anything else is « no answer », and never a code', async () => {
    vi.stubEnv(SHOP, 'https://shop.example');
    const port = resolveComptesService()!;
    stubFetch(json(401, { error: 'unauthorized' }));
    expect(await port.codeOubli('k', 'rs-0001')).toEqual({ ok: false, reason: 'bad_key' });
    stubFetch(json(404, { ok: false, reason: 'not_found' }));
    expect(await port.codeOubli('k', 'rs-0001')).toEqual({ ok: false, reason: 'not_found' });
    for (const reply of [
      json(503, { ok: false, reason: 'accounts_unavailable' }),
      json(400, { ok: false, reason: 'malformed' }),
      async () => new Response('pas du json', { status: 200 }),
      json(200, null),
      json(200, { ...fait, ok: false }),
      json(200, { ...fait, code: undefined }),
      // A code of somebody else's account, read out to her, would open it.
      json(200, { ...fait, accountId: 'rs-0002' }),
      () => Promise.reject(new Error('down')),
    ]) {
      stubFetch(reply);
      expect(await port.codeOubli('k', 'rs-0001')).toEqual({ ok: false, reason: 'unreachable' });
    }
  });

  it('a call that hangs is ended, so her page can never wait forever', async () => {
    vi.stubEnv(SHOP, 'https://shop.example');
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', (_url: string, init?: RequestInit) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new Error('aborted')));
        }));
      const attente = resolveComptesService()!.codeOubli('cle-c', 'rs-0001');
      await vi.advanceTimersByTimeAsync(DISPATCH_TIMEOUT_MS + 50);
      expect(await attente).toEqual({ ok: false, reason: 'unreachable' });
    } finally {
      vi.useRealTimers();
    }
  });
});
