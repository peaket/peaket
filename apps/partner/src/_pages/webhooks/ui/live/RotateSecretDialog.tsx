'use client';
// SCR-025 서명 비밀을 재발급하기 전에 묻는 창
import { Modal } from '@/shared/ui/Modal';
import type { SigningSecret } from '../../model/use-signing-secret';

/** 서버는 바로 앞의 비밀 하나만 함께 인정한다(core-svc notify의 previousSecret). 답을 잃은 재발급이 그 자리를 이미 썼을 수 있다 */
const ROTATION_LOST =
  '앞서 보낸 재발급의 답을 받지 못했습니다. 비밀이 이미 바뀌었을 수 있습니다. 바뀌었다면 다시 만드는 순간 받는 서버가 지금 쓰는 비밀은 바로 무효가 됩니다. 새 비밀을 받는 서버에 곧바로 넣을 수 있을 때 만들어 주세요.';

function DialogError({ children }: { children: string }) {
  return (
    <div className="banner banner-danger" role="alert">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      <div className="banner-body">{children}</div>
    </div>
  );
}

export function RotateSecretDialog({ signing }: { signing: SigningSecret }) {
  const { isRotating, rotationError, isRotationLost, rotate, cancelRotation } = signing;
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
      {isRotationLost ? <DialogError>{ROTATION_LOST}</DialogError> : null}
      {rotationError ? <DialogError>{rotationError}</DialogError> : null}
      <div className="dialog-actions">
        <button className="btn btn-outline" type="button" disabled={isRotating} onClick={cancelRotation}>
          지금 비밀 그대로 두기
        </button>
        <button className="btn btn-primary" type="button" disabled={isRotating} onClick={rotate}>
          {isRotating ? <span className="spinner" aria-hidden="true" /> : null}
          새 비밀 만들기
        </button>
      </div>
    </Modal>
  );
}
