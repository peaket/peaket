// 예매 제한 소명과 부정 예매 소명의 글을 ops-svc에 주고, 난 결정을 소명에 적는다(ADR-0625).
import type { AppealDecision, RestrictionNoticePort, SupportAppealStore } from '../domain/ports.js';

export interface AppealRecordsDeps {
  readonly store: Pick<SupportAppealStore, 'get' | 'decide'>;
}

export class AppealRecords {
  #notices: RestrictionNoticePort | undefined;
  constructor(private readonly d: AppealRecordsDeps) {}

  /** 알림 모듈은 늦게 붙인다(support가 notify를 의존하지 않게) */
  attachNotices(notices: RestrictionNoticePort): void {
    this.#notices = notices;
  }

  /** 없는 소명, 닫힌 소명, 보존 기한이 지나 글을 지운 소명은 빠진다 */
  async texts(appealIds: readonly string[]): Promise<{ appealId: string; body: string; submittedAtMs: number }[]> {
    const found = await Promise.all([...new Set(appealIds)].map((id) => this.d.store.get(id)));
    return found.flatMap((a) => (a && a.status !== 'INVALID' && a.body !== '' ? [{ appealId: a.id, body: a.body, submittedAtMs: a.submittedAtMs }] : []));
  }

  /** 결정을 적고 예매 제한 소명이면 팬에게 알린다. 없는 소명이면 false다. 하나라도 실패하면 던져 ops-svc가 다시 보낸다 */
  async recordResult(i: AppealDecision): Promise<boolean> {
    const a = await this.d.store.get(i.appealId);
    if (!a) return false;
    if (a.status !== 'SUBMITTED') return true;
    // 부정 예매 소명의 결과는 부정 예매 사본(SetFraudAppealView)이 알린다. 부정 예매로 걸린 제한에 낸 소명도 그 사건의 이의라 같다
    const isRestrictionResult = a.kind === 'RESTRICTION' && (i.result === 'LIFTED' || i.result === 'KEPT');
    if (isRestrictionResult) await this.#notices?.appealDecided({ appealId: a.id, accountId: a.accountId, restrictionId: a.targetId });
    await this.d.store.decide(i);
    return true;
  }
}
