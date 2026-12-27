// 양도 회수의 예고·소명·결과(ADR-0623, transfer-refund §7.1 '소명이 들어오는 길', POL-038 ③).
// 승인 업무의 상태가 원본이다. 받은 사람에게 닿지 못한 예고와 결과는 5분 작업(sweep)이 다시 보낸다.
// 예고가 닿기 전에는 소명 기한이 흐르지 않고, 그동안은 승인할 수 없다.
import { ProblemError, type Clock, type PlatformLogger } from '@peaket/platform';
import type { AuditChain } from '../../audit/audit.js';
import type { OpsActor } from '../../payouts/index.js';
import { reclaimOutcomeOf, type ApprovalLifecycleRecord, type ReclaimAppealBrief, type ReclaimNotice } from '../domain/approval-lifecycle.js';
import type { ApprovalLifecycleStore, ReclaimAppealCases, ReclaimNoticeSender } from '../domain/lifecycle-ports.js';

/** 알린 때부터 소명할 수 있는 시간(POL-038 ③의 1일 이상) */
export const RECLAIM_APPEAL_WINDOW_MS = 86_400_000;
const SWEEP_LIMIT = 500;
/** 소명 글을 읽는 역할: 요청한 cs_lead와 승인하는 commander */
const BODY_ROLES: ReadonlySet<string> = new Set(['cs_lead', 'commander']);

export interface ReclaimAppealsDeps {
  readonly store: ApprovalLifecycleStore;
  readonly sender: ReclaimNoticeSender;
  readonly cases?: ReclaimAppealCases;
  readonly clock: Clock;
  readonly audit?: AuditChain;
  readonly log?: Pick<PlatformLogger, 'warn'>;
}

export type ReclaimAppealReceipt = { result: 'SUBMITTED' | 'EXPIRED' | 'INVALID' };
type ReclaimRecord = ApprovalLifecycleRecord & { reclaim: ReclaimNotice };

const hasReclaim = (r: ApprovalLifecycleRecord | undefined): r is ReclaimRecord => r?.kind === 'TRANSFER_RECLAIM' && r.reclaim !== undefined;
const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });

/** 소명 기한. 입장이 먼저 시작되면 그때 끝난다 */
const appealDueMs = (appealNotBefore: number, entryStartsAt: Date | null): number => Math.min(appealNotBefore, entryStartsAt?.getTime() ?? Number.POSITIVE_INFINITY);

export class ReclaimAppeals {
  constructor(private readonly d: ReclaimAppealsDeps) {}

  /** 지금 상태를 받은 사람에게 알린다. 실패해도 승인 업무는 그대로이고 5분 작업이 다시 보낸다 */
  async sync(approvalId: string): Promise<void> {
    try {
      const r = await this.d.store.find(approvalId);
      if (hasReclaim(r)) await this.#send(r);
    } catch (err) {
      this.#failed(approvalId, err);
    }
  }

  /** 닿지 않은 예고·결과를 다시 보내고, 열린 예고의 화면용 사본을 새로 고친다. 보내지 못한 수를 돌려준다 */
  async sweep(): Promise<number> {
    let failed = 0;
    for (const r of await this.d.store.openReclaimNotices(SWEEP_LIMIT)) {
      if (!hasReclaim(r)) continue;
      try {
        await this.#send(r);
      } catch (err) {
        failed += 1;
        this.#failed(r.approvalId, err);
      }
    }
    return failed;
  }

  /** core-svc가 넘긴 소명을 승인 업무에 잇는다. 남의 표와 없는 업무는 같은 404다 */
  async receive(approvalId: string, i: { appealId: string; accountId: string; submittedAt: string }): Promise<ReclaimAppealReceipt> {
    const r = await this.d.store.find(approvalId);
    if (!hasReclaim(r) || r.expectedHolderAccountId !== i.accountId) throw notFound();
    const submittedAtMs = Date.parse(i.submittedAt);
    if (!Number.isFinite(submittedAtMs)) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });

    const isReplay = r.reclaim.appealId === i.appealId;
    if (!isReplay) {
      if (r.reclaim.appealId !== null) throw new ProblemError({ type: 'appeal-state-invalid', status: 409, title: '지금 상태에서는 소명을 낼 수 없습니다' });
      if (r.status !== 'PENDING_APPROVAL' && r.status !== 'ESCALATED') return { result: 'INVALID' };
      if (submittedAtMs >= appealDueMs(r.appealNotBefore?.getTime() ?? 0, r.entryStartsAt)) return { result: 'EXPIRED' };
    }
    if (!(await this.d.store.attachReclaimAppeal({ approvalId, appealId: i.appealId, submittedAt: new Date(submittedAtMs) }))) return { result: 'INVALID' };
    // 건을 열지 못하면 던진다. 팬 화면이 같은 소명 ID로 다시 보내 이어 연다
    if (!reclaimOutcomeOf(r)) await this.d.cases?.open({ appealId: i.appealId, accountId: i.accountId, submittedAtMs, dueAtMs: r.dueAt.getTime(), nowMs: this.d.clock.now() });
    return { result: 'SUBMITTED' };
  }

  /** 승인 상세의 '받은 분 소명'. 글은 요청·승인 역할에게만 주고, 읽은 사람을 감사 기록에 남긴다 */
  async brief(approvalId: string, brief: ReclaimAppealBrief, actor: OpsActor): Promise<ReclaimAppealBrief> {
    if (brief.submittedAt === null || !BODY_ROLES.has(actor.role)) return brief;
    let body: string | null;
    try {
      body = (await this.d.sender.appeal(approvalId))?.body ?? null;
    } catch (err) {
      this.d.log?.warn({ event: 'reclaim-appeal-read-failed', approvalId, err }, '받은 사람의 소명 글을 읽지 못했다');
      return { ...brief, bodyUnavailable: true };
    }
    if (body === null) return { ...brief, bodyUnavailable: true };
    await this.d.audit?.append({ recordType: 'RECLAIM_APPEAL_VIEWED', recordId: approvalId, payload: { actorRef: actor.accountId, role: actor.role }, nowMs: this.d.clock.now() });
    return { ...brief, body };
  }

  async #send(r: ReclaimRecord): Promise<void> {
    const outcome = reclaimOutcomeOf(r);
    const { state, appealId } = r.reclaim;
    if (outcome) {
      if (appealId) await this.d.cases?.close({ appealId, outcome, nowMs: this.d.clock.now() });
      // 예고를 보내기 시작한 적이 없으면 받은 사람은 이 일을 모른다. 결과도 알리지 않는다
      if (state !== 'NONE') await this.#set(r, r.appealNotBefore?.getTime() ?? 0, outcome);
      await this.d.store.finishReclaimNotice(r.approvalId, 'CLOSED');
      return;
    }
    if (state === 'OPEN') {
      await this.#set(r, r.appealNotBefore?.getTime() ?? 0, null);
      return;
    }
    // 기한을 먼저 저장한 뒤 보낸다. 보내고 멈춰도 알린 기한보다 일찍 승인되지 않는다
    const appealNotBefore = Math.max(r.appealNotBefore?.getTime() ?? 0, this.d.clock.now() + RECLAIM_APPEAL_WINDOW_MS);
    if (!(await this.d.store.startReclaimNotice(r.approvalId, new Date(appealNotBefore)))) return;
    await this.#set(r, appealNotBefore, null);
    await this.d.store.finishReclaimNotice(r.approvalId, 'OPEN');
  }

  async #set(r: ReclaimRecord, appealNotBefore: number, outcome: ReturnType<typeof reclaimOutcomeOf>): Promise<void> {
    if (!r.expectedHolderAccountId) return;
    await this.d.sender.set({
      approvalId: r.approvalId,
      accountId: r.expectedHolderAccountId,
      eventId: r.reclaim.eventId,
      ticketId: r.targetRef,
      seatLabel: r.reclaim.seatLabel,
      dueAtMs: appealDueMs(appealNotBefore, r.entryStartsAt),
      outcome,
    });
  }

  #failed(approvalId: string, err: unknown): void {
    this.d.log?.warn({ event: 'reclaim-notice-failed', approvalId, err }, '양도 회수 예고나 결과를 보내지 못했다(5분 작업이 다시 보낸다)');
  }
}
