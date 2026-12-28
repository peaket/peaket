// SCR-071 ⑧ 사건 기록: 누가·언제·무엇을·왜. 최근 것이 위에 온다.
import { Widget } from '@peaket/ds/Widget';
import { reasonText } from '@/entities/fraud-case';
import { useStaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { eventLine } from '../model/case-events';
import type { CaseDetail } from '../model/investigation-case';

const TEXTS = { reasonOf: reasonText, timeOf: kstDateTime };

export function CaseLog({ detail }: { detail: CaseDetail }) {
  const nameOf = useStaffName();
  const events = [...detail.events].sort((a, b) => b.seq - a.seq);
  return (
    <Widget title={`사건 기록 ${events.length}`}>
      {events.length === 0 ? <p className="t-sm muted">아직 기록이 없습니다.</p> : null}
      <ol className="timeline fraud-log">
        {events.map((e) => {
          const { what, why } = eventLine(e, detail.members, TEXTS);
          return (
            <li className="tl-item" key={e.seq}>
              <span className="tl-dot" />
              <span className="col" style={{ gap: 2, minWidth: 0 }}>
                <span className="t-sm fw-b">{what}</span>
                {why ? <span className="t-sm fraud-prose">{why}</span> : null}
                <span className="t-xs muted">{kstDateTime(e.occurredAt)} · {e.actorId ? nameOf(e.actorId) : '시스템'}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </Widget>
  );
}
