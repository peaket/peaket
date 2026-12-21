// 로컬 demo용 이미지 파생본 생성기.
// 원본은 `tools/local/demo-assets/raw/`의 PNG(디자인 보드 캡처)이고, 파생본은 웹이 바로 서빙하는
// `apps/web/public/production/<imageId>/<width>.<avif|webp>`, `apps/web/public/banner/<imageId>/...`,
// `apps/web/public/demo/venues/*.webp`, `apps/web/public/demo/goods/banner.webp`다.
// 규격은 docs/frontend.md §5.14.1·ADR-0199(320·640·960·1280 폭, AVIF 먼저 WebP 대체)를 따른다.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEMO_IMAGE_IDS } from './demo-image-ids.mjs';

const require = createRequire(new URL('../../services/core-svc/package.json', import.meta.url));
const sharp = require('sharp');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RAW = join(ROOT, 'tools', 'local', 'demo-assets', 'raw');
const PUBLIC = join(ROOT, 'apps', 'web', 'public');
const WIDTHS = [320, 640, 960, 1280];

/** 공연 이미지(포스터·상세)와 홈 배너. id는 데모 시드·DB 행과 같은 고정 UUID다. */
export const IMAGE_ASSETS = [
  { kind: 'production', productionKey: 'e1', id: DEMO_IMAGE_IDS.productions.e1.poster, source: 'e1-poster.png', alt: 'LUMEN 콘서트 2026 서울 포스터', role: 'poster' },
  { kind: 'production', productionKey: 'e2', id: DEMO_IMAGE_IDS.productions.e2.poster, source: 'e2-poster.png', alt: '가을 야외 페스티벌 포스터', role: 'poster' },
  { kind: 'production', productionKey: 'e3', id: DEMO_IMAGE_IDS.productions.e3.poster, source: 'e3-poster.png', alt: '소극장 뮤지컬 포스터', role: 'poster' },
  { kind: 'production', productionKey: 'e4', id: DEMO_IMAGE_IDS.productions.e4.poster, source: 'e4-poster.png', alt: '팬미팅 포스터', role: 'poster' },
  { kind: 'production', productionKey: 'e1', id: DEMO_IMAGE_IDS.productions.e1.detail, source: 'venue-arena.png', alt: '피켓 아레나 전경', role: 'detail' },
  { kind: 'production', productionKey: 'e2', id: DEMO_IMAGE_IDS.productions.e2.detail, source: 'venue-outdoor.png', alt: '피켓 야외무대 전경', role: 'detail' },
  { kind: 'production', productionKey: 'e3', id: DEMO_IMAGE_IDS.productions.e3.detail, source: 'venue-theater.png', alt: '피켓 소극장 전경', role: 'detail' },
  { kind: 'production', productionKey: 'e4', id: DEMO_IMAGE_IDS.productions.e4.detail, source: 'venue-hall.png', alt: '피켓 홀 전경', role: 'detail' },
  { kind: 'banner', id: DEMO_IMAGE_IDS.banners.e1, source: 'banner-e1.png', alt: 'LUMEN 콘서트 2026 서울 배너' },
  { kind: 'banner', id: DEMO_IMAGE_IDS.banners.e2, source: 'banner-e2.png', alt: '가을 야외 페스티벌 배너' },
  { kind: 'banner', id: DEMO_IMAGE_IDS.banners.e3, source: 'banner-e3.png', alt: '소극장 뮤지컬 배너' },
];

/** 공연장 대표 이미지(공연 상세 '장소'와 메인 공연장 목록이 쓴다) */
export const VENUE_IMAGES = [
  { slug: 'arena', source: 'venue-arena.png', alt: '피켓 아레나' },
  { slug: 'outdoor', source: 'venue-outdoor.png', alt: '피켓 야외무대' },
  { slug: 'theater', source: 'venue-theater.png', alt: '피켓 소극장' },
  { slug: 'hall', source: 'venue-hall.png', alt: '피켓 홀' },
];

/** 굿즈 스토어 배너 */
export const GOODS_IMAGE = { source: 'goods-banner.png', alt: '피켓 공식 굿즈 스토어' };

async function resizeTo(sourcePath, outPath, width, format) {
  await mkdir(dirname(outPath), { recursive: true });
  const pipeline = sharp(sourcePath).resize({ width, withoutEnlargement: true });
  if (format === 'avif') await pipeline.avif({ quality: 50, effort: 4 }).toFile(outPath);
  else await pipeline.webp({ quality: 72, effort: 5 }).toFile(outPath);
}

/** 파생본을 모두 만들고 manifest를 돌려준다. 같은 입력이면 덮어쓴다(멱등). */
export async function buildDemoImages({ raw = RAW, publicDir = PUBLIC } = {}) {
  const manifest = { images: [], venues: [], goods: null };
  for (const asset of IMAGE_ASSETS) {
    const sourcePath = join(raw, asset.source);
    const meta = await sharp(sourcePath).metadata();
    const widths = WIDTHS.filter((w) => w <= meta.width);
    for (const width of widths) {
      for (const format of ['avif', 'webp']) {
        await resizeTo(sourcePath, join(publicDir, asset.kind, asset.id, `${width}.${format}`), width, format);
      }
    }
    manifest.images.push({ ...asset, width: meta.width, height: meta.height, widths });
  }
  for (const venue of VENUE_IMAGES) {
    const sourcePath = join(raw, venue.source);
    const meta = await sharp(sourcePath).metadata();
    const out = join(publicDir, 'demo', 'venues', `${venue.slug}.webp`);
    await mkdir(dirname(out), { recursive: true });
    await sharp(sourcePath).resize({ width: Math.min(1280, meta.width) }).webp({ quality: 80, effort: 5 }).toFile(out);
    manifest.venues.push({ ...venue, width: Math.min(1280, meta.width), height: Math.round((meta.height / meta.width) * Math.min(1280, meta.width)) });
  }
  {
    const sourcePath = join(raw, GOODS_IMAGE.source);
    const meta = await sharp(sourcePath).metadata();
    const width = Math.min(1600, meta.width);
    const out = join(publicDir, 'demo', 'goods', 'banner.webp');
    await mkdir(dirname(out), { recursive: true });
    await sharp(sourcePath).resize({ width }).webp({ quality: 80, effort: 5 }).toFile(out);
    manifest.goods = { ...GOODS_IMAGE, width, height: Math.round((meta.height / meta.width) * width) };
  }
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const manifest = await buildDemoImages();
  const out = join(ROOT, 'tools', 'local', 'demo-assets', 'manifest.json');
  await writeFile(out, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`파생본 ${manifest.images.length}장·공연장 ${manifest.venues.length}곳·굿즈 배너 1장을 만들었다. manifest: ${out}`);
}
