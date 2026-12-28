// SCR-049 ② 정산서 표의 읽기와 거르기. 거르기를 바꿔도 묶음·미수금은 다시 읽지 않는다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { STATEMENT_LIMIT, statementsQuery } from './payout-queries';
import type { StatementRow } from './settlement-payout';
import { ALL_STATEMENTS, statementParams, type StatementFilter } from './statement-filter';

/** 받기 전에 그릴 빈 목록 */
const NONE: readonly never[] = [];

export function useStatementsRead({ payoutDate, canAsk }: { payoutDate: string; canAsk: boolean }) {
  const [filter, setFilter] = useState<StatementFilter>(ALL_STATEMENTS);
  const read = useQuery({ ...statementsQuery(statementParams(payoutDate, filter)), enabled: canAsk });
  const statements: readonly StatementRow[] = read.data ?? NONE;
  return {
    statements,
    filter,
    changeFilter: (patch: Partial<StatementFilter>) => setFilter((f) => ({ ...f, ...patch })),
    isKnown: read.data !== undefined,
    /** 서버가 한 번에 주는 만큼 꽉 찼다. 더 있을 수 있다 */
    isFull: statements.length >= STATEMENT_LIMIT,
    error: read.isLoadingError ? read.error : null,
    retry: () => void read.refetch(),
  };
}

export type StatementsRead = ReturnType<typeof useStatementsRead>;
