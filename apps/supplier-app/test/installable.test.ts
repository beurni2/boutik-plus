import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { boutikR2Colour } from '@platform/ui-tokens/boutik-r2';

/**
 * SONNERIE-1 — Boutik+ goes on the phone's home screen (Web North Star W6,
 * « installability »). An iPhone rings only for a page opened from there, and
 * only when its manifest asks for a screen of its own. `expo export` copies
 * public/ into both pages, so these are the very files a phone reads.
 *
 * ⚠ WHAT THIS MAY NEVER CLAIM: how the icon looks on a phone.
 */
const page = join(import.meta.dirname, '..', 'public');
const manifest = JSON.parse(readFileSync(join(page, 'manifest.webmanifest'), 'utf8')) as Record<string, unknown> & {
  readonly icons: readonly { readonly src: string; readonly sizes: string; readonly type: string; readonly purpose: string }[];
};
const html = readFileSync(join(page, 'index.html'), 'utf8');

/** A PNG's own word on its size and kind: the 8-byte signature, then the IHDR chunk. */
function png(chemin: string): { readonly largeur: number; readonly hauteur: number; readonly opaque: boolean } {
  const octets = readFileSync(join(page, chemin));
  expect(octets.subarray(0, 8).toString('hex'), `${chemin} is not a PNG`).toBe('89504e470d0a1a0a');
  expect(octets.subarray(12, 16).toString('ascii')).toBe('IHDR');
  const genre = octets[25]!;
  // Colour types 4 and 6 carry transparency, and so may a palette (tRNS).
  return { largeur: octets.readUInt32BE(16), hauteur: octets.readUInt32BE(20), opaque: genre !== 4 && genre !== 6 && !octets.includes('tRNS') };
}

describe('Boutik+ on the home screen', () => {
  it('opens as an app of its own, at its first page, under its name, in French', () => {
    expect(manifest).toMatchObject({ id: '/', name: 'Boutik+', short_name: 'Boutik+', start_url: '/', scope: '/', display: 'standalone', lang: 'fr' });
  });

  it("wears Boutik+'s own colours, the browser's bar too", () => {
    expect(manifest).toMatchObject({ theme_color: boutikR2Colour.brand, background_color: boutikR2Colour.canvas });
    expect(html).toContain(`<meta name="theme-color" content="${boutikR2Colour.brand}" />`);
  });

  it('192 and 512, for any launcher shape: whole squares, with no transparent edge', () => {
    expect(manifest.icons.map((i) => i.sizes)).toEqual(['192x192', '512x512']);
    for (const icone of manifest.icons) {
      expect(icone).toMatchObject({ type: 'image/png', purpose: 'any maskable' });
      const cote = Number(icone.sizes.split('x')[0]);
      expect(png(icone.src), icone.src).toEqual({ largeur: cote, hauteur: cote, opaque: true });
    }
  });

  it('the page names its manifest, and the icon an iPhone takes', () => {
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
    expect(png('icons/apple-touch-icon.png')).toEqual({ largeur: 180, hauteur: 180, opaque: true });
  });
});
