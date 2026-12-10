import { setTimeout as sleep } from 'node:timers/promises';
import { PlatformEventSchema, ReadinessMessageV1Schema, type PlatformEvent } from '@platform/contracts';
import {
  DOMAIN_PAYLOAD_SCHEMAS,
  MockTimeoutError,
  type DeliveredEvent,
  type EmissionControls,
  type EmissionResult,
  type MockAdapter,
  type ProjectionRead,
  type TransitionAttempt,
} from '@platform/certification';

/**
 * SÉRA PICKUP-CONSUMER MOCK (WO-1.4 §8) — the counterparty that consumes
 * Boutik+ readiness signals and turns them into pickup activity. Implements
 * the pinned MockAdapter for the 'readiness' domain so the shared §3
 * certification suite scores it 8/8 (Contract §3: a mock is not trustworthy
 * until it misbehaves like the real service). NODE TOOLING ONLY: lives
 * outside src/, imported by tests and the certify script — never by the app
 * runtime graph (ban-test enforced).
 */

const AT = '2026-07-10T09:00:00.000Z';

/**
 * Séra's own bound, copied from its readiness door so the stand-in refuses
 * what that door refuses: a fact dated more than 5 minutes ahead of Séra's
 * clock is answered 422 `as_of_in_future`
 * (sera/services/logistics-service/worker/logistics-do.ts, `AS_OF_MAX_AHEAD_MS`).
 */
const AS_OF_MAX_AHEAD_MS = 5 * 60_000;

/** One answer of Séra's `POST /intake/readiness`, status and body. */
export type ReadinessDoorAnswer = { status: number; body: Record<string, unknown> };

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isIso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const malformed = (field?: string): ReadinessDoorAnswer => ({
  status: 400,
  body: field === undefined ? { ok: false, reason: 'malformed' } : { ok: false, reason: 'malformed', field },
});

/**
 * MESSAGES-PARTAGES — three canon readiness facts (`ReadinessMessageV1`), one
 * per order, the drawing Boutik+ really sends. Acceptance and the challenge
 * never ride this wire, and no `supplierRef` here, as the canon reference.
 */
function readinessSequence(seed: string) {
  const payload = (n: number) => ({ orderId: `order_${seed}_${n}`, ready: true as const, asOf: AT });
  // The event name is the harness's label, not what travels: the fact goes to Séra unwrapped.
  return [1, 2, 3].map((n) => ({ name: 'fulfillment.ready.v1' as const, payload: payload(n) }));
}

export class SeraPickupConsumerMock implements MockAdapter {
  readonly domain = 'readiness' as const;
  // Typed by name: the supplier app's typecheck reads this file and cannot name zod's inner types.
  readonly producerSchema: typeof DOMAIN_PAYLOAD_SCHEMAS.readiness = DOMAIN_PAYLOAD_SCHEMAS.readiness;

  /** Per order, the `asOf` of the newest fact applied. */
  private readonly readyOrders = new Map<string, string>();

  async emit(seed: string, controls: EmissionControls): Promise<EmissionResult> {
    if (controls.timeout) {
      await sleep(1);
      throw new MockTimeoutError(`sera-pickup-consumer: simulated timeout for seed ${seed}`);
    }
    let events: PlatformEvent[] = readinessSequence(seed).map((entry, index) =>
      PlatformEventSchema.parse({
        name: entry.name,
        envelope: {
          command_id: `cmd_readiness_${seed}_${index + 1}`,
          correlation_id: `corr_${seed}`,
          aggregateVersion: index + 1,
          actor: 'mock:sera-pickup-consumer',
          serverTime: new Date().toISOString(),
          version: 'v1',
        },
        payload: entry.payload,
      }),
    );
    if (controls.duplicate) {
      // at-least-once redelivery: same command_id delivered twice.
      events = [...events.slice(0, 2), events[1]!, ...events.slice(2)];
    }
    if (controls.outOfOrder) {
      events = [...events.slice(0, -2), events.at(-1)!, events.at(-2)!];
    }
    if (controls.delayMs !== undefined && controls.delayMs > 0) {
      await sleep(controls.delayMs);
    }
    if (controls.partialFailure) {
      const delivered: DeliveredEvent[] = [{ event: events[0]!, deliveredAt: Date.now() }];
      return { delivered, failure: { afterCount: 1, reason: 'sera-pickup-consumer: mid-sequence failure' } };
    }
    return { delivered: events.map((event) => ({ event, deliveredAt: Date.now() })) };
  }

  async readProjection(seed: string, options: { stale: boolean }): Promise<ProjectionRead> {
    if (options.stale) {
      // A genuinely stale read: older version, older asOf, denies readiness.
      return { version: 1, asOf: '2026-07-09T00:00:00.000Z', value: { orderId: `order_${seed}`, ready: false, stale: true } };
    }
    return { version: 2, asOf: new Date().toISOString(), value: { orderId: `order_${seed}`, ready: true } };
  }

  attemptInvalidTransition(): TransitionAttempt {
    return {
      from: 'picked_up',
      to: 'ready',
      accepted: false,
      reason: 'a picked-up package never returns to ready — custody governs from pickup (SE-I05)',
    };
  }

  /**
   * Consumer side, read the way Séra's readiness door reads it
   * (`POST /intake/readiness`): the bare canon message, never an envelope.
   * The same checks in the same order — a body that is not a message, then
   * the canon shape (refused on its first wrong field), then a date too far
   * ahead — and the same ordering law: an older fact never wins, the same
   * fact again is applied again. Séra's closed-order record is not modelled.
   */
  consumePickupSignal(raw: unknown): ReadinessDoorAnswer {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return malformed();
    const body = raw as Record<string, unknown>;
    if (
      !isStr(body['orderId']) ||
      typeof body['ready'] !== 'boolean' ||
      !isIso(body['asOf']) ||
      (body['stale'] !== undefined && typeof body['stale'] !== 'boolean') ||
      (body['supplierRef'] !== undefined && !isStr(body['supplierRef']))
    ) {
      return malformed();
    }
    const parsed = ReadinessMessageV1Schema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0]!;
      const field = first.code === 'unrecognized_keys' ? first.keys[0] : first.path[0];
      return malformed(field === undefined ? undefined : String(field));
    }
    const { orderId, asOf } = parsed.data;
    if (Date.parse(asOf) > Date.now() + AS_OF_MAX_AHEAD_MS) return { status: 422, body: { ok: false, reason: 'as_of_in_future' } };
    const stored = this.readyOrders.get(orderId);
    if (stored !== undefined && Date.parse(asOf) < Date.parse(stored)) {
      return { status: 200, body: { ok: true, orderId, applied: false, reason: 'older_fact_ignored' } };
    }
    this.readyOrders.set(orderId, asOf);
    return { status: 200, body: { ok: true, orderId, applied: true } };
  }

  hasPickupFor(orderId: string): boolean {
    return this.readyOrders.has(orderId);
  }
}
