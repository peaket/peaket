'use client';
// SCR-047 실제 경로: ops-svc 회차 취소 요청에 연결한 화면(BAT-421).
// ① 파트너 요청 ② 판정(귀책·내부 사유·팬 통지 사유) ③ 미리보기(dryRun 해석) ④ 2인 확정(admin 재인증) ⑤ 진행률(accountPending 따로).
// viewer·CS는 읽기만 한다. 이 파일은 요청 고르기·알림·작업대를 잇기만 하고, 요청 하나의 처리는 CancellationWorkspace와 그 패널들이 갖는다.
import { useNavigate, useParams } from 'react-router';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { useChosenRole } from '@/features/preview-host';
import { opsApiAvailable } from '@/shared/api';
import { useCancellationDesk } from '../model/use-cancellation-desk';
import { useCancellationRead } from '../model/use-cancellation-read';
import { CancellationWorkspace } from './CancellationWorkspace';
import { RequestPicker } from './RequestPicker';

const TITLE = '회차 취소 판정·일괄 환불';

export function ConnectedPage() {
  const chosen = useChosenRole();
  const role: ConsoleRole = chosen ?? 'commander';
  const canWrite = role === 'operator' || role === 'commander';
  const { requestId = '' } = useParams<{ requestId: string }>();
  const navigate = useNavigate();
  const canRead = opsApiAvailable();
  const read = useCancellationRead(requestId, canRead);
  const desk = useCancellationDesk(requestId, read);
  const { detail, isPicking, rows, loadError } = read;
  const { notice } = desk;

  if (!canRead) {
    return (
      <section className="widget" role="alert">
        <h1 className="t-xl">{TITLE}</h1>
        <p className="t-sm muted">관제 API 주소가 설정되지 않아 회차 취소 요청을 부를 수 없습니다. 빌드의 `PEAKET_OPS_API_ORIGIN`을 확인해 주세요.</p>
      </section>
    );
  }

  return (
    <>
      <div className="row between" style={{ alignItems: 'flex-end', gap: 16 }}>
        <div className="col" style={{ gap: 4 }}>
          <h1 className="t-xl">{TITLE}</h1>
          <p className="t-sm muted">
            파트너 요청을 읽고 commander가 귀책을 판정하면 미리보기가 만들어집니다. 판정한 분이 아닌 operator·commander가 admin 재인증 뒤 확정합니다(2인).
          </p>
        </div>
        <button className="btn btn-outline" type="button" onClick={() => void desk.refresh()} disabled={desk.busy !== null || read.isFetching}>
          <i className="ic ic-refresh" aria-hidden="true" /> 새로 고침
        </button>
      </div>

      {notice ? (
        <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-warning'}`} role={notice.tone === 'ok' ? 'status' : 'alert'}>
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}
      {!canWrite ? (
        <div className="banner banner-info" role="status">
          <div className="banner-body">
            <span className="banner-title">읽기 전용</span>
            {role === 'viewer' ? 'viewer' : 'CS 담당'}는 이 화면을 읽기만 합니다. 판정과 확정은 commander·operator가 합니다.
          </div>
        </div>
      ) : null}

      {read.isPending ? <p className="t-sm muted">불러오는 중…</p> : null}
      {loadError ? (
        <section className="widget" role="alert">
          <div className="widget-body">
            <p className="t-sm">{loadError.text}</p>
            <button className="btn btn-outline" type="button" onClick={() => (isPicking ? void read.refetchList() : navigate('/cancellations'))}>
              요청 목록 보기
            </button>
          </div>
        </section>
      ) : null}

      {isPicking && rows ? <RequestPicker rows={rows} isMissing={requestId !== ''} /> : null}
      {!isPicking && detail ? <CancellationWorkspace key={requestId} detail={detail} status={read.status} role={role} canWrite={canWrite} desk={desk} /> : null}
    </>
  );
}
