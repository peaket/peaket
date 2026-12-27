// SCR-053 기기 즉시 폐기 대화상자: 사유 입력과 전송(FR-065, RB-22). 닫아도 쓴 사유가 남게 늘 그려 두고 open으로 열되, 사유는 그 기기의 것이라 부르는 쪽이 key={기기 ID}로 기기마다 새로 연다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import type { DeviceRow } from '../model/devices';
import { type DeviceDesk, ops } from '../model/use-device-desk';

export interface RevokeDeviceDialogProps {
  open: boolean;
  device: DeviceRow | null;
  desk: DeviceDesk;
  onClose(): void;
  onRevoked(): void;
}

export function RevokeDeviceDialog({ open, device, desk, onClose, onRevoked }: RevokeDeviceDialogProps) {
  const { busy, notify, send, reloadDevices } = desk;
  const [reason, setReason] = useState('');
  if (!open || !device) return null;

  const hasReason = reason.trim() !== '';
  const revoke = async () => {
    const { createOpsScannerDeviceRevocation } = await ops();
    await createOpsScannerDeviceRevocation(device.deviceId, { reason: reason.trim() });
    onClose();
    setReason('');
    onRevoked();
    notify('기기를 폐기했습니다. 이 기기의 다음 요청부터 막힙니다.');
    await reloadDevices();
  };
  return (
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form
        className="card col"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="h-revoke"
        style={{ gap: 12, padding: 20, width: 460, maxWidth: '92vw' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (hasReason) void send(revoke, '기기를 폐기하지 못했습니다. 사유와 권한을 확인해 주세요.');
        }}
      >
        <h2 className="t-lg" id="h-revoke">기기를 폐기할까요?</h2>
        <p className="t-sm">폐기하면 이 기기의 다음 요청부터 막히고 로그인한 스태프 세션이 끝납니다. 되돌리려면 다시 등록해야 합니다.</p>
        <label className="col" style={{ gap: 4 }}><span className="t-sm fw-b">사유 (필수)</span><textarea className="input" autoFocus value={reason} onChange={(e) => setReason(e.currentTarget.value)} required maxLength={500} rows={3} /></label>
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>그대로 두기</button>
          <button className="btn btn-danger" type="submit" disabled={busy || !hasReason}>{busy ? '폐기 중…' : '폐기합니다'}</button>
        </div>
      </form>
    </Overlay>
  );
}
