'use client';
// SCR-025 서명 비밀을 재발급하기 전에 묻는 창
import { Modal } from '@/shared/ui/Modal';
import type { SigningSecret } from '../../model/use-signing-secret';

export function RotateSecretDialog({ signing }: { signing: SigningSecret }) {
  const { isRotating, rotate, cancelRotation } = signing;
  return (
    <Modal id="wh-rotate-live" defaultOpen labelledBy="rk-t" describedBy="rk-d" maxWidth={460} persistent={isRotating} onClose={cancelRotation}>
      <h2 className="dialog-title" id="rk-t">
        서명 비밀을 새로 만듭니다
      </h2>
      <div className="col" id="rk-d" style={{ gap: 10 }}>
        <p className="t-sm">새 비밀은 만든 직후에 한 번만 전체를 보여 드립니다. 이전 비밀은 24시간 동안 함께 유효합니다.</p>
        <ul className="col t-sm muted" style={{ gap: 6 }}>
          <li>24시간 안에 받는 서버의 비밀을 새 비밀로 바꾸세요.</li>
          <li>24시간이 지나면 새 비밀로만 서명해 보냅니다.</li>
        </ul>
      </div>
      <div className="dialog-actions">
        <button className="btn btn-outline" type="button" onClick={cancelRotation}>
          지금 비밀 그대로 두기
        </button>
        <button className="btn btn-primary" type="button" disabled={isRotating} onClick={() => void rotate()}>
          {isRotating ? <span className="spinner" aria-hidden="true" /> : null}
          새 비밀 만들기
        </button>
      </div>
    </Modal>
  );
}
