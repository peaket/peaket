// F-10-2 후기 사진 최소 크기 검사(계획 docs/review/plans/F-10-2.md E2·§3, docs/data.md §2 review_image,
// docs/api/openapi.yaml createReviewImage 422 TOO_SMALL, IR-14).
// 후기 사진은 짧은 변 320px 이상만 받는다. 319px는 TOO_SMALL로 거절하고 320px 경계는 받는다.
// Docker 없이 sharp로 만든 작은 PNG를 processImage에 직접 넣는다.
import sharp from 'sharp';
import { describe, expect, test } from 'vitest';
import { processImage } from '../src/image-worker/process.js';

async function png(width: number, height: number): Promise<Uint8Array> {
  const out = await sharp({ create: { width, height, channels: 3, background: { r: 20, g: 40, b: 60 } } })
    .png()
    .toBuffer();
  return new Uint8Array(out);
}

describe('F-10-2 후기 사진 최소 크기', () => {
  test('F-10-2 후기 사진은 짧은 변 320px 미만을 TOO_SMALL로 거절한다 [ASVS v5.0.0-5.2.2]', async () => {
    const out = await processImage({ bytes: await png(400, 319), kind: 'IMAGE_KIND_REVIEW_PHOTO', maxPixels: 40_000_000 });
    expect(out).toMatchObject({ status: 'REJECTED', reason: 'TOO_SMALL' });
  });

  test('F-10-2 후기 사진 짧은 변 320px 경계는 받고 240px WebP만 만든다 [ASVS v5.0.0-5.1.1]', async () => {
    const out = await processImage({ bytes: await png(400, 320), kind: 'IMAGE_KIND_REVIEW_PHOTO', maxPixels: 40_000_000 });
    expect(out.status).toBe('ACCEPTED');
    if (out.status !== 'ACCEPTED') return;
    expect(out.width).toBe(400);
    expect(out.height).toBe(320);
    expect([...out.derivatives.keys()]).toEqual(['240.webp']);
  });

  test('F-10-2 공연 이미지는 짧은 변 320px 규칙을 적용하지 않는다 [ASVS v5.0.0-5.1.1]', async () => {
    const out = await processImage({ bytes: await png(400, 319), kind: 'IMAGE_KIND_PRODUCTION', maxPixels: 40_000_000 });
    expect(out.status).toBe('ACCEPTED');
    if (out.status !== 'ACCEPTED') return;
    expect([...out.derivatives.keys()]).toEqual(['320.avif', '320.webp']);
  });
});
