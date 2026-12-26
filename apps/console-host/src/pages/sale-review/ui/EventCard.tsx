// SCR-048 회차 하나: 수요 예측(ADR-0078), 결제사, 규모 고르기와 규모 올리기 단추.
import { Link } from 'react-router';
import { useChosenRole, useHost } from '@/features/preview-host';
import { demandForecastLabel, eventLinks, formatKst, type DemandForecastSummary, type SaleReviewEvent, type ShowScale } from '../model/sale-review';
import type { ApprovalDraft } from '../model/use-approval-draft';

const SCALES: readonly { value: ShowScale; label: string }[] = [
  { value: 'LARGE', label: '대형' },
  { value: 'MEDIUM', label: '중형' },
  { value: 'SMALL', label: '소형' },
];
const PG_LABELS = { TOSS: '토스페이먼츠', PORTONE: '포트원' } as const;

export interface EventCardProps {
  event: SaleReviewEvent;
  /** 읽지 못했으면 null */
  forecast: DemandForecastSummary | null;
  draft: ApprovalDraft;
  isLocked: boolean;
  canRaise: boolean;
  onRaise(): void;
}

export function EventCard({ event: e, forecast, draft, isLocked, canRaise, onRaise }: EventCardProps) {
  const chosen = useChosenRole();
  const { session } = useHost();
  return (
    <div className="card-flat pad col" style={{ gap: 8 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <span className="t-sm">오픈 {formatKst(e.openAt)} · 시작 {formatKst(e.startsAt)}</span>
        <span className="row" style={{ gap: 6 }}>
          {e.status === 'CANCELLED' ? <span className="badge badge-danger">취소</span> : null}
          {forecast?.raiseSuggested ? <span className="badge badge-warning">규모 올리기 검토</span> : null}
        </span>
      </div>
      {/* 회차를 고르는 칸이 생기기 전까지, 이 회차를 정한 채로 다른 관제 화면을 여는 길 */}
      <nav className="row wrap t-xs" style={{ gap: 12 }} aria-label={`${formatKst(e.startsAt)} 회차로 열기`}>
        <span className="muted">이 회차로 열기</span>
        {eventLinks(e.eventId, chosen ?? session.role, session.designations).map((l) => (
          <Link key={l.to} className="link-more" to={l.to}>
            {l.label}
          </Link>
        ))}
      </nav>
      <p className="t-xs muted">
        수요 예측: {forecast ? demandForecastLabel(forecast) : '읽지 못했습니다'}
      </p>
      <p className="t-xs muted">
        결제사: {e.pgPrimary ? PG_LABELS[e.pgPrimary] : '승인 때 고정'}
        {e.pgFallback ? ` · 대체 ${PG_LABELS[e.pgFallback]}` : ''}
      </p>
      <fieldset className="row wrap" style={{ gap: 12, border: 0, padding: 0, margin: 0 }} disabled={isLocked} aria-label={`회차 ${e.eventId} 규모`}>
        <legend className="sr-only">회차 규모</legend>
        {SCALES.map((s) => (
          <label className="check-row" key={s.value} htmlFor={`scale-${e.eventId}-${s.value}`}>
            <input
              className="rd"
              type="radio"
              id={`scale-${e.eventId}-${s.value}`}
              name={`scale-${e.eventId}`}
              checked={draft.scales[e.eventId] === s.value}
              onChange={() => draft.chooseScale(e.eventId, s.value)}
            />
            {s.label}
          </label>
        ))}
      </fieldset>
      {canRaise ? (
        <button
          className="btn btn-outline btn-sm"
          type="button"
          disabled={isLocked}
          onClick={onRaise}
        >
          규모 올리기
        </button>
      ) : null}
    </div>
  );
}
