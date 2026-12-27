'use client';
// SCR-021 등록 정보의 저장 결과. 이어서 할 일(로그인·다시 불러오기·다시 저장)은 이 안내의 단추로만 한다.
import { routes } from '@/shared/config/routes';
import type { EditNotice } from '../../model/use-edit-form';

export interface EditSaveNoticeProps {
  productionId: string;
  notice: EditNotice;
  isBusy: boolean;
  /** 적던 값을 버리고 서버 값으로 다시 연다 */
  onReload: () => void;
  onRetry: () => void;
}

const TITLE: Record<EditNotice['tone'], string> = { ok: '저장했습니다', bad: '저장하지 못했습니다', lost: '저장됐는지 확인하지 못했습니다' };

export function EditSaveNotice({ productionId, notice, isBusy, onReload, onRetry }: EditSaveNoticeProps) {
  return (
    <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'}`} role={notice.tone === 'ok' ? 'status' : 'alert'} style={{ marginBottom: 16 }}>
      <i className={notice.tone === 'ok' ? 'ic ic-check-circle' : 'ic ic-alert-circle'} aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">{TITLE[notice.tone]}</span>
        {notice.text}
        {notice.traceId ? <span className="t-xs muted"> · 문의 번호 {notice.traceId}</span> : null}
        {notice.login || notice.reload || notice.retry ? (
          <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
            {notice.login ? (
              <a className="btn btn-primary btn-sm" href={`/login?next=${encodeURIComponent(routes.eventTab(productionId, 'edit'))}`}>
                로그인하기
              </a>
            ) : null}
            {notice.reload ? (
              <button className="btn btn-outline btn-sm" type="button" onClick={onReload} disabled={isBusy}>
                다시 불러오기
              </button>
            ) : null}
            {notice.retry ? (
              <button className="btn btn-outline btn-sm" type="button" onClick={onRetry} disabled={isBusy}>
                다시 저장
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
