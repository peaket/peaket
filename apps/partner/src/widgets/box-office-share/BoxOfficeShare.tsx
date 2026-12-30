'use client';
// 판매 현황(SCR-026)과 공연 결과(SCR-027)에서 매표소 몫을 나눠 보이는 한 줄(ADR-0692, docs/features/box-office.md §6.3).
// 매표소를 쓰지 않은 회차에는 아무것도 그리지 않는다. 읽지 못해도 온라인과 합친 숫자는 화면에 그대로 있으므로 조용히 뺀다.
import { useQuery } from '@tanstack/react-query';
import { boxOfficeQuery } from '@/shared/api/queries/events';
import { shareText } from './share-text';

export interface BoxOfficeShareProps {
  eventId: string;
  /** 지금 팔린 좌석(온라인과 매표소를 합친 값). 주면 온라인 몫도 함께 적는다 */
  soldSeats?: number | undefined;
}

export function BoxOfficeShare({ eventId, soldSeats }: BoxOfficeShareProps) {
  const { data } = useQuery(boxOfficeQuery(eventId));
  const text = data ? shareText(data, soldSeats) : null;
  return text === null ? null : (
    <p className="t-sm" role="note">
      {text}
    </p>
  );
}
