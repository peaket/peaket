// SCR-071 소명 요청: 확인 대화상자의 입력과 보내기.
// 소명 요청은 표 양도를 바로 잠그고 팬에게 알리므로 확인 대화상자를 거친다(d5 §7.19).
import { useState } from 'react';
import { appealDefaults, validateAppealRequest, type AppealRequestInput, type CaseDetail } from './investigation-case';
import { investigations, type CaseDesk } from './use-case-desk';

/** 사건 상세에는 입장 시작 시각이 없어 null로 두고 그 조건은 서버 판정에 맡긴다 */
const ENTRY_OPENS_UNKNOWN = null;

export type AppealDraft = AppealRequestInput & { lockExpiresAt: string; cancelUnavailable: boolean };

export function useAppealRequest({ caseId, sendOnce, act }: CaseDesk, detail: CaseDetail | null) {
  /** null이면 대화상자가 닫혀 있다 */
  const [draft, setDraft] = useState<AppealDraft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    if (!detail) return;
    setError(null);
    setDraft(appealDefaults(detail, { nowMs: Date.now(), entryOpensAtMs: ENTRY_OPENS_UNKNOWN }));
  };

  const send = async () => {
    if (!detail || !draft) return;
    const cancelDeadlineMs = Date.parse(detail.cancelDeadlineAt);
    const issue = validateAppealRequest(detail, draft, { nowMs: Date.now(), entryOpensAtMs: ENTRY_OPENS_UNKNOWN, cancelDeadlineMs: draft.cancelUnavailable ? Number.POSITIVE_INFINITY : cancelDeadlineMs });
    if (issue) {
      setError(issue);
      return;
    }
    const sent = await act(async () => {
      const { createOpsFraudCaseAppealRequest } = await investigations();
      const body = { accountIds: [...draft.accountIds], reasonCategories: [...draft.reasonCategories], dueAt: draft.dueAt };
      await sendOnce(['appeal-request', body], (key) => createOpsFraudCaseAppealRequest(caseId, body as never, { headers: { 'idempotency-key': key } } as never));
    }, '소명을 요청하고 양도를 잠갔습니다.');
    if (sent) setDraft(null);
    else setError('소명을 요청하지 못했습니다. 화면 위 안내를 확인해 주세요');
  };

  return { draft, setDraft, error, open, close: () => setDraft(null), send };
}

export type AppealRequest = ReturnType<typeof useAppealRequest>;
