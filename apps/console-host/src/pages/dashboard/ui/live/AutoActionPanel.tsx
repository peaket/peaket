// 탭 맨 위 '걸린 자동 조치'(d5 §7.2, ADR-0078 결정 2): 시스템이 스스로 건 조치가 무엇이고 어떻게 풀리는지. 걸린 것도 최근 풀린 것도 없으면 그리지 않는다.
import { kstDateTime } from '@/shared/lib/kst';
import { useLiveHost, type LiveAutoAction } from '@/shared/model/live-host';
import { NotReceived } from './frame';

function StateBadge({ action }: { action: LiveAutoAction }) {
  if (action.endedAt) return <span className="badge badge-outline">최근 풀림</span>;
  return action.needsHuman ? <span className="badge badge-warning">사람이 풂</span> : <span className="badge badge-primary">자동 해제 대기</span>;
}

function timeTextOf({ startedAt, endedAt }: LiveAutoAction): string {
  if (endedAt) return `${kstDateTime(endedAt)} 풀림`;
  return startedAt ? `${kstDateTime(startedAt)}부터` : '시작 시각 모름';
}

function Row({ action }: { action: LiveAutoAction }) {
  const title = [action.name, action.target, action.detail].filter(Boolean).join(' · ');
  return (
    <li className={`col${action.endedAt ? ' muted' : ''}`} style={{ gap: 4 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <span className="row wrap" style={{ gap: 8 }}>
          <StateBadge action={action} />
          <span className="t-sm fw-b">{title}</span>
        </span>
        <span className="t-xs muted num">{timeTextOf(action)}</span>
      </div>
      {action.endedAt ? null : <p className="t-xs muted">{`풀림: ${action.endCondition}`}</p>}
    </li>
  );
}

export function AutoActionPanel() {
  const actions = useLiveHost((s) => s.autoActions);
  const isKnown = useLiveHost((s) => s.autoActionsKnown);
  if (!isKnown) {
    return (
      <p className="row t-xs muted" id="w-auto" tabIndex={-1} style={{ gap: 8 }}>
        걸린 자동 조치 <NotReceived />
      </p>
    );
  }
  if (actions.length === 0) return null;
  const heldCount = actions.filter((a) => !a.endedAt).length;
  return (
    <section className="widget" id="w-auto" tabIndex={-1} aria-labelledby="w-auto-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="w-auto-h">
          {`걸린 자동 조치 ${heldCount}`}
        </h2>
      </div>
      <div className="widget-body">
        <ul className="col" style={{ gap: 12 }}>
          {actions.map((action) => (
            <Row key={`${action.name}-${action.target ?? ''}`} action={action} />
          ))}
        </ul>
        <p className="t-xs" style={{ paddingTop: 8, borderTop: '1px solid var(--border)' }}>
          <span className="fw-b">판단:</span> 사람이 푸는 조치는 적힌 명령이나 런북을 봅니다. 저절로 풀리는 조치가 오래 이어지면 엔지니어를 부릅니다
        </p>
      </div>
    </section>
  );
}
