// 입장 확정 전 1인 한도 확인(purchase-svc 내부 gRPC). 그 회차 좌석맵 판의 한도와 purchase_quota.used를 읽어
// 이미 한도를 채웠는지만 답한다. 좌석 홀드·판매 확정 검증은 그대로 남아 최종 방어선을 지킨다.
import type { PriorPurchaseCounts } from '../domain/withdrawn-buyer.js';

export interface CheckPurchaseQuotaDeps {
  config(eventId: string): Promise<{ readonly perAccountLimit: number } | undefined>;
  quotaUsed(input: { accountId: string; eventId: string }): Promise<number | undefined>;
  /** 탈퇴한 앞 계정으로 산 수(ADR-0633). 없으면 잇지 않는다 */
  prior?: PriorPurchaseCounts;
}

export type PurchaseQuotaAnswer =
  | { kind: 'OK'; exhausted: boolean; limit: number; used: number }
  | { kind: 'NOT_READY' };

export class CheckPurchaseQuota {
  constructor(private readonly deps: CheckPurchaseQuotaDeps) {}

  async run(i: { accountId: string; eventId: string; pids?: readonly string[] }): Promise<PurchaseQuotaAnswer> {
    const config = await this.deps.config(i.eventId);
    if (!config) return { kind: 'NOT_READY' };
    const [own, prior] = await Promise.all([this.deps.quotaUsed(i), this.deps.prior?.countOf(i.eventId, i.pids ?? [])]);
    const used = (own ?? 0) + (prior ?? 0);
    const limit = config.perAccountLimit;
    return { kind: 'OK', exhausted: used >= limit, limit, used };
  }
}
