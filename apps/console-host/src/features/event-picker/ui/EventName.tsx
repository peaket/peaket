// 회차 ID 대신 공연 이름과 시각을 보인다. 이름을 모르는 동안에는 ID 끝자리만 적는다
import { useQuery } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { opsEventQuery } from '@/shared/api/ops-events-query';
import { eventLabelOf, extraOpenTextOf, unknownEventLabel } from '../model/event-text';

const useEvent = (eventId: string | null, isEnabled = true) => useQuery({ ...opsEventQuery(eventId ?? ''), enabled: isEnabled && eventId !== null && opsApiAvailable() }).data;

export function useEventLabel(eventId: string | null, isEnabled = true): string | null {
  const data = useEvent(eventId, isEnabled);
  if (eventId === null) return null;
  return data ? eventLabelOf(data) : unknownEventLabel(eventId);
}

export function EventName({ eventId }: { eventId: string }) {
  return <span title={eventId}>{useEventLabel(eventId)}</span>;
}

/** 예정된 추가 오픈. 없으면 아무것도 보이지 않는다 */
export function EventExtraOpen({ eventId }: { eventId: string }) {
  const data = useEvent(eventId);
  const text = data ? extraOpenTextOf(data, Date.now()) : null;
  return text ? <span className="badge badge-warning">{text}</span> : null;
}
