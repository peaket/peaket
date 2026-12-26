// SCR-046 정산 조정 승인의 근거(정산서 금액 항목) 읽기(F-06-3 S3). 정산서마다 따로 든 값이라 다른 승인의 금액이 남지 않고,
// 다시 읽는 동안과 읽지 못한 뒤에는 앞서 받은 금액도 보이지 않는다. 실패는 카드가 문구와 [다시 불러오기]로 보인다(서버 detail 원문은 싣지 않는다).
import { useQuery } from '@tanstack/react-query';
import { settlementBriefOf, type SettlementBrief, type SettlementBriefState } from './live';
import { settlementBriefQuery } from './settlement-brief-query';

function stateOf(isFetching: boolean, brief: SettlementBrief | null): SettlementBriefState {
  if (isFetching) return 'loading';
  return brief ? 'ready' : 'error';
}

export function useSettlementBrief(statementId: string) {
  const read = useQuery({ ...settlementBriefQuery(statementId), enabled: statementId !== '' });
  const parsed = read.isSuccess && !read.isFetching ? settlementBriefOf(read.data) : null;
  // 브리프가 지금 승인 업무의 정산서와 같을 때만 준다. 다른 정산서의 금액을 보며 승인하지 않는다(IR-02)
  const brief = parsed?.statementId === statementId ? parsed : null;
  return { brief, state: stateOf(read.isFetching, brief), reload: () => read.refetch() };
}
