'use client';
// 유보석 화면의 입력 창 틀: 제목, 거절된 까닭, [취소]와 보내기.
import { useId, type FormEvent, type ReactNode } from 'react';
import { Modal } from '@/shared/ui/Modal';
import type { ReservedSeatWork } from '../model/use-reserved-seat-work';

export interface WorkDialogProps {
  title: string;
  submitLabel: string;
  /** 아직 보낼 수 없는 까닭. 보낼 수 있으면 null이다 */
  blockedText: string | null;
  work: Pick<ReservedSeatWork, 'isSending' | 'error'>;
  maxWidth?: number;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}

export function WorkDialog({ title, submitLabel, blockedText, work, maxWidth = 480, onSubmit, onClose, children }: WorkDialogProps) {
  const id = useId();
  function submit(e: FormEvent) {
    e.preventDefault();
    if (blockedText === null) onSubmit();
  }
  return (
    <Modal id={`${id}-dialog`} defaultOpen labelledBy={`${id}-title`} maxWidth={maxWidth} persistent={work.isSending} onClose={onClose}>
      <form className="col" style={{ gap: 14 }} onSubmit={submit}>
        <h2 className="dialog-title" id={`${id}-title`}>
          {title}
        </h2>
        {children}
        {work.error ? (
          <p className="t-sm tx-danger" role="alert">
            {work.error}
          </p>
        ) : null}
        {blockedText === null ? null : (
          <p className="t-sm muted" id={`${id}-blocked`}>
            {blockedText}
          </p>
        )}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={work.isSending} data-modal-close>
            취소
          </button>
          <button className="btn btn-primary" type="submit" disabled={blockedText !== null || work.isSending} aria-describedby={blockedText === null ? undefined : `${id}-blocked`} aria-busy={work.isSending || undefined}>
            {submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
