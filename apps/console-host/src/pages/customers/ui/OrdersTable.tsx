// SCR-066 주문 탭. 줄마다 예매자의 가린 값을 열고, 분쟁 대비 보전 표시를 건다.
import { useState } from 'react';
import { orderStatusLabel } from '@/entities/order';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { RetentionHoldPanel } from '@/features/retention-hold';
import { wonText, type FanOrder } from '../model/fans';
import { canRefundOrder } from '../model/approval-request';
import { shown } from '../model/shown';
import type { FanList } from '../model/use-fan-history';
import type { Revealed } from '../model/use-fan-reveal';
import { ListMore, ListStatus } from './ListNotes';

export interface OrdersTableProps {
  list: FanList<FanOrder>;
  orderRevealed: Record<string, Revealed>;
  /** 휴대폰에서는 가린 값을 열지 않는다(d5 §3.9). 없으면 단추를 두지 않는다 */
  onReveal?: ((orderId: string) => void) | undefined;
  /** 이 역할이 주문의 환급을 요청할 수 있을 때만 */
  onRequest?: ((order: FanOrder) => void) | undefined;
}

export function OrdersTable({ list, orderRevealed, onReveal, onRequest }: OrdersTableProps) {
  const { state } = list;
  const [holdFor, setHoldFor] = useState<FanOrder | null>(null);
  return (
    <>
      <ListStatus state={state} emptyText="주문이 없습니다" />
      {state.kind === 'ready' && state.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">팬의 주문 원장. 최신 주문이 위에 옵니다</caption>
            <thead>
              <tr>
                <th scope="col">주문번호</th>
                <th scope="col">예매번호</th>
                <th scope="col">공연·상품</th>
                <th scope="col">상태</th>
                <th scope="col">금액</th>
                <th scope="col">예매자</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {state.items.map((o) => {
                const rev = orderRevealed[o.orderId];
                return (
                  <tr key={o.orderId}>
                    <td className="mono t-xs">{shown(o.orderNo)}</td>
                    <td className="mono t-xs">{shown(o.reservationNo)}</td>
                    <td>{shown(o.title)}</td>
                    <td className="t-xs">{orderStatusLabel(o.status)}</td>
                    <td className="t-xs">{wonText(o.amount)}</td>
                    <td className="t-xs">
                      {rev?.name ?? shown(o.buyerNameMasked)} · {rev?.phone ?? shown(o.buyerPhoneMasked)}
                    </td>
                    <td>
                      <span className="row" style={{ gap: 6 }}>
                        {onReveal ? (
                          <button className="btn btn-outline btn-sm" type="button" onClick={() => onReveal(o.orderId)}>
                            열람
                          </button>
                        ) : null}
                        <button className="btn btn-outline btn-sm" type="button" aria-expanded={holdFor?.orderId === o.orderId} onClick={() => setHoldFor(holdFor?.orderId === o.orderId ? null : o)}>
                          보전
                        </button>
                        {onRequest && canRefundOrder(o) ? (
                          <button className="btn btn-outline btn-sm" type="button" onClick={() => onRequest(o)}>
                            승인 업무 만들기
                          </button>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {holdFor ? <RetentionHoldPanel reauthDialog={ReauthDialog} key={holdFor.orderId} target={{ kind: holdFor.kind === 'MERCH' ? 'MERCH_ORDER' : 'ORDER', id: holdFor.orderId }} title={`보전 표시: 주문 ${holdFor.orderNo || '번호 없음'}`} /> : null}
      <ListMore list={list} />
    </>
  );
}
