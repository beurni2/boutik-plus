import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { unstable_readConfig } from 'wrangler';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ═══ RESTAURATION-TRACE-3 — a rewind names its object by fingerprint, and a
 *     restart is confirmed or said as not ═══
 *
 * Execution Contract §7.4: « point-in-time recovery · … · restore drills ·
 * Durable Object recovery · … A backup never restored in a drill does not
 * count. » A run must leave a trace of WHICH object it rewound without ever
 * writing the object's name: the door answers, and logs, the lowercase hex
 * SHA-256 of `<classe>:<nom>` (UTF-8) as `empreinte`.
 *
 * The real combined Worker (`dist/worker/worker.mjs`, built by `pretest`) on
 * workerd, both books bound as SQLite exactly as wrangler.toml declares them.
 *
 * THE RESTART, MEASURED HERE rather than assumed: inside the runtime, the call
 * to an object that aborts for the rewind (`state.abort('restauration')`,
 * worker/restauration.ts) rejects with an `Error` whose message is
 * `restauration` and whose `durableObjectReset` is `true`. Only that is a
 * restart. Every other rejection — a thrown error, an abort for another
 * reason, the same word without the reset — is a restart nobody confirmed.
 *
 * THE ONE STAND-IN, and its bound: the real object cannot be made to reject
 * any other way, and cannot answer a restore with 200 off Cloudflare (local
 * storage has no point-in-time recovery, so it is 501). So a second Worker
 * here may be bound as OFFER in place of the real class: by its own name it
 * throws, aborts for another reason, or answers a restore and a look at a
 * moment the way the real object does on Cloudflare (`{ok, retour}`,
 * `{ok, maintenant, aInstant}`). The DOOR in front of it is always the real
 * Worker; nothing of it is replaced.
 */

const SCRIPT = 'dist/worker/worker.mjs';
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const COMPAT = ((): string => {
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'));
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();

const CLE = 'test-restauration-trace-b28';
const MARQUE = '0000007b-0000b26e-00001538-0c3e87bb37b3db5cc52eedb93cd3b96b';
const RETOUR = '0000007c-0000b26f-00001539-0c3e87bb37b3db5cc52eedb93cd3b96c';
const A_INSTANT = '00000070-0000a000-00001000-0c3e87bb37b3db5cc52eedb93cd3b900';
/** Names that must never reach an answer or a log line. One is not ASCII: the fingerprint hashes UTF-8. */
const NOM = 'qxnom-trace-b28';
const NOM_ACCENT = 'qxnom-trace-é-« b28 »';

const cfg = unstable_readConfig({ config: TOML });
const SQLITE = new Set((cfg.migrations ?? []).flatMap((m) => m.new_sqlite_classes ?? []));
const DURABLES = Object.fromEntries(
  cfg.durable_objects.bindings.filter((b) => SQLITE.has(b.class_name)).map((b) => [b.name, { className: b.class_name, useSQLite: true }]),
);

/** The fingerprint, computed here the way the founder can compute it himself. */
const empreinte = (classe: string, nom: string): string => createHash('sha256').update(`${classe}:${nom}`, 'utf8').digest('hex');

/* ─────────────────────────────── the harness ─────────────────────────────── */

const ouverts: { mf: Miniflare; persist: string }[] = [];
const recus: string[] = [];
const capter = { handleStructuredLogs: ({ message }: { message: string }) => { recus.push(message); } };

function ouvrir(options: Record<string, unknown>): Miniflare {
  const persist = mkdtempSync(join(tmpdir(), 'restauration-trace-'));
  const mf = new Miniflare({ ...options, durableObjectsPersist: persist, ...capter } as ConstructorParameters<typeof Miniflare>[0]);
  ouverts.push({ mf, persist });
  return mf;
}
afterAll(async () => {
  for (const o of ouverts.splice(0)) {
    await o.mf.dispose();
    rmSync(o.persist, { recursive: true, force: true });
  }
});

/** The real Worker, every book its real class (minus those named in `sans`). */
const reel = (sans: string[] = []): Miniflare =>
  ouvrir({
    modules: true,
    scriptPath: SCRIPT,
    compatibilityDate: COMPAT,
    durableObjects: Object.fromEntries(Object.entries(DURABLES).filter(([n]) => !sans.includes(n))),
    bindings: { RESTAURATION_CLE: CLE },
  });

/** The stand-in object: what it does is chosen by its own name. */
const FAUX = `
export class Faux {
  constructor(state) { this.state = state; }
  async fetch(request) {
    const action = new URL(request.url).pathname.split('/').pop();
    const nom = String(this.state.id.name);
    if (action === 'regarder') return Response.json({ ok: true, maintenant: '${MARQUE}', aInstant: '${A_INSTANT}' });
    if (action === 'restaurer') return Response.json({ ok: true, retour: '${RETOUR}' });
    if (nom === 'faux-panne') throw new Error('panne');
    if (nom === 'faux-autre') this.state.abort('autre');
    if (nom === 'faux-meme-mot') throw new Error('restauration');
    if (nom === 'faux-type') throw new TypeError('restauration');
    return Response.json({ ok: false, raison: 'pas_de_mode' }, { status: 500 });
  }
}
export default { fetch() { return new Response('faux'); } };`;

/** The MEASURING Worker: calls the real object's restart and says how the call rejected. */
const MESURE = `
export default {
  async fetch(request, env) {
    try {
      const r = await env.OFFER.get(env.OFFER.idFromName('mesure-redemarrage')).fetch('https://do/__restauration/redemarrer', { method: 'POST', body: '{}' });
      return Response.json({ resolu: r.status });
    } catch (e) {
      return Response.json({ erreur: e instanceof Error, type: e?.constructor?.name, message: e?.message, durableObjectReset: e?.durableObjectReset });
    }
  },
};`;

/** The real Worker with OFFER bound to the stand-in; and the measuring Worker beside the real class. */
const avecFaux = (): Miniflare =>
  ouvrir({
    workers: [
      {
        name: 'porte', modules: true, scriptPath: SCRIPT, compatibilityDate: COMPAT,
        durableObjects: { ...DURABLES, OFFER: { className: 'Faux', scriptName: 'faux', useSQLite: true } },
        bindings: { RESTAURATION_CLE: CLE },
      },
      { name: 'faux', modules: true, script: FAUX, compatibilityDate: COMPAT, durableObjects: { FAUX: { className: 'Faux', useSQLite: true } } },
    ],
  });
const avecMesure = (): Miniflare =>
  ouvrir({
    workers: [
      { name: 'porte', modules: true, scriptPath: SCRIPT, compatibilityDate: COMPAT, durableObjects: DURABLES, bindings: { RESTAURATION_CLE: CLE } },
      { name: 'mesure', modules: true, script: MESURE, compatibilityDate: COMPAT, durableObjects: { OFFER: { className: 'OfferDO', scriptName: 'porte', useSQLite: true } } },
    ],
  });

interface Reponse { status: number; json: Record<string, unknown> }
async function porte(mf: Miniflare, corps: unknown, cid: string, cle: string = CLE): Promise<Reponse> {
  const res = await mf.dispatchFetch('http://o/ops/restauration', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cle}`, 'x-correlation-id': cid },
    body: typeof corps === 'string' ? corps : JSON.stringify(corps),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
  return { status: res.status, json };
}

/** The request lines of one correlation id (workerd flushes asynchronously). */
async function lignesDe(cid: string): Promise<Record<string, unknown>[]> {
  await new Promise((r) => setTimeout(r, 200));
  return recus
    .flatMap((m) => { try { return [JSON.parse(m) as Record<string, unknown>]; } catch { return []; } })
    .filter((l) => l['correlation_id'] === cid && l['msg'] === 'request');
}

let mf: Miniflare;
beforeAll(() => {
  mf = reel();
}, 60_000);

/* ═══════════════════════ R1 — the fingerprint, in every answer that passed ═══════════════════════ */

describe('R1 — every act that passed the body check names its object by fingerprint, never by name', () => {
  it('regarder and redemarrer answer their fingerprint, exactly the SHA-256 of « OFFER:<nom> »; a refused look or restore answers none', async () => {
    for (const nom of [NOM, NOM_ACCENT, 'index']) {
      const e = empreinte('OFFER', nom);
      const vue = await porte(mf, { classe: 'OFFER', nom, action: 'regarder' }, `cid-trace-vue-${e.slice(0, 8)}`);
      expect(vue.status, nom).toBe(200);
      expect(vue.json, nom).toEqual({ ok: true, maintenant: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{32}$/), empreinte: e });

      const redemarre = await porte(mf, { classe: 'OFFER', nom, action: 'redemarrer' }, `cid-trace-red-${e.slice(0, 8)}`);
      expect(redemarre, nom).toEqual({ status: 202, json: { ok: true, redemarre: true, empreinte: e } });
    }
    // Locally the storage refuses a moment and a restore: not a 2xx, so no field — exactly as before.
    const hier = new Date(Date.now() - 86_400_000).toISOString();
    expect(await porte(mf, { classe: 'OFFER', nom: NOM, action: 'regarder', instant: hier }, 'cid-trace-instant'))
      .toEqual({ status: 501, json: { ok: false, raison: 'restauration_indisponible' } });
    expect(await porte(mf, { classe: 'OFFER', nom: NOM, action: 'restaurer', marque: MARQUE }, 'cid-trace-restaure'))
      .toEqual({ status: 501, json: { ok: false, raison: 'restauration_indisponible' } });
  });

  it('a restore and a look at a moment that the object answers 200 carry the fingerprint beside the object\'s own fields', async () => {
    const faux = avecFaux();
    const e = empreinte('OFFER', NOM);
    expect(await porte(faux, { classe: 'OFFER', nom: NOM, action: 'restaurer', marque: MARQUE }, 'cid-trace-faux-restaure'))
      .toEqual({ status: 200, json: { ok: true, retour: RETOUR, empreinte: e } });
    expect(await porte(faux, { classe: 'OFFER', nom: NOM, action: 'regarder', instant: new Date(Date.now() - 60_000).toISOString() }, 'cid-trace-faux-instant'))
      .toEqual({ status: 200, json: { ok: true, maintenant: MARQUE, aInstant: A_INSTANT, empreinte: e } });
  }, 60_000);

  it('the one request line of every act that passed carries the same fingerprint; a refused key or field carries none; no line holds a name', async () => {
    const e = empreinte('OFFER', NOM);
    const passes: [string, unknown, number][] = [
      ['cid-trace-log-vue', { classe: 'OFFER', nom: NOM, action: 'regarder' }, 200],
      ['cid-trace-log-restaure', { classe: 'OFFER', nom: NOM, action: 'restaurer', marque: MARQUE }, 501],
      ['cid-trace-log-redemarre', { classe: 'OFFER', nom: NOM, action: 'redemarrer' }, 202],
    ];
    for (const [cid, corps, status] of passes) {
      expect((await porte(mf, corps, cid)).status, cid).toBe(status);
      const lignes = await lignesDe(cid);
      expect(lignes, cid).toHaveLength(1);
      expect(lignes[0], cid).toMatchObject({ route: '/ops/restauration', status, classe: 'OFFER', empreinte: e });
    }

    // A book whose binding is absent: the body passed, so the line names the fingerprint; the 503 answer is unchanged.
    const sansLivre = reel(['OFFER']);
    expect(await porte(sansLivre, { classe: 'OFFER', nom: NOM, action: 'regarder' }, 'cid-trace-log-sans-livre'))
      .toEqual({ status: 503, json: { ok: false, raison: 'classe_indisponible' } });
    const [indispo] = await lignesDe('cid-trace-log-sans-livre');
    expect(indispo).toMatchObject({ status: 503, classe: 'OFFER', action: 'regarder', empreinte: e });

    // Refused before the body passed: neither the answer nor the line carries a fingerprint.
    const refus: [string, unknown, string][] = [
      ['cid-trace-log-cle', { classe: 'OFFER', nom: NOM, action: 'regarder' }, 'pas-la-cle'],
      ['cid-trace-log-champ', { classe: 'OFFER', nom: NOM, action: 'regarder', marque: MARQUE }, CLE],
      ['cid-trace-log-inconnu', { classe: 'OFFER', nom: NOM, action: 'regarder', autre: 1 }, CLE],
    ];
    for (const [cid, corps, cle] of refus) {
      const r = await porte(mf, corps, cid, cle);
      expect(r.status, cid).toBeGreaterThanOrEqual(400);
      expect(r.status, cid).toBeLessThan(500);
      expect(r.json, cid).not.toHaveProperty('empreinte');
      const [l] = await lignesDe(cid);
      expect(l, cid).toBeDefined();
      expect(l, cid).not.toHaveProperty('empreinte');
      expect(l, cid).not.toHaveProperty('classe');
    }

    expect(recus.length).toBeGreaterThan(0);
    expect(recus.filter((m) => m.includes('qxnom-trace'))).toEqual([]);
    expect(recus.filter((m) => m.includes(CLE))).toEqual([]);
  }, 60_000);
});

/* ═══════════════════════ R2 — a restart is confirmed, or said as not ═══════════════════════ */

describe('R2 — redemarrer answers « restarted » only for the object\'s own abort', () => {
  it('MEASURED inside the runtime: the real object\'s restart rejects with Error « restauration » and durableObjectReset true', async () => {
    const m = avecMesure();
    const w = await m.getWorker('mesure');
    for (let i = 0; i < 2; i++) {
      const r = (await (await w.fetch('http://m/')).json()) as Record<string, unknown>;
      expect(r).toEqual({ erreur: true, type: 'Error', message: 'restauration', durableObjectReset: true });
    }
  }, 60_000);

  it('the real object\'s abort through the door is 202 « redemarre »', async () => {
    const r = await porte(mf, { classe: 'OFFER', nom: 'qxnom-trace-controle', action: 'redemarrer' }, 'cid-trace-controle');
    expect(r.status).toBe(202);
    expect(r.json).toMatchObject({ ok: true, redemarre: true });
  });

  it('any other rejection — a thrown error, an abort for another reason, the same word without the reset — is 503 redemarrage_non_confirme', async () => {
    const faux = avecFaux();
    for (const nom of ['faux-panne', 'faux-autre', 'faux-meme-mot', 'faux-type']) {
      const cid = `cid-trace-${nom}`;
      expect(await porte(faux, { classe: 'OFFER', nom, action: 'redemarrer' }, cid), nom)
        .toEqual({ status: 503, json: { ok: false, raison: 'redemarrage_non_confirme' } });
      const [l] = await lignesDe(cid);
      expect(l, nom).toMatchObject({ level: 'error', status: 503, classe: 'OFFER', action: 'redemarrer', empreinte: empreinte('OFFER', nom) });
    }
  }, 60_000);
});
