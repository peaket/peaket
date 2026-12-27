// SCR-031 감사 기록 거르기: 기간·행위자·종류·검색. 값은 화면이 들고 표와 리플레이에 함께 건다.
import type { AuditActorFilter } from '../../model/audit';
import { ACTORS, PERIODS, TYPES, type AuditFilterValue } from '../../model/audit-filter';

export interface AuditFilterBarProps {
  filter: AuditFilterValue;
  onFilter(filter: AuditFilterValue): void;
}

export function AuditFilterBar({ filter, onFilter }: AuditFilterBarProps) {
  const set = (changed: Partial<AuditFilterValue>) => onFilter({ ...filter, ...changed });
  return (
    <div className="row wrap" style={{ gap: 8 }} role="group" aria-label="감사 기록 거르기">
      <label className="field" style={{ minWidth: 140 }}>
        <span className="label">기간</span>
        <select className="input" value={filter.period} onChange={(e) => set({ period: e.target.value as AuditFilterValue['period'] })}>
          {PERIODS.map((p) => (
            <option key={p.key} value={p.key}>{p.label}</option>
          ))}
        </select>
      </label>
      <label className="field" style={{ minWidth: 140 }}>
        <span className="label">행위자</span>
        <select className="input" value={filter.actor} onChange={(e) => set({ actor: e.target.value as AuditActorFilter })}>
          {ACTORS.map((a) => (
            <option key={a.key} value={a.key}>{a.label}</option>
          ))}
        </select>
      </label>
      <label className="field" style={{ minWidth: 160 }}>
        <span className="label">종류</span>
        <select className="input" value={filter.type} onChange={(e) => set({ type: e.target.value })}>
          {TYPES.map((t) => (
            <option key={t} value={t}>{t === 'ALL' ? '모든 종류' : t}</option>
          ))}
        </select>
      </label>
      <label className="field" style={{ flex: 1, minWidth: 180 }}>
        <span className="label">검색(명령 ID·사유·회차)</span>
        <input className="input" value={filter.query} onChange={(e) => set({ query: e.target.value })} />
      </label>
    </div>
  );
}
