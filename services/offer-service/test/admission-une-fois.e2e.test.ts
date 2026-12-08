import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * ═══ ONE ADMISSION, ONE NUMBER — HOWEVER MANY TIMES THE SAME TAP REACHES THE BOOK ═══
 *
 * Founder choice (batch 21): he admits a supplier by the name he types, and
 * the book gives the next number and a code. His console names each tap with
 * its own command id. The same tap arriving again (an answer lost on a slow
 * line, then « Réessayer ») gets the SAME number and the SAME code back, and
 * spends no second number. A new tap is a new admission. A console that sends
 * the name alone (an older one) is admitted as before.
 *
 * The real offer Worker under Miniflare; the outcome is asked of the founder's
 * own list of codes, never of the answer alone.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const persist = mkdtempSync(join(tmpdir(), 'admission-une-fois-'));
const OPS = 'test-fulfillment-ops-secret-admission';

const mf = new Miniflare({
  modules: true,
  scriptPath: SCRIPT,
  durableObjects: { OFFER: 'OfferDO', FULFILLMENT: 'FulfillmentDO' },
  durableObjectsPersist: persist,
  bindings: { FULFILLMENT_OPS_SECRET: OPS },
});
afterAll(async () => {
  await mf.dispose();
  rmSync(persist, { recursive: true, force: true });
});

async function appel(method: 'GET' | 'POST', path: string, body?: unknown) {
  const res = await mf.dispatchFetch(`http://o${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPS}` },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
  return { status: res.status, text, json };
}
const admettre = (corps: unknown) => appel('POST', '/fulfillment/supplier-code', corps);
const numeros = async (): Promise<string[]> => {
  const r = await appel('GET', '/fulfillment/supplier-codes');
  expect(r.status, r.text).toBe(200);
  return ((r.json['codes'] ?? []) as { supplierId: string }[]).map((c) => c.supplierId).sort();
};

describe('his admission, named by its command id', () => {
  it('the first tap gives a number and a code', async () => {
    const r = await admettre({ nom: 'Awa Ouédraogo', commandId: 'adm-awa-1' });
    expect(r.status, r.text).toBe(200);
    expect(r.json['supplierId']).toBe('F-0001');
    expect(typeof r.json['code']).toBe('string');
  });

  it('the same tap again gives the same number and the same code, and spends no number', async () => {
    const premier = await admettre({ nom: 'Awa Ouédraogo', commandId: 'adm-awa-1' });
    const encore = await admettre({ nom: 'Awa Ouédraogo', commandId: 'adm-awa-1' });
    expect(encore.status, encore.text).toBe(200);
    expect({ supplierId: encore.json['supplierId'], code: encore.json['code'] }).toEqual({ supplierId: premier.json['supplierId'], code: premier.json['code'] });
    expect(await numeros(), 'a second number was given for one tap').toEqual(['F-0001']);
  });

  it('a new tap is a new admission', async () => {
    const r = await admettre({ nom: 'Issa Kaboré', commandId: 'adm-issa-1' });
    expect(r.status, r.text).toBe(200);
    expect(r.json['supplierId']).toBe('F-0002');
  });

  it('the name alone (an older console) is admitted as before', async () => {
    const r = await admettre({ nom: 'Mariam Sawadogo' });
    expect(r.status, r.text).toBe(200);
    expect(r.json['supplierId']).toBe('F-0003');
    expect(await numeros()).toEqual(['F-0001', 'F-0002', 'F-0003']);
  });

  it('the same tap with the name edited in between gives back the first admission, under the name on its card', async () => {
    const r = await admettre({ nom: 'Awa Ouedraogo Bis', commandId: 'adm-awa-1' });
    expect(r.status, r.text).toBe(200);
    expect({ supplierId: r.json['supplierId'], nom: r.json['nom'] }).toEqual({ supplierId: 'F-0001', nom: 'Awa Ouédraogo' });
    expect(await numeros()).toEqual(['F-0001', 'F-0002', 'F-0003']);
  });

  it('once that supplier is cut, the same tap is refused by name and spends no number', async () => {
    const cut = await appel('POST', '/fulfillment/supplier-code/revoke', { supplierId: 'F-0002' });
    expect(cut.status, cut.text).toBe(200);
    const r = await admettre({ nom: 'Issa Kaboré', commandId: 'adm-issa-1' });
    expect({ status: r.status, json: r.json }, r.text).toEqual({ status: 409, json: { ok: false, reason: 'admission_changee' } });
    expect(await numeros(), 'a cut admission must never become a new number').toEqual(['F-0001', 'F-0002', 'F-0003']);
  });

  it('a command id that is not a word is refused by name, and spends no number', async () => {
    for (const commandId of ['', 42, null]) {
      const r = await admettre({ nom: 'Fatou Zongo', commandId });
      expect({ status: r.status, json: r.json }, `${JSON.stringify(commandId)}: ${r.text}`).toEqual({ status: 400, json: { ok: false, reason: 'malformed' } });
    }
    expect(await numeros()).toEqual(['F-0001', 'F-0002', 'F-0003']);
  });
});
