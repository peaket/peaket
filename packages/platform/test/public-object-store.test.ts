// 대기열 공개 파일의 S3 쓰기(docs/features/queue-admission.md Q-T72 ②③⑤⑥, ADR-0456 결정 9, docs/architecture.md §5 'S3 대기열 공개 파일 쓰기').
// 흉내 S3(test/fake-s3.ts)의 무응답·503·403으로 마감과 시도 수를 본다. 실제 AWS에는 닿지 않는다.
import dns from 'node:dns';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as platform from '../src/index.js';
import { PlatformConfigError } from '../src/index.js';
import { FakeS3 } from './fake-s3.js';

// 공개 인터페이스(계획 §2.3)를 시험 쪽에 글자로 적은 것
interface PublicObjectPut {
  key: string;
  body: string;
  contentType: string;
  cacheControl: string;
  expiresAtMs?: number;
}
interface PublicObjectStore {
  put(i: PublicObjectPut): Promise<void>;
  close(): void;
}
interface StoreOptions {
  bucket: string;
  keyPattern: RegExp;
  deadlineMs: number;
  maxAttempts: number;
  maxSockets?: number;
  region?: string;
  endpoint?: string;
}
interface Api {
  s3PublicObjectStore(o: StoreOptions): PublicObjectStore;
  queueFilesStoreFromEnv(env: Record<string, string | undefined>, o: { keyPattern: RegExp; deadlineMs: number; maxAttempts: number; maxSockets?: number }): PublicObjectStore | undefined;
  PublicObjectStoreError: new (...a: never[]) => Error & { reason: string };
}
function api(): Api {
  const p = platform as unknown as Partial<Api>;
  if (!p.s3PublicObjectStore || !p.queueFilesStoreFromEnv || !p.PublicObjectStoreError) throw new Error('구현 없음: packages/platform/src/index.ts가 공개 파일 쓰기를 내놓지 않는다');
  return p as Api;
}

const BUCKET = 'peaket-queue-files';
const PATTERN = /^queue\/fallback\/v1\/queues\/[A-Za-z0-9_-]{1,64}\/segment-states\/(?:0|[1-9][0-9]{0,6})\.json$/;
const KEY = 'queue/fallback/v1/queues/e1/segment-states/0.json';
const file = (o: Partial<PublicObjectPut> = {}): PublicObjectPut => ({ key: KEY, body: '{"a":1}', contentType: 'application/json; charset=utf-8', cacheControl: 'public', ...o });

const open: (() => void | Promise<void>)[] = [];
beforeEach(() => {
  // 알아볼 수 있는 시험 자격 증명(진짜 열쇠 꼴이 아니다). 오류에 새면 이 글로 찾는다
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'hot012-mark-key-id');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'hot012-mark-secret');
  vi.stubEnv('AWS_SESSION_TOKEN', 'hot012-mark-session');
});
afterEach(async () => {
  while (open.length) await open.pop()!();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** 흉내 S3와 거기 붙은 저장소. 첫 호출에 드는 SDK 준비 시간이 마감 시험에 섞이지 않게 한 번 써 두고 기록을 비운다 */
async function stage(o: Partial<StoreOptions> = {}) {
  const { s3PublicObjectStore } = api();
  const s3 = await FakeS3.start();
  open.push(() => s3.close());
  const opts = { bucket: BUCKET, keyPattern: PATTERN, region: 'ap-northeast-2', endpoint: s3.url, ...o };
  const warm = s3PublicObjectStore({ ...opts, deadlineMs: 10_000, maxAttempts: 1 });
  await warm.put(file());
  warm.close();
  const store = s3PublicObjectStore({ deadlineMs: 5_000, maxAttempts: 3, ...opts });
  open.push(() => store.close());
  s3.puts.length = 0;
  s3.objects.clear();
  return { s3, store };
}
const failure = async (p: Promise<void>) =>
  p.then(
    () => {
      throw new Error('실패해야 하는 PUT이 성공했다');
    },
    (e: unknown) => e as Error & { reason?: string },
  );

describe('대기열 공개 파일 쓰기', () => {
  test('Q-T72 ① 버킷의 정한 키에 본문과 머리를 그대로 싣고, expiresAtMs를 준 것만 Expires를 싣는다', async () => {
    const { s3, store } = await stage();
    const at = Date.parse('2026-12-14T01:00:07.000Z');
    await store.put(file({ body: '{"가":"나"}', expiresAtMs: at }));
    await store.put(file({ key: KEY.replace('/0.json', '/7.json'), cacheControl: 'public, max-age=1, stale-while-revalidate=2' }));
    expect(s3.puts.map((p) => [p.bucket, p.key, p.body])).toEqual([
      [BUCKET, KEY, '{"가":"나"}'],
      [BUCKET, KEY.replace('/0.json', '/7.json'), '{"a":1}'],
    ]);
    expect(s3.puts[0]!.headers).toMatchObject({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public', expires: 'Mon, 14 Dec 2026 01:00:07 GMT' });
    expect(s3.puts[1]!.headers['cache-control']).toBe('public, max-age=1, stale-while-revalidate=2');
    expect(s3.puts[1]!.headers.expires).toBeUndefined();
  });

  // real-time: 소켓이 답하지 않는 마감은 실제 시계로만 잴 수 있다 HOT-012
  test.each([200, 400])('[ASVS v5.0.0-16.5.2] Q-T72 ② PUT이 답하지 않으면 준 마감 %ims에 timeout으로 끝나고, 마감은 시도 전부를 덮는다', async (deadlineMs) => {
    const { s3, store } = await stage({ deadlineMs, maxAttempts: 3 });
    s3.answer = () => 'hang';
    const from = performance.now();
    const e = await failure(store.put(file()));
    const ms = performance.now() - from;
    expect(e).toBeInstanceOf(api().PublicObjectStoreError);
    expect(e.reason).toBe('timeout');
    expect(ms).toBeGreaterThan(deadlineMs - 20);
    // 위쪽은 바쁜 기계를 위해 넉넉하다. 시도마다 마감을 새로 세는 것은 요청 수가 잡는다
    expect(ms).toBeLessThan(deadlineMs + 2_000);
    expect(s3.puts).toHaveLength(1);
  });

  test('[ASVS v5.0.0-16.5.2] Q-T72 ② 503이 이어져 다시 시도하던 중이라도 준 마감에 끝난다', async () => {
    const { s3, store } = await stage({ deadlineMs: 400, maxAttempts: 3 });
    s3.answer = (_p, n) => (n === 1 ? { status: 503, code: 'SlowDown' } : 'hang');
    const from = performance.now();
    const e = await failure(store.put(file()));
    expect(e.reason).toBe('timeout');
    expect(performance.now() - from).toBeLessThan(2_400);
    // 시도마다 마감을 새로 세면 셋째 시도까지 나간다
    expect(s3.puts.length).toBeLessThanOrEqual(2);
  });

  test('[ASVS v5.0.0-16.5.2] Q-T72 ② 소켓이 모자라 줄을 선 PUT도 마감에 끝나고 보내지 않는다', async () => {
    const { s3, store } = await stage({ deadlineMs: 400, maxAttempts: 1, maxSockets: 1 });
    s3.answer = () => 'hang';
    const from = performance.now();
    const [a, b] = await Promise.all([failure(store.put(file())), failure(store.put(file()))]);
    expect([a.reason, b.reason]).toEqual(['timeout', 'timeout']);
    expect(performance.now() - from).toBeLessThan(2_400);
    // 소켓을 잡은 때부터 세면 앞 PUT이 끝난 뒤 둘째가 나간다
    expect(s3.puts).toHaveLength(1);
  });

  test('Q-T72 ③ 503이 두 번 이어지다 풀리면 시도 3번째에 성공하고 같은 바이트가 남는다', async () => {
    const { s3, store } = await stage({ maxAttempts: 3 });
    s3.answer = (_p, n) => (n <= 2 ? { status: 503, code: 'SlowDown' } : undefined);
    await store.put(file());
    expect(s3.puts).toHaveLength(3);
    expect(s3.objects.get(KEY)!.body).toBe('{"a":1}');
  });

  test.each([
    [1, 1],
    [3, 3],
  ])('[ASVS v5.0.0-16.5.2] Q-T72 ③ 503이 계속되면 준 시도 수 %i번만 보내고 throttled다', async (maxAttempts, sent) => {
    const { s3, store } = await stage({ maxAttempts });
    s3.answer = () => ({ status: 503, code: 'SlowDown' });
    const e = await failure(store.put(file()));
    expect(e).toBeInstanceOf(api().PublicObjectStoreError);
    expect(e.reason).toBe('throttled');
    expect(s3.puts).toHaveLength(sent);
    expect(s3.objects.size).toBe(0);
  });

  test.each([
    [403, 'AccessDenied', 'denied'],
    [404, 'NoSuchBucket', 'error'],
  ])('[ASVS v5.0.0-16.5.2] Q-T72 ② HTTP %i %s이면 다시 보내지 않고 %s다', async (status, code, reason) => {
    const { s3, store } = await stage({ maxAttempts: 3 });
    s3.answer = () => ({ status, code });
    expect((await failure(store.put(file()))).reason).toBe(reason);
    expect(s3.puts).toHaveLength(1);
  });

  test('[ASVS v5.0.0-16.5.2] Q-T72 ② 던진 오류(원인까지)에 AWS 오류 글·자격 증명·서명 머리가 없다', async () => {
    const { s3, store } = await stage({ maxAttempts: 1 });
    const MARK = 'SECRET-MARK-7f3a';
    for (const [status, code] of [
      [403, 'AccessDenied'],
      [503, 'SlowDown'],
      [400, 'InvalidRequest'],
    ] as const) {
      s3.answer = () => ({ status, code, message: `${MARK} arn:aws:iam::123456789012:role/x` });
      const text = inspect(await failure(store.put(file())), { depth: 12 });
      for (const leak of [MARK, 'arn:aws:iam', 'hot012-mark', 'Signature=', 'AWS4-']) expect(text).not.toContain(leak);
    }
  });

  test('[ASVS v5.0.0-13.3.2] Q-T72 ② 자격 증명이 없으면 요청을 보내지 않고, 오류에 그 종류 이름만 남는다(SDK의 글은 없다)', async () => {
    const { s3, store } = await stage({ maxAttempts: 1 });
    // 자격 증명이 나올 곳을 모두 막는다: 환경 값, 설정 파일, 역할 토큰, 컨테이너·인스턴스 메타데이터
    for (const name of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_ROLE_ARN', 'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', 'AWS_CONTAINER_CREDENTIALS_FULL_URI']) vi.stubEnv(name, undefined);
    vi.stubEnv('AWS_EC2_METADATA_DISABLED', 'true');
    for (const name of ['AWS_SHARED_CREDENTIALS_FILE', 'AWS_CONFIG_FILE']) vi.stubEnv(name, join(tmpdir(), 'hot012-no-such-aws-file'));
    const e = await failure(store.put(file()));
    expect(e).toBeInstanceOf(api().PublicObjectStoreError);
    expect(e.reason).toBe('error');
    expect(e.message).toContain('CredentialsProviderError');
    expect(inspect(e, { depth: 12 })).not.toMatch(/could not load credentials/i);
    expect(s3.puts).toEqual([]);
  });

  test.each([
    'queue/fallback/v1/queues/e1/segment-states/../../x.json',
    'queue/fallback/v1/queues/../segment-states/0.json',
    'queue/fallback/v1/queues/e1/shuffle-results/000.json',
    'queue/fallback/v1/queues/e1/segment-states/0.json\n',
    '/queue/fallback/v1/queues/e1/segment-states/0.json',
    '',
  ])('[ASVS v5.0.0-16.5.2] Q-T72 ⑥ 정한 꼴 밖의 키는 요청을 보내기 전에 던진다: %j', async (key) => {
    const { s3, store } = await stage();
    await expect(store.put(file({ key }))).rejects.toThrow();
    expect(s3.puts).toEqual([]);
  });
});

describe('대기열 공개 파일 저장소의 환경 값(Q-T72 ⑤)', () => {
  const o = { keyPattern: PATTERN, deadlineMs: 2_000, maxAttempts: 1 };

  test.each([undefined, '', '  '])('Q-T72 ⑤ 버킷이 없거나 빈칸이면 저장소가 없다: %j', (bucket) => {
    expect(api().queueFilesStoreFromEnv({ PEAKET_ENV: 'prod', PEAKET_QUEUE_FILES_BUCKET: bucket }, o)).toBeUndefined();
  });

  const fromBucket = (bucket: string) => api().queueFilesStoreFromEnv({ PEAKET_ENV: 'prod', PEAKET_QUEUE_FILES_BUCKET: bucket, AWS_REGION: 'ap-northeast-2' }, o);

  test.each([
    ['주소', 's3://b1x'],
    ['ARN', 'arn:aws:s3:::b1x'],
    ['폴더가 붙음', 'b1x/c'],
    ['대문자', 'B1x'],
    ['2자', 'q7'],
    ['64자', 'q7'.repeat(32)],
    ['점', 'b1.x'],
    ['밑줄', 'b1_x'],
    ['가운데 빈칸', 'b1 x'],
    ['줄 바꿈', 'b1x\nb2x'],
    ['앞이 -', '-b1x'],
    ['뒤가 -', 'b1x-'],
  ])('[ASVS v5.0.0-13.3.2] Q-T72 ⑤ 버킷 값이 이름 꼴이 아니면 시작하지 않고, 오류 글에는 환경 값의 이름만 있다: %s', (_name, bucket) => {
    const call = () => fromBucket(bucket);
    expect(call).toThrow(PlatformConfigError);
    expect(call).toThrow(/PEAKET_QUEUE_FILES_BUCKET/);
    expect(call).not.toThrow(bucket);
  });

  test.each(['peaket-queue-files', 'q7x', '7-7', 'q7'.repeat(31) + 'q'])('Q-T72 ⑤ 버킷 이름이면 저장소를 만든다: %s', (bucket) => {
    const store = fromBucket(bucket)!;
    open.push(() => store.close());
    expect(store.put).toBeTypeOf('function');
  });

  test.each(['local', 'ci'])('Q-T72 ⑤ 흉내 주소는 %s에서 받고, 그 버킷에 쓴다', async (env) => {
    const s3 = await FakeS3.start();
    open.push(() => s3.close());
    const store = api().queueFilesStoreFromEnv({ PEAKET_ENV: env, PEAKET_QUEUE_FILES_BUCKET: BUCKET, PEAKET_QUEUE_FILES_S3_ENDPOINT: s3.url }, o)!;
    open.push(() => store.close());
    await store.put(file());
    expect(s3.puts.map((p) => [p.bucket, p.key])).toEqual([[BUCKET, KEY]]);
  });

  test.each(['demo', 'staging', 'prod', undefined, ''])('Q-T72 ⑤ 흉내 주소가 있으면 시작이 실패하는 환경: %j', (env) => {
    const call = () => api().queueFilesStoreFromEnv({ PEAKET_ENV: env, PEAKET_QUEUE_FILES_BUCKET: BUCKET, PEAKET_QUEUE_FILES_S3_ENDPOINT: 'http://127.0.0.1:45697' }, o);
    expect(call).toThrow(PlatformConfigError);
    expect(call).toThrow(/PEAKET_QUEUE_FILES_S3_ENDPOINT/);
  });

  test('[ASVS v5.0.0-13.3.2] Q-T72 ⑤ AWS_ENDPOINT_URL을 따르지 않고 그 리전의 S3 버킷 주소로 보낸다', async () => {
    const decoy = await FakeS3.start();
    open.push(() => decoy.close());
    vi.stubEnv('AWS_ENDPOINT_URL', decoy.url);
    vi.stubEnv('AWS_ENDPOINT_URL_S3', decoy.url);
    vi.stubEnv('AWS_REGION', 'ap-northeast-2');
    // 이름을 풀어 주지 않아 밖으로 나가지 않는다. 물은 이름만 적는다
    const asked: string[] = [];
    vi.spyOn(dns, 'lookup').mockImplementation(((host: string, _o: unknown, cb: (e: Error) => void) => {
      asked.push(host);
      cb(Object.assign(new Error('막음'), { code: 'ENOTFOUND' }));
    }) as unknown as typeof dns.lookup);
    const store = api().queueFilesStoreFromEnv({ PEAKET_ENV: 'prod', PEAKET_QUEUE_FILES_BUCKET: BUCKET, AWS_REGION: 'ap-northeast-2', AWS_ENDPOINT_URL: decoy.url }, o)!;
    open.push(() => store.close());
    expect((await failure(store.put(file()))).reason).toBe('error');
    expect(decoy.puts).toEqual([]);
    expect(asked).toEqual([`${BUCKET}.s3.ap-northeast-2.amazonaws.com`]);
  });
});
