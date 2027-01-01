// No-Go 뒤 '대기열 들여보내기 멈춤'과 '대기실 공지'를 한 번에 보내는 대화상자(C-T25 ②, ADR-0677 결정 3).
// 판정은 아무것도 멈추지 않는다. 멈추려면 사람이 여기서 보내야 하고, 보내지 않으면 오픈은 예정대로다.
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { NextNoticeSelect } from '@/entities/command';
import { Overlay } from '@/shared/ui/Overlay';
import { useApprovedNotices, useEntryHold, type HoldStep, type StepResult } from '../../model/use-entry-hold';

/** 명령 사유의 상한(openapi Command.reason) */
const REASON_MAX = 2000;
const STEP_NAMES: Record<HoldStep, string> = { pause: '대기열 들여보내기 멈춤', notice: '대기실 공지' };
const STEPS = Object.keys(STEP_NAMES) as HoldStep[];

function StepLine({ step, result }: { step: HoldStep; result: StepResult }) {
  return result.isSent ? (
    <p className="t-sm" role="status">{`${STEP_NAMES[step]}: 보냈습니다`}</p>
  ) : (
    <p className="error-msg" role="alert">{`${STEP_NAMES[step]}: ${result.problem}`}</p>
  );
}

export interface EntryHoldDialogProps {
  eventId: string;
  /** 처음 사유(실패한 점검 항목) */
  defaultReason: string;
  onClose: () => void;
}

export function EntryHoldDialog({ eventId, defaultReason, onClose }: EntryHoldDialogProps) {
  const { notices, isPending } = useApprovedNotices();
  const { isSending, results, send } = useEntryHold(eventId);
  const [reason, setReason] = useState(defaultReason);
  const [templateId, setTemplateId] = useState('');
  const [nextNoticeAt, setNextNoticeAt] = useState('');
  const hasTried = Object.keys(results).length > 0;
  const isDone = results.pause?.isSent === true && (templateId === '' || results.notice?.isSent === true);
  const isReady = reason.trim() !== '' && !isSending && !isDone;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (isReady) void send({ reason: reason.trim(), templateId, nextNoticeAt });
  };
  return (
    <Overlay onClose={isSending ? undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="hold-h" aria-describedby="hold-d" onSubmit={submit}>
        <h2 className="dialog-title" id="hold-h">
          들여보내기를 멈추고 대기실에 알리기
        </h2>
        <div className="col t-sm" id="hold-d" style={{ gap: 6 }}>
          <p className="fw-b">판정만으로는 아무것도 멈추지 않습니다. 보내지 않으면 오픈은 예정대로 열립니다.</p>
          <p>10분 뒤 이 점검의 필수 항목이 모두 통과하고 서버와 결제가 정상이면 저절로 풀립니다. 아니면 멈춘 채로 두고 담당자를 부릅니다. 정상이어도 더 멈춰 두려면 운영 명령에서 늘려 주세요. 순번 뽑기는 예정대로 하므로 순서는 바뀌지 않습니다.</p>
        </div>
        <label className="field">
          <span className="label">사유(필수)</span>
          <textarea className="textarea" rows={3} maxLength={REASON_MAX} value={reason} disabled={hasTried} onChange={(e) => setReason(e.currentTarget.value)} />
        </label>
        <label className="field">
          <span className="label">대기실에 띄울 승인된 문구</span>
          <select className="input" value={templateId} disabled={hasTried || notices.length === 0} onChange={(e) => setTemplateId(e.currentTarget.value)}>
            <option value="">공지 없이 멈춤만 보내기</option>
            {notices.map((n) => (
              <option key={n.templateId} value={n.templateId}>
                {n.title}
              </option>
            ))}
          </select>
          {!isPending && notices.length === 0 ? (
            <span className="hint">
              고를 수 있는 문구가 없습니다. <Link to="/notices">공지 관리</Link>에서 먼저 승인해 주세요.
            </span>
          ) : null}
        </label>
        {templateId ? <NextNoticeSelect value={nextNoticeAt} isDisabled={hasTried} onChange={setNextNoticeAt} /> : null}
        {STEPS.map((step) => (results[step] ? <StepLine key={step} step={step} result={results[step]} /> : null))}
        <div className="dialog-actions">
          <button className="btn btn-secondary" type="button" onClick={onClose} disabled={isSending}>
            {isDone ? '닫기' : '보내지 않고 닫기'}
          </button>
          {isDone ? null : (
            <button className="btn btn-danger" type="submit" disabled={!isReady}>
              {isSending ? '보내는 중…' : hasTried ? '못 보낸 것 다시 보내기' : templateId ? '멈춤과 공지 보내기' : '멈춤 보내기'}
            </button>
          )}
        </div>
      </form>
    </Overlay>
  );
}
