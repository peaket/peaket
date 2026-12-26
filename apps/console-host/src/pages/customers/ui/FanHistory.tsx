// SCR-066 계정 이력의 탭 다섯. 주문 줄에서 연 값은 탭을 오가도 남게 계정 부품이 들고 있다.
import type { FanDetail, OpsRole } from '../model/fans';
import type { Revealed } from '../model/use-fan-reveal';
import { useFanHistory } from '../model/use-fan-history';
import { CasesTable } from './CasesTable';
import { OrdersTable } from './OrdersTable';
import { QueueTable } from './QueueTable';
import { TicketsTable } from './TicketsTable';
import { TransfersTable } from './TransfersTable';

export interface FanHistoryProps {
  detail: FanDetail;
  /** 아직 모르면 null */
  role: OpsRole | null;
  orderRevealed: Record<string, Revealed>;
  onRevealOrder(orderId: string): void;
}

export function FanHistory({ detail, role, orderRevealed, onRevealOrder }: FanHistoryProps) {
  const history = useFanHistory(detail, role);

  const openedList = () => {
    const info = history.tabs.find((t) => t.key === history.tab);
    if (!info?.enabled) return <p className="t-sm muted">{info?.reason ?? '볼 수 없는 탭입니다'}</p>;
    if (history.tab === 'orders') return <OrdersTable list={history.orders} orderRevealed={orderRevealed} onReveal={onRevealOrder} />;
    if (history.tab === 'tickets') return <TicketsTable list={history.tickets} />;
    if (history.tab === 'transfers') return <TransfersTable list={history.transfers} />;
    if (history.tab === 'queue') return <QueueTable list={history.queue} />;
    return <CasesTable list={history.cases} />;
  };

  return (
    <section className="widget" aria-labelledby="h-tabs">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-tabs">
          계정 이력
        </h2>
      </div>
      <div className="row wrap" role="tablist" aria-label="팬 계정 이력" style={{ gap: 4, padding: '0 16px 12px' }}>
        {history.tabs.map((t) => (
          <button
            key={t.key}
            className={t.key === history.tab ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}
            type="button"
            role="tab"
            aria-selected={t.key === history.tab}
            disabled={!t.enabled}
            title={t.reason ?? undefined}
            onClick={() => history.setTab(t.key)}
          >
            {t.label}
            {!t.enabled ? <span className="sr-only"> (비활성: {t.reason})</span> : null}
          </button>
        ))}
      </div>
      <div className="widget-body" style={{ gap: 10 }}>
        {openedList()}
      </div>
    </section>
  );
}
