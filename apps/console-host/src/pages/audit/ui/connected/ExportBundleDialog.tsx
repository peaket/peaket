// 검증 묶음 내보내기 대화상자(SCR-031, d5 §7.4 '검증 묶음 내보내기', C-T39).
// commander가 사유를 적어 내보낸다. 응답은 화면에 렌더하지 않고 파일로만 내려받는다.
import { useState, type FormEvent } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import type { BundleTarget } from '../../model/audit';

export interface ExportBundleDialogProps {
  /** 닫아도 쓰던 사유를 남기려고 늘 그려 두고 이 값으로 보이고 감춘다 */
  open: boolean;
  /** 이 사람·이 화면에서 낼 수 없는 까닭 */
  block: string | null;
  target: BundleTarget | null;
  busy: boolean;
  error: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

export function ExportBundleDialog({ open, block, target, busy, error, onConfirm, onClose }: ExportBundleDialogProps) {
  const [reason, setReason] = useState('');
  if (!open) return null;
  const isBlocked = block !== null || busy || target === null || reason.trim() === '';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!isBlocked) onConfirm(reason.trim());
  };
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="audit-export-t" aria-describedby="audit-export-d" style={{ maxWidth: 520 }} onSubmit={submit}>
        <h2 className="dialog-title" id="audit-export-t">
          검증 묶음 내보내기
        </h2>
        <p className="t-sm" id="audit-export-d">
          분쟁 당사자에게 주는 자료입니다. 기록이 나중에 바뀌지 않았음을 밖에서 확인할 수 있는 증명이 들어가고, 내보낸 사실은 감사 기록에 남습니다.
        </p>
        {target ? (
          <dl className="cmd-kv">
            <dt>감사 기록</dt>
            <dd>
              #{target.record.seq} {target.record.label}
            </dd>
            <dt>체크포인트</dt>
            <dd>
              #{target.checkpoint.no}(감사 기록 {target.checkpoint.fromSeq}~{target.checkpoint.toSeq})
            </dd>
          </dl>
        ) : (
          <p className="t-sm muted">내보낼 감사 기록을 고르세요.</p>
        )}
        <div className="field">
          <label className="label" htmlFor="audit-export-reason">
            내보내는 사유 <span className="opt">(필수, 2,000자)</span>
          </label>
          <textarea className="textarea" id="audit-export-reason" rows={3} maxLength={2000} value={reason} disabled={block !== null || busy} onChange={(e) => setReason(e.target.value)} autoFocus />
        </div>
        {block ? (
          <p className="hint" role="note">
            {block}
          </p>
        ) : null}
        {error ? (
          <p className="error-msg" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            닫기
          </button>
          <button className="btn btn-primary" type="submit" disabled={isBlocked}>
            {busy ? '내보내는 중…' : '검증 묶음 내보내기'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
