// SCR-045 되돌릴 수 없는 처리를 보내기 전에 묻는 창. Esc와 바깥 누름은 취소이고, 보내는 동안에는 닫히지 않는다.
// [취소]가 보내기보다 먼저 있어, 적을 칸이 없는 창은 [취소]에 초점을 두고 열린다(d5 §7.6 '이의 결정 확인').
import type { ReactNode } from 'react';
import { Overlay } from '@/shared/ui/Overlay';

export interface ActionDialogProps {
  /** 창마다 다른 이름. 제목과 설명을 잇는 id에 쓴다 */
  name: string;
  title: string;
  description: ReactNode;
  submitLabel: string;
  busyLabel?: string;
  busy: boolean;
  error?: ReactNode;
  onSubmit(): void;
  onClose(): void;
  children?: ReactNode;
}

export function ActionDialog({ name, title, description, submitLabel, busyLabel = '보내는 중…', busy, error, onSubmit, onClose, children }: ActionDialogProps) {
  return (
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`h-${name}`}
        aria-describedby={`d-${name}`}
        style={{ maxWidth: 520 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) onSubmit();
        }}
      >
        <h2 className="dialog-title" id={`h-${name}`}>
          {title}
        </h2>
        <p className="t-sm" id={`d-${name}`}>
          {description}
        </p>
        {children}
        {error ? (
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={busy} onClick={onClose}>
            취소
          </button>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? busyLabel : submitLabel}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
