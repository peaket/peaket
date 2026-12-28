// SCR-053 기기 표. 이름을 누르면 오른쪽에 상세가 열린다.
import { formatKstDate, formatKstDateTime, lastSeenSummary, sessionText, statusLabel, statusTone, type DeviceRow } from '../model/devices';

export interface DeviceTableProps {
  devices: readonly DeviceRow[];
  /** 등록된 기기는 있고 거르기로 줄인 목록인가 */
  isFiltered: boolean;
  selectedId: string | null;
  /** 휴대폰은 이름·상태·마지막 연락만 보이고 나머지는 상세에서 본다 */
  isPhone: boolean;
  partnerName(promoterId: string): string;
  onSelect(deviceId: string): void;
}

function keyCellText(d: DeviceRow): string {
  if (d.hasCredential === undefined) return '확인할 수 없음';
  if (!d.hasCredential) return '등록 전';
  return d.credentialType === 'MTLS_CERT' ? `${formatKstDate(d.certExpiresAt)}까지` : '등록됨';
}

export function DeviceTable({ devices, isFiltered, selectedId, isPhone, partnerName, onSelect }: DeviceTableProps) {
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
    <div className="table-wrap">
      <table className="table dense">
        <caption className="sr-only">스캐너 기기 목록. 이름을 누르면 오른쪽에 상세가 열립니다</caption>
        <thead>
          <tr>
            <th scope="col">이름</th>
            {isPhone ? null : <th scope="col">배정 파트너</th>}
            <th scope="col">상태</th>
            {isPhone ? null : <th scope="col">기기 등록일</th>}
            {isPhone ? null : <th scope="col">기기 키</th>}
            <th scope="col">마지막 연락</th>
            {isPhone ? null : <th scope="col">로그인 세션</th>}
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
                {isPhone ? null : <td>{partnerName(d.promoterId)}</td>}
                <td><span className={`badge badge-${statusTone(d.status)}`}>{statusLabel(d.status)}</span></td>
                {isPhone ? null : <td title={formatKstDateTime(d.enrolledAt)}>{formatKstDate(d.enrolledAt)}</td>}
                {isPhone ? null : <td>{keyCellText(d)}</td>}
                <td title={formatKstDateTime(d.lastSeenAt)}>{lastSeenSummary(d.lastSeenAt, Date.now()).relative}</td>
                {isPhone ? null : <td>{sessionText(d)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
