import sharp from 'sharp';
import {
  cropProfilePhoto,
  profilePhotoLimits,
  type PhotoFocalPoint,
  type ProfilePhotoError,
  type ProfilePhotoVariant,
} from '@tender/contracts';

export class PhotoError extends Error {
  constructor(readonly code: ProfilePhotoError) {
    super(code);
  }
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function animatedPng(bytes: Buffer) {
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const kind = bytes.toString('ascii', offset + 4, offset + 8);
    if (kind === 'acTL') return true;
    if (kind === 'IDAT' || kind === 'IEND') return false;
    offset += 12 + bytes.readUInt32BE(offset);
  }
  return false;
}

function checkSignature(bytes: Buffer) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (bytes.subarray(0, 8).equals(pngSignature)) {
    if (animatedPng(bytes)) throw new PhotoError('unsupported-format');
    return 'png';
  }
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
    return 'webp';
  if (bytes.toString('ascii', 0, 3) === 'GIF' || bytes.toString('ascii', 4, 8) === 'ftyp')
    throw new PhotoError('unsupported-format');
  throw new PhotoError('invalid-image');
}

export async function processProfilePhoto(bytes: Buffer, focal: PhotoFocalPoint) {
  if (bytes.length > profilePhotoLimits.bytes) throw new PhotoError('too-large');
  const format = checkSignature(bytes);
  try {
    const meta = await sharp(bytes, { limitInputPixels: false }).metadata();
    if (meta.format !== format) throw new PhotoError('invalid-image');
    if ((meta.pages ?? 1) !== 1 || meta.delay?.length) throw new PhotoError('unsupported-format');
    const { width, height } = meta.autoOrient;
    if (
      width > profilePhotoLimits.side ||
      height > profilePhotoLimits.side ||
      width * height > profilePhotoLimits.pixels
    )
      throw new PhotoError('dimensions');
    const portrait = cropProfilePhoto(width, height, focal, 'discovery');
    if (
      portrait.width < profilePhotoLimits.minimumPortraitWidth ||
      portrait.height < profilePhotoLimits.minimumPortraitHeight
    )
      throw new PhotoError('too-small');

    const transform = (variant: ProfilePhotoVariant) => {
      const { outputWidth, outputHeight, ...extract } = cropProfilePhoto(
        width,
        height,
        focal,
        variant,
      );
      return sharp(bytes, { limitInputPixels: profilePhotoLimits.pixels, failOn: 'warning' })
        .autoOrient()
        .extract(extract)
        .resize(outputWidth, outputHeight)
        .webp({ quality: 85 })
        .toBuffer();
    };
    return { avatar: await transform('avatar'), discovery: await transform('discovery') };
  } catch (error) {
    if (error instanceof PhotoError) throw error;
    throw new PhotoError('invalid-image');
  }
}
