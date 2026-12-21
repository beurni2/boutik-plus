import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * ═══ THE DEPLOYED ENTRY MUST BE LOADABLE BY workerd ═══
 *
 * Found 2026-08-11 by the first test that ever ran this Worker on real workerd:
 * the bundle would not START, because `worker/index.ts` — which was the bundle's
 * entry — exports its route paths and handler functions by name for the unit
 * suites, and workerd reads a module's named exports as additional entrypoints:
 *
 *     Uncaught TypeError: Incorrect type for map entry 'AUDIO_UPLOAD_PATH':
 *     the provided value is not of type 'function or ExportedHandler'.
 *
 * Nothing in this repo could see it, because every media test drove the default
 * export as a plain function in Node, where a stray string export means nothing.
 * `worker/entry.ts` now carries the deploy and exports only the handler, plus
 * the `AudioRead` and `AudioEffacement` entrypoints by name.
 *
 * ⚠ NOT A PRODUCTION OUTAGE, and the distinction matters: `media-deploy` has run
 * seven times successfully and Cloudflare accepts that module today. What was
 * impossible was proving it on workerd — the runtime this repo tests against.
 *
 * THIS FILE IS THE TOOTH. It is cheap, it runs in every suite, and it fails the
 * moment someone adds a convenient constant to the entry module — which is
 * exactly how the original hole was dug.
 */

/*
 * AUDIO-READ — the entry carries TWO more entrypoints, by name: `AudioRead`
 * and `AudioEffacement` (each a `WorkerEntrypoint` from `cloudflare:workers`).
 * Node cannot load that module, so the entry is pinned by its SOURCE here, and
 * the proof that workerd STARTS the bundle with exactly `default`, `AudioRead`
 * and `AudioEffacement` lives in `audio-read.e2e.test.ts`, on workerd itself —
 * the runtime that refuses a stray export.
 */
describe('the media Worker’s deployed entry module', () => {
  const src = readFileSync(new URL('../worker/entry.ts', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('exports the handler, AudioRead, AudioEffacement, AudioDepot, PhotoDepot and PreuveCoursier, by name, and NOTHING ELSE', () => {
    const exports = [...code.matchAll(/^\s*export\s+(.*)$/gm)].map((m) => m[1]!.trim()).sort();
    expect(exports).toEqual([
      'default handler;',
      "{ AudioDepot } from './audio-depot.js';",
      "{ AudioEffacement } from './audio-effacement.js';",
      "{ AudioRead } from './audio-read.js';",
      "{ PhotoDepot } from './photo-depot.js';",
      "{ PreuveCoursier } from './preuve-coursier.js';",
    ]);
  });

  it('PHOTO-PORTE-2 — the private photo door and its claim are reached ONLY through the PhotoDepot entrypoint', () => {
    // No key guards it: being out of the public fetch's reach is its whole protection.
    const dir = new URL('../worker/', import.meta.url);
    const sansCommentaires = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
    const lieux: Record<string, number> = {};
    const garder: Record<string, number> = {};
    const classe: Record<string, number> = {};
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts')).sort()) {
      const t = sansCommentaires(readFileSync(new URL(f, dir), 'utf8'));
      const n = (t.match(/\bhandlePhotoDepot\b/g) ?? []).length;
      if (n > 0) lieux[f] = n;
      const g = (t.match(/\bhandleGarder\b/g) ?? []).length;
      if (g > 0) garder[f] = g;
      const c = (t.match(/\bPhotoDepot\b/g) ?? []).length;
      if (c > 0) classe[f] = c;
    }
    // index.ts: its definition only. photo-depot.ts: the import and the one call.
    expect(lieux).toEqual({ 'index.ts': 1, 'photo-depot.ts': 2 });
    // The claim: its definition and the one call inside handlePhotoDepot.
    expect(garder).toEqual({ 'index.ts': 2 });
    const index = sansCommentaires(readFileSync(new URL('index.ts', dir), 'utf8'));
    const porte = index.slice(index.indexOf('export async function handlePhotoDepot('));
    expect(porte.slice(0, porte.indexOf('\n}\n')), 'the one call sits in the private door').toContain('handleGarder(request, env)');
    expect(classe).toEqual({ 'entry.ts': 1, 'photo-depot.ts': 1 });
  });

  it('PREUVE-COURSIER — the rider’s photo door is reached ONLY through the PreuveCoursier entrypoint, and marks nothing provisional', () => {
    // No key guards it: being out of the public fetch's reach is its whole protection.
    const dir = new URL('../worker/', import.meta.url);
    const sansCommentaires = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
    const lieux: Record<string, number> = {};
    const classe: Record<string, number> = {};
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts')).sort()) {
      const t = sansCommentaires(readFileSync(new URL(f, dir), 'utf8'));
      const n = (t.match(/\bhandlePreuveCoursier\b/g) ?? []).length;
      if (n > 0) lieux[f] = n;
      const c = (t.match(/\bPreuveCoursier\b/g) ?? []).length;
      if (c > 0) classe[f] = c;
    }
    // index.ts: its definition only. preuve-coursier.ts: the import and the one call.
    expect(lieux).toEqual({ 'index.ts': 1, 'preuve-coursier.ts': 2 });
    expect(classe).toEqual({ 'entry.ts': 1, 'preuve-coursier.ts': 1 });
    const index = sansCommentaires(readFileSync(new URL('index.ts', dir), 'utf8'));
    const porte = index.slice(index.indexOf('export async function handlePreuveCoursier('));
    const corps = porte.slice(0, porte.indexOf('\n}\n'));
    // A rider's photograph is proof: the upload is called with no clock and no provisional flag.
    expect(corps, 'the one upload call, never provisional').toContain('return handleMediaUpload(request, env);');
    expect(corps).not.toMatch(/handleVideoUpload|handleThumbUpload|handleGarder|marquerProvisoire|true\)/);
  });

  it('the private voice drop is reached ONLY through the AudioDepot entrypoint: no route of the public handler names it', () => {
    const dir = new URL('../worker/', import.meta.url);
    const sansCommentaires = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
    const lieux: Record<string, number> = {};
    const classe: Record<string, number> = {};
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts')).sort()) {
      const t = sansCommentaires(readFileSync(new URL(f, dir), 'utf8'));
      const n = (t.match(/\bhandleAudioDepot\b/g) ?? []).length;
      if (n > 0) lieux[f] = n;
      const c = (t.match(/\bAudioDepot\b/g) ?? []).length;
      if (c > 0) classe[f] = c;
    }
    // index.ts: its definition only. audio-depot.ts: the import and the one call.
    expect(lieux).toEqual({ 'audio-depot.ts': 2, 'index.ts': 1 });
    expect(classe).toEqual({ 'audio-depot.ts': 1, 'entry.ts': 1 });
  });

  it('the erase handler is reached ONLY through the AudioEffacement entrypoint: no route of the public handler names it', () => {
    // The door has no key; being unreachable from the public fetch is its whole protection,
    // so its call sites are pinned here, not only probed by the paths V5 tries.
    const dir = new URL('../worker/', import.meta.url);
    const sansCommentaires = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
    const lieux: Record<string, number> = {};
    const classe: Record<string, number> = {};
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts')).sort()) {
      const t = sansCommentaires(readFileSync(new URL(f, dir), 'utf8'));
      const n = (t.match(/\bhandleAudioEffacement\b/g) ?? []).length;
      if (n > 0) lieux[f] = n;
      const c = (t.match(/\bAudioEffacement\b/g) ?? []).length;
      if (c > 0) classe[f] = c;
    }
    // index.ts: its definition only. audio-effacement.ts: the import and the one call.
    expect(lieux).toEqual({ 'audio-effacement.ts': 2, 'index.ts': 1 });
    expect(sansCommentaires(readFileSync(new URL('index.ts', dir), 'utf8'))).toMatch(/export async function handleAudioEffacement\(/);
    // The class: declared in its own file, exported by name from entry.ts, named nowhere else.
    expect(classe).toEqual({ 'audio-effacement.ts': 1, 'entry.ts': 1 });
  });

  it('the default export is the index handler with a fetch', async () => {
    const index = (await import('../worker/index.js')).default as { fetch?: unknown };
    expect(typeof index.fetch).toBe('function');
    expect(code).toMatch(/import handler from '\.\/index\.js';/);
  });

  it('and the bundle is built FROM it, with cloudflare:workers left to the runtime', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['bundle:worker']).toContain('worker/entry.ts');
    expect(pkg.scripts['bundle:worker']).not.toContain('worker/index.ts');
    expect(pkg.scripts['bundle:worker']).toContain('--external:cloudflare:workers');
  });
});
