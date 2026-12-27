'use client';
// SCR-044 보내기 전 확인 창(d5 §6.12). 요청은 여기서만 나가고, 보내는 중에는 닫히지 않는다.
import { Button } from '@peaket/ds/Button';
import { Modal } from '@/shared/ui/Modal';
import { kstLocalToIso, kstText } from '../model/live';
import type { CancellationForm } from '../model/use-cancellation-request';
import { FAULT_OPTIONS } from './fault-options';

export interface ConfirmRequestDialogProps {
  /** 요청할 회차의 시작 시각(ISO) */
  startsAt: string;
  form: CancellationForm;
  busy: boolean;
  onClose: () => void;
  onSend: () => void;
}

export function ConfirmRequestDialog({ startsAt, form, busy, onClose, onSend }: ConfirmRequestDialogProps) {
  return (
    <Modal id="cx-confirm-live" defaultOpen labelledBy="cx-confirm-h" describedBy="cx-confirm-d" maxWidth={460} persistent={busy} onClose={onClose}>
      <span className="state-icon is-warning" style={{ width: 48, height: 48 }}>
        <i className="ic ic-alert" aria-hidden="true" />
      </span>
      <h2 className="dialog-title" id="cx-confirm-h">
        회차 {form.kind === 'CANCEL' ? '취소' : '연기'}를 요청합니다
      </h2>
      <p className="t-md" id="cx-confirm-d">
        요청을 보냅니다. 확정과 귀책 판정은 PEAKET이 합니다
      </p>
      <dl className="kv card-flat pad">
        <dt>회차</dt>
        <dd>{kstText(startsAt)}</dd>
        {form.kind === 'POSTPONE' ? (
          <>
            <dt>바뀐 일시</dt>
            <dd>{kstText(kstLocalToIso(form.newStartsAtLocal)) || '—'}</dd>
          </>
        ) : null}
        <dt>귀책 의견(참고값)</dt>
        <dd>{FAULT_OPTIONS.find((f) => f.value === form.faultOpinion)?.label ?? '의견 없음'}</dd>
      </dl>
      <p className="t-sm muted">판정은 요청을 받은 뒤 1영업일 안에 합니다. 확정되면 예매자 전원에게 환불 일정이 안내됩니다.</p>
      <div className="dialog-actions">
        <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>
          돌아가서 고치기
        </button>
        <Button variant="danger" loading={busy} onClick={onSend}>
          {form.kind === 'CANCEL' ? '취소 요청 보내기' : '연기 요청 보내기'}
        </Button>
      </div>
    </Modal>
  );
}
