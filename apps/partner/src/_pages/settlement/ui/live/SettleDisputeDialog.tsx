'use client';
// SCR-027 정산서 하나의 이의 제기(openapi createPartnerSettlementDispute). 답을 잃고 다시 보내면 처음 Idempotency-Key를 쓴다.
import { useState } from 'react';
import { useAdminGate } from '@/features/admin-only';
import { createSettlementDispute } from '@/shared/api/partner-live';
import { isAnswerLost, isProblem } from '@/shared/api/problem';
import type { AttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { Modal } from '@/shared/ui/Modal';
import { DISPUTE_ANSWER_LOST, DISPUTE_REASONS, disputeProblemMessage, type DisputeReasonCode, type SettleItemView } from '../../model/settle-live';

export interface SettleDisputeDialogProps {
  item: SettleItemView;
  /** 창을 닫았다 다시 열어도 답을 잃은 이의의 키가 남도록 부르는 쪽이 갖는다 */
  keys: AttemptKeys;
  onClose: () => void;
  onDone: () => void;
  /** 역할이 모자라 거절됐다. 창을 닫고 까닭을 화면에 알린다 */
  onRefused: (text: string) => void;
}

export function SettleDisputeDialog({ item, keys, onClose, onDone, onRefused }: SettleDisputeDialogProps) {
  const { noteRefusal } = useAdminGate();
  const [reasonCode, setReasonCode] = useState<DisputeReasonCode | null>(null);
  const [detail, setDetail] = useState('');
  const { isSending: busy, send } = useSending();
  const [error, setError] = useState<string | null>(null);
  const needDetail = reasonCode === 'OTHER';

  async function submit() {
    if (reasonCode === null) {
      setError('이의 사유를 골라 주세요');
      return;
    }
    if (needDetail && !detail.trim()) {
      setError(disputeProblemMessage({ status: 422 }));
      return;
    }
    setError(null);
    try {
      const body = { reasonCode, ...(detail.trim() ? { detail: detail.trim() } : {}) };
      await keys.send(item.statementId, JSON.stringify(body), (key) => createSettlementDispute(item.statementId, body, key));
      onDone();
    } catch (e) {
      const text = isAnswerLost(e) || !isProblem(e) ? DISPUTE_ANSWER_LOST : disputeProblemMessage(e);
      if (noteRefusal(e)) onRefused(text);
      else setError(text);
    }
  }

  return (
    <Modal id="settle-dispute-live" defaultOpen persistent labelledBy="sd-t" describedBy="sd-d" maxWidth={520}>
      <h2 className="dialog-title" id="sd-t">
        정산서 이의 제기
      </h2>
      <p className="t-sm muted" id="sd-d">
        {item.storeTitle} · 지급액 {item.amounts.payout}
        {item.disputeDueText ? ` · 이의 기한 ${item.disputeDueText}` : ''}
      </p>
      {error ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">{error}</div>
        </div>
      ) : null}
      <fieldset className="col" style={{ gap: 8 }} role="radiogroup" aria-labelledby="sd-code-l">
        <legend className="label" id="sd-code-l" style={{ marginBottom: 8 }}>
          이의 사유 (필수)
        </legend>
        {DISPUTE_REASONS.map((r) => (
          <label key={r.code} className="check-row" style={{ alignItems: 'flex-start' }}>
            <input className="rd" type="radio" name="sd-code" checked={reasonCode === r.code} onChange={() => setReasonCode(r.code)} />
            <span className="col" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{r.label}</span>
              <span className="t-xs muted">{r.help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label className="label" htmlFor="sd-detail">
          설명 {needDetail ? '(필수)' : '(선택)'}
        </label>
        <textarea className="textarea" id="sd-detail" style={{ minHeight: 96 }} value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={2000} />
      </div>
      <div className="dialog-actions">
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={onClose}>
          닫기
        </button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void send(submit)}>
          {busy ? <span className="spinner" aria-hidden="true" /> : null}
          이의 제기하기
        </button>
      </div>
    </Modal>
  );
}
