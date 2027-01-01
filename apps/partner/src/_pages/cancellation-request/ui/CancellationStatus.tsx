// SCR-044 고른 회차의 가장 최근 요청 하나의 상태: 단계, 요청 내용, 환불 진행률, 연기 환급 신청, 배상 합계(d5 §6.12, transfer-refund §5).
// 파트너 응답에 없는 미리보기·결제사별 몫·판정자·내부 판정 사유는 그리지 않는다.
import { ProgressBar } from '@peaket/ds/ProgressBar';
import type { PartnerEventCancellationStatus } from '@/shared/api/partner-live';
import { kstText, statusView, type PartnerFaultOpinion, type StatusView } from '../model/live';

const won = (n: number) => `₩${new Intl.NumberFormat('ko-KR').format(n)}`;

const TONE_BADGE: Record<StatusView['tone'], string> = { danger: 'badge-danger', warning: 'badge-warning', success: 'badge-success', primary: 'badge-primary' };

export interface CancellationStatusProps {
  status: PartnerEventCancellationStatus;
  /** 그 회차의 시작 시각(ISO) */
  startsAt?: string;
}

export function CancellationStatus({ status, startsAt }: CancellationStatusProps) {
  const sv = statusView(status);
  const isConfirmed = status.status === 'APPROVED' || status.status === 'RUNNING' || status.status === 'COMPLETED';
  const isRejected = status.status === 'REJECTED';
  return (
    <section className="card col gap-4 p-4 md:gap-[18px] md:p-6" aria-labelledby="cx-status-h">
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-start md:justify-between">
        <div className="col" style={{ gap: 2 }}>
          <h3 className="t-md fw-b" id="cx-status-h">
            {startsAt ? kstText(startsAt) : status.eventId} 회차 · {status.kind === 'CANCEL' ? '취소' : '연기'} 요청
          </h3>
          <span className="t-xs muted">
            요청 {kstText(status.requestedAt)} · 파트너 관리자
          </span>
        </div>
        <div className="row wrap" style={{ gap: 8 }} role="status">
          <span className={`badge badge-lg ${TONE_BADGE[sv.tone]}`}>{sv.label}</span>
          {sv.dueText ? <span className="badge badge-lg">{sv.dueText}</span> : null}
        </div>
      </div>

      <ol className="timeline" aria-label="요청 진행 단계">
        <Step dot="ok" title="요청 접수 · 완료" meta={kstText(status.requestedAt)} />
        {isRejected && !status.fault ? null : <JudgementStep status={status} />}
        {isRejected ? (
          <Step title="반려 · 요청 끝남" meta="확정하지 않고 끝냈습니다. 필요하면 새로 요청할 수 있습니다" />
        ) : (
          <Step
            dot={isConfirmed ? 'ok' : undefined}
            title={isConfirmed ? '확정 · 완료' : '확정 · 대기'}
            meta={status.status === 'PENDING_APPROVAL' ? '판정한 사람 말고 1명이 더 승인해야 확정됩니다' : '확정되면 예매자 전원에게 환불 일정이 안내됩니다'}
          />
        )}
      </ol>

      {status.rejectionReason ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">
            <span className="banner-title">반려 사유</span>
            {status.rejectionReason}
          </div>
        </div>
      ) : null}

      <dl className="t-sm grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2 md:grid-cols-[120px_minmax(0,1fr)] md:gap-x-4">
        <dt className="muted">요청 종류</dt>
        <dd>
          {status.kind === 'CANCEL' ? '취소' : '연기'}
          {status.newStartsAt ? ` · 바뀐 일시 ${kstText(status.newStartsAt)}` : ''}
        </dd>
        <dt className="muted">사유</dt>
        <dd>{status.reason ?? '—'}</dd>
        <dt className="muted">증빙 참조</dt>
        <dd>{status.evidenceRef ?? '—'}</dd>
        <dt className="muted">귀책 의견</dt>
        <dd>{status.faultOpinion ? `${faultLabel(status.faultOpinion)}(참고값)` : '의견 없음'}</dd>
      </dl>

      {status.refundProgress ? (
        <div className="card-flat pad col" style={{ gap: 8 }}>
          <div className="row between wrap" style={{ gap: '4px 8px' }}>
            <span className="t-sm fw-b">환불 진행률</span>
            <span className="t-sm num">
              {status.refundProgress.done}건 완료 / {status.refundProgress.total}건 · {sv.progress?.percent ?? 0}%
            </span>
          </div>
          <ProgressBar value={sv.progress?.percent ?? 0} label="환불 진행률" size="lg" />
          <span className="t-xs muted">실패 {status.refundProgress.failed}건은 PEAKET CS가 따로 처리합니다.</span>
        </div>
      ) : null}

      {status.postponement ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <div className="stat">
            <span className="stat-label">팬 환급 신청</span>
            <span className="stat-value">{status.postponement.refundApplicationCount}건</span>
            <span className="stat-meta">신청 기한 {kstText(status.postponement.refundDeadlineAt)}</span>
          </div>
        </div>
      ) : null}

      {status.compensation ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <div className="stat">
            <span className="stat-label">배상 대상</span>
            <span className="stat-value">{status.compensation.targetCount}명</span>
            <span className="stat-meta">실제 결제 금액의 10%</span>
          </div>
          <div className="stat">
            <span className="stat-label">배상 합계</span>
            <span className="stat-value">{won(status.compensation.totalAmount)}</span>
            <span className="stat-meta">대상 수와 합계만 보입니다</span>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function faultLabel(v: PartnerFaultOpinion): string {
  if (v === 'ORGANIZER') return '주최 측 귀책';
  if (v === 'FORCE_MAJEURE') return '불가항력';
  return '공연 내용 변경';
}

function JudgementStep({ status }: { status: PartnerEventCancellationStatus }) {
  const isJudging = status.status === 'REQUESTED';
  const waitingText = isJudging ? 'PEAKET 운영자가 주최 측 귀책, 불가항력, 공연 내용 변경 중 하나로 판정합니다.' : '판정 결과를 기다리고 있습니다.';
  const meta = status.judgementSummary ? `팬 통지 사유: ${status.judgementSummary}` : waitingText;
  if (status.fault) return <Step dot="ok" title={`판정 · ${faultLabel(status.fault)}`} meta={meta} />;
  if (isJudging) return <Step dot="info" title="귀책 판정 · 진행 중" meta={meta} />;
  return <Step title="귀책 판정 · 대기" meta={meta} />;
}

function Step({ dot, title, meta }: { dot?: 'ok' | 'info'; title: string; meta: string }) {
  return (
    <li className="tl-item">
      <span className={dot ? `tl-dot ${dot}` : 'tl-dot'} aria-hidden="true" />
      <div className="col" style={{ gap: 2 }}>
        <span className="t-sm fw-b">{title}</span>
        <span className="t-xs muted">{meta}</span>
      </div>
    </li>
  );
}
