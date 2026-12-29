// 지켜보는 회차의 기록만 볼지, 모든 회차를 볼지. 감사 로그와 명단 다운로드 기록이 같은 선택을 나눠 쓴다.
// 회차를 고르지 않았으면 모든 회차를 보고 있다고 적고, 그 자리에서 고르게 한다(ADR-0662).
import { EventField, useChooseEvent, useEventLabel } from '@/features/event-picker';

export interface EventScopeProps {
  /** 지켜보는 회차. 고르지 않았으면 null */
  eventId: string | null;
  /** 모두 보기의 이름. 탭마다 담는 기록이 다르다 */
  allLabel: string;
  isEventOnly: boolean;
  onEventOnly(isEventOnly: boolean): void;
}

export function EventScope({ eventId, allLabel, isEventOnly, onEventOnly }: EventScopeProps) {
  const label = useEventLabel(eventId);
  const chooseEvent = useChooseEvent();
  if (eventId === null) {
    return (
      <EventField
        value=""
        placeholder={allLabel}
        onChange={(chosen) => {
          onEventOnly(true);
          chooseEvent(chosen);
        }}
      />
    );
  }
  return (
    <label className="field">
      <span className="label">회차</span>
      <select className="input" value={isEventOnly ? 'event' : 'all'} onChange={(e) => onEventOnly(e.target.value === 'event')}>
        <option value="event">{label}</option>
        <option value="all">{allLabel}</option>
      </select>
    </label>
  );
}
