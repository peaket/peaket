// 예매 제한 행(booking_restriction)과 보낼 사본(booking_restriction_dispatch, ops 0057)의 메모리 판(F-06-4 잔여 2026-12-03, ADR-0415).
// DB 판(db/drizzle-fraud-restrictions.ts)과 같은 규칙이다: 제한을 걸고 풀 때 같은 '트랜잭션'에서 queue·purchase 보낼 사본 둘을 넣고,
// 계정·받는 곳마다 한 행이며 판이 같거나 클 때만 바꿔 넣는다(넣으면 PENDING·시도 0·잡음 풀림). 결과 적기는 판이 그대로일 때만 한다.
// 같은 규칙을 PostgreSQL에서 보는 시험은 test-int/restriction-outbox.int.test.ts다.
// F-06-4 남은 몫(ADR-0422, ops 0060): 행에 쓴 승인(approvalId)을 두어 마무리·다시 실행이 그 승인의 행을 찾고, 보낼 사본 행은 반영 실패 경보 열쇠(failedAlertKey)를 가진다.
import {
  FRAUD_RESTRICTION_REASON_CODE,
  RESTRICTION_COPY_TARGETS,
  type FraudRestrictionOutbox,
  type FraudRestrictionRows,
  type FraudRestrictionState,
  type RestrictionCopyTarget,
  type RestrictionDispatchRow,
  type RestrictionRowOfApproval,
} from '../domain/ports.js';
import { ABUSE_RESTRICTION_REASON_CODE, type AbuseRestrictionRows } from '../domain/abuse-restriction.js';

const DAY = 86_400_000;

interface RestrictionRow {
  id: string;
  accountId: string;
  /** 사유 FRAUD의 사건. 사유 ABUSE는 null */
  caseId: string | null;
  reasonCode: string;
  startsAtMs: number;
  endsAtMs: number;
  appealDueAtMs: number;
  status: 'ACTIVE' | 'LIFTED' | 'EXPIRED';
  version: number;
  /** 이 행을 마지막으로 쓴 승인(ops 0060 approval_id) */
  approvalId: string | null;
  confirmedBy: string | null;
}

const stateOf = (r: RestrictionRow): FraudRestrictionState => ({ version: r.version, reasonCode: r.reasonCode, startsAtMs: r.startsAtMs, endsAtMs: r.endsAtMs, appealDueAtMs: r.appealDueAtMs });
const ofApproval = (r: RestrictionRow): RestrictionRowOfApproval => ({ accountId: r.accountId, caseId: r.caseId, restrictionId: r.id, status: r.status, untilMs: r.endsAtMs, ...stateOf(r) });
const keyOf = (accountId: string, target: RestrictionCopyTarget): string => `${accountId}|${target}`;
const targetOrder = (t: RestrictionCopyTarget): number => RESTRICTION_COPY_TARGETS.indexOf(t);

export class MemoryFraudRestrictions implements FraudRestrictionRows, FraudRestrictionOutbox, AbuseRestrictionRows {
  /** booking_restriction: 제한 ID → 행 */
  readonly rows = new Map<string, RestrictionRow>();
  /** booking_restriction_dispatch: `${계정}|${받는 곳}` → 행 */
  readonly dispatch = new Map<string, RestrictionDispatchRow>();

  constructor(private readonly clock: () => number = () => Date.now()) {}

  /** 같은 계정·사건의 가장 큰 판 행(사유 FRAUD) */
  #latestOfCase(accountId: string, caseId: string): RestrictionRow | undefined {
    return [...this.rows.values()].filter((r) => r.accountId === accountId && r.caseId === caseId).sort((a, b) => b.version - a.version)[0];
  }

  #maxVersion(accountId: string): number {
    return Math.max(0, ...[...this.rows.values()].filter((r) => r.accountId === accountId).map((r) => r.version));
  }

  async previewVersion(i: { accountId: string; caseId: string; restrictionId: string; version: number }): Promise<number> {
    const existing = this.#latestOfCase(i.accountId, i.caseId);
    if (existing?.status === 'ACTIVE') return existing.id === i.restrictionId ? existing.version : existing.version + 1;
    return Math.max(this.#maxVersion(i.accountId) + 1, i.version);
  }

  async restrict(i: { accountId: string; caseId: string; restrictionId: string; version: number; untilMs: number; actedBy: string; nowMs?: number; approvalId?: string }): Promise<FraudRestrictionState> {
    const nowMs = i.nowMs ?? this.clock();
    const existing = this.#latestOfCase(i.accountId, i.caseId);
    let row: RestrictionRow;
    if (existing?.status === 'ACTIVE') {
      row =
        existing.id === i.restrictionId
          ? { ...existing, endsAtMs: i.untilMs, appealDueAtMs: Math.max(existing.appealDueAtMs, i.untilMs + DAY), approvalId: i.approvalId ?? existing.approvalId }
          : { ...existing, id: i.restrictionId, endsAtMs: i.untilMs, appealDueAtMs: i.untilMs + DAY, version: existing.version + 1, approvalId: i.approvalId ?? existing.approvalId, confirmedBy: i.actedBy };
      this.rows.delete(existing.id);
    } else {
      const prior = this.rows.get(i.restrictionId);
      row = {
        id: i.restrictionId,
        accountId: i.accountId,
        caseId: i.caseId,
        reasonCode: FRAUD_RESTRICTION_REASON_CODE,
        startsAtMs: prior?.startsAtMs ?? nowMs,
        endsAtMs: i.untilMs,
        appealDueAtMs: nowMs + DAY,
        status: 'ACTIVE',
        version: Math.max(this.#maxVersion(i.accountId) + 1, i.version),
        approvalId: i.approvalId ?? null,
        confirmedBy: i.actedBy,
      };
    }
    this.rows.set(row.id, row);
    this.#enqueue({ accountId: row.accountId, restrictionId: row.id, restrictionState: 'ACTIVE', endsAtMs: row.endsAtMs, version: row.version }, nowMs);
    return stateOf(row);
  }

  async lift(i: { accountId: string; caseId: string; restrictionId: string; version: number; actedBy: string; nowMs?: number; approvalId?: string }): Promise<FraudRestrictionState> {
    const nowMs = i.nowMs ?? this.clock();
    const cur = this.rows.get(i.restrictionId);
    if (!cur || cur.accountId !== i.accountId || cur.caseId !== i.caseId || cur.status !== 'ACTIVE') return { version: i.version };
    const row: RestrictionRow = { ...cur, status: 'LIFTED', version: cur.version + 1, approvalId: i.approvalId ?? cur.approvalId };
    this.rows.set(row.id, row);
    this.#enqueue({ accountId: row.accountId, restrictionId: row.id, restrictionState: 'LIFTED', endsAtMs: nowMs, version: row.version }, nowMs);
    return stateOf(row);
  }

  async rowsOfApproval(approvalId: string): Promise<readonly RestrictionRowOfApproval[]> {
    return [...this.rows.values()]
      .filter((r) => r.approvalId === approvalId)
      .sort((a, b) => (a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0))
      .map(ofApproval);
  }

  async requeue(restrictionId: string, nowMs: number): Promise<FraudRestrictionState | undefined> {
    const r = this.rows.get(restrictionId);
    if (!r) return undefined;
    // 풀린 행의 끝 시각은 푼 때와 같이 지금이다(lift와 같다)
    this.#enqueue({ accountId: r.accountId, restrictionId: r.id, restrictionState: r.status === 'ACTIVE' ? 'ACTIVE' : 'LIFTED', endsAtMs: r.status === 'ACTIVE' ? r.endsAtMs : nowMs, version: r.version }, nowMs);
    return stateOf(r);
  }

  async activeForCase(caseId: string): Promise<readonly ({ accountId: string; caseId: string; restrictionId: string; untilMs: number } & FraudRestrictionState)[]> {
    const nowMs = this.clock();
    return [...this.rows.values()]
      .filter((r) => r.caseId === caseId && r.status === 'ACTIVE' && r.endsAtMs > nowMs)
      .sort((a, b) => a.version - b.version)
      .map((r) => ({ accountId: r.accountId, caseId, restrictionId: r.id, untilMs: r.endsAtMs, ...stateOf(r) }));
  }

  async listActive(nowMs: number): Promise<readonly ({ accountId: string; caseId: string; restrictionId: string; untilMs: number } & FraudRestrictionState)[]> {
    return [...this.rows.values()]
      .filter((r) => r.status === 'ACTIVE' && r.endsAtMs > nowMs)
      .sort((a, b) => (a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : a.version - b.version))
      .map((r) => ({ accountId: r.accountId, caseId: r.caseId ?? '', restrictionId: r.id, untilMs: r.endsAtMs, ...stateOf(r) }));
  }

  /** 사유 FRAUD 제한 ID의 사건·계정(R-T32 ⑥). 사건 없는 제한(ABUSE)은 없는 것과 같다 */
  async caseOfRestriction(restrictionId: string): Promise<{ caseId: string; accountId: string } | undefined> {
    const r = this.rows.get(restrictionId);
    return r && r.caseId !== null && r.reasonCode === FRAUD_RESTRICTION_REASON_CODE ? { caseId: r.caseId, accountId: r.accountId } : undefined;
  }

  // ---- 사람 확인 남용 제한(사유 ABUSE, ops 0060, ADR-0422 결정 4) ----

  async restrictAbuse(i: { accountId: string; restrictionId: string; startsAtMs: number; endsAtMs: number; appealDueAtMs: number; confirmedBy: string; approvalId: string; nowMs: number }): Promise<RestrictionRowOfApproval> {
    const row: RestrictionRow = {
      id: i.restrictionId,
      accountId: i.accountId,
      caseId: null,
      reasonCode: ABUSE_RESTRICTION_REASON_CODE,
      startsAtMs: i.startsAtMs,
      endsAtMs: i.endsAtMs,
      appealDueAtMs: i.appealDueAtMs,
      status: 'ACTIVE',
      version: this.#maxVersion(i.accountId) + 1,
      approvalId: i.approvalId,
      confirmedBy: i.confirmedBy,
    };
    this.rows.set(row.id, row);
    this.#enqueue({ accountId: row.accountId, restrictionId: row.id, restrictionState: 'ACTIVE', endsAtMs: row.endsAtMs, version: row.version }, i.nowMs);
    return ofApproval(row);
  }

  async liftRestriction(i: { restrictionId: string; approvalId: string; nowMs: number }): Promise<RestrictionRowOfApproval | undefined> {
    const cur = this.rows.get(i.restrictionId);
    if (!cur || cur.status !== 'ACTIVE') return undefined;
    const row: RestrictionRow = { ...cur, status: 'LIFTED', version: cur.version + 1, approvalId: i.approvalId };
    this.rows.set(row.id, row);
    this.#enqueue({ accountId: row.accountId, restrictionId: row.id, restrictionState: 'LIFTED', endsAtMs: i.nowMs, version: row.version }, i.nowMs);
    return ofApproval(row);
  }

  async restrictionOf(restrictionId: string): Promise<RestrictionRowOfApproval | undefined> {
    const r = this.rows.get(restrictionId);
    return r ? ofApproval(r) : undefined;
  }

  async activeOfAccount(accountId: string, nowMs: number): Promise<readonly RestrictionRowOfApproval[]> {
    return [...this.rows.values()].filter((r) => r.accountId === accountId && r.status === 'ACTIVE' && r.endsAtMs > nowMs).sort((a, b) => a.version - b.version).map(ofApproval);
  }

  // ---- 보낼 사본(ops 0057) ----

  /** 두 받는 곳의 행을 판이 같거나 클 때만 바꿔 넣는다(PENDING·시도 0·지금 보냄·잡음 풀림) */
  #enqueue(v: { accountId: string; restrictionId: string; restrictionState: 'ACTIVE' | 'LIFTED'; endsAtMs: number; version: number }, nowMs: number): number {
    let n = 0;
    for (const target of RESTRICTION_COPY_TARGETS) {
      const k = keyOf(v.accountId, target);
      const cur = this.dispatch.get(k);
      if (cur && cur.version > v.version) continue;
      // 열어 둔 반영 실패 경보 열쇠는 새 판에도 그대로 둔다(반영되면 그 열쇠로 푼다, ADR-0422 결정 2)
      this.dispatch.set(k, { ...v, target, state: 'PENDING', attempts: 0, nextAttemptAtMs: nowMs, claimedUntilMs: null, lastError: null, result: null, updatedAtMs: nowMs, failedAlertKey: cur?.failedAlertKey ?? null });
      n++;
    }
    return n;
  }

  #claimable(r: RestrictionDispatchRow, nowMs: number): boolean {
    return r.state !== 'APPLIED' && r.nextAttemptAtMs !== null && (r.claimedUntilMs === null || r.claimedUntilMs < nowMs);
  }

  #claim(rows: readonly RestrictionDispatchRow[], nowMs: number, claimMs: number): RestrictionDispatchRow[] {
    return rows.map((r) => {
      const claimed = { ...r, claimedUntilMs: nowMs + claimMs };
      this.dispatch.set(keyOf(r.accountId, r.target), claimed);
      return claimed;
    });
  }

  async claimDue(nowMs: number, limit: number, claimMs: number): Promise<RestrictionDispatchRow[]> {
    const due = [...this.dispatch.values()]
      .filter((r) => this.#claimable(r, nowMs) && (r.nextAttemptAtMs ?? Number.POSITIVE_INFINITY) <= nowMs)
      .sort((a, b) => (a.nextAttemptAtMs ?? 0) - (b.nextAttemptAtMs ?? 0) || (a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : targetOrder(a.target) - targetOrder(b.target)))
      .slice(0, limit);
    return this.#claim(due, nowMs, claimMs);
  }

  async claimAccount(accountId: string, nowMs: number, claimMs: number): Promise<RestrictionDispatchRow[]> {
    const rows = RESTRICTION_COPY_TARGETS.map((t) => this.dispatch.get(keyOf(accountId, t))).filter((r): r is RestrictionDispatchRow => r !== undefined && this.#claimable(r, nowMs));
    return this.#claim(rows, nowMs, claimMs);
  }

  async saveDispatch(row: RestrictionDispatchRow): Promise<boolean> {
    const k = keyOf(row.accountId, row.target);
    const cur = this.dispatch.get(k);
    if (!cur || cur.version !== row.version || cur.restrictionState !== row.restrictionState) return false;
    this.dispatch.set(k, { ...row, claimedUntilMs: null });
    return true;
  }

  async dispatchRowsOf(accountId: string): Promise<RestrictionDispatchRow[]> {
    return RESTRICTION_COPY_TARGETS.map((t) => this.dispatch.get(keyOf(accountId, t))).filter((r): r is RestrictionDispatchRow => r !== undefined);
  }

  async rearmActive(nowMs: number): Promise<number> {
    const latest = new Map<string, RestrictionRow>();
    for (const r of this.rows.values()) {
      if (r.status !== 'ACTIVE' || r.endsAtMs <= nowMs) continue;
      const cur = latest.get(r.accountId);
      if (!cur || cur.version < r.version) latest.set(r.accountId, r);
    }
    let n = 0;
    for (const r of latest.values()) {
      for (const target of RESTRICTION_COPY_TARGETS) {
        const k = keyOf(r.accountId, target);
        const cur = this.dispatch.get(k);
        if (cur && cur.version > r.version) continue;
        const fresh = !cur || cur.version < r.version || cur.state === 'APPLIED';
        this.dispatch.set(k, {
          accountId: r.accountId,
          target,
          restrictionId: r.id,
          restrictionState: 'ACTIVE',
          endsAtMs: r.endsAtMs,
          version: r.version,
          state: fresh ? 'PENDING' : cur.state,
          // 다시 보내는 중인 행은 시도 수·미룬 시각을 그대로 둔다(미루기를 무르지 않는다)
          attempts: fresh ? 0 : cur.attempts,
          nextAttemptAtMs: fresh || cur.nextAttemptAtMs === null ? nowMs : cur.nextAttemptAtMs,
          claimedUntilMs: fresh ? null : cur.claimedUntilMs,
          lastError: fresh ? null : cur.lastError,
          result: fresh ? null : cur.result,
          updatedAtMs: nowMs,
          failedAlertKey: cur?.failedAlertKey ?? null,
        });
        n++;
      }
    }
    return n;
  }

  async backlog(): Promise<{ readonly pending: number; readonly failed: number }> {
    const rows = [...this.dispatch.values()];
    return { pending: rows.filter((r) => r.state === 'PENDING').length, failed: rows.filter((r) => r.state === 'FAILED').length };
  }
}
