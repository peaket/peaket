// SCR-030 명령 목록과 걸러 보기.
import { countText } from '@/shared/lib/count';
import { COMMAND_STATES, COMMAND_TYPES, formatKstDateTime, stateLabel, stateTone, typeLabel, type CommandStateValue } from '../model/commands';
import type { CommandListState } from '../model/use-command-list';

export interface CommandListProps {
  list: CommandListState;
  selectedId: string | null;
  onSelect(commandId: string): void;
}

export function CommandList({ list, selectedId, onSelect }: CommandListProps) {
  const { load, filtered } = list;
  return (
    <section className="widget" aria-labelledby="h-cmd">
      <div className="widget-head" style={{ flexWrap: 'wrap' }}>
        <h2 className="t-sm fw-b" id="h-cmd">명령 {countText(load.kind === 'ready', filtered.length)}</h2>
        <div className="actions" style={{ gap: 8, flexWrap: 'wrap' }}>
          <select aria-label="상태" value={list.stateFilter} onChange={(e) => list.changeStateFilter(e.currentTarget.value as CommandStateValue | 'ALL')}>
            <option value="ALL">전체 상태</option>
            {COMMAND_STATES.map((s) => <option key={s} value={s}>{stateLabel(s)}</option>)}
          </select>
          <select aria-label="유형" value={list.typeFilter} onChange={(e) => list.changeTypeFilter(e.currentTarget.value)}>
            <option value="ALL">전체 유형</option>
            {COMMAND_TYPES.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}
          </select>
        </div>
      </div>
      <div className="input-group input-group-sm" style={{ marginTop: 8 }}>
        <input aria-label="검색" placeholder="사유·명령 ID·유형" value={list.query} onChange={(e) => list.setQuery(e.currentTarget.value)} />
      </div>
      {load.kind === 'loading' ? <p className="t-sm muted" style={{ marginTop: 12 }}>불러오는 중…</p> : null}
      {load.kind === 'error' ? <p className="t-sm" role="alert" style={{ marginTop: 12 }}>{load.message}</p> : null}
      <ul className="col" style={{ gap: 8, marginTop: 12, listStyle: 'none', padding: 0 }}>
        {filtered.map((c) => (
          <li key={c.commandId}>
            <button
              type="button"
              className={selectedId === c.commandId ? 'btn btn-outline' : 'btn btn-ghost'}
              // .btn의 nowrap을 풀고 긴 사유·UUID가 줄바꿈되게 한다(320px 가로 스크롤 방지)
              style={{ width: '100%', textAlign: 'left', display: 'block', padding: 12, whiteSpace: 'normal', overflowWrap: 'anywhere' }}
              onClick={() => onSelect(c.commandId)}
            >
              <span className="row between" style={{ gap: 8 }}>
                <span className="t-sm fw-b">{typeLabel(c.type)}</span>
                <span className={`badge badge-${stateTone(c.state)}`}>{stateLabel(c.state)}</span>
              </span>
              <span className="t-xs muted" style={{ display: 'block', marginTop: 4 }}>{c.reason}</span>
              <span className="t-xs muted" style={{ display: 'block', marginTop: 4 }}>
                {formatKstDateTime(c.createdAt)} · 시도 {c.attempts}회
              </span>
            </button>
          </li>
        ))}
        {load.kind === 'ready' && filtered.length === 0 ? <li className="t-sm muted">조건에 맞는 명령이 없습니다.</li> : null}
      </ul>
    </section>
  );
}
