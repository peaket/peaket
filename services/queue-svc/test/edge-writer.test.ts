// queue-svc의 엣지 쓰기 어댑터(LambdaEdgeSaleFlags)를 흉내 Lambda → 실제 쓰기 함수 코드 → 흉내 저장소에 이어 본다
// (docs/features/queue-admission.md Q-T71 ①②⑥⑨⑩⑫, ADR-0456 결정 2·4·5, 계획 docs/review/plans/HOT-012-edge-adapters.md §2.2·§4·§10).
// 마감 1.9초·맞추기의 쓰기 마감 2초 [가정]는 정본의 글자다. 저장소 쪽 규칙은 services/edge-flag-writer/test가 본다.
import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import vm from 'node:vm';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { CREDENTIALS, LEAKS, loadHandler } from '../../edge-flag-writer/test/contract.js';
import { FakeKvs } from '../../edge-flag-writer/test/fake-kvs.js';
import * as sale from '../src/modules/sale/index.js';
import { type EdgeFlagEntry, EdgeFlagsUnavailable, edgeFlagEntry } from '../src/modules/sale/index.js';
import { edgeFlagRejectedClass, edgeSaleFlagsCases, edgeWorld, NOW } from './edge-sale-flags-cases.js';
import { FakeLambda, FUNCTION_ARN, HttpEdgeStore } from './fake-lambda.js';
import { saleEvent } from './sale-state-cases.js';

interface Adapter {
  put(e: EdgeFlagEntry): Promise<'WRITTEN' | 'NEWER_STORED'>;
  close(): void;
}
type FromEnv = (env: Record<string, string | undefined>, o?: { onResult?: (r: string) => void }) => Adapter | undefined;

const DAY = 86_400_000;
const E = 'evt_1-a';
const entry = (version: number, o: { soldOut?: boolean; eventId?: string } = {}) => edgeFlagEntry(o.eventId ?? E, { soldOut: o.soldOut ?? true, version, expireAtMs: NOW + DAY });

const open: (() => void | Promise<void>)[] = [];
beforeAll(() => {
  for (const [k, v] of Object.entries(CREDENTIALS)) vi.stubEnv(k, v);
});
afterAll(() => void vi.unstubAllEnvs());
afterEach(async () => {
  while (open.length) await open.pop()!();
});

/** 어댑터 하나와 그 뒤의 흉내 서버 둘. SDK가 처음 부를 때 드는 시간이 마감 시험에 섞이지 않게 warm이면 한 번 불러 두고 기록을 비운다 */
async function stage(o: { warm?: boolean; now?: () => number } = {}) {
  const edgeSaleFlagsFromEnv = (sale as unknown as { edgeSaleFlagsFromEnv?: FromEnv }).edgeSaleFlagsFromEnv;
  if (!edgeSaleFlagsFromEnv) throw new Error('구현 없음: src/modules/sale/index.ts가 edgeSaleFlagsFromEnv를 내놓지 않는다');
  const createHandler = await loadHandler();
  const kvs = await FakeKvs.start();
  open.push(() => kvs.close());
  const logs: string[] = [];
  const handler = createHandler(
    { PEAKET_ENV: 'ci', PEAKET_EDGE_WRITER_SCOPE: 'sale', PEAKET_EDGE_WRITER_KVS_ARN: kvs.arn, PEAKET_EDGE_WRITER_KVS_ENDPOINT: kvs.url, AWS_REGION: 'ap-northeast-2' },
    { clock: { now: o.now ?? (() => NOW) }, requestHandler: kvs.requestHandler, log: (l) => void logs.push(l), random: () => 0 },
  );
  const lambda = await FakeLambda.start(handler);
  open.push(() => lambda.close());
  const results: string[] = [];
  const adapter = edgeSaleFlagsFromEnv({ PEAKET_ENV: 'ci', PEAKET_EDGE_WRITER_FUNCTION: FUNCTION_ARN, PEAKET_LAMBDA_ENDPOINT: lambda.url }, { onResult: (r) => void results.push(r) });
  if (!adapter) throw new Error('환경 값이 있는데 어댑터가 없다');
  open.push(() => adapter.close());
  if (o.warm) {
    await adapter.put(entry(1, { eventId: 'warm' }));
    kvs.remove('sale:warm');
    kvs.forgetRequests();
    lambda.invocations.length = 0;
    logs.length = 0;
    results.length = 0;
  }
  return { kvs, lambda, adapter, results, logs, store: new HttpEdgeStore(adapter, lambda, kvs) };
}

/** 엣지 진입 함수(edge/entry-viewer-request.js)를 흉내 저장소의 지금 값으로 돌린다. 410이면 그 상태, 원본으로 보내면 null */
async function edgeStatus(kvs: FakeKvs, eventId: string): Promise<number | null> {
  const src = readFileSync(new URL('../edge/entry-viewer-request.js', import.meta.url), 'utf8').replace(/^import .*;\r?$/gm, '');
  const get = async (key: string, o?: { format?: string }) => {
    const v = kvs.raw(key);
    if (v === null) throw new Error('KeyNotFound');
    return o?.format === 'json' ? (JSON.parse(v) as unknown) : v;
  };
  class FixedDate extends Date {
    static override now() {
      return NOW;
    }
  }
  const box: Record<string, unknown> = { cf: { kvs: () => ({ get }) }, crypto: {}, Buffer, Date: FixedDate };
  vm.runInNewContext(`${src}\n;this.handler = handler;`, box);
  const out = (await (box.handler as (e: unknown) => Promise<{ statusCode?: number }>)({
    context: { requestId: 'r' },
    request: { method: 'POST', uri: `/v1/queues/${eventId}/entries`, querystring: {}, headers: {}, cookies: {} },
  })) as { statusCode?: number };
  return out.statusCode ?? null;
}

describe('매진 사건이 엣지까지 닿는다(Q-T71 ①)', () => {
  test('Q-T71 ① 매진 판이 함수를 거쳐 sale:{회차 ID}의 세 칸 값으로 남고, 그 값을 읽은 엣지 진입 함수가 410을 낸다. 풀리면 원본으로 보낸다', async () => {
    const s = await stage();
    const w = await edgeWorld(s.store);
    expect(await edgeStatus(s.kvs, w.eventId)).toBeNull();
    await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 3, available: 0 }));
    // 판매 종료는 공연 하루 전(openSchedule: 공연은 이틀 뒤)
    expect(s.kvs.json(`sale:${w.eventId}`)).toEqual({ soldOut: true, version: 3, expireAtMs: NOW + DAY });
    expect(await edgeStatus(s.kvs, w.eventId)).toBe(410);
    expect(s.results).toEqual(['written']);
    await w.apply.run(saleEvent(w.eventId, { status: 'ON_SALE', previousStatus: 'SOLD_OUT', version: 4 }));
    expect(s.kvs.json(`sale:${w.eventId}`)).toEqual({ soldOut: false, version: 4, expireAtMs: NOW + DAY });
    expect(await edgeStatus(s.kvs, w.eventId)).toBeNull();
  });

  test('Q-T71 ① 저장소 요청은 판 표시 읽기 → 키 읽기 → PUT 차례로 하나씩 가고, PUT은 읽은 판 표시를 조건으로 싣는다', async () => {
    const s = await stage();
    s.kvs.set('sale:other', { soldOut: false, version: 1, expireAtMs: NOW + DAY });
    const etag = s.kvs.etag;
    expect(await s.adapter.put(entry(1))).toBe('WRITTEN');
    expect(s.kvs.requests.map((r) => [r.op, r.key])).toEqual([
      ['describe', null],
      ['get', `sale:${E}`],
      ['put', `sale:${E}`],
    ]);
    expect(s.kvs.maxInFlight).toBe(1);
    expect(s.kvs.requests[2]!.headers['if-match']).toBe(etag);
  });

  test('[ASVS v5.0.0-13.3.2] Q-T71 ① 저장소 요청은 모두 여러 리전용 서명(AWS4-ECDSA-P256-SHA256)을 싣는다', async () => {
    const s = await stage();
    await s.adapter.put(entry(1));
    expect(s.kvs.requests).toHaveLength(3);
    for (const r of s.kvs.requests) expect(r.headers.authorization, r.op).toMatch(/^AWS4-ECDSA-P256-SHA256 .*Signature=[0-9a-f]+/);
  });

  test('Q-T71 ① 어댑터는 별칭까지 붙은 함수를 결과를 기다리는 호출로 부르고, 본문은 schema·key·value 셋이다', async () => {
    const s = await stage();
    const e = entry(7);
    expect(await s.adapter.put(e)).toBe('WRITTEN');
    expect(s.lambda.invocations).toHaveLength(1);
    expect(s.lambda.invocations[0]).toMatchObject({ functionName: FUNCTION_ARN, type: 'RequestResponse' });
    expect(s.lambda.invocations[0]!.payload).toEqual({ schema: 1, key: e.key, value: e.value });
  });

  test('[ASVS v5.0.0-13.3.2] Q-T71 ① sale: 접두사가 아닌 키는 함수를 부르기 전에 RangeError다', async () => {
    const s = await stage();
    for (const key of ['arr:cur', 'mode:entry', 'Sale:a', '']) await expect(s.adapter.put({ key, value: entry(1).value, version: 1 }), key).rejects.toBeInstanceOf(RangeError);
    expect(s.lambda.invocations).toEqual([]);
  });
});

describe('늦게 도착한 옛 호출(Q-T71 ②)', () => {
  test('[ASVS v5.0.0-15.4.2] Q-T71 ② 부른 쪽이 마감으로 포기한 판 5의 호출이 판 6 뒤에 돌아도 저장 값은 판 6 그대로다', async () => {
    const s = await stage({ warm: true });
    const g = s.lambda.gate();
    const old = s.adapter.put(entry(5));
    const gaveUp = expect(old).rejects.toBeInstanceOf(EdgeFlagsUnavailable);
    await g.entered;
    await gaveUp;
    expect(await s.adapter.put(entry(6, { soldOut: false }))).toBe('WRITTEN');
    const kept = { soldOut: false, version: 6, expireAtMs: NOW + DAY };
    expect(s.kvs.json(`sale:${E}`)).toEqual(kept);
    g.release();
    await s.lambda.settled();
    // 붙잡혔던 호출이 실제로 저장소까지 갔다 물러났다
    expect(s.lambda.invocations.map((i) => i.result)).toEqual([
      { schema: 1, result: 'NEWER_STORED' },
      { schema: 1, result: 'WRITTEN' },
    ]);
    expect(s.kvs.json(`sale:${E}`)).toEqual(kept);
  });

  test('[ASVS v5.0.0-15.4.2] Q-T71 ② 부른 쪽이 포기했는데 함수가 쓴 판은, 다음 맞추기가 같은 값이라 WRITTEN이고 다시 쓰지 않는다', async () => {
    const s = await stage({ warm: true });
    const g = s.lambda.gate();
    const gaveUp = expect(s.adapter.put(entry(5))).rejects.toBeInstanceOf(EdgeFlagsUnavailable);
    await g.entered;
    await gaveUp;
    g.release();
    await s.lambda.settled();
    expect(s.kvs.count('put')).toBe(1);
    expect(await s.adapter.put(entry(5))).toBe('WRITTEN');
    expect(s.kvs.count('put')).toBe(1);
  });
});

describe('함수가 쓰지 못한 까닭(Q-T71 ⑥)', () => {
  type Break = (l: FakeLambda) => void;
  const answer = (r: object): Break => (l) => void (l.reply = { body: JSON.stringify({ schema: 1, ...r }) });
  const http = (status: number, type: string): Break => (l) => void (l.fail = { status, type });
  const cases: [string, Break, string][] = [
    ['HTTP 403', http(403, 'AccessDeniedException'), 'denied'],
    ['HTTP 429', http(429, 'TooManyRequestsException'), 'throttled'],
    ['HTTP 500', http(500, 'ServiceException'), 'error'],
    ['HTTP 404', http(404, 'ResourceNotFoundException'), 'error'],
    ['함수 오류 머리', (l) => void (l.reply = { body: '{"errorType":"Error","errorMessage":"x"}', functionError: 'Unhandled' }), 'bad_response'],
    ['함수 오류 머리에 WRITTEN 본문', (l) => void (l.reply = { body: '{"schema":1,"result":"WRITTEN"}', functionError: 'Unhandled' }), 'bad_response'],
    ['JSON이 아닌 본문', (l) => void (l.reply = { body: '<html>' }), 'bad_response'],
    ['빈 본문', (l) => void (l.reply = { body: '' }), 'bad_response'],
    ['null 본문', (l) => void (l.reply = { body: 'null' }), 'bad_response'],
    ['모르는 result', answer({ result: 'OK' }), 'bad_response'],
    ['모르는 schema', (l) => void (l.reply = { body: '{"schema":2,"result":"WRITTEN"}' }), 'bad_response'],
    ['UNAVAILABLE conflict', answer({ result: 'UNAVAILABLE', reason: 'conflict' }), 'conflict'],
    ['UNAVAILABLE timeout', answer({ result: 'UNAVAILABLE', reason: 'timeout' }), 'timeout'],
    ['UNAVAILABLE denied', answer({ result: 'UNAVAILABLE', reason: 'denied' }), 'denied'],
    ['UNAVAILABLE not_found', answer({ result: 'UNAVAILABLE', reason: 'not_found' }), 'error'],
    ['UNAVAILABLE quota', answer({ result: 'UNAVAILABLE', reason: 'quota' }), 'throttled'],
    ['UNAVAILABLE error', answer({ result: 'UNAVAILABLE', reason: 'error' }), 'error'],
  ];

  const MARK = 'SECRET-MARK-7f3a arr:key:k9';
  /** 이름, 함수의 답, 오류에 실릴 까닭 */
  const rejected: [string, Break, string][] = [
    ['REJECTED request', answer({ result: 'REJECTED', reason: 'request' }), 'request'],
    ['REJECTED key', answer({ result: 'REJECTED', reason: 'key' }), 'key'],
    ['REJECTED value', answer({ result: 'REJECTED', reason: 'value' }), 'value'],
    ['REJECTED expiry', answer({ result: 'REJECTED', reason: 'expiry' }), 'expiry'],
    ['REJECTED version_jump', answer({ result: 'REJECTED', reason: 'version_jump' }), 'version_jump'],
    ['REJECTED 모르는 까닭', answer({ result: 'REJECTED', reason: MARK }), 'unknown'],
    ['REJECTED 객체에 본래 있는 이름', answer({ result: 'REJECTED', reason: 'constructor' }), 'unknown'],
    ['REJECTED 까닭이 글자가 아님', answer({ result: 'REJECTED', reason: [MARK] }), 'unknown'],
    ['REJECTED 까닭 없음', answer({ result: 'REJECTED' }), 'unknown'],
  ];

  test.each(rejected)('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 입력 거절은 저장소 장애와 다른 EdgeFlagRejected로 끝나고 까닭을 싣는다. 모르는 까닭은 unknown이고 받은 글을 싣지 않는다: %s', async (_name, broke, reason) => {
    const s = await stage({ warm: true });
    broke(s.lambda);
    const err = await s.adapter.put(entry(1)).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(edgeFlagRejectedClass());
    expect(err).not.toBeInstanceOf(EdgeFlagsUnavailable);
    expect(err).toMatchObject({ name: 'EdgeFlagRejected', reason });
    expect(inspect(err, { depth: 12 })).not.toContain('SECRET-MARK');
    expect(s.results).toEqual(['rejected']);
    expect(s.lambda.invocations).toHaveLength(1);
    expect(s.kvs.requests).toEqual([]);
  });

  test.each(cases)('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 바로 EdgeFlagsUnavailable로 끝나고 다시 부르지 않으며 까닭 하나로 센다: %s', async (_name, broke, result) => {
    const s = await stage({ warm: true });
    broke(s.lambda);
    const from = performance.now();
    await expect(s.adapter.put(entry(1))).rejects.toBeInstanceOf(EdgeFlagsUnavailable);
    // 마감(1.9초)을 기다리지 않는다
    expect(performance.now() - from).toBeLessThan(1_000);
    expect(s.results).toEqual([result]);
    expect(s.lambda.invocations).toHaveLength(1);
    expect(s.kvs.requests).toEqual([]);
  });

  test('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 쓴 것과 저장된 판이 더 큰 것은 실패가 아니고 written·newer_stored로 센다', async () => {
    const s = await stage();
    expect(await s.adapter.put(entry(6))).toBe('WRITTEN');
    expect(await s.adapter.put(entry(5))).toBe('NEWER_STORED');
    expect(s.results).toEqual(['written', 'newer_stored']);
  });

  // real-time: 소켓이 답하지 않는 마감은 실제 시계로만 잴 수 있다 HOT-012
  test('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 함수가 답하지 않으면 맞추기의 마감(2초 [가정])보다 먼저 1.9초 [가정]에 timeout으로 끝나고 다시 부르지 않는다', async () => {
    const s = await stage({ warm: true });
    s.lambda.hang = true;
    // 맞추기가 하듯 부르기 바로 전에 2초 타이머를 건다. 기계가 느려져도 둘이 함께 밀리고 이른 것이 먼저 돈다
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((r) => (timer = setTimeout(() => r('late'), 2_000)));
    const from = performance.now();
    const out = await Promise.race([s.adapter.put(entry(1)).catch((e: unknown) => e), late]);
    const ms = performance.now() - from;
    clearTimeout(timer);
    expect(out).toBeInstanceOf(EdgeFlagsUnavailable);
    expect(ms).toBeGreaterThan(1_800);
    expect(s.results).toEqual(['timeout']);
    expect(s.lambda.invocations).toHaveLength(1);
  });

  test('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 함수에 잇지 못해도 EdgeFlagsUnavailable이고 error로 센다', async () => {
    const s = await stage();
    await s.lambda.close();
    await expect(s.adapter.put(entry(1))).rejects.toBeInstanceOf(EdgeFlagsUnavailable);
    expect(s.results).toEqual(['error']);
  });

  test.each([...cases, ...rejected].filter(([n]) => ['HTTP 403', 'HTTP 429', '함수 오류 머리', 'JSON이 아닌 본문', 'REJECTED version_jump', 'UNAVAILABLE conflict'].includes(n)))(
    '[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 매진 사건이면 엣지 쓰기가 실패해도 판매 상태(notice)는 쓰고 맞추지 못한 회차로 센다: %s',
    async (_name, broke) => {
      const s = await stage();
      broke(s.lambda);
      const w = await edgeWorld(s.store);
      expect(await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }))).toMatchObject({ kind: 'APPLIED' });
      expect(w.states.noticeOf(w.eventId)).toMatchObject({ saleState: 'SOLD_OUT', saleVersion: '1' });
      expect(w.unsynced).toEqual({ on: 1, off: 0 });
      expect(s.kvs.raw(`sale:${w.eventId}`)).toBeNull();
    },
  );
});

describe('실패 때의 로그와 오류 글(Q-T71 ⑨)', () => {
  const MARK = 'SECRET-MARK-7f3a';
  // 로그는 오류 객체의 원인(cause)까지 찍으므로 깊게 펼쳐 본다
  const deep = (v: unknown) => inspect(v, { depth: 12, showHidden: false });

  test.each<[string, (s: Awaited<ReturnType<typeof stage>>) => void]>([
    ['함수 호출이 거절됨', (s) => void (s.lambda.fail = { status: 403, type: 'AccessDeniedException', message: `${MARK} arr:key:k9` })],
    ['함수가 던짐', (s) => void (s.lambda.reply = { body: JSON.stringify({ errorType: 'Error', errorMessage: `${MARK} arr:key:k9` }), functionError: 'Unhandled' })],
    ['깨진 답', (s) => void (s.lambda.reply = { body: `${MARK} arr:key:k9` })],
    ['저장소가 거절함', (s) => s.kvs.fail('describe', { status: 403, type: 'AccessDeniedException', message: `${MARK} arr:key:k9` })],
  ])('[ASVS v5.0.0-13.3.2] Q-T71 ⑨ 함수 로그·queue-svc 경고·오류 글 어디에도 AWS 오류 글·서명 키 이름·자격 증명·서명 머리가 없다: %s', async (_name, broke) => {
    const s = await stage();
    broke(s);
    const err = await s.adapter.put(entry(1)).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(EdgeFlagsUnavailable);
    const w = await edgeWorld(s.store);
    await w.apply.run(saleEvent(w.eventId, { status: 'SOLD_OUT', version: 1 }));
    expect(w.warnings.length).toBeGreaterThan(0);
    for (const text of [deep(err), deep(w.warnings), s.logs.join('\n')]) {
      for (const leak of [MARK, 'arr:key', ...LEAKS]) expect(text).not.toContain(leak);
    }
  });

  test('[ASVS v5.0.0-13.3.2] Q-T71 ⑨ 부르기 전에 거절한 키 글은 오류 글에 없다', async () => {
    const s = await stage();
    const err = await s.adapter.put({ key: 'arr:key:k9', value: '{}', version: 1 }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RangeError);
    expect(deep(err)).not.toContain('arr:key:k9');
  });
});

describe('먼 회차를 하루에 한 번만 쓴다(Q-T71 ⑫)', () => {
  test('Q-T71 ⑫ 판매 종료가 500일 뒤인 회차는 같은 날 60초마다 다시 맞춰도 저장소의 PUT이 늘지 않고, 다음 날 한 번 쓴다', async () => {
    const clock = { now: () => NOW };
    const s = await stage({ warm: true, now: () => clock.now() });
    const w = await edgeWorld(s.store);
    clock.now = () => w.clock.now();
    const far = await w.addEvent(NOW + 500 * DAY);
    const again = () => w.apply.run(saleEvent(far, { status: 'SOLD_OUT', version: 1 }));
    await again();
    expect(s.kvs.count('put')).toBe(1);
    for (let i = 0; i < 3; i++) {
      w.clock.advance(61_000);
      await again();
    }
    // 함수는 불렀고(다른 파드가 덮은 값을 바로잡는 확인), 값이 같아 쓰지 않았다
    expect(s.lambda.invocations).toHaveLength(4);
    expect(s.kvs.count('put')).toBe(1);
    w.clock.advance(DAY);
    await again();
    expect(s.kvs.count('put')).toBe(2);
    w.clock.advance(61_000);
    await again();
    expect(s.kvs.count('put')).toBe(2);
  });
});

// 시험 대역과 같은 사례를 실제 어댑터로 다시 돈다(대역과 실제가 짝인지, Q-T63 ①~⑤·⑦)
describe('Q-T71 ⑩ 엣지 매진 표시 맞추기를 실제 어댑터로 다시 돈다', () => {
  edgeSaleFlagsCases('흉내 Lambda·저장소', 'Q-T71 ⑩ ', {
    make: async (o) => (await stage({ warm: true, ...o })).store,
    shortDeadlineMs: 400,
  });
});
