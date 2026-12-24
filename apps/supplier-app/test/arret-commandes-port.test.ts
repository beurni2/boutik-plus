import { afterEach, describe, expect, it, vi } from 'vitest';
import { DISPATCH_TIMEOUT_MS, resolveComptesService } from '../src/operations/dispatch-service';

/**
 * ARRET-COMMANDES-CONSOLE-1 — the port behind « Arrêter les commandes »:
 * the founder asks Shop+ whether new orders are stopped, and stops them or lets
 * them start again. Shop+ decides; this client only asks and reads the answer.
 *
 * Only `globalThis.fetch` is stood in. Its answers are Shop+'s door
 * `/checkout/arret` as it answers them, body for body, and nothing else —
 * CERTIFIED against shop-plus services/storefront-service at 7555ddc
 * (worker/index.ts « THE STOP BUTTON FOR NEW ORDERS », `/entry/arret` in
 * worker/checkout-do.ts), and walked on the real Worker in
 * rendu-arret-commandes.e2e.test.tsx:
 *   · 200 {ok:true, stopped, byButton, byCommandLine, since} — to a read and to
 *     a press alike; `since` is null while the button was never pressed;
 *   · 400 {ok:false, reason:'malformed'} · 401 {error:'unauthorized'}
 *   · 503 {ok:false, reason:'arret_unavailable'} — it does not know.
 * What it cannot read is « no answer »: never « nothing is stopped ».
 */

const SHOP = 'EXPO_PUBLIC_SHOP_CHECKOUT_BASE';
const LE = '2026-12-24T15:42:10.000Z';

function stubFetch(reply: () => Promise<Response>) {
  const spy = vi.fn((_url: string, _init?: RequestInit) => reply());
  vi.stubGlobal('fetch', spy);
  return spy;
}
const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
const etat = (byButton: boolean, byCommandLine: boolean, since: string | null) =>
  ({ ok: true, stopped: byButton || byCommandLine, byButton, byCommandLine, since });
const INCONNU = { ok: false, reason: 'unreachable' };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Arrêter les commandes — the port asks Shop+ with key C, and never takes silence for « open »', () => {
  it('a read is a GET that carries the key and nothing else; a press is a POST of EXACTLY {stopped}', async () => {
    vi.stubEnv(SHOP, 'https://shop.example/');
    const spy = stubFetch(json(200, etat(false, false, null)));
    const port = resolveComptesService()!;
    await port.arretCommandes('cle-c');
    await port.arretCommandes('cle-c', true);
    await port.arretCommandes('cle-c', false);
    expect(spy.mock.calls.map(([url]) => url)).toEqual(Array(3).fill('https://shop.example/checkout/arret')); // trailing slash trimmed
    expect(spy.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET', 'POST', 'POST']);
    expect(spy.mock.calls.map(([, init]) => init?.body)).toEqual([undefined, '{"stopped":true}', '{"stopped":false}']);
    for (const [, init] of spy.mock.calls) {
      expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer cle-c');
    }
  });

  it('it says which stop holds the orders, and since when his own does', async () => {
    vi.stubEnv(SHOP, 'https://shop.example');
    const port = resolveComptesService()!;
    for (const [reponse, attendu] of [
      [etat(false, false, null), { ok: true, depuis: null, reglage: false }],
      // Pressed once, then lifted: that time is when he lifted it, not a stop.
      [etat(false, false, LE), { ok: true, depuis: null, reglage: false }],
      [etat(true, false, LE), { ok: true, depuis: LE, reglage: false }],
      [etat(false, true, null), { ok: true, depuis: null, reglage: true }],
      [etat(true, true, LE), { ok: true, depuis: LE, reglage: true }],
    ] as const) {
      stubFetch(json(200, reponse));
      expect(await port.arretCommandes('k')).toEqual(attendu);
      expect(await port.arretCommandes('k', true)).toEqual(attendu);
    }
  });

  it('a refused key is said as one; every other answer is « no answer », to a read and to a press', async () => {
    vi.stubEnv(SHOP, 'https://shop.example');
    const port = resolveComptesService()!;
    stubFetch(json(401, { error: 'unauthorized' }));
    expect(await port.arretCommandes('k')).toEqual({ ok: false, reason: 'bad_key' });
    expect(await port.arretCommandes('k', true)).toEqual({ ok: false, reason: 'bad_key' });
    for (const reply of [
      json(503, { ok: false, reason: 'arret_unavailable' }),
      json(400, { ok: false, reason: 'malformed' }),
      json(404, { service: 'storefront-service', status: 'not_found' }),
      json(500, etat(false, false, null)),
      async () => new Response('pas du json', { status: 200 }),
      json(200, null),
      json(200, { ok: true }),
      json(200, { ...etat(false, false, null), ok: false }),
      // One of the two stops not named: « open » would be a guess.
      json(200, { ...etat(false, false, null), byButton: undefined }),
      json(200, { ...etat(true, false, LE), byCommandLine: undefined }),
      // Buyers are refused for a reason this console has no word for: it must not say « open ».
      json(200, { ...etat(false, false, null), stopped: true }),
      json(200, { ...etat(true, false, LE), stopped: false }),
      // His stop with no day: « arrêtées » needs its hour.
      json(200, etat(true, false, null)),
      json(200, etat(true, false, 'hier')),
      () => Promise.reject(new Error('down')),
    ]) {
      stubFetch(reply);
      expect(await port.arretCommandes('k')).toEqual(INCONNU);
      expect(await port.arretCommandes('k', false)).toEqual(INCONNU);
    }
  });

  it('a call that hangs is ended, so the page can never wait forever', async () => {
    vi.stubEnv(SHOP, 'https://shop.example');
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', (_url: string, init?: RequestInit) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new Error('aborted')));
        }));
      const attente = resolveComptesService()!.arretCommandes('cle-c', true);
      await vi.advanceTimersByTimeAsync(DISPATCH_TIMEOUT_MS + 50);
      expect(await attente).toEqual(INCONNU);
    } finally {
      vi.useRealTimers();
    }
  });
});
