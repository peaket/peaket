// F-07-10 남은 T1: 후기 사진이 실제 image_job → image-worker → S3 순서로 도는지 본다.
// F-10-2가 만든 image_job·S3ImageObjectStore·image-worker(sharo) 규격을 그대로 쓰고, AWS 흉내 서버 moto 5.2.5와
// 실제 PostgreSQL(core_app·core_maintenance)에 붙인다. 사진 파생본은 원본 긴 변이 1,280px보다 작으면 240 하나만 만든다.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { DrizzleImageJobStore, GrpcImageProcessing, ImageJobProcessing, ImageJobWorker, MemoryCdnInvalidation, S3ImageObjectStore } from '../src/modules/catalog/index.js';
import { reviewImageQuarantineKey, type ReviewImageRecord } from '../src/modules/review/domain/review-image.js';
import { ReviewImages } from '../src/modules/review/application/review-images.js';
import { DrizzleReviewStore, reviewMaintenanceTasks } from '../src/modules/review/index.js';
import { buildDist, freePort, SERVICE_DIR, until } from './media-support.js';
import { startPostgres, type PostgresContainer } from './postgres.js';
import { loginFor } from './roles.js';

const REPO = join(SERVICE_DIR, '..', '..');
const MOTO_IMAGE = 'motoserver/moto:5.2.5';
const BUCKET = 'peaket-it-review-worker';
const REGION = 'ap-northeast-2';
const TAG_KEY = 'GuardDutyMalwareScanStatus';
const SCANNER = join(REPO, 'tools', 'local', 'mock-malware-scanner.mjs');
/** 로컬 데모에서 CDN 자리를 대신하는 이미지 출처(ADR-0528) */
const IMAGE_ORIGIN = join(REPO, 'tools', 'local', 'demo-image-origin.mjs');
const AUTH = 'AWS4-HMAC-SHA256 Credential=test/20260101/ap-northeast-1/s3/aws4_request, SignedHeaders=host, Signature=abc';
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const NOW = Date.parse('2026-12-02T05:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
/** 회색조 RGB 8비트 PNG. 헤더만 있는 큰 이미지는 화소 상한을 디코딩 전에 보는 데 쓴다 */
function png(width: number, height: number): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const at = row + 1 + x * 3;
      raw[at] = (x * 7 + y * 13) & 255;
      raw[at + 1] = (x * 3 + y * 5) & 255;
      raw[at + 2] = (x + y) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function pngHeaderOnly(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IEND', Buffer.alloc(0))]);
}
const fileOf = (bytes: Uint8Array, name = 'photo.png', type = 'image/png') => ({ name, type, size: bytes.length, bytes: async () => bytes });

let pg: PostgresContainer;
let admin: Database;
let app: Database;
let maintenance: Database;
let appStore: DrizzleReviewStore;
let maintenanceStore: DrizzleReviewStore;
let jobs: DrizzleImageJobStore;
let objects: ScanningS3Store;
let images: ReviewImages;
let worker: ImageJobWorker | undefined;
let imageWorker: ChildProcess | undefined;
let grpcProcessing: GrpcImageProcessing | undefined;
let imageOrigin: ChildProcess | undefined;
let container = '';
let endpoint = '';
let startFailure: string | undefined;

/** 격리 원본을 쓴 직후 모의 검사기를 한 번 돌린다(운영의 GuardDuty 태그를 흉내) */
class ScanningS3Store extends S3ImageObjectStore {
  scanOnPut = true;
  lastQuarantineKey: string | undefined;
  override async putQuarantine(key: string, bytes: Uint8Array): Promise<void> {
    await super.putQuarantine(key, bytes);
    this.lastQuarantineKey = key;
    if (this.scanOnPut) scanOnce();
  }
}

const url = (key: string) => `${endpoint}/${BUCKET}/${key}`;
function scanOnce(): void {
  execFileSync(process.execPath, [SCANNER, '--endpoint', endpoint, '--bucket', BUCKET, '--once'], { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
async function list(prefix: string): Promise<string[]> {
  const r = await fetch(`${endpoint}/${BUCKET}?list-type=2&prefix=${encodeURIComponent(prefix)}`, { headers: { authorization: AUTH } });
  expect(r.status).toBe(200);
  const xml = await r.text();
  return [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]!).sort();
}
async function get(key: string): Promise<Buffer> {
  const r = await fetch(url(key), { headers: { authorization: AUTH } });
  expect(r.status, `S3 GET ${key}`).toBe(200);
  return Buffer.from(await r.arrayBuffer());
}
async function exists(key: string): Promise<boolean> {
  const r = await fetch(url(key), { method: 'HEAD', headers: { authorization: AUTH } });
  return r.status === 200;
}

beforeAll(async () => {
  try {
    buildDist();
    container = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', MOTO_IMAGE]);
    const mapped = docker(['port', container, '5000/tcp']).split('\n')[0]!.trim();
    endpoint = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
    await until(async () => {
      try {
        return (await fetch(endpoint)).status < 500;
      } catch {
        return false;
      }
    }, 'moto 시작', 30_000);
    expect((await fetch(`${endpoint}/${BUCKET}`, { method: 'PUT' })).status).toBeLessThan(300);

    pg = await startPostgres({ name: process.env.PEAKET_TEST_CONTAINER_PREFIX ? `${process.env.PEAKET_TEST_CONTAINER_PREFIX}pg-review-worker` : undefined });
    await migrateCore(pg.url);
    admin = createDatabase({ url: pg.url, applicationName: 'core-svc-review-worker-int-admin', max: 4 });
    app = await loginFor(admin, pg, 'core_app_review_worker_int', 'core_app', 4);
    maintenance = await loginFor(admin, pg, 'core_maintenance_review_worker_int', 'core_maintenance', 4);
    appStore = new DrizzleReviewStore(app);
    maintenanceStore = new DrizzleReviewStore(maintenance);
    jobs = new DrizzleImageJobStore(app);

    const port = await freePort();
    const base: Record<string, string> = {};
    for (const k of ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE']) if (process.env[k]) base[k] = process.env[k]!;
    imageWorker = spawn(process.execPath, ['dist/image-worker/main.js'], {
      cwd: SERVICE_DIR,
      env: {
        ...base,
        PEAKET_ENV: 'local',
        PEAKET_GRPC_HOST: '127.0.0.1',
        PEAKET_GRPC_PORT: String(port),
        PEAKET_IMAGE_S3_ENDPOINT: endpoint,
        PEAKET_IMAGE_S3_REGION: REGION,
        PEAKET_IMAGE_BUCKET: BUCKET,
        AWS_ACCESS_KEY_ID: 'test',
        AWS_SECRET_ACCESS_KEY: 'test',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    imageWorker.stdout!.on('data', (d) => (output += String(d)));
    imageWorker.stderr!.on('data', (d) => (output += String(d)));
    await until(() => output.includes('image_worker_started') || imageWorker!.exitCode !== null, () => `image-worker 시작 실패:\n${output.slice(-4000)}`, 30_000);
    if (imageWorker.exitCode !== null) throw new Error(`image-worker가 뜨지 않았다(끝 코드 ${imageWorker.exitCode}):\n${output.slice(-4000)}`);

    const clock = fakeClock({ now: NOW });
    objects = new ScanningS3Store({ bucket: BUCKET, region: REGION, endpoint, env: 'ci' });
    grpcProcessing = new GrpcImageProcessing(`127.0.0.1:${port}`);
    worker = new ImageJobWorker({ store: jobs, processing: grpcProcessing, objects, holds: { held: async () => false }, cdn: new MemoryCdnInvalidation(), clock });
    worker.start(20);
    const jobProcessing = new ImageJobProcessing({ store: jobs, clock, waitMs: 20 });
    images = new ReviewImages({ store: appStore, processing: jobProcessing, objects, origin: 'https://img.peaket.test', clock });
  } catch (e) {
    startFailure = e instanceof Error ? e.message : String(e);
  }
}, 240_000);

afterAll(async () => {
  worker?.stop();
  grpcProcessing?.close();
  if (imageWorker && imageWorker.exitCode === null) {
    imageWorker.kill();
    await new Promise((r) => imageWorker!.once('exit', r));
  }
  if (imageOrigin && imageOrigin.exitCode === null) {
    imageOrigin.kill();
    await new Promise((r) => imageOrigin!.once('exit', r));
  }
  await app?.close();
  await maintenance?.close();
  await admin?.close();
  pg?.stop();
  if (container) {
    try {
      docker(['rm', '-f', '-v', container]);
    } catch {
      // 이미 지워졌다
    }
  }
});

const ready = () => {
  if (startFailure) throw new Error(startFailure);
};

describe('F-07-10 후기 사진 image-worker·S3 통합', () => {
  test('IMG-21 [F-07-10] 1,600×1,200 사진은 240·1280 WebP 두 파생본을 S3에 게시하고 READY 행을 남긴다', async () => {
    ready();
    const account = randomUUID();
    const out = await images.upload({ accountId: account, file: fileOf(png(1600, 1200)) });
    expect(out).toMatchObject({ status: 'READY', thumbnailUrl: `https://img.peaket.test/review/${out.imageId}/240.webp` });
    const rows = await appStore.imageRowsByAccount(account);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      imageId: out.imageId,
      status: 'READY',
      width: 1_600,
      height: 1_200,
      thumbKey: `review/${out.imageId}/240.webp`,
      viewKey: `review/${out.imageId}/1280.webp`,
    });
    const keys = [`review/${out.imageId}/240.webp`, `review/${out.imageId}/1280.webp`];
    expect(await list(`review/${out.imageId}/`)).toEqual([...keys].sort());
    for (const key of keys) {
      const bytes = await get(key);
      expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP');
    }
    expect(await list(`staging/review/${out.imageId}/`)).toEqual([]);
    expect(await exists(reviewImageQuarantineKey(out.imageId))).toBe(false);
  });

  test('IMG-22 [F-07-10] 원본 긴 변이 1,280px보다 작으면 image-worker는 240 하나만 만들고, 행의 보기 키도 240이다', async () => {
    ready();
    const account = randomUUID();
    const out = await images.upload({ accountId: account, file: fileOf(png(800, 600)) });
    expect(out.status).toBe('READY');
    expect(await list(`review/${out.imageId}/`)).toEqual([`review/${out.imageId}/240.webp`]);
    expect(await exists(`review/${out.imageId}/1280.webp`)).toBe(false);
    const [row] = await appStore.imageRowsByAccount(account);
    expect(row).toMatchObject({
      status: 'READY',
      width: 800,
      height: 600,
      thumbKey: `review/${out.imageId}/240.webp`,
      viewKey: `review/${out.imageId}/240.webp`,
    });
  });

  test('IMG-23 [F-07-10] 검사 태그가 아직 없으면 503으로 닫고, 행·공개 파생본·격리 원본을 남기지 않는다', async () => {
    ready();
    const account = randomUUID();
    objects.scanOnPut = false;
    try {
      await expect(images.upload({ accountId: account, file: fileOf(png(1200, 900)) })).rejects.toMatchObject({ status: 503 });
    } finally {
      objects.scanOnPut = true;
    }
    expect(await appStore.imageRowsByAccount(account)).toEqual([]);
    const sourceKey = objects.lastQuarantineKey!;
    const imageId = sourceKey.slice('quarantine/review/'.length);
    expect(await list(`review/${imageId}/`)).toEqual([]);
    expect(await exists(sourceKey)).toBe(false);
    // 남은 작업은 다음 정기 정리에서 지울 수 있게 RETRYING이다(60초 뒤 다시 맡긴다)
    expect((await jobs.find(sourceKey))?.status).toBe('RETRYING');
    await admin.db.execute(sql`delete from image_job where source_key = ${sourceKey}`);
  });

  test('IMG-24 [F-07-10] 악성 코드로 검사된 원본은 422 MALWARE로 거절하고 행·공개 파생본을 남기지 않는다', async () => {
    ready();
    const account = randomUUID();
    const before = (await list('review/')).length;
    const bytes = Buffer.concat([png(1600, 1200), Buffer.from(EICAR, 'ascii')]);
    await expect(images.upload({ accountId: account, file: fileOf(bytes) })).rejects.toMatchObject({ status: 422 });
    expect(await appStore.imageRowsByAccount(account)).toEqual([]);
    expect((await list('review/')).length).toBe(before);
  });

  test('IMG-25 [F-07-10] 4,000만 화소를 넘는 사진은 디코딩 전에 422 TOO_LARGE로 거절한다', async () => {
    ready();
    const account = randomUUID();
    const before = (await list('review/')).length;
    await expect(images.upload({ accountId: account, file: fileOf(pngHeaderOnly(8_000, 5_001)) })).rejects.toMatchObject({ status: 422 });
    expect(await appStore.imageRowsByAccount(account)).toEqual([]);
    expect((await list('review/')).length).toBe(before);
  });

  test('IMG-26 [F-07-10] 정리 작업이 S3 공개 파생본과 행을 함께 지운다(240만 있는 행 포함)', async () => {
    ready();
    const account = randomUUID();
    const imageId = randomUUID();
    const row: ReviewImageRecord = {
      imageId,
      reviewId: null,
      accountId: account,
      status: 'READY',
      altText: '',
      width: 800,
      height: 600,
      sort: 0,
      thumbKey: `review/${imageId}/240.webp`,
      viewKey: `review/${imageId}/240.webp`,
      createdAtMs: NOW - DAY - 1,
    };
    await appStore.insertReviewImage(row);
    await objects.putPublic(row.thumbKey, new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]), 'image/webp');
    const clock = fakeClock({ now: NOW });
    const task = reviewMaintenanceTasks(maintenanceStore, clock, { images: { objects } }).find((t) => t.name === 'review-image-cleanup');
    expect(task).toBeDefined();
    await task!.run();
    expect(await appStore.imageRowsByAccount(account)).toEqual([]);
    expect(await exists(row.thumbKey)).toBe(false);
  });

  test('IMG-27 [F-07-10] 올린 사진은 로컬 데모 이미지 출처의 공개 주소로 200이고, 검사 전 원본·준비 위치·지운 사진은 404다', async () => {
    ready();
    const port = await freePort();
    imageOrigin = spawn(process.execPath, [IMAGE_ORIGIN, '--endpoint', endpoint, '--bucket', BUCKET, '--host', '127.0.0.1', '--port', String(port)], { env: { ...process.env, PEAKET_ENV: 'ci' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    imageOrigin.stdout!.on('data', (d) => (output += String(d)));
    imageOrigin.stderr!.on('data', (d) => (output += String(d)));
    await until(() => output.includes('demo_image_origin_started') || imageOrigin!.exitCode !== null, () => `이미지 출처 시작 실패:\n${output}`, 10_000);
    const open = (path: string) => fetch(`http://127.0.0.1:${port}${path}`);

    const out = await images.upload({ accountId: randomUUID(), file: fileOf(png(1600, 1200)) });
    const photo = new URL(out.thumbnailUrl!).pathname;
    // 데모의 모의 검사기는 게시된 파생본에도 태그를 붙이며 다시 넣는다. 그 뒤에도 형식이 바뀌지 않아야 한다
    scanOnce();
    for (const path of [photo, photo.replace('/240.webp', '/1280.webp')]) {
      const r = await open(path);
      expect(r.status, path).toBe(200);
      expect(r.headers.get('content-type')).toBe('image/webp');
      expect(Buffer.from(await r.arrayBuffer())).toEqual(await get(path.slice(1)));
    }

    // 검사 전 원본과 준비 위치는 S3에 실제로 있어도 나가지 않는다
    const imageId = randomUUID();
    const hidden = [reviewImageQuarantineKey(imageId), `staging/review/${imageId}/240.webp`];
    for (const key of hidden) {
      expect((await fetch(url(key), { method: 'PUT', headers: { authorization: AUTH }, body: 'x' })).status).toBe(200);
      expect(await exists(key)).toBe(true);
      expect((await open(`/${key}`)).status, key).toBe(404);
    }

    await objects.deletePublic(photo.slice(1));
    expect((await open(photo)).status).toBe(404);
  });
});
