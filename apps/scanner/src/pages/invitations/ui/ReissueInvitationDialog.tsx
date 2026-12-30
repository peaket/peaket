// 이미 준 초대권의 표를 다시 뽑을 때 먼저 묻는다(현장 책임자). 앞서 준 표는 쓸 수 없게 된다.
import { useState } from "react";
import { Dialog } from "@peaket/ds/Dialog";
import { REISSUE_REASONS } from "../../../features/box-office";
import type { TicketReissueReason } from "../../../shared/api/client";

export interface ReissueInvitationDialogProps {
  seatLabel: string;
  isLocked: boolean;
  onClose(): void;
  onSubmit(reason: TicketReissueReason): void;
}

export function ReissueInvitationDialog({ seatLabel, isLocked, onClose, onSubmit }: ReissueInvitationDialogProps) {
  const [reason, setReason] = useState<TicketReissueReason>("LOST");
  return (
    <Dialog
      open
      onClose={onClose}
      title="표를 다시 뽑을까요?"
      description={`${seatLabel}. 이름과 좌석을 다시 확인해 주세요. 앞서 드린 표는 쓸 수 없게 됩니다.`}
      align="start"
      actions={
        <>
          <button className="btn btn-outline btn-lg" type="button" onClick={onClose}>
            닫기
          </button>
          <button className="btn btn-primary btn-lg" type="button" disabled={isLocked} onClick={() => onSubmit(reason)}>
            새 표 만들기
          </button>
        </>
      }
    >
      <fieldset className="col" style={{ gap: 4, border: 0, padding: 0 }}>
        <legend className="label">까닭</legend>
        {REISSUE_REASONS.map((r) => (
          <label className="check-row" key={r.code} style={{ minHeight: 44, alignItems: "center" }}>
            <input className="rd" type="radio" name="inv-reissue" checked={reason === r.code} onChange={() => setReason(r.code)} />
            {r.label}
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}
