// SCR-047 ⑤ 일괄 환불 진행률: 온세일 미룸, 결제사 몫마다의 상태와 재개 조건, 일시정지·재개(F-07-15).
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { onsaleDeferralBanner, pauseReasonText, percentOf, resumeBadgeOf, type DetailView, type Progress, type ResumeBadge } from '../model/live';
import type { CancellationDesk } from '../model/use-cancellation-desk';
import { JobControls } from './JobControls';

const RESUME_BADGE_CLASS: Record<ResumeBadge['tone'], string> = { warn: 'badge-warning', muted: 'badge', ok: 'badge-success' };

export interface ProgressPanelProps {
  detail: DetailView;
  role: ConsoleRole;
  desk: CancellationDesk;
}

export function ProgressPanel({ detail, role, desk }: ProgressPanelProps) {
  const { progress } = detail;
  const percent = percentOf(progress);
  return (
    <section className="widget" aria-labelledby="h-progress">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-progress">
          ⑤ 진행률
        </h2>
        <span className="badge badge-primary">{percent}%</span>
      </div>
      <div className="widget-body" style={{ gap: 12 }}>
        {progress ? (
          <>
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
            <JobControls requestId={detail.requestId} role={role} desk={desk} />
          </>
        ) : (
          <p className="t-sm muted">확정 뒤에 진행률이 보입니다. 판정 전에는 미리보기만 있습니다.</p>
        )}
      </div>
    </section>
  );
}

function ProgressBlock({ progress, percent }: { progress: Progress; percent: number }) {
  // 계좌 대기·실패도 끝난 항목이다. 퍼센트에는 실제 환급만 센다
  const complete = progress.total === progress.done + progress.failed + progress.accountPending;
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
      <div className="row wrap" style={{ gap: 8 }}>
        <span className="badge badge-warning">계좌 대기 {progress.accountPending.toLocaleString('ko-KR')}건</span>
        {complete ? <span className="badge badge-success">모든 항목이 끝났습니다</span> : null}
      </div>
      <p className="hint">완료는 실제 환급(REFUNDED)만 셉니다. 계좌 대기·실패는 따로 세고, 완료는 done+failed+accountPending이 total일 때입니다.</p>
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
                    <td>{p.pg}</td>
                    <td>{p.state === 'PAUSED' ? `일시정지 · ${pauseReasonText(p.pauseReason)}` : p.state}</td>
                    <td>
                      <span className={`badge ${RESUME_BADGE_CLASS[badge.tone]}`}>
                        {badge.text}
                      </span>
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
