// 정산서가 무엇의 정산인지: 회차 정산서는 공연과 시각, 상품 정산서는 그 주. 정산서 ID는 사람이 알아보지 못해 보이지 않는다.
import { EventName } from '@/features/event-picker';
import { formatDateKst, type StatementRow } from '../model/settlement-payout';

export function StatementTarget({ statement: s }: { statement: StatementRow }) {
  if (s.kind === 'EVENT' && s.eventId) return <EventName eventId={s.eventId} />;
  return <>{s.kind === 'EVENT' ? '회차' : '상품'} {formatDateKst(s.periodStart)}~{formatDateKst(s.periodEnd)}</>;
}
