// 회차 취소 판정을 파트너 알림으로 보낸다(PS-08~PS-10·PS-12·PS-15, ADR-0517 결정 3, SCR-062). 계획 docs/review/plans/FEAT-partner-inbox-settle-2026-12-22.md §2.
// 요청 → 판정 → 확정·반려를 실제 HTTP 경로로 밟고, core-svc가 받은 것을 본다. 바로 보내든 고리가 보내든 구현이 고른다(고리를 돌린 뒤의 결과만 본다).
// 실제 PostgreSQL의 겹친 파드·되돌림·마이그레이션은 test-int/event-cancellation-notice.int.test.ts, 진짜 core-svc까지는 event-cancellation-notice-flow.int.test.ts가 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FAILURES_METRIC, type CoreMode, FakeCore, MIN, opsStage, type Ops, START, TOKEN } from './event-cancellation-notice-support.js';

let s: Ops;
beforeEach(async () => {
  const clock = fakeClock({ now: START });
  const core = new FakeCore(() => clock.now());
  vi.stubGlobal('fetch', core.fetch);
  s = await opsStage({ core, clock });
});
afterEach(async () => {
  // PS-09 ⑲가 시간 한도로 실패해도 다음 시험이 멈춘 시계와 붙든 답을 물려받지 않게 한다
  vi.useRealTimers();
  s.core.release();
  await s.close();
  vi.unstubAllGlobals();
});

/** 파트너 웹훅이 쓰는 두 칸(ADR-0564). 시험의 판정은 늘 주최 측 귀책이다 */
const DECIDED = { fault: 'ORGANIZER', confirmedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) as string };

describe('PS-08 무엇을 언제 보내는가', () => {
  test('PS-08 ① PS-12 취소가 확정되면 요청·회차·판매자·종류·결과와 귀책 갈래·확정 시각만 한 번 보내고, 요청·판정 때는 보내지 않는다 [ASVS v5.0.0-14.2.6]', async () => {
    const r = s.round();
    const id = await s.request(r);
    await s.ticks(1);
    await s.judge(id);
    await s.ticks(1);
    expect(s.core.sent).toEqual([]);
    expect((await s.approve(id)).body['status']).toBe('RUNNING');
    await s.ticks(3);
    // 칸이 더 있으면(내부 판정 사유·판정자·금액) 실패한다
    expect(s.core.sent.map(({ body, token }) => ({ body, token }))).toStrictEqual([{ body: { requestId: id, eventId: r.eventId, promoterId: r.promoterId, kind: 'CANCEL', result: 'CONFIRMED', ...DECIDED }, token: TOKEN }]);
  });

  test('PS-08 ② PS-12 연기가 확정되면 새 시작 시각을 함께 한 번 보낸다', async () => {
    const r = s.round();
    const id = await s.confirmed(r, { kind: 'POSTPONE', newStartsAt: '2027-03-20T19:00:00+09:00' });
    await s.ticks(3);
    expect(s.core.accepted).toStrictEqual([{ requestId: id, eventId: r.eventId, promoterId: r.promoterId, kind: 'POSTPONE', result: 'CONFIRMED', ...DECIDED, newStartsAt: '2027-03-20T10:00:00.000Z' }]);
  });

  test('PS-08 ③ 관제가 직접 낸 취소도 그 회차의 판매자에게 보내고, 내부 요청 사유는 싣지 않는다', async () => {
    const r = s.round();
    const id = await s.requestByOps(r.eventId);
    await s.judge(id);
    expect((await s.approve(id)).statusCode).toBe(200);
    await s.ticks(2);
    expect(s.core.accepted).toStrictEqual([{ requestId: id, eventId: r.eventId, promoterId: r.promoterId, kind: 'CANCEL', result: 'CONFIRMED', ...DECIDED }]);
  });

  test.each([
    ['④', 'CANCEL', {}],
    ['⑤', 'POSTPONE', { newStartsAt: '2027-03-20T19:00:00+09:00' }],
  ] as const)('PS-08 %s PS-12 판정 전 반려(%s)는 사유와 함께 한 번 보내고 새 시각은 싣지 않는다', async (_n, kind, extra) => {
    const r = s.round();
    const id = await s.rejected(r, '증빙이 모자랍니다', { kind, ...extra });
    await s.ticks(3);
    expect(s.core.accepted).toStrictEqual([{ requestId: id, eventId: r.eventId, promoterId: r.promoterId, kind, result: 'REJECTED', reason: '증빙이 모자랍니다' }]);
  });

  test('PS-08 ⑥ 판정 뒤 반려(다시 판정할 차례)는 알리지 않고, 다시 판정해 확정하면 확정만 한 번 보낸다', async () => {
    const id = await s.request(s.round());
    await s.judge(id);
    const back = await s.reject(id, '귀책을 다시 봐 주세요', 'operator');
    expect([back.statusCode, back.body['status']]).toEqual([200, 'JUDGED']);
    await s.ticks(2);
    expect(s.core.sent).toEqual([]);
    await s.judge(id);
    expect((await s.approve(id)).statusCode).toBe(200);
    await s.ticks(2);
    expect(s.core.accepted.map((b) => b['result'])).toEqual(['CONFIRMED']);
  });

  test.each([
    ['⑦', '일괄 환불 시작', 'refunds'],
    ['⑧', '판매 멈춤', 'stopper'],
  ] as const)('PS-08 %s %s이 실패해 돌아간 확정은 알리지 않고, 다시 확정하면 한 번 보낸다', async (_n, _what, dep) => {
    const id = await s.request(s.round());
    await s.judge(id);
    s[dep].fails = true;
    expect((await s.approve(id)).statusCode).toBeGreaterThanOrEqual(500);
    await s.ticks(3);
    expect(s.core.sent).toEqual([]);
    s[dep].fails = false;
    expect((await s.approve(id)).statusCode).toBe(200);
    await s.ticks(3);
    expect(s.core.accepted.map((b) => [b['requestId'], b['result']])).toEqual([[id, 'CONFIRMED']]);
  });

  test('PS-08 ⑫ 일괄 환불을 시작하는 사이에 고리가 돌아도 아직 알리지 않는다(시작이 실패하면 돌아갈 요청이다)', async () => {
    const id = await s.request(s.round());
    await s.judge(id);
    s.refunds.during = () => s.sweep();
    s.refunds.fails = true;
    expect((await s.approve(id)).statusCode).toBeGreaterThanOrEqual(500);
    await s.ticks(2);
    expect(s.core.sent).toEqual([]);
  });

  test('PS-12 ⑥ 아주 긴 반려 사유도 보내고, 앞 200자는 그대로다', async () => {
    const reason = `${'가'.repeat(199)}🎫${'나'.repeat(3_000)}`;
    await s.rejected(s.round(), reason);
    await s.ticks(1);
    expect(s.core.accepted.map((b) => [...String(b['reason'])].slice(0, 200).join(''))).toEqual([`${'가'.repeat(199)}🎫`]);
  });
});

describe('PS-09 core-svc가 받지 못할 때', () => {
  const DOWN: [string, string, CoreMode][] = [
    ['③', '연결 실패', 'offline'],
    ['④', '500', 500],
    ['⑤', '503', 503],
    // real-time: 어댑터의 시간 한도(AbortSignal.timeout)는 실제 시계로만 끊긴다. 한도가 없으면 이 시험이 끝나지 않는다 PS-09
    ['⑥', '답이 없음(시간 초과)', 'hang'],
  ];
  test.each(DOWN)('PS-09 %s %s이어도 확정과 반려는 그대로 성공하고, 살아난 뒤 저마다 한 번 받아들여진다', async (_n, _what, mode) => {
    s.core.modeOf = () => mode;
    const confirmed = await s.confirmed();
    const rejected = await s.rejected();
    await s.ticks(1);
    expect(s.core.accepted).toEqual([]);
    expect(s.core.sent.length).toBeGreaterThan(0);
    s.core.modeOf = () => 'ok';
    await s.ticks(2);
    await s.ticks(5);
    expect(s.core.accepted.map((b) => [b['requestId'], b['result']]).sort()).toEqual([[confirmed, 'CONFIRMED'], [rejected, 'REJECTED']].sort());
  }, 60_000);

  // 시계를 멈춰 두어 '몇 초만 기다린다'는 구현도 끝나지 않게 한다. 기다리는 구현은 시험의 시간 한도로 실패한다
  test('PS-09 ⑲ core가 판정 알림의 답을 붙들고 있어도 확정과 반려의 답이 먼저 오고, 답이 풀리면 저마다 한 번 받아들여진다', { timeout: 15_000 }, async () => {
    const [toConfirm, toReject] = [await s.request(s.round()), await s.request(s.round())];
    await s.judge(toConfirm);
    s.core.hold();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      expect((await s.approveOnly(toConfirm)).body['status']).toBe('RUNNING');
      expect((await s.rejectOnly(toReject, '사유')).body['status']).toBe('REJECTED');
      // core는 아직 아무것도 받아 적지 않았다
      expect(s.core.accepted).toEqual([]);
    } finally {
      vi.useRealTimers();
      s.core.release();
    }
    await s.idle();
    await s.ticks(3);
    expect(s.core.accepted.map((b) => [b['requestId'], b['result']]).sort()).toEqual([[toConfirm, 'CONFIRMED'], [toReject, 'REJECTED']].sort());
  });

  test('PS-09 ⑦ 5xx면 1분마다 다시 보내고, 같은 순간에 고리가 두 번 돌아도 한 번만 보낸다', async () => {
    s.core.modeOf = () => 503;
    const id = await s.confirmed();
    await s.ticks(1);
    const before = s.core.of(id).length;
    await s.sweep();
    expect(s.core.of(id)).toHaveLength(before);
    s.clock.advance(MIN - 1);
    await s.sweep();
    expect(s.core.of(id), '1분이 되기 전에 다시 보냈다').toHaveLength(before);
    s.clock.advance(1);
    await s.sweep();
    expect(s.core.of(id)).toHaveLength(before + 1);
    await s.ticks(3);
    expect(s.core.of(id)).toHaveLength(before + 4);
  });

  test('PS-09 ⑧ 받은 뒤 답을 잃으면 같은 내용을 다시 보내고, 답을 받은 뒤에는 멈춘다', async () => {
    let lost = 0;
    s.core.modeOf = () => (lost++ === 0 ? 'lost' : 'ok');
    const id = await s.rejected();
    await s.ticks(4);
    const sent = s.core.of(id);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.body).toStrictEqual(sent[0]!.body);
  });

  test('PS-09 ⑨ 4xx는 10분 뒤로 미뤄 다시 보내고, 늘 거절되는 25건이 있어도 새 판정은 2분 안에 간다', async () => {
    s.core.modeOf = () => 422;
    const stuck: string[] = [];
    for (let i = 0; i < 25; i += 1) stuck.push(await s.rejected());
    await s.ticks(2);
    for (const id of stuck) expect(s.core.of(id), id).toHaveLength(1);
    s.core.modeOf = (b) => (stuck.includes(String(b['requestId'])) ? 422 : 'ok');
    const fresh = await s.rejected();
    await s.ticks(2);
    expect(s.core.accepted.map((b) => b['requestId'])).toEqual([fresh]);
    // 버리지는 않는다. 다시 보낸 간격은 늘 10분 이상이고, 10분이 지나면 1분 안에 다시 보낸다
    await s.ticks(24);
    for (const id of stuck) {
      const at = s.core.of(id).map((x) => x.atMs);
      expect(at.length, id).toBeGreaterThanOrEqual(3);
      for (const [i, t] of at.slice(1).entries()) {
        expect(t - at[i]!).toBeGreaterThanOrEqual(10 * MIN);
        expect(t - at[i]!).toBeLessThanOrEqual(12 * MIN);
      }
    }
  });

  test('PS-09 ⑱ 401(토큰 어긋남)은 1분마다 다시 보내고, 나머지 4xx는 10분 뒤로 미룬다', async () => {
    const statuses = [401, 400, 403, 404, 409, 422];
    const answers = new Map<string, number>();
    // 바로 보내는 구현이 첫 답부터 제 상태를 받도록 요청 ID를 알고 나서 반려한다
    s.core.modeOf = (b) => answers.get(String(b['requestId'])) ?? 'ok';
    for (const status of statuses) {
      const id = await s.request(s.round());
      answers.set(id, status);
      expect((await s.reject(id, '사유')).statusCode).toBe(200);
    }
    await s.ticks(1);
    const sends = () => Object.fromEntries([...answers].map(([id, status]) => [status, s.core.of(id).length]));
    const before = sends();
    await s.ticks(5);
    expect(sends()).toEqual({ ...before, 401: before[401]! + 5 });
    expect(before).toMatchObject({ 400: 1, 403: 1, 404: 1, 409: 1, 422: 1 });
    // 토큰이 맞으면 다음 바퀴에 간다
    for (const [id, status] of answers) if (status === 401) answers.delete(id);
    await s.ticks(1);
    expect(s.core.accepted).toHaveLength(1);
  });

  test('PS-09 ⑩ 보내지 못한 사이 환불을 멈춰도 확정 알림은 간다', async () => {
    s.core.modeOf = () => 503;
    const id = await s.confirmed();
    await s.pause(id);
    s.core.modeOf = () => 'ok';
    await s.ticks(2);
    expect(s.core.accepted.map((b) => [b['requestId'], b['result']])).toEqual([[id, 'CONFIRMED']]);
  });

  test('PS-09 ⑪ 일괄 환불이 시작하자마자 끝난(COMPLETED) 확정도 한 번 보낸다', async () => {
    s.refunds.state = 'COMPLETED';
    const id = await s.request(s.round());
    await s.judge(id);
    expect((await s.approve(id)).body['status']).toBe('COMPLETED');
    await s.ticks(2);
    expect(s.core.accepted.map((b) => b['requestId'])).toEqual([id]);
  });
});

describe('PS-10 판매자를 모르는 요청', () => {
  test('PS-10 ① promoterId가 없는 요청 25건은 보내지도 실패로 세지도 않고, 다른 요청을 막지 않는다', async () => {
    const unknown: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      // core가 모르는 회차라 관제 요청에 promoterId가 비어 저장된다
      const id = await s.requestByOps(randomUUID());
      expect((await s.reject(id, '없는 회차입니다')).statusCode).toBe(200);
      unknown.push(id);
    }
    const good = await s.rejected();
    await s.ticks(2);
    expect(s.core.sent.map((x) => x.body['requestId'])).toEqual([good]);
    await s.ticks(12);
    expect(s.core.sent).toHaveLength(1);
    expect(await s.failures()).toBe(0);
    expect(unknown.flatMap((id) => s.overdue(id))).toEqual([]);
  });
});

describe('PS-15 운영 신호', () => {
  test(`PS-15 ④ ${FAILURES_METRIC}은 처음부터 0으로 보이고, 보내지 못한 때마다 하나씩 센다`, async () => {
    expect(await s.failures()).toBe(0);
    s.core.modeOf = () => 503;
    const id = await s.confirmed();
    await s.ticks(3);
    expect(await s.failures()).toBe(s.core.of(id).length);
    s.core.modeOf = () => 'ok';
    await s.ticks(2);
    expect(await s.failures()).toBe(s.core.of(id).length - 1);
  });

  // 4xx는 10분마다 다시 보내므로 늦어도 그다음 번에는 로그가 있어야 한다
  test.each([[503, 3], [422, 13]] as const)('PS-15 ⑤ 10분이 넘도록 보내지 못한 판정(%i)은 요청 ID가 든 오류 로그를 남기고, 그 전이나 보낸 판정에는 남기지 않는다', async (mode, more) => {
    const sent = await s.rejected();
    await s.ticks(1);
    s.core.modeOf = () => mode;
    const stuck = await s.confirmed();
    await s.ticks(9);
    expect(s.overdue(stuck)).toEqual([]);
    await s.ticks(more);
    expect(s.overdue(stuck).length).toBeGreaterThanOrEqual(1);
    expect(new Set(s.overdue(stuck).map((l) => l['level']))).toEqual(new Set(['error']));
    expect(s.overdue(sent)).toEqual([]);
  });
});
