// 휴대폰의 명령 11(자동화 정지) 확인 시트(d5 §3.9·§7.3). 휴대폰에서 낼 수 있는 하나뿐인 명령이라 재인증 앞에 한 번 더 확인한다.
import { useState, type FormEvent } from 'react';
import { Overlay } from '@/shared/ui/Overlay';

export interface AutomationStopSheetProps {
  busy: boolean;
  /** 접수하지 못한 까닭 */
  error: string | null;
  onConfirm(reason: string): void;
  onClose(): void;
}

export function AutomationStopSheet({ busy, error, onConfirm, onClose }: AutomationStopSheetProps) {
  const [reason, setReason] = useState('');
  const isReady = reason.trim() !== '' && !busy;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (isReady) onConfirm(reason);
  };
  return (
    <Overlay placement="bottom" onClose={busy ? undefined : onClose}>
      <form className="dialog cmd-sheet" role="alertdialog" aria-modal="true" aria-labelledby="stop-h" aria-describedby="stop-d" onSubmit={submit}>
        <h2 className="dialog-title" id="stop-h">
          자동화 정지 스위치를 실행합니다
        </h2>
        <div className="col t-sm" id="stop-d" style={{ gap: 8 }}>
          <p>멈추는 것: 입장 자동 조절, 허용한 실패를 많이 썼을 때의 자동 감축, 켤 수 있는 장애 대응 안내</p>
          <p>계속되는 것: 서버 수를 늘리고 줄이는 자동 확장</p>
          <p className="fw-b">다시 켜려면 2인 승인이 필요합니다.</p>
        </div>
        <label className="field" htmlFor="stop-reason">
          <span className="label">사유(필수)</span>
          <textarea id="stop-reason" className="textarea" rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.currentTarget.value)} autoFocus />
        </label>
        <p className="hint">
          누르면 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다. 실행 뒤 48시간 안에 쓰는 사후 검토 보고서는 태블릿이나 데스크톱에서 씁니다.
        </p>
        {error ? (
          <p className="error-msg" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button className="btn btn-danger" type="submit" disabled={!isReady}>
            {busy ? '보내는 중…' : '자동화 정지'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
