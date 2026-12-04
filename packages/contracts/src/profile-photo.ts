import { z } from 'zod';

export const profilePhotoLimits = {
  bytes: 4_000_000,
  pixels: 32_000_000,
  side: 8192,
  minimumPortraitWidth: 240,
  minimumPortraitHeight: 320,
} as const;

export const profilePhotoVariantSchema = z.enum(['avatar', 'discovery']);
export type ProfilePhotoVariant = z.infer<typeof profilePhotoVariantSchema>;

export const photoFocalPointSchema = z.strictObject({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});
export type PhotoFocalPoint = z.infer<typeof photoFocalPointSchema>;

export const photoOperationSchema = z.strictObject({
  operationId: z.uuid(),
  version: z.int().positive().max(2147483647),
});

export const photoUploadSchema = photoOperationSchema.extend({
  focal: photoFocalPointSchema,
});

export const profilePhotoStateSchema = z.object({
  version: z.int().nonnegative(),
  photoId: z.uuid().nullable(),
});
export type ProfilePhotoState = z.infer<typeof profilePhotoStateSchema>;

export const profilePhotoResultSchema = z.object({
  status: z.enum(['saved', 'superseded', 'profile-conflict', 'unknown']),
  current: profilePhotoStateSchema,
});

export const profilePhotoErrorSchema = z.enum([
  'too-large',
  'too-small',
  'dimensions',
  'invalid-image',
  'unsupported-format',
  'invalid-request',
  'forbidden',
  'unavailable',
  'session-changed',
]);
export type ProfilePhotoError = z.infer<typeof profilePhotoErrorSchema>;

const cropSpecs = {
  avatar: { width: 1, height: 1, outputScale: 256 },
  discovery: { width: 3, height: 4, outputScale: 240 },
};

export function cropProfilePhoto(
  imageWidth: number,
  imageHeight: number,
  focal: PhotoFocalPoint,
  variant: ProfilePhotoVariant,
) {
  const ratio = cropSpecs[variant];
  const scale = Math.floor(Math.min(imageWidth / ratio.width, imageHeight / ratio.height));
  const width = ratio.width * scale;
  const height = ratio.height * scale;
  const outputScale = Math.min(ratio.outputScale, scale);
  return {
    left: Math.max(0, Math.min(imageWidth - width, Math.round(focal.x * imageWidth - width / 2))),
    top: Math.max(
      0,
      Math.min(imageHeight - height, Math.round(focal.y * imageHeight - height / 2)),
    ),
    width,
    height,
    outputWidth: ratio.width * outputScale,
    outputHeight: ratio.height * outputScale,
  };
}
