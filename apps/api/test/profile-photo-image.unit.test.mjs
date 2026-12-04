import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { cropProfilePhoto } from '@tender/contracts';
import { processProfilePhoto } from '../dist/profile/photo/photo-image.js';

test('both crops follow the focal point and preserve the available resolution', () => {
  assert.deepEqual(cropProfilePhoto(1000, 400, { x: 1, y: 0 }, 'avatar'), {
    left: 600,
    top: 0,
    width: 400,
    height: 400,
    outputWidth: 256,
    outputHeight: 256,
  });
  assert.deepEqual(cropProfilePhoto(1000, 400, { x: 1, y: 0 }, 'discovery'), {
    left: 700,
    top: 0,
    width: 300,
    height: 400,
    outputWidth: 300,
    outputHeight: 400,
  });
});

test('processing applies orientation, clears metadata, and emits both WebP sizes', async () => {
  const input = await sharp({
    create: { width: 400, height: 320, channels: 3, background: '#135643' },
  })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const result = await processProfilePhoto(input, { x: 0.5, y: 0.5 });
  for (const [variant, width, height] of [
    ['avatar', 256, 256],
    ['discovery', 300, 400],
  ]) {
    const meta = await sharp(result[variant]).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, width);
    assert.equal(meta.height, height);
    assert.equal(meta.exif, undefined);
    assert.equal(meta.orientation, undefined);
  }
});

test('processing rejects spoofed, animated, undersized, and oversized input', async () => {
  const focal = { x: 0.5, y: 0.5 };
  await assert.rejects(processProfilePhoto(Buffer.from('not a jpeg'), focal), {
    code: 'invalid-image',
  });
  const image = (width, height) =>
    sharp({ create: { width, height, channels: 3, background: 'white' } })
      .png()
      .toBuffer();
  await assert.rejects(processProfilePhoto(await image(239, 320), focal), { code: 'too-small' });
  await assert.rejects(processProfilePhoto(await image(8193, 320), focal), { code: 'dimensions' });
  await assert.rejects(processProfilePhoto(Buffer.alloc(4_000_001), focal), { code: 'too-large' });
  const gif = await sharp(await image(320, 400))
    .gif()
    .toBuffer();
  await assert.rejects(processProfilePhoto(gif, focal), { code: 'unsupported-format' });
});

test('rejects a single-frame WebP that is marked as an animation', async () => {
  const width = 320;
  const height = 400;
  const still = await sharp({ create: { width, height, channels: 3, background: 'white' } })
    .webp()
    .toBuffer();
  const chunk = (tag, data) => {
    const header = Buffer.alloc(8);
    header.write(tag);
    header.writeUInt32LE(data.length, 4);
    return Buffer.concat([header, data, Buffer.alloc(data.length % 2)]);
  };
  const features = Buffer.alloc(10);
  features[0] = 2;
  features.writeUIntLE(width - 1, 4, 3);
  features.writeUIntLE(height - 1, 7, 3);
  const frame = Buffer.alloc(16);
  frame.writeUIntLE(width - 1, 6, 3);
  frame.writeUIntLE(height - 1, 9, 3);
  frame.writeUIntLE(100, 12, 3);
  const animated = chunk(
    'RIFF',
    Buffer.concat([
      Buffer.from('WEBP'),
      chunk('VP8X', features),
      chunk('ANIM', Buffer.alloc(6)),
      chunk('ANMF', Buffer.concat([frame, still.subarray(12)])),
    ]),
  );
  assert.deepEqual((await sharp(animated).metadata()).delay, [100]);
  await assert.rejects(processProfilePhoto(animated, { x: 0.5, y: 0.5 }), {
    code: 'unsupported-format',
  });
});
