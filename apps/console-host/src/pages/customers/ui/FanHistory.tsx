// SCR-066 계정 이력의 탭 다섯과 [이 계정으로 승인 업무 만들기](d5 §7.14). 주문 줄에서 연 값은 탭을 오가도 남게 계정 부품이 들고 있다.
import { useState } from 'react';
import { BigScreenNote } from '@/features/screen-access';
import { canReclaimTicket, canReclaimTransfer, canRefundOrder, orderTarget, requestKindsFor, ticketTarget, type RequestTarget } from '../model/approval-request';
import type { FanDetail, FanTransfer, OpsRole } from '../model/fans';
import type { Revealed } from '../model/use-fan-reveal';
import { useFanHistory, type ListState } from '../model/use-fan-history';
import { ApprovalRequestDialog } from './ApprovalRequestDialog';
import { CasesTable } from './CasesTable';
import { OrdersTable } from './OrdersTable';
import { QueueTable } from './QueueTable';
import { TicketsTable } from './TicketsTable';
import { TransfersTable } from './TransfersTable';

export interface FanHistoryProps {
  detail: FanDetail;
  /** 아직 모르면 null */
  role: OpsRole | null;
  /** 가림 열람과 요청 만들기는 휴대폰 범위 밖이다(d5 §3.9) */
  isPhone: boolean;
  orderRevealed: Record<string, Revealed>;
  onRevealOrder(orderId: string): void;
}

const readyItems = <T,>(state: ListState<T>): readonly T[] => (state.kind === 'ready' ? state.items : []);

export function FanHistory({ detail, role, isPhone, orderRevealed, onRevealOrder }: FanHistoryProps) {
  const history = useFanHistory(detail, role);
  /** 열린 대화상자. target이 null이면 대상부터 고른다 */
  const [request, setRequest] = useState<{ target: RequestTarget | null } | null>(null);
  const kinds = requestKindsFor(role ?? '');
  const canRequestRefund = !isPhone && kinds.includes('SYSTEM_FAULT_REFUND');
  const canRequestReclaim = !isPhone && kinds.includes('TRANSFER_RECLAIM');

  const transferTarget = (t: FanTransfer): RequestTarget => {
    const ticket = readyItems(history.tickets.state).find((x) => x.ticketId === t.ticketId);
    return ticket ? ticketTarget(ticket) : { type: 'ticket', id: t.ticketId, label: `${t.counterpartNicknameMasked ?? '상대'}에게 ${t.direction === 'RECEIVED' ? '받은' : '보낸'} 표 …${t.ticketId.slice(-6)}` };
  };
  const candidates = (): RequestTarget[] => {
    if (canRequestRefund) return readyItems(history.orders.state).filter(canRefundOrder).map(orderTarget);
    const held = readyItems(history.tickets.state).filter(canReclaimTicket).map(ticketTarget);
    const moved = readyItems(history.transfers.state).filter(canReclaimTransfer).map(transferTarget);
    return [...new Map([...moved, ...held].map((target) => [target.id, target])).values()];
  };
  const isLoadingCandidates = canRequestRefund ? history.orders.state.kind === 'loading' : [history.tickets, history.transfers].some((list) => list.state.kind === 'loading');

  const openRequest = () => {
    history.load(canRequestRefund ? ['orders'] : ['tickets', 'transfers']);
    setRequest({ target: null });
  };

  const openedList = () => {
    const info = history.tabs.find((t) => t.key === history.tab);
    if (!info?.enabled) return <p className="t-sm muted">{info?.reason ?? '볼 수 없는 탭입니다'}</p>;
    if (history.tab === 'orders')
      return (
        <OrdersTable
          list={history.orders}
          orderRevealed={orderRevealed}
          onReveal={isPhone ? undefined : onRevealOrder}
          onRequest={canRequestRefund ? (order) => setRequest({ target: orderTarget(order) }) : undefined}
        />
      );
    if (history.tab === 'tickets') return <TicketsTable list={history.tickets} onRequest={canRequestReclaim ? (ticket) => setRequest({ target: ticketTarget(ticket) }) : undefined} />;
    if (history.tab === 'transfers') return <TransfersTable list={history.transfers} onRequest={canRequestReclaim ? (transfer) => setRequest({ target: transferTarget(transfer) }) : undefined} />;
    if (history.tab === 'queue') return <QueueTable list={history.queue} />;
    return <CasesTable list={history.cases} />;
  };
  const closedReasons = [...new Set(history.tabs.flatMap((t) => (t.reason ? [`${t.label}: ${t.reason}`] : [])))];

  return (
    <>
      <section className="widget" aria-labelledby="h-tabs">
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="h-tabs">
            계정 이력
          </h2>
        </div>
        <div className="row wrap" role="tablist" aria-label="팬 계정 이력" style={{ gap: 4, padding: '12px 16px' }}>
          {history.tabs.map((t) => (
            <button
              key={t.key}
              className={t.key === history.tab ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
              type="button"
              role="tab"
              aria-selected={t.key === history.tab}
              disabled={!t.enabled}
              onClick={() => history.setTab(t.key)}
            >
              {t.label}
              {!t.enabled ? <span className="sr-only"> (비활성: {t.reason})</span> : null}
            </button>
          ))}
        </div>
        {closedReasons.length > 0 && role !== null ? (
          <p className="t-xs muted" style={{ padding: '0 16px' }}>
            {closedReasons.join(' · ')}
          </p>
        ) : null}
        <div className="widget-body" style={{ gap: 10 }}>
          {openedList()}
        </div>
      </section>
      {isPhone ? <BigScreenNote what="가린 값 열람과 승인 업무 만들기는 태블릿이나 데스크톱에서 합니다" /> : null}
      {canRequestRefund || canRequestReclaim ? (
        <div className="row wrap" style={{ gap: 12 }}>
          <button className="btn btn-primary" type="button" onClick={openRequest}>
            이 계정으로 승인 업무 만들기
          </button>
          <p className="t-xs muted">{canRequestReclaim ? 'CS 책임자는 양도 회수를 요청합니다. 환불과 면제는 CS 담당자(cs_agent)가 요청하고 책임자가 승인합니다.' : 'CS 담당자는 환불·면제·미성년자 계약 취소를 요청합니다. 양도 회수는 CS 책임자(cs_lead)가 요청합니다.'}</p>
        </div>
      ) : null}
      {request ? (
        <ApprovalRequestDialog
          accountId={detail.accountId}
          role={role ?? ''}
          target={request.target}
          candidates={request.target ? [] : candidates()}
          isLoadingCandidates={isLoadingCandidates}
          onClose={() => setRequest(null)}
        />
      ) : null}
    </>
  );
}
