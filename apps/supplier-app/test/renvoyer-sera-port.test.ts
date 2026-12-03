import { afterEach, describe, expect, it, vi } from 'vitest';
import { DISPATCH_TIMEOUT_MS, resolveRefusService } from '../src/operations/dispatch-service';

/**
 * RESTAURATION-TRACE-3 — the port behind « Renvoyer à Séra »: the founder asks
 * Shop+ to send one paid order to Séra again (after Séra's file for it was
 * rewound, for one). Shop+ decides; this client only asks and reads the answer.
 *
 * Only `globalThis.fetch` is stood in. Its answers are Shop+'s route
 * `POST /checkout/dispatch/:orderId/resend-sera` as that route answers, body
 * for body, and nothing else — CERTIFIED against shop-plus
 * services/storefront-service at 730c4dc (RESTAURATION-TRACE-2): the door in
 * worker/index.ts (« RENVOYER À SÉRA ») and the order's `/entry/renvoi-sera`
 * in worker/order-do.ts:
 *   · 202 {ok:true, status:'queued'}
 *   · 409 {ok:false, reason:'already_pending'} · {ok:false, reason:'nothing_delivered'}
 *         · {ok:false, reason:'delivery_ended', ending:'colis_perdu'} (the one ending refused by name)
 *   · 404 {ok:false, reason:'not_found'} (an order it does not hold, or an id it cannot read)
 *   · 400 {ok:false, reason:'malformed'} · {ok:false, reason:'unknown_field', field}
 *   · 401 {error:'unauthorized'} — the ops-read refusal of a wrong key C.
 * A second call with the same commandId answers the first one's bytes again.
 * Anything outside that list is an answer this console cannot read, so it is
 * « no answer », with a retry that cannot send the order twice (Shop+ keeps the
 * same commandId once).
 */

const CHECKOUT = 'EXPO_PUBLIC_SHOP_CHECKOUT_BASE';
const COMMANDE = '6f1c2a9e-4b7d-4e15-9a3c-0d8e2b5f7a41';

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

describe('Renvoyer à Séra — the port asks Shop+ once, with key C, and names every answer', () => {
  it('POSTs to /checkout/dispatch/{orderId}/resend-sera on the SHOP base with key C, and a body of EXACTLY {commandId}', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example/');
    const spy = stubFetch(json(202, { ok: true, status: 'queued' }));
    expect(await resolveRefusService()!.renvoyerASera('cle-c', 'ord-7', COMMANDE)).toEqual({ ok: true });
    expect(spy).toHaveBeenCalledOnce();
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe('https://shop.example/checkout/dispatch/ord-7/resend-sera'); // trailing slash trimmed
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer cle-c');
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body).toEqual({ commandId: COMMANDE });
    expect(Object.keys(body)).toEqual(['commandId']);
    // The order travels in the path alone, the key in the header alone.
    expect(String(init?.body)).not.toContain('ord-7');
    expect(String(init?.body)).not.toContain('cle-c');
  });

  it('the orderId is percent-encoded — a slash in an id can never walk out of its path segment', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    const spy = stubFetch(json(202, { ok: true, status: 'queued' }));
    await resolveRefusService()!.renvoyerASera('k', 'ord/../evil', COMMANDE);
    expect(spy.mock.calls[0]![0]).toBe('https://shop.example/checkout/dispatch/ord%2F..%2Fevil/resend-sera');
  });

  it('each answer of the route has its own reading, and none but 202 claims it was sent', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    const port = resolveRefusService()!;
    for (const [reply, attendu] of [
      [json(202, { ok: true, status: 'queued' }), { ok: true }],
      [json(409, { ok: false, reason: 'already_pending' }), { ok: false, reason: 'deja_en_route' }],
      [json(409, { ok: false, reason: 'nothing_delivered' }), { ok: false, reason: 'rien_a_renvoyer' }],
      [json(409, { ok: false, reason: 'delivery_ended', ending: 'colis_perdu' }), { ok: false, reason: 'livraison_finie' }],
      [json(404, { ok: false, reason: 'not_found' }), { ok: false, reason: 'inconnue' }],
      [async () => new Response('no', { status: 401 }), { ok: false, reason: 'bad_key' }],
      [json(401, { error: 'unauthorized' }), { ok: false, reason: 'bad_key' }],
      // The client always sends exactly {commandId}: a 400 is a mismatch it cannot read, never « sent ».
      [json(400, { ok: false, reason: 'malformed' }), { ok: false, reason: 'unreachable' }],
      [json(400, { ok: false, reason: 'unknown_field', field: 'x' }), { ok: false, reason: 'unreachable' }],
    ] as const) {
      stubFetch(reply);
      expect(await port.renvoyerASera('k', 'ord-1', COMMANDE), JSON.stringify(attendu)).toEqual(attendu);
    }
  });

  it('a reason it does not know, a 404 that is not « not_found », a body it cannot read, an outage or a thrown call — « no answer », never sent and never a wrong reading', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    const port = resolveRefusService()!;
    for (const reply of [
      json(409, { ok: false, reason: 'autre_chose' }),
      json(409, { ok: false }),
      json(409, { ok: false, reason: 'delivery_ended', ending: 'autre_fin' }),
      json(409, { ok: false, reason: 'delivery_ended' }),
      async () => new Response('pas du json', { status: 409 }),
      json(404, { service: 'shop-plus', status: 'not_found' }),
      json(404, { ok: false, reason: 'introuvable' }),
      async () => new Response('', { status: 404 }),
      json(200, { ok: true, status: 'queued' }),
      json(503, { ok: false, reason: 'not_found' }),
      async () => new Response('boom', { status: 500 }),
      () => Promise.reject(new Error('down')),
    ]) {
      stubFetch(reply);
      expect(await port.renvoyerASera('k', 'ord-1', COMMANDE)).toEqual({ ok: false, reason: 'unreachable' });
    }
  });

  it('a HANGING call is bounded like the refusal — « Envoi en cours… » can never be forever', async () => {
    vi.stubEnv(CHECKOUT, 'https://shop.example');
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', (_url: string, init?: RequestInit) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new Error('aborted')));
        }));
      const pending = resolveRefusService()!.renvoyerASera('cle-c', 'ord-1', COMMANDE);
      await vi.advanceTimersByTimeAsync(DISPATCH_TIMEOUT_MS + 50);
      expect(await pending).toEqual({ ok: false, reason: 'unreachable' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('unset base resolves to NOTHING — the card shows no button rather than a dead one', () => {
    vi.stubEnv(CHECKOUT, '');
    expect(resolveRefusService()).toBeNull();
  });
});
