import { afterEach, describe, expect, it, vi } from 'vitest';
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
 * ⚠ SHAPE FROM SÉRA CONSOLE (apps/dispatch-console/src/courses-port.ts in the
 * Séra repo, read at its batch 23 head), TO RE-CERTIFY ON CANON 3.39.0
 * RECORDED ANSWERS: until those recordings exist, the answers below are the
 * ones the Séra console's own parsers read, not forms Séra's suite recorded.
 */

function espion(status: number, json: Record<string, unknown>) {
  return vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}
const injoignable = vi.fn(async () => {
  throw new TypeError('Failed to fetch');
});
type Port = ReturnType<typeof httpCoursiersService> & Record<string, (...a: unknown[]) => Promise<unknown>>;
const port = (f: unknown): Port => httpCoursiersService('https://sera.example/', 'cle-sera', f as never) as Port;

function appel(spy: ReturnType<typeof espion>): { url: string; method: string | undefined; auth: string; body: unknown } {
  const [url, init] = spy.mock.calls[0]!;
  return {
    url,
    method: init?.method,
    auth: (init?.headers as Record<string, string>)['Authorization']!,
    body: JSON.parse(String(init?.body)),
  };
}

afterEach(() => vi.restoreAllMocks());

describe('fix the next passage', () => {
  const fenetre = { start: '2026-12-09T09:00:00.000Z', end: '2026-12-09T11:00:00.000Z' };
  it('POSTs the door with his Séra key and {command_id, orderId, fenetre}; the follow-up task comes home', async () => {
    const spy = espion(200, { ok: true, taskId: 'task-suite-1' });
    expect(await port(spy).reprogrammer('ord-1', fenetre, 'cmd-reprog-1')).toEqual({ kind: 'ok', value: { taskId: 'task-suite-1' } });
    expect(appel(spy)).toEqual({
      url: 'https://sera.example/ops/reprogrammer', method: 'POST', auth: 'Bearer cle-sera',
      body: { command_id: 'cmd-reprog-1', orderId: 'ord-1', fenetre },
    });
  });
  it('a 200 that names no follow-up task is a refusal', async () => {
    expect(await port(espion(200, { ok: true })).reprogrammer('ord-1', fenetre, 'c')).toEqual({ kind: 'refused', reason: 'reponse_sans_tache' });
  });
  it('a refusal by name, a refused key, and no answer stay three things', async () => {
    expect(await port(espion(409, { ok: false, reason: 'course_non_acceptee' })).reprogrammer('ord-1', fenetre, 'c')).toEqual({ kind: 'refused', reason: 'course_non_acceptee' });
    expect(await port(espion(401, { error: 'unauthorized' })).reprogrammer('ord-1', fenetre, 'c')).toEqual({ kind: 'bad_key' });
    expect(await port(injoignable).reprogrammer('ord-1', fenetre, 'c')).toEqual({ kind: 'unreachable' });
  });
});

describe('send a parcel home', () => {
  it('POSTs {command_id, orderId}; the instant custody decided comes home', async () => {
    const spy = espion(200, { ok: true, decideAt: '2026-12-09T10:00:00.000Z' });
    expect(await port(spy).renvoyer('ord-2', 'cmd-renvoi-1')).toEqual({ kind: 'ok', value: { decideAt: '2026-12-09T10:00:00.000Z' } });
    expect(appel(spy)).toEqual({
      url: 'https://sera.example/ops/retour/decider', method: 'POST', auth: 'Bearer cle-sera',
      body: { command_id: 'cmd-renvoi-1', orderId: 'ord-2' },
    });
  });
  it('a parcel: what became of each article comes home with it', async () => {
    const spy = espion(200, { ok: true, decideAt: '2026-12-09T10:00:00.000Z', renvoyes: ['ord-2'], termines: [{ orderId: 'ord-3', fin: 'livree' }] });
    expect(await port(spy).renvoyer('ord-2', 'c')).toEqual({
      kind: 'ok', value: { decideAt: '2026-12-09T10:00:00.000Z', colis: { renvoyes: ['ord-2'], termines: [{ orderId: 'ord-3', fin: 'livree' }] } },
    });
  });
  it('a 200 that names no decision is a refusal', async () => {
    expect(await port(espion(200, { ok: true })).renvoyer('ord-2', 'c')).toEqual({ kind: 'refused', reason: 'reponse_sans_decision' });
  });
});

describe('let a rider end his shift with a parcel', () => {
  it('POSTs {command_id, riderId, nextOwner}; the status and the parcels come home', async () => {
    const nextOwner = { kind: 'return_to_hub_task', ref: 'base-sera' } as const;
    const spy = espion(200, { ok: true, status: 'autorisee', packageIds: ['pkg-1'] });
    expect(await port(spy).autoriserFinDeService('rider-1', nextOwner, 'cmd-fin-1')).toEqual({ kind: 'ok', value: { status: 'autorisee', packageIds: ['pkg-1'] } });
    expect(appel(spy)).toEqual({
      url: 'https://sera.example/ops/shift/exception', method: 'POST', auth: 'Bearer cle-sera',
      body: { command_id: 'cmd-fin-1', riderId: 'rider-1', nextOwner },
    });
  });
  it('a 200 that names no status is a refusal', async () => {
    expect(await port(espion(200, { ok: true })).autoriserFinDeService('rider-1', { kind: 'reassignment', ref: 'rider-2' }, 'c'))
      .toEqual({ kind: 'refused', reason: 'reponse_sans_statut' });
  });
});

describe('unlock a locked code', () => {
  it('the buyer\'s code: {command_id, orderId} exactly — no lock named', async () => {
    const spy = espion(200, { ok: true, status: 'debloque' });
    expect(await port(spy).debloquer('ord-4', 'cmd-remise-1')).toEqual({ kind: 'ok', value: { status: 'debloque' } });
    expect(appel(spy)).toEqual({
      url: 'https://sera.example/ops/remise/debloquer', method: 'POST', auth: 'Bearer cle-sera',
      body: { command_id: 'cmd-remise-1', orderId: 'ord-4' },
    });
  });
  it('the pickup check or the return handover: the lock is named', async () => {
    for (const lock of ['pickup_check', 'return_handover'] as const) {
      const spy = espion(200, { ok: true, status: 'pas_bloque' });
      expect(await port(spy).debloquer('ord-4', 'c', lock)).toEqual({ kind: 'ok', value: { status: 'pas_bloque' } });
      expect(appel(spy).body).toEqual({ command_id: 'c', orderId: 'ord-4', lock });
    }
  });
  it('a 200 that names neither status is a refusal', async () => {
    expect(await port(espion(200, { ok: true })).debloquer('ord-4', 'c')).toEqual({ kind: 'refused', reason: 'reponse_sans_statut' });
  });
});
