// 파트너 긴급 공지를 core-svc로 넘긴다(UN-07~UN-10·UN-17, ADR-0518 결정 1·8, SCR-068). 계획 docs/review/plans/FEAT-partner-urgent-notice-2026-12-22.md §2.
// 관제의 [보내기]를 실제 HTTP 경로로 부르고, core-svc가 받은 것과 발송 이력에 보이는 상태를 본다. 저장한 뒤 바로 보내든 고리가 보내든 구현이 고른다.
// 실제 PostgreSQL의 겹친 파드·DB 연결·마이그레이션은 test-int/partner-notice-delivery.int.test.ts, 진짜 core-svc까지는 partner-notice-delivery-flow.int.test.ts가 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CoreMode } from './event-cancellation-notice-support.js';
import { EXPIRED_EVENT, FAILURES_METRIC, HOUR, MIN, noticeCore, type NoticeOps, noticeStage, OVERDUE_EVENT, RECIPIENTS, ROUND, SEC, START, TOKEN } from './partner-notice-delivery-support.js';

let s: NoticeOps;
beforeEach(async () => {
  const clock = fakeClock({ now: START });
  const core = noticeCore(clock);
  vi.stubGlobal('fetch', core.fetch);
  s = await noticeStage({ core, clock });
});
afterEach(async () => {
  // UN-07 ③이 시간 한도로 실패해도 다음 시험이 멈춘 시계와 붙든 답을 물려받지 않게 한다
  vi.useRealTimers();
  s?.core.release();
  await s?.close();
  vi.unstubAllGlobals();
});

describe('UN-07 저장과 전달', () => {
  test('UN-07 ① UN-10 접수하면 보내는 중이고, 고리가 돌면 공지 내용만 한 번 넘기며, 이력이 전달됨과 판매자 수로 바뀐다 [ASVS v5.0.0-14.2.6]', async () => {
    const draft = s.draft();
    const posted = await s.post(draft);
    expect([posted.deliveryStatus, posted.recipientCount]).toEqual(['PENDING', null]);
    await s.rounds(4);
    // 칸이 더 있으면(보낸 사람·역할·멱등 키) 실패한다
    expect(s.core.sent.map(({ body, token }) => ({ body, token }))).toStrictEqual([{ body: { noticeId: posted.noticeId, ...draft, sentAt: posted.sentAt }, token: TOKEN }]);
    expect(await s.state(posted.noticeId)).toEqual(['DELIVERED', RECIPIENTS]);
  });

  test('UN-07 ② 회차의 파트너에게 보내는 공지는 회차 ID를 함께 넘긴다', async () => {
    const eventId = s.round();
    const id = await s.send({ targetKind: 'EVENT', eventId, channels: ['EMAIL'] });
    await s.rounds(1);
    expect(s.sentOf(id).map((x) => [x.body['targetKind'], x.body['eventId'], x.body['channels']])).toEqual([['EVENT', eventId, ['EMAIL']]]);
  });

  // 시계를 멈춰 두어 '몇 초만 기다린다'는 구현도 끝나지 않게 한다. 기다리는 구현은 시험의 시간 한도로 실패한다
  test('UN-07 ③ core가 답을 붙들고 있어도 접수의 답이 먼저 오고, 답이 풀리면 한 번 받아들여진다', { timeout: 15_000 }, async () => {
    s.core.hold();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let id: string;
    try {
      id = await s.send();
      expect(s.core.accepted).toEqual([]);
    } finally {
      vi.useRealTimers();
      s.core.release();
    }
    await s.idle();
    await s.rounds(4);
    expect(s.acceptedIds()).toEqual([id]);
  });

  test.each<[string, string, CoreMode]>([
    ['④', '연결 실패', 'offline'],
    ['⑤', '503', 503],
    // real-time: 어댑터의 시간 한도(AbortSignal.timeout)는 실제 시계로만 끊긴다. 한도가 없으면 이 시험이 끝나지 않는다 UN-08
    ['⑥', '답이 없음(시간 초과)', 'hang'],
  ])('UN-07 %s UN-08 %s이어도 접수는 202이고 보내는 중으로 남으며, 살아난 뒤 한 번 받아들여진다', async (_n, _what, mode) => {
    s.core.modeOf = () => mode;
    const id = await s.send();
    await s.rounds(1);
    expect(s.sentOf(id).length).toBeGreaterThan(0);
    expect(await s.state(id)).toEqual(['PENDING', null]);
    s.core.modeOf = () => 'ok';
    await s.rounds(8);
    expect(s.acceptedIds()).toEqual([id]);
    expect(await s.state(id)).toEqual(['DELIVERED', RECIPIENTS]);
  }, 60_000);

  test('UN-07 ⑦ UN-02 받은 뒤 답을 잃으면 같은 내용을 다시 보내고, 답을 받은 뒤에는 멈춘다 [ASVS v5.0.0-2.3.4]', async () => {
    let lost = 0;
    s.core.modeOf = () => (lost++ === 0 ? 'lost' : 'ok');
    const id = await s.send();
    await s.rounds(12);
    const sent = s.sentOf(id);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.body).toStrictEqual(sent[0]!.body);
    expect(await s.state(id)).toEqual(['DELIVERED', RECIPIENTS]);
  });
});

describe('UN-08 다시 보내기', () => {
  test.each<[string, CoreMode]>([
    ['503', 503],
    ['401', 401],
    ['연결 실패', 'offline'],
    // real-time: 어댑터의 시간 한도는 실제 시계로만 끊긴다. 처음 한 번만 끊기게 하고 그 뒤는 503으로 답한다 UN-08
    ['답이 없음(시간 초과)', 'hang'],
  ])('UN-08 ① %s이면 15초 뒤에 다시 보내고, 그 전과 같은 순간의 두 번째 바퀴에는 보내지 않는다', async (_what, mode) => {
    s.core.modeOf = () => mode;
    const id = await s.send();
    await s.sweep();
    if (mode === 'hang') s.core.modeOf = () => 503;
    const before = s.sentOf(id).length;
    expect(before).toBe(1);
    await s.sweep();
    await s.after(15 * SEC - 1);
    expect(s.sentOf(id), '15초가 되기 전에 다시 보냈다').toHaveLength(1);
    await s.after(1);
    expect(s.sentOf(id)).toHaveLength(2);
    await s.after(15 * SEC);
    expect(s.sentOf(id)).toHaveLength(3);
  });

  test.each([400, 403, 404, 409, 422])('UN-08 ② %i이면 10분 뒤에 다시 보내고 버리지 않는다', async (status) => {
    s.core.modeOf = () => status;
    const id = await s.send();
    await s.sweep();
    expect(s.sentOf(id)).toHaveLength(1);
    await s.after(10 * MIN - 1);
    expect(s.sentOf(id), '10분이 되기 전에 다시 보냈다').toHaveLength(1);
    s.core.modeOf = () => 'ok';
    await s.after(1);
    expect(s.acceptedIds()).toEqual([id]);
    expect(await s.state(id)).toEqual(['DELIVERED', RECIPIENTS]);
  });

  test.each<[string, CoreMode]>([['422로 거절되는', 422], ['연결되지 않는', 'offline']])('UN-08 ③ 늘 %s 공지 25건이 있어도 새 공지는 두 바퀴 안에 간다', async (_what, mode) => {
    s.core.modeOf = () => mode;
    const stuck: string[] = [];
    for (let i = 0; i < 25; i += 1) stuck.push(await s.send());
    await s.rounds(2);
    for (const id of stuck) expect(s.sentOf(id).length, id).toBeGreaterThanOrEqual(1);
    s.core.modeOf = (b) => (stuck.includes(String(b['noticeId'])) ? mode : 'ok');
    const fresh = await s.send();
    await s.rounds(2);
    expect(s.acceptedIds()).toEqual([fresh]);
  });

  test('UN-08 ④ 한 공지의 답이 오지 않아도 같은 바퀴의 다른 공지는 간다', async () => {
    const [hung, good] = [await s.send({ title: '답이 없는 공지' }), await s.send({ title: '다른 공지' })];
    s.core.modeOf = (b) => (b['noticeId'] === hung ? 'hang' : 'ok');
    await s.sweep();
    expect(s.acceptedIds()).toEqual([good]);
    expect([await s.state(hung), await s.state(good)]).toEqual([['PENDING', null], ['DELIVERED', RECIPIENTS]]);
  }, 60_000);
});

describe('UN-09 늦은 공지', () => {
  test('UN-09 ① 보낸 시각에서 24시간이 되기 전이면 늦게라도 넘긴다', async () => {
    s.core.modeOf = () => 'offline';
    const id = await s.send();
    await s.rounds(1);
    s.core.modeOf = () => 'ok';
    await s.after(24 * HOUR - MIN);
    expect(await s.state(id)).toEqual(['DELIVERED', RECIPIENTS]);
    expect(s.logsOf(EXPIRED_EVENT, id)).toEqual([]);
  });

  test.each<[string, CoreMode]>([['연결되지 않던', 'offline'], ['거절되던', 422]])('UN-09 ② %s 공지는 24시간이 지나면 core가 살아나도 보내지 않고 전달되지 않음으로 끝나며, 오류 로그가 한 번 남고, 새 공지는 간다', async (_what, mode) => {
    s.core.modeOf = () => mode;
    const id = await s.send();
    await s.rounds(1);
    s.core.modeOf = () => 'ok';
    const tried = s.sentOf(id).length;
    await s.after(24 * HOUR + SEC);
    const fresh = await s.send();
    await s.rounds(5);
    expect(s.sentOf(id)).toHaveLength(tried);
    expect(await s.state(id)).toEqual(['NOT_DELIVERED', null]);
    expect(s.logsOf(EXPIRED_EVENT, id).map((l) => l['level'])).toEqual(['error']);
    expect(s.acceptedIds()).toEqual([fresh]);
    expect(s.logsOf(EXPIRED_EVENT, fresh)).toEqual([]);
  });
});

describe('UN-10 같은 멱등 키', () => {
  test('UN-10 ② 같은 키로 다시 부르면 새 공지를 만들지 않고 지금의 상태를 준다: 보내는 중 → 전달됨', async () => {
    const [draft, key] = [s.draft(), randomUUID()];
    s.core.modeOf = () => 503;
    const first = await s.post(draft, key);
    await s.sweep();
    expect(await s.post(draft, key)).toEqual(first);
    s.core.modeOf = () => 'ok';
    await s.after(15 * SEC);
    expect(await s.post(draft, key)).toEqual({ ...first, deliveryStatus: 'DELIVERED', recipientCount: RECIPIENTS });
    await s.rounds(4);
    expect(s.acceptedIds()).toEqual([first.noticeId]);
    expect(await s.history()).toHaveLength(1);
  });

  test('UN-10 ③ 전달되지 않음으로 끝난 공지도 같은 키에 그 상태를 주고 다시 보내지 않는다', async () => {
    const [draft, key] = [s.draft(), randomUUID()];
    s.core.modeOf = () => 'offline';
    const first = await s.post(draft, key);
    await s.after(24 * HOUR + SEC);
    s.core.modeOf = () => 'ok';
    expect(await s.post(draft, key)).toEqual({ ...first, deliveryStatus: 'NOT_DELIVERED' });
    await s.rounds(2);
    expect(s.acceptedIds()).toEqual([]);
  });
});

describe('UN-17 운영 신호', () => {
  test(`UN-17 ② ${FAILURES_METRIC}은 처음부터 0으로 보이고, 넘기지 못한 때마다 하나씩 센다`, async () => {
    expect(await s.failures()).toBe(0);
    s.core.modeOf = () => 503;
    const id = await s.send();
    await s.sweep();
    await s.after(15 * SEC);
    await s.after(15 * SEC);
    expect(await s.failures()).toBe(s.sentOf(id).length);
    s.core.modeOf = () => 'ok';
    await s.after(15 * SEC);
    expect(await s.failures()).toBe(s.sentOf(id).length - 1);
  });

  // 422는 10분마다 다시 보내므로 늦어도 그다음 번에는 로그가 있어야 한다
  test.each([[503, 30 * SEC], [422, 10 * MIN]] as const)('UN-17 ③ 1분 넘게 넘기지 못한 공지(%i)는 공지 ID가 든 오류 로그를 남기고, 그 전이나 넘긴 공지에는 남기지 않는다', async (status, more) => {
    const sent = await s.send();
    await s.rounds(1);
    s.core.modeOf = () => status;
    const stuck = await s.send();
    for (let ms = 0; ms < 55 * SEC; ms += ROUND) await s.after(ROUND);
    expect(s.logsOf(OVERDUE_EVENT, stuck)).toEqual([]);
    await s.after(ROUND + SEC);
    await s.after(more);
    expect(s.logsOf(OVERDUE_EVENT, stuck).length).toBeGreaterThanOrEqual(1);
    expect(new Set(s.logsOf(OVERDUE_EVENT, stuck).map((l) => l['level']))).toEqual(new Set(['error']));
    expect(s.logsOf(OVERDUE_EVENT, sent)).toEqual([]);
  });
});
