// SCR-047 ⑤ 일괄 환불 진행률: 스스로 멈춘 몫, 온세일 미룸, 결제사 몫마다의 상태와 재개 조건, 일시정지·재개(F-07-15).
import { Link } from 'react-router';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { countOf, pgLabel, shareStateLabel } from '../model/labels';
import { isAutoPaused, isJobFinished, onsaleDeferralBanner, pauseReasonText, percentOf, resumeBadgeOf, type DetailView, type Progress, type ProgressPerPg, type ResumeBadge } from '../model/live';
import type { CancellationDesk } from '../model/use-cancellation-desk';
import { ApproveAction } from './ApproveAction';
import { JobControls } from './JobControls';

const RESUME_BADGE_CLASS: Record<ResumeBadge['tone'], string> = { warn: 'badge-warning', muted: 'badge', ok: 'badge-success' };

export interface ProgressPanelProps {
  detail: DetailView;
  role: ConsoleRole;
  canWrite: boolean;
  isJudge: boolean;
  isPhone: boolean;
  desk: CancellationDesk;
}

export function ProgressPanel({ detail, role, canWrite, isJudge, isPhone, desk }: ProgressPanelProps) {
  const { progress } = detail;
  const percent = percentOf(progress);
  return (
    <section className="widget" aria-labelledby="h-progress">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-progress">
          ⑤ 환불 진행률
        </h2>
        {progress ? <span className="badge badge-primary">{percent}%</span> : null}
      </div>
      <div className="widget-body" style={{ gap: 12 }}>
        {progress ? (
          <>
            <AutoPauseBanner shares={progress.perPg} />
            {/* 온세일 미룸(d5 §7.8 '온세일 미룸' 행, R-T53 ⑬): 서버가 지금 미루는 중이라고 준 때만, 모든 관제 역할에게 보인다. 문구는 모델 한 곳에 있다 */}
            {progress.onsaleDeferral ? (
              <div className="banner banner-warning" role="status">
                <div className="banner-body">
                  <span className="banner-title">{onsaleDeferralBanner(progress.onsaleDeferral).title}</span>
                  {onsaleDeferralBanner(progress.onsaleDeferral).detail}
                </div>
              </div>
            ) : null}
            <ProgressBlock progress={progress} percent={percent} />
          </>
        ) : (
          <UnreadProgress detail={detail} canReapprove={canWrite && !isJudge && detail.status === 'RUNNING'} desk={desk} />
        )}
        {isJobFinished(detail) ? <FinishedNote failed={progress?.failed ?? 0} role={role} /> : null}
        {detail.status === 'REFUND_WINDOW' ? <p className="hint">신청 기한까지 환급을 신청한 주문만 돌려줍니다. 멈추거나 다시 열 일괄 작업은 없습니다.</p> : null}
        {isJobFinished(detail) || detail.status === 'REFUND_WINDOW' ? null : <JobControls requestId={detail.requestId} role={role} isPhone={isPhone} shares={progress?.perPg ?? []} desk={desk} />}
      </div>
    </section>
  );
}

function AutoPauseBanner({ shares }: { shares: readonly ProgressPerPg[] }) {
  const stopped = shares.filter(isAutoPaused);
  if (stopped.length === 0) return null;
  // 거절이 많으면 결제사와 상관없이 작업 전체가 멈춘다(transfer-refund §5)
  const isWholeJob = stopped.some((s) => s.pauseReason === 'AUTO_REJECT_RATE');
  const othersRun = shares.some((s) => s.state !== 'PAUSED');
  return (
    <div className="banner banner-danger" role="alert">
      <div className="banner-body col" style={{ gap: 4 }}>
        {isWholeJob ? <span className="banner-title">취소 거절이 많아 작업 전체를 멈췄습니다. 금액과 대상을 확인하세요</span> : null}
        {stopped.map((s) => {
          const badge = resumeBadgeOf(s.resume);
          return (
            <span key={s.pg}>
              {isWholeJob ? null : (
                <strong className="banner-title">
                  {pgLabel(s.pg)} 몫이 멈췄습니다: {pauseReasonText(s.pauseReason)}.{othersRun ? ' 다른 결제사 몫은 계속합니다' : ''}
                </strong>
              )}
              {isWholeJob ? `${pgLabel(s.pg)}: ` : ''}
              {badge.line} · {badge.text}
              {s.unknown > 0 ? ` · 결과 모름 ${countOf(s.unknown)}은 재개 때 조회로 먼저 확인합니다` : ''}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function UnreadProgress({ detail, canReapprove, desk }: { detail: DetailView; canReapprove: boolean; desk: CancellationDesk }) {
  return (
    <div className="col" style={{ gap: 8, alignItems: 'flex-start' }}>
      <p className="t-sm" role="status">
        환불 진행률을 읽지 못했습니다. 이미 시작한 환불은 이 화면과 상관없이 이어집니다.
      </p>
      <button className="btn btn-outline btn-sm" type="button" onClick={() => void desk.refresh()} disabled={desk.busy !== null}>
        다시 읽기
      </button>
      {canReapprove ? (
        <>
          <p className="hint">계속 보이지 않으면 확정하던 도중에 끊긴 것일 수 있습니다. 다시 확정하면 이어서 시작하고, 이미 시작한 환불이 있으면 두 번 보내지 않습니다.</p>
          <ApproveAction detail={detail} label="다시 확정" isDisabled={false} desk={desk} />
        </>
      ) : null}
    </div>
  );
}

function FinishedNote({ failed, role }: { failed: number; role: ConsoleRole }) {
  return (
    <div className="banner banner-info" role="status">
      <div className="banner-body">
        <span className="banner-title">{failed > 0 ? `완료했습니다. 실패 ${countOf(failed)}은 CS 처리함에서 처리합니다` : '완료했습니다'}</span>
        작업이 끝나 일시정지·재개할 것이 없습니다.{' '}
        {failed > 0 && role !== 'viewer' ? (
          <Link className="link-more" to="/cs/inbox">
            CS 처리함 열기
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function ProgressBlock({ progress, percent }: { progress: Progress; percent: number }) {
  return (
    <>
      <div className="row between wrap" style={{ gap: '4px 8px' }}>
        <span className="t-sm fw-b">
          완료 {progress.done.toLocaleString('ko-KR')} / {progress.total.toLocaleString('ko-KR')}건 · 실패 {progress.failed.toLocaleString('ko-KR')}건
        </span>
        <span className="t-sm num">{percent}%</span>
      </div>
      <div style={{ height: 10, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden' }} role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="일괄 환불 진행률">
        <div style={{ width: `${percent}%`, height: '100%', background: 'var(--primary)' }} />
      </div>
      {progress.accountPending > 0 ? (
        <span className="badge badge-warning" style={{ alignSelf: 'flex-start' }}>
          계좌 대기 {progress.accountPending.toLocaleString('ko-KR')}건
        </span>
      ) : null}
      <p className="hint">완료는 실제로 돌려준 건만 셉니다. 실패와, 가상계좌라 환불 계좌를 기다리는 건은 따로 셉니다.</p>
      {progress.perPg.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">결제사별 진행률과 멈춤 사유</caption>
            <thead>
              <tr>
                <th scope="col">결제사</th>
                <th scope="col">상태</th>
                <th scope="col">재개 조건</th>
                <th scope="col" className="r">
                  완료
                </th>
                <th scope="col" className="r">
                  실패
                </th>
                <th scope="col" className="r">
                  결과 모름
                </th>
              </tr>
            </thead>
            <tbody>
              {progress.perPg.map((p) => {
                const badge = resumeBadgeOf(p.resume);
                return (
                  <tr key={p.pg}>
                    <td>{pgLabel(p.pg)}</td>
                    <td>
                      {shareStateLabel(p.state)}
                      {p.state === 'PAUSED' ? ` · ${pauseReasonText(p.pauseReason)}` : ''}
                    </td>
                    <td>
                      {p.state === 'PAUSED' ? (
                        <span className="col" style={{ gap: 4, alignItems: 'flex-start' }}>
                          <span className="t-xs">{badge.line}</span>
                          <span className={`badge ${RESUME_BADGE_CLASS[badge.tone]}`}>{badge.text}</span>
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="r">{p.done.toLocaleString('ko-KR')}</td>
                    <td className="r">{p.failed.toLocaleString('ko-KR')}</td>
                    <td className="r">{p.unknown.toLocaleString('ko-KR')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
