// 예매 제한 집행 사본의 보낼 사본 작업(F-06-4 잔여 2026-12-03, GAT-310, ADR-0415, ops 0057 booking_restriction_dispatch).
// 정본: docs/features/queue-admission.md §6 '예매 제한 확인'(두 서비스가 모두 반영해야 끝나고, 하나라도 실패하면 ops-svc 작업 워커가 다시 보낸다),
// '사본을 잃었을 때'(10분 [가정]마다 ACTIVE 제한을 같은 판으로 다시 보낸다, 판이 같으면 받는 쪽은 그대로 둔다), docs/data.md booking_restriction_dispatch.
// - run(nowMs): 작업 워커 한 바퀴(10초 [가정]). 보낼 때가 된 행을 50개 [가정]씩 30초 [가정] 동안 잡고(겹쳐 보내지 않게) 행에 적힌 판으로 보낸다.
// - sendAccount(accountId, version, nowMs): 승인 직후 보내기. 그 계정의 반영되지 않은 행을 다음 시각과 상관없이 보내고, 두 곳이 그 판 이상으로 반영됐는지 답한다.
// - rearm(nowMs): 10분 다시 세우기. 끝나지 않은 ACTIVE 제한을 같은 판으로 다시 넣는다(실제 보내기는 같은 바퀴의 run이나 다음 바퀴).
// - 실패: INVALID_ARGUMENT는 다시 보내도 같은 답이라 바로 FAILED(다음 시각 없음). 그 밖은 n번째 실패 시각 + min(10초 × 2^(n−1), 10분) 뒤에 다시 보내고,
//   8번째 실패에서 FAILED가 된다(그 뒤에도 10분마다 보낸다). 값은 CS 처리함 보낼 호출(bot-defense §12 '다시 보내기')과 같게 둔다 [가정].
// - 보내는 사이 더 큰 판이 들어오면(풀기·새 제한) 옛 판의 결과는 적지 않는다(stale). 받는 쪽도 판이 같거나 작으면 바꾸지 않는다.
// - 반영 실패 경보(F-06-4 남은 몫 2026-12-04, ADR-0422 결정 2): 행이 FAILED가 되는 때 BOOKING_RESTRICTION_DISPATCH_FAILED(SEV3)를 행마다 한 번 열고
//   열쇠를 행(failed_alert_key)에 적는다. 그 행이 반영되면(더 큰 판으로 바뀐 뒤여도) 적어 둔 열쇠로 풀고 칸을 비운다. 열린 동안 다시 FAILED가 되어도 다시 열지 않는다.
//   세부는 받는 곳·제한 상태·gRPC 상태 이름·시도 수만이다(계정 ID 없음). 경보 저장이 실패해도 행 저장과 다음 바퀴는 그대로다(bot-defense §12 CS_CASE_DISPATCH_FAILED와 같은 꼴).
// 시계는 부르는 쪽 시각(앱 시계)이다. 계정 ID·제한 ID는 로그에 싣지 않는다.
import type { FraudRestrictionCopies, FraudRestrictionOutbox, RestrictionDispatchAlertSink, RestrictionDispatchRow, RestrictionDispatchSignals } from '../domain/ports.js';
import { RESTRICTION_COPY_TARGETS } from '../domain/ports.js';

/** 작업 워커 간격 10초 [가정] */
export const RESTRICTION_DISPATCH_TICK_MS = 10_000;
/** 한 바퀴에 잡는 행 수 50개 [가정] */
export const RESTRICTION_DISPATCH_BATCH = 50;
/** 잡아 두는 시간 30초 [가정] */
export const RESTRICTION_DISPATCH_CLAIM_MS = 30_000;
/** 다시 보내기 간격의 처음 값 10초 [가정] */
export const RESTRICTION_DISPATCH_RETRY_FIRST_MS = 10_000;
/** 다시 보내기 간격 상한 10분 [가정] */
export const RESTRICTION_DISPATCH_RETRY_CAP_MS = 600_000;
/** 이만큼 보내도 반영되지 않으면 FAILED 8번 [가정] */
export const RESTRICTION_DISPATCH_FAIL_AFTER = 8;
/** 반영 실패 경보 종류(ADR-0422 결정 2, transfer-refund §13) */
export const BOOKING_RESTRICTION_DISPATCH_FAILED_ALERT = 'BOOKING_RESTRICTION_DISPATCH_FAILED';
/** 반영 실패 경보 열쇠(행마다 한 번) */
export const restrictionDispatchAlertKey = (restrictionId: string, target: string): string => `booking-restriction-dispatch:${restrictionId}:${target}`;
/** 다시 보내도 같은 답이라 다시 보내지 않는 gRPC 상태 */
const NO_RETRY: ReadonlySet<string> = new Set(['INVALID_ARGUMENT']);

/** gRPC 상태 번호 → 이름(@grpc/grpc-js status와 같은 차례) */
const GRPC_STATUS = [
  'OK',
  'CANCELLED',
  'UNKNOWN',
  'INVALID_ARGUMENT',
  'DEADLINE_EXCEEDED',
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED',
  'FAILED_PRECONDITION',
  'ABORTED',
  'OUT_OF_RANGE',
  'UNIMPLEMENTED',
  'INTERNAL',
  'UNAVAILABLE',
  'DATA_LOSS',
  'UNAUTHENTICATED',
] as const;

/** 실패의 gRPC 상태 이름. 번호가 없으면(연결 전 오류 등) INTERNAL */
export function grpcCodeOf(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'number' && Number.isInteger(code) && code >= 0 && code < GRPC_STATUS.length ? GRPC_STATUS[code]! : 'INTERNAL';
}

/** n번째(1부터) 실패 뒤 기다리는 시간 */
export function restrictionRetryWaitMs(failures: number): number {
  return Math.min(RESTRICTION_DISPATCH_RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1), RESTRICTION_DISPATCH_RETRY_CAP_MS);
}

export interface RestrictionDispatchDeps {
  readonly store: FraudRestrictionOutbox;
  readonly copies: { readonly queue: FraudRestrictionCopies; readonly purchase: FraudRestrictionCopies };
  readonly signals?: RestrictionDispatchSignals;
  /** 반영 실패 경보 원장(ops RecordOpsAlert). 없으면 경보를 열지 않는다(ADR-0422 결정 2) */
  readonly alerts?: RestrictionDispatchAlertSink;
  readonly log?: { warn(obj: object, msg: string): void };
}

export interface RestrictionDispatchTally {
  applied: number;
  retried: number;
  failed: number;
  stale: number;
}

const emptyTally = (): RestrictionDispatchTally => ({ applied: 0, retried: 0, failed: 0, stale: 0 });
const iso = (ms: number): string => new Date(ms).toISOString();

export class RestrictionDispatch {
  constructor(private readonly d: RestrictionDispatchDeps) {}

  /** 작업 워커 한 바퀴 */
  async run(nowMs: number): Promise<RestrictionDispatchTally> {
    const tally = emptyTally();
    const rows = await this.d.store.claimDue(nowMs, RESTRICTION_DISPATCH_BATCH, RESTRICTION_DISPATCH_CLAIM_MS);
    // 계정끼리는 함께, 한 계정 안에서는 queue → purchase 차례로 보낸다
    const byAccount = new Map<string, RestrictionDispatchRow[]>();
    for (const r of rows) byAccount.set(r.accountId, [...(byAccount.get(r.accountId) ?? []), r]);
    await Promise.all([...byAccount.values()].map((list) => this.#sendAll(list, nowMs, tally)));
    await this.#reportBacklog();
    return tally;
  }

  /** 승인 직후 보내기. 두 곳 모두 그 판 이상으로 반영됐으면 true(더 큰 판이 반영됐어도 true) */
  async sendAccount(accountId: string, version: number, nowMs: number): Promise<boolean> {
    const rows = await this.d.store.claimAccount(accountId, nowMs, RESTRICTION_DISPATCH_CLAIM_MS);
    if (rows.length > 0) await this.#sendAll(rows, nowMs, emptyTally());
    return this.applied(accountId, version);
  }

  /** 두 받는 곳이 모두 그 판 이상으로 반영됐는가(더 큰 판이 덮어 반영된 것도 참). 승인 마무리가 본다(ADR-0422 결정 1) */
  async applied(accountId: string, version: number): Promise<boolean> {
    const rows = await this.d.store.dispatchRowsOf(accountId);
    return RESTRICTION_COPY_TARGETS.every((t) => rows.some((r) => r.target === t && r.state === 'APPLIED' && r.version >= version));
  }

  /** 10분 다시 세우기(넣은 행 수) */
  async rearm(nowMs: number): Promise<number> {
    return this.d.store.rearmActive(nowMs);
  }

  async #sendAll(rows: readonly RestrictionDispatchRow[], nowMs: number, tally: RestrictionDispatchTally): Promise<void> {
    const ordered = [...rows].sort((a, b) => RESTRICTION_COPY_TARGETS.indexOf(a.target) - RESTRICTION_COPY_TARGETS.indexOf(b.target));
    for (const row of ordered) {
      try {
        await this.#sendOne(row, nowMs, tally);
      } catch (err) {
        // 저장소 오류 등: 잡음은 30초 뒤 풀리고 다음 바퀴가 다시 한다
        this.d.log?.warn({ event: 'restriction-dispatch-failed', target: row.target, err: err instanceof Error ? err.name : 'unknown' }, '예매 제한 보낼 사본 하나를 처리하지 못했다(다음 바퀴에 다시)');
      }
    }
  }

  async #sendOne(row: RestrictionDispatchRow, nowMs: number, tally: RestrictionDispatchTally): Promise<void> {
    const port = row.target === 'QUEUE' ? this.d.copies.queue : this.d.copies.purchase;
    let next: RestrictionDispatchRow;
    let result: 'applied' | 'retry' | 'failed';
    // 열 경보(FAILED가 되는 때 열린 경보가 없으면 행마다 한 번)·풀 경보(반영된 행에 적어 둔 열쇠)
    let opening = false;
    try {
      await port.set({ accountId: row.accountId, restrictionId: row.restrictionId, state: row.restrictionState, version: row.version, untilMs: row.endsAtMs });
      next = { ...row, state: 'APPLIED', attempts: row.attempts + 1, nextAttemptAtMs: null, claimedUntilMs: null, lastError: null, result: 'SENT', updatedAtMs: nowMs, failedAlertKey: null };
      result = 'applied';
    } catch (err) {
      const code = grpcCodeOf(err);
      const attempts = row.attempts + 1;
      const final = NO_RETRY.has(code);
      const state = final || attempts >= RESTRICTION_DISPATCH_FAIL_AFTER || row.state === 'FAILED' ? 'FAILED' : 'PENDING';
      opening = state === 'FAILED' && row.failedAlertKey === null && this.d.alerts !== undefined;
      next = {
        ...row,
        state,
        attempts,
        nextAttemptAtMs: final ? null : nowMs + restrictionRetryWaitMs(attempts),
        claimedUntilMs: null,
        lastError: code,
        updatedAtMs: nowMs,
        failedAlertKey: opening ? restrictionDispatchAlertKey(row.restrictionId, row.target) : row.failedAlertKey,
      };
      result = state === 'FAILED' && row.state !== 'FAILED' ? 'failed' : 'retry';
    }
    if (!(await this.d.store.saveDispatch(next))) {
      // 보내는 사이 더 큰 판이 들어왔다. 옛 판의 결과는 적지 않고 새 판은 그 행의 다음 시각에 간다
      this.d.signals?.dispatch(row.target, 'stale');
      tally.stale++;
      return;
    }
    this.d.signals?.dispatch(row.target, result);
    if (result === 'applied') tally.applied++;
    else if (result === 'failed') {
      tally.failed++;
      this.d.log?.warn({ event: 'restriction-dispatch-failed-final', target: row.target, grpcStatus: next.lastError, attempts: next.attempts }, '예매 제한 사본이 반영되지 않았다(작업 워커가 계속 보낸다)');
    } else tally.retried++;
    if (opening) await this.#openAlert(next, nowMs);
    else if (result === 'applied' && row.failedAlertKey !== null) await this.#resolveAlert(row.failedAlertKey, row.target, nowMs);
  }

  async #openAlert(row: RestrictionDispatchRow, nowMs: number): Promise<void> {
    try {
      await this.d.alerts?.handle({
        eventKey: row.failedAlertKey!,
        kind: BOOKING_RESTRICTION_DISPATCH_FAILED_ALERT,
        severity: 'SEV3',
        source: 'ops-svc',
        reason: '예매 제한 사본이 받는 곳에 반영되지 않았습니다',
        // 받는 곳·제한 상태·gRPC 상태 이름·시도 수만 싣는다(계정 ID·제한 ID 없음)
        detail: { target: row.target, restrictionState: row.restrictionState, grpcStatus: row.lastError, attempts: row.attempts },
        createdAt: iso(nowMs),
      });
    } catch (err) {
      this.d.log?.warn({ event: 'restriction-dispatch-alert-failed', target: row.target, err: err instanceof Error ? err.name : 'unknown' }, '예매 제한 반영 실패 경보를 열지 못했다');
    }
  }

  async #resolveAlert(key: string, target: string, nowMs: number): Promise<void> {
    try {
      await this.d.alerts?.resolve({ eventKey: key, kind: BOOKING_RESTRICTION_DISPATCH_FAILED_ALERT, reason: '예매 제한 사본이 반영됐습니다', resolvedAt: iso(nowMs) });
    } catch (err) {
      this.d.log?.warn({ event: 'restriction-dispatch-alert-release-failed', target, err: err instanceof Error ? err.name : 'unknown' }, '예매 제한 반영 실패 경보를 풀지 못했다');
    }
  }

  async #reportBacklog(): Promise<void> {
    if (!this.d.signals?.backlog) return;
    try {
      this.d.signals.backlog(await this.d.store.backlog());
    } catch (err) {
      this.d.log?.warn({ event: 'restriction-dispatch-backlog-failed', err: err instanceof Error ? err.name : 'unknown' }, '예매 제한 보낼 사본 밀린 수를 읽지 못했다');
    }
  }
}
