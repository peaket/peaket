// 엣지 쓰기 어댑터의 시작 환경 값(docs/features/queue-admission.md Q-T71 ⑦, ADR-0456 결정 1·6, 계획 §2.2).
import { generateKeyPairSync } from 'node:crypto';
import dns from 'node:dns';
import { createServer } from 'node:http';
import { PlatformConfigError } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as sale from '../src/modules/sale/index.js';
import { EdgeFlagsUnavailable } from '../src/modules/sale/index.js';
import { start } from '../src/start.js';
import { FUNCTION_ARN } from './fake-lambda.js';
import { within } from './support.js';

type Env = Record<string, string | undefined>;
interface Adapter {
  put(e: { key: string; value: string; version: number }): Promise<string>;
  close(): void;
}
const ACCOUNT = '123456789012';
const LAMBDA = 'http://127.0.0.1:45698';
/** 시험용 입장 토큰 서명 키(개인 JWK, 돌릴 때마다 새로 만든다) */
const ADMISSION_KEY = JSON.stringify({ ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }), kid: 'hot-012' });

beforeEach(() => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
});
const made: Adapter[] = [];
afterEach(() => {
  while (made.length) made.pop()!.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function fromEnv(env: Env): Adapter | undefined {
  const f = (sale as unknown as { edgeSaleFlagsFromEnv?: (env: Env) => Adapter | undefined }).edgeSaleFlagsFromEnv;
  // 던지는 시험이 이 오류를 환경 값 오류로 잘못 읽지 않게 이름을 싣지 않는다
  if (!f) throw new Error('구현 없음: src/modules/sale/index.ts에 환경 값으로 만드는 함수가 없다');
  const a = f(env);
  if (a) made.push(a);
  return a;
}

describe('엣지 쓰기 어댑터의 환경 값(Q-T71 ⑦)', () => {
  test.each([undefined, '', '   '])('Q-T71 ⑦ 함수 이름이 없거나 빈칸이면 어댑터 없이 돈다: %j', (fn) => {
    expect(fromEnv({ PEAKET_ENV: 'prod', PEAKET_EDGE_WRITER_FUNCTION: fn })).toBeUndefined();
  });

  test('Q-T71 ⑦ 별칭까지 붙은 함수 ARN이면 LambdaEdgeSaleFlags를 만든다', () => {
    const { LambdaEdgeSaleFlags } = sale as unknown as { LambdaEdgeSaleFlags: new () => Adapter };
    expect(fromEnv({ PEAKET_ENV: 'prod', PEAKET_EDGE_WRITER_FUNCTION: FUNCTION_ARN })).toBeInstanceOf(LambdaEdgeSaleFlags);
  });

  test.each([
    ['별칭 없음', `arn:aws:lambda:ap-northeast-2:${ACCOUNT}:function:peaket-edge-flag-writer-sale`],
    ['빈 별칭', `arn:aws:lambda:ap-northeast-2:${ACCOUNT}:function:peaket-edge-flag-writer-sale:`],
    ['$LATEST', `arn:aws:lambda:ap-northeast-2:${ACCOUNT}:function:peaket-edge-flag-writer-sale:$LATEST`],
    ['이름만', 'peaket-edge-flag-writer-sale:live'],
    ['다른 서비스', `arn:aws:sqs:ap-northeast-2:${ACCOUNT}:function:peaket-edge-flag-writer-sale:live`],
    ['함수가 아닌 Lambda 자원', `arn:aws:lambda:ap-northeast-2:${ACCOUNT}:layer:peaket-edge-flag-writer-sale:live`],
    ['리전 없음', `arn:aws:lambda::${ACCOUNT}:function:peaket-edge-flag-writer-sale:live`],
    ['계정이 12자리가 아님', 'arn:aws:lambda:ap-northeast-2:12345:function:peaket-edge-flag-writer-sale:live'],
    ['저장소 ARN', `arn:aws:cloudfront::${ACCOUNT}:key-value-store/abc`],
  ])('Q-T71 ⑦ 함수 ARN의 꼴이 틀리면 시작이 실패한다: %s', (_name, fn) => {
    const call = () => fromEnv({ PEAKET_ENV: 'prod', PEAKET_EDGE_WRITER_FUNCTION: fn });
    expect(call).toThrow(PlatformConfigError);
    expect(call).toThrow(/PEAKET_EDGE_WRITER_FUNCTION/);
  });

  test.each(['local', 'ci'])('Q-T71 ⑦ 흉내 주소를 받는 환경: %s', (env) => {
    expect(fromEnv({ PEAKET_ENV: env, PEAKET_EDGE_WRITER_FUNCTION: FUNCTION_ARN, PEAKET_LAMBDA_ENDPOINT: LAMBDA })).toBeDefined();
  });

  test.each(['demo', 'staging', 'prod', undefined, ''])('Q-T71 ⑦ 흉내 주소가 있으면 시작이 실패하는 환경: %j', (env) => {
    const call = () => fromEnv({ PEAKET_ENV: env, PEAKET_EDGE_WRITER_FUNCTION: FUNCTION_ARN, PEAKET_LAMBDA_ENDPOINT: LAMBDA });
    expect(call).toThrow(PlatformConfigError);
    expect(call).toThrow(/PEAKET_LAMBDA_ENDPOINT/);
  });

  test('[ASVS v5.0.0-13.3.2] Q-T71 ⑦ AWS_ENDPOINT_URL을 따르지 않고 ARN의 리전에 있는 Lambda를 부른다', async () => {
    let decoyed = 0;
    const decoy = createServer((_req, res) => {
      decoyed++;
      res.end('{"schema":1,"result":"WRITTEN"}');
    });
    await new Promise<void>((r) => decoy.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(decoy.address() as { port: number }).port}`;
    vi.stubEnv('AWS_ENDPOINT_URL', url);
    vi.stubEnv('AWS_ENDPOINT_URL_LAMBDA', url);
    vi.stubEnv('AWS_REGION', 'us-east-1');
    // 이름을 풀어 주지 않아 밖으로 나가지 않는다. 물은 이름만 적는다
    const asked: string[] = [];
    vi.spyOn(dns, 'lookup').mockImplementation(((host: string, _o: unknown, cb: (e: Error) => void) => {
      asked.push(host);
      cb(Object.assign(new Error('막음'), { code: 'ENOTFOUND' }));
    }) as unknown as typeof dns.lookup);
    try {
      const a = fromEnv({ PEAKET_ENV: 'prod', PEAKET_EDGE_WRITER_FUNCTION: FUNCTION_ARN, AWS_ENDPOINT_URL: url, AWS_REGION: 'us-east-1' })!;
      await expect(a.put({ key: 'sale:a', value: '{}', version: 1 })).rejects.toBeInstanceOf(EdgeFlagsUnavailable);
      expect(decoyed).toBe(0);
      expect(asked).toEqual(['lambda.ap-northeast-2.amazonaws.com']);
    } finally {
      await new Promise<void>((r) => decoy.close(() => r()));
    }
  });
});

describe('시작 함수의 확인 차례(Q-T71 ⑦)', () => {
  /** 닿지 않는 Redis. 환경 값 확인이 잇기보다 뒤면 연결 오류가 먼저 난다 */
  const env = (o: Env): Env => ({
    PEAKET_ENV: 'ci',
    PEAKET_QUEUE_REDIS_URL: 'redis://127.0.0.1:1',
    PEAKET_QUEUE_TOKEN_KEY: `k1:${Buffer.alloc(32, 3).toString('base64')}`,
    PEAKET_ADMISSION_TOKEN_ISSUER: 'https://queue.peaket.example',
    PEAKET_ADMISSION_TOKEN_KEY: ADMISSION_KEY,
    ...o,
  });

  test.each<[string, Env]>([
    ['PEAKET_EDGE_WRITER_FUNCTION', { PEAKET_EDGE_WRITER_FUNCTION: 'peaket-edge-flag-writer-sale' }],
    ['PEAKET_LAMBDA_ENDPOINT', { PEAKET_ENV: 'demo', PEAKET_EDGE_WRITER_FUNCTION: FUNCTION_ARN, PEAKET_LAMBDA_ENDPOINT: LAMBDA }],
    ['PEAKET_QUEUE_FILES_S3_ENDPOINT', { PEAKET_ENV: 'demo', PEAKET_QUEUE_FILES_BUCKET: 'peaket-queue-files', PEAKET_QUEUE_FILES_S3_ENDPOINT: LAMBDA }],
  ])('Q-T71 ⑦ Q-T72 ⑤ 시작 함수는 %s가 틀리면 대기열 Redis에 잇기 전에 던진다', async (name, o) => {
    // 닿지 않는 Redis에는 끝없이 다시 잇는다. 2초 안에 던지지 않으면 확인이 늦은 것이다
    await expect(within(2_000, start({ env: env(o) }))).rejects.toThrow(new RegExp(name));
  });
});
