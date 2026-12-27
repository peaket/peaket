'use client';
// SCR-023 상품 정산서 하나의 이의 제기(openapi createPartnerSettlementDispute).
// 이의를 같은 키로 다시 보내면 서버가 처음 답을 준다. 409는 다른 창이나 다른 사람이 먼저 냈다는 뜻일 수 있어 목록을 다시 읽어 본다.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ADMIN_ONLY_REASON } from '@/entities/partner-user';
import { useAdminGate } from '@/features/admin-only';
import { createSettlementDispute, type SettlementStatement } from '@/shared/api/partner-live';
import { isAnswerLost, isConflict } from '@/shared/api/problem';
import { settlementDisputed } from '@/shared/api/queries/merch';
import type { AttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { Modal } from '@/shared/ui/Modal';
import { canDispute, DISPUTE_REASONS, disputeFailureText, periodText, statementTitle, won } from '../../model/settlement-live';
import { NoticeBanner, type Notice } from './NoticeBanner';

export interface DisputeDialogProps {
  statement: SettlementStatement;
  keys: AttemptKeys;
  refresh: () => Promise<readonly SettlementStatement[] | null>;
  onClose: () => void;
  /** 창을 닫고 목록 위에 결과를 알린다 */
  onEnd: (notice: Notice) => void;
}

export function DisputeDialog({ statement, keys, refresh, onClose, onEnd }: DisputeDialogProps) {
  const queryClient = useQueryClient();
  const { noteRefusal } = useAdminGate();
  const [reasonCode, setReasonCode] = useState<(typeof DISPUTE_REASONS)[number]['code'] | null>(null);
  const [detail, setDetail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { isSending: busy, send } = useSending();
  const needDetail = reasonCode === 'OTHER';

  async function submit() {
    if (reasonCode === null) {
      setError('이의 사유를 골라 주세요.');
      return;
    }
    if (needDetail && !detail.trim()) {
      setError('그 밖의 사유는 설명을 적어야 보냅니다.');
      return;
    }
    const { statementId } = statement;
    if (!statementId) {
      setError('정산서 번호가 없어 이의를 낼 수 없습니다.');
      return;
    }
    const body = { reasonCode, ...(detail.trim() ? { detail: detail.trim() } : {}) };
    setError(null);
    try {
      await keys.send(statementId, JSON.stringify(body), (key) => createSettlementDispute(statementId, body, key));
    } catch (e) {
      await explain(e, statementId);
      return;
    }
    onEnd({ kind: 'ok', text: '이의를 접수했습니다. 그 정산서만 지급을 멈추고 PEAKET이 확인합니다.' });
    settlementDisputed(queryClient);
    void refresh();
  }

  async function explain(e: unknown, statementId: string) {
    if (noteRefusal(e)) {
      onEnd({ kind: 'error', text: `이의를 내지 못했습니다. ${ADMIN_ONLY_REASON}` });
      return;
    }
    const text = disputeFailureText(e);
    setError(text);
    if (!isAnswerLost(e) && !isConflict(e)) return;
    const now = (await refresh())?.find((s) => s.statementId === statementId);
    if (now?.status === 'DISPUTED') onEnd({ kind: 'ok', text: '이 정산서는 이의 처리 중입니다. 더 내지 않아도 됩니다.' });
    else if (now && !canDispute(now)) onEnd({ kind: 'error', text });
  }

  return (
    <Modal id="ps-dispute-live" defaultOpen labelledBy="pd-t" describedBy="pd-d" maxWidth={520} persistent={busy} onClose={onClose}>
      <h2 className="dialog-title" id="pd-t">
        상품 정산서 이의 제기
      </h2>
      <p className="t-sm muted" id="pd-d">
        {statementTitle(statement)} · {periodText(statement)} · 지급액 {won(statement.payoutAmount)}
      </p>
      <NoticeBanner notice={error === null ? null : { kind: 'error', text: error }} />
      <fieldset className="col" style={{ gap: 8 }} role="radiogroup" aria-labelledby="pd-code-l">
        <legend className="label" id="pd-code-l" style={{ marginBottom: 8 }}>
          이의 사유 (필수)
        </legend>
        {DISPUTE_REASONS.map((r) => (
          <label key={r.code} className="check-row" style={{ alignItems: 'flex-start' }}>
            <input className="rd" type="radio" name="pd-code" checked={reasonCode === r.code} onChange={() => setReasonCode(r.code)} />
            <span className="col" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{r.label}</span>
              <span className="t-xs muted">{r.help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label className="label" htmlFor="pd-detail">
          설명 {needDetail ? '(필수)' : '(선택)'}
        </label>
        <textarea className="textarea" id="pd-detail" style={{ minHeight: 96 }} value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={2000} />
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
