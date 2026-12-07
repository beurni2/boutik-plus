#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DEFAULT_ROOTS, runScanGate, walkFiles } from './scan.mjs';

/**
 * CI gate: imaging-architecture stubs (B+I-11, Ten Laws #5).
 * The canonical pipeline is deterministic + on-device: no generative
 * alteration, no model cutout/segmentation/classification, no server-side
 * per-image inference, no AI-derived facts — enforced here as (a) a banned
 * ML/generative/inference dependency list over every workspace package.json
 * and (b) a banned import scan over source. Deterministic image libs are not
 * on the list; models are.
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
];

/** One import pattern per banned library — the list the roster pins, regex by regex. */
export const PATTERNS = BANNED_LIBS.map((lib) => ({
  name: `import:${lib}`,
  regex: new RegExp(`(from\\s+|require\\(|import\\()\\s*['"\`][^'"\`]*${lib.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'),
}));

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
  for (const root of manifestRoots) {
    for (const file of walkFiles(root)) {
      if (!file.endsWith('package.json')) continue;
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
            problems.push(`${file}: banned ML/inference dependency "${dep}" (matches "${banned}")`);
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
  console.log(`imaging-architecture — no ML/generative/inference dependency in ${manifestRoots.join(', ')}`);

  // (b) import scan over source
  runScanGate({
    gateName: 'imaging-architecture',
    invariant: 'B+I-11 deterministic only — no ML/generative/inference import',
    patterns: PATTERNS,
  });
}
