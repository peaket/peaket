// 쓰기 함수의 차례·판 비교·충돌·지우기·마감·로그(docs/features/queue-admission.md Q-T71 ②③⑤⑥⑨, ADR-0456 결정 2·4·5).
// 함수 진입점(createHandler)과 흉내 저장소(node:http)로 바깥에서 본다. 다시 쓰기 3번·저장소 작업 1.5초 [가정]는 정본의 글자다.
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { LEAKS, loadHandler } from './contract.js';
import { DAY, flag, NOW, stubCredentials, type World, world } from './harness.js';

const KEY = 'sale:evt_1-a';
const OTHER = 'sale:evt_2-b';
const WRITTEN = { schema: 1, result: 'WRITTEN' };
const NEWER = { schema: 1, result: 'NEWER_STORED' };
const unavailable = (reason: string) => ({ schema: 1, result: 'UNAVAILABLE', reason });

beforeAll(() => {
  stubCredentials();
  return () => void vi.unstubAllEnvs();
});

const open: World[] = [];
const make = async (o?: Parameters<typeof world>[0]) => {
  const w = await world(o);
  open.push(w);
  return w;
};
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

/** 저장 값 하나를 넣어 둔 무대 */
async function stored(value: object | string | null, o?: Parameters<typeof world>[0]) {
  const w = await make(o);
  if (value !== null) w.kvs.set(KEY, value);
  return w;
}

describe('판 비교(Q-T71 ②)', () => {
  test('[ASVS v5.0.0-15.4.2] Q-T71 ② 저장된 판보다 작은 판은 쓰지 않고 NEWER_STORED다. 두 자리 판(9와 10)도 숫자로 견준다', async () => {
    const w = await stored(flag(5));
    expect(await w.put(KEY, flag(4, { soldOut: false }))).toEqual(NEWER);
    expect(w.kvs.json(KEY)).toEqual(flag(5));
    w.kvs.set(KEY, flag(10));
    expect(await w.put(KEY, flag(9, { soldOut: false }))).toEqual(NEWER);
    expect(w.kvs.json(KEY)).toEqual(flag(10));
    expect(w.kvs.count('put')).toBe(0);
    expect(w.kvs.count('delete')).toBe(0);
  });

  test('[ASVS v5.0.0-15.4.2] Q-T71 ② 같은 판·같은 값은 저장소에 쓰지 않고 WRITTEN이다', async () => {
    const w = await stored(flag(5));
    expect(await w.put(KEY, flag(5))).toEqual(WRITTEN);
    expect(w.kvs.count('put')).toBe(0);
    expect(w.kvs.json(KEY)).toEqual(flag(5));
  });

  test.each([
    ['매진 여부', { soldOut: false }],
    ['만료 시각', { expireAtMs: NOW + 2 * DAY }],
  ])('[ASVS v5.0.0-15.4.2] Q-T71 ② 같은 판이어도 값이 다르면 한 번 쓴다: %s', async (_what, change) => {
    const w = await stored(flag(5));
    expect(await w.put(KEY, flag(5, change))).toEqual(WRITTEN);
    expect(w.kvs.count('put')).toBe(1);
    expect(w.kvs.json(KEY)).toEqual(flag(5, change));
  });

  test('[ASVS v5.0.0-15.4.2] Q-T71 ② 큰 판은 한 번 쓰고 그 값이 남으며, 다른 회차의 값은 그대로다', async () => {
    const w = await stored(flag(5));
    w.kvs.set(OTHER, flag(3, { soldOut: false }));
    expect(await w.put(KEY, flag(6, { soldOut: false }))).toEqual(WRITTEN);
    expect(w.kvs.count('put')).toBe(1);
    expect(w.kvs.json(KEY)).toEqual(flag(6, { soldOut: false }));
    expect(w.kvs.json(OTHER)).toEqual(flag(3, { soldOut: false }));
    expect(await w.put(KEY, flag(10))).toEqual(WRITTEN);
    expect(w.kvs.json(KEY)).toEqual(flag(10));
  });
});

describe('판 표시 조건과 끼어든 쓰기(Q-T71 ③)', () => {
  /** 끼우는 다른 회차의 쓰기(저장소 전체의 판 표시가 바뀐다) */
  const interrupt = (w: World) => {
    let n = 0;
    return () => w.kvs.set(OTHER, flag(++n));
  };

  test.each([
    [1, 2],
    [3, 4],
  ])('[ASVS v5.0.0-15.4.2] Q-T71 ③ 키를 읽은 뒤 다른 회차의 쓰기가 %i번 끼면 처음부터 다시 읽어 PUT %i번 만에 쓴다', async (times, puts) => {
    const w = await stored(flag(5));
    w.kvs.before('put', interrupt(w), times);
    expect(await w.put(KEY, flag(6))).toEqual(WRITTEN);
    expect(w.kvs.count('put')).toBe(puts);
    // 판 표시와 키를 둘 다 다시 읽는다
    expect(w.kvs.count('describe')).toBe(puts);
    expect(w.kvs.count('get')).toBe(puts);
    expect(w.kvs.json(KEY)).toEqual(flag(6));
    expect(w.kvs.json(OTHER)).toEqual(flag(times));
  });

  test('[ASVS v5.0.0-15.4.2] Q-T71 ③ 네 번째 PUT도 부딪치면 UNAVAILABLE·conflict이고 더 쓰지 않으며 저장소는 끼어든 값 그대로다', async () => {
    const w = await stored(flag(5));
    w.kvs.before('put', interrupt(w), 5);
    expect(await w.put(KEY, flag(6))).toEqual(unavailable('conflict'));
    expect(w.kvs.count('put')).toBe(4);
    expect(w.kvs.json(KEY)).toEqual(flag(5));
    expect(w.kvs.json(OTHER)).toEqual(flag(4));
  });

  test('[ASVS v5.0.0-15.4.2] Q-T71 ③ 조건 실패가 HTTP 412로 와도 충돌로 보고 다시 한다', async () => {
    const w = await stored(flag(5));
    w.kvs.fail('put', { status: 412, type: 'PreconditionFailedException' });
    expect(await w.put(KEY, flag(6))).toEqual(unavailable('conflict'));
    expect(w.kvs.count('put')).toBe(4);
  });

  test('[ASVS v5.0.0-15.4.2] Q-T71 ③ 판 표시 읽기와 키 읽기 사이에 다른 회차의 쓰기가 껴도 다시 읽어 쓴다', async () => {
    const w = await stored(flag(5));
    w.kvs.beforeRequest(2, interrupt(w));
    expect(await w.put(KEY, flag(6))).toEqual(WRITTEN);
    expect(w.kvs.count('put')).toBe(2);
    expect(w.kvs.json(KEY)).toEqual(flag(6));
  });

  // 키를 먼저 읽는 틀린 구현은 첫 요청과 둘째 요청 사이에 낀 판 9를 옛 판 6으로 덮는다
  test.each([
    ['첫 읽기와 둘째 읽기 사이', 2],
    ['읽기와 PUT 사이', 3],
  ])('[ASVS v5.0.0-15.4.2] Q-T71 ③ 같은 회차의 더 큰 판이 끼면 NEWER_STORED이고 끼어든 값이 남는다: %s', async (_when, request) => {
    const w = await stored(flag(5));
    const newer = flag(9, { soldOut: false });
    w.kvs.beforeRequest(request, () => w.kvs.set(KEY, newer));
    expect(await w.put(KEY, flag(6))).toEqual(NEWER);
    expect(w.kvs.json(KEY)).toEqual(newer);
  });

  test('[ASVS v5.0.0-15.4.2] Q-T71 ③ 같은 회차를 둘이 겹쳐 쓰면 차례와 상관없이 큰 판이 남는다', async () => {
    const w = await stored(flag(5));
    for (let v = 6; v < 26; v += 2) {
      const order = v % 4 === 0 ? [v, v + 1] : [v + 1, v];
      const results = await Promise.all(order.map((n) => w.put(KEY, flag(n))));
      expect(results[order.indexOf(v + 1)], `판 ${v + 1}`).toEqual(WRITTEN);
      expect(w.kvs.json(KEY)).toEqual(flag(v + 1));
    }
  });
});

describe('만료된 값 지우기(Q-T71 ⑤)', () => {
  const past = (version: number) => flag(version, { expireAtMs: NOW - 1 });

  test.each([
    ['큰 판', past(5), past(6)],
    ['같은 판·같은 값(만료된 값을 다시 받음)', past(5), past(5)],
    ['만료가 꼭 지금', flag(5, { expireAtMs: NOW }), flag(6, { expireAtMs: NOW })],
  ])('Q-T71 ⑤ 저장 값과 받은 값이 둘 다 만료됐으면 키를 지운다: %s', async (_name, cur, next) => {
    const w = await stored(cur);
    w.kvs.set(OTHER, flag(1));
    const etag = w.kvs.etag;
    expect(await w.put(KEY, next)).toEqual(WRITTEN);
    expect(w.kvs.count('delete')).toBe(1);
    expect(w.kvs.count('put')).toBe(0);
    expect(w.kvs.requests.find((r) => r.op === 'delete')!.headers['if-match']).toBe(etag);
    expect(w.kvs.raw(KEY)).toBeNull();
    expect(w.kvs.json(OTHER)).toEqual(flag(1));
  });

  test.each([
    ['저장 값만 만료', past(5), flag(6)],
    ['받은 값만 만료', flag(5), past(6)],
    ['저장 값이 1ms 남음', flag(5, { expireAtMs: NOW + 1 }), past(6)],
  ])('Q-T71 ⑤ 한쪽만 만료됐으면 지우지 않고 받은 값을 쓴다: %s', async (_name, cur, next) => {
    const w = await stored(cur);
    expect(await w.put(KEY, next)).toEqual(WRITTEN);
    expect(w.kvs.count('delete')).toBe(0);
    expect(w.kvs.count('put')).toBe(1);
    expect(w.kvs.json(KEY)).toEqual(next);
  });

  test('Q-T71 ⑤ 저장 값이 없는데 만료된 값을 받으면 아무것도 쓰지 않고 WRITTEN이다', async () => {
    const w = await stored(null);
    expect(await w.put(KEY, past(3))).toEqual(WRITTEN);
    expect(w.kvs.count('put') + w.kvs.count('delete')).toBe(0);
    expect(w.kvs.raw(KEY)).toBeNull();
  });

  test('Q-T71 ⑤ 저장된 판이 더 크면 둘 다 만료돼도 지우지 않는다', async () => {
    const w = await stored(past(6));
    expect(await w.put(KEY, past(5))).toEqual(NEWER);
    expect(w.kvs.count('put') + w.kvs.count('delete')).toBe(0);
    expect(w.kvs.json(KEY)).toEqual(past(6));
  });

  test('[ASVS v5.0.0-15.4.2] Q-T71 ⑤ 지우기 직전에 살아 있는 큰 판이 끼면 지우지 않고 그 값이 남는다', async () => {
    const w = await stored(past(5));
    w.kvs.before('delete', () => w.kvs.set(KEY, flag(9)));
    expect(await w.put(KEY, past(6))).toEqual(NEWER);
    expect(w.kvs.json(KEY)).toEqual(flag(9));
  });
});

describe('저장소 실패와 마감(Q-T71 ⑥)', () => {
  // real-time: 소켓이 답하지 않는 마감은 실제 시계로만 잴 수 있다 HOT-012
  const live = (version: number) => ({ soldOut: true, version, expireAtMs: Date.now() + DAY });
  const real = { deps: { clock: { now: () => Date.now() } } };
  /**
   * 부르기 바로 전에 건 limitMs 타이머와 경주시킨다. 기계가 느려져도 두 타이머가 함께 밀리고 이른 것이 먼저 도므로,
   * 벽시계 위쪽 여유 없이도 '부르는 쪽의 1.9초보다 먼저'를 가른다
   */
  const race = async <T>(limitMs: number, call: () => Promise<T>): Promise<{ out: T | 'late'; ms: number }> => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((r) => (timer = setTimeout(() => r('late'), limitMs)));
    const from = performance.now();
    try {
      return { out: await Promise.race([call(), late]), ms: performance.now() - from };
    } finally {
      clearTimeout(timer);
    }
  };

  test.each(['describe', 'get', 'put'] as const)('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 저장소의 %s가 답하지 않으면 1.5초 [가정]에 timeout으로 끝나고 다시 부르지 않는다', async (op) => {
    const w = await make(real);
    w.kvs.hang(op);
    // 부르는 쪽의 1.9초 [가정]보다 먼저 끝나야 까닭이 전해진다
    const { out, ms } = await race(1_900, () => w.put(KEY, live(1)));
    expect(out).toEqual(unavailable('timeout'));
    expect(ms).toBeGreaterThan(1_400);
    expect(w.kvs.count(op)).toBe(1);
  });

  test('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 마감은 요청마다가 아니라 저장소 작업 전체에 건다(0.6초씩 늦은 읽기 둘 뒤의 PUT)', async () => {
    const w = await make(real);
    const late = () => new Promise<void>((r) => setTimeout(r, 600));
    w.kvs.before('describe', late);
    w.kvs.before('get', late);
    w.kvs.hang('put');
    const { out, ms } = await race(1_900, () => w.put(KEY, live(1)));
    expect(out).toEqual(unavailable('timeout'));
    expect(w.kvs.count('put')).toBe(1);
    expect(ms).toBeGreaterThan(1_400);
  });

  test('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 부딪쳐 다시 쓰는 동안에도 마감을 새로 세지 않는다(0.6초씩 늦은 두 바퀴째의 PUT)', async () => {
    const w = await make(real);
    let rounds = 0;
    w.kvs.before(
      'describe',
      async () => {
        await new Promise<void>((r) => setTimeout(r, 600));
        // 둘째 바퀴의 PUT은 답하지 않는다. 시도마다 1.5초를 새로 세면 2.1초에야 끝난다
        if (++rounds === 2) w.kvs.hang('put');
      },
      2,
    );
    w.kvs.before('put', () => w.kvs.set(OTHER, flag(1)));
    const { out, ms } = await race(1_900, () => w.put(KEY, live(1)));
    expect(out).toEqual(unavailable('timeout'));
    expect(ms).toBeGreaterThan(1_400);
    expect(w.kvs.count('describe')).toBe(2);
    expect(w.kvs.count('put')).toBe(2);
  });

  test('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 남은 실행 시간이 더 짧으면 그보다 먼저 timeout으로 답한다', async () => {
    const w = await make(real);
    w.kvs.hang('describe');
    const { out } = await race(800, () => w.handler({ schema: 1, key: KEY, value: JSON.stringify(live(1)) }, { getRemainingTimeInMillis: () => 800 }));
    expect(out).toEqual(unavailable('timeout'));
  });

  test.each([
    ['describe', 403, 'AccessDeniedException', 'denied'],
    ['get', 403, 'AccessDeniedException', 'denied'],
    ['put', 403, 'AccessDeniedException', 'denied'],
    ['put', 402, 'ServiceQuotaExceededException', 'quota'],
    ['describe', 429, 'ThrottlingException', 'quota'],
    ['describe', 500, 'InternalServerException', 'error'],
    ['put', 500, 'InternalServerException', 'error'],
    ['put', 400, 'ValidationException', 'error'],
    ['describe', 404, 'ResourceNotFoundException', 'not_found'],
    ['put', 404, 'ResourceNotFoundException', 'not_found'],
  ] as const)('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 저장소의 %s가 %i %s이면 %s이고 그 요청은 한 번뿐이다(SDK 재시도 없음)', async (op, status, type, reason) => {
    const w = await stored(flag(5));
    w.kvs.fail(op, { status, type });
    expect(await w.put(KEY, flag(6))).toEqual(unavailable(reason));
    expect(w.kvs.count(op)).toBe(1);
    expect(w.kvs.json(KEY)).toEqual(flag(5));
  });

  test('[ASVS v5.0.0-16.5.2] Q-T71 ⑥ 저장소에 잇지 못해도 던지지 않고 UNAVAILABLE·error로 답한다', async () => {
    const w = await world();
    await w.close();
    expect(await w.put(KEY, flag(1))).toEqual(unavailable('error'));
  });
});

describe('로그(Q-T71 ⑨)', () => {
  const MARK = 'SECRET-MARK-7f3a';

  test('Q-T71 ⑨ 쓰기마다 한 줄 JSON에 범위·키·결과·시도 수·걸린 시간을 남긴다', async () => {
    const w = await stored(flag(5));
    await w.put(KEY, flag(6));
    expect(w.logs).toHaveLength(1);
    expect(JSON.parse(w.logs[0]!)).toMatchObject({ event: 'edge_flag_write', scope: 'sale', key: KEY, result: 'WRITTEN', attempts: 1, ms: expect.any(Number) });
    w.kvs.before('put', () => w.kvs.set(OTHER, flag(1)), 5);
    await w.put(KEY, flag(7));
    expect(w.logs).toHaveLength(2);
    expect(JSON.parse(w.logs[1]!)).toMatchObject({ key: KEY, result: 'UNAVAILABLE', reason: 'conflict', attempts: 4 });
  });

  test('[ASVS v5.0.0-13.3.2] Q-T71 ⑨ 저장소의 오류 글·자격 증명·서명 머리는 로그와 답 어디에도 없다', async () => {
    const w = await stored(flag(5));
    for (const [status, type] of [
      [403, 'AccessDeniedException'],
      [500, 'InternalServerException'],
      [400, MARK],
    ] as const) {
      w.kvs.fail('put', { status, type, message: `${MARK} arn:aws:iam::123456789012:role/x arr:key:k9` });
      const answer = JSON.stringify(await w.put(KEY, flag(6)));
      for (const leak of [MARK, ...LEAKS]) expect(answer).not.toContain(leak);
    }
    expect(w.logs).toHaveLength(3);
    for (const l of w.logs) {
      for (const leak of LEAKS) expect(l).not.toContain(leak);
      expect(l).not.toContain(MARK);
      expect(l).not.toContain('arr:key');
      expect(l).not.toContain('arn:aws:iam');
    }
  });

  test.each(['arr:key:k9', 'arr:cur', `sale:${MARK}/x`])('[ASVS v5.0.0-13.3.2] Q-T71 ⑨ 거절한 키는 로그에 (rejected)로만 남는다: %s', async (key) => {
    const w = await make();
    expect(await w.put(key, flag(1))).toEqual({ schema: 1, result: 'REJECTED', reason: 'key' });
    expect(w.logs).toHaveLength(1);
    expect(JSON.parse(w.logs[0]!)).toMatchObject({ event: 'edge_flag_write', key: '(rejected)', result: 'REJECTED', reason: 'key' });
    expect(w.logs[0]).not.toContain(key);
  });

  test('Q-T71 ⑨ 로그 함수를 주지 않으면 표준 출력에 같은 한 줄을 쓴다', async () => {
    const createHandler = await loadHandler();
    const w = await stored(flag(5));
    const lines: string[] = [];
    const out = vi.spyOn(process.stdout, 'write').mockImplementation((c: string | Uint8Array) => {
      lines.push(String(c));
      return true;
    });
    const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(`${a.join(' ')}\n`));
    try {
      await createHandler(
        { PEAKET_ENV: 'ci', PEAKET_EDGE_WRITER_SCOPE: 'sale', PEAKET_EDGE_WRITER_KVS_ARN: w.kvs.arn, PEAKET_EDGE_WRITER_KVS_ENDPOINT: w.kvs.url },
        { clock: { now: () => NOW }, requestHandler: w.kvs.requestHandler },
      )({ schema: 1, key: KEY, value: JSON.stringify(flag(6)) });
    } finally {
      out.mockRestore();
      log.mockRestore();
    }
    const own = lines.filter((l) => l.includes('edge_flag_write'));
    expect(own).toHaveLength(1);
    expect(JSON.parse(own[0]!)).toMatchObject({ event: 'edge_flag_write', key: KEY, result: 'WRITTEN' });
  });
});
