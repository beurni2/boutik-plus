import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bloc } from './_region.js';
import { readRevokeResult } from '../src/supply/media-wire';

/**
 * MEDIA-REVOKE-1 — the app side of the byte cleanup (founder 2026-07-27:
 * *"continue the cleaning of the bytes after the delete"*).
 *
 * INSTRUMENTS, stated per the standing rule so the weaker one is never mistaken
 * for the stronger: the boundary reader is tested BY VALUE. The fetch shell
 * (`HttpMediaService.revokeImage`) lives in `media.ts`, which imports
 * `expo-crypto` at module top and therefore CANNOT be imported under plain
 * node — the same constraint that shaped every media test before this one — so
 * the shell is covered by `[source-text check]`s, exactly like the fiche walk.
 */

const media = readFileSync(join(import.meta.dirname, '..', 'src/supply/media.ts'), 'utf8');
const produits = readFileSync(join(import.meta.dirname, '..', 'src/v2/produits-real.tsx'), 'utf8');

describe('the revoke response boundary — validated, never cast', () => {
  it('accepts exactly the media worker revoke shape and refuses everything near it', () => {
    const good = { status: 'revoked', ref: 'media/abc' };
    expect(readRevokeResult(good)).toEqual(good);
    for (const bad of [
      null, undefined, [], 'revoked', 42, {},
      { status: 'REVOKED', ref: 'media/abc' },
      { status: 'deleted', ref: 'media/abc' }, // the offer route's word, not this route's
      { status: 'revoked' }, // no ref
      { status: 'revoked', ref: 'not-a-media-key' }, // outside the media/ namespace
      { status: 'revoked', ref: 42 },
    ]) {
      expect(readRevokeResult(bad), JSON.stringify(bad) ?? 'undefined').toBeNull();
    }
  });
});

describe('the fetch shell [source-text checks — media.ts is expo-bound, unimportable here]', () => {
  it('POSTs JSON {ref} to /media/revoke with the REVOKE key he typed', () => {
    expect(media).toContain("}/media/revoke`");
    expect(media).toContain('JSON.stringify({ ref })');
    // MEDIA-KEY-SPLIT (2026-08-02): revoke carries the REVOKE credential, at
    // the media service itself — never the operator key the uploads carry to
    // the order service (PHOTO-PORTE-2). This pin is the client half of that
    // split; media-service's revoke-route matrix is the server half.
    const revokeBlock = bloc(media, 'async revokeImage', 'export function resolveMediaBase');
    expect(revokeBlock).toContain("[MEDIA_WRITE_KEY_HEADER]: this.revokeKey");
    expect(revokeBlock).toContain('${this.mediaBase.replace(');
    expect(revokeBlock).not.toContain('this.cle()');
    // CLE-FONDATEUR-1: the resolver reads the key HE TYPED on this device,
    // defaulting to '' (the wire then answers its own 401 — fail-closed at the
    // service, never simulated) — and no build env can put one back.
    expect(media).toContain("const revokeKey = readStoredClePhotos() ?? '';");
    expect(media).not.toContain('EXPO_PUBLIC_MEDIA_REVOKE_KEY');
    // and the resolver WIRES the typed key into the revoke slot, the media
    // base beside it — passing anything else there would 401 the founder's
    // revoke forever while every string pin above stayed green (verifier MINOR-6)
    expect(media).toContain('new HttpMediaService(offerBase, mediaBase, revokeKey)');
  });

  it('every exit is a TYPED result — network, http, and unreadable each named, reader-guarded success', () => {
    const revokeBlock = bloc(media, 'async revokeImage', 'export function resolveMediaBase');
    expect(revokeBlock).toContain("cause: 'network'");
    expect(revokeBlock).toContain("cause: 'http'");
    expect(revokeBlock).toContain("cause: 'unreadable'");
    expect(revokeBlock).toContain('readRevokeResult(parsed)');
    // and no fabricated success: the only ok:true carries the validated outcome
    expect(revokeBlock.match(/ok: true/g)).toHaveLength(1);
    expect(revokeBlock).toContain('return { ok: true, value: outcome }');
  });

  it('the shell cannot THROW past the status line, and cannot HANG the delete (verifier findings 2026-07-27)', () => {
    const revokeBlock = bloc(media, 'async revokeImage', 'export function resolveMediaBase');
    // body-stream death: the text read is guarded, so a mid-body connection
    // reset becomes a typed network failure, never an unhandled rejection that
    // strands the fiche on « en cours » after a successful delete.
    expect(revokeBlock).toContain('let text: string;');
    expect(revokeBlock).toContain('text = await res.text();');
    // bounded wait: the call goes through the one time-limited fetch
    // (PREUVE-PRETE-1 — its clock now also covers the body; the helper is
    // proven on real sockets in `reseau.test.ts`).
    expect(media).toContain('const REVOKE_TIMEOUT_MS = 10_000;');
    expect(revokeBlock).toContain('await fetchBorne(');
    expect(revokeBlock).toContain('}, REVOKE_TIMEOUT_MS);');
  });
});

describe('the delete flow cleans the bytes [source-text checks on produits-real.tsx]', () => {
  // bounded at the fiche render so code added BELOW deleteOpen can never
  // satisfy (or break) these ordering checks by accident (verifier note).
  const deleteBlock = produits.slice(produits.indexOf('const deleteOpen'), produits.indexOf('if (openOffer !== null)'));

  it('revoke fires STRICTLY AFTER the offer is known gone — never before, never on failure', () => {
    const deleteCall = deleteBlock.indexOf('service.deleteOffer');
    const failGuard = deleteBlock.indexOf('if (!res.ok) {');
    // REPONSE-PERDUE — a lost answer reaches the cleanup only once the read
    // again found the product gone (walked in rendu-reponse-perdue-produits).
    const goneGuard = deleteBlock.indexOf("if (relu !== 'absent') return");
    const revokeCall = deleteBlock.indexOf('effacerPhotos(');
    expect(deleteCall).toBeGreaterThan(-1);
    expect(failGuard).toBeGreaterThan(deleteCall); // the guard reads the delete's answer
    expect(goneGuard).toBeGreaterThan(failGuard);
    expect(revokeCall).toBeGreaterThan(goneGuard); // and only past both can a byte be destroyed
  });

  it('a failed revoke cannot un-succeed the delete: no false exit follows the cleanup', () => {
    // between the cleanup and `return true` there is no `return false` — the
    // delete's outcome is already decided when cleanup starts. (Since F-68 the
    // photos that did NOT go are read back and kept for the list's retry.)
    const afterRevoke = deleteBlock.slice(deleteBlock.indexOf('effacerPhotos('));
    const nextReturnFalse = afterRevoke.indexOf('return false');
    const returnTrue = afterRevoke.indexOf('return true');
    expect(returnTrue).toBeGreaterThan(-1);
    expect(nextReturnFalse === -1 || nextReturnFalse > returnTrue).toBe(true);
    // MEDIA-PORTE-1 (F-42) — the photographs AND the clip; this pin once held
    // `openOffer.assetRefs` alone, which left every clip public after a delete.
    // The behaviour is walked in rendu-cle-fondateur (« the clip goes with the product »).
    expect(deleteBlock).toContain('const restantes = await effacerPhotos(octetsDuProduit(openOffer));');
    // kept by the DEVICE (verifier BLOCKER), not by the screen that dies on a tab switch
    expect(deleteBlock).toContain('if (restantes.length > 0) setPhotosRestantes(garderPhotosRestantes(restantes));');
  });

  it('F-68 — refs are prefix-filtered to media/, and an unresolved service or a refusal leaves the photo COUNTED, never dropped', () => {
    const helper = bloc(media, 'export async function effacerPhotos', '// referenced so the type-only import');
    expect(helper).toContain("const nos = refs.filter((r) => r.startsWith('media/'));");
    expect(helper).toContain('if (media === null) return nos;');
    expect(helper).toContain('if (!res.ok) restantes.push(ref);');
    // resolved PER CALL: a retry after he fixes the key uses the new key
    expect(helper).toContain('const media = resolveMediaService();');
  });
});
