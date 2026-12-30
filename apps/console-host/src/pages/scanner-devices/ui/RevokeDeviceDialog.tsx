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
  const [failure, setFailure] = useState<string | null>(null);
  if (!open || !device) return null;

  const hasReason = reason.trim() !== '';
  const close = () => {
    setFailure(null);
    onClose();
  };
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
    <Overlay onClose={busy ? undefined : close}>
      <form
        className="card col"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="h-revoke"
        style={{ gap: 12, padding: 20, width: 460, maxWidth: '92vw' }}
        onSubmit={(e) => {
          e.preventDefault();
          setFailure(null);
          if (hasReason) void send(revoke, '기기를 폐기하지 못했습니다. 잠시 뒤 다시 시도해 주세요.').then(setFailure);
        }}
      >
        <h2 className="t-lg" id="h-revoke">기기를 폐기할까요?</h2>
        <p className="t-sm">폐기하면 이 기기의 다음 요청부터 막히고 로그인한 스태프 세션이 끝납니다. 기기를 되찾으면 등록 코드를 새로 만들어 다시 등록할 수 있습니다.</p>
        <ol className="t-sm" style={{ margin: 0, paddingLeft: 20, listStyle: 'decimal' }}>
          <li>지금 이 기기를 폐기해 스캐너 요청과 스태프 세션을 막습니다.</li>
          <li>파트너와 현장 책임자에게 알리고 예비 기기를 투입합니다. 이 기기에 남은 미전송 기록의 범위를 CS 처리함에 적습니다.</li>
          <li>기기를 되찾으면 새로 등록한 뒤 남은 기록을 올립니다.</li>
        </ol>
        <label className="col" style={{ gap: 4 }}><span className="t-sm fw-b">사유 (필수)</span><textarea className="textarea" autoFocus value={reason} onChange={(e) => setReason(e.currentTarget.value)} required maxLength={500} rows={3} /></label>
        {failure ? <p className="error-msg" role="alert">{failure}</p> : null}
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost" type="button" onClick={close} disabled={busy}>그대로 두기</button>
          <button className="btn btn-danger" type="submit" disabled={busy || !hasReason}>{busy ? '폐기 중…' : '폐기합니다'}</button>
        </div>
      </form>
    </Overlay>
  );
}
