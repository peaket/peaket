// 받는 층: 팬 좌석맵 파일 공개 경로(openapi GET /v1/events/{eventId}/seatmap-layouts/{layoutVersion}.json).
// 운영 www 배포의 정적 파일(S3/CDN)과 같은 모양을 로컬 데모에서 core-svc의 공개 파일 저장소로 읽어 준다.
// 인증 없음·immutable 캐시·없는 판/틀린 꼴 404를 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryPublicFileStore } from '../src/modules/catalog/index.js';
import { FakeIdentity, quiet } from './support.js';

const files = new MemoryPublicFileStore();
const EVENT = randomUUID();
const PATH = `/v1/events/${EVENT}/seatmap-layouts/1.json`;
const META = { contentType: 'application/json; charset=utf-8', cacheControl: 'public, max-age=31536000, immutable' };
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  await files.put(`v1/events/${EVENT}/seatmap-layouts/1.json`, new TextEncoder().encode('{"columns":[]}'), META);
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, media: { publicFiles: files } }),
    env: { PEAKET_ENV: 'ci' },
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
});
afterAll(async () => {
  await svc?.close();
});

describe('팬 좌석맵 파일 공개 경로', () => {
  test('게시한 판 파일을 immutable 머리와 JSON 본문으로 주며 인증이 없다', async () => {
    const r = await svc.http.inject({ method: 'GET', url: PATH });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe(META.contentType);
    expect(r.headers['cache-control']).toBe(META.cacheControl);
    expect(r.payload).toBe('{"columns":[]}');
  });

  test('없는 판·잘못된 판/회차 꼴은 404다', async () => {
    for (const url of [
      `/v1/events/${EVENT}/seatmap-layouts/2.json`,
      `/v1/events/${EVENT}/seatmap-layouts/0.json`,
      `/v1/events/${EVENT}/seatmap-layouts/01.json`,
      `/v1/events/${EVENT}/seatmap-layouts/1.json.tmp`,
      `/v1/events/not-a-uuid/seatmap-layouts/1.json`,
    ]) {
      expect((await svc.http.inject({ method: 'GET', url })).statusCode, url).toBe(404);
    }
  });
});
