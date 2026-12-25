'use client';
// SCR-054 실제 목록을 첫 묶음에서 빼고 늦게 싣는다(docs/frontend.md §5.8). 브라우저가 개인 목록을 읽는 화면이라 서버 그리기에 기대지 않는다(ssr: false).
import dynamic from 'next/dynamic';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';

export const LikesLiveLoader = dynamic(() => import('./LikesLive').then((m) => m.LikesLive), {
  ssr: false,
  loading: () => <PageLoadingSkeleton label="찜한 공연을 불러오는 중" lines={4} />,
});
