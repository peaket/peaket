// 유스케이스: 판매 승인 반려(openapi POST /v1/ops/sale-reviews/{productionId}/rejections, 판매 승인 LCH-080).
// 공연 행 잠금 안에서 상태만 REJECTED로 바꾼다. pending_revision은 다음 수정·재요청에 남긴다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger, ProblemError } from '@peaket/platform';
import { saleReviewRejectedEntry } from '../../notify/index.js';
import { OPS_SALE_STORE, type SaleStore } from '../domain/sale-ports.js';
import { notFound } from './problems.js';

@Injectable()
export class RejectSaleReview {
  constructor(
    @Inject(OPS_SALE_STORE) private readonly store: SaleStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  /**
   * 반려를 적용한다. 공연 행을 잠그고 SUBMITTED·REJECTED일 때만 사유를 남긴다(그 밖은 409).
   * REJECTED를 다시 반려해도 결과는 같다(사유만 마지막 값으로 바뀐다). 사유가 바뀔 때만 파트너에게 새로 알린다.
   */
  async run(q: { productionId: string; reason: string }): Promise<{ applied: true }> {
    const tenantId = await this.store.promoterOf(q.productionId);
    if (!tenantId) throw notFound();
    const out = await this.store.withLockedProduction(q.productionId, tenantId, async (tx) => {
      const st = await tx.state();
      if (st.production.saleReview !== 'SUBMITTED' && st.production.saleReview !== 'REJECTED') {
        throw new ProblemError({ type: 'sale-review-not-submitted', status: 409, title: '판매 승인 대기 중인 공연이 아닙니다' });
      }
      const now = new Date(this.clock.now());
      await tx.reject(q.reason, now);
      // 같은 사유로 다시 반려한 것은 새 소식이 아니다. 사유는 자르지 않은 원문으로 견준다
      const isRepeated = st.production.saleReview === 'REJECTED' && st.production.rejectionReason === q.reason;
      if (isRepeated) return;
      await tx.notifyPartner(
        saleReviewRejectedEntry({ promoterId: tenantId, productionId: q.productionId, productionTitle: st.production.title ?? '', reapproval: st.production.saleApprovedAt !== null, reason: q.reason, decidedAt: now }),
      );
    });
    if (out === 'not-found') throw notFound();
    this.logger?.info({ event: 'sale_review_rejected', productionId: q.productionId }, '판매 승인을 반려했다');
    return { applied: true };
  }
}
