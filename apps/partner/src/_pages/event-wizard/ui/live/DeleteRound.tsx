'use client';
// 승인된 적이 없는 회차 지우기(openapi DELETE /v1/partner/events/{eventId}, docs/planning/03 §2.14, ADR-0696).
import { useState } from 'react';
import { deletePartnerEvent } from '@/shared/api/partner-live';
import { useSending } from '@/shared/lib/use-sending';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { roundDeleteProblemOf } from '../../model/edit-rounds';

export function DeleteRound({ no, eventId, disabled, onDeleted }: { no: number; eventId: string; disabled?: boolean; onDeleted: () => void }) {
  const [isConfirming, setIsConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { isSending, send } = useSending();

  async function remove() {
    setProblem(null);
    try {
      await deletePartnerEvent(eventId);
      onDeleted();
    } catch (e: unknown) {
      const failure = roundDeleteProblemOf(e);
      setProblem(failure.text);
      if (failure.reload) onDeleted();
    } finally {
      setIsConfirming(false);
    }
  }

  return (
    <>
      {problem ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {problem}
        </span>
      ) : null}
      <button className="btn btn-ghost btn-sm" type="button" disabled={disabled || isSending} onClick={() => setIsConfirming(true)}>
        {no}회차 지우기
      </button>
      {isConfirming ? (
        <ConfirmDialog title={`${no}회차를 지웁니다`} confirmLabel="회차 지우기" isBusy={isSending} onConfirm={() => void send(remove)} onCancel={() => setIsConfirming(false)}>
          <p>아직 판매 승인을 받지 않은 회차라 팬에게 알릴 것은 없습니다. 지운 회차는 되돌릴 수 없습니다.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
