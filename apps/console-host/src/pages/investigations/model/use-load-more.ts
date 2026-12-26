// SCR-070 목록 셋의 '더 보기'. 하나를 넘기는 동안에는 나머지도 막는다.
import { useQueryClient } from '@tanstack/react-query';
import { failureOf } from '@/shared/api/ops-read';
import { investigationsRestarted } from './investigation-queries';
import { investigationsProblem } from './investigations';
import type { InvestigationLists, ListName } from './use-investigation-read';

export function useLoadMore(lists: InvestigationLists, setMessage: (text: string) => void) {
  const client = useQueryClient();
  const loading = (['clusters', 'cases', 'posts'] as const).find((list) => lists[list].isFetchingNextPage) ?? null;

  const loadMore = async (list: ListName) => {
    const { error, isFetchNextPageError } = await lists[list].fetchNextPage({ cancelRefetch: false });
    if (!isFetchNextPageError) {
      setMessage('');
      return;
    }
    // 넘기는 사이 새 판의 후보가 나오면 앞 판의 커서는 쓸 수 없다. 섞어 보이지 않게 첫 쪽부터 다시 읽는다
    if (failureOf(error).type === 'invalid-cursor') {
      await investigationsRestarted(client);
      setMessage('목록이 새로 바뀌어 처음부터 다시 불러왔습니다');
    } else setMessage(investigationsProblem(error).message);
  };

  return { hasMore: (list: ListName) => lists[list].hasNextPage, loading, loadMore };
}

export type LoadMore = ReturnType<typeof useLoadMore>;
