'use client';
// SCR-041 실제 화면을 첫 묶음에서 빼고 늦게 싣는다(docs/frontend.md §5.8 '그 밖 소비자 화면' 200KB).
// 실제 화면은 브라우저 저장소·API를 쓰는 클라이언트 화면이라 서버 그리기에 기대지 않는다(ssr: false, R-T21 ③).
import dynamic from 'next/dynamic';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';

const TransferOfferLive = dynamic(() => import('./TransferOfferLive').then((m) => m.TransferOfferLive), {
  ssr: false,
  loading: () => <OfferLoading />,
});

function OfferLoading() {
  return (
    <main className="page-main px-4 pt-5 pb-10 md:px-6 md:pt-6 md:pb-12 lg:px-8 lg:pt-10 lg:pb-16" id="main" tabIndex={-1}>
      <div className="col mx-auto w-full max-w-[600px] gap-6">
        <h1 className="t-xl lg:text-2xl">양도 받기</h1>
        <PageLoadingSkeleton label="양도 요청을 불러오는 중" lines={4} />
      </div>
    </main>
  );
}

export function TransferOfferLiveShell({ offerId }: { offerId: string }) {
  return <TransferOfferLive offerId={offerId} />;
}
