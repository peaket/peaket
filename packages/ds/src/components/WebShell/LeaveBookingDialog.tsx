'use client';
// 좌석을 잡았거나 결제하는 중에 머리로 나가려 할 때 한 번 묻는 창(ADR-0635). 누른 뒤에만 보이므로 WebShell이 늦게 가져온다.
import { useId } from "react";
import { WebShellModal, webModalButtonClass } from "./WebShellModal";

export interface LeaveBookingDialogProps {
  open: boolean;
  /** 나가는 중(구매 세션을 끝내는 중) */
  busy: boolean;
  onStay: () => void;
  onLeave: () => void;
}

export function LeaveBookingDialog({ open, busy, onStay, onLeave }: LeaveBookingDialogProps) {
  const id = useId();
  return (
    <WebShellModal
      open={open}
      onClose={onStay}
      title="예매를 그만하고 나갈까요?"
      describedBy={id}
      actions={
        <>
          <button className={webModalButtonClass("primary")} type="button" onClick={onStay}>
            계속 예매하기
          </button>
          <button className={webModalButtonClass("ghost")} type="button" aria-disabled={busy ? true : undefined} onClick={onLeave}>
            나가기
          </button>
        </>
      }
    >
      <p className="t-sm" id={id}>
        나가면 잡아 둔 좌석이 풀리고 예매가 끝납니다
      </p>
    </WebShellModal>
  );
}
