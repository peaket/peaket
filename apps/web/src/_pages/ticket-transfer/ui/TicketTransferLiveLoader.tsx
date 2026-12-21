'use client';
// SCR-014 실제 화면을 첫 묶음에서 빼고 늦게 싣는다(docs/frontend.md §5.8 '그 밖 소비자 화면' 200KB).
// 미리보기(목업 티켓·?state=)는 TicketTransferPage가 지금처럼 서버에서 그리고, 이 로더는 UUID 티켓만 쓴다.
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';

const TicketTransferLive = dynamic(() => import('./TicketTransferLive').then((m) => m.TicketTransferLive), {
  ssr: false,
  loading: () => <TransferLoading />,
});

function TransferLoading() {
  return (
    <main className="page-main px-4 pt-4 pb-10 md:px-6 md:pt-5 md:pb-12 lg:px-8 lg:pt-8 lg:pb-16" id="main" tabIndex={-1}>
      <div className="col mx-auto w-full max-w-[600px] gap-6 lg:max-w-[640px]">
        <div className="col gap-2">
          <Link className="row t-sm gap-0.5 self-start text-(--text-muted)" href="/my/tickets">
            <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
            마이 티켓
          </Link>
          <h1 className="t-xl lg:text-2xl">티켓 양도</h1>
        </div>
        <PageLoadingSkeleton label="티켓과 양도 조건을 불러오는 중" lines={4} />
      </div>
    </main>
  );
}

export function TicketTransferLiveShell({ ticketId }: { ticketId: string }) {
  return <TicketTransferLive ticketId={ticketId} />;
}
