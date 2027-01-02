// SCR-066 가린 값 열람의 사유 대화상자. 사유를 남긴 뒤에만 열고, 여는 중에는 닫지 않는다.
import { Overlay } from '@/shared/ui/Overlay';
import { fieldLabel, UNMASK_REASON_MAX } from '../model/fans';
import type { RevealForm } from '../model/use-fan-reveal';

export interface RevealDialogProps {
  dialog: RevealForm;
  /** null이면 닫는다 */
  setDialog(dialog: RevealForm | null): void;
  onSubmit(): void;
}

export function RevealDialog({ dialog, setDialog, onSubmit }: RevealDialogProps) {
  return (
    <Overlay onClose={() => (dialog.busy ? undefined : setDialog(null))}>
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="reveal-h" style={{ maxWidth: 520 }}>
        <h2 className="dialog-title" id="reveal-h">
          가린 값 열람
        </h2>
        <p className="t-sm muted">
          {dialog.target.kind === 'order' ? '이 주문에 저장된 예매자 이름·휴대폰 번호를 엽니다.' : '계정에 저장된 이름·휴대폰 번호·이메일을 엽니다.'} 열람한 사실과 사유는 접속기록에 남습니다.
        </p>
        <div className="col" style={{ gap: 8 }}>
          {(['NAME', 'PHONE', 'EMAIL'] as const).map((f) => {
            const allowed = dialog.target.kind === 'account' || f !== 'EMAIL';
            return (
              <label key={f} className="row" style={{ gap: 8 }}>
                <input className="cb"
                  type="checkbox"
                  checked={dialog.fields.includes(f)}
                  disabled={!allowed}
                  onChange={(e) => setDialog({ ...dialog, fields: e.target.checked ? [...dialog.fields, f] : dialog.fields.filter((x) => x !== f) })}
                />
                <span>{fieldLabel(f)}</span>
                {!allowed ? <span className="t-xs muted">주문에는 이메일이 없습니다</span> : null}
              </label>
            );
          })}
        </div>
        <label className="field">
          <span className="label">열람 사유(5~500자, 개인정보를 적지 않습니다)</span>
          <textarea className="textarea" rows={3} value={dialog.reason} maxLength={UNMASK_REASON_MAX} onChange={(e) => setDialog({ ...dialog, reason: e.target.value })} autoFocus />
        </label>
        {dialog.error ? (
          <p className="t-sm" role="alert">
            {dialog.error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={() => setDialog(null)} disabled={dialog.busy}>
            취소
          </button>
          <button className="btn btn-primary" type="button" onClick={onSubmit} disabled={dialog.busy}>
            {dialog.busy ? '여는 중…' : '사유를 남기고 열기'}
          </button>
        </div>
      </section>
    </Overlay>
  );
}
