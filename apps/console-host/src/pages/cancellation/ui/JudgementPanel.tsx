// SCR-047 ② 판정과 반려. 칸은 열 때 받은 값으로 채운다. 판정의 답이 와도 쓰던 글을 덮지 않고, 사람이 새로 고치면 부르는 쪽이 key를 바꿔 다시 채운다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { cancellationAnswered } from '../model/cancellation-queries';
import type { DetailView } from '../model/live';
import type { CancellationDesk } from '../model/use-cancellation-desk';

const FAULTS: readonly { value: 'ORGANIZER' | 'FORCE_MAJEURE' | 'CONTENT_CHANGE'; label: string }[] = [
  { value: 'ORGANIZER', label: '주최 측 귀책' },
  { value: 'FORCE_MAJEURE', label: '불가항력' },
  { value: 'CONTENT_CHANGE', label: '공연 내용 변경' },
];

export interface JudgementPanelProps {
  detail: DetailView;
  /** 지금 상태와 역할로 판정·반려할 수 있는가 */
  canJudgeNow: boolean;
  canReject: boolean;
  desk: CancellationDesk;
}

export function JudgementPanel({ detail, canJudgeNow, canReject, desk }: JudgementPanelProps) {
  const { setNotice, busy, setBusy, refreshAfter, tellWriteProblem } = desk;
  const client = useQueryClient();
  const [fault, setFault] = useState(detail.fault ?? 'ORGANIZER');
  const [reason, setReason] = useState('');
  const [fanNotice, setFanNotice] = useState(detail.fanNoticeReason ?? '');
  const [rejectReason, setRejectReason] = useState('');

  const saveJudgement = async () => {
    if (!reason.trim()) {
      setNotice({ tone: 'bad', text: '판정 사유를 적어 주세요' });
      return;
    }
    // 팬 통지 사유는 서버 필수(z.string().min(1).max(200))다. 빈 값을 보내 400을 받지 않고 칸 오류로 막는다(RV-06)
    if (!fanNotice.trim()) {
      setNotice({ tone: 'bad', text: '팬 통지 사유를 적어 주세요' });
      return;
    }
    setBusy('judge');
    setNotice(null);
    try {
      const [{ createOpsEventCancellationJudgement }] = await Promise.all([import('@peaket/api-client/endpoints/ops')]);
      const r = await createOpsEventCancellationJudgement(detail.requestId, { fault, reason: reason.trim(), fanNoticeReason: fanNotice.trim() });
      cancellationAnswered(client, detail.requestId, r.data);
      setNotice({ tone: 'ok', text: '판정을 저장하고 미리보기를 계산했습니다. 판정자가 아닌 operator·commander가 확정해야 합니다.' });
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setBusy(null);
    }
  };

  const reject = async () => {
    if (!rejectReason.trim()) {
      setNotice({ tone: 'bad', text: '반려 사유를 적어 주세요' });
      return;
    }
    setBusy('reject');
    setNotice(null);
    try {
      const [{ createOpsEventCancellationRejection }] = await Promise.all([import('@peaket/api-client/endpoints/ops')]);
      await createOpsEventCancellationRejection(detail.requestId, { reason: rejectReason.trim() });
      await refreshAfter('반려했습니다');
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="widget span-6" aria-labelledby="h-judge">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-judge">
          ② 판정
        </h2>
      </div>
      <div className="widget-body" style={{ gap: 12 }}>
        <fieldset className="col" style={{ gap: 8 }}>
          <legend className="label">귀책 (필수)</legend>
          {FAULTS.map((f) => (
            <label className="check-row" key={f.value} htmlFor={`fault-${f.value}`}>
              <input
                className="rd"
                id={`fault-${f.value}`}
                type="radio"
                name="judge-fault"
                value={f.value}
                checked={fault === f.value}
                onChange={() => setFault(f.value)}
                disabled={!canJudgeNow || busy !== null}
              />
              {f.label}
            </label>
          ))}
        </fieldset>
        <label className="field">
          <span className="label">판정 사유 (내부, 필수)</span>
          <textarea className="input" rows={3} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} disabled={!canJudgeNow || busy !== null} />
        </label>
        <label className="field">
          <span className="label">팬 통지 사유 (필수, 200자까지)</span>
          <textarea className="input" rows={2} value={fanNotice} maxLength={200} onChange={(e) => setFanNotice(e.target.value)} disabled={!canJudgeNow || busy !== null} />
          <span className="hint">확정되면 예매자 전원에게 환불 일정이 안내됩니다. 내부 판정 사유와 따로 씁니다.</span>
        </label>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-outline" type="button" onClick={() => void reject()} disabled={!canReject || busy !== null}>
            반려
          </button>
          <button className="btn btn-primary" type="button" onClick={() => void saveJudgement()} disabled={!canJudgeNow || busy !== null}>
            {busy === 'judge' ? '저장 중…' : '판정 저장'}
          </button>
        </div>
        {canReject ? (
          <label className="field">
            <span className="label">반려 사유 (반려할 때)</span>
            <input className="input" value={rejectReason} maxLength={1000} onChange={(e) => setRejectReason(e.target.value)} />
          </label>
        ) : null}
        {!canJudgeNow ? <p className="hint">판정은 commander가 하고, REQUESTED·JUDGED·PENDING_APPROVAL에서만 다시 할 수 있습니다.</p> : null}
      </div>
    </section>
  );
}
