#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DEFAULT_ROOTS, runScanGate, walkFiles } from './scan.mjs';

/**
 * CI gate: imaging-architecture stubs (B+I-11, Ten Laws #5).
 * The canonical pipeline is deterministic + on-device: no generative
 * alteration, no model cutout/segmentation/classification, no server-side
 * per-image inference, no AI-derived facts — enforced here as (a) a banned
 * ML/generative/inference dependency list over every workspace package.json,
 * (b) a banned import scan over source, and (c) a scan of every Worker's
 * settings file (wrangler.toml / .json / .jsonc) for a model or image binding
 * — a TOML file read key path by key path, as TOML reads it (a table header,
 * a dotted or quoted key, an inline table), a JSON file by its quoted keys.
 * Models are on the list; so is image work on the SERVER — an image library
 * for a Worker, Cloudflare's image resizing, its Images and AI bindings —
 * because the pipeline is on the device (expo-image-manipulator), and a
 * server that touches the pixels is a server that could alter them.
 *
 * ITS LIMIT, stated so green is never read as more: (b) reads one line at a
 * time, so a `cf: {` whose `image` sits on a later line is not seen.
 */

/* Run the gate only when EXECUTED, not when imported. `fr-pattern-coverage`
   imports PATTERNS to prove every one of them is exercised by a fixture and
   matches the checked-in roster; without this guard that import would run the
   gate and exit the coverage process. */
const isMainModule = import.meta.url === pathToFileURL(process.argv[1] ?? '').href;

export const BANNED_LIBS = [
  'tensorflow',
  '@tensorflow',
  'onnx',
  'torch',
  'pytorch',
  'mediapipe',
  '@mediapipe',
  'ml5',
  'brain.js',
  '@xenova',
  '@huggingface',
  'openai',
  '@anthropic-ai',
  'replicate',
  'cohere',
  'diffusers',
  'stable-diffusion',
  'face-api',
  'opencv',
  'deepface',
  'clarifai',
  /* Model cutout: a background remover is a segmentation model whatever its
     package calls itself. */
  'background-removal',
  'rembg',
  'u2net',
  /* Reading text off a photo is inference too (an AI-derived fact). */
  'tesseract',
  'paddleocr',
  'easyocr',
  /* Generative clients beyond the two above. */
  '@google/generative-ai',
  '@google/genai',
  '@google-cloud/vertexai',
  '@google-cloud/vision',
  '@mistralai',
  'groq-sdk',
  'ollama',
  'langchain',
  '@ai-sdk',
  '@aws-sdk/client-bedrock',
  '@fal-ai',
  /* Image work on the server: the pipeline is on the device. */
  'sharp',
  'photon',
  'jimp',
  'wasm-vips',
  '@jsquash',
  'imagescript',
  '@napi-rs/canvas',
  'skia-canvas',
  '@squoosh',
  'imagemagick',
];

/** One import pattern per banned library, then the server's own image and
 *  model calls — the list the roster pins, regex by regex. */
export const PATTERNS = [
  ...BANNED_LIBS.map((lib) => ({
    name: `import:${lib}`,
    regex: new RegExp(`(from\\s+|require\\(|import\\()\\s*['"\`][^'"\`]*${lib.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'),
  })),
  { name: 'server:cf-image-option', regex: /\bcf\s*:\s*\{[^}]*\bimage\b/ },
  { name: 'server:cf-image-property', regex: /\bcf\s*\.\s*image\b/ },
  { name: 'server:workers-ai-run', regex: /\.\s*AI\s*\.\s*run\s*\(/ },
  { name: 'server:workers-ai-model', regex: /['"`]@cf\// },
  { name: 'server:images-binding', regex: /\.\s*IMAGES\s*\.\s*(?:input|info)\s*\(/ },
];

/** A model or image binding in a Worker's settings (section c): a JSON key by
 *  its quoted name; a TOML file is read key path by key path (tomlBinding). */
export const SETTINGS_PATTERNS = [
  { name: 'settings:json-key', regex: /["'](?:ai|images)["']\s*:/ },
];
const SETTINGS_FILES = /^wrangler\.(?:toml|json|jsonc)$/;

/* TOML, read the way TOML reads a key: every key path a line writes — a table
   header's (`[…]`, `[[…]]`), the key that starts the line, and each key of an
   inline table `{ … }` on it — each part with its quotes and escapes taken
   off. A path with a part `ai` or `images` is a binding, at the root or under
   any table: `[ai]`, `[[ai]]`, `["ai"]`, `[env.X.ai]`, `ai.binding = …`,
   `'ai'.binding = …`, `"ai" = { … }`, `env.X.ai.binding = …`,
   `X = { ai = { … } }` all bind the same thing. */
const BINDING_PARTS = new Set(['ai', 'images']);
const TOML_PART = /\s*(?:([A-Za-z0-9_-]+)|"((?:[^"\\]|\\.)*)"|'([^']*)')\s*/y;
const tomlUnescape = (s) =>
  s.replace(/\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|x([0-9A-Fa-f]{2})|([\s\S]))/g, (all, u, U, x, c) => {
    const hex = u ?? U ?? x;
    if (hex === undefined) return { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b' }[c] ?? c;
    const cp = parseInt(hex, 16);
    return cp <= 0x10ffff ? String.fromCodePoint(cp) : all;
  });
/** The parts of the dotted key path written at `from` and where it ends, or null. */
function tomlPathAt(line, from) {
  const parts = [];
  for (let i = from; ; i += 1) {
    TOML_PART.lastIndex = i;
    const m = TOML_PART.exec(line);
    if (m === null) return null;
    parts.push(m[1] ?? m[3] ?? tomlUnescape(m[2]));
    i = TOML_PART.lastIndex;
    if (line[i] !== '.') return { parts, end: i };
  }
}
/** The binding a TOML line writes (its pattern name), or null. */
function tomlBinding(line) {
  const binds = (p) => p !== null && p.parts.some((x) => BINDING_PARTS.has(x));
  const header = line.match(/^\s*\[\[?/);
  if (header !== null) return binds(tomlPathAt(line, header[0].length)) ? 'settings:toml-table' : null;
  for (const at of [0, ...[...line.matchAll(/[{,]/g)].map((m) => m.index + 1)]) {
    const p = tomlPathAt(line, at);
    if (binds(p) && line[p.end] === '=') return 'settings:toml-key';
  }
  return null;
}

if (isMainModule) {
  const args = process.argv.slice(2);
  const roots = args.length > 0 ? args : DEFAULT_ROOTS;
  /* The ROOT manifest sits under no product root, so a run that covers the
     whole product reads it as well (the same test scan.mjs uses for its layout
     check, and platform's no-ML gate already applies); a fixture run reads
     exactly what it names. */
  const wholeProduct = args.length === 0 || DEFAULT_ROOTS.every((r) => roots.includes(r));
  const manifestRoots = wholeProduct ? ['package.json', ...roots] : roots;

  // (a) dependency scan over workspace package manifests
  const problems = [];
  let manifests = 0;
  for (const root of manifestRoots) {
    for (const file of walkFiles(root)) {
      if (!file.endsWith('package.json')) continue;
      manifests += 1;
      let manifest;
      try {
        manifest = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        continue;
      }
      const depNames = [
        ...Object.keys(manifest.dependencies ?? {}),
        ...Object.keys(manifest.devDependencies ?? {}),
        ...Object.keys(manifest.peerDependencies ?? {}),
      ];
      for (const dep of depNames) {
        for (const banned of BANNED_LIBS) {
          if (dep.toLowerCase().includes(banned)) {
            problems.push(`${file}: banned ML/inference or server image dependency "${dep}" (matches "${banned}")`);
          }
        }
      }
    }
  }
  if (problems.length > 0) {
    console.error(`imaging-architecture FAILED (B+I-11 deterministic only) — ${problems.length} problem(s):`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  // A run over the whole product that read no manifest proved nothing.
  if (wholeProduct && manifests === 0) {
    console.error(`imaging-architecture ERROR — no package.json under ${manifestRoots.join(', ')}; refusing to pass on an empty read`);
    process.exit(2);
  }
  console.log(`imaging-architecture — no ML/generative/inference dependency in ${manifests} manifest(s) under ${manifestRoots.join(', ')}`);

  // (c) every Worker's settings: no model binding, no image binding
  let settings = 0;
  for (const root of roots) {
    for (const file of walkFiles(root, SETTINGS_FILES)) {
      settings += 1;
      const toml = file.endsWith('.toml');
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(#|\/\/)/.test(line)) return;
        const bound = toml ? tomlBinding(line) : null;
        if (bound !== null) problems.push(`${file}:${i + 1}: a model or image binding in a Worker's settings [${bound}] ${line.trim()}`);
        for (const { name, regex } of SETTINGS_PATTERNS) {
          if (regex.test(line)) problems.push(`${file}:${i + 1}: a model or image binding in a Worker's settings [${name}] ${line.trim()}`);
        }
      });
    }
  }
  if (problems.length > 0) {
    console.error(`imaging-architecture FAILED (B+I-11 deterministic only) — ${problems.length} problem(s):`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  if (wholeProduct && settings === 0) {
    console.error(`imaging-architecture ERROR — no Worker settings file (wrangler.toml/.json/.jsonc) under ${roots.join(', ')}; refusing to pass on an empty read`);
    process.exit(2);
  }
  console.log(`imaging-architecture — no model or image binding in ${settings} Worker settings file(s)`);

  // (b) import scan over source
  runScanGate({
    gateName: 'imaging-architecture',
    invariant: 'B+I-11 deterministic only — no ML/generative/inference import',
    patterns: PATTERNS,
  });
}
