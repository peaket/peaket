// SCR-066 양도 탭. 상대 닉네임은 서버가 가린 값이다.
import { directionLabel, kstDateTime, type FanTransfer } from '../model/fans';
import { canReclaimTransfer } from '../model/approval-request';
import { transferStatusLabel } from '../model/labels';
import { shown } from '../model/shown';
import type { FanList } from '../model/use-fan-history';
import { ListMore, ListStatus } from './ListNotes';

/** onRequest: 이 역할이 양도 회수를 요청할 수 있을 때만 */
export function TransfersTable({ list, onRequest }: { list: FanList<FanTransfer>; onRequest?: ((transfer: FanTransfer) => void) | undefined }) {
  const { state } = list;
  return (
    <>
      <ListStatus state={state} emptyText="양도 요청이 없습니다" />
      {state.kind === 'ready' && state.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">팬의 양도 요청. 상대 닉네임은 가린 값입니다</caption>
            <thead>
              <tr>
                <th scope="col">방향</th>
                <th scope="col">상대</th>
                <th scope="col">상태</th>
                <th scope="col">요청</th>
                <th scope="col">끝난 때</th>
                {onRequest ? <th scope="col" /> : null}
              </tr>
            </thead>
            <tbody>
              {state.items.map((t) => (
                <tr key={t.offerId}>
                  <td>{directionLabel(t.direction)}</td>
                  <td>{shown(t.counterpartNicknameMasked)}</td>
                  <td className="t-xs">{transferStatusLabel(t.status)}</td>
                  <td className="t-xs">{kstDateTime(t.createdAt)}</td>
                  <td className="t-xs">{t.closedAt ? kstDateTime(t.closedAt) : '—'}</td>
                  {onRequest ? (
                    <td>
                      {canReclaimTransfer(t) ? (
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
