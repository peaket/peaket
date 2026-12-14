// 배포 진입점 src/lambda.ts(lambda.handler)의 조립(docs/features/queue-admission.md Q-T71 ⑦, 계획 docs/review/plans/HOT-012-edge-adapters.md §2.1).
// 읽히는 순간 환경 값을 확인하고, 그 환경 값으로 만든 함수를 내놓는다. 다른 시험은 createHandler를 바로 부르므로 이 파일이 배포한 모양을 본다.
import dns from 'node:dns';
import { SignatureV4a } from '@aws-sdk/signature-v4a';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CREDENTIALS, type Handler } from './contract.js';
import { FakeKvs, loopback } from './fake-kvs.js';
import { stubCredentials } from './harness.js';

/** 변수로 넘겨 구현 전에도 시험 파일 자체는 읽힌다 */
const LAMBDA: string = '../src/lambda.ts';
/** 진입점을 처음부터 다시 읽는다(함수가 새로 뜬 것과 같다) */
async function boot(): Promise<Record<string, unknown>> {
  vi.resetModules();
  return (await import(/* @vite-ignore */ LAMBDA)) as Record<string, unknown>;
}

let kvs: FakeKvs;
const names: string[] = [];
beforeEach(async () => {
  stubCredentials();
  kvs = await FakeKvs.start();
  names.length = 0;
  vi.stubEnv('AWS_REGION', 'ap-northeast-2');
  vi.stubEnv('PEAKET_ENV', 'ci');
  vi.stubEnv('PEAKET_EDGE_WRITER_SCOPE', 'sale');
  vi.stubEnv('PEAKET_EDGE_WRITER_KVS_ARN', kvs.arn);
  vi.stubEnv('PEAKET_EDGE_WRITER_KVS_ENDPOINT', kvs.url);
  // 진입점에는 시험 손잡이(requestHandler)를 넘길 수 없다. 이름 풀기만 127.0.0.1로 바꾼다
  vi.spyOn(dns, 'lookup').mockImplementation(loopback(names) as unknown as typeof dns.lookup);
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(console, 'log').mockReturnValue(undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await kvs.close();
});

const value = () => ({ soldOut: true, version: 3, expireAtMs: Date.now() + 86_400_000 });

describe('배포 진입점(Q-T71 ⑦)', () => {
  test('Q-T71 ⑦ 진입점이 내놓는 handler가 프로세스 환경 값의 범위·저장소로 실제로 쓴다', async () => {
    const { handler } = (await boot()) as { handler: Handler };
    expect(handler).toBeTypeOf('function');
    const v = value();
    expect(await handler({ schema: 1, key: 'sale:evt_1-a', value: JSON.stringify(v) })).toEqual({ schema: 1, result: 'WRITTEN' });
    expect(kvs.json('sale:evt_1-a')).toEqual(v);
    // 범위도 환경 값이다
    expect(await handler({ schema: 1, key: 'mode:entry', value: JSON.stringify({ on: true, expireAtMs: v.expireAtMs }) })).toEqual({ schema: 1, result: 'REJECTED', reason: 'key' });
  });

  // 첫 서명은 곡선 표를 만드느라 CPU를 많이 쓴다. 호출 안에서 하면 저장소 마감 1.5초 [가정]를 먹어 쉬다 뜬 함수의 첫 쓰기(매진 켬·끔)가 timeout이 된다
  test('Q-T71 ⑦ 진입점을 읽는 동안 서명 계산을 한 번 끝내 두고, 저장소에는 아무것도 보내지 않는다', async () => {
    const sign = vi.spyOn(SignatureV4a.prototype, 'sign');
    const { handler } = (await boot()) as { handler: Handler };
    expect(sign.mock.settledResults.map((r) => r.type)).toEqual(['fulfilled']);
    expect(kvs.requests).toEqual([]);
    expect(names).toEqual([]);
    // 준비에 쓴 가짜 자격 증명이 실제 요청에 섞이지 않는다
    await handler({ schema: 1, key: 'sale:evt_1-a', value: JSON.stringify(value()) });
    expect(kvs.requests.map((r) => r.op)).toEqual(['describe', 'get', 'put']);
    for (const r of kvs.requests) expect(r.headers.authorization).toContain(`Credential=${CREDENTIALS.AWS_ACCESS_KEY_ID}/`);
  });

  test.each([
    ['PEAKET_EDGE_WRITER_SCOPE', undefined],
    ['PEAKET_EDGE_WRITER_SCOPE', 'both'],
    ['PEAKET_EDGE_WRITER_KVS_ARN', undefined],
  ])('Q-T71 ⑦ 환경 값이 틀리면 진입점을 읽는 순간 실패해 함수가 뜨지 않는다: %s=%s', async (name, v) => {
    vi.stubEnv(name, v);
    await expect(boot()).rejects.toThrow(new RegExp(name));
  });

  test('Q-T71 ⑦ 흉내 주소가 있는데 환경 이름이 없으면(운영으로 본다) 함수가 뜨지 않는다', async () => {
    vi.stubEnv('PEAKET_ENV', undefined);
    await expect(boot()).rejects.toThrow(/PEAKET_EDGE_WRITER_KVS_ENDPOINT/);
  });
});
