// SCR-071 사건 하나의 쓰기 책상: 보내기·처리 중·다시 읽기를 구역들이 함께 쓴다. 적은 글과 오류는 구역마다 따로 갖는다.
import { useQueryClient } from '@tanstack/react-query';
import { useWriteDesk } from '@/shared/api/write-desk';
import { evidenceBundlesQuery, fraudCaseAppealsQuery, fraudCaseGraphQuery, fraudCaseQuery } from './case-queries';
import { workbenchProblem } from './investigation-case';

export const investigations = () => import('@peaket/api-client/endpoints/investigations');

export function useCaseDesk(caseId: string, eventId: string | undefined) {
  const client = useQueryClient();
  /** 쓰기마다 바뀌는 것이 달라 따로 다시 읽는다(조회마다 접속기록이 남는다) */
  const reload = {
    detail: () => client.invalidateQueries({ queryKey: fraudCaseQuery(caseId).queryKey }),
    graph: () => client.invalidateQueries({ queryKey: fraudCaseGraphQuery(caseId).queryKey }),
    appeals: () => client.invalidateQueries({ queryKey: fraudCaseAppealsQuery(caseId).queryKey }),
    bundles: async () => {
      if (eventId) await client.invalidateQueries({ queryKey: evidenceBundlesQuery(eventId).queryKey });
    },
  };
  const { isBusy, run } = useWriteDesk({ reload: reload.detail, problemOf: workbenchProblem });
  return { caseId, isBusy, run, reload };
}

export type CaseDesk = ReturnType<typeof useCaseDesk>;
