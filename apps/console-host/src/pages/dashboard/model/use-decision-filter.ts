// 결정 기록 목록의 거르기. 주소(?event=·?status=·?result=)가 원본이라 새로 고치거나 링크로 열어도 같은 목록이다.
import { useSearchParams } from 'react-router';
import type { DecisionFilter } from './decision-queries';
import { RESULT_TEXT, STATUS_TEXT } from './decision-text';

const PARAM: Record<keyof DecisionFilter, string> = { eventId: 'event', status: 'status', checkResult: 'result' };

const knownKey = <K extends string>(texts: Record<K, string>, value: string | null): K | null => (value !== null && Object.hasOwn(texts, value) ? (value as K) : null);

export function useDecisionFilter(): [DecisionFilter, (change: Partial<DecisionFilter>) => void] {
  const [params, setParams] = useSearchParams();
  const filter: DecisionFilter = {
    eventId: params.get(PARAM.eventId),
    status: knownKey(STATUS_TEXT, params.get(PARAM.status)),
    checkResult: knownKey(RESULT_TEXT, params.get(PARAM.checkResult)),
  };
  const change = (next: Partial<DecisionFilter>) =>
    setParams(
      (before) => {
        const after = new URLSearchParams(before);
        for (const [key, value] of Object.entries(next) as [keyof DecisionFilter, string | null][]) {
          if (value) after.set(PARAM[key], value);
          else after.delete(PARAM[key]);
        }
        return after;
      },
      { replace: true },
    );
  return [filter, change];
}
