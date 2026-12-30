// 온세일 예산을 다 썼을 때의 안내(C-T52, d5 §7.2 '버짓 100% 소진', ADR-0678 결정 1). 켤 수 있는 모드를 알려 주기만 하고, 켜는 것은 명령 6(총괄 책임자 요청, 다른 운영자 승인)이다.
// 명령 11로 자동화를 멈춘 동안에는 보이지 않는다(control-tower §3 명령 11).
import { Link } from 'react-router';
import { composeCommandHref } from '@/entities/command';
import { useLiveHost } from '@/shared/model/live-host';
import { exhaustedJourneys, type ExhaustedJourney } from '../../model/degraded-guide';
import type { BudgetValue } from './BudgetWidget';
import { fmt, isUnavailable } from './frame';
import { useWidgetResult } from './use-widget-result';

function JourneyGuide({ eventId, journey: { label, used, allowed, options } }: { eventId: string; journey: ExhaustedJourney }) {
  return (
    <li className="col" style={{ gap: 4 }}>
      <span className="fw-b">{`${label}: 허용한 실패 ${fmt(allowed)}건을 모두 썼습니다(지금까지 ${fmt(used)}건)`}</span>
      {options.length === 0 ? (
        <span>
          이 단계에서 켤 수 있는 장애 대응은 없습니다. <Link to={composeCommandHref('ADMISSION_TARGET', eventId)}>동시 예매 인원 낮추기</Link>를 검토해 주세요.
        </span>
      ) : (
        options.map(({ command, name, effect }) => (
          <span key={command}>
            <Link to={composeCommandHref(command, eventId)}>{name}</Link> · {effect}
          </span>
        ))
      )}
    </li>
  );
}

export function BudgetExhaustedGuide({ eventId }: { eventId: string }) {
  const { value } = useWidgetResult<BudgetValue>('ops-budget.journeys', eventId);
  const isAutomationStopped = useLiveHost((s) => s.control.kind) === 'emergency-stop';
  const exhausted = value && !isUnavailable(value) && !isAutomationStopped ? exhaustedJourneys(value.journeys) : [];
  if (exhausted.length === 0) return null;
  return (
    <section className="banner banner-danger" role="alert" aria-labelledby="budget-guide-h">
      <i className="ic ic-alert" aria-hidden="true" />
      <div className="banner-body col t-sm" style={{ gap: 8 }}>
        <h2 className="banner-title" id="budget-guide-h">
          허용한 실패를 다 썼습니다. 장애 대응 전환을 검토해 주세요
        </h2>
        <ul className="col" style={{ gap: 8 }}>
          {exhausted.map((j) => (
            <JourneyGuide key={j.journey} eventId={eventId} journey={j} />
          ))}
        </ul>
        <span className="t-xs">저절로 켜지지 않습니다. 총괄 책임자가 요청하고 다른 운영자가 승인하면 바뀝니다. 끝난 뒤에는 사후 분석을 씁니다.</span>
      </div>
    </section>
  );
}
