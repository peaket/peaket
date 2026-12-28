// SCR-070의 쓰기 책상: 사건 만들기·게시물 등록·다시 돌리기를 겹쳐 보내지 않는다. 적은 글과 오류는 구역마다 따로 갖는다.
import { useQueryClient } from '@tanstack/react-query';
import { useWriteDesk } from '@/shared/api/write-desk';
import { investigationsChanged, type Changed } from './investigation-queries';
import { investigationsProblem } from './investigations';

export const investigations = () => import('@peaket/api-client/endpoints/investigations');

const EVERYTHING: readonly Changed[] = ['overview', 'clusters', 'cases', 'posts'];

export function useInvestigationDesk() {
  const client = useQueryClient();
  const reload = (...changed: readonly Changed[]) => investigationsChanged(client, ...(changed.length > 0 ? changed : EVERYTHING));
  const { isBusy, run } = useWriteDesk({ reload: () => reload(), problemOf: investigationsProblem });
  return { isBusy, run, reload };
}

export type InvestigationDesk = ReturnType<typeof useInvestigationDesk>;
