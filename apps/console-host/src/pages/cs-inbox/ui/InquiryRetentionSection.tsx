// SCR-045 문의 보전 표시의 저장: 분쟁·수사가 끝날 때까지 문의를 지우지 않게 표시하거나 푼다(ADR-0551).
import { useState } from 'react';
import { retentionAnswered } from '../model/case-queries';
import { holdProblem, type InquiryHold, type InquiryRetention } from '../model/inquiry-retention';
import { errorOf, ifMatchOf, type CaseView } from '../model/live';
import { type CaseDesk, ops } from '../model/use-case-desk';
import { InquiryRetentionPanel } from './InquiryRetentionPanel';

export function InquiryRetentionSection({ c, version, retention, editable, desk }: { c: CaseView; version: number; retention: InquiryRetention; editable: boolean; desk: CaseDesk }) {
  const { client, setNotice, setStale } = desk;
  const [holdBusy, setHoldBusy] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);

  const saveHold = async (hold: InquiryHold | null) => {
    setHoldBusy(true);
    setHoldError(null);
    try {
      const { putOpsCaseInquiryHold } = await ops();
      const r = await putOpsCaseInquiryHold(c.caseId, { hold }, { headers: { 'If-Match': ifMatchOf(version) } });
      retentionAnswered(client, c.caseId, r.data, r.headers.get('etag'));
      setNotice({ tone: 'ok', text: hold ? '보전 표시를 했습니다. 풀 때까지 이 문의를 지우지 않습니다' : '보전 표시를 풀었습니다' });
    } catch (e) {
      if (errorOf(e as never).kind === 'stale') setStale(true);
      setHoldError(holdProblem(e));
    } finally {
      setHoldBusy(false);
    }
  };

  // 서버의 표시가 바뀌면 고르기 칸을 그 값에서 다시 시작한다
  return <InquiryRetentionPanel key={retention.hold ?? ''} retention={retention} editable={editable} busy={holdBusy} error={holdError} onSave={(hold) => void saveHold(hold)} />;
}
