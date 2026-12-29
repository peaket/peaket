// 여정별 남은 허용 실패·소진 배수(F-03-3 OPS-380, 위젯 키 ops-budget.journeys, docs/features/control-tower.md §2·§6의 3, d5 §7.2, ADR-0049·0126).
// "결제 확정 12건 중 3건 사용" 꼴로 그리고, 기록 규칙 시계열이 없는 여정은 0이 아니라 '받지 못함'이다. 입장 목표에 묶인 네 여정은 배지로 보인다.
import type { TimeRange } from '@/shared/lib/links';
import type { MetricTone } from '../../model/metric-values';
import { Meter } from './Meter';
import { fmt, FreshnessBadge, isUnavailable, LiveFrame, NotReceived } from './frame';

/** 여정 일곱의 글(asyncapi OpsAlert.journey) */
export const JOURNEY_LABEL: Record<string, string> = {
  detail: '공연 상세',
  queue_entry: '대기열 진입',
  queue_state: '대기 상태 전파',
  hold: '좌석 홀드',
  seat_status: '좌석 상태 전파',
  payment_accept: '결제 접수',
  payment_confirm: '결제 확정',
};

export interface BudgetJourney {
  journey: string;
  linked: boolean;
  allowed: number | null;
  used: number | null;
  remaining: number | null;
  burnShort?: number | null;
  burnLong?: number | null;
  reason?: string;
}

export interface BudgetValue {
  widgetKey: 'ops-budget.journeys';
  source: string;
  at: string;
  eventId: string | null;
  journeys: BudgetJourney[];
}

const TITLE = '여정별 남은 허용 실패·소진 배수';

const SLO_CLASS: Record<MetricTone, string> = { ok: 'slo slo-ok', warn: 'slo slo-burning', danger: 'slo slo-breached' };

/** 다 썼거나 10배로 줄면 위험, 절반을 썼거나 3배로 줄면 주의다. 막대와 남은 건수가 같은 단계를 쓴다 */
function toneOf(usedRatio: number, burn: number | null): MetricTone {
  if (usedRatio >= 1 || (burn ?? 0) >= 10) return 'danger';
  if (usedRatio >= 0.5 || (burn ?? 0) >= 3) return 'warn';
  return 'ok';
}

function Row({ j }: { j: BudgetJourney }) {
  const label = JOURNEY_LABEL[j.journey] ?? '기타 여정';
  if (j.allowed === null || j.used === null) {
    return (
      <li className="row between t-xs" style={{ gap: 8 }}>
        <span>{label}</span>
        <NotReceived />
      </li>
    );
  }
  if (j.allowed === 0 && j.used === 0) {
    return (
      <li className="row between t-xs" style={{ gap: 8 }}>
        <span>{label}</span>
        <span className="muted">아직 요청 없음</span>
      </li>
    );
  }
  const usedRatio = j.allowed > 0 ? j.used / j.allowed : 1;
  const remaining = j.remaining ?? Math.max(0, j.allowed - j.used);
  const burn = typeof j.burnShort === 'number' ? j.burnShort : null;
  const tone = toneOf(usedRatio, burn);
  return (
    <li className="col" style={{ gap: 4 }}>
      <div className="row between t-xs" style={{ gap: 8 }}>
        <span className="fw-b">
          {`${label} ${fmt(j.allowed)}건 중 ${fmt(j.used)}건 사용`}
          {j.linked ? (
            <>
              {' '}
              <span className="badge badge-outline">동시 예매 인원 연동</span>
            </>
          ) : null}
        </span>
        <span className="row" style={{ gap: 8 }}>
          {burn !== null ? <span className="num">{`소진 ${fmt(burn, 1)}배`}</span> : null}
          <span className={SLO_CLASS[tone]}>{`남음 ${fmt(remaining)}건`}</span>
        </span>
      </div>
      <Meter label={`${label} 허용 실패 사용`} ratio={usedRatio} tone={tone} />
    </li>
  );
}

/** 접힌 줄: 입장 목표에 묶인 여정 가운데 가장 많이 쓴 것 */
function mostUsed(journeys: readonly BudgetJourney[]): string {
  const rate = (j: BudgetJourney) => (j.allowed && j.used !== null ? j.used / j.allowed : -1);
  const [top] = [...journeys].sort((a, b) => rate(b) - rate(a));
  if (top && rate(top) >= 0) return `${JOURNEY_LABEL[top.journey] ?? '여정'} ${Math.round(rate(top) * 100)}% 사용`;
  return journeys.some((j) => j.allowed === 0) ? '아직 요청 없음' : '받지 못함';
}

export interface BudgetWidgetProps {
  value: BudgetValue | { error: 'source-unavailable'; eventId: string | null };
  range?: TimeRange;
  id?: string;
  foldName?: string;
}

export function BudgetWidget({ value, range, id = 'w-live-budget', foldName }: BudgetWidgetProps) {
  const journeys = !isUnavailable(value) && 'journeys' in value ? value.journeys : null;
  return (
    <LiveFrame
      id={id}
      title={TITLE}
      widgetKey="ops-budget.journeys"
      panel="budget"
      eventId={value.eventId}
      range={range}
      state={journeys ? 'value' : 'fallback'}
      status={journeys && 'at' in value ? <FreshnessBadge at={value.at} /> : null}
      fold={foldName ? { name: foldName, keyValue: journeys ? mostUsed(journeys) : '받지 못함' } : undefined}
    >
      {journeys ? (
        <ul className="col" style={{ gap: 9 }}>
          <li className="t-xs muted">모든 회차를 합친 최근 70분 값입니다.</li>
          {[...journeys]
            .sort((a, b) => Number(b.linked) - Number(a.linked))
            .map((j) => (
              <Row key={j.journey} j={j} />
            ))}
        </ul>
      ) : (
        <p className="t-xs muted">
          <NotReceived /> 남은 허용 실패를 세지 못했습니다(0건이라는 뜻이 아닙니다). 경보 패널의 경보로 판단해 주세요.
        </p>
      )}
    </LiveFrame>
  );
}
