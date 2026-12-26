// SCR-045 추가 검증 이의의 결정(F-06-7 GAT-280, B-T28 ⑦, d5 §7.6). 요청 키는 대화상자를 열 때 하나 만들고,
// 네트워크 실패·503·처리 중 뒤 다시 누르면 같은 키, 성공·그 밖 4xx 뒤에는 버린다(decisionKeyAfter).
import { useRef, useState } from 'react';
import { decisionKeyAfter, errorOf, ifMatchOf, type CaseView, type ProblemLike } from './live';
import { type CaseDesk, ops } from './use-case-desk';
import type { ResultNote } from './use-result-note';

export type AppealOutcome = 'ACCEPTED' | 'REJECTED';
/** 이의 결정 확인 대화상자(처리 중 안내가 있으면 그 글) */
export type DecisionDialog = { outcome: AppealOutcome; pending: string | null };

export function useAppealDecision({ desk, resultNote, setBusy }: { desk: CaseDesk; resultNote: ResultNote; setBusy(busy: boolean): void }) {
  const { setNotice, setStale, loadDetail, loadList, tellWriteFailure } = desk;
  const { note, showNoteError, checkNote } = resultNote;
  const [dialog, setDialog] = useState<DecisionDialog | null>(null);
  const decisionKey = useRef<string | null>(null);

  /** 이의 결정 하나. 202 뒤 상세·목록을 다시 읽어 패널을 결과로 바꾼다 */
  const decide = async (c: CaseView, version: number, outcome: AppealOutcome) => {
    if (note.trim() === '') {
      setDialog(null);
      showNoteError('결과 메모를 적어 주세요');
      return;
    }
    const key = decisionKey.current ?? crypto.randomUUID();
    decisionKey.current = key;
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsCaseVerificationAppealDecision } = await ops();
      await createOpsCaseVerificationAppealDecision(c.caseId, { outcome, resultNote: note }, { headers: { 'If-Match': ifMatchOf(version), 'Idempotency-Key': key } });
      decisionKey.current = decisionKeyAfter(key, { status: 202 });
      setDialog(null);
      setNotice({ tone: 'ok', text: outcome === 'ACCEPTED' ? '이의를 인정했습니다. 반영 상태는 아래에서 봅니다' : '이의를 기각했습니다. 반영 상태는 아래에서 봅니다' });
      await loadDetail();
      await loadList();
    } catch (e) {
      const problemOf = e as ProblemLike | null | undefined;
      const status = typeof problemOf?.status === 'number' ? problemOf.status : 0;
      decisionKey.current = decisionKeyAfter(key, { status, ...(typeof problemOf?.type === 'string' ? { type: problemOf.type } : {}) });
      const mapped = errorOf(e as never);
      // 처리 중: 대화상자 안 안내와 [다시 불러오기]이고 같은 키를 지킨다(d5 §7.6 '이의 결정 처리 중')
      if (mapped.kind === 'in-progress') {
        setDialog({ outcome, pending: mapped.text });
        return;
      }
      setDialog(null);
      if (mapped.kind === 'stale' || mapped.kind === 'precondition-required') setStale(true);
      else if (mapped.kind === 'note-required') showNoteError(mapped.text);
      else await tellWriteFailure(e, mapped);
    } finally {
      setBusy(false);
    }
  };

  return {
    dialog,
    closeDecision: () => setDialog(null),
    /** [이의 인정]·[이의 기각]: 메모가 없으면 대화상자를 열지 않고 오류 요약으로 간다(d5 §7.6 '이의 결정 확인') */
    openDecision: (outcome: AppealOutcome) => {
      if (!checkNote()) return;
      if (decisionKey.current === null) decisionKey.current = crypto.randomUUID();
      setDialog({ outcome, pending: null });
    },
    decide,
  };
}
