import { describe, expect, it } from 'vitest';
import { ENREGISTREMENTS, refusDuSubstitut } from '@platform/recorded-answers';
import { SeraPickupConsumerMock } from '../../../services/fulfillment-service/mocks/sera-pickup-consumer-mock';

/**
 * The Séra « prêt » stand-in says only what Séra's readiness door says.
 *
 * Every answer the stand-in gives — the fact applied, an older fact ignored,
 * a message refused as malformed (with and without the field it is refused
 * on), a fact dated too far ahead — is checked against the forms Séra's own
 * suite recorded for `POST /intake/readiness`. The answers are the stand-in's
 * own, driven here, never a list typed beside it.
 *
 * It lives in this app because this app carries the recorded answers; the
 * stand-in stays where its tests are (`services/fulfillment-service/mocks`).
 *
 * ITS BOUND, the same as `rendu.tsx`'s: it proves the stand-in never says
 * what the real door never says (a status, a field, a reason word). It does
 * not prove the stand-in picks the answer the real door would pick for the
 * same message.
 */

const PORTES_SERA = ENREGISTREMENTS.filter((p) => p.producteur === 'sera');
const PORTE = '/intake/readiness';

describe('the Séra « prêt » stand-in — certified against the real door\'s recorded answers', () => {
  it('every answer it gives is a form Séra recorded for its readiness door', () => {
    const substitut = new SeraPickupConsumerMock();
    const fait = { orderId: 'order_cert_1', ready: true, asOf: '2026-07-10T09:00:00.000Z' };
    const reponses = [
      substitut.consumePickupSignal(fait),
      substitut.consumePickupSignal({ ...fait, asOf: '2026-07-10T08:00:00.000Z' }),
      substitut.consumePickupSignal(null),
      substitut.consumePickupSignal({ ...fait, ready: false }),
      substitut.consumePickupSignal({ ...fait, asOf: new Date(Date.now() + 60 * 60_000).toISOString() }),
    ] as { status: number; body: Record<string, unknown> }[];

    // Each form is reached, so none is certified by never being said.
    expect(reponses.map((r) => [r.status, r.body['reason'] ?? null, r.body['field'] ?? null])).toEqual([
      [200, null, null],
      [200, 'older_fact_ignored', null],
      [400, 'malformed', null],
      [400, 'malformed', 'ready'],
      [422, 'as_of_in_future', null],
    ]);
    for (const r of reponses) {
      expect(refusDuSubstitut(PORTES_SERA, 'POST', PORTE, r.status, r.body), `${r.status} ${JSON.stringify(r.body)}`).toBeNull();
    }
  });
});
