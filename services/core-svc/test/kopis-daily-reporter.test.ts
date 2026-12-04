// 공연예술통합전산망 1일 전송 일(R-T16 ③④⑤⑥, AC-03~AC-06, docs/features/transfer-refund.md §2.4 '보내는 방식'·'실패 처리'·§9 10번·§13,
// docs/data.md kopis_report, ADR-0433 결정 2·4·5·6, 계획 docs/review/plans/F-07-16.md §5).
// - 진짜 KopisDailyReporter와 정비 일 kopisReportTasks를 돈다. 원장·전송 기록은 src 메모리 어댑터, 전산망·공연 항목·CS 처리함·온세일 일정·로그는 경계 대역(test/kopis-doubles.ts).
// - 시각은 주입한 시계(fakeClock)로만 옮긴다(고정 대기 없음). 날짜 D = 2026-12-01(KST), D+2 00:00 KST = 2026-12-02T15:00:00Z.
// - 정비 실행기(platform MaintenanceRunner)는 일이 deferred를 돌려주거나 던지면 그날 끝냈다고 적지 않고 다음 깨어남(10분)에 다시 부른다.
import { MaintenanceRunner } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { kopisReportTasks, MemoryReconciledLedger } from '../src/modules/kopis/index.js';
import { EVENT_A, EVENT_B, EVENT_C, harness, kst, totals } from './kopis-doubles.js';
import { describeReconciledLedgerContract } from './kopis-ledger-contract.js';
import { independentLedgerHash } from './kopis-simulator.js';

const D = '2026-12-01';
const D1 = '2026-12-02';
const MIN = 60_000;

const byEvent = <T extends { reportDate: string; eventId: string }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => a.reportDate.localeCompare(b.reportDate) || a.eventId.localeCompare(b.eventId));

describeReconciledLedgerContract('메모리 대역 MemoryReconciledLedger', async () => {
  const ledger = new MemoryReconciledLedger();
  return { ledger, reconcile: async (day, events) => void (await ledger.reconcile(day, events)) };
});

describe('R-T16 ③ 대사가 끝나지 않은 날은 보내지 않는다', () => {
  test('R-T16 ③ 그날 대사가 아직이면 전산망에 보내지 않고 기록도 만들지 않으며 일은 미룸으로 끝난다', async () => {
    const h = harness();
    const result = await h.runAt('2026-12-02T10:00');
    expect(result).toEqual({ deferred: true, sent: 0, failed: 0 });
    expect(h.gateway.sent).toEqual([]);
    expect(await h.store.rows()).toEqual([]);

    // 대사가 끝나면 다음 깨어남에 보낸다(대조군)
    await h.ledger.reconcile(D, [totals(EVENT_A), totals(EVENT_B, { approvedAmount: 132_000 })]);
    const after = await h.runAt('2026-12-02T10:10');
    expect(after).toMatchObject({ sent: 2, failed: 0 });
    expect(after.deferred).toBeUndefined();
    expect(h.gateway.keys().sort()).toEqual([`${D}/${EVENT_A}`, `${D}/${EVENT_B}`]);
    expect(byEvent(await h.store.rows()).map((r) => ({ reportDate: r.reportDate, eventId: r.eventId, status: r.status, payloadHash: r.payloadHash }))).toEqual([
      { reportDate: D, eventId: EVENT_A, status: 'SENT', payloadHash: independentLedgerHash(D, EVENT_A, totals(EVENT_A)) },
      { reportDate: D, eventId: EVENT_B, status: 'SENT', payloadHash: independentLedgerHash(D, EVENT_B, totals(EVENT_B, { approvedAmount: 132_000 })) },
    ]);
  });

  test('R-T16 ③ 정비 일 kopis-report는 매일 일이고, 대사가 아직이면 그날 끝냈다고 적지 않아 다음 깨어남에 다시 본다', async () => {
    const h = harness();
    const tasks = kopisReportTasks(h.deps);
    expect(tasks.map((t) => ({ name: t.name, when: t.when }))).toEqual([{ name: 'kopis-report', when: 'daily' }]);
    const runner = new MaintenanceRunner({ service: 'core-svc', clock: h.clock, leader: { isLeader: () => true }, tasks, leaderPollMs: 60 * MIN });

    expect(await runner.tick()).toEqual({ ran: [], failed: [] });
    expect(h.gateway.sent).toEqual([]);

    await h.ledger.reconcile(D, [totals(EVENT_A)]);
    h.clock.advance(10 * MIN);
    expect(await runner.tick()).toEqual({ ran: ['kopis-report'], failed: [] });
    expect(h.gateway.keys()).toEqual([`${D}/${EVENT_A}`]);
  });
});

describe('R-T16 ④ 실패하면 다음 깨어남에 다시 보낸다', () => {
  test('R-T16 ④ 실패 → RETRYING·attempts+1·first_failed_at, 다음 깨어남에 성공 → SENT·sent_at, 회차·날짜당 기록 한 줄', async () => {
    const h = harness();
    await h.ledger.reconcile(D, [totals(EVENT_A), totals(EVENT_B)]);
    h.gateway.fail.set(EVENT_A, 'UNAVAILABLE');
    const runner = new MaintenanceRunner({ service: 'core-svc', clock: h.clock, leader: { isLeader: () => true }, tasks: kopisReportTasks(h.deps), leaderPollMs: 60 * MIN });
    const t0 = kst('2026-12-02T10:00');
    h.clock.advance(t0 - h.clock.now());

    // 첫 깨어남: A 실패, B 성공. 남은 것이 있어 그날 끝냈다고 적지 않는다
    expect((await runner.tick()).ran).toEqual([]);
    const hashA = independentLedgerHash(D, EVENT_A, totals(EVENT_A));
    expect(byEvent(await h.store.rows())).toEqual([
      expect.objectContaining({ reportDate: D, eventId: EVENT_A, status: 'RETRYING', attempts: 1, firstFailedAt: new Date(t0), lastError: 'UNAVAILABLE', sentAt: null, payloadHash: hashA, overdueRaisedAt: null }),
      expect.objectContaining({ reportDate: D, eventId: EVENT_B, status: 'SENT', sentAt: new Date(t0), payloadHash: independentLedgerHash(D, EVENT_B, totals(EVENT_B)) }),
    ]);

    // 둘째 깨어남(10분 뒤): A 또 실패. 시도 수만 오르고 첫 실패 시각은 그대로. 이미 보낸 B는 다시 보내지 않는다
    h.clock.advance(10 * MIN);
    expect((await runner.tick()).ran).toEqual([]);
    expect(byEvent(await h.store.rows())[0]).toMatchObject({ status: 'RETRYING', attempts: 2, firstFailedAt: new Date(t0) });
    expect(h.gateway.keys().filter((k) => k.endsWith(EVENT_B))).toHaveLength(1);

    // 셋째 깨어남: 전산망이 살아나 A를 보낸다. 같은 원장이라 같은 해시를 보낸다
    h.gateway.fail.clear();
    h.clock.advance(10 * MIN);
    const t2 = h.clock.now();
    expect((await runner.tick()).ran).toEqual(['kopis-report']);
    const rows = byEvent(await h.store.rows());
    expect(rows).toHaveLength(2);
    // 성공한 시도도 시도 수에 든다(실패 2 + 성공 1 = 3, 시험 리뷰 RV-06)
    expect(rows[0]).toMatchObject({ reportDate: D, eventId: EVENT_A, status: 'SENT', attempts: 3, sentAt: new Date(t2), firstFailedAt: new Date(t0), payloadHash: hashA, overdueRaisedAt: null });
    expect(rows[1]).toMatchObject({ eventId: EVENT_B, status: 'SENT', attempts: 1, firstFailedAt: null });
    expect(h.gateway.sent.filter((r) => r.eventId === EVENT_A).map((r) => r.ledgerHash)).toEqual([hashA, hashA, hashA]);

    // 그날 끝냈으니 넷째 깨어남은 보내지 않는다
    h.clock.advance(10 * MIN);
    const before = h.gateway.sent.length;
    expect((await runner.tick()).ran).toEqual([]);
    expect(h.gateway.sent).toHaveLength(before);
  });

  test('R-T16 ④ 한 번의 실행이 실패를 남기면 결과는 미룸이고 실패 수를 센다', async () => {
    const h = harness();
    await h.ledger.reconcile(D, [totals(EVENT_A), totals(EVENT_B)]);
    h.gateway.fail.set(EVENT_A, 'TIMEOUT');
    expect(await h.runAt('2026-12-02T10:00')).toEqual({ deferred: true, sent: 1, failed: 1 });
    expect(byEvent(await h.store.rows())[0]).toMatchObject({ eventId: EVENT_A, status: 'RETRYING', attempts: 1, lastError: 'TIMEOUT' });
  });
});

describe('R-T16 ④ 게이트웨이 실패 코드는 모두 다시 할 실패로 기록한다(시험 리뷰 RV-05)', () => {
  test('R-T16 ④ REDIRECT·BAD_RESPONSE·REJECTED를 받은 회차는 SENT가 아니라 RETRYING이고 last_error에 그 코드가 남으며 다음 깨어남에 다시 보낸다', async () => {
    const h = harness();
    await h.ledger.reconcile(D, [totals(EVENT_A), totals(EVENT_B), totals(EVENT_C)]);
    h.gateway.fail.set(EVENT_A, 'REDIRECT');
    h.gateway.fail.set(EVENT_B, 'BAD_RESPONSE');
    h.gateway.fail.set(EVENT_C, 'REJECTED');
    expect(await h.runAt('2026-12-02T10:00')).toEqual({ deferred: true, sent: 0, failed: 3 });
    expect(byEvent(await h.store.rows()).map((r) => ({ e: r.eventId, s: r.status, a: r.attempts, err: r.lastError, sentAt: r.sentAt }))).toEqual([
      { e: EVENT_A, s: 'RETRYING', a: 1, err: 'REDIRECT', sentAt: null },
      { e: EVENT_B, s: 'RETRYING', a: 1, err: 'BAD_RESPONSE', sentAt: null },
      { e: EVENT_C, s: 'RETRYING', a: 1, err: 'REJECTED', sentAt: null },
    ]);
    h.gateway.fail.clear();
    h.gateway.sent.length = 0;
    expect(await h.runAt('2026-12-02T10:10')).toEqual({ sent: 3, failed: 0 });
    expect(h.gateway.keys().sort()).toEqual([`${D}/${EVENT_A}`, `${D}/${EVENT_B}`, `${D}/${EVENT_C}`]);
    expect((await h.store.rows()).map((r) => r.status)).toEqual(['SENT', 'SENT', 'SENT']);
  });
});

describe('R-T16 ③ 미룸(deferred) 규칙(시험 리뷰 RV-01)', () => {
  // 규칙: 이번 실행이 끝난 뒤 (가) 전날(N−1)의 대사가 아직이거나 (나) N−7~N−1 안에 SENT가 아닌 기록(RETRYING·FAILED, 온세일 미룸 포함)이 남으면 deferred다.
  // N−2 이전의 대사 아직인 날은 미룸으로 세지 않는다(그날 일은 끝나고, 다음 날 일이 범위 안이면 다시 본다)
  test('R-T16 ③ 더 오래된 날(N−2)만 대사가 아직이면 미룸이 아니고, 전날(N−1)이 아직이면 미룸이다', async () => {
    const h = harness();
    // 오늘 N = 12-03. 12-01(N−2)은 대사 아직, 12-02(N−1)는 끝남
    await h.ledger.reconcile(D1, [totals(EVENT_B)]);
    const r1 = await h.runAt('2026-12-03T10:00');
    expect(r1).toEqual({ sent: 1, failed: 0 });
    expect(h.gateway.keys()).toEqual([`${D1}/${EVENT_B}`]);

    // 다른 harness: N−1이 아직이면(더 오래된 날이 다 보냈어도) 미룸
    const g = harness();
    await g.ledger.reconcile(D, [totals(EVENT_A)]);
    expect(await g.runAt('2026-12-03T10:00')).toEqual({ deferred: true, sent: 1, failed: 0 });
    expect(g.gateway.keys()).toEqual([`${D}/${EVENT_A}`]);
  });

  test('R-T16 ③ 범위 안에 RETRYING이 남으면 N−1을 다 보냈어도 미룸이다', async () => {
    const h = harness();
    await h.ledger.reconcile(D, [totals(EVENT_A)]);
    await h.ledger.reconcile(D1, [totals(EVENT_B)]);
    h.gateway.fail.set(`${D}/${EVENT_A}`, 'UNAVAILABLE');
    expect(await h.runAt('2026-12-03T10:00')).toEqual({ deferred: true, sent: 1, failed: 1 });
  });

  test('R-T16 ③ 늦게 대사가 끝난 오래된 날은 그날 일이 끝난 뒤라도 다음 날 일이 범위 안에서 보낸다', async () => {
    const h = harness();
    await h.ledger.reconcile(D1, [totals(EVENT_B)]);
    const runner = new MaintenanceRunner({ service: 'core-svc', clock: h.clock, leader: { isLeader: () => true }, tasks: kopisReportTasks(h.deps), leaderPollMs: 60 * MIN });
    h.clock.advance(kst('2026-12-03T10:00') - h.clock.now());
    expect((await runner.tick()).ran).toEqual(['kopis-report']);
    // 12-01 대사가 12-03 낮에 끝났다. 그날 일은 이미 끝나 다시 돌지 않는다
    await h.ledger.reconcile(D, [totals(EVENT_A)]);
    h.clock.advance(kst('2026-12-03T12:00') - h.clock.now());
    expect((await runner.tick()).ran).toEqual([]);
    expect(h.gateway.keys()).toEqual([`${D1}/${EVENT_B}`]);
    // 다음 날(12-04) 일이 12-01(N−3)을 보낸다. 12-03(N−1)은 판매가 없던 날로 대사가 끝났다
    await h.ledger.reconcile('2026-12-03', []);
    h.clock.advance(kst('2026-12-04T00:10') - h.clock.now());
    expect((await runner.tick()).ran).toEqual(['kopis-report']);
    expect(h.gateway.keys()).toEqual([`${D1}/${EVENT_B}`, `${D}/${EVENT_A}`]);
  });
});

describe('R-T16 ⑤ 하루 넘김(D+2 00:00 KST)', () => {
  test('R-T16 ⑤ 경계 −1ms에는 경보가 없고, 그 시각에 FAILED·overdue_raised_at과 경보(SEV2 로그·지표)·CS 포트가 그 행에 한 번만 난다', async () => {
    const h = harness();
    await h.ledger.reconcile(D, [totals(EVENT_A), totals(EVENT_B)]);
    h.gateway.fail.set(EVENT_A, 'UNAVAILABLE');

    await h.runAt('2026-12-02T10:00');
    // D+2 00:00 KST − 1ms
    await h.runAt('2026-12-02T23:59:59.999');
    expect(byEvent(await h.store.rows())[0]).toMatchObject({ eventId: EVENT_A, status: 'RETRYING', overdueRaisedAt: null });
    expect(h.log.of('kopis-report-overdue')).toEqual([]);
    expect(h.cases.raised).toEqual([]);
    expect(await h.failedDays()).toBe(0);

    // D+2 00:00 KST
    const boundary = kst('2026-12-03T00:00');
    expect(boundary).toBe(Date.parse('2026-12-02T15:00:00.000Z'));
    await h.runAt('2026-12-03T00:00');
    const rows = byEvent(await h.store.rows());
    expect(rows[0]).toMatchObject({ reportDate: D, eventId: EVENT_A, status: 'FAILED', overdueRaisedAt: new Date(boundary) });
    // 이미 보낸 B는 하루 넘김이 아니다
    expect(rows[1]).toMatchObject({ reportDate: D, eventId: EVENT_B, status: 'SENT', overdueRaisedAt: null });
    expect(h.log.of('kopis-report-overdue')).toEqual([expect.objectContaining({ obj: expect.objectContaining({ kind: 'kopis-report-overdue', severity: 'SEV2', reportDate: D, eventId: EVENT_A }) })]);
    expect(h.cases.raised).toEqual([{ reportDate: D, eventId: EVENT_A }]);
    expect(await h.failedDays()).toBe(1);

    // 다시 깨어나도(여전히 실패) 경보·CS 건은 더 나지 않는다
    await h.runAt('2026-12-03T00:10');
    await h.runAt('2026-12-03T00:20');
    expect(h.log.of('kopis-report-overdue')).toHaveLength(1);
    expect(h.cases.raised).toHaveLength(1);
    expect(byEvent(await h.store.rows())[0]).toMatchObject({ status: 'FAILED', overdueRaisedAt: new Date(boundary) });

    // FAILED도 계속 다시 보내고, 성공하면 SENT다(하루 넘김 표시는 남는다). 지표는 0으로 돌아온다
    h.gateway.fail.clear();
    await h.runAt('2026-12-03T00:30');
    expect(byEvent(await h.store.rows())[0]).toMatchObject({ status: 'SENT', sentAt: new Date(kst('2026-12-03T00:30')), overdueRaisedAt: new Date(boundary) });
    expect(h.log.of('kopis-report-overdue')).toHaveLength(1);
    expect(await h.failedDays()).toBe(0);
  });
});

describe('R-T16 ⑤ 하루 넘김의 가장자리(시험 리뷰 RV-03·RV-06)', () => {
  test('R-T16 ⑤ 첫 시도가 경계 뒤에 실패한 행도 그 실행에서 FAILED·경보·CS 건이 한 번이고, 첫 시도가 경계 뒤에 성공하면 경보가 없다', async () => {
    const h = harness();
    // D의 대사가 D+2 아침에야 끝났다
    await h.runAt('2026-12-02T10:00');
    expect(await h.store.rows()).toEqual([]);
    await h.ledger.reconcile(D, [totals(EVENT_A), totals(EVENT_B)]);
    h.gateway.fail.set(EVENT_A, 'UNAVAILABLE');
    const t = kst('2026-12-03T09:00');
    await h.runAt('2026-12-03T09:00');
    const rows = byEvent(await h.store.rows());
    expect(rows[0]).toMatchObject({ eventId: EVENT_A, status: 'FAILED', attempts: 1, firstFailedAt: new Date(t), overdueRaisedAt: new Date(t) });
    expect(rows[1]).toMatchObject({ eventId: EVENT_B, status: 'SENT', overdueRaisedAt: null });
    expect(h.log.of('kopis-report-overdue').map((l) => l.obj.eventId)).toEqual([EVENT_A]);
    expect(h.cases.raised).toEqual([{ reportDate: D, eventId: EVENT_A }]);
    await h.runAt('2026-12-03T09:10');
    expect(h.log.of('kopis-report-overdue')).toHaveLength(1);
    expect(h.cases.raised).toHaveLength(1);
  });

  test('R-T16 ⑤ CS 처리함 부름이 실패하면 하루 넘김 표시를 남기지 않고 다음 깨어남에 다시 하며, 표시·경보·CS 건은 결국 한 번이다', async () => {
    const h = harness();
    await h.ledger.reconcile(D, [totals(EVENT_A)]);
    h.gateway.down = true;
    await h.runAt('2026-12-02T10:00');
    h.cases.failNext = 1;
    await h.runAt('2026-12-03T00:00');
    expect(byEvent(await h.store.rows())[0]).toMatchObject({ status: 'RETRYING', overdueRaisedAt: null });
    expect(h.log.of('kopis-report-overdue')).toEqual([]);
    expect(h.log.of('kopis-report-case-failed')).toEqual([expect.objectContaining({ level: 'error', obj: expect.objectContaining({ reportDate: D, eventId: EVENT_A }) })]);
    expect(h.cases.raised).toEqual([]);
    // 게이지는 CS 부름 성패와 상관없이 기록 상태(D+2 00:00이 지났는데 SENT가 아님)로 센다(시험 리뷰 RV-07)
    expect(await h.failedDays()).toBe(1);

    await h.runAt('2026-12-03T00:10');
    expect(await h.failedDays()).toBe(1);
    expect(byEvent(await h.store.rows())[0]).toMatchObject({ status: 'FAILED', overdueRaisedAt: new Date(kst('2026-12-03T00:10')) });
    expect(h.log.of('kopis-report-overdue')).toHaveLength(1);
    expect(h.cases.raised).toEqual([{ reportDate: D, eventId: EVENT_A }]);
    expect(h.cases.calls).toBe(2);
    await h.runAt('2026-12-03T00:20');
    expect(h.cases.calls).toBe(2);
    expect(h.log.of('kopis-report-overdue')).toHaveLength(1);
    expect(await h.failedDays()).toBe(1);

    // CS 부름이 계속 실패하는 동안에도 게이지는 1이다(RV-07)
    const g = harness();
    await g.ledger.reconcile(D, [totals(EVENT_A)]);
    g.gateway.down = true;
    await g.runAt('2026-12-02T10:00');
    g.cases.failNext = 3;
    for (const at of ['2026-12-03T00:00', '2026-12-03T00:10', '2026-12-03T00:20']) {
      await g.runAt(at);
      expect(await g.failedDays(), at).toBe(1);
      expect(byEvent(await g.store.rows())[0], at).toMatchObject({ overdueRaisedAt: null });
    }
    expect(g.cases.raised).toEqual([]);
    expect(g.log.of('kopis-report-case-failed')).toHaveLength(3);
  });

  test('R-T16 ⑤ kopis_report_failed_days는 연속 실패 일수다: 같은 날 두 회차는 1, 이어진 두 날은 2, 복구하면 0', async () => {
    const h = harness();
    // 12-01에 A·B, 12-02에 C. 모두 실패한다
    await h.ledger.reconcile(D, [totals(EVENT_A), totals(EVENT_B)]);
    h.gateway.down = true;
    await h.runAt('2026-12-02T10:00');
    await h.ledger.reconcile(D1, [totals(EVENT_C)]);
    await h.runAt('2026-12-03T00:00');
    // 하루 넘김: 12-01의 두 회차(같은 날) → 1일
    expect((await h.store.rows()).filter((r) => r.status === 'FAILED')).toHaveLength(2);
    expect(await h.failedDays()).toBe(1);
    // 12-04 00:00: 12-02도 하루 넘김 → 이어진 두 날 → 2
    await h.runAt('2026-12-04T00:00');
    expect(await h.failedDays()).toBe(2);
    h.gateway.down = false;
    await h.runAt('2026-12-04T00:10');
    expect(await h.failedDays()).toBe(0);
  });

  test('R-T16 ⑤ 연속 실패 일수는 가장 최근 하루 넘김 날에서 거꾸로 이어진 날만 센다(사이에 보낸 날이 있으면 끊긴다)', async () => {
    const h = harness();
    // 12-01 A(실패), 12-02 B(성공), 12-03 C(실패)
    await h.ledger.reconcile(D, [totals(EVENT_A)]);
    h.gateway.fail.set(EVENT_A, 'UNAVAILABLE');
    h.gateway.fail.set(EVENT_C, 'UNAVAILABLE');
    await h.runAt('2026-12-02T10:00');
    await h.ledger.reconcile(D1, [totals(EVENT_B)]);
    await h.runAt('2026-12-03T10:00');
    expect(await h.failedDays()).toBe(1);
    await h.ledger.reconcile('2026-12-03', [totals(EVENT_C)]);
    await h.runAt('2026-12-04T10:00');
    await h.runAt('2026-12-05T00:00');
    expect((await h.store.rows()).filter((r) => r.status === 'FAILED').map((r) => r.reportDate).sort()).toEqual([D, '2026-12-03']);
    expect(await h.failedDays()).toBe(1);
  });
});

describe('R-T16 ⑥ 다음 날 누락분을 함께 보낸다', () => {
  test('R-T16 ⑥ 전날 실패한 날짜를 다음 날 일이 함께 보내고, 오래된 날부터 보낸다', async () => {
    const h = harness();
    await h.ledger.reconcile(D, [totals(EVENT_A), totals(EVENT_B)]);
    h.gateway.down = true;
    await h.runAt('2026-12-02T10:00');
    await h.runAt('2026-12-02T18:00');
    expect((await h.store.rows()).map((r) => r.status)).toEqual(['RETRYING', 'RETRYING']);

    // 다음 날: D+1의 대사도 끝났고 전산망이 살아났다
    await h.ledger.reconcile(D1, [totals(EVENT_A, { approvedAmount: 88_000 }), totals(EVENT_C)]);
    h.gateway.down = false;
    h.gateway.sent.length = 0;
    const result = await h.runAt('2026-12-03T10:00');
    expect(result).toMatchObject({ sent: 4, failed: 0 });
    expect(result.deferred).toBeUndefined();
    // 오래된 날(D)의 두 회차가 먼저, 그다음 D+1
    expect(h.gateway.sent.map((r) => r.reportDate)).toEqual([D, D, D1, D1]);
    expect(h.gateway.keys().sort()).toEqual([`${D}/${EVENT_A}`, `${D}/${EVENT_B}`, `${D1}/${EVENT_A}`, `${D1}/${EVENT_C}`]);
    expect(byEvent(await h.store.rows()).map((r) => `${r.reportDate}/${r.eventId}/${r.status}`)).toEqual([
      `${D}/${EVENT_A}/SENT`,
      `${D}/${EVENT_B}/SENT`,
      `${D1}/${EVENT_A}/SENT`,
      `${D1}/${EVENT_C}/SENT`,
    ]);
    expect(byEvent(await h.store.rows())[2]!.payloadHash).toBe(independentLedgerHash(D1, EVENT_A, totals(EVENT_A, { approvedAmount: 88_000 })));
  });

  test('R-T16 ⑥ 지난 7일 [가정] 가운데 남은 날은 보내고, 8일 전 날은 돌지 않는다', async () => {
    // 오늘 2026-12-10(KST). 7일 전 = 12-03, 8일 전 = 12-02. 둘 다 대사가 끝났고 아직 보낸 적이 없다
    const h = harness();
    await h.ledger.reconcile('2026-12-02', [totals(EVENT_A)]);
    await h.ledger.reconcile('2026-12-03', [totals(EVENT_B)]);
    await h.ledger.reconcile('2026-12-09', [totals(EVENT_C)]);
    // 범위 밖(N−8)으로 밀려난 날은 미룸으로 세지 않는다(RV-01 규칙)
    expect(await h.runAt('2026-12-10T10:00')).toEqual({ sent: 2, failed: 0 });
    expect(h.gateway.keys()).toEqual([`2026-12-03/${EVENT_B}`, `2026-12-09/${EVENT_C}`]);
    expect(byEvent(await h.store.rows()).map((r) => r.reportDate)).toEqual(['2026-12-03', '2026-12-09']);
  });

  test('R-T16 ⑥ 오늘(D+1이 되기 전) 날짜는 보내지 않는다', async () => {
    const h = harness();
    await h.ledger.reconcile(D1, [totals(EVENT_A)]);
    // 2026-12-02 23:00 KST: 12-02는 아직 그날이다
    await h.runAt('2026-12-02T23:00');
    expect(h.gateway.sent).toEqual([]);
    await h.runAt('2026-12-03T00:00');
    expect(h.gateway.keys()).toEqual([`${D1}/${EVENT_A}`]);
  });
});
