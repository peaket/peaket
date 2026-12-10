// 예매 제한 집행 사본의 영속 보낼 사본(ops 0057 booking_restriction_dispatch) 작업 워커 시험(F-06-4 잔여 2026-12-03, GAT-310, ADR-0415).
// 정본: docs/features/queue-admission.md §6 '예매 제한 확인'(두 서비스가 모두 반영해야 끝, 하나라도 실패하면 작업 워커가 다시 보냄,
// 사본을 잃으면 10분 [가정]마다 ACTIVE 제한을 같은 판으로 다시 보냄, 받는 쪽은 판이 같거나 작으면 그대로), R-T34 ⑤, Q-T59 ②⑤.
// 저장소는 포트를 구현한 메모리 판(MemoryFraudRestrictions)이고, 같은 규칙의 PostgreSQL 판은 test-int/restriction-outbox.int.test.ts가 본다.
// queue·purchase 받는 쪽은 다른 서비스 경계라 같은 포트(FraudRestrictionCopies)를 구현한 대역으로 두고, 받은 판이 클 때만 바꾸는 규칙을 그대로 흉내 낸다.
import { describe, expect, test } from 'vitest';
import { MemoryOpsAlertStore, RecordOpsAlert, type OpsAlert, type OpsAlertInput } from '../src/modules/alerts/index.js';
import {
  MemoryFraudRestrictions,
  RestrictionDispatch,
  type FraudRestrictionCopies,
  type RestrictionCopyTarget,
  type RestrictionDispatchSignals,
} from '../src/modules/investigations/index.js';

const NOW = Date.parse('2026-12-03T00:00:00.000Z');
const DAY = 86_400_000;
const SEC = 1_000;
const MIN = 60 * SEC;
const ACTED_BY = '0194b230-0000-7000-8000-0000000000aa';
const acc = (n: number) => `0194b230-0000-7000-8000-${String(n).padStart(12, '0')}`;
const caseOf = (n: number) => `0194b230-0000-7000-8000-${String(500 + n).padStart(12, '0')}`;
const rid = (n: number) => `0194b230-0000-7000-8000-${String(900 + n).padStart(12, '0')}`;
/** gRPC가 내는 실패 모양(ServiceError.code, 14 = UNAVAILABLE, 3 = INVALID_ARGUMENT) */
const grpcError = (code: number) => Object.assign(new Error(`grpc ${code}`), { code });

type Sent = { accountId: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number };

/** 받는 쪽 사본(q:rst·s:rst) 대역: 판이 지금 값보다 클 때만 바꾼다(queue·purchase SetBookingRestriction 규칙) */
class CopyReceiver implements FraudRestrictionCopies {
  readonly copies = new Map<string, Sent>();
  readonly calls: Sent[] = [];
  fail: number[] = [];
  async set(i: { accountId: string; caseId?: string; restrictionId: string; state: 'ACTIVE' | 'LIFTED'; version: number; untilMs: number }): Promise<void> {
    const code = this.fail.shift();
    if (code !== undefined) throw grpcError(code);
    const sent = { accountId: i.accountId, restrictionId: i.restrictionId, state: i.state, version: i.version, untilMs: i.untilMs };
    this.calls.push(sent);
    const cur = this.copies.get(i.accountId);
    if (!cur || cur.version < i.version) this.copies.set(i.accountId, sent);
  }
}

class Signals implements RestrictionDispatchSignals {
  readonly counts = new Map<string, number>();
  last: { pending: number; failed: number } | undefined;
  dispatch(target: RestrictionCopyTarget, result: 'applied' | 'retry' | 'failed' | 'stale'): void {
    const k = `${target}:${result}`;
    this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
  }
  backlog(b: { pending: number; failed: number }): void {
    this.last = b;
  }
}

const harness = () => {
  const rows = new MemoryFraudRestrictions(() => NOW);
  const queue = new CopyReceiver();
  const purchase = new CopyReceiver();
  const signals = new Signals();
  const dispatch = new RestrictionDispatch({ store: rows, copies: { queue, purchase }, signals });
  const restrict = (n: number, o: { untilMs?: number; nowMs?: number } = {}) =>
    rows.restrict({ accountId: acc(n), caseId: caseOf(n), restrictionId: rid(n), version: 1, untilMs: o.untilMs ?? NOW + 30 * DAY, actedBy: ACTED_BY, nowMs: o.nowMs ?? NOW });
  return { rows, queue, purchase, signals, dispatch, restrict };
};

describe('R-T34 ⑤ 한 곳 반영이 실패하면 작업 워커가 같은 판으로 다시 보낸다', () => {
  test('R-T34 ⑤ ① purchase가 한 번 실패하면 그 사본만 PENDING(시도 1, 10초 뒤)으로 남고, 10초 뒤 바퀴에 같은 판으로 반영된다', async () => {
    const h = harness();
    await h.restrict(1);
    h.purchase.fail = [14];
    expect(await h.dispatch.run(NOW)).toEqual({ applied: 1, retried: 1, failed: 0, stale: 0 });
    expect(h.queue.copies.get(acc(1))).toEqual({ accountId: acc(1), restrictionId: rid(1), state: 'ACTIVE', version: 1, untilMs: NOW + 30 * DAY });
    expect(h.purchase.copies.get(acc(1))).toBeUndefined();
    const pending = (await h.rows.dispatchRowsOf(acc(1))).find((r) => r.target === 'PURCHASE');
    expect(pending).toMatchObject({ state: 'PENDING', attempts: 1, nextAttemptAtMs: NOW + 10 * SEC, lastError: 'UNAVAILABLE', version: 1 });
    // 10초가 지나기 전에는 다시 보내지 않는다
    expect(await h.dispatch.run(NOW + 9 * SEC)).toEqual({ applied: 0, retried: 0, failed: 0, stale: 0 });
    expect(await h.dispatch.run(NOW + 10 * SEC)).toEqual({ applied: 1, retried: 0, failed: 0, stale: 0 });
    expect(h.purchase.copies.get(acc(1))).toEqual(h.queue.copies.get(acc(1)));
    expect((await h.rows.dispatchRowsOf(acc(1))).map((r) => [r.target, r.state, r.version])).toEqual([
      ['QUEUE', 'APPLIED', 1],
      ['PURCHASE', 'APPLIED', 1],
    ]);
    // 반영된 사본은 다시 잡히지 않는다
    expect(await h.dispatch.run(NOW + DAY)).toEqual({ applied: 0, retried: 0, failed: 0, stale: 0 });
  });

  test('R-T34 ⑤ ② 실패가 이어지면 10초 × 2^(n−1)(10분 상한)로 미루고 8번째 실패에서 FAILED가 되며, 그 뒤에도 10분마다 보내 반영되면 APPLIED다', async () => {
    const h = harness();
    await h.restrict(2);
    h.queue.fail = Array.from({ length: 9 }, () => 14);
    let at = NOW;
    const waits: number[] = [];
    for (let n = 1; n <= 9; n++) {
      await h.dispatch.run(at);
      const q = (await h.rows.dispatchRowsOf(acc(2))).find((r) => r.target === 'QUEUE')!;
      waits.push(q.nextAttemptAtMs! - at);
      expect(q.attempts).toBe(n);
      expect(q.state).toBe(n >= 8 ? 'FAILED' : 'PENDING');
      at = q.nextAttemptAtMs!;
    }
    expect(waits).toEqual([10 * SEC, 20 * SEC, 40 * SEC, 80 * SEC, 160 * SEC, 320 * SEC, 10 * MIN, 10 * MIN, 10 * MIN]);
    // FAILED로 바뀐 때 한 번만 failed, 나머지 실패는 retry로 센다
    expect(h.signals.counts.get('QUEUE:failed')).toBe(1);
    expect(h.signals.counts.get('QUEUE:retry')).toBe(8);
    expect(await h.dispatch.run(at)).toEqual({ applied: 1, retried: 0, failed: 0, stale: 0 });
    expect((await h.rows.dispatchRowsOf(acc(2))).find((r) => r.target === 'QUEUE')).toMatchObject({ state: 'APPLIED', attempts: 10, nextAttemptAtMs: null, lastError: null });
    expect(h.queue.copies.get(acc(2))).toMatchObject({ state: 'ACTIVE', version: 1 });
  });

  test('R-T34 ⑤ ③ INVALID_ARGUMENT는 다시 보내도 같은 답이라 바로 FAILED이고 다음 시각이 없다', async () => {
    const h = harness();
    await h.restrict(3);
    h.purchase.fail = [3];
    await h.dispatch.run(NOW);
    expect((await h.rows.dispatchRowsOf(acc(3))).find((r) => r.target === 'PURCHASE')).toMatchObject({ state: 'FAILED', attempts: 1, nextAttemptAtMs: null, lastError: 'INVALID_ARGUMENT' });
    expect(await h.dispatch.run(NOW + DAY)).toEqual({ applied: 0, retried: 0, failed: 0, stale: 0 });
  });
});

describe('Q-T59 ② 판 비교로 오래된 것을 무시한다', () => {
  test('Q-T59 ② ① 보내는 사이 더 큰 판(LIFTED)이 들어오면 옛 판의 결과는 적지 않고(stale), 다음 바퀴에 큰 판을 보낸다', async () => {
    const h = harness();
    await h.restrict(4);
    const claimed = await h.rows.claimDue(NOW, 50, 30 * SEC);
    expect(claimed.map((r) => [r.target, r.version, r.restrictionState])).toEqual([
      ['QUEUE', 1, 'ACTIVE'],
      ['PURCHASE', 1, 'ACTIVE'],
    ]);
    // 잡힌 동안 풀기가 같은 계정에 판 2(LIFTED)를 넣는다
    await h.rows.lift({ accountId: acc(4), caseId: caseOf(4), restrictionId: rid(4), version: 2, actedBy: ACTED_BY, nowMs: NOW + SEC });
    // 잡았던 옛 판(1)의 반영을 적으려 하면 바꾸지 않는다
    expect(await h.rows.saveDispatch({ ...claimed[0]!, state: 'APPLIED', attempts: 1, nextAttemptAtMs: null, claimedUntilMs: null, result: 'SENT', updatedAtMs: NOW + 2 * SEC })).toBe(false);
    const tally = await h.dispatch.run(NOW + 2 * SEC);
    expect(tally).toEqual({ applied: 2, retried: 0, failed: 0, stale: 0 });
    expect(h.queue.copies.get(acc(4))).toEqual({ accountId: acc(4), restrictionId: rid(4), state: 'LIFTED', version: 2, untilMs: NOW + SEC });
    expect(h.purchase.copies.get(acc(4))).toMatchObject({ state: 'LIFTED', version: 2 });
  });

  test('Q-T59 ② ③ 작은 판의 다시 넣기는 큰 판 행을 바꾸지 않는다(다시 세우기도 LIFTED 판 2를 ACTIVE 판 1로 되돌리지 않는다)', async () => {
    const h = harness();
    await h.restrict(5);
    await h.dispatch.run(NOW);
    await h.rows.lift({ accountId: acc(5), caseId: caseOf(5), restrictionId: rid(5), version: 2, actedBy: ACTED_BY, nowMs: NOW + SEC });
    await h.dispatch.run(NOW + SEC);
    expect(await h.dispatch.rearm(NOW + 10 * MIN)).toBe(0);
    expect((await h.rows.dispatchRowsOf(acc(5))).map((r) => [r.target, r.restrictionState, r.version, r.state])).toEqual([
      ['QUEUE', 'LIFTED', 2, 'APPLIED'],
      ['PURCHASE', 'LIFTED', 2, 'APPLIED'],
    ]);
  });
});

describe('Q-T59 ⑤ 사본을 잃어도 10분 다시 세우기가 같은 판으로 다시 보낸다', () => {
  test('Q-T59 ⑤ ① 다시 세우기는 반영된 ACTIVE 사본을 같은 판으로 다시 넣고 다음 바퀴가 보낸다. 끝 시각이 지난 제한은 넣지 않는다', async () => {
    const h = harness();
    await h.restrict(6);
    await h.restrict(7, { untilMs: NOW + 5 * MIN });
    await h.dispatch.run(NOW);
    // 장애 전환 흉내: 받는 쪽 사본을 지운다
    h.queue.copies.clear();
    h.purchase.copies.clear();
    expect(await h.dispatch.rearm(NOW + 10 * MIN)).toBe(2);
    expect(await h.dispatch.run(NOW + 10 * MIN)).toEqual({ applied: 2, retried: 0, failed: 0, stale: 0 });
    expect(h.queue.copies.get(acc(6))).toEqual({ accountId: acc(6), restrictionId: rid(6), state: 'ACTIVE', version: 1, untilMs: NOW + 30 * DAY });
    expect(h.purchase.copies.get(acc(6))).toEqual(h.queue.copies.get(acc(6)));
    expect(h.queue.copies.has(acc(7))).toBe(false);
  });

  test('Q-T59 ⑤ ② 지표: 받는 곳·결과마다 세고, 바퀴마다 밀린 행 수(PENDING·FAILED)를 낸다', async () => {
    const h = harness();
    await h.restrict(8);
    h.queue.fail = [14];
    await h.dispatch.run(NOW);
    expect(Object.fromEntries(h.signals.counts)).toEqual({ 'QUEUE:retry': 1, 'PURCHASE:applied': 1 });
    expect(h.signals.last).toEqual({ pending: 1, failed: 0 });
    await h.dispatch.run(NOW + 10 * SEC);
    expect(Object.fromEntries(h.signals.counts)).toEqual({ 'QUEUE:retry': 1, 'PURCHASE:applied': 1, 'QUEUE:applied': 1 });
    expect(h.signals.last).toEqual({ pending: 0, failed: 0 });
  });
});

describe('R-T34 ① 승인 직후 그 계정의 사본을 바로 보낸다', () => {
  test('R-T34 ① ③ sendAccount는 그 계정의 두 사본을 다음 시각과 상관없이 보내고, 둘 다 그 판 이상으로 반영됐을 때만 true다', async () => {
    const h = harness();
    await h.restrict(9);
    h.purchase.fail = [14];
    expect(await h.dispatch.sendAccount(acc(9), 1, NOW)).toBe(false);
    // 다음 시각(10초 뒤) 전이라도 승인 다시 실행의 바로 보내기는 보낸다
    expect(await h.dispatch.sendAccount(acc(9), 1, NOW + SEC)).toBe(true);
    expect(h.purchase.copies.get(acc(9))).toMatchObject({ state: 'ACTIVE', version: 1 });
    // 다른 계정의 사본은 건드리지 않는다
    await h.restrict(10);
    await h.dispatch.sendAccount(acc(9), 1, NOW + 2 * SEC);
    expect(h.queue.copies.has(acc(10))).toBe(false);
  });
});

// ---- 반영 실패 경보(F-06-4 남은 몫 2026-12-04, ADR-0422 결정 2) ----
// 정본: ADR-0422 결정 2(행이 FAILED가 되는 때 BOOKING_RESTRICTION_DISPATCH_FAILED SEV3를 행마다 한 번, 열쇠 booking-restriction-dispatch:{제한 ID}:{받는 곳}을
// 행의 failed_alert_key에 적고, APPLIED가 되면 그 열쇠로 풀고 칸을 비운다. 세부는 받는 곳·제한 상태·gRPC 상태 이름·시도 수만), bot-defense §12 CS_CASE_DISPATCH_FAILED와 같은 꼴,
// transfer-refund §13 '부정 예매 양도 잠금' 행(반영되지 않으면 SEV3), observability §5 SEV3 줄.
// 경보 저장은 실제 RecordOpsAlert + MemoryOpsAlertStore(ops_alert의 메모리 판)다. 경보 저장 장애만 같은 모양(handle·resolve)의 대역으로 끊는다.
const ALERT_KIND = 'BOOKING_RESTRICTION_DISPATCH_FAILED';
const alertKeyOf = (restrictionId: string, target: 'QUEUE' | 'PURCHASE') => `booking-restriction-dispatch:${restrictionId}:${target}`;

/** 경보 저장이 끊긴 대역(ops_alert 쓰기 실패). 진짜 경보 기록기(RecordOpsAlert)의 handle·resolve와 같은 모양으로 묶는다(시험 리뷰 TR-12 ①) */
class BrokenAlerts implements Pick<RecordOpsAlert, 'handle' | 'resolve'> {
  handled = 0;
  async handle(_i: OpsAlertInput): Promise<OpsAlert> {
    this.handled += 1;
    throw new Error('ops_alert 쓰기 실패');
  }
  async resolve(_i: { eventKey: string; kind: string; reason: string; resolvedAt?: string }): Promise<OpsAlert | undefined> {
    throw new Error('ops_alert 쓰기 실패');
  }
}

const alertHarness = (o: { broken?: boolean } = {}) => {
  let now = NOW;
  const rows = new MemoryFraudRestrictions(() => now);
  const queue = new CopyReceiver();
  const purchase = new CopyReceiver();
  const alertStore = new MemoryOpsAlertStore();
  const broken = new BrokenAlerts();
  const alerts = o.broken ? broken : new RecordOpsAlert(alertStore, () => now);
  const dispatch = new RestrictionDispatch({ store: rows, copies: { queue, purchase }, alerts });
  const run = (t: number) => {
    now = t;
    return dispatch.run(t);
  };
  const alertsOf = () => alertStore.alerts.filter((a) => a.kind === ALERT_KIND);
  const rowOf = async (n: number, target: 'QUEUE' | 'PURCHASE') => (await rows.dispatchRowsOf(acc(n))).find((r) => r.target === target)!;
  return { rows, queue, purchase, alertStore, broken, dispatch, run, alertsOf, rowOf };
};

describe('R-T34 ⑤ 반영 실패 경보 BOOKING_RESTRICTION_DISPATCH_FAILED(ADR-0422 결정 2)', () => {
  test('R-T34 ⑤ 세부 12 7번째 실패까지 경보 0, 8번째 실패(FAILED)에 SEV3 하나(열쇠·세부에 계정 ID 없음), 9번째 실패에도 다시 열지 않고, 반영되면 그 열쇠로 풀고 칸을 비운다. 풀린 뒤 같은 열쇠의 새 FAILED는 경보를 다시 연다', async () => {
    const h = alertHarness();
    await h.rows.restrict({ accountId: acc(21), caseId: caseOf(21), restrictionId: rid(21), version: 1, untilMs: NOW + 30 * DAY, actedBy: ACTED_BY, nowMs: NOW });
    h.queue.fail = Array.from({ length: 9 }, () => 14);
    let at = NOW;
    for (let n = 1; n <= 7; n++) {
      await h.run(at);
      const q = await h.rowOf(21, 'QUEUE');
      expect([n, q.state, q.attempts, h.alertsOf().length]).toEqual([n, 'PENDING', n, 0]);
      at = q.nextAttemptAtMs!;
    }
    // 8번째 실패
    expect(await h.run(at)).toEqual({ applied: 0, retried: 0, failed: 1, stale: 0 });
    const eighth = await h.rowOf(21, 'QUEUE');
    expect([eighth.state, eighth.attempts, eighth.failedAlertKey]).toEqual(['FAILED', 8, alertKeyOf(rid(21), 'QUEUE')]);
    const [opened] = h.alertsOf();
    expect(h.alertsOf()).toHaveLength(1);
    expect(opened).toMatchObject({ eventKey: alertKeyOf(rid(21), 'QUEUE'), kind: ALERT_KIND, severity: 'SEV3', source: 'ops-svc', createdAtMs: at });
    expect(opened!.detail).toEqual({ target: 'QUEUE', restrictionState: 'ACTIVE', grpcStatus: 'UNAVAILABLE', attempts: 8 });
    expect(JSON.stringify(opened)).not.toContain(acc(21));
    expect(opened!.resolvedAtMs).toBeUndefined();
    // 9번째 실패: 열린 경보를 다시 열지 않는다(처음 연 시각·세부 그대로)
    at = eighth.nextAttemptAtMs!;
    await h.run(at);
    expect((await h.rowOf(21, 'QUEUE')).attempts).toBe(9);
    expect(h.alertsOf()).toEqual([opened]);
    // 반영되면 풀고 칸을 비운다
    at = (await h.rowOf(21, 'QUEUE')).nextAttemptAtMs!;
    expect(await h.run(at)).toEqual({ applied: 1, retried: 0, failed: 0, stale: 0 });
    const applied = await h.rowOf(21, 'QUEUE');
    expect([applied.state, applied.failedAlertKey]).toEqual(['APPLIED', null]);
    expect(h.alertsOf().map((a) => [a.eventKey, a.resolvedAtMs])).toEqual([[alertKeyOf(rid(21), 'QUEUE'), at]]);
    // 다른 받는 곳(purchase)은 처음부터 반영돼 경보가 없었다
    expect((await h.rowOf(21, 'PURCHASE')).failedAlertKey).toBeNull();

    // 풀린 뒤 같은 제한 ID·받는 곳(같은 열쇠)의 풀기(판 2)가 다시 8번 실패하면 경보를 다시 연다(행마다 한 번, 시험 리뷰 TR-12 ②)
    await h.rows.lift({ accountId: acc(21), caseId: caseOf(21), restrictionId: rid(21), version: 2, actedBy: ACTED_BY, nowMs: at + SEC });
    h.queue.fail = Array.from({ length: 8 }, () => 14);
    at += SEC;
    for (let n = 1; n <= 8; n++) {
      await h.run(at);
      at = (await h.rowOf(21, 'QUEUE')).nextAttemptAtMs ?? at;
    }
    const again = await h.rowOf(21, 'QUEUE');
    expect([again.state, again.restrictionState, again.version, again.attempts, again.failedAlertKey]).toEqual(['FAILED', 'LIFTED', 2, 8, alertKeyOf(rid(21), 'QUEUE')]);
    expect(h.alertsOf()).toHaveLength(1);
    expect(h.alertsOf()[0]).toMatchObject({ eventKey: alertKeyOf(rid(21), 'QUEUE'), severity: 'SEV3', detail: { target: 'QUEUE', restrictionState: 'LIFTED', grpcStatus: 'UNAVAILABLE', attempts: 8 } });
    expect(h.alertsOf()[0]!.resolvedAtMs).toBeUndefined();
  });

  test('R-T34 ⑤ 세부 13 INVALID_ARGUMENT는 첫 실패에 바로 경보 하나이고, 경보가 열린 뒤 더 큰 판(새 제한 ID)으로 바뀌어 반영되면 적어 둔 옛 열쇠로 푼다', async () => {
    const h = alertHarness();
    await h.rows.restrict({ accountId: acc(22), caseId: caseOf(22), restrictionId: rid(22), version: 1, untilMs: NOW + 30 * DAY, actedBy: ACTED_BY, nowMs: NOW });
    h.purchase.fail = [3];
    expect(await h.run(NOW)).toEqual({ applied: 1, retried: 0, failed: 1, stale: 0 });
    const failed = await h.rowOf(22, 'PURCHASE');
    expect([failed.state, failed.attempts, failed.nextAttemptAtMs, failed.failedAlertKey]).toEqual(['FAILED', 1, null, alertKeyOf(rid(22), 'PURCHASE')]);
    expect(h.alertsOf().map((a) => [a.eventKey, a.severity, a.detail])).toEqual([
      [alertKeyOf(rid(22), 'PURCHASE'), 'SEV3', { target: 'PURCHASE', restrictionState: 'ACTIVE', grpcStatus: 'INVALID_ARGUMENT', attempts: 1 }],
    ]);
    // 같은 계정에 다른 사건의 새 제한(새 제한 ID, 판 2)이 들어온다. 행은 새 판으로 바뀌어도 적어 둔 옛 열쇠를 그대로 가진다
    const newer = '0194b230-0000-7000-8000-000000000999';
    await h.rows.restrict({ accountId: acc(22), caseId: caseOf(99), restrictionId: newer, version: 2, untilMs: NOW + 40 * DAY, actedBy: ACTED_BY, nowMs: NOW + SEC });
    expect((await h.rowOf(22, 'PURCHASE')).failedAlertKey).toBe(alertKeyOf(rid(22), 'PURCHASE'));
    expect(await h.run(NOW + SEC)).toEqual({ applied: 2, retried: 0, failed: 0, stale: 0 });
    const applied = await h.rowOf(22, 'PURCHASE');
    expect([applied.state, applied.restrictionId, applied.version, applied.failedAlertKey]).toEqual(['APPLIED', newer, 2, null]);
    expect(h.alertsOf().map((a) => [a.eventKey, a.resolvedAtMs])).toEqual([[alertKeyOf(rid(22), 'PURCHASE'), NOW + SEC]]);
    // 새 판은 반영됐으니 새 열쇠의 경보는 생기지 않는다
    expect(h.alertsOf().some((a) => a.eventKey === alertKeyOf(newer, 'PURCHASE'))).toBe(false);
  });

  test('R-T34 ⑤ 세부 14 장애 주입: 경보 저장이 실패해도 행 상태(FAILED·시도 수) 저장과 다음 바퀴의 다시 보내기는 그대로다', async () => {
    const h = alertHarness({ broken: true });
    await h.rows.restrict({ accountId: acc(23), caseId: caseOf(23), restrictionId: rid(23), version: 1, untilMs: NOW + 30 * DAY, actedBy: ACTED_BY, nowMs: NOW });
    h.purchase.fail = [3];
    expect(await h.run(NOW)).toEqual({ applied: 1, retried: 0, failed: 1, stale: 0 });
    // 경보를 실제로 열려다 끊겼다
    expect(h.broken.handled).toBe(1);
    expect(await h.rowOf(23, 'PURCHASE')).toMatchObject({ state: 'FAILED', attempts: 1, lastError: 'INVALID_ARGUMENT' });
    expect(await h.rowOf(23, 'QUEUE')).toMatchObject({ state: 'APPLIED', attempts: 1 });
    // 다른 계정의 행은 같은 바퀴·다음 바퀴에 그대로 보낸다
    await h.rows.restrict({ accountId: acc(24), caseId: caseOf(24), restrictionId: rid(24), version: 1, untilMs: NOW + 30 * DAY, actedBy: ACTED_BY, nowMs: NOW + SEC });
    h.queue.fail = [14];
    expect(await h.run(NOW + SEC)).toEqual({ applied: 1, retried: 1, failed: 0, stale: 0 });
    expect(await h.run(NOW + 11 * SEC)).toEqual({ applied: 1, retried: 0, failed: 0, stale: 0 });
    expect(h.queue.copies.get(acc(24))).toMatchObject({ state: 'ACTIVE', version: 1 });
  });
});
