// SCR-053 기기 등록 대화상자: 이름·배정 파트너 입력과 전송(FR-065). 닫아도 쓴 값이 남게, 부르는 쪽은 늘 그려 두고 open으로 연다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import type { Promoter } from '../model/promoters';
import { type DeviceDesk, ops } from '../model/use-device-desk';
import type { EnrollmentCode } from '../model/use-enrollment-code';

export interface RegisterDeviceDialogProps {
  open: boolean;
  promoters: readonly Promoter[];
  desk: DeviceDesk;
  onClose(): void;
  /** 등록 응답에 한 번만 실리는 등록 코드(mTLS 선택지면 오지 않는다) */
  onCode(code: EnrollmentCode): void;
}

export function RegisterDeviceDialog({ open, promoters, desk, onClose, onCode }: RegisterDeviceDialogProps) {
  const { busy, notify, send, reloadDevices } = desk;
  const [name, setName] = useState('');
  const [promoterId, setPromoterId] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  if (!open) return null;

  const isFilled = name.trim() !== '' && promoterId !== '';
  const close = () => {
    setFailure(null);
    onClose();
  };
  const register = async () => {
    const { createOpsScannerDevice } = await ops();
    const { data } = await createOpsScannerDevice({ name: name.trim(), promoterId });
    onClose();
    setName('');
    setPromoterId('');
    if (data.deviceId && data.enrollmentCode && data.enrollmentCodeExpiresAt) {
      onCode({ deviceId: data.deviceId, code: data.enrollmentCode, expiresAt: data.enrollmentCodeExpiresAt });
    }
    notify('기기를 등록했습니다. 등록 코드를 스캐너 앱에 입력하세요.');
    await reloadDevices();
  };
  return (
    <Overlay onClose={busy ? undefined : close}>
      <form
        className="card col"
        role="dialog"
        aria-modal="true"
        aria-labelledby="h-register"
        style={{ gap: 12, padding: 20, width: 420, maxWidth: '92vw' }}
        onSubmit={(e) => {
          e.preventDefault();
          setFailure(null);
          if (isFilled) void send(register, '기기를 등록하지 못했습니다. 이름과 파트너를 확인해 주세요.').then(setFailure);
        }}
      >
        <h2 className="t-lg" id="h-register">기기 등록</h2>
        <label className="col" style={{ gap: 4 }}><span className="t-sm fw-b">기기 이름</span><input className="input" autoFocus value={name} onChange={(e) => setName(e.currentTarget.value)} required maxLength={60} /></label>
        <label className="col" style={{ gap: 4 }}><span className="t-sm fw-b">배정 파트너</span>
          <select className="input" value={promoterId} onChange={(e) => setPromoterId(e.currentTarget.value)} required>
            <option value="">고르세요</option>
            {promoters.map((p) => <option key={p.promoterId} value={p.promoterId}>{p.legalName}</option>)}
          </select>
        </label>
        {promoters.length === 0 ? <p className="hint">고를 파트너가 없습니다. 파트너사 목록을 불러오지 못했거나 등록한 파트너사가 없습니다.</p> : null}
        <p className="hint">등록하면 한 번만 쓰는 등록 코드와 QR이 나옵니다. 스캐너 앱에서 10분 안에 입력해야 기기를 쓸 수 있습니다.</p>
        {failure ? <p className="error-msg" role="alert">{failure}</p> : null}
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost" type="button" onClick={close} disabled={busy}>닫기</button>
          <button className="btn btn-primary" type="submit" disabled={busy || !isFilled}>{busy ? '등록 중…' : '등록'}</button>
        </div>
      </form>
    </Overlay>
  );
}
