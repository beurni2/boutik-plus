import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * ═══ THE HOURLY BIN SWEEP'S OUTCOME, ON THE REAL WORKER AND THE REAL BUCKET ═══
 *
 * The real bundle (`dist/worker/worker.mjs`, built by `pretest`) on workerd,
 * under the deployed compatibility date, with a real R2 binding: the cron
 * runs, the bucket is asked what it holds, and `/health` — the read the
 * founder's live check calls with no key — is asked what it says.
 * Failed and cut-short runs are driven over the in-memory bucket
 * (`corbeille-bilan.test.ts`); this file proves the record lands in R2 and is
 * read back through the deployed `/health`.
 */

const LIMITE = 30_000;
const BUNDLE = fileURLToPath(new URL('../dist/worker/worker.mjs', import.meta.url));
const TOML = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const COMPAT = ((): string => {
  const found = /^compatibility_date\s*=\s*"([^"]+)"/m.exec(readFileSync(TOML, 'utf8'));
  if (found === null) throw new Error('wrangler.toml has no compatibility_date');
  return found[1]!;
})();
const CRON = '17 3 * * *';
const JOUR = 86_400_000;
const iso = (ms: number): string => new Date(ms).toISOString();

const bundle = readFileSync(BUNDLE, 'utf8');
const dirs: string[] = [];
const ouverts: Miniflare[] = [];
afterAll(async () => {
  for (const mf of ouverts) await mf.dispose();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function ouvrir() {
  const d = mkdtempSync(join(tmpdir(), 'corbeille-bilan-'));
  dirs.push(d);
  const mf = new Miniflare({
    r2Persist: d,
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: bundle }],
        compatibilityDate: COMPAT,
        r2Buckets: { BUCKET: 'corbeille-bilan-bucket' },
        bindings: { MEDIA_WRITE_SECRET: 'test-media-write-bilan', MEDIA_REVOKE_SECRET: 'test-media-revoke-bilan-kkkkkkkk' },
      },
    ],
  });
  ouverts.push(mf);
  await mf.ready;
  const seau = () => mf.getR2Bucket('BUCKET');
  /** ASK THE BUCKET: every key it holds, sorted. */
  const cles = async (): Promise<string[]> => {
    const out: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await (await seau()).list({ ...(cursor !== undefined ? { cursor } : {}) });
      out.push(...page.objects.map((o) => o.key));
      if (!page.truncated) break;
      cursor = page.cursor;
    }
    return out.sort();
  };
  const balayer = async (scheduledTime: number): Promise<void> => {
    await (await mf.getWorker('media-service')).scheduled({ scheduledTime: new Date(scheduledTime), cron: CRON });
  };
  const get = async (path: string): Promise<{ status: number; json: Record<string, unknown> | null }> => {
    const res = await mf.dispatchFetch(`http://media${path}`);
    const texte = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(texte) as Record<string, unknown>;
    } catch {
      json = null;
    }
    return { status: res.status, json };
  };
  return { seau, cles, balayer, get };
}

/** The real Worker with no bucket bound, or with one whose every call throws (a wrapped binding standing in for R2 at its boundary). */
async function ouvrirSans(seau: 'aucun' | 'casse') {
  const mf = new Miniflare({
    workers: [
      {
        name: 'media-service',
        modules: [{ type: 'ESModule', path: 'media.mjs', contents: bundle }],
        compatibilityDate: COMPAT,
        ...(seau === 'casse' ? { wrappedBindings: { BUCKET: { scriptName: 'seau-casse' } } } : {}),
        bindings: { MEDIA_WRITE_SECRET: 'test-media-write-bilan', MEDIA_REVOKE_SECRET: 'test-media-revoke-bilan-kkkkkkkk' },
      },
      ...(seau === 'casse'
        ? [{
            name: 'seau-casse',
            modules: [{
              type: 'ESModule' as const,
              path: 'seau.mjs',
              contents: [
                'const casse = async () => { throw new Error("bucket unreachable"); };',
                'export default function () { return { put: casse, get: casse, head: casse, list: casse, delete: casse }; }',
              ].join('\n'),
            }],
          }]
        : []),
    ],
  });
  ouverts.push(mf);
  await mf.ready;
  const res = await mf.dispatchFetch('http://media/health');
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

describe('the real Worker: an outcome that cannot be read is said, never left out', () => {
  it('no bucket bound: /health answers 200 ok and says « illisible »', async () => {
    const r = await ouvrirSans('aucun');
    expect(r.status).toBe(200);
    expect(r.json['status']).toBe('ok');
    expect(r.json['corbeille']).toBe('illisible');
  }, LIMITE);

  it('a bucket whose read throws: /health answers 200 ok and says « illisible »', async () => {
    const r = await ouvrirSans('casse');
    expect(r.status).toBe(200);
    expect(r.json['status']).toBe('ok');
    expect(r.json['corbeille']).toBe('illisible');
  }, LIMITE);
});

describe('the real Worker: each sweep leaves its outcome in R2, and /health reads it back', () => {
  it('nothing before a sweep; complet after one, with its time; one object outside the bin, never served, never erased', async () => {
    const b = await ouvrir();
    const avant = await b.get('/health');
    expect(avant.status).toBe(200);
    expect(avant.json).not.toHaveProperty('corbeille');

    for (let i = 0; i < 3; i += 1) await (await b.seau()).put(`corbeille/media/${crypto.randomUUID()}`, new Uint8Array([i]));
    const t = Date.now() + 31 * JOUR;
    await b.balayer(t);

    const apres = await b.get('/health');
    expect(apres.status).toBe(200);
    expect(apres.json?.['status']).toBe('ok');
    expect(apres.json?.['corbeille']).toEqual({ issue: 'complet', balayage: iso(t) });

    const toutes = await b.cles();
    expect(toutes.filter((k) => k.startsWith('corbeille/')), 'ASK THE BUCKET: the old copies are erased').toEqual([]);
    const dehors = toutes.filter((k) => !k.startsWith('corbeille/') && !k.startsWith('media/'));
    expect(dehors, 'ASK THE BUCKET: one outcome, outside the bin and the photographs').toHaveLength(1);
    expect((await b.get(`/${dehors[0]}`)).status, 'no route serves the outcome').toBe(404);

    await b.balayer(t + 60 * JOUR);
    expect(await b.cles(), 'the next sweep leaves the outcome where it was').toEqual(dehors);
    expect((await b.get('/health')).json?.['corbeille']).toEqual({ issue: 'complet', balayage: iso(t + 60 * JOUR) });
  }, LIMITE);
});
