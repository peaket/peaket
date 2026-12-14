// 대기열 공개 파일이 S3에 남는 모양(docs/features/queue-admission.md Q-T72 ①, ADR-0456 결정 9). AWS 흉내 서버 moto의 실제 S3 REST로 본문과 머리를 읽는다.
// 마감·재시도·환경 값은 test/public-object-store.test.ts가 흉내 S3로 본다. Docker 엔진이 없으면 실패한다(건너뛰지 않는다).
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import * as platform from '../src/index.js';

const MOTO_IMAGE = 'motoserver/moto:5.2.5';
const BUCKET = 'peaket-it-queue-files';
const AUTH = 'AWS4-HMAC-SHA256 Credential=test/20260101/ap-northeast-2/s3/aws4_request, SignedHeaders=host, Signature=abc';
const KEYS = /^queue\/fallback\/v1\/queues\/[A-Za-z0-9_-]{1,64}\/segment-states\/[0-9]+\.json$/;

interface Store {
  put(i: { key: string; body: string; contentType: string; cacheControl: string; expiresAtMs?: number }): Promise<void>;
  close(): void;
}
const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();

let container = '';
let endpoint = '';
let store: Store | undefined;

beforeAll(async () => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  container = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', MOTO_IMAGE]);
  const mapped = docker(['port', container, '5000/tcp']).split('\n')[0]!.trim();
  endpoint = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
  for (const end = Date.now() + 60_000; ; ) {
    const up = await fetch(endpoint).then((r) => r.status < 500, () => false);
    if (up) break;
    if (Date.now() > end) throw new Error('moto가 뜨지 않았다');
    await new Promise((r) => setTimeout(r, 100));
  }
  expect((await fetch(`${endpoint}/${BUCKET}`, { method: 'PUT', headers: { authorization: AUTH } })).status).toBe(200);
}, 180_000);
afterAll(() => {
  store?.close();
  if (container) docker(['rm', '-f', '-v', container]);
  vi.unstubAllEnvs();
});

test('Q-T72 ① 올린 객체의 본문·Content-Type·Cache-Control이 그대로이고, expiresAtMs를 준 것만 Expires가 그 초다. 다시 쓰면 새 본문이 남는다', async () => {
  const make = (platform as unknown as { s3PublicObjectStore?: (o: object) => Store }).s3PublicObjectStore;
  if (!make) throw new Error('구현 없음: packages/platform/src/index.ts가 s3PublicObjectStore를 내놓지 않는다');
  store = make({ bucket: BUCKET, keyPattern: KEYS, deadlineMs: 20_000, maxAttempts: 1, region: 'ap-northeast-2', endpoint });
  const get = async (key: string) => {
    const r = await fetch(`${endpoint}/${BUCKET}/${key}`, { headers: { authorization: AUTH } });
    return { status: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), expires: r.headers.get('expires'), body: await r.text() };
  };
  const near = 'queue/fallback/v1/queues/e1/segment-states/0.json';
  const far = 'queue/fallback/v1/queues/e1/segment-states/50.json';
  const json = 'application/json; charset=utf-8';
  await store.put({ key: near, body: '{"가":"나"}', contentType: json, cacheControl: 'public', expiresAtMs: Date.parse('2026-12-14T01:00:07.000Z') });
  await store.put({ key: far, body: '{"b":2}', contentType: json, cacheControl: 'public, max-age=1, stale-while-revalidate=2' });
  expect(await get(near)).toEqual({ status: 200, type: json, cache: 'public', expires: 'Mon, 14 Dec 2026 01:00:07 GMT', body: '{"가":"나"}' });
  expect(await get(far)).toEqual({ status: 200, type: json, cache: 'public, max-age=1, stale-while-revalidate=2', expires: null, body: '{"b":2}' });
  await store.put({ key: near, body: '{"c":3}', contentType: json, cacheControl: 'public', expiresAtMs: Date.parse('2026-12-14T01:00:08.000Z') });
  expect(await get(near)).toMatchObject({ expires: 'Mon, 14 Dec 2026 01:00:08 GMT', body: '{"c":3}' });
});
