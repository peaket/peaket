'use client';
// 되돌리기 어려운 일을 하기 전에 묻는 대화상자. 여닫기는 부르는 쪽의 상태로 잇는다(부르면 열리고 거두면 닫힌다).
// 초점은 [취소]에서 시작하고 Esc는 취소다. 바깥을 눌러도 닫히지 않는다.
import { useId, useRef, type ReactNode } from 'react';
import { useFocusTrap } from '@peaket/ds/PartnerShell';

export interface ConfirmDialogProps {
  title: string;
  /** 무엇이 어떻게 되는지 */
  children: ReactNode;
  /** 결과를 적은 버튼 글 */
  confirmLabel: string;
  cancelLabel?: string;
  /** 확인 버튼의 빛깔. 되돌릴 수 없는 일이 아니면 primary를 쓴다 */
  tone?: 'danger' | 'primary';
  isBusy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = '취소', tone = 'danger', isBusy = false, onConfirm, onCancel }: ConfirmDialogProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true, isBusy ? undefined : onCancel);
  return (
    <div className="scrim max-md:items-end max-md:p-0" style={{ position: 'fixed', zIndex: 200 }}>
      <div
        ref={ref}
        className="dialog max-md:max-w-none max-md:rounded-b-none max-md:px-5 max-md:pb-6"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-describedby={`${id}-d`}
        style={{ maxWidth: 460, maxHeight: 'calc(100dvh - 32px)', overflowY: 'auto' }}
      >
        <h2 className="dialog-title" id={`${id}-t`}>
          {title}
        </h2>
        <div className="col t-sm" id={`${id}-d`} style={{ gap: 8 }}>
          {children}
        </div>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={isBusy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button className={`btn btn-${tone}`} type="button" disabled={isBusy} aria-busy={isBusy || undefined} onClick={onConfirm}>
            {isBusy ? <span className="spinner" aria-hidden="true" /> : null}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
