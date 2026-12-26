// SCR-071 사건 고치기: 메모·조사관 의견·구성원 제외·소명/이의 판단의 입력과 보내기.
import { useEffect, useState } from 'react';
import type { CaseDetail } from './investigation-case';
import { investigations, type CaseDesk } from './use-case-desk';

export type Decision = 'ACCEPTED' | 'REJECTED';

export function useCaseEdit({ caseId, setMessage, load, tellWriteProblem }: CaseDesk, detail: CaseDetail | null, detailReadAt: number) {
  const [note, setNote] = useState('');
  const [opinion, setOpinion] = useState('');
  const [removal, setRemoval] = useState<string[]>([]);
  const [appealDecision, setAppealDecision] = useState<Record<string, Decision>>({});
  const [objectionDecision, setObjectionDecision] = useState<Record<string, Decision>>({});

  // 사건을 새로 읽을 때마다 의견 칸을 그 판의 글로 되돌린다(저절로 다시 읽지 않으므로 쓰던 글을 덮지 않는다)
  useEffect(() => {
    if (detail) setOpinion(detail.investigatorOpinion ?? '');
  }, [detailReadAt]);

  /** 바꾼 칸만 싣는다 */
  const bodyOf = (loaded: CaseDetail): Record<string, unknown> => {
    const body: Record<string, unknown> = {};
    if (note.trim() !== '') body.note = note.trim();
    if (opinion !== (loaded.investigatorOpinion ?? '')) body.investigatorOpinion = opinion;
    if (removal.length > 0) body.removeMembers = removal.map((accountId) => ({ accountId, reason: note.trim() || '조사관 제외' }));
    const appeals = Object.entries(appealDecision).map(([accountId, decision]) => ({ accountId, decision, reason: note.trim() || '소명 판단' }));
    const objections = Object.entries(objectionDecision).map(([accountId, decision]) => ({ accountId, decision, reason: note.trim() || '이의 판단' }));
    if (appeals.length > 0) body.appealDecisions = appeals;
    if (objections.length > 0) body.objectionDecisions = objections;
    return body;
  };

  /** If-Match에 읽은 판(version)을 붙여 다른 사람이 먼저 고친 경우를 서버가 거절하게 한다 */
  const save = async () => {
    if (!detail) return;
    const body = bodyOf(detail);
    if (Object.keys(body).length === 0) {
      setMessage('바꿀 내용을 적어 주세요');
      return;
    }
    try {
      const { updateOpsFraudCase } = await investigations();
      await updateOpsFraudCase(caseId, body as never, { headers: { 'if-match': `"${detail.version}"`, 'idempotency-key': crypto.randomUUID() } } as never);
      setRemoval([]);
      setAppealDecision({});
      setObjectionDecision({});
      setNote('');
      await load();
    } catch (e) {
      await tellWriteProblem(e);
    }
  };

  return {
    note,
    setNote,
    opinion,
    setOpinion,
    removal,
    remove: (accountId: string, isOn: boolean) => setRemoval((xs) => (isOn ? [...xs, accountId] : xs.filter((x) => x !== accountId))),
    appealDecision,
    decideAppeal: (accountId: string, decision: Decision) => setAppealDecision((xs) => ({ ...xs, [accountId]: decision })),
    objectionDecision,
    decideObjection: (accountId: string, decision: Decision) => setObjectionDecision((xs) => ({ ...xs, [accountId]: decision })),
    save,
  };
}

export type CaseEdit = ReturnType<typeof useCaseEdit>;
