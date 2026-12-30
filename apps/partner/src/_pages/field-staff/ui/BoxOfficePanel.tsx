// [매표소] 하위 탭: 매표소 판매를 켜고 끄는 칸과 지금까지의 판매(ADR-0648). 미리보기와 실제 경로가 함께 그린다.
import type { ReactNode } from 'react';
import type { PartnerBoxOffice } from '@peaket/api-client/model';
import { StatTile } from '@peaket/ds/StatTile';
import { formatWon } from '@/entities/production';
import { BOX_OFFICE_ABOUT, BOX_OFFICE_VIEW } from '../model/box-office';

export interface BoxOfficePanelProps {
  value: PartnerBoxOffice;
  /** 켜고 끌 수 없는 까닭(실무자이거나 이미 매표소를 열었다). 바꿀 수 있으면 null이다 */
  lockText: string | null;
  isSending?: boolean;
  onToggle?: (enabled: boolean) => void;
  refreshButton?: ReactNode;
  /** 판매 기록 내려받기 */
  salesDownload?: ReactNode;
  /** 읽기와 쓰기의 결과 알림 */
  children?: ReactNode;
}

const seats = (count: number): string => `${count.toLocaleString('ko-KR')}석`;

export function BoxOfficePanel({ value, lockText, isSending = false, onToggle, refreshButton, salesDownload, children }: BoxOfficePanelProps) {
  const view = BOX_OFFICE_VIEW[value.status];
  return (
    <section className="card col gap-4 p-4 md:p-6" aria-labelledby="bx-h">
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <h3 className="t-md fw-b" id="bx-h">
            매표소 판매
          </h3>
          <span className={view.badge}>{view.label}</span>
        </div>
        {refreshButton}
      </div>
      <p className="t-sm muted">{BOX_OFFICE_ABOUT}</p>
      {children}
      <div className="col" style={{ gap: 6 }}>
        <label className="row" style={{ gap: 10 }}>
          <input
            className="sw"
            type="checkbox"
            role="switch"
            checked={value.enabled}
            disabled={lockText !== null || isSending}
            aria-describedby={lockText === null ? 'bx-next' : 'bx-lock bx-next'}
            onChange={(e) => onToggle?.(e.target.checked)}
          />
          <span className="fw-b">이 회차에서 매표소 판매</span>
        </label>
        {lockText === null ? null : (
          <span className="row t-xs tx-warning" id="bx-lock" style={{ gap: 4 }}>
            <i className="ic ic-lock ic-14" aria-hidden="true" />
            {lockText}
          </span>
        )}
        <span className="t-sm muted" id="bx-next">
          {view.next}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatTile label="팔린 좌석" value={seats(value.soldCount)} meta="취소한 좌석은 뺐습니다" />
        <StatTile label="팔린 금액" value={formatWon(value.soldAmount)} meta="돌려준 금액은 뺐습니다" />
        <StatTile label="취소한 좌석" value={seats(value.canceledCount)} />
      </div>
      {salesDownload}
    </section>
  );
}
