import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wire, type Wire } from './rendu';
import { httpCoursiersService } from '../src/coursiers/service';

/**
 * THE FOUR RESCUE ACTS ON THE FOUNDER'S RIDERS DESK — the wires, pinned.
 *
 * Founder choice 12: the acts live on his live Boutik+ console and call Séra's
 * existing doors with his Séra key, through this desk's one Séra port:
 *   · fix the next passage        — POST /ops/reprogrammer   {command_id, orderId, fenetre: {start, end}}
 *   · send a parcel home          — POST /ops/retour/decider {command_id, orderId}
 *   · end a shift with a parcel   — POST /ops/shift/exception {command_id, riderId, nextOwner: {kind, ref}}
 *   · unlock a locked code        — POST /ops/remise/debloquer {command_id, orderId, lock?}
 * The command id is the caller's: minted once per attempt and carried again
 * on a retry of the same act, so Séra's replay answers it as the same act.
 * A 200 that does not name what was done is a refusal (the desk never says
 * an act happened that Séra did not name).
 *
 * Séra's answers are given on the harness's checked path (`wire()` with Séra's
 * base set), so each one is judged against the forms Séra's own suite
 * recorded (canon 3.39.0). Two kinds stay on a direct stand-in on purpose,
 * because no recording can hold them: a lost call (no answer at all), and a
 * 200 that names nothing — a form Séra never gives, kept to prove the port
 * refuses it rather than report an act Séra did not name.
 */

const SERA = 'https://sera.example';

/** Séra answers `json` with `status` at `path`, judged by the recordings; the url each call went to is kept. */
function sera(path: string, status: number, json: Record<string, unknown>): { w: Wire; urls: string[] } {
  const w = wire([(p) => (p === path ? { status, json } : null)]);
  const viaWire = (globalThis as { fetch: (i: string, init?: RequestInit) => Promise<Response> }).fetch;
  const urls: string[] = [];
  (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    urls.push(String(input));
    return viaWire(input, init);
  };
  return { w, urls };
}

/** The port on the fetch in place when it is built. */
const port = () => httpCoursiersService(`${SERA}/`, 'cle-sera');

function appel(s: { w: Wire; urls: string[] }): { url: string; method: string; auth: string | undefined; body: unknown } {
  const c = s.w.calls[0]!;
  return { url: s.urls[0]!, method: c.method, auth: c.headers['authorization'], body: c.body };
}

/** A stand-in no recording judges: only for an answer Séra never gives. */
function espion(status: number, json: Record<string, unknown>) {
  return vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}
const injoignable = vi.fn(async () => {
  throw new TypeError('Failed to fetch');
});
const portSur = (f: unknown) => httpCoursiersService(`${SERA}/`, 'cle-sera', f as never);

beforeEach(() => {
  process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'] = SERA;
});
afterEach(() => {
  delete process.env['EXPO_PUBLIC_SERA_LOGISTICS_BASE'];
  delete (globalThis as { fetch?: unknown }).fetch;
  vi.restoreAllMocks();
});

describe('fix the next passage', () => {
  const fenetre = { start: '2026-12-09T09:00:00.000Z', end: '2026-12-09T11:00:00.000Z' };
  it('POSTs the door with his Séra key and {command_id, orderId, fenetre}; the follow-up task comes home', async () => {
    const s = sera('/ops/reprogrammer', 200, { ok: true, duplicate: false, passage: 2, priorTaskIds: ['task-1'], taskId: 'task-suite-1', fenetre });
    expect(await port().reprogrammer('ord-1', fenetre, 'cmd-reprog-1')).toEqual({ kind: 'ok', value: { taskId: 'task-suite-1' } });
    expect(appel(s)).toEqual({
      url: `${SERA}/ops/reprogrammer`, method: 'POST', auth: 'Bearer cle-sera',
      body: { command_id: 'cmd-reprog-1', orderId: 'ord-1', fenetre },
    });
  });
  it('a 200 that names no follow-up task is a refusal', async () => {
    expect(await portSur(espion(200, { ok: true })).reprogrammer('ord-1', fenetre, 'c')).toEqual({ kind: 'refused', reason: 'reponse_sans_tache' });
  });
  it('a refusal by name, a refused key, and no answer stay three things', async () => {
    sera('/ops/reprogrammer', 409, { ok: false, reason: 'order_not_rescheduled' });
    expect(await port().reprogrammer('ord-1', fenetre, 'c')).toEqual({ kind: 'refused', reason: 'order_not_rescheduled' });
    sera('/ops/reprogrammer', 401, { error: 'unauthorized' });
    expect(await port().reprogrammer('ord-1', fenetre, 'c')).toEqual({ kind: 'bad_key' });
    expect(await portSur(injoignable).reprogrammer('ord-1', fenetre, 'c')).toEqual({ kind: 'unreachable' });
  });
});

describe('send a parcel home', () => {
  const AT = '2026-12-09T10:00:00.000Z';
  const outcome = {
    attempt: { at: AT, number: 1 }, family: 'reschedule', faultClass: 'non_escalating', humanReasonRef: 'reason.honest_absence',
    orderId: 'ord-2', reasonCode: 'honest_absence', taskId: 'task-2',
  };
  it('POSTs {command_id, orderId}; the instant custody decided comes home, and a decision already taken reads the same', async () => {
    const s = sera('/ops/retour/decider', 200, { ok: true, status: 'retour_decide', decideAt: AT, outcome });
    expect(await port().renvoyer('ord-2', 'cmd-renvoi-1')).toEqual({ kind: 'ok', value: { decideAt: AT } });
    expect(appel(s)).toEqual({
      url: `${SERA}/ops/retour/decider`, method: 'POST', auth: 'Bearer cle-sera',
      body: { command_id: 'cmd-renvoi-1', orderId: 'ord-2' },
    });
    sera('/ops/retour/decider', 200, { ok: true, status: 'deja_decide', decideAt: AT });
    expect(await port().renvoyer('ord-2', 'cmd-renvoi-1')).toEqual({ kind: 'ok', value: { decideAt: AT } });
  });
  it('a parcel: what became of each article comes home with it', async () => {
    sera('/ops/retour/decider', 200, { ok: true, status: 'retour_decide', decideAt: AT, outcome, renvoyes: ['ord-2'], termines: [{ orderId: 'ord-3', fin: 'livree' }] });
    expect(await port().renvoyer('ord-2', 'c')).toEqual({
      kind: 'ok', value: { decideAt: '2026-12-09T10:00:00.000Z', colis: { renvoyes: ['ord-2'], termines: [{ orderId: 'ord-3', fin: 'livree' }] } },
    });
  });
  it('a 200 that names no decision is a refusal', async () => {
    expect(await portSur(espion(200, { ok: true })).renvoyer('ord-2', 'c')).toEqual({ kind: 'refused', reason: 'reponse_sans_decision' });
  });
});

describe('let a rider end his shift with a parcel', () => {
  it('POSTs {command_id, riderId, nextOwner}; the status and the parcels come home', async () => {
    const nextOwner = { kind: 'return_to_hub_task', ref: 'base-sera' } as const;
    const s = sera('/ops/shift/exception', 200, { ok: true, status: 'autorisee', at: '2026-12-09T10:00:00.000Z', nextOwner, packageIds: ['pkg-1'] });
    expect(await port().autoriserFinDeService('rider-1', nextOwner, 'cmd-fin-1')).toEqual({ kind: 'ok', value: { status: 'autorisee', packageIds: ['pkg-1'] } });
    expect(appel(s)).toEqual({
      url: `${SERA}/ops/shift/exception`, method: 'POST', auth: 'Bearer cle-sera',
      body: { command_id: 'cmd-fin-1', riderId: 'rider-1', nextOwner },
    });
  });
  it('a 200 that names no status is a refusal', async () => {
    expect(await portSur(espion(200, { ok: true })).autoriserFinDeService('rider-1', { kind: 'reassignment', ref: 'rider-2' }, 'c'))
      .toEqual({ kind: 'refused', reason: 'reponse_sans_statut' });
  });
});

describe('unlock a locked code', () => {
  it('the buyer\'s code: {command_id, orderId} exactly — no lock named', async () => {
    const s = sera('/ops/remise/debloquer', 200, { ok: true, status: 'debloque' });
    expect(await port().debloquer('ord-4', 'cmd-remise-1')).toEqual({ kind: 'ok', value: { status: 'debloque' } });
    expect(appel(s)).toEqual({
      url: `${SERA}/ops/remise/debloquer`, method: 'POST', auth: 'Bearer cle-sera',
      body: { command_id: 'cmd-remise-1', orderId: 'ord-4' },
    });
  });
  it('the pickup check or the return handover: the lock is named', async () => {
    for (const lock of ['pickup_check', 'return_handover'] as const) {
      const s = sera('/ops/remise/debloquer', 200, { ok: true, status: 'pas_bloque' });
      expect(await port().debloquer('ord-4', 'c', lock)).toEqual({ kind: 'ok', value: { status: 'pas_bloque' } });
      expect(appel(s).body).toEqual({ command_id: 'c', orderId: 'ord-4', lock });
    }
  });
  it('a 200 that names neither status is a refusal', async () => {
    expect(await portSur(espion(200, { ok: true })).debloquer('ord-4', 'c')).toEqual({ kind: 'refused', reason: 'reponse_sans_statut' });
  });
});
