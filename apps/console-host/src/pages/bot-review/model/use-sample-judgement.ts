// SCR-067 표본 판정 보내기(createOpsBotReviewSampleJudgement, FR-049). 표본마다 한 번만 기록한다.
// 입력과 멱등 키는 표본을 그리는 칸(ui/JudgementPanel.tsx)이 갖는다. 보내는 중·알림은 기록한 표본이 목록에서 빠진 뒤에도 이어져야 해 여기에 둔다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@peaket/api-client';
import { recordedNotice, type EvidenceKind, type ReviewKind, type Verdict } from './review';
import { botReviewChanged, sampleJudged } from './review-queries';
import type { Load } from './use-review-load';

export interface Judgement {
  sampleId: string;
  verdict: Verdict;
  evidence: readonly EvidenceKind[];
}

/** retry-same-key: 기록되었는지 모르거나 서버가 다시 보내라고 했다. 같은 멱등 키로 다시 보낸다(B15) */
export type JudgementOutcome = 'recorded' | 'rejected' | 'retry-same-key';

export function useSampleJudgement(eventId: string, reviewKind: ReviewKind) {
  const client = useQueryClient();
  const [isBusy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** 판정을 보내다 안 것(기한 지남·권한 없음). 보낸 회차와 종류의 것이라, 답이 오기 전에 옮겨 갔으면 옮겨 간 쪽을 막지 않는다 */
  const [refusal, setRefusal] = useState<{ eventId: string; reviewKind: ReviewKind; load: Extract<Load, { kind: 'expired' | 'no-access' }> } | null>(null);
  const refused = refusal?.eventId === eventId && refusal.reviewKind === reviewKind ? refusal.load : null;

  const judge = async ({ sampleId, verdict, evidence }: Judgement, key: string): Promise<JudgementOutcome> => {
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsBotReviewSampleJudgement } = await import('@peaket/api-client/endpoints/ops');
      const recorded = await createOpsBotReviewSampleJudgement(
        sampleId,
        { verdict, ...(evidence.length > 0 ? { evidenceKinds: [...evidence] } : {}) },
        { headers: { 'Idempotency-Key': key } },
      );
      setNotice(recordedNotice(verdict, recorded.data.verdict ?? verdict));
      await sampleJudged(client, eventId, reviewKind, sampleId);
      return 'recorded';
    } catch (e) {
      const failure = judgementFailure(e);
      if (failure.kind === 'notice') setNotice(failure.message);
      else setRefusal({ eventId, reviewKind, load: { kind: failure.kind } });
      if (failure.refresh) await botReviewChanged(client, eventId, reviewKind);
      return failure.clearKey ? 'rejected' : 'retry-same-key';
    } finally {
      setBusy(false);
    }
  };

  return { isBusy, notice, refused, judge };
}

function judgementFailure(e: unknown): { kind: 'notice' | 'expired' | 'no-access'; message: string; clearKey: boolean; refresh: boolean } {
  if (e instanceof ApiError) {
    if (e.type === 'bot-review-claim-in-progress') return { kind: 'notice', message: '다른 검토자가 같은 세션을 판정하고 있습니다. 잠시 뒤 다시 기록해 주세요.', clearKey: false, refresh: false };
    if (e.type === 'idempotency-key-reused') return { kind: 'notice', message: '앞서 보낸 판정이 이미 기록됐습니다. 목록을 새로 고칩니다.', clearKey: true, refresh: true };
    if (e.status === 409) return { kind: 'notice', message: '이미 기록한 표본입니다. 목록을 새로 고칩니다.', clearKey: true, refresh: true };
    if (e.status === 410) return { kind: 'expired', message: '검토 기한이 지났습니다.', clearKey: true, refresh: false };
    if (e.status === 403) return { kind: 'no-access', message: '이 화면을 쓸 권한이 없습니다.', clearKey: true, refresh: false };
    if (e.status === 422) return { kind: 'notice', message: '사람 기준 표본을 봇으로 기록하려면 근거를 하나 이상 골라야 합니다.', clearKey: true, refresh: false };
    if (e.status === 503) return { kind: 'notice', message: '봇 라벨을 반영하지 못했습니다. 같은 요청을 다시 보내 주세요.', clearKey: false, refresh: false };
    return { kind: 'notice', message: `기록하지 못했습니다(HTTP ${e.status}). 다시 시도해 주세요.`, clearKey: true, refresh: false };
  }
  // 답을 듣지 못했다. 같은 키로 다시 보내면 서버가 한 번만 기록한다
  return { kind: 'notice', message: '서버의 답을 받지 못해 기록되었는지 알 수 없습니다. 다시 누르면 같은 판정을 한 번만 기록합니다.', clearKey: false, refresh: false };
}
