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
  if (!open) return null;

  const isFilled = name.trim() !== '' && promoterId !== '';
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
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form
        className="card col"
        role="dialog"
        aria-modal="true"
        aria-labelledby="h-register"
        style={{ gap: 12, padding: 20, width: 420, maxWidth: '92vw' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (isFilled) void send(register, '기기를 등록하지 못했습니다. 입력과 권한을 확인해 주세요.');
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
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>닫기</button>
          <button className="btn btn-primary" type="submit" disabled={busy || !isFilled}>{busy ? '등록 중…' : '등록'}</button>
        </div>
      </form>
    </Overlay>
  );
}
