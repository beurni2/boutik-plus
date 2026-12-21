import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import { libererImage, surPapier } from './papier';
import { PHOTO_LADDER, saveWithinBudget, type ResizeAction } from './normalization';
import type { ImageSourcePort } from './pick';

/**
 * STUDIO-PICK-1 — THE NATIVE HALF, kept in its own file for one reason: a
 * module that imports `expo-image-picker` cannot be loaded in node, and the
 * decisions worth testing must be loadable in node.
 *
 * `capture.ts` is the cautionary case — it is proved today by GREPPING ITS
 * SOURCE, because its native import makes it unimportable in a test. That is
 * exactly the shape the founder ruled against (*"a decision that renders
 * differently should be a function that returns a value, not a shape a test
 * can only describe"*). So `pick.ts` holds the orchestration and every decision
 * and imports nothing native; this file holds three native calls and no
 * branching at all. Its verbs are proven against the library's boundary in
 * `test/fond-papier.test.ts` (MEDIA-PORTE-1); the pixels are the device's.
 *
 * **`expo-image-picker` IS REQUIRED LAZILY, AND THAT IS A CORRECTNESS RULE, NOT
 * A PERFORMANCE ONE** (device incident 2026-07-25, white screen at boot).
 *
 * The preview channel ships **JS-only OTA updates** (`eas update`). A native
 * module reaches a phone ONLY in a new binary. `expo-image-picker` entered
 * `package.json` in a JS-only slice, so it is **absent from every already-
 * installed build** — and the moment a top-level `import` of it entered the boot
 * graph (`AppV2 → studio-real → pick-native`), the bundle threw before React
 * mounted anything. **A white screen, on the device-pass build, from an import
 * line.**
 *
 * Requiring it inside the call keeps it off the boot path entirely: the app
 * starts, and only tapping « Choisir une photo » touches it. On a
 * binary that lacks the module that tap lands in the Studio's designed `failed`
 * state instead of killing the app. **The real fix is a new native build; this
 * is what makes the app usable until he installs one.**
 */
type PickerModule = typeof import('expo-image-picker');
declare const require: (id: string) => unknown;
let pickerModule: PickerModule | null = null;
/** Loaded on first use, never at import. The cache keeps it to one resolve. */
function imagePicker(): PickerModule {
  pickerModule ??= require('expo-image-picker') as PickerModule;
  return pickerModule;
}

/**
 * The real port. Thin by design — every decision worth testing was lifted out
 * of it, so what remains is three native calls and no branching.
 *
 * `manipulate()` accepts `string | SharedRef<'image'>` and `ImageRef` IS a
 * `SharedRef<'image'>` (`expo-image-manipulator@14.0.8`,
 * `build/ImageManipulator.types.d.ts:118`, `build/ImageRef.d.ts`), so the
 * decoded image is handed straight to the encode step — **one decode, not two**,
 * which matters on a 2 GB Android holding a 12 MP bitmap.
 *
 * `SaveFormat.JPEG` is pinned here as at the three capture sites: the
 * manipulator decodes to a platform bitmap and re-encodes, so whatever the
 * library file was — HEIC included — the strip only ever sees JPEG.
 */
export const nativeImageSource: ImageSourcePort = {
  async pickManyFromLibrary(max: number) {
    // MULTI-SELECT (STUDIO-BATCH-1). On web this renders an <input multiple>;
    // on native the OS sheet enforces `selectionLimit`. The limit here is UX;
    // the guarantee is `pickShots`/`shotsFromAssets` bounding the batch before
    // any decode (verifier-corrected 2026-07-27: the pick path once forwarded
    // the picker's answer unbounded, so this comment overclaimed).
    const result = await imagePicker().launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: max,
      orderedSelection: true,
    });
    if (result.canceled) return null;
    return result.assets.map((asset) => ({ uri: asset.uri, mimeType: asset.mimeType, fileName: asset.fileName }));
  },
  async decode(uri: string) {
    const image = await ImageManipulator.manipulate(uri).renderAsync();
    return { image, width: image.width, height: image.height };
  },
  async encode(image: unknown, actions: readonly ResizeAction[]) {
    let rendered: ImageRef;
    try {
      const ctx = ImageManipulator.manipulate(image as Parameters<typeof ImageManipulator.manipulate>[0]);
      for (const action of actions) ctx.resize(action.resize);
      // A gallery PNG or WebP can be see-through: laid on paper, never black (F-49).
      rendered = await surPapier(await ctx.renderAsync());
    } finally {
      // CARTE-PHOTO-2 — the decoded picture (the full-size one) was read only
      // to make that render: let go now, made or failed, never held through
      // the ladder's saves.
      libererImage(image as object);
    }
    try {
      // Its role is not known yet (proof, detail, or a readiness proof): held to
      // the full-view row. A smaller edge resizes this render, never the file.
      const saved = await saveWithinBudget(
        rendered,
        PHOTO_LADDER,
        (image, compress) => image.saveAsync({ compress, format: SaveFormat.JPEG, base64: true }),
        (image, step) => ImageManipulator.manipulate(image).resize(step.resize).renderAsync(),
        libererImage,
      );
      // Only its bytes leave here: the save itself goes once they are read.
      const out = { base64: saved.base64 ?? '', width: saved.width, height: saved.height };
      libererImage(saved);
      return out;
    } finally {
      libererImage(rendered);
    }
  },
};
