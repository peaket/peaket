'use client';
// SCR-055 실제 주문 목록. 티켓과 굿즈를 createdAt으로 섞고, 한쪽이 실패하면 다른 쪽만 그리고 부분 실패를 알린다.
import { useMyOrders } from '@/entities/order/browser';
import { WebQueryProvider } from '@/shared/api/query-client';
import { isUnauthorizedError } from '@/shared/api/refresh';
import { OrderHistoryTabs } from '@/widgets/order-history';
import { liveRows, partialFailureNotice } from '../model/live';

export function OrderList() {
  return (
    <WebQueryProvider>
      <Orders />
    </WebQueryProvider>
  );
}

function Orders() {
  const { isPending, ticket, goods, error, retry } = useMyOrders();
  if (isPending) return <OrderHistoryTabs rows={[]} defaultTab="all" view="cards" loading />;
  if (error) {
    return (
      <div className="card state col" role="status" style={{ gap: 12 }}>
        <p className="t-md muted">{isUnauthorizedError(error) ? '로그인한 뒤 다시 확인해 주세요.' : '주문 내역을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.'}</p>
        <button className="btn btn-outline" type="button" onClick={retry}>
          다시 시도
        </button>
      </div>
    );
  }
  const rows = liveRows({ ticket: ticket ?? [], goods: goods ?? [] });
  const notice = partialFailureNotice(ticket !== undefined, goods !== undefined);
  return (
    <div className="col" style={{ gap: 12 }}>
      {notice ? (
        <div className="banner banner-warning" role="status">
          <div className="banner-body">{notice}</div>
        </div>
      ) : null}
      <OrderHistoryTabs rows={rows} defaultTab="all" view="cards" empty={rows.length === 0} />
    </div>
  );
}
