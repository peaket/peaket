// SCR-053 고른 기기의 상세와, 등록 코드·즉시 폐기로 가는 단추(offline-gate §6.1·§8).
import { lastSeenSummary, statusLabel, statusTone, type DeviceRow } from '../model/devices';
import type { DeviceDesk } from '../model/use-device-desk';
import type { Enrollment } from '../model/use-enrollment-code';
import { EnrollmentCodeCard } from './EnrollmentCodeCard';

export interface DeviceDetailProps {
  device: DeviceRow;
  partnerName: string;
  canAct: boolean;
  desk: DeviceDesk;
  enrollment: Enrollment;
  onRevoke(): void;
}

function lastSeenText(lastSeenAt: string | undefined): string {
  const { never, relative, absolute } = lastSeenSummary(lastSeenAt, Date.now());
  return never ? relative : `${relative} (${absolute})`;
}

export function DeviceDetail({ device, partnerName, canAct, desk, enrollment, onRevoke }: DeviceDetailProps) {
  const { code, qr } = enrollment;
  const canSend = canAct && !desk.busy;
  const issueCode = () => void enrollment.issue(device.deviceId);
  return (
    <div className="col" style={{ gap: 12, padding: 16 }}>
      <div className="row between" style={{ gap: 8 }}>
        <strong className="t-lg">{device.name}</strong>
        <span className={`badge badge-${statusTone(device.status)}`}>{statusLabel(device.status)}</span>
      </div>
      <dl className="col" style={{ gap: 6 }}>
        <div className="row between"><dt className="t-sm muted">배정 파트너</dt><dd className="t-sm">{partnerName}</dd></div>
        <div className="row between"><dt className="t-sm muted">기기 자격</dt><dd className="t-sm">{device.credentialType === 'DEVICE_KEY' ? '기기 키 + DPoP' : 'mTLS 인증서'}</dd></div>
        <div className="row between"><dt className="t-sm muted">마지막 연락</dt><dd className="t-sm">{lastSeenText(device.lastSeenAt)}</dd></div>
        <div className="row between"><dt className="t-sm muted">로그인 세션</dt><dd className="t-sm">{device.activeSessionNickname ?? '없음'}</dd></div>
      </dl>
      {code && code.deviceId === device.deviceId ? (
        <EnrollmentCodeCard code={code} qr={qr} canIssue={canSend} onIssue={issueCode} notify={desk.notify} />
      ) : (
        <button className="btn btn-secondary" type="button" onClick={issueCode} disabled={!canSend || device.status !== 'ACTIVE'}>
          등록 코드 만들기
        </button>
      )}
      <button className="btn btn-danger" type="button" onClick={onRevoke} disabled={!canSend || device.status !== 'ACTIVE'}>
        <i className="ic ic-alert" aria-hidden="true" />
        즉시 폐기
      </button>
      <p className="t-xs muted">폐기하면 이 기기의 다음 요청부터 막히고 로그인한 스태프 세션이 끝납니다.</p>
    </div>
  );
}
