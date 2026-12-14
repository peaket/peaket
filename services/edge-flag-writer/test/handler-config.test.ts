// 함수의 시작 환경 값(docs/features/queue-admission.md Q-T71 ⑦, ADR-0456 결정 1, 계획 §2.1). 값이 틀리면 createHandler가 던져 함수가 뜨지 않는다.
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import type { LookupFunction } from 'node:net';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { ACCOUNT, type CreateHandler, KVS_ARN, loadHandler } from './contract.js';
import { FakeKvs } from './fake-kvs.js';
import { flag, NOW } from './harness.js';

const ENDPOINT = 'http://kvs.localhost:45699';
const base = (o: Record<string, string | undefined> = {}) => ({ PEAKET_ENV: 'prod', PEAKET_EDGE_WRITER_SCOPE: 'sale', PEAKET_EDGE_WRITER_KVS_ARN: KVS_ARN, AWS_REGION: 'ap-northeast-2', ...o });

let createHandler: CreateHandler;
// 파일이 아니라 시험마다 실패하게 beforeEach에서 가져온다
beforeEach(async () => {
  vi.unstubAllEnvs();
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  createHandler = await loadHandler();
});
afterAll(() => void vi.unstubAllEnvs());

describe('쓰기 함수의 환경 값(Q-T71 ⑦)', () => {
  test.each(['sale', 'mode'])('Q-T71 ⑦ 범위와 저장소 ARN이 맞으면 함수를 만든다: %s', (scope) => {
    expect(createHandler(base({ PEAKET_EDGE_WRITER_SCOPE: scope }))).toBeTypeOf('function');
  });

  test.each([undefined, '', ' ', 'both', 'Sale', 'sale,mode', 'sale:'])('Q-T71 ⑦ 범위가 없거나 모르는 값이면 던진다: %j', (scope) => {
    expect(() => createHandler(base({ PEAKET_EDGE_WRITER_SCOPE: scope }))).toThrow(/PEAKET_EDGE_WRITER_SCOPE/);
  });

  test.each([
    undefined,
    '',
    'kvs-id',
    `arn:aws:cloudfront::${ACCOUNT}:distribution/E1`,
    `arn:aws:cloudfront::${ACCOUNT}:key-value-store/`,
    'arn:aws:cloudfront::12345:key-value-store/abc',
    'arn:aws:cloudfront:::key-value-store/abc',
    `arn:aws:lambda:ap-northeast-2:${ACCOUNT}:function:x:live`,
    `${KVS_ARN}/*`,
    `x${KVS_ARN}`,
  ])('Q-T71 ⑦ 저장소 ARN이 없거나 꼴이 틀리면 던진다: %j', (arn) => {
    expect(() => createHandler(base({ PEAKET_EDGE_WRITER_KVS_ARN: arn }))).toThrow(/PEAKET_EDGE_WRITER_KVS_ARN/);
  });

  test.each(['local', 'ci'])('Q-T71 ⑦ 흉내 주소를 받는 환경: %s', (env) => {
    expect(createHandler(base({ PEAKET_ENV: env, PEAKET_EDGE_WRITER_KVS_ENDPOINT: ENDPOINT }))).toBeTypeOf('function');
  });

  test.each(['demo', 'staging', 'prod', undefined, ''])('Q-T71 ⑦ 흉내 주소가 있으면 던지는 환경: %j', (env) => {
    expect(() => createHandler(base({ PEAKET_ENV: env, PEAKET_EDGE_WRITER_KVS_ENDPOINT: ENDPOINT }))).toThrow(/PEAKET_EDGE_WRITER_KVS_ENDPOINT/);
  });

  test('[ASVS v5.0.0-13.3.2] Q-T71 ⑦ AWS_ENDPOINT_URL을 따르지 않고 저장소의 계정 주소를 부른다', async () => {
    const decoy = await FakeKvs.start();
    vi.stubEnv('AWS_ENDPOINT_URL', decoy.url);
    vi.stubEnv('AWS_ENDPOINT_URL_CLOUDFRONT_KEYVALUESTORE', decoy.url);
    // 어떤 이름도 풀어 주지 않아 밖으로 나가지 않는다. 물은 이름만 적는다
    const asked: string[] = [];
    const lookup: LookupFunction = (host, _o, cb) => {
      asked.push(host);
      cb(Object.assign(new Error('막음'), { code: 'ENOTFOUND' }), '', 0);
    };
    try {
      const handler = createHandler(base({ AWS_ENDPOINT_URL: decoy.url }), {
        clock: { now: () => NOW },
        log: () => undefined,
        requestHandler: { httpAgent: new HttpAgent({ lookup }), httpsAgent: new HttpsAgent({ lookup }) },
      });
      expect(await handler({ schema: 1, key: 'sale:a', value: JSON.stringify(flag(1)) })).toEqual({ schema: 1, result: 'UNAVAILABLE', reason: 'error' });
      expect(decoy.requests).toEqual([]);
      expect(asked).toEqual([`${ACCOUNT}.cloudfront-kvs.global.api.aws`]);
    } finally {
      await decoy.close();
    }
  });
});
