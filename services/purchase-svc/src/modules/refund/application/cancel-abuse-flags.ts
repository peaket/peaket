// 고객 취소 남용 표시(F-06-4 남은 몫 2026-12-04, GAT-310, R-T13 ①, ADR-0422 결정 4, FR-061, POL-038 ⑤).
// 정본: docs/features/transfer-refund.md §7.1 '남용 표시' 행(시스템 표시, 확인 1영업일), §3.2 '예매 제한(남용)' 행, ADR-0422 결정 4 '표시(시스템)'·'보내는 길'.
// - 판정(넘음): 한 취소 C의 결제자 고객 취소(reason USER, VOIDED 아님) 수를 창 (C 시각 − 30 × 24시간, C 시각]에서 센 값이 50 이상이고,
//   같은 창에서 C 시각보다 앞선 것만 센 값이 50 미만이면 C가 넘음이다(49 → 50. 같은 시각 여럿이면 49 → 51도 넘음이고 그 시각의 취소마다 넘음).
// - 보내는 길: 고객 취소 경로(CancelTicket)는 부르지 않는다. 릴레이 리더가 10분 [가정]마다 sweep을 돈다: 프로세스 안 커서(마지막으로 본 (created_at, id))부터
//   created_at이 지금 − 1분 [가정]보다 앞선 고객 취소를 오래된 차례로 500개 [가정] 읽고 넘음마다 ops-svc에 남용 표시를 보낸다(같은 취소는 같은 eventKey).
//   못 보낸 넘음은 프로세스 안 다시 보낼 목록에 두고 다음 바퀴에 새 취소보다 먼저 보내며, 취소 시각이 3일 [가정]을 넘기면 버리고 dropped로 센다.
//   한 바퀴의 시간 예산·잇따른 무응답 멈춤은 CS 다시 열기(CsCaseReopenBudget, 5초·2번)와 같다. 예산이 끊으면 남은 취소는 커서를 넘기지 않아 다음 바퀴에 다시 읽는다.
//   프로세스가 새로 뜨면(리더 바뀜) 커서는 지금 − 3일 [가정]에서 시작한다(다시 보내도 ops가 eventKey로 한 건만 연다).
import type { LeaderLoop } from '@peaket/platform';
import type { AbuseFlagCrossing, AbuseFlagNotice, AbuseFlagSignals, UserCancellationCounts } from '../domain/ports.js';
import { CsCaseReopenBudget, reopenOutcomeOf } from './cs-case-reopen.js';

const MIN_MS = 60_000;
const DAY_MS = 86_400_000;
/** 셈 창 30일 [가정](정본 '최근 1개월', ADR-0422 결정 4) = 30 × 24시간 */
export const ABUSE_FLAG_WINDOW_MS = 30 * DAY_MS;
/** 남용 기준 고객 취소 수 50장(FR-061, POL-038 ⑤) */
export const ABUSE_FLAG_THRESHOLD = 50;
/** 한 바퀴에 읽는 고객 취소 수 500개 [가정] */
export const ABUSE_FLAG_SWEEP_BATCH = 500;
/** 커밋이 늦은 행을 건너뛰지 않게 이만큼 앞선 것만 읽는다 1분 [가정] */
export const ABUSE_FLAG_SETTLE_MS = MIN_MS;
/** 새 프로세스의 커서 시작·못 보낸 넘음을 버리는 기준 3일 [가정] */
export const ABUSE_FLAG_LOOKBACK_MS = 3 * DAY_MS;
/** 훑기 간격 10분 [가정] */
export const ABUSE_FLAG_SWEEP_EVERY_MS = 10 * MIN_MS;
/** 새 프로세스 커서의 취소 ID 자리(그 시각의 행을 모두 포함한다) */
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

export interface AbuseFlagSweepTally {
  sent: number;
  rejected: number;
  unreachable: number;
  dropped: number;
}

export interface CancelAbuseFlagsDeps {
  readonly counts: UserCancellationCounts;
  readonly notice: AbuseFlagNotice;
  /** 한 바퀴 시간 예산을 재는 시계(없으면 Date.now) */
  readonly now?: () => number;
  readonly signals?: AbuseFlagSignals;
}

export class CancelAbuseFlags {
  readonly #now: () => number;
  /** 마지막으로 다 본 고객 취소(프로세스 안). 아직 한 바퀴도 돌지 않았으면 undefined */
  #cursor: { atMs: number; cancellationId: string } | undefined;
  /** 보내지 못한 넘음(취소 ID → 넘음, 들어온 차례) */
  readonly #pending = new Map<string, AbuseFlagCrossing>();

  constructor(private readonly d: CancelAbuseFlagsDeps) {
    this.#now = d.now ?? (() => Date.now());
  }

  /** 한 취소가 넘음인가(앞선 셈 < 50 ≤ 이번 셈) */
  async crosses(c: AbuseFlagCrossing): Promise<boolean> {
    const afterMs = c.atMs - ABUSE_FLAG_WINDOW_MS;
    const upto = await this.d.counts.countSince({ payerAccountId: c.accountId, afterMs, uptoMs: c.atMs });
    if (upto < ABUSE_FLAG_THRESHOLD) return false;
    const before = await this.d.counts.countSince({ payerAccountId: c.accountId, afterMs, uptoMs: c.atMs - 1 });
    return before < ABUSE_FLAG_THRESHOLD;
  }

  /** 커밋된 고객 취소 하나를 판정하고 넘음이면 보낸다. 보내기가 실패하면 던진다(같은 취소로 다시 부르면 같은 eventKey로 다시 보낸다) */
  async afterUserCancellation(c: AbuseFlagCrossing): Promise<void> {
    if (await this.crosses(c)) await this.d.notice.flag(c);
  }

  /** 릴레이 리더의 한 바퀴: 못 보낸 넘음 먼저, 그다음 커서 뒤의 고객 취소 500개 [가정] */
  async sweep(i: { nowMs: number }): Promise<AbuseFlagSweepTally> {
    const tally: AbuseFlagSweepTally = { sent: 0, rejected: 0, unreachable: 0, dropped: 0 };
    const budget = new CsCaseReopenBudget({ nowMs: this.#now });
    for (const p of [...this.#pending.values()]) {
      if (i.nowMs - p.atMs > ABUSE_FLAG_LOOKBACK_MS) {
        this.#pending.delete(p.cancellationId);
        this.#count(tally, 'dropped');
        continue;
      }
      if (!budget.canCall()) return tally;
      await this.#send(p, budget, tally);
    }
    const after = this.#cursor ?? { atMs: i.nowMs - ABUSE_FLAG_LOOKBACK_MS, cancellationId: NIL_UUID };
    const rows = await this.d.counts.listSince({ after, uptoMs: i.nowMs - ABUSE_FLAG_SETTLE_MS - 1, limit: ABUSE_FLAG_SWEEP_BATCH });
    let cursor = after;
    for (const row of rows) {
      if (await this.crosses(row)) {
        // 예산이 끊으면 이 취소부터 다음 바퀴에 다시 읽는다(커서를 넘기지 않는다)
        if (!budget.canCall()) break;
        await this.#send(row, budget, tally);
      }
      cursor = { atMs: row.atMs, cancellationId: row.cancellationId };
    }
    this.#cursor = cursor;
    return tally;
  }

  async #send(c: AbuseFlagCrossing, budget: CsCaseReopenBudget, tally: AbuseFlagSweepTally): Promise<void> {
    try {
      await this.d.notice.flag(c);
      this.#pending.delete(c.cancellationId);
      budget.record('opened');
      this.#count(tally, 'sent');
    } catch (err) {
      const outcome = reopenOutcomeOf(err);
      this.#pending.set(c.cancellationId, c);
      budget.record(outcome);
      this.#count(tally, outcome);
    }
  }

  #count(tally: AbuseFlagSweepTally, result: keyof AbuseFlagSweepTally): void {
    tally[result] += 1;
    this.d.signals?.flag(result);
  }
}

export interface AbuseFlagSweepLoopDeps {
  readonly flags: Pick<CancelAbuseFlags, 'sweep'>;
  readonly leader: { isLeader(): boolean };
  readonly clock: { now(): number };
  readonly logger?: { warn(o: object, msg: string): void };
  readonly tickMs?: number;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });

/** 남용 표시 훑기 반복(릴레이 리더만 돈다, 10분 [가정]). 한 바퀴가 실패해도 다음 바퀴에 다시 한다 */
export class AbuseFlagSweepLoop implements LeaderLoop {
  readonly name = 'abuse-flag-sweep';
  readonly #tickMs: number;
  readonly #sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  #abort: AbortController | undefined;
  #loop: Promise<void> | undefined;

  constructor(private readonly d: AbuseFlagSweepLoopDeps) {
    this.#tickMs = d.tickMs ?? ABUSE_FLAG_SWEEP_EVERY_MS;
    this.#sleep = d.sleep ?? defaultSleep;
  }

  async tick(): Promise<AbuseFlagSweepTally | { skipped: 'not_leader' }> {
    if (!this.d.leader.isLeader()) return { skipped: 'not_leader' };
    const t = await this.d.flags.sweep({ nowMs: this.d.clock.now() });
    if (t.dropped > 0) this.d.logger?.warn({ kind: 'abuse-flag-dropped', dropped: t.dropped }, '3일 넘게 보내지 못한 남용 표시를 버렸다(SEV3)');
    return t;
  }

  start(): void {
    if (this.#abort) return;
    const ac = new AbortController();
    this.#abort = ac;
    this.#loop = this.#run(ac.signal);
  }

  async stop(): Promise<void> {
    const ac = this.#abort;
    if (!ac) return;
    ac.abort();
    await this.#loop;
    this.#abort = undefined;
    this.#loop = undefined;
  }

  async #run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await this.tick();
      } catch (err) {
        this.d.logger?.warn({ kind: 'abuse-flag-sweep', err: (err as Error).name }, '남용 표시 훑기 한 바퀴가 실패했다(다음 바퀴가 다시 한다)');
      }
      try {
        await this.#sleep(this.#tickMs, signal);
      } catch {
        // 바꿔 끼운 쉬기가 던져도 반복을 끝내지 않는다
      }
    }
  }
}
