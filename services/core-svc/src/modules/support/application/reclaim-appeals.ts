// 양도 회수의 예고·소명·결과를 팬에게 잇는다(ADR-0623). 소명 제출은 SupportAppeals가 맡는다.
import { ProblemError } from '@peaket/platform';
import type { ReclaimAppealViews, ReclaimNoticePort, SupportAppealStore } from '../domain/ports.js';
import { reclaimAppealId, reclaimAppealRequestResponse, type ReclaimAppealViewRecord } from '../domain/reclaim-appeal.js';

export interface SupportReclaimsDeps {
  readonly views: ReclaimAppealViews;
  readonly store: Pick<SupportAppealStore, 'get' | 'update'>;
  readonly now: () => number;
}

export class SupportReclaims {
  #notices: ReclaimNoticePort | undefined;
  constructor(private readonly d: SupportReclaimsDeps) {}

  /** 알림 모듈은 늦게 붙인다(support가 notify를 의존하지 않게) */
  attachNotices(notices: ReclaimNoticePort): void {
    this.#notices = notices;
  }

  /** ops-svc가 보낸 새 상태. 같은 값을 다시 받아도 결과가 같다. 하나라도 실패하면 던져 ops-svc가 다시 보낸다 */
  async apply(v: ReclaimAppealViewRecord): Promise<void> {
    await this.#notices?.apply(v);
    if (v.outcome) await this.#decide(v.approvalId, v.outcome);
    await this.d.views.set(v);
  }

  async list(accountId: string): Promise<{ items: Record<string, unknown>[]; nextCursor: null }> {
    try {
      const items = [...(await this.d.views.list(accountId))].sort((a, b) => b.dueAtMs - a.dueAtMs);
      return { items: items.map(reclaimAppealRequestResponse), nextCursor: null };
    } catch {
      throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '지금은 처리할 수 없습니다' });
    }
  }

  /** 승인 화면이 읽는 소명 글. 닫힌(대상 아님·기한 경과) 소명은 없는 것과 같다 */
  async appeal(approvalId: string): Promise<{ body: string; submittedAtMs: number } | null> {
    const a = await this.d.store.get(reclaimAppealId(approvalId));
    return a && a.status !== 'INVALID' ? { body: a.body, submittedAtMs: a.submittedAtMs } : null;
  }

  async #decide(approvalId: string, outcome: NonNullable<ReclaimAppealViewRecord['outcome']>): Promise<void> {
    const a = await this.d.store.get(reclaimAppealId(approvalId));
    if (a?.status === 'SUBMITTED') await this.d.store.update({ ...a, status: 'DECIDED', result: outcome, decidedAtMs: this.d.now() });
  }
}
