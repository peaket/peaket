'use client';
// SCR-072 알림함의 실제 화면을 첫 묶음에서 빼고 늦게 싣는다(docs/frontend.md §5.8). 브라우저가 개인 자료를 읽는 화면이라 서버 그리기에 기대지 않는다(ssr: false).
import dynamic from 'next/dynamic';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';

export const NotificationsLiveLoader = dynamic(() => import('./NotificationsLive').then((m) => m.NotificationsLive), {
  ssr: false,
  loading: () => <PageLoadingSkeleton label="알림을 불러오는 중입니다" lines={3} />,
});
