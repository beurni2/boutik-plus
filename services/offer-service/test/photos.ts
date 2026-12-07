import { ProductAssetsSchema, type ProductAssets } from '@platform/contracts';

/**
 * A VALID PHOTO SET, shaped and checked by the canon's own ProductAssets
 * schema. The founder's rule: a product with no photo is not on sale until
 * one is added. So every test that needs a product SERVED seeds it with this
 * set; a test about the photo-less case leaves it out on purpose.
 */
const ref = (r: string) => ({ ref: r, sha256: 'a'.repeat(64), mimeType: 'image/jpeg' });

export const PHOTOS: ProductAssets = ProductAssetsSchema.parse({
  masterRef: ref('private/master/capture-photos'),
  heroSquare: ref('media/aaaaaaaa-1111-4111-8111-111111111111'),
  heroVertical: ref('media/aaaaaaaa-2222-4222-8222-222222222222'),
  proof: ref('media/aaaaaaaa-3333-4333-8333-333333333333'),
  detail: [],
  hashes: ['a'.repeat(64)],
  processingVersion: 'premium-frame.v1',
});
