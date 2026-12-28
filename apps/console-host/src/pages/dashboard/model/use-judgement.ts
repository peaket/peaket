// Go/No-Go 판정 보내기(POST /v1/ops/events/{eventId}/go-no-go-judgements). 서버가 항목을 다시 계산해 판정을 정하므로, 끝나면 준비 상태를 다시 읽는다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { failureOf, readOps } from '@/shared/api/ops-read';
import { readinessQuery } from '@/shared/api/readiness-query';
import { isOutcomeUnknown, OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';

function judgementProblem(e: unknown): string {
  if (isOutcomeUnknown(e)) return OUTCOME_UNKNOWN_TEXT;
  const { status, type } = failureOf(e);
  if (type === 'judgement-window-closed') return '판정을 받는 시간(오픈 30분 전~20분 전)이 아니라 기록하지 않았습니다';
  if (type === 'recommended-reason-required') return '그사이 실패한 권고 항목이 늘었습니다. 사유를 마저 적어 주세요';
  if (status === 403) return '이 역할로는 판정할 수 없습니다';
  return '판정을 기록하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}

export interface JudgementDesk {
  isSending: boolean;
  problem: string | null;
  /** 기록한 판정. 기록하지 못했으면 null */
  send(recommendedReasons: Record<string, string>): Promise<'go' | 'no-go' | null>;
}

export function useJudgement(eventId: string): JudgementDesk {
  const client = useQueryClient();
  const [isSending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send: JudgementDesk['send'] = async (recommendedReasons) => {
    setSending(true);
    setProblem(null);
    try {
      const { verdict } = await readOps((ops) => ops.createOpsGoNoGoJudgement(eventId, { recommendedReasons }));
      return verdict;
    } catch (e) {
      setProblem(judgementProblem(e));
      return null;
    } finally {
      setSending(false);
      // 실패했거나 답을 듣지 못했어도 지금 상태를 다시 읽는다
      void client.invalidateQueries({ queryKey: readinessQuery(eventId).queryKey });
    }
  };
  return { isSending, problem, send };
}
