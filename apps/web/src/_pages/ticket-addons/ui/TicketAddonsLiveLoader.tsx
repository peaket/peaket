'use client';
// SCR-013 ③ 실제 화면을 첫 묶음에서 빼고 늦게 싣는다(docs/frontend.md §5.8). 브라우저가 개인 자료를 읽는 화면이라 서버 그리기에 기대지 않는다(ssr: false).
import dynamic from 'next/dynamic';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';

export const TicketAddonsLiveLoader = dynamic(() => import('./TicketAddonsLive').then((m) => m.TicketAddonsLive), {
  ssr: false,
  loading: () => (
    <div className="mx-auto w-full max-w-[1280px] px-4 pt-3 md:px-6 md:pt-6 lg:px-8">
      <PageLoadingSkeleton label="부가 상품을 불러오는 중" lines={4} />
    </div>
  ),
});
