'use client';
// 주기 조회가 마지막 성공 뒤 잇달아 몇 번 실패했고 마지막 까닭이 무엇인가('갱신 늦음'·'오래된 값' 표시).
// 캐시는 값을 한 번도 받지 못한 질의를 다시 묻는 동안 앞 오류를 비워, 그대로 그리면 물을 때마다 오류 글이 깜빡인다.
import { useRef } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';

export interface PollFailures {
  count: number;
  lastError: unknown;
}

/** key는 무엇을 조회하는지다(회차). 바뀌면 처음부터 센다 */
export function usePollFailures(key: string | null, { dataUpdatedAt, errorUpdateCount, error }: UseQueryResult<unknown>): PollFailures {
  const since = useRef({ key, dataUpdatedAt, countBefore: 0, lastError: null as unknown });
  if (since.current.key !== key) since.current = { key, dataUpdatedAt, countBefore: 0, lastError: null };
  if (since.current.dataUpdatedAt !== dataUpdatedAt) since.current = { key, dataUpdatedAt, countBefore: errorUpdateCount, lastError: null };
  if (error !== null) since.current.lastError = error;
  const count = errorUpdateCount - since.current.countBefore;
  return { count, lastError: count > 0 ? since.current.lastError : null };
}
