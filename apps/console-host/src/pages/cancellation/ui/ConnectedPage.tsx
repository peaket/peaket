'use client';
// SCR-047 실제 경로: ops-svc 회차 취소 요청에 연결한 화면(BAT-421).
// 왼쪽은 요청 목록, 오른쪽은 고른 요청의 작업대다: ① 요청 ② 판정(귀책·내부 사유·팬 통지 사유) ③ 미리보기 ④ 2인 확정(admin 재인증) ⑤ 진행률.
// viewer·CS는 읽기만 한다. 이 파일은 목록·알림·작업대를 잇기만 하고, 요청 하나의 처리는 CancellationWorkspace와 그 패널들이 갖는다.
import { Link, useParams, useSearchParams } from 'react-router';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { useChosenRole } from '@/features/preview-host';
import { opsApiAvailable } from '@/shared/api';
import { useLayout } from '@/shared/lib/layout';
import { REQUEST_TABS } from '../model/cancellation-queries';
import { useCancellationDesk } from '../model/use-cancellation-desk';
import { useCancellationRead } from '../model/use-cancellation-read';
import { CancellationWorkspace } from './CancellationWorkspace';
import { NoticeBanner } from './NoticeBanner';
import { RequestList } from './RequestList';

const TITLE = '회차 취소 판정·일괄 환불';

export function ConnectedPage() {
  const chosen = useChosenRole();
  const role: ConsoleRole = chosen ?? 'commander';
  const canWrite = role === 'operator' || role === 'commander';
  const isPhone = useLayout() === 'phone';
  const { requestId = '' } = useParams<{ requestId: string }>();
  const [sp] = useSearchParams();
  const tab = REQUEST_TABS.find((t) => t.tab === sp.get('tab'))?.tab ?? 'active';
  const canRead = opsApiAvailable();
  const read = useCancellationRead({ requestId, tab, canRead, isListBeside: !isPhone });
  const desk = useCancellationDesk(requestId, read);
  const { detail } = read;

  if (!canRead) {
    return (
      <section className="widget" role="alert">
        <div className="widget-body">
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm muted">관제 서버 주소가 설정되지 않아 회차 취소 요청을 불러올 수 없습니다.</p>
        </div>
      </section>
    );
  }

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="col" style={{ gap: 4 }}>
          <h1>{TITLE}</h1>
          <p className="t-sm muted">
            commander가 귀책을 판정하면 대상과 금액의 미리보기가 만들어집니다. 판정한 분이 아닌 operator·commander가 확정하면 팬에게 알리고 환불을 시작합니다.
          </p>
        </div>
        <button className="btn btn-outline" type="button" onClick={() => void desk.refresh()} disabled={desk.busy !== null || read.isFetching}>
          <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
        </button>
      </div>

      {desk.notice ? <NoticeBanner notice={desk.notice} onClose={() => desk.setNotice(null)} /> : null}
      {!canWrite ? (
        <div className="banner banner-info" role="status">
          <div className="banner-body">
            <span className="banner-title">읽기 전용</span>
            {role === 'viewer' ? 'viewer' : 'CS 담당'}는 이 화면을 읽기만 합니다. 판정과 확정은 commander·operator가 합니다.
          </div>
        </div>
      ) : null}

      <div className="cs-cancel-desk" data-cs-two-col>
        {read.isListShown ? (
          <RequestList tab={tab} rows={read.rows} isLoading={read.isListLoading} errorText={read.listError?.text ?? null} onRetry={() => void read.refetchList()} selectedId={requestId} />
        ) : null}
        <div className="col" style={{ gap: 16, minWidth: 0 }}>
          {!read.isListShown ? (
            <Link className="btn btn-ghost btn-sm" to={`/cancellations${tab === 'active' ? '' : `?tab=${tab}`}`} style={{ alignSelf: 'flex-start' }}>
              <i className="ic ic-chevron-left" aria-hidden="true" /> 요청 목록으로
            </Link>
          ) : null}
          {read.isDetailLoading ? (
            <p className="t-sm muted" role="status">
              불러오는 중…
            </p>
          ) : null}
          {read.isMissing ? (
            <div className="banner banner-warning" role="alert">
              <div className="banner-body">요청을 찾을 수 없습니다. 목록에서 골라 주세요</div>
            </div>
          ) : null}
          {read.detailError && !read.isMissing ? (
            <section className="widget">
              <div className="widget-body" style={{ alignItems: 'flex-start' }}>
                <p className="t-sm" role="alert">
                  요청을 읽지 못했습니다. {read.detailError.text}
                </p>
                <button className="btn btn-outline" type="button" onClick={() => void read.refetchDetail()}>
                  다시 시도
                </button>
              </div>
            </section>
          ) : null}
          {requestId === '' && !isPhone ? (
            <section className="widget" aria-label="요청 상세">
              <p className="state t-sm muted">왼쪽에서 요청을 고르세요. 판정·미리보기·확정·환불 진행률이 여기에 보입니다.</p>
            </section>
          ) : null}
          {detail ? <CancellationWorkspace key={requestId} detail={detail} status={read.status} role={role} canWrite={canWrite} desk={desk} /> : null}
        </div>
      </div>
    </div>
  );
}
