// 결과 파일을 어디에 쓸지 고르는 시작 조립(docs/features/queue-admission.md Q-T72 ⑤, ADR-0456 결정 9, 계획 docs/review/plans/HOT-012-edge-adapters.md §2.3·§4).
// resultFilesFromEnv(env, warn): 환경 값으로 ResultFiles 하나를 고르고, 경고는 부르는 쪽이 꼭 주는 함수로 낸다(로거는 서비스가 뜬 뒤에 생긴다. 선택 인자면 시작 파일이 빠뜨려도 모른다).
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlatformConfigError } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FakeS3 } from '../../../packages/platform/test/fake-s3.js';
import * as batch from '../src/modules/batch/index.js';
import { LocalResultFiles, ObjectStoreResultFiles, type ResultFiles } from '../src/modules/batch/index.js';
import { start } from '../src/start.js';

type Env = Record<string, string | undefined>;
const BUCKET = { PEAKET_QUEUE_FILES_BUCKET: 'peaket-queue-files' };
const ENDPOINT = { PEAKET_QUEUE_FILES_S3_ENDPOINT: 'http://127.0.0.1:45696' };
const FILES = new Map([['abc', { ['a'.repeat(64)]: 7 }]]);

function pick(env: Env): { files: ResultFiles; warnings: string[] } {
  const f = (batch as unknown as { resultFilesFromEnv?: (env: Env, warn: (message: string) => void) => ResultFiles }).resultFilesFromEnv;
  // 던지는 시험이 이 오류를 환경 값 오류로 잘못 읽지 않게 이름을 싣지 않는다
  if (!f) throw new Error('구현 없음: src/modules/batch/index.ts에 결과 파일 저장소를 고르는 함수가 없다');
  const warnings: string[] = [];
  return { files: f(env, (m) => void warnings.push(m)), warnings };
}

let dir = '';
let s3: FakeS3;
beforeEach(async () => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  dir = mkdtempSync(join(tmpdir(), 'peaket-results-'));
  s3 = await FakeS3.start();
});
afterEach(async () => {
  await s3.close();
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe('결과 파일 저장소 고르기(Q-T72 ⑤)', () => {
  test('Q-T72 ⑤ 버킷만 있으면 버킷에 쓴다', async () => {
    const { files, warnings } = pick({ PEAKET_ENV: 'ci', ...BUCKET, PEAKET_QUEUE_FILES_S3_ENDPOINT: s3.url });
    expect(files).toBeInstanceOf(ObjectStoreResultFiles);
    await files.write('e1', 'lobby', FILES);
    await files.write('e1', 1, FILES);
    expect(s3.puts.map((p) => [p.bucket, p.key]).sort()).toEqual([
      ['peaket-queue-files', 'queue/fallback/v1/queues/e1/batch-results/abc.json'],
      ['peaket-queue-files', 'queue/fallback/v1/queues/e1/shuffle-results/abc.json'],
    ]);
    expect(warnings).toEqual([]);
  });

  test('Q-T72 ⑤ 버킷과 폴더가 둘 다 있으면 버킷에만 쓴다', async () => {
    const { files } = pick({ PEAKET_ENV: 'ci', ...BUCKET, PEAKET_QUEUE_FILES_S3_ENDPOINT: s3.url, PEAKET_BATCH_RESULT_DIR: dir });
    await files.write('e1', 'lobby', FILES);
    expect(s3.puts).toHaveLength(1);
    expect(readdirSync(dir)).toEqual([]);
  });

  test('Q-T72 ⑤ 폴더만 있으면 지금처럼 폴더에 쓴다', async () => {
    const { files } = pick({ PEAKET_ENV: 'ci', PEAKET_QUEUE_FILES_BUCKET: '', PEAKET_BATCH_RESULT_DIR: dir });
    expect(files).toBeInstanceOf(LocalResultFiles);
    await files.write('e1', 'lobby', FILES);
    expect(readdirSync(join(dir, 'e1', 'shuffle-results'))).toEqual(['abc.json']);
    expect(s3.puts).toEqual([]);
  });

  test('Q-T72 ⑤ 둘 다 없으면 두 환경 값 이름을 담아 던진다', () => {
    const call = () => pick({ PEAKET_ENV: 'ci' });
    expect(call).toThrow(/PEAKET_BATCH_RESULT_DIR/);
    expect(call).toThrow(/PEAKET_QUEUE_FILES_BUCKET/);
  });

  test.each(['local', 'ci'])('Q-T72 ⑤ 흉내 주소를 받는 환경: %s', (env) => {
    expect(pick({ PEAKET_ENV: env, ...BUCKET, ...ENDPOINT }).files).toBeInstanceOf(ObjectStoreResultFiles);
  });

  test.each(['demo', 'staging', 'prod', undefined, ''])('Q-T72 ⑤ 흉내 주소가 있으면 시작이 실패하는 환경: %j', (env) => {
    const call = () => pick({ PEAKET_ENV: env, ...BUCKET, ...ENDPOINT });
    expect(call).toThrow(PlatformConfigError);
    expect(call).toThrow(/PEAKET_QUEUE_FILES_S3_ENDPOINT/);
  });

  test.each(['staging', 'prod', undefined])('Q-T72 ⑤ 운영 환경(%j)에서 폴더만 있으면 팬이 받을 수 없다는 경고를 한 줄 남긴다', (env) => {
    const { files, warnings } = pick({ PEAKET_ENV: env, PEAKET_BATCH_RESULT_DIR: dir });
    expect(files).toBeInstanceOf(LocalResultFiles);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('PEAKET_QUEUE_FILES_BUCKET');
  });

  test.each(['local', 'ci', 'demo'])('Q-T72 ⑤ 로컬·데모(%s)에서 폴더만 있는 것은 평소라 경고하지 않는다', (env) => {
    expect(pick({ PEAKET_ENV: env, PEAKET_BATCH_RESULT_DIR: dir }).warnings).toEqual([]);
  });

  test('Q-T72 ⑤ 그림자는 버킷이 있어도 S3를 쓰는 저장소를 만들지 않고, 둘 다 없어도 던지지 않는다', () => {
    const shadow = { PEAKET_ADMISSION_SHADOW: '1', PEAKET_ENV: 'prod' };
    for (const env of [{ ...shadow, ...BUCKET }, shadow]) {
      const { files, warnings } = pick(env);
      expect(files).not.toBeInstanceOf(ObjectStoreResultFiles);
      expect(warnings).toEqual([]);
    }
  });
});

describe('시작 함수가 그 고르기를 쓴다(Q-T72 ⑤)', () => {
  // 실제로 흉내 S3에 파일이 생기는 것은 test-int/start-result-files.int.test.ts가 본다. 여기는 Docker 없이 도는 소스 경계다(test/control-sync-wiring.test.ts와 같은 꼴)
  test('Q-T72 ⑤ 시작 함수는 경고 함수를 넘겨 한 번 고르고, 환경 값의 폴더로 저장소를 따로 만들지 않는다', () => {
    const code = readFileSync(new URL('../src/start.ts', import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    const calls = [...code.matchAll(/\bresultFilesFromEnv\(env,\s*\S/g)];
    expect(calls).toHaveLength(1);
    expect(code.match(/\bresultFilesFromEnv\(/g)).toHaveLength(1);
    // 고른 것을 버리고 지금처럼 폴더에 쓰는 조립. 빈 폴더 이름(그림자의 자리 채우기)만 남아도 된다
    expect([...code.matchAll(/new LocalResultFiles\(([^)]*)\)/g)].map((m) => m[1]).filter((a) => a !== "''")).toEqual([]);
    expect(code).not.toContain('PEAKET_BATCH_RESULT_DIR');
  });

  // 환경 값 확인은 대기열 Redis에 잇기 전이라 닿지 않는 주소로도 던진다
  const env = (o: Env): Env => ({ PEAKET_QUEUE_REDIS_URL: 'redis://127.0.0.1:1', PEAKET_TEST_BATCH_RANDOMNESS: Buffer.alloc(32, 9).toString('base64'), ...o });

  test('Q-T72 ⑤ 시작 함수는 버킷도 폴더도 없으면 두 환경 값 이름을 담아 던진다', async () => {
    await expect(start({ env: env({ PEAKET_ENV: 'ci' }) })).rejects.toThrow(/PEAKET_QUEUE_FILES_BUCKET/);
  });

  test('Q-T72 ⑤ 시작 함수는 폴더가 있어도 데모의 흉내 주소를 거절한다', async () => {
    const run = start({ env: env({ PEAKET_ENV: 'demo', PEAKET_BATCH_RESULT_DIR: dir, ...BUCKET, ...ENDPOINT }) });
    await expect(Promise.race([run, new Promise((_, no) => setTimeout(() => no(new Error('2초 안에 던지지 않았다')), 2_000))])).rejects.toThrow(/PEAKET_QUEUE_FILES_S3_ENDPOINT/);
  });
});
