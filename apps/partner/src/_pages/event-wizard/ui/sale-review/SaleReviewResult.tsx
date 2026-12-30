// SCR-021 5단계의 결과 알림: 요청이나 변경 취소가 됐는지, 안 됐으면 까닭과 고칠 곳.
import type { Ref } from 'react';
import { routes } from '@/shared/config/routes';
import type { SaleReviewNotice } from '../../model/use-sale-review-request';

export interface SaleReviewResultProps {
  productionId: string;
  notice: SaleReviewNotice;
  /** 결과가 나오면 여기로 초점을 옮긴다(use-notice-focus) */
  ref: Ref<HTMLDivElement>;
}

const FIX_LABEL = { edit: '등록 정보 고치기', seatmap: '좌석맵 고치기' } as const;

export function SaleReviewResult({ productionId, notice, ref }: SaleReviewResultProps) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'}`}
      role={notice.tone === 'ok' ? 'status' : 'alert'}
      style={{ marginBottom: 12 }}
    >
      <div className="banner-body">
        {notice.text}
        {notice.fixIn ? (
          <div className="row" style={{ marginTop: 8 }}>
            {/* 등록 정보 화면은 주소 검색 권한이 있는 문서로 새로 연다(ADR-0507 결정 5) */}
            <a className="btn btn-outline btn-sm" href={routes.eventTab(productionId, notice.fixIn)}>
              {FIX_LABEL[notice.fixIn]}
            </a>
          </div>
        ) : null}
      </div>
    </div>
  );
}
