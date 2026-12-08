/**
 * The « prêt » photo flow after the photo is chosen — the image pipeline that
 * decodes and cleans it, the upload-only seam and the parcel loop. It is the
 * heaviest part of the supplier page and the least opened, so the page loads
 * it the first time a photo is chosen, never at first load (founder choice 17:
 * make room on the page first). The sheet itself opens from feuille-photo.ts,
 * inside the tap.
 */
export { shotsFromAssets } from '../studio/pick';
export { nativeImageSource } from '../studio/pick-native';
export { bytesFromUri } from '../supply/uri-bytes';
export { resolveReadinessUpload } from './media-upload';
export { pretColis } from './pret-colis';
