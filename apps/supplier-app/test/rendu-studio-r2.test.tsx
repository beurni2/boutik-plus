import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react-test-renderer';
import { mountEcran, wiredEnv, type Screen } from './rendu';
import { armerManipulateur } from './doubles/expo-image-manipulator';
import { armerLectureDataUri, desarmerLecture } from './doubles/expo-file-system';
import { armerSelecteur, desarmerSelecteur } from './doubles/expo-image-picker';
import { armerPermissionCamera } from './doubles/expo-camera';
import { S26StudioReal, type CaptureSet } from '../src/v2/studio-real';
import { StudioShoot as StudioShootWeb } from '../src/v2/studio-shoot.web';
import { ToastStack } from '../src/v2/components';
import { bytesToBase64 } from '../src/studio/normalization';
import { t } from '../src/i18n';
import type { A } from '../src/v2/machine';

/**
 * BOUTIK-R2 phase 5c — the photo Studio in the new look (pack F-10), walked.
 * The restyle moved every control of the Studio onto the kit; these walks
 * prove each one still reaches its next step: « Retirer » takes off the photo
 * it names, « Continuer » carries the photos he kept in his order, a photo
 * that cannot be proven clean leaves « Réessayer » and « Retour », and on the
 * web page « Choisir des photos », the drop pane and « Retour » are each wired.
 *
 * Only native boundaries are doubled (picker, image library, file read,
 * camera permission). Bound: nothing here claims how anything LOOKS.
 */

/** A minimal baseline JPEG the app's REAL strip and EXIF check accept. */
const seg = (marker: number, body: readonly number[]): number[] => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
const JPEG = new Uint8Array([
  0xff, 0xd8,
  ...seg(0xdb, [0x00, ...Array.from({ length: 64 }, (_, i) => (i % 16) + 1)]),
  ...seg(0xc0, [8, 0, 16, 0, 16, 1, 0x11, 0]),
  ...seg(0xc4, [0x00, ...Array.from({ length: 16 }, () => 0), 0x05]),
  ...seg(0xda, [1, 0, 0, 0, 63, 0]),
  0x12, 0x34, 0x56,
  0xff, 0xd9,
]);
/** `n` files from his gallery, each with its own address, numbered from `de`. */
const choix = (n: number, de = 1) =>
  Array.from({ length: n }, (_, i) => ({ uri: `file:///galerie/photo-${de + i}.jpg`, mimeType: 'image/jpeg', fileName: `photo-${de + i}.jpg` }));

const compteur = (n: number): string => t('studio.compteur').replace('{n}', String(n)).replace('{max}', '4');
const MINIMUM = t('studio.minimum').replace('{min}', '3');

beforeEach(() => {
  wiredEnv();
  armerManipulateur({ base64: bytesToBase64(JPEG), width: 1280, height: 1280 });
  armerLectureDataUri();
  armerPermissionCamera({ granted: true, canAskAgain: true, status: 'granted' });
});
afterEach(() => {
  armerManipulateur(null);
  desarmerLecture();
  desarmerSelecteur();
});

function studio(): { screen: Promise<Screen>; actes: A[]; gardees: CaptureSet[] } {
  const actes: A[] = [];
  const gardees: CaptureSet[] = [];
  return {
    screen: mountEcran(<S26StudioReal d={(a) => actes.push(a)} onApproved={(set) => gardees.push(set)} />),
    actes,
    gardees,
  };
}

describe('the Studio in the new look: every act still reaches its next step', () => {
  it('« Retirer » takes off the photo it names; below three, « Continuer » gives way to the sentence; « Continuer » carries his photos in his order', async () => {
    const s = studio();
    const screen = await s.screen;
    armerSelecteur(choix(3));
    await screen.press(t('studio.depuis_telephone'));
    await screen.settle();
    expect(screen.shows(compteur(3)), 'three photos in').toBe(true);
    expect(screen.canPress(t('studio.continuer'))).toBe(true);

    // The second photo's « Retirer ».
    await screen.press(t('studio.retirer'), 1);
    expect(screen.shows(compteur(2)), 'one photo off').toBe(true);
    expect(screen.canPress(t('studio.continuer')), 'two photos are not enough to go on').toBe(false);
    expect(screen.shows(MINIMUM), 'the sentence says how many are needed').toBe(true);

    armerSelecteur(choix(1, 4));
    await screen.press(t('studio.depuis_telephone'));
    await screen.settle();
    expect(screen.shows(compteur(3))).toBe(true);
    await screen.press(t('studio.continuer'));
    expect(s.gardees.map((g) => g.photos.map((p) => p.masterUri)), 'the photos he kept, in his order, without the one he took off').toEqual([
      ['file:///galerie/photo-1.jpg', 'file:///galerie/photo-3.jpg', 'file:///galerie/photo-4.jpg'],
    ]);
    expect(s.actes).toEqual([{ t: 'STUDIO_APPROVE' }]);
    screen.unmount();
  });

  it('a photo that cannot be proven clean: the page says so, « Réessayer » starts the Studio again, and « Retour » leaves', async () => {
    // Bytes the app's own strip cannot read: the funnel fails closed.
    armerManipulateur({ base64: '', width: 1280, height: 1280 });
    const s = studio();
    const screen = await s.screen;
    armerSelecteur(choix(3));
    await screen.press(t('studio.depuis_telephone'));
    await screen.settle();
    expect(screen.texts().some((x) => x.startsWith(t('studio.echec'))), `the failure is said. On screen: ${JSON.stringify(screen.texts())}`).toBe(true);
    expect(screen.canPress(t('studio.continuer')), 'nothing to continue with').toBe(false);

    await screen.press(t('publier.reessayer'));
    expect(screen.shows(compteur(0)), 'back in the Studio, with no photo').toBe(true);
    expect(screen.canPress(t('studio.depuis_telephone')), 'and he can choose again').toBe(true);

    await screen.press(t('studio.depuis_telephone'));
    await screen.settle();
    expect(screen.canPress(t('publier.reessayer')), 'on the failure page again').toBe(true);
    await screen.press('Retour');
    expect(s.actes, '« Retour » on the failure page leaves the Studio').toEqual([{ t: 'BACK' }]);
    screen.unmount();
  });

  it('the camera not yet allowed: « Autoriser la caméra » is there to press, and « Retour » leaves; blocked, it says where to allow it and offers no dead button', async () => {
    armerPermissionCamera({ granted: false, canAskAgain: true, status: 'undetermined' });
    let s = studio();
    let screen = await s.screen;
    expect(screen.shows(t('studio.permission'))).toBe(true);
    expect(screen.canPress(t('studio.autoriser')), '« Autoriser la caméra » is present and pressable').toBe(true);
    await screen.press('Retour');
    expect(s.actes).toEqual([{ t: 'BACK' }]);
    screen.unmount();

    armerPermissionCamera({ granted: false, canAskAgain: false, status: 'denied' });
    s = studio();
    screen = await s.screen;
    expect(screen.shows(t('studio.permission_bloquee'))).toBe(true);
    expect(screen.canPress(t('studio.autoriser')), 'no button that can never work').toBe(false);
    await screen.press('Retour');
    expect(s.actes).toEqual([{ t: 'BACK' }]);
    screen.unmount();
  });

  it('a thumbnail opens his photo full screen, named; a tap on it closes it and he is back in the Studio', async () => {
    const s = studio();
    const screen = await s.screen;
    armerSelecteur(choix(3));
    await screen.press(t('studio.depuis_telephone'));
    await screen.settle();
    const nom = t('studio.photo_n').replace('{n}', '2');
    // The thumbnail is a picture with a name and no words: pressed the way a screen reader names it.
    const vignette = screen.tree.root.findAll((x) => typeof x.props['onPress'] === 'function' && x.props['accessibilityLabel'] === nom)[0];
    if (vignette === undefined) throw new Error(`no thumbnail named « ${nom} »`);
    await act(async () => { (vignette.props['onPress'] as () => void)(); });
    await screen.settle();
    expect(screen.shows(nom), 'the open photo says which one it is').toBe(true);
    await screen.press(nom);
    expect(screen.shows(nom), 'one tap closes it').toBe(false);
    expect(screen.canPress(t('studio.continuer')), 'back in the Studio with his three photos').toBe(true);
    screen.unmount();
  });

  it('« Retour » at the top of the Studio leaves it', async () => {
    const s = studio();
    const screen = await s.screen;
    await screen.press('Retour');
    expect(s.actes).toEqual([{ t: 'BACK' }]);
    screen.unmount();
  });
});

describe('the Studio on the web page: each control is wired', () => {
  const monter = (appels: string[]): Promise<Screen> =>
    mountEcran(
      <StudioShootWeb
        banner={null}
        subtitle={compteur(0)}
        busy={{ current: false }}
        assezDePhotos={false}
        onPick={() => appels.push('choisir')}
        onDropAssets={() => appels.push('deposer')}
        onShot={() => {}}
        onFailed={() => {}}
        onBack={() => appels.push('retour')}
      />,
    );
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it('on a touch screen the pane says nothing, and a screen reader still names it by its act', async () => {
    const screen = await monter([]);
    expect(screen.shows(t('studio.glisser_ici')), 'no « glissez » where nothing can be dragged').toBe(false);
    expect(screen.sansNom(), 'every control of the Studio has a name').toEqual([]);
    screen.unmount();
  });

  it('« Choisir des photos », the drop pane and « Retour » each do their one thing', async () => {
    // A computer with a mouse: the pane invites a drop, in words.
    (globalThis as { window?: unknown }).window = { matchMedia: () => ({ matches: true }) };
    const appels: string[] = [];
    const screen = await monter(appels);
    await screen.press(t('studio.depuis_telephone'));
    expect(appels).toEqual(['choisir']);
    await screen.press(t('studio.glisser_ici'));
    expect(appels, 'a tap on the pane opens the same choice').toEqual(['choisir', 'choisir']);
    await screen.press('Retour');
    expect(appels).toEqual(['choisir', 'choisir', 'retour']);
    screen.unmount();
  });
});

describe('a short confirmation over the page', () => {
  it('says its words, and takes no press away from the page under it', async () => {
    const screen = await mountEcran(<ToastStack toasts={[{ id: 1, m: 'Photo ajoutée' }, { id: 2, m: 'Prix enregistré' }]} />);
    expect(screen.texts()).toEqual(['Photo ajoutée', 'Prix enregistré']);
    expect(screen.tree.root.findAll((x) => x.props['pointerEvents'] === 'none').length, 'it lets every press through').toBeGreaterThan(0);
    screen.unmount();
  });
});
