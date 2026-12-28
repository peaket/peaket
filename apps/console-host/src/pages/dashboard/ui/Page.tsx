// SCR-029 중앙 관제 대시보드(/dashboard?event=&tab=, d5 §7.2). 실제 값 화면과 견본 보드 가운데 하나를 연다.
import { lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { LiveDashboard } from './live/LiveDashboard';
import { ReadPending } from './ReadState';

// 견본은 개발 서버의 ?state= 미리보기에서만 쓴다. 실제 화면이 받는 덩어리에 넣지 않는다
const BoardPage = lazy(() => import(/* webpackChunkName: "scr-029-board" */ './BoardPage').then((m) => ({ default: m.BoardPage })));

export function Page() {
  const [params] = useSearchParams();
  const isBoard = (__PREVIEW__ && params.get('state') !== null) || !opsApiAvailable();
  if (!isBoard) return <LiveDashboard />;
  return (
    <Suspense fallback={<ReadPending text="대시보드를 불러오는 중입니다…" />}>
      <BoardPage />
    </Suspense>
  );
}
