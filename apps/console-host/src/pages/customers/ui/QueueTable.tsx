// SCR-066 대기 참여 탭. 본인 확인을 요청한 문의·건이 있을 때만 열린다(d5 §7.14). 순번·위험 점수는 없다.
import { kstDateTime, type FanQueueEntry } from '@/features/fan-desk';
import { queueStatusLabel } from '../model/labels';
import { shown } from '../model/shown';
import type { FanList } from '../model/use-fan-history';
import { ListMore, ListStatus } from './ListNotes';

export function QueueTable({ list }: { list: FanList<FanQueueEntry> }) {
  const { state } = list;
  return (
    <>
      <ListStatus state={state} emptyText="대기 참여 기록이 없습니다" />
      {state.kind === 'ready' && state.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">본인 확인을 요청한 건이 있을 때만 보이는 대기 참여. 순번·위험 점수는 없습니다</caption>
            <thead>
              <tr>
                <th scope="col">공연</th>
                <th scope="col">상태</th>
                <th scope="col">들어온 때</th>
                <th scope="col">끝난 때</th>
              </tr>
            </thead>
            <tbody>
              {state.items.map((q, i) => (
                <tr key={`${q.eventId}-${i}`}>
                  <td>{shown(q.title)}</td>
                  <td className="t-xs">{queueStatusLabel(q.status)}</td>
                  <td className="t-xs">{kstDateTime(q.enteredAt)}</td>
                  <td className="t-xs">{q.endedAt ? kstDateTime(q.endedAt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <ListMore list={list} />
    </>
  );
}
