'use client';
// SCR-037 [매표소] 탭의 실제 경로(ADR-0648). 회차의 매표소 판매를 읽고, 켜기·끄기는 use-box-office-switch가 한다.
// - GET·PUT /v1/partner/events/{eventId}/box-office. 켜고 끄는 것은 파트너 관리자만 하고 실무자는 보기만 한다.
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ADMIN_ONLY_REASON } from '@/entities/partner-user';
import { isNotFound, problemMessage } from '@/shared/api/problem';
import { boxOfficeQuery } from '@/shared/api/queries/events';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { openedLockText } from '../model/box-office';
import { useBoxOfficeSwitch } from '../model/use-box-office-switch';
import { BoxOfficePanel } from './BoxOfficePanel';
import { BoxOfficeSalesDownload } from './BoxOfficeSalesDownload';

export interface LiveBoxOfficePanelProps {
  eventId: string;
  /** 확인 창에 적을 회차 '2026.10.25(일) 18:00 KST' */
  roundText: string;
}

export function LiveBoxOfficePanel({ eventId, roundText }: LiveBoxOfficePanelProps) {
  const box = useQuery(boxOfficeQuery(eventId));
  const boxSwitch = useBoxOfficeSwitch(eventId);
  const { notice } = boxSwitch;

  if (box.isPending) {
    return (
      <p className="t-sm muted" role="status" aria-live="polite">
        매표소 판매를 불러오는 중입니다…
      </p>
    );
  }

  const refreshButton = (label: string) => (
    <button className="btn btn-outline btn-sm" type="button" onClick={() => void box.refetch()} disabled={box.isFetching || boxSwitch.isSending} aria-busy={box.isFetching}>
      <i className="ic ic-refresh" aria-hidden="true" /> {label}
    </button>
  );

  if (box.data === undefined) return <BoxOfficeFailure error={box.error} retryButton={refreshButton('다시 시도')} />;

  return (
    <>
      <BoxOfficePanel
        value={box.data}
        lockText={openedLockText(box.data.status) ?? (boxSwitch.isMember ? ADMIN_ONLY_REASON : null)}
        isSending={boxSwitch.isSending}
        onToggle={boxSwitch.toggle}
        refreshButton={refreshButton('새로 고침')}
        salesDownload={box.data.soldCount + box.data.canceledCount > 0 ? <BoxOfficeSalesDownload eventId={eventId} /> : null}
      >
        {box.isError ? (
          <p className="t-sm" role="alert">
            {problemMessage(box.error, '지금 값을 불러오지 못했습니다.')} 아래는 앞서 불러온 값입니다.
          </p>
        ) : null}
        {notice ? (
          <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'}`} role={notice.tone === 'ok' ? 'status' : 'alert'}>
            <div className="banner-body">{notice.text}</div>
          </div>
        ) : null}
      </BoxOfficePanel>
      {boxSwitch.isAsking ? (
        <ConfirmDialog title="매표소 판매를 켭니다" confirmLabel="매표소 판매 켜기" isBusy={boxSwitch.isSending} onConfirm={boxSwitch.confirm} onCancel={boxSwitch.cancel}>
          <p>{roundText} 회차에만 적용합니다. 온라인 판매는 그대로 이어지고, 끝난 뒤에 남은 좌석을 현장에서 팔 수 있습니다.</p>
          <p>매표소를 열기 전에는 다시 끌 수 있습니다. 현장 책임자가 매표소를 연 뒤에는 끌 수 없습니다.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** 값을 한 번도 받지 못했다 */
function BoxOfficeFailure({ error, retryButton }: { error: unknown; retryButton: ReactNode }) {
  const notFound = isNotFound(error);
  return (
    <section className="card state" role="alert">
      <h3 className="t-md fw-b">{notFound ? '회차를 찾을 수 없습니다' : '매표소 판매를 불러오지 못했습니다'}</h3>
      <p className="t-sm muted">{notFound ? '없는 회차이거나 다른 파트너의 회차입니다.' : problemMessage(error, '잠시 뒤 다시 시도해 주세요.')}</p>
      {retryButton}
    </section>
  );
}
