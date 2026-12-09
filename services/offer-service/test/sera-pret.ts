import { SeraPickupConsumerMock, type ReadinessDoorAnswer } from '../../fulfillment-service/mocks/sera-pickup-consumer-mock.js';

/**
 * SÉRA'S « PRÊT » DOOR, AS EVERY OFFER TEST ANSWERS IT.
 *
 * The one place a test of this service composes Séra's answer to
 * `POST /intake/readiness`. The answers are the Séra stand-in's, which reads
 * the body the way the real door does and is certified against the forms
 * Séra's own suite recorded (`apps/supplier-app/test/sera-pret-substitut.test.ts`).
 * A test scripts only what the door never decides — an outage (a 5xx with no
 * reason), a held answer, a wrong key or address — and
 * `pret-substitut-partage.test.ts` refuses any other readiness answer written
 * in a test.
 */

/** One door per test file: like Séra, it remembers each order's newest fact. */
export function portePret(): (corps: string) => ReadinessDoorAnswer {
  const substitut = new SeraPickupConsumerMock();
  return (corps) => {
    let lu: unknown = null;
    try {
      lu = JSON.parse(corps);
    } catch {
      // not JSON: the real door reads it as null
    }
    return substitut.consumePickupSignal(lu);
  };
}

/** The door's own refusal of a message it cannot read (400 `malformed`), for a
 *  test that plans that answer for one order. */
export function refusPret(): ReadinessDoorAnswer {
  return new SeraPickupConsumerMock().consumePickupSignal(null);
}
