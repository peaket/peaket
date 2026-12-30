// 인시던트 선언 대화상자(POL-022, C-T34). 할 일에서 열면 그 명령의 시각이 채워져 있다.
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { OpsIncident } from '@peaket/api-client/model';
import { typeLabel } from '@/entities/command';
import { failureOf } from '@/shared/api/ops-read';
import { useSendOnce } from '@/shared/api/send-once';
import { isOutcomeUnknown, OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { fromKstInput, toKstInput } from '@/shared/lib/kst-input';
import { Overlay } from '@/shared/ui/Overlay';
import { declareIncident, incidentProblemText, incidentsChanged } from '../../../model/incident-queries';

const SUMMARY_MAX = 500;

export interface DeclareDialogProps {
  eventId: string;
  /** 선언할 일. 없으면 사람이 알아챈 일을 새로 선언한다 */
  todo: OpsIncident | null;
  onClose(): void;
}

export function DeclareDialog({ eventId, todo, onClose }: DeclareDialogProps) {
  const client = useQueryClient();
  const sendOnce = useSendOnce();
  const [summary, setSummary] = useState('');
  const [noticedAt, setNoticedAt] = useState(() => toKstInput(todo?.occurredAt ?? new Date().toISOString()));
  const [isFromOutside, setFromOutside] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [isSending, setSending] = useState(false);
  const noticedIso = fromKstInput(noticedAt);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (summary.trim() === '' || !noticedIso) return;
    const input = { summary: summary.trim(), noticedAt: noticedIso, isReportedFromOutside: isFromOutside, ...(todo?.commandId ? { commandId: todo.commandId } : { eventId }) };
    setSending(true);
    setFailure(null);
    try {
      await sendOnce(input, (key) => declareIncident(input, key));
      onClose();
    } catch (error) {
      setFailure(isOutcomeUnknown(error) ? OUTCOME_UNKNOWN_TEXT : incidentProblemText(failureOf(error)));
      setSending(false);
    }
    void incidentsChanged(client);
  };

  return (
    <Overlay onClose={isSending ? undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="incident-h" aria-describedby="incident-d" onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id="incident-h">
          인시던트 선언
        </h2>
        <p className="t-sm" id="incident-d">
          {todo ? `'${typeLabel(todo.commandType ?? '')}' 명령은 선언하는 일입니다. ` : ''}선언하면 그때의 데이터베이스 상태를 떠 두고, 이 화면에서 사후 분석 초안을 받을 수 있습니다. 끝난 뒤 48시간 안에 초안을 마칩니다.
        </p>
        <label className="field">
          <span className="label">무슨 일인가(필수)</span>
          <textarea className="textarea" rows={3} maxLength={SUMMARY_MAX} value={summary} onChange={(e) => setSummary(e.currentTarget.value)} />
          <span className="t-xs muted">이름이나 연락처는 적지 않습니다.</span>
        </label>
        <label className="field">
          <span className="label">이상을 안 시각(한국 시각)</span>
          <input className="input" type="datetime-local" value={noticedAt} onChange={(e) => setNoticedAt(e.currentTarget.value)} />
        </label>
        <label className="row t-sm" style={{ gap: 8 }}>
          <input className="cb" type="checkbox" checked={isFromOutside} onChange={(e) => setFromOutside(e.currentTarget.checked)} />
          고객이나 파트너, SNS에서 먼저 알려 왔습니다
        </label>
        {failure ? (
          <p className="error-msg" role="alert">
            {failure}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" disabled={isSending} onClick={onClose}>
            닫기
          </button>
          <button className="btn btn-primary" type="submit" disabled={isSending || summary.trim() === '' || !noticedIso}>
            {isSending ? '선언하는 중…' : '선언하기'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
