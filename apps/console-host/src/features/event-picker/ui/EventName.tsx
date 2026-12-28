// 회차 ID 대신 공연 이름과 시각을 보인다. 이름을 모르는 동안에는 ID 끝자리만 적는다
import { useQuery } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { opsEventQuery } from '@/shared/api/ops-events-query';
import { eventLabelOf, unknownEventLabel } from '../model/event-text';

export function useEventLabel(eventId: string | null, isEnabled = true): string | null {
  const { data } = useQuery({ ...opsEventQuery(eventId ?? ''), enabled: isEnabled && eventId !== null && opsApiAvailable() });
  if (eventId === null) return null;
  return data ? eventLabelOf(data) : unknownEventLabel(eventId);
}

export function EventName({ eventId }: { eventId: string }) {
  return <span title={eventId}>{useEventLabel(eventId)}</span>;
}
