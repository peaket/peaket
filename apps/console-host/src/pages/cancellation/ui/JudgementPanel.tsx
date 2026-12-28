// SCR-047 ② 판정. 칸은 열 때 받은 값으로 채운다. 판정의 답이 와도 쓰던 글을 덮지 않고, 사람이 새로 고치면 부르는 쪽이 key를 바꿔 다시 채운다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import { BigScreenNote } from '@/features/screen-access';
import { cancellationAnswered } from '../model/cancellation-queries';
import { faultLabel } from '../model/labels';
import type { DetailView } from '../model/live';
import type { CancellationDesk } from '../model/use-cancellation-desk';
import { FanNoticePreview } from './FanNoticePreview';
import { RejectDialog } from './RejectDialog';

const FAULTS: readonly { value: 'ORGANIZER' | 'FORCE_MAJEURE' | 'CONTENT_CHANGE'; label: string }[] = [
  { value: 'ORGANIZER', label: '주최 측 귀책' },
  { value: 'FORCE_MAJEURE', label: '불가항력' },
  { value: 'CONTENT_CHANGE', label: '공연 내용 변경' },
];
const JUDGEABLE = ['REQUESTED', 'JUDGED', 'PENDING_APPROVAL'];

export interface JudgementPanelProps {
  detail: DetailView;
  /** 결정에 쓰는 상태. 다시 읽지 못했으면 UNKNOWN이다 */
  status: string;
  role: ConsoleRole;
  isPhone: boolean;
  desk: CancellationDesk;
}

export function JudgementPanel({ detail, status, role, isPhone, desk }: JudgementPanelProps) {
  const isOpen = JUDGEABLE.includes(detail.status);
  const canJudge = role === 'commander' && isOpen;
  return (
    <section className="widget" aria-labelledby="h-judge">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-judge">
          ② 판정
        </h2>
      </div>
      <div className="widget-body" style={{ gap: 12 }}>
        {canJudge && !isPhone ? <JudgementForm detail={detail} isLocked={!JUDGEABLE.includes(status)} desk={desk} /> : <JudgementFacts detail={detail} />}
        {canJudge && isPhone ? <BigScreenNote what="판정과 판정 전 반려" /> : null}
        {isOpen && role !== 'commander' ? <p className="hint">판정과 판정 전 반려는 commander가 합니다.</p> : null}
      </div>
    </section>
  );
}

function JudgementFacts({ detail }: { detail: DetailView }) {
  if (!detail.fault) return <p className="t-sm muted">아직 판정하지 않았습니다.</p>;
  return (
    <>
      <dl className="kv cs-cancel-facts">
        <dt>귀책</dt>
        <dd>{faultLabel(detail.fault)}</dd>
        <dt>판정 사유(내부)</dt>
        <dd>{detail.judgementReason ?? '—'}</dd>
        <dt>팬 통지 사유</dt>
        <dd>{detail.fanNoticeReason ?? '—'}</dd>
      </dl>
      <FanNoticePreview detail={detail} fault={detail.fault} reason={detail.fanNoticeReason ?? ''} />
    </>
  );
}

function JudgementForm({ detail, isLocked, desk }: { detail: DetailView; isLocked: boolean; desk: CancellationDesk }) {
  const { setNotice, busy, setBusy, tellWriteProblem } = desk;
  const client = useQueryClient();
  const [fault, setFault] = useState(detail.fault ?? 'ORGANIZER');
  const [reason, setReason] = useState('');
  const [fanNotice, setFanNotice] = useState(detail.fanNoticeReason ?? '');
  const [issue, setIssue] = useState<string | null>(null);
  const [isRejecting, setRejecting] = useState(false);
  const isDisabled = isLocked || busy !== null;

  const saveJudgement = async () => {
    // 팬 통지 사유는 서버 필수(1~200자)다. 빈 값을 보내 400을 받지 않고 여기서 막는다(RV-06)
    const missing = (!reason.trim() && '판정 사유를 적어 주세요') || (!fanNotice.trim() && '팬 통지 사유를 적어 주세요') || null;
    setIssue(missing);
    if (missing) return;
    setBusy('judge');
    setNotice(null);
    try {
      const { createOpsEventCancellationJudgement } = await import('@peaket/api-client/endpoints/ops');
      const r = await createOpsEventCancellationJudgement(detail.requestId, { fault, reason: reason.trim(), fanNoticeReason: fanNotice.trim() });
      cancellationAnswered(client, detail.requestId, r.data);
      setNotice({ tone: 'ok', text: '판정을 저장하고 미리보기를 계산했습니다. 판정자가 아닌 operator·commander가 확정해야 합니다.' });
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <fieldset className="col" style={{ gap: 8 }}>
        <legend className="label">귀책 (필수)</legend>
        {FAULTS.map((f) => (
          <label className="check-row" key={f.value} htmlFor={`fault-${f.value}`}>
            <input className="rd" id={`fault-${f.value}`} type="radio" name="judge-fault" value={f.value} checked={fault === f.value} onChange={() => setFault(f.value)} disabled={isDisabled} />
            {f.label}
          </label>
        ))}
      </fieldset>
      <label className="field">
        <span className="label">판정 사유 (내부, 필수)</span>
        <textarea className="input" rows={3} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} disabled={isDisabled} />
        {detail.judgementReason ? <span className="hint">지난 판정: {detail.judgementReason}</span> : null}
      </label>
      <label className="field">
        <span className="label">팬 통지 사유 (필수, 200자까지)</span>
        <textarea className="input" rows={2} value={fanNotice} maxLength={200} onChange={(e) => setFanNotice(e.target.value)} disabled={isDisabled} />
        <span className="hint">확정하면 팬에게 가는 안내에 그대로 들어갑니다. 내부 판정 사유와 따로 씁니다.</span>
      </label>
      <FanNoticePreview detail={detail} fault={fault} reason={fanNotice} />
      {issue ? (
        <p className="error-msg" role="alert">
          {issue}
        </p>
      ) : null}
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        {detail.status === 'REQUESTED' ? (
          <button className="btn btn-outline" type="button" onClick={() => setRejecting(true)} disabled={isDisabled}>
            반려
          </button>
        ) : null}
        <button className="btn btn-primary" type="button" onClick={() => void saveJudgement()} disabled={isDisabled}>
          {busy === 'judge' ? '저장 중…' : '판정 저장'}
        </button>
      </div>
      {isRejecting ? <RejectDialog requestId={detail.requestId} isJudged={false} desk={desk} onClose={() => setRejecting(false)} /> : null}
    </>
  );
}
