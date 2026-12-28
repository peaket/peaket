// SCR-045 건 갱신: 배정·진행 중·해결과 남용 표시로 넘기기. 늘 읽은 판을 If-Match로 싣고, 먼저 고친 건이면 쓰던 메모를 남긴 채 다시 불러오기를 권한다(d5 §7.6).
import { caseAnswered } from './case-queries';
import { handoverErrorOf } from './entry-review';
import { isInquiryLinked } from './inquiry-retention';
import { decisionErrorOf, inquiryKindOf, type ReturnDecision } from './merch-return';
import { errorOf, ifMatchOf, type CaseView } from './live';
import { type CaseDesk, ops } from './use-case-desk';
import type { ResultNote } from './use-result-note';

export interface CasePatch {
  assignee?: string | null;
  status?: 'IN_PROGRESS' | 'RESOLVED';
  resultNote?: string;
  inquiryGeneral?: boolean;
}

export function useCaseUpdate({ desk, resultNote, setBusy }: { desk: CaseDesk; resultNote: ResultNote; setBusy(busy: boolean): void }) {
  const { client, setNotice, setStale, loadDetail, loadList, tellWriteFailure } = desk;
  const { note, setNote, showNoteError, checkNote } = resultNote;

  /** 갱신 하나. 성공하면 상세·목록을 서버 값으로 다시 그린다 */
  const patch = async (c: CaseView, version: number, body: CasePatch, done: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const { updateOpsCase } = await ops();
      const r = await updateOpsCase(c.caseId, body, { headers: { 'If-Match': ifMatchOf(version) } });
      await caseAnswered(client, c.caseId, r.data, r.headers.get('etag'));
      if (body.status === 'RESOLVED') setNote('');
      // 문의를 닫아 지우는 날이 정해졌으니 상세를 다시 읽는다
      if (body.status === 'RESOLVED' && isInquiryLinked(inquiryKindOf(c))) await loadDetail();
      setNotice({ tone: 'ok', text: done });
      await loadList();
    } catch (e) {
      const mapped = errorOf(e as never);
      if (mapped.kind === 'stale' || mapped.kind === 'precondition-required') setStale(true);
      else if (mapped.kind === 'note-required') showNoteError(mapped.text);
      else await tellWriteFailure(e, mapped);
    } finally {
      setBusy(false);
    }
  };

  return {
    patch,
    /** general: 계약·분쟁과 관계없는 문의라는 확인(1년 보관, ADR-0551) */
    resolve: (c: CaseView, version: number, general: boolean) => {
      if (!checkNote()) return;
      const body: CasePatch = { status: 'RESOLVED', resultNote: note, ...(c.kind === 'INQUIRY' && general ? { inquiryGeneral: true } : {}) };
      void patch(c, version, body, isInquiryLinked(inquiryKindOf(c)) ? '문의를 닫고 해결했습니다' : '해결로 닫았습니다');
    },
    /** 굿즈 반품을 인정하거나 거절을 확정한다(ADR-0628). 같은 판단을 다시 보내도 한 번만 처리된다 */
    decideReturn: async (c: CaseView, version: number, decision: ReturnDecision, reason: string) => {
      setBusy(true);
      setNotice(null);
      try {
        const { createOpsCaseMerchReturnDecision } = await ops();
        await createOpsCaseMerchReturnDecision(c.caseId, { decision, reason }, { headers: { 'If-Match': ifMatchOf(version) } });
        await loadDetail();
        setNotice({ tone: 'ok', text: decision === 'ACCEPT' ? '반품을 인정했습니다. 환급이 곧 시작됩니다' : '반품 거절을 확정했습니다' });
        await loadList();
      } catch (e) {
        const p = decisionErrorOf(e);
        setNotice({ tone: 'bad', text: p.text });
        if (p.reload) setStale(true);
      } finally {
        setBusy(false);
      }
    },
    /** 현장 확인 건을 남용 표시로 넘긴다(GAT-310, ADR-0532). 다시 눌러도 서버가 같은 표시를 답한다 */
    handOverToAbuseFlag: async (c: CaseView, version: number, reason: string) => {
      setBusy(true);
      setNotice(null);
      try {
        const { createOpsCaseAbuseFlagHandover } = await ops();
        await createOpsCaseAbuseFlagHandover(c.caseId, { reason }, { headers: { 'If-Match': ifMatchOf(version) } });
        await loadDetail();
        await loadList();
      } catch (e) {
        const p = handoverErrorOf(e);
        setNotice({ tone: 'bad', text: p.text });
        if (p.reload) setStale(true);
      } finally {
        setBusy(false);
      }
    },
  };
}
