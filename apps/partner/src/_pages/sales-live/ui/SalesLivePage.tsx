// SCR-026 실시간 판매 현황의 갈림길(/events/[id]/live).
// 소문자 UUID 공연이고 ?state=가 없으면 실제 API 경로(LiveSalesPage)를, 목업 ID나 ?state=가 있으면
// 디자인 미리보기(PreviewSalesLive)를 고른다(event-overview와 같은 규칙, ADR-0196).
// 미리보기의 ?state= 보드와 상태 전환기는 데이터를 잇는 뒤에도 남긴다.
import { readParam, type RouteProps } from '@/shared/lib/preview';
import { salesLiveModeOf } from '../model/live';
import { LiveSalesPage } from './LiveSalesPage';
import { PreviewSalesLive } from './PreviewSalesLive';

export default async function SalesLivePage({ params, searchParams }: RouteProps<{ id: string }>) {
  const { id } = await params;
  const sp = await searchParams;
  if (salesLiveModeOf(id, sp) === 'live') {
    const keep = new URLSearchParams();
    if (readParam(sp, 'theme') === 'dark') keep.set('theme', 'dark');
    if (readParam(sp, 'role') === 'member') keep.set('role', 'member');
    return <LiveSalesPage productionId={id} round={readParam(sp, 'round') ?? null} keep={keep.toString()} />;
  }
  return <PreviewSalesLive id={id} sp={sp} />;
}
