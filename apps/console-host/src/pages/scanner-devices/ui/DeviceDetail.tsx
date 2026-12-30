// SCR-053 고른 기기의 상세와, 등록 코드·즉시 폐기로 가는 단추(offline-gate §6.1·§8).
import type { ReactNode } from 'react';
import { BigScreenNote } from '@/features/screen-access';
import { credentialText, formatKstDateTime, lastSeenSummary, statusLabel, statusTone, type DeviceRow } from '../model/devices';
import type { DeviceDesk } from '../model/use-device-desk';
import type { Enrollment } from '../model/use-enrollment-code';
import { EnrollmentCodeCard } from './EnrollmentCodeCard';

export interface DeviceDetailProps {
  device: DeviceRow;
  partnerName: string;
  canAct: boolean;
  /** 휴대폰은 조회와 즉시 폐기만 한다(d5 §3.9) */
  isPhone: boolean;
  desk: DeviceDesk;
  enrollment: Enrollment;
  onRevoke(): void;
}

function lastSeenText(lastSeenAt: string | undefined): string {
  const { never, relative, absolute } = lastSeenSummary(lastSeenAt, Date.now());
  return never ? relative : `${relative} (${absolute})`;
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="row between" style={{ gap: 12 }}>
      <dt className="t-sm muted">{name}</dt>
      <dd className="t-sm" style={{ textAlign: 'right' }}>
        {children}
      </dd>
    </div>
  );
}

function CredentialNote({ credentialType }: Pick<DeviceRow, 'credentialType'>) {
  if (credentialType === 'MTLS_CERT') return <p className="hint">인증서는 만료 10일 전에 관리 앱이 갱신합니다.</p>;
  return (
    <p className="hint">
      이 기기는 기기 안에서 만든 키로 요청마다 서명합니다(기기 키 + DPoP). 기기 키는 만료가 없고, 잃거나 회수하면 폐기한 뒤 다시 등록합니다. T-30분 점검은 배치된 기기의 자격이 역할 유효 끝 뒤까지 유효한지 봅니다.
    </p>
  );
}

function InactiveNote({ status }: Pick<DeviceRow, 'status'>) {
  if (status === 'RETIRED') return <p className="hint">더 쓰지 않는 기기입니다. 다시 쓰려면 새 기기로 등록해 주세요.</p>;
  return <p className="hint">이 기기의 세션이 끝났습니다. 기기를 되찾았으면 같은 기기로 다시 등록하세요. 기기에 남은 입장 기록이 이어서 올라옵니다. 찾지 못했으면 다른 스캐너를 새 기기로 등록합니다.</p>;
}

export function DeviceDetail({ device, partnerName, canAct, isPhone, desk, enrollment, onRevoke }: DeviceDetailProps) {
  const { code, qr, failure } = enrollment;
  const canSend = canAct && !desk.busy;
  const isActive = device.status === 'ACTIVE';
  const canEnroll = canAct && device.status !== 'RETIRED';
  const issueCode = () => void enrollment.issue(device.deviceId);
  const isCodeShown = code !== null && code.deviceId === device.deviceId;
  return (
    <div className="col" style={{ gap: 12, padding: 16 }}>
      <div className="row between" style={{ gap: 8 }}>
        <strong className="t-lg">{device.name}</strong>
        <span className={`badge badge-${statusTone(device.status)}`}>{statusLabel(device.status)}</span>
      </div>
      <dl className="col" style={{ gap: 6 }}>
        <Fact name="배정 파트너">{partnerName}</Fact>
        <Fact name="기기 자격">{credentialText(device)}</Fact>
        <Fact name="기기 등록">{formatKstDateTime(device.enrolledAt)}</Fact>
        <Fact name="마지막 연락">{lastSeenText(device.lastSeenAt)}</Fact>
        {device.activeSessionNickname ? <Fact name="로그인한 스태프">{device.activeSessionNickname}</Fact> : null}
      </dl>
      {isActive ? <CredentialNote credentialType={device.credentialType} /> : <InactiveNote status={device.status} />}
      {isActive && !canAct ? <p className="hint">등록 코드 만들기와 폐기는 운영자 이상이 합니다.</p> : null}
      {canEnroll && isPhone ? <BigScreenNote what="등록 코드 만들기" /> : null}
      {canEnroll && !isPhone && isCodeShown ? <EnrollmentCodeCard code={code} deviceName={device.name} qr={qr} canIssue={canSend} onIssue={issueCode} notify={desk.notify} /> : null}
      {canEnroll && !isPhone && !isCodeShown ? (
        <button className="btn btn-secondary" type="button" onClick={issueCode} disabled={!canSend}>
          {isActive ? '등록 코드 만들기' : '되찾은 기기 다시 등록하기'}
        </button>
      ) : null}
      {failure?.deviceId === device.deviceId ? (
        <p className="error-msg" role="alert">
          {failure.text}
        </p>
      ) : null}
      {isActive && canAct ? (
        <>
          <button className="btn btn-danger" type="button" onClick={onRevoke} disabled={!canSend}>
            <i className="ic ic-alert" aria-hidden="true" />
            즉시 폐기
          </button>
          <p className="t-xs muted">폐기하면 이 기기의 다음 요청부터 막히고 로그인한 스태프 세션이 끝납니다.</p>
        </>
      ) : null}
    </div>
  );
}
