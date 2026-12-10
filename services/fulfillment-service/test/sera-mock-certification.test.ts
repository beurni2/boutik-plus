import { describe, expect, it } from 'vitest';
import { certifyAdapter, CERTIFICATION_BEHAVIORS, formatScorecard } from '@platform/certification';
import { SeraPickupConsumerMock } from '../mocks/sera-pickup-consumer-mock.js';

describe('Séra pickup-consumer mock — certified by the pinned §3 suite', () => {
  it('scores 8/8 — CERTIFIED (first real consumer of the shared suite)', async () => {
    const card = await certifyAdapter(new SeraPickupConsumerMock());
    console.log(formatScorecard(card)); // the scorecard IS the evidence
    expect(card.certified).toBe(true);
    expect(card.score).toBe(`${CERTIFICATION_BEHAVIORS.length}/${CERTIFICATION_BEHAVIORS.length}`);
    for (const result of card.results) {
      expect(result.passed, `${result.behavior}: ${result.detail}`).toBe(true);
    }
  });

  it('consumer law: reads the bare canon readiness message the way Séra\'s door does — applied, an older fact ignored, anything else refused by name', async () => {
    const mock = new SeraPickupConsumerMock();
    const { delivered } = await mock.emit('t1', {});
    // What travels to Séra is the bare fact, never the harness's envelope.
    const facts = delivered.map((d) => d.event.payload as { orderId: string; ready: true; asOf: string });
    expect(facts).toHaveLength(3);
    for (const [i, fact] of facts.entries()) {
      expect(mock.consumePickupSignal(fact), `fact ${i + 1}`).toEqual({ status: 200, body: { ok: true, orderId: fact.orderId, applied: true } });
    }
    for (const n of [1, 2, 3]) expect(mock.hasPickupFor(`order_t1_${n}`), `order_t1_${n}`).toBe(true);
    // A redelivery of the same fact is applied again: only an OLDER fact is ignored.
    expect(mock.consumePickupSignal(facts[0]!)).toEqual({ status: 200, body: { ok: true, orderId: 'order_t1_1', applied: true } });
    expect(mock.consumePickupSignal({ ...facts[0]!, asOf: '2026-07-10T08:00:00.000Z' })).toEqual({
      status: 200,
      body: { ok: true, orderId: 'order_t1_1', applied: false, reason: 'older_fact_ignored' },
    });

    const fresh = new SeraPickupConsumerMock();
    // The envelope has no orderId of its own: the real door answers it 400, as it does a body that is not a message.
    expect(fresh.consumePickupSignal(delivered[0]!.event)).toEqual({ status: 400, body: { ok: false, reason: 'malformed' } });
    expect(fresh.consumePickupSignal(null)).toEqual({ status: 400, body: { ok: false, reason: 'malformed' } });
    // Readiness is never taken back on this wire, and nothing rides beside the fact: refused on the field.
    expect(fresh.consumePickupSignal({ ...facts[0]!, ready: false })).toEqual({ status: 400, body: { ok: false, reason: 'malformed', field: 'ready' } });
    expect(fresh.consumePickupSignal({ ...facts[0]!, buyerDropCode: '4242' })).toEqual({
      status: 400,
      body: { ok: false, reason: 'malformed', field: 'buyerDropCode' },
    });
    // A fact stamped ahead of Séra's clock would outrank every true one after it: refused by name.
    const ahead = new Date(Date.now() + 60 * 60_000).toISOString();
    expect(fresh.consumePickupSignal({ ...facts[0]!, asOf: ahead })).toEqual({ status: 422, body: { ok: false, reason: 'as_of_in_future' } });
    // Séra's bound is five minutes: six ahead is refused, four ahead is taken.
    const sixAhead = new Date(Date.now() + 6 * 60_000).toISOString();
    expect(fresh.consumePickupSignal({ ...facts[0]!, asOf: sixAhead })).toEqual({ status: 422, body: { ok: false, reason: 'as_of_in_future' } });
    expect(fresh.hasPickupFor('order_t1_1')).toBe(false);
    const fourAhead = new Date(Date.now() + 4 * 60_000).toISOString();
    expect(fresh.consumePickupSignal({ ...facts[0]!, asOf: fourAhead })).toEqual({ status: 200, body: { ok: true, orderId: 'order_t1_1', applied: true } });
  });
});
