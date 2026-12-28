// 판매 취소와 표 다시 뽑기의 확인 창(현장에서 되돌릴 수 없는 일이라 먼저 묻는다)
import { useState } from "react";
import { Dialog } from "@peaket/ds/Dialog";
import { CANCEL_REASONS, REISSUE_REASONS, seatNamesOf } from "../../../features/box-office";
import type { TicketReissueReason, WalkupCancelReason, WalkupSale } from "../../../shared/api/client";

export function CancelDialog({ sale, isSeller, isLocked, onClose, onSubmit }: { sale: WalkupSale; isSeller: boolean; isLocked: boolean; onClose(): void; onSubmit(reason: WalkupCancelReason): void }) {
  // 매표 담당은 자기가 방금 잘못 판 것만 취소한다
  const reasons = isSeller ? CANCEL_REASONS.filter((r) => r.code === "MISTAKE") : CANCEL_REASONS;
  const [reason, setReason] = useState<WalkupCancelReason>("MISTAKE");
  const [isPaperReturned, setIsPaperReturned] = useState(false);
  return (
    <Dialog
      open
      onClose={onClose}
      title="이 판매를 취소할까요?"
      description={`${seatNamesOf(sale)} 전체를 취소합니다. 돈은 결제한 카드로만 돌려줍니다.`}
      align="start"
      actions={
        <>
          <button className="btn btn-outline btn-lg" type="button" onClick={onClose}>
            닫기
          </button>
          <button className="btn btn-danger btn-lg" type="button" disabled={isLocked || !isPaperReturned} onClick={() => onSubmit(reason)}>
            판매 취소
          </button>
        </>
      }
    >
      <fieldset className="col" style={{ gap: 4, border: 0, padding: 0 }}>
        <legend className="label">까닭</legend>
        {reasons.map((r) => (
          <label className="check-row" key={r.code} style={{ minHeight: 44, alignItems: "center" }}>
            <input className="rd" type="radio" name="bx-cancel" checked={reason === r.code} onChange={() => setReason(r.code)} />
            <span>
              {r.label}
              <span className="t-sm" style={{ display: "block" }}>
                {r.detail}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="check-row" style={{ minHeight: 44, alignItems: "center" }}>
        <input className="cb" type="checkbox" checked={isPaperReturned} onChange={(e) => setIsPaperReturned(e.target.checked)} />
        종이 표를 모두 돌려받았습니다
      </label>
    </Dialog>
  );
}

export function ReissueDialog({ isLocked, onClose, onSubmit }: { isLocked: boolean; onClose(): void; onSubmit(reason: TicketReissueReason): void }) {
  const [reason, setReason] = useState<TicketReissueReason>("LOST");
  return (
    <Dialog
      open
      onClose={onClose}
      title="표를 다시 뽑을까요?"
      description="좌석과 산 시각을 묻고 카드 영수증을 확인해 주세요. 앞서 뽑은 표는 모두 쓸 수 없게 됩니다."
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
            <input className="rd" type="radio" name="bx-reissue" checked={reason === r.code} onChange={() => setReason(r.code)} />
            {r.label}
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}
