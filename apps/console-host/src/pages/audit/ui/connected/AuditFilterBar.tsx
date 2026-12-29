// SCR-031 감사 기록 거르기: 회차·기간·행위자·종류·검색. 값은 화면이 들고 표와 리플레이에 함께 건다.
import { COMMAND_TYPES, typeLabel } from '@/entities/command';
import type { AuditActorFilter } from '../../model/audit';
import { ACTORS, PERIODS, type AuditFilterValue } from '../../model/audit-filter';
import { EventScope } from './EventScope';

export interface AuditFilterBarProps {
  filter: AuditFilterValue;
  onFilter(filter: AuditFilterValue): void;
  /** 지켜보는 회차. 고르지 않았으면 모든 회차를 보인다 */
  eventId: string | null;
  isEventOnly: boolean;
  onEventOnly(isEventOnly: boolean): void;
}

export function AuditFilterBar({ filter, onFilter, eventId, isEventOnly, onEventOnly }: AuditFilterBarProps) {
  const set = (changed: Partial<AuditFilterValue>) => onFilter({ ...filter, ...changed });
  return (
    <div className="cmd-filter" role="group" aria-label="감사 기록 거르기">
      <EventScope eventId={eventId} allLabel="모든 회차와 전체 명령" isEventOnly={isEventOnly} onEventOnly={onEventOnly} />
      <label className="field">
        <span className="label">기간</span>
        <select className="input" value={filter.period} onChange={(e) => set({ period: e.target.value as AuditFilterValue['period'] })}>
          {PERIODS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="label">행위자</span>
        <select className="input" value={filter.actor} onChange={(e) => set({ actor: e.target.value as AuditActorFilter })}>
          {ACTORS.map((a) => (
            <option key={a.key} value={a.key}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="label">종류</span>
        <select className="input" value={filter.type} onChange={(e) => set({ type: e.target.value })}>
          <option value="ALL">모든 종류</option>
          {COMMAND_TYPES.map((t) => (
            <option key={t} value={t}>
              {typeLabel(t)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="label">검색(사유·명령)</span>
        <input className="input" type="search" value={filter.query} onChange={(e) => set({ query: e.target.value })} />
      </label>
    </div>
  );
}
