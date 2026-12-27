// SCR-071 사건 하나의 읽기: 사건·연결 그래프·소명 글·그 회차의 증거 묶음(LCH-310).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { evidenceBundlesQuery, fraudCaseAppealsQuery, fraudCaseChanged, fraudCaseGraphQuery, fraudCaseQuery } from './case-queries';
import { workbenchProblem } from './investigation-case';

export function useCaseRead(caseId: string) {
  const client = useQueryClient();
  const canRead = caseId !== '';
  const caseRead = useQuery({ ...fraudCaseQuery(caseId), enabled: canRead });
  const graphRead = useQuery({ ...fraudCaseGraphQuery(caseId), enabled: canRead });
  const appealsRead = useQuery({ ...fraudCaseAppealsQuery(caseId), enabled: canRead });
  const eventId = caseRead.data?.eventId || undefined;
  const bundlesRead = useQuery({ ...evidenceBundlesQuery(eventId ?? ''), enabled: canRead && eventId !== undefined });
  return {
    detail: caseRead.data ?? null,
    /** 사건을 새로 읽은 때. 의견 칸을 그 판의 글로 되돌리는 데 쓴다 */
    detailReadAt: caseRead.dataUpdatedAt,
    bundles: (bundlesRead.data ?? []).filter((x) => x.caseId === caseId),
    // 그래프는 읽지 못해도 그 자리에 안내만 남기고 나머지를 그린다
    graph: graphRead.isError ? null : (graphRead.data ?? null),
    graphNotice: graphRead.isError ? workbenchProblem(graphRead.error) : '',
    // 소명 글도 읽지 못하면 그 자리에 안내를 남긴다. 글 없이 판단하지 않게 빈 목록으로 보이지 않는다
    appeals: appealsRead.isError ? null : (appealsRead.data ?? []),
    appealsNotice: appealsRead.isError ? workbenchProblem(appealsRead.error) : '',
    loadError: [caseRead, bundlesRead].find((r) => r.isLoadingError)?.error ?? null,
    isLoading: caseRead.isLoading || graphRead.isLoading || appealsRead.isLoading || bundlesRead.isLoading,
    /** 다시 읽지 못했거나 증거 묶음을 받지 못했다. 앞서 받은 값을 두고 그 사실을 알린다 */
    staleError: caseRead.error ?? bundlesRead.error,
    /** 사건·그래프·소명·증거 묶음을 다시 읽는다 */
    load: () => fraudCaseChanged(client, caseId, eventId),
  };
}
