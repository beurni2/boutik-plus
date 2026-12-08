import type { PickedAsset } from '../studio/pick';

/**
 * The photo sheet for « Choisir la photo du colis », opened inside his tap.
 *
 * A browser shows a file sheet only while the tap is fresh. The rest of the
 * « prêt » flow loads on first use (pret-flux.ts), so the sheet must never
 * wait for it: on a slow line the tap would open nothing. This file holds the
 * one call, with the options `nativeImageSource.pickManyFromLibrary(1)` uses,
 * and stays in the page's first load; what follows the choice loads after.
 *
 * `expo-image-picker` is required inside the call, as in studio/pick-native.ts
 * and for the same reason: an installed build that lacks the native module
 * must still start.
 */
type PickerModule = typeof import('expo-image-picker');
declare const require: (id: string) => unknown;

export async function ouvrirFeuillePhoto(): Promise<readonly PickedAsset[] | null> {
  const result = await (require('expo-image-picker') as PickerModule).launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: 1,
    orderedSelection: true,
  });
  if (result.canceled) return null;
  return result.assets.map((asset) => ({ uri: asset.uri, mimeType: asset.mimeType, fileName: asset.fileName }));
}
