// SCR-049 ⑤ 미수금 목록의 읽기: 필터와 [더 보기](F-07-15-cursor, 계획 §3.5).
import { useEffect, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { problemText } from './payout-problem';
import { receivablesQuery } from './payout-queries';
import type { ReceivableRow } from './settlement-payout';
import type { PayoutDesk } from './use-payout-desk';

/** 받기 전에 그릴 빈 목록 */
const NONE: readonly never[] = [];

export function useReceivablesRead({ canAsk, setNotice }: { canAsk: boolean; setNotice: PayoutDesk['setNotice'] }) {
  /** '처리할 미수금(OPEN·BILLED)'만 보기. 기본은 전체로 두어 d5 §7.10 ⑤ 표의 지금 모습을 지킨다 */
  const [onlyPendingReceivables, setOnlyPendingReceivables] = useState(false);
  const receivablesRead = useInfiniteQuery({ ...receivablesQuery(onlyPendingReceivables), enabled: canAsk });
  const rows: readonly ReceivableRow[] = receivablesRead.data?.rows ?? NONE;

  /** 첫 쪽과 같은 limit·상태 필터에 커서를 더해 이어 받는다 */
  const loadMoreReceivables = async () => {
    const { error, isFetchNextPageError } = await receivablesRead.fetchNextPage({ cancelRefetch: false });
    if (isFetchNextPageError) setNotice({ tone: 'bad', text: problemText(error) });
  };
  // 같은 커서가 다시 왔다. 조용히 멈추지 않고 오류를 보인다(guidelines §3). 이어 받는 질의는 더 묻지 않는다
  const isCursorRepeated = receivablesRead.data?.repeated === true;
  useEffect(() => {
    if (isCursorRepeated) setNotice({ tone: 'bad', text: '미수금 목록을 더 읽지 못했습니다. 다시 불러와 주세요.' });
  }, [isCursorRepeated, setNotice]);

  return {
    receivablesRead,
    rows,
    /** 다음 쪽만 실패한 것은 [더 보기]가 따로 알린다 */
    error: receivablesRead.isFetchNextPageError ? null : receivablesRead.error,
    onlyPendingReceivables,
    setOnlyPendingReceivables,
    loadMoreReceivables,
  };
}

export type ReceivablesRead = ReturnType<typeof useReceivablesRead>;
