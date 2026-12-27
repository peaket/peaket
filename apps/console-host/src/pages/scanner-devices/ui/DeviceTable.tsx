// SCR-053 기기 표. 이름을 누르면 오른쪽에 상세가 열린다.
import { formatKstDate, formatKstDateTime, lastSeenSummary, statusLabel, statusTone, type DeviceRow } from '../model/devices';

export interface DeviceTableProps {
  devices: readonly DeviceRow[];
  /** 등록된 기기는 있고 거르기로 줄인 목록인가 */
  isFiltered: boolean;
  selectedId: string | null;
  partnerName(promoterId: string): string;
  onSelect(deviceId: string): void;
}

export function DeviceTable({ devices, isFiltered, selectedId, partnerName, onSelect }: DeviceTableProps) {
  if (devices.length === 0 && isFiltered) {
    return (
      <div className="state" style={{ padding: 24 }}>
        <p className="t-lg">조건에 맞는 기기가 없습니다</p>
        <p className="t-sm muted">파트너나 상태를 바꿔 다시 찾아보세요.</p>
      </div>
    );
  }
  if (devices.length === 0) {
    return (
      <div className="state" style={{ padding: 24 }}>
        <p className="t-lg">등록된 기기가 없습니다</p>
        <p className="t-sm muted">기기를 등록하면 이곳에 이름·배정 파트너·상태와 마지막 연락이 보입니다.</p>
      </div>
    );
  }
  return (
    <table className="table dense">
      <caption className="sr-only">스캐너 기기 목록. 이름을 누르면 오른쪽에 상세가 열립니다</caption>
      <thead>
        <tr>
          <th scope="col">이름</th>
          <th scope="col">배정 파트너</th>
          <th scope="col">상태</th>
          <th scope="col">키 등록일·인증서 만료</th>
          <th scope="col">마지막 연락</th>
          <th scope="col">로그인 세션</th>
        </tr>
      </thead>
      <tbody>
        {devices.map((d) => {
          const isSelected = d.deviceId === selectedId;
          return (
            <tr key={d.deviceId} className={isSelected ? 'is-selected' : undefined}>
              <td>
                <button className="fw-b" type="button" style={{ color: 'inherit', background: 'none', border: 0, padding: 0 }} onClick={() => onSelect(d.deviceId)} aria-current={isSelected ? 'true' : undefined}>
                  {d.name}
                </button>
              </td>
              <td>{partnerName(d.promoterId)}</td>
              <td><span className={`badge badge-${statusTone(d.status)}`}>{statusLabel(d.status)}</span></td>
              <td title={d.credentialType === 'DEVICE_KEY' ? '기기 키는 만료가 없고 API에 등록일이 없습니다' : undefined}>{d.credentialType === 'MTLS_CERT' ? formatKstDate(d.certExpiresAt) : '—'}</td>
              <td title={formatKstDateTime(d.lastSeenAt)}>{lastSeenSummary(d.lastSeenAt, Date.now()).relative}</td>
              <td>{d.activeSessionNickname ?? '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
