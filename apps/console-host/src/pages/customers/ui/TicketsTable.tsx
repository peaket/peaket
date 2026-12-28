// SCR-066 티켓 탭. 입장 코드는 싣지 않는다.
import type { FanTicket } from '../model/fans';
import { canReclaimTicket } from '../model/approval-request';
import { ticketStatusLabel, transferabilityLabel } from '../model/labels';
import { shown } from '../model/shown';
import type { FanList } from '../model/use-fan-history';
import { ListMore, ListStatus } from './ListNotes';

/** onRequest: 이 역할이 양도 회수를 요청할 수 있을 때만 */
export function TicketsTable({ list, onRequest }: { list: FanList<FanTicket>; onRequest?: ((ticket: FanTicket) => void) | undefined }) {
  const { state } = list;
  return (
    <>
      <ListStatus state={state} emptyText="티켓이 없습니다" />
      {state.kind === 'ready' && state.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">팬의 티켓. 입장 코드는 싣지 않습니다</caption>
            <thead>
              <tr>
                <th scope="col">공연</th>
                <th scope="col">좌석</th>
                <th scope="col">상태</th>
                <th scope="col">양도</th>
                <th scope="col">보유자</th>
                {onRequest ? <th scope="col" /> : null}
              </tr>
            </thead>
            <tbody>
              {state.items.map((t) => (
                <tr key={t.ticketId}>
                  <td>{shown(t.title)}</td>
                  <td className="t-xs">{shown(t.seatLabel)}</td>
                  <td className="t-xs">{ticketStatusLabel(t.status)}</td>
                  <td className="t-xs">{transferabilityLabel(t)}</td>
                  <td className="t-xs">{t.holderIsPayer ? '결제자' : '양도받음'}</td>
                  {onRequest ? (
                    <td>
                      {canReclaimTicket(t) ? (
                        <button className="btn btn-outline btn-sm" type="button" onClick={() => onRequest(t)}>
                          양도 회수 요청
                        </button>
                      ) : null}
                    </td>
                  ) : null}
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
