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

  it('consumer law: only a canon readiness fact opens a pickup — one per order, a redelivery absorbed, anything else refused closed', async () => {
    const mock = new SeraPickupConsumerMock();
    const { delivered } = await mock.emit('t1', {});
    const facts = delivered.map((d) => d.event);
    expect(facts).toHaveLength(3);
    for (const [i, fact] of facts.entries()) {
      expect(mock.consumePickupSignal(fact), `fact ${i + 1}`).toEqual({ accepted: true, duplicate: false });
    }
    for (const n of [1, 2, 3]) expect(mock.hasPickupFor(`order_t1_${n}`), `order_t1_${n}`).toBe(true);
    // The at-least-once wire: the same command delivered again opens nothing new.
    expect(mock.consumePickupSignal(facts[0]!)).toEqual({ accepted: true, duplicate: true });

    const fresh = new SeraPickupConsumerMock();
    // Readiness is never taken back on this wire: `ready: false` is no readiness fact.
    const unready = { ...facts[0]!, payload: { ...facts[0]!.payload, ready: false } };
    expect(fresh.consumePickupSignal(unready)).toEqual({ accepted: false, reason: 'payload_not_contract_shaped' });
    const drifted = { ...facts[0]!, payload: { ...facts[0]!.payload, buyerDropCode: '4242' } };
    expect(fresh.consumePickupSignal(drifted)).toEqual({ accepted: false, reason: 'payload_not_contract_shaped' });
    const otherName = { ...facts[0]!, name: 'fulfillment.accepted.v1' };
    expect(fresh.consumePickupSignal(otherName)).toEqual({ accepted: false, reason: 'not_a_readiness_signal' });
    expect(fresh.hasPickupFor('order_t1_1')).toBe(false);
  });
});
