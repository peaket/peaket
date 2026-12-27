// SCR-053 기기 목록 거르기: 배정 파트너와 상태.
import type { DeviceStatus } from '../model/devices';
import type { Promoter } from '../model/promoters';

export interface DeviceFilterValue {
  /** 빈 값이면 전체 파트너 */
  promoterId: string;
  status: DeviceStatus | 'ALL';
}

export interface DeviceFilterProps {
  filter: DeviceFilterValue;
  onFilter(filter: DeviceFilterValue): void;
  promoters: readonly Promoter[];
  /** 파트너사 목록을 읽지 못했다 */
  isPartnerUnknown: boolean;
}

export function DeviceFilter({ filter, onFilter, promoters, isPartnerUnknown }: DeviceFilterProps) {
  return (
    <div className="actions" style={{ gap: 8 }}>
      <label className="t-xs muted" htmlFor="f-pt">파트너</label>
      <div className="input-group input-group-sm" style={{ width: 210, height: 32 }}>
        <select id="f-pt" value={filter.promoterId} onChange={(e) => onFilter({ ...filter, promoterId: e.currentTarget.value })}>
          <option value="">전체 파트너</option>
          {promoters.map((p) => (
            <option key={p.promoterId} value={p.promoterId}>{p.legalName}</option>
          ))}
        </select>
        <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
      </div>
      {isPartnerUnknown ? <span className="badge badge-warning" title="파트너사 목록을 불러오지 못해 기기 목록의 파트너 ID로 표시합니다">파트너 목록 없음</span> : null}
      <label className="t-xs muted" htmlFor="f-st">상태</label>
      <div className="input-group input-group-sm" style={{ width: 140, height: 32 }}>
        <select id="f-st" value={filter.status} onChange={(e) => onFilter({ ...filter, status: e.currentTarget.value as DeviceFilterValue['status'] })}>
          <option value="ALL">전체 상태</option>
          <option value="ACTIVE">사용 중</option>
          <option value="REVOKED">폐기됨</option>
          <option value="RETIRED">퇴역</option>
        </select>
        <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
      </div>
    </div>
  );
}
