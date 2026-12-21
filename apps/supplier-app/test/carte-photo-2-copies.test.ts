import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The web half of the paper fill, as Metro resolves it in a web bundle
// (photos-legeres-web.test.ts asks for it the same way): the real file.
vi.mock('../src/studio/papier', async () => await import('../src/studio/papier.web'));

import { armerManipulateur, armerManipulateurMesure, jpegDeTaille, urlsWebDonnees } from './doubles/expo-image-manipulator';
import { nativeImageSource } from '../src/studio/pick-native';
import { shotFromAsset } from '../src/studio/pick';
import { bytesToBase64, PHOTO_LADDER, saveWithinBudget, type ResizeAction } from '../src/studio/normalization';
import { libererImage } from '../src/studio/papier.web';

/**
 * ═══ CARTE-PHOTO-2 — EVERY COPY OF A PHOTO THE BROWSER MAKES IS FREED ═══
 *
 * Making the clean copy of one photo makes several more on the way, and on
 * the web each one holds memory for the tab's whole life unless the page
 * lets it go: the decoded picture, every render, every save (each with its
 * own object URL, and each render with its canvas). On a 1 GB phone a
 * forgotten 12 MP decode is the next photo that will not open. So every copy
 * made is freed once its job is done, when the photo is made AND on every
 * road where it fails — and each one exactly once.
 *
 * Host boundaries, doubled: the browser's object URLs (`URL.revokeObjectURL`
 * is counted here; the image library double hands every render and save its
 * own numbered `blob:` URL, as `URL.createObjectURL` does in the library) and
 * the image decode (the library double in measured mode, which makes no
 * pixels and states its bounds at its top). The app's own pick, encode and
 * budget ladder are the real code.
 */

let liberes: string[] = [];
const revoquerAvant = globalThis.URL.revokeObjectURL;
beforeEach(() => {
  liberes = [];
  globalThis.URL.revokeObjectURL = (uri: string) => {
    liberes.push(uri);
  };
});
afterEach(() => {
  globalThis.URL.revokeObjectURL = revoquerAvant;
  armerManipulateur(null);
});

/** Freed exactly what was made: nothing kept, nothing freed twice, nothing else touched. */
const trie = (l: readonly string[]): string[] => [...l].sort();

describe('CARTE-PHOTO-2 — a photo picked on the web: every copy made on the way is freed, made or failed', () => {
  it('the photo is made: the decoded picture, its two renders and its three saves are all freed, each once; the picked file stays (the Studio reads it again)', async () => {
    armerManipulateurMesure({ source: { width: 4000, height: 3000 }, densite: 2 }, 'web');

    const out = await shotFromAsset(nativeImageSource, { uri: 'blob:page/galerie-sac', mimeType: 'image/jpeg' });

    expect(out.kind).toBe('picked');
    const faites = urlsWebDonnees();
    // 1 the decode · 2 the 1280 render · 3 the paper · 4, 5 refused · 6 the save whose bytes leave
    expect(faites, 'precondition: six copies were made').toHaveLength(6);
    expect(trie(liberes), `made ${JSON.stringify(faites)}, freed ${JSON.stringify(liberes)}`).toEqual(trie(faites));
    expect(liberes, 'the picked file is the shot\'s master, read again at publish').not.toContain('blob:page/galerie-sac');
  });

  it('the photo fails at its save (the browser could not encode it): the decoded picture and both renders are freed all the same', async () => {
    // A save the stand-in refuses — it was never measured under a 240 px edge —
    // as a browser's encoder can fail on a phone short of memory.
    armerManipulateurMesure({ source: { width: 230, height: 230 } }, 'web');

    const out = await shotFromAsset(nativeImageSource, { uri: 'blob:page/petite', mimeType: 'image/jpeg' });

    expect(out.kind, 'precondition: the photo was refused').toBe('refused');
    const faites = urlsWebDonnees();
    // 1 the decode · 2 the render · 3 the paper — the save that failed made none
    expect(faites, 'precondition: three copies were made').toHaveLength(3);
    expect(trie(liberes), `made ${JSON.stringify(faites)}, freed ${JSON.stringify(liberes)}`).toEqual(trie(faites));
  });
});

/** The budget ladder, its copies numbered: `panne` names the save or the step that fails. */
interface Copie { readonly nom: string; readonly width: number; readonly height: number; readonly base64?: string }
function atelier(panne: { readonly save?: number; readonly resize?: number }) {
  const faites: string[] = [];
  const liberees: string[] = [];
  let saves = 0;
  let pas = 0;
  // a valid JPEG over the budget: every save is refused until the floor
  const lourd = bytesToBase64(jpegDeTaille(1280, 960, PHOTO_LADDER.budgetBytes + 4_096));
  return {
    faites,
    liberees,
    save: async (im: Copie): Promise<Copie> => {
      saves += 1;
      if (saves === panne.save) throw new Error('the browser could not encode this save');
      faites.push(`s${saves}`);
      return { nom: `s${saves}`, width: im.width, height: im.height, base64: lourd };
    },
    resize: async (im: Copie, step: ResizeAction): Promise<Copie> => {
      pas += 1;
      if (pas === panne.resize) throw new Error('the browser could not render the smaller image');
      faites.push(`i${pas}`);
      const width = step.resize.width ?? Math.round((im.width * step.resize.height!) / im.height);
      return { nom: `i${pas}`, width, height: Math.round((im.height * width) / im.width) };
    },
    liberer: (c: Copie): void => {
      liberees.push(c.nom);
    },
  };
}

describe('CARTE-PHOTO-2 — the budget ladder lets go of what it made when a save or a step fails', () => {
  it.each([
    ['a save fails after two were refused', { save: 3 }],
    ['the step down fails after the four saves at the first edge were refused', { resize: 1 }],
    ['a save fails at the smaller edge, after the step down', { save: 5 }],
  ] as const)('%s: every save and every smaller image it made is freed, each once — never the image it was handed', async (_quoi, panne) => {
    const a = atelier(panne);
    const premiere: Copie = { nom: 'premiere', width: 1280, height: 960 };

    await expect(saveWithinBudget(premiere, PHOTO_LADDER, a.save, a.resize, a.liberer)).rejects.toThrow();

    expect(a.faites.length, 'precondition: the ladder made copies before it failed').toBeGreaterThan(0);
    expect(trie(a.liberees), `made ${JSON.stringify(a.faites)}, freed ${JSON.stringify(a.liberees)}`).toEqual(trie(a.faites));
    expect(a.liberees, 'the image it was handed is its caller\'s to free').not.toContain('premiere');
  });
});

describe('CARTE-PHOTO-2 — a render is released whole: its object URL and its canvas', () => {
  it('a picture the library rendered is released (URL and canvas); a save, which holds only a URL, has that URL freed; a data URI holds nothing', () => {
    // The shape of the library's web image (ImageManipulatorImageRef.web.ts):
    // its release() frees its object URL and empties its canvas.
    const toile = { width: 1280, height: 960 };
    let liberations = 0;
    const rendu = {
      uri: 'blob:double/rendu-x',
      canvas: toile,
      release(): void {
        liberations += 1;
        URL.revokeObjectURL(this.uri);
        toile.width = 0;
        toile.height = 0;
      },
    };

    libererImage(rendu);
    expect(liberations, 'the render was not released').toBe(1);
    expect(toile, 'its canvas still holds the picture').toEqual({ width: 0, height: 0 });
    expect(liberes, 'its URL is freed once, by its own release').toEqual(['blob:double/rendu-x']);

    libererImage({ uri: 'blob:double/sauvegarde-y', width: 1280, height: 960 });
    expect(liberes).toEqual(['blob:double/rendu-x', 'blob:double/sauvegarde-y']);

    libererImage({ uri: 'data:image/jpeg;base64,AAAA' });
    expect(liberes, 'a data URI holds nothing to free').toHaveLength(2);
  });
});
