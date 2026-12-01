'use client';
// SCR-055 실제 주문 상세를 첫 묶음에서 빼고 늦게 싣는다(docs/frontend.md §5.8).
// 실제 화면은 브라우저에서 개인 주문을 읽는 클라이언트 화면이라 서버 그리기에 기대지 않는다(ssr: false).
// 목업 보드(?state=·목업 주문 ID)는 OrderDetailPage가 지금처럼 서버에서 그리고, 이 로더는 실제 주문 ID만 쓴다.
import dynamic from 'next/dynamic';
import { AppShell } from '@/widgets/app-shell';

const LiveOrderDetail = dynamic(() => import('./LiveOrderDetail').then((m) => m.LiveOrderDetail), {
  ssr: false,
  loading: () => <DetailLoading />,
});

export function LiveOrderDetailLoader({ orderId }: { orderId: string }) {
  return <LiveOrderDetail orderId={orderId} />;
}

/** 실행부를 받는 동안의 얇은 뼈대(레이아웃이 튀지 않게 제목과 카드 자리만 둔다) */
function DetailLoading() {
  return (
    <AppShell>
      <main className="page-main px-4 pt-4 pb-8 md:px-6 md:pt-5 md:pb-10 lg:px-8 lg:pt-8 lg:pb-16" id="main" tabIndex={-1}>
        <div className="col mx-auto w-full max-w-[640px] gap-4 md:gap-5 lg:max-w-[760px] lg:gap-6">
          <div className="card pad-lg col" style={{ gap: 12 }} role="status">
            <span className="skel" style={{ height: 28, width: '45%' }} />
            <span className="skel" style={{ height: 64 }} />
            <p className="t-sm muted">주문을 불러오는 중…</p>
          </div>
        </div>
      </main>
    </AppShell>
  );
}
