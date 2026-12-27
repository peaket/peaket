// 이용 제한을 실제로 걸고 푸는 일: identity 보관, 제한 행, 집행 사본(queue·purchase)과 화면용 사본(F-04-13, F-04-15). 승인·사건 상태는 모른다.
// 정본: docs/features/transfer-refund.md §7.4, ADR-0415, ADR-0422 결정 1·7.
import { randomUUID } from 'node:crypto';
import { RESTRICTION_MAX_MS } from '../domain/fraud-action.js';
import { DAY } from '../domain/fraud-evidence.js';
import {
  FRAUD_RESTRICTION_REASON_CODE,
  type AccountRestrictionCopy,
  type FraudApprovalRecord,
  type FraudRestrictionCopies,
  type FraudRestrictionState,
  type RestrictionRowOfApproval,
} from '../domain/ports.js';
import type { FraudActionsDeps, FraudExecutions } from './fraud-action-deps.js';
import type { RestrictionDispatchTally } from './restriction-dispatch.js';

/** 계정 하나에 걸거나 푼 제한(제한 ID·판·끝 시각과 화면용 사본에 실을 행 값) */
export interface AppliedRestriction {
  readonly restrictionId: string;
  readonly version: number;
  readonly untilMs: number;
  readonly state: FraudRestrictionState;
}

/** 이용 제한 실행 결과: done 두 곳 반영, waiting 작업 워커를 기다림, failed 곧바로 실행 실패 */
export interface RestrictionExecution {
  readonly outcome: 'done' | 'waiting' | 'failed';
  readonly applied: ReadonlyMap<string, AppliedRestriction>;
}

/** 집행 사본(queue·purchase) 하나의 값 */
type EnforcementCopy = Parameters<FraudRestrictionCopies['set']>[0];

/** 집행 사본에 실을 값: 계정의 지금 사본(효력 제한, 없으면 LIFTED)이 있으면 그것, 없으면 own(ADR-0422 결정 7) */
function enforcementCopyOf(current: AccountRestrictionCopy | undefined, own: EnforcementCopy, nowMs: number): EnforcementCopy {
  if (!current) return own;
  return { ...own, restrictionId: current.restrictionId, state: current.state, version: current.version, untilMs: current.state === 'ACTIVE' ? current.endsAtMs : nowMs };
}

export class FraudRestrictionApplier {
  constructor(
    private readonly d: Pick<FraudActionsDeps, 'restrictions' | 'restrictionRows' | 'restrictionDispatch'>,
    private readonly executions: FraudExecutions,
  ) {}

  /** 승인이 쓴 제한 행(ops 0060 approval_id). 저장소가 읽지 못하면 비어 있다 */
  async rowsOfApproval(approvalId: string): Promise<Map<string, RestrictionRowOfApproval>> {
    const rows = (await this.d.restrictionRows?.rowsOfApproval?.(approvalId)) ?? [];
    return new Map(rows.map((x) => [x.accountId, x]));
  }

  /**
   * 걸기: identity SetRestrictedCiHold를 모든 계정에 먼저 마친 뒤에, 그 승인의 행이 있는 계정은 같은 제한 ID·판으로 보낼 사본만 다시 넣고(T16),
   * 없는 계정은 제한 행과 보낼 사본을 쓴다(transfer-refund §7.4, ADR-0422 결정 1). identity·행 쓰기가 실패하면 failed(그 뒤 행은 쓰지 않는다)
   */
  async executeRestrict(r: FraudApprovalRecord, targetAccounts: readonly string[], actedBy: string, nowMs: number): Promise<RestrictionExecution> {
    const restrictions = this.executions.get(r.approvalId)?.restrictions ?? new Map<string, { restrictionId: string; version: number }>();
    const priorResults = this.executions.get(r.approvalId)?.results ?? [];
    const applied = new Map<string, AppliedRestriction>();
    try {
      if (!this.d.restrictions) throw new Error('이용 제한 경로가 없습니다');
      const existing = await this.rowsOfApproval(r.approvalId);
      const plans: { accountId: string; reuse: RestrictionRowOfApproval | undefined; restrictionId: string; version: number; untilMs: number }[] = [];
      for (const a of targetAccounts) {
        const row = existing.get(a);
        if (row) {
          plans.push({ accountId: a, reuse: row, restrictionId: row.restrictionId, version: row.version, untilMs: row.untilMs });
          continue;
        }
        const prior = restrictions.get(a);
        const restrictionId = prior?.restrictionId ?? randomUUID();
        const version = (await this.d.restrictionRows?.previewVersion?.({ accountId: a, caseId: r.caseId, restrictionId, version: prior?.version ?? 1 })) ?? prior?.version ?? 1;
        plans.push({ accountId: a, reuse: undefined, restrictionId, version, untilMs: r.restrictionEndsAtMs ?? nowMs + RESTRICTION_MAX_MS });
      }
      // identity 먼저(계정 여럿이면 모두 마친 뒤에 어느 계정의 행이든 쓴다, 시험 리뷰 TR-07). 다시 실행도 같은 판으로 다시 걸어 둔다(같은 판이면 identity는 그대로 둔다)
      for (const p of plans) await this.d.restrictions.identity.restrict({ accountId: p.accountId, caseId: r.caseId, version: p.version, untilMs: p.untilMs });
      for (const p of plans) {
        let state: FraudRestrictionState;
        if (p.reuse) {
          // 다시 실행(T16): 행을 다시 쓰지 않고 계정의 효력 제한을 계정의 가장 큰 판(올리지 않음)으로 다시 넣는다(ADR-0422 결정 1·7)
          state = (this.d.restrictionDispatch ? await this.d.restrictionRows?.requeue?.(p.restrictionId, nowMs) : undefined) ?? p.reuse;
        } else {
          // 보낼 사본이 조립되면 제한 행과 queue·purchase 보낼 사본 둘이 한 트랜잭션에 남는다(ADR-0415)
          state = (await this.d.restrictionRows?.restrict({ accountId: p.accountId, caseId: r.caseId, restrictionId: p.restrictionId, version: p.version, untilMs: p.untilMs, actedBy, nowMs, approvalId: r.approvalId })) ?? { version: p.version };
        }
        restrictions.set(p.accountId, { restrictionId: p.restrictionId, version: state.version });
        applied.set(p.accountId, { restrictionId: p.restrictionId, version: state.version, untilMs: p.untilMs, state });
      }
      this.executions.set(r.approvalId, { results: priorResults, restrictions });
    } catch {
      return { outcome: 'failed', applied };
    }
    return { outcome: await this.#deliverAll(r.caseId, 'ACTIVE', applied, nowMs), applied };
  }

  /**
   * 풀기: 그 승인의 행이 있는 계정은 판을 올리지 않고 다시 넣고(T16), 없는 계정은 identity 풀기 → LIFTED 행(판 = 계정의 가장 큰 판 + 1)·보낼 사본 차례 그대로다
   * (ADR-0422 결정 1·7. 보낼 사본은 남은 효력 제한이 있으면 그 제한이다)
   */
  async executeLift(r: FraudApprovalRecord, targetAccounts: readonly string[], actedBy: string, nowMs: number): Promise<RestrictionExecution> {
    const restrictions = this.executions.get(r.approvalId)?.restrictions ?? new Map<string, { restrictionId: string; version: number }>();
    const priorResults = this.executions.get(r.approvalId)?.results ?? [];
    const applied = new Map<string, AppliedRestriction>();
    try {
      if (!this.d.restrictions) throw new Error('이용 제한 경로가 없습니다');
      const existing = await this.rowsOfApproval(r.approvalId);
      const activeRows = await this.d.restrictions.activeForCase(r.caseId);
      for (const a of targetAccounts) {
        const done = existing.get(a);
        if (done) {
          const state = (this.d.restrictionDispatch ? await this.d.restrictionRows?.requeue?.(done.restrictionId, nowMs) : undefined) ?? done;
          applied.set(a, { restrictionId: done.restrictionId, version: state.version, untilMs: nowMs, state });
          continue;
        }
        const prior = restrictions.get(a);
        const row = activeRows.find((x) => x.accountId === a);
        const restrictionId = row?.restrictionId ?? prior?.restrictionId ?? randomUUID();
        const version = row?.version ?? prior?.version ?? 1;
        await this.d.restrictions.identity.lift({ accountId: a, caseId: r.caseId, version });
        // 행을 LIFTED로 바꾸는 트랜잭션에 계정 사본 둘을 넣는다(ADR-0415, ADR-0422 결정 7)
        const lifted = await this.d.restrictionRows?.lift({ accountId: a, caseId: r.caseId, restrictionId, version: version + 1, actedBy, nowMs, approvalId: r.approvalId });
        const v = lifted?.version ?? version + 1;
        restrictions.set(a, { restrictionId, version: v });
        applied.set(a, { restrictionId, version: v, untilMs: nowMs, state: lifted ?? row ?? { version: v } });
      }
      this.executions.set(r.approvalId, { results: priorResults, restrictions });
    } catch {
      return { outcome: 'failed', applied };
    }
    return { outcome: await this.#deliverAll(r.caseId, 'LIFTED', applied, nowMs), applied };
  }

  /**
   * 집행 사본 두 곳(queue·purchase). 보낼 사본이 조립되면 저장소가 이미 넣은 계정의 사본을 바로 한 번 보내 보고, 두 곳이 그 판 이상 반영되지 않은 계정이
   * 있으면 waiting(작업 워커가 계속 보내고 마무리가 Done으로 바꾼다). 없으면(메모리 조립) 지금처럼 직접 부르고 실패하면 failed다
   */
  async #deliverAll(caseId: string, state: 'ACTIVE' | 'LIFTED', applied: ReadonlyMap<string, AppliedRestriction>, nowMs: number): Promise<'done' | 'waiting' | 'failed'> {
    const dispatch = this.d.restrictionDispatch;
    if (dispatch && this.d.restrictionRows) return (await this.#sendQueuedCopies(dispatch, applied, nowMs)) ? 'done' : 'waiting';
    try {
      for (const [accountId, a] of applied) {
        // 행을 읽는 저장소면 계정 사본(효력 제한, 없으면 그 행의 LIFTED·계정의 가장 큰 판)을 싣는다(ADR-0422 결정 7)
        const current = await this.#accountCopy(accountId, a.restrictionId, nowMs);
        await this.#setEnforcementCopies(enforcementCopyOf(current, { accountId, caseId, restrictionId: a.restrictionId, state, version: a.version, untilMs: a.untilMs }, nowMs));
      }
      return 'done';
    } catch {
      return 'failed';
    }
  }

  /** 이미 넣은 보낼 사본을 계정마다 바로 한 번 보내 본다. 모든 계정이 두 곳에 반영됐으면 참 */
  async #sendQueuedCopies(dispatch: NonNullable<FraudActionsDeps['restrictionDispatch']>, applied: ReadonlyMap<string, AppliedRestriction>, nowMs: number): Promise<boolean> {
    let all = true;
    for (const [accountId, a] of applied) {
      try {
        if (!(await dispatch.sendAccount(accountId, a.version, nowMs))) all = false;
      } catch {
        // 행과 보낼 사본은 커밋됐다. 작업 워커가 이어 보낸다
        all = false;
      }
    }
    return all;
  }

  /** 집행 사본을 queue 먼저, 그다음 purchase에 직접 쓴다 */
  async #setEnforcementCopies(copy: EnforcementCopy): Promise<void> {
    await this.d.restrictions!.queue.set(copy);
    await this.d.restrictions!.purchase.set(copy);
  }

  /**
   * 그 계정의 지금 사본(ADR-0422 결정 7): 효력 제한, 없으면 restrictionId 행의 LIFTED. 판은 계정의 가장 큰 판.
   * 행을 읽지 못하는 저장소이거나 읽기가 실패하면 undefined(부르는 쪽이 승인의 행 값을 쓴다)
   */
  async #accountCopy(accountId: string, restrictionId: string, nowMs: number): Promise<AccountRestrictionCopy | undefined> {
    try {
      return await this.d.restrictionRows?.accountCopyOf?.({ accountId, restrictionId, nowMs });
    } catch {
      return undefined;
    }
  }

  /** 계정마다 화면용 사본을 보낸다. 집행 사본과 같은 효력 제한·같은 판이다(ADR-0422 결정 7 '화면용 사본') */
  async sendRestrictionViews(r: FraudApprovalRecord, applied: ReadonlyMap<string, AppliedRestriction>, nowMs: number): Promise<void> {
    for (const [accountId, a] of applied) {
      const copy = await this.#accountCopy(accountId, a.restrictionId, nowMs);
      await this.#sendRestrictionView(
        copy
          ? { accountId, restrictionId: copy.restrictionId, state: copy.state, version: copy.version, untilMs: copy.endsAtMs, nowMs, row: copy }
          : { accountId, restrictionId: a.restrictionId, state: r.action === 'RESTRICT' ? 'ACTIVE' : 'LIFTED', version: a.version, untilMs: a.untilMs, nowMs, row: a.state },
      );
    }
  }

  /**
   * 예매 제한의 화면용 사본(core-svc `sup:rst:{account}`)을 best-effort로 보낸다.
   * 집행 사본(q:rst·s:rst)과 달리 실패해도 조치·승인을 실패시키지 않는다(다시 보내기는 작업 워커 몫, docs/data.md §3, core.proto).
   * 사유·시작·끝·소명 기한은 ops DB booking_restriction 행에서 읽은 값을 쓰고, 행을 읽지 못한 조립(메모리)만 대신 채운다.
   */
  async #sendRestrictionView(i: {
    accountId: string;
    restrictionId: string;
    state: 'ACTIVE' | 'LIFTED';
    version: number;
    nowMs: number;
    /** 행을 읽지 못했을 때 실을 제한 끝(ACTIVE는 제한 끝, LIFTED는 푼 시각). */
    untilMs: number;
    row?: { reasonCode?: string; startsAtMs?: number; endsAtMs?: number; appealDueAtMs?: number };
  }): Promise<void> {
    const view = this.d.restrictions?.view;
    if (!view) return;
    try {
      await view.set({
        accountId: i.accountId,
        restrictionId: i.restrictionId,
        reasonCode: i.row?.reasonCode ?? FRAUD_RESTRICTION_REASON_CODE,
        state: i.state,
        startsAtMs: i.row?.startsAtMs ?? i.nowMs,
        endsAtMs: i.row?.endsAtMs ?? i.untilMs,
        // 새 행의 소명 기한은 시작 + 1일이다(DrizzleFraudRestrictions.insert의 now() + interval '1 day').
        appealDueAtMs: i.row?.appealDueAtMs ?? i.nowMs + DAY,
        version: i.version,
      });
    } catch (e) {
      // 화면용 사본 실패는 조치 결과를 막지 않는다.
      console.warn(JSON.stringify({ level: 'warn', kind: 'fraud-restriction-view', restrictionId: i.restrictionId, state: i.state, version: i.version, msg: e instanceof Error ? e.message : String(e) }));
    }
  }

  /**
   * 예매 제한의 집행 사본(q:rst·s:rst)을 다시 보낸다(Q-T59 ⑤, docs/data.md `q:rst`, queue-admission §6).
   * 10분 [가정]마다 도는 작업이 부르고, 장애 전환으로 사본이 사라져도 ACTIVE 제한을 같은 판으로 다시 세운다.
   * identity 보관과 ops 행은 그대로이므로 여기서는 queue·purchase 두 사본만 쓴다. 하나가 실패해도 나머지를 계속한다.
   */
  async resendRestrictions(nowMs: number): Promise<{ resent: number; failed: number }> {
    const dispatch = this.d.restrictionDispatch;
    if (dispatch) {
      // 보낼 사본이 있으면 직접 부르지 않고 같은 판으로 다시 넣은 뒤 한 바퀴 보낸다(ADR-0415). 못 보낸 것은 작업 워커가 잇는다
      await dispatch.rearm(nowMs);
      const t = await dispatch.run(nowMs);
      return { resent: t.applied, failed: t.retried + t.failed };
    }
    if (!this.d.restrictionRows?.listActive) return { resent: 0, failed: 0 };
    const rows = await this.d.restrictionRows.listActive(nowMs);
    let resent = 0;
    let failed = 0;
    // 행을 읽는 저장소면 계정마다 효력 제한 하나를 계정의 가장 큰 판(올리지 않음)으로 보낸다(ADR-0422 결정 7)
    const seen = new Set<string>();
    for (const r of rows) {
      if (seen.has(r.accountId)) continue;
      try {
        const c = await this.#accountCopy(r.accountId, r.restrictionId, nowMs);
        if (c) seen.add(r.accountId);
        await this.#setEnforcementCopies(enforcementCopyOf(c, { accountId: r.accountId, caseId: r.caseId, restrictionId: r.restrictionId, state: 'ACTIVE', version: r.version, untilMs: r.untilMs }, nowMs));
        resent += 1;
      } catch {
        failed += 1;
      }
    }
    return { resent, failed };
  }

  /** 예매 제한 보낼 사본 작업 워커 한 바퀴(10초 [가정], ADR-0415). 보낼 사본이 조립되지 않았으면 아무것도 하지 않는다 */
  async dispatchRestrictions(nowMs: number): Promise<RestrictionDispatchTally> {
    return this.d.restrictionDispatch ? this.d.restrictionDispatch.run(nowMs) : { applied: 0, retried: 0, failed: 0, stale: 0 };
  }
}
