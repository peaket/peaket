// SCR-048 회차 하나: 재승인이면 바뀐 시각, 수요 예측(ADR-0078), 결제사, 규모 고르기와 올리기.
import { Link } from 'react-router';
import { useChosenRole, useHost } from '@/features/preview-host';
import { kstDateTime } from '@/shared/lib/kst';
import { upcomingExtraOpen } from '../model/extra-open';
import { canDelayOpen } from '../model/open-delay';
import { startsAtOf, eventLinks, forecastText, peopleText, scaleLabel, type ForecastRead, type SaleReviewEvent, type ShowScale } from '../model/sale-review';
import type { ApprovalDraft } from '../model/use-approval-draft';

const SCALES: readonly ShowScale[] = ['LARGE', 'MEDIUM', 'SMALL'];
const PG_LABELS = { TOSS: '토스페이먼츠', PORTONE: '포트원' } as const;
/** 오픈 30분 전 점검이 시작되면 규모를 바꾸지 못한다(ADR-0078) */
const SCALE_CLOSE_MS = 30 * 60_000;

export interface EventCardProps {
  event: SaleReviewEvent;
  forecastRead: ForecastRead;
  /** CS는 수요 예측을 읽지 못한다 */
  canSeeForecast: boolean;
  /** 승인되어 다른 관제 화면에서 열 수 있는 회차인가 */
  isPublished: boolean;
  /** 승인 전이라 규모를 고르는 때인가 */
  isChoosing: boolean;
  draft: ApprovalDraft;
  isLocked: boolean;
  canRaise: boolean;
  onRaise(): void;
  canDelay: boolean;
  onDelay(): void;
  canCancelExtraOpen: boolean;
  onCancelExtraOpen(): void;
}

function TimeChange({ name, now, next }: { name: string; now: string; next: string | null }) {
  return (
    <span>
      {name} {next ? <s className="muted">{kstDateTime(now)}</s> : kstDateTime(now)}
      {next ? <strong> → {kstDateTime(next)}</strong> : null}
    </span>
  );
}

export function EventCard({ event: e, forecastRead, canSeeForecast, isPublished, isChoosing, draft, isLocked, canRaise, onRaise, canDelay, onDelay, canCancelExtraOpen, onCancelExtraOpen }: EventCardProps) {
  const forecast = forecastRead.status === 'ready' ? forecastRead.forecast : null;
  const chosen = useChosenRole();
  const { session } = useHost();
  const name = kstDateTime(startsAtOf(e));
  const extraOpenAt = upcomingExtraOpen(e.extraOpenAt, Date.now());
  const isScaleClosed = Date.parse(e.openAt) - SCALE_CLOSE_MS <= Date.now();
  return (
    <div className="card-flat pad col" style={{ gap: 8 }} role="group" aria-label={`${name} 회차`}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <span className="col t-sm" style={{ gap: 2 }}>
          <TimeChange name="공연" now={e.startsAt} next={e.nextStartsAt} />
          <TimeChange name="오픈" now={e.openAt} next={e.nextOpenAt} />
          {extraOpenAt ? <span>추가 오픈 {kstDateTime(extraOpenAt)}</span> : null}
        </span>
        <span className="row wrap" style={{ gap: 6 }}>
          {e.added ? <span className="badge badge-primary">추가 회차</span> : null}
          {e.nextStartsAt || e.nextOpenAt ? <span className="badge badge-warning">시각 바뀜</span> : null}
          {e.status === 'CANCELLED' ? <span className="badge badge-danger">취소됨</span> : null}
          {e.status === 'POSTPONED' ? <span className="badge badge-warning">연기됨</span> : null}
        </span>
      </div>
      <p className="t-xs muted">
        수요 예측: {canSeeForecast ? forecastText(forecastRead) : '열람자·운영자·총괄 책임자만 봅니다'}
        {forecast?.defaultRatioUsed ? (
          <>
            {' '}
            <span className="badge" title="비슷한 지난 회차가 10개보다 적어 기본 비율(중앙 2.0·상단 3.0)로 계산했습니다">
              기본 비율
            </span>
          </>
        ) : null}
      </p>
      <p className="t-xs muted">
        결제사: {e.pgPrimary ? PG_LABELS[e.pgPrimary] : '승인할 때 플랫폼 기본값으로 정해집니다'}
        {e.pgFallback ? ` · 대체 ${PG_LABELS[e.pgFallback]}` : ''}
      </p>
      {isChoosing ? (
        <fieldset className="row wrap" style={{ gap: 12, border: 0, padding: 0, margin: 0 }} disabled={isLocked}>
          <legend className="sr-only">{name} 회차 규모</legend>
          {SCALES.map((scale) => (
            <label className="check-row" key={scale} htmlFor={`scale-${e.eventId}-${scale}`}>
              <input className="rd" type="radio" id={`scale-${e.eventId}-${scale}`} name={`scale-${e.eventId}`} checked={draft.scales[e.eventId] === scale} onChange={() => draft.chooseScale(e.eventId, scale)} />
              {scaleLabel(scale)}
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="t-sm">규모: {scaleLabel(e.scale)}</p>
      )}
      {canRaise && forecast?.raiseSuggested ? (
        <div className="banner banner-warning" role="status">
          <div className="banner-body">
            예상 진입 상단({peopleText(forecast.expectedUpper)}명)이 지금 등급({scaleLabel(e.scale)})의 상한을 넘었습니다. 규모를 올릴지 검토하세요
          </div>
        </div>
      ) : null}
      {canRaise ? (
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <button className="btn btn-outline btn-sm" type="button" disabled={isLocked || isScaleClosed} onClick={onRaise}>
            규모 올리기
          </button>
          {isScaleClosed ? <span className="hint">T-30분 점검이 시작되어 규모를 바꿀 수 없습니다</span> : null}
        </div>
      ) : null}
      {canDelay && canDelayOpen(e.openAt, Date.now()) ? (
        <div>
          <button className="btn btn-outline btn-sm" type="button" disabled={isLocked} onClick={onDelay}>
            오픈 미루기
          </button>
        </div>
      ) : null}
      {canCancelExtraOpen && extraOpenAt ? (
        <div>
          <button className="btn btn-outline btn-sm" type="button" disabled={isLocked} onClick={onCancelExtraOpen}>
            추가 오픈 취소
          </button>
        </div>
      ) : null}
      {isPublished ? (
        <nav className="row wrap t-xs" style={{ gap: 12 }} aria-label={`${name} 회차로 열기`}>
          <span className="muted">이 회차로 열기</span>
          {eventLinks(e.eventId, chosen ?? session.role, session.designations).map((l) => (
            <Link key={l.to} className="link-more" to={l.to}>
              {l.label}
            </Link>
          ))}
        </nav>
      ) : null}
    </div>
  );
}
