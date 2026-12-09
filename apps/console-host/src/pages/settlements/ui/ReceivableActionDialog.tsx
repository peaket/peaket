// SCR-049 ⑤ 미수금 동작 확인 대화상자(F-07-15-scr049, d5 §7.10 '미수금 동작 확인'·'손실 처리 확인', §9.2, settlement §7).
// 파트너·원인·남은 금액과 사유(1~2,000자)를 보이고, 회수면 금액 칸(1원~남은 금액)을 더한다.
// [재인증하고 실행]은 페이지가 연 공용 재인증(act=APPROVAL)으로 잇는다. 멱등 키는 페이지가 들고 여기서는 표시·입력만 한다.
import { useEffect, useRef } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { receivableCauseLabel, receivablePartnerLabel, won, type ReceivableActionKind, type ReceivableActionView, type ReceivableForm, type ReceivableRow } from '../model/settlement-payout';

export interface ReceivableFormError {
  /** 422는 그 칸으로 초점을 옮기고, 403·503은 null로 대화상자 안에 글만 보인다 */
  field: 'amount' | 'reason' | null;
  text: string;
}

export interface ReceivableActionDialogProps {
  action: ReceivableActionView;
  row: ReceivableRow;
  form?: ReceivableForm;
  error: ReceivableFormError | null;
  busy: boolean;
  onClose: () => void;
  onReauth: () => void;
  onFormChange: (form: ReceivableForm) => void;
}

const EMPTY_FORM: ReceivableForm = { reason: '', amount: '' };

const TITLE: Record<ReceivableActionKind, string> = {
  GUARANTEE: '보증으로 충당합니다',
  BILLING: '미수금을 청구합니다',
  COLLECTION: '회수 금액을 기록합니다',
  WRITE_OFF: '미수금을 손실로 처리합니다',
};

export function ReceivableActionDialog({ action, row, form = EMPTY_FORM, error, busy, onClose, onReauth, onFormChange }: ReceivableActionDialogProps) {
  const collection = action.kind === 'COLLECTION';
  const writeOff = action.kind === 'WRITE_OFF';
  const amountRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const update = (patch: Partial<ReceivableForm>) => onFormChange({ ...form, ...patch });

  // 서버 422 뒤 그 칸으로 초점을 옮긴다(d5 §9.2 '금액 칸 오류와 초점'·'사유 칸 오류와 초점').
  useEffect(() => {
    if (error?.field === 'amount') amountRef.current?.focus();
    if (error?.field === 'reason') reasonRef.current?.focus();
  }, [error]);

  return (
    <Overlay onClose={onClose}>
      <section className={`dialog${writeOff ? ' dialog-danger' : ''}`} role="dialog" aria-modal="true" aria-labelledby="receivable-action-title" style={{ maxWidth: 520 }}>
        <h2 className="dialog-title" id="receivable-action-title">
          {TITLE[action.kind]}
        </h2>
        <dl className="kv">
          <dt>파트너</dt>
          <dd>{receivablePartnerLabel(row)}</dd>
          <dt>원인</dt>
          <dd>{receivableCauseLabel(row.cause)}</dd>
          <dt>남은 금액</dt>
          <dd className="num">{won(row.remaining)}</dd>
        </dl>
        {writeOff ? (
          <div className="banner banner-danger" role="alert">
            <div className="banner-body">
              남은 {won(row.remaining)}을 PEAKET 손실로 적습니다. 손실 처리는 되돌리지 않습니다.
            </div>
          </div>
        ) : null}
        {collection ? (
          <label className="field">
            <span className="label">회수 금액(원) <span className="opt">(필수)</span></span>
            <input
              ref={amountRef}
              className="input"
              type="text"
              inputMode="numeric"
              value={form.amount}
              maxLength={20}
              autoFocus={error?.field === 'amount'}
              aria-invalid={error?.field === 'amount' ? true : undefined}
              onChange={(e) => update({ amount: e.target.value })}
            />
            <span className="hint">1원부터 남은 금액 {won(row.remaining)}까지 적을 수 있습니다.</span>
          </label>
        ) : null}
        <label className="field">
          <span className="label">사유 <span className="opt">(필수)</span></span>
          <textarea
            ref={reasonRef}
            className="input"
            maxLength={2000}
            value={form.reason}
            autoFocus={error?.field === 'reason'}
            aria-invalid={error?.field === 'reason' ? true : undefined}
            onChange={(e) => update({ reason: e.target.value })}
          />
          <span className="hint">1~2,000자로 적어 주세요. 팬 개인정보를 적지 마세요.</span>
        </label>
        {error ? (
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            {error.text}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            닫기
          </button>
          <button className={`btn ${writeOff ? 'btn-danger' : 'btn-primary'}`} type="button" onClick={onReauth} disabled={busy}>
            재인증하고 실행
          </button>
        </div>
        <p className="t-xs muted">실행 직전에 admin 재인증(비밀번호·인증 앱·패스키)을 받습니다. 같은 요청을 다시 보내도 돈은 한 번만 움직입니다.</p>
      </section>
    </Overlay>
  );
}
