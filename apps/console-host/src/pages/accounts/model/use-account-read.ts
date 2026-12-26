// SCR-064 고른 계정의 읽기: 상세(세션 포함)와 권한 이력. 이력이 상세를 기다리지 않게 함께 묻는다.
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { accountDetailQuery, permissionChangesQuery } from './accounts-api';

export function useAccountRead(accountId: string) {
  const detail = useQuery({ ...accountDetailQuery(accountId) });
  const history = useInfiniteQuery({ ...permissionChangesQuery(accountId) });
  return { detail, history };
}

export type PermissionHistoryRead = ReturnType<typeof useAccountRead>['history'];
