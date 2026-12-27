// SCR-046 정산 조정 요청 양식이 보는 정산서(상태·금액 항목) 읽기(F-06-3 S3). 사람이 [불러오기]를 누를 때만 읽는다.
// 승인 쪽의 useSettlementBrief와 다른 점: 거기는 승인 업무가 정한 정산서를 저절로 읽는다.
import { useRef, useState } from 'react';
import { failureOf } from '@/shared/api/ops-read';
import { problemOf } from './decision-failure';
import { settlementBriefOf, type SettlementBrief } from './live';
import { briefProblemOf } from './settlement-adjustment';

const ops = () => import('@peaket/api-client/endpoints/ops');

/** 읽는 동안과 읽지 못한 뒤에는 앞서 읽은 금액을 들고 있지 않는다 */
export type AdjustmentBriefRead = { state: 'idle' } | { state: 'loading' } | { state: 'ready'; brief: SettlementBrief } | { state: 'error'; text: string };

export function useAdjustmentBrief() {
  const [read, setRead] = useState<AdjustmentBriefRead>({ state: 'idle' });
  /** 늦게 도착한 브리프 응답이 새 정산서 ID 화면을 덮지 않게 한다 */
  const briefRequest = useRef(0);

  /** 읽던 것을 버리고 읽기 전으로 돌린다 */
  const clear = (): void => {
    briefRequest.current += 1;
    setRead({ state: 'idle' });
  };

  /** 물을 수 없는 정산서 ID다 */
  const refuse = (text: string): void => {
    briefRequest.current += 1;
    setRead({ state: 'error', text });
  };

  /** 정산서를 읽는다. 그 정산서의 금액을 화면에 놓았으면 true, 실패했거나 그 사이 다른 것을 읽으면 false다 */
  const load = async (statementId: string): Promise<boolean> => {
    const request = ++briefRequest.current;
    setRead({ state: 'loading' });
    try {
      const { getOpsSettlementApprovalBrief } = await ops();
      const out = await getOpsSettlementApprovalBrief(statementId);
      if (request !== briefRequest.current) return false;
      const brief = settlementBriefOf(out.data);
      if (brief === null || brief.statementId !== statementId) {
        setRead({ state: 'error', text: '정산서 금액 항목을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요' });
        return false;
      }
      setRead({ state: 'ready', brief });
      return true;
    } catch (e) {
      if (request !== briefRequest.current) return false;
      setRead({ state: 'error', text: briefProblemOf(problemOf(e), failureOf(e).status).text });
      return false;
    }
  };

  return { read, clear, refuse, load };
}
