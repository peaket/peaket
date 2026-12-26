// SCR-013 ③ / SCR-015 티켓 연동 부가 상품(/my/tickets/[ticketId]/addons, d5 §5.15 · 04 §2 '티켓 연동 부가 상품 모드').
// 실제 경로: 티켓 ID로 티켓 상세를 읽어(보유 확인) 이 회차 상품(listShopProducts?linkedEventId) + 이미 산 이용권(listTicketAddons)을
// 브라우저에서 읽고, 주문은 createTicketAddon → 공통 결제창(entities/payment)으로 잇는다(TicketAddonsLive).
// ?state=가 있거나 목업 티켓 ID(tkt-…)면 퍼블리싱 보드(TicketAddonsPreview, 목업)를 그대로 보인다. 실제 티켓 ID(UUID)만 서버 API 화면이다.
import { FAN_OPERATIONS as OPERATIONS } from '@peaket/api-client';
import { resolvePreviewTheme } from '@peaket/ds/Preview';
import { SCR015_ADDON_STATES } from '@/shared/config/screens.booking';
import type { PageProps } from '@/shared/lib/page-props';
import { AppShell } from '@/widgets/app-shell';
import { addonPreviewStateOf, isTicketId } from '../model/live';
import { TicketAddonsLiveLoader } from './TicketAddonsLiveLoader';

type Props = PageProps<{ ticketId: string }>;

/**
 * 계약(openapi)에 부가 상품 주문·결제 경로가 있는가. 생성 작업 표(OPERATIONS)에서 확인해 화면에 넘긴다.
 * 없으면 주문 버튼을 비활성하고 안내한다(임의 API를 만들지 않는다).
 */
const ORDER_ROUTE_AVAILABLE = Boolean(OPERATIONS.createTicketAddon && OPERATIONS.createShopOrderPayment);

export async function TicketAddonsPage({ params, searchParams }: Props) {
  const { ticketId } = await params;
  const sp = await searchParams;
  const preview = addonPreviewStateOf(sp, SCR015_ADDON_STATES);
  // ?state= 보드이거나 목업 티켓 ID(tkt-…)면 퍼블리싱 보드다. 실제 티켓 ID(UUID)는 서버 API 화면으로 간다
  if (preview || !isTicketId(ticketId)) {
    const { TicketAddonsPreview } = await import('./TicketAddonsPreview');
    return <TicketAddonsPreview ticketId={ticketId} state={preview ?? '기본'} dark={resolvePreviewTheme(sp) === 'dark'} />;
  }
  return (
    <AppShell current="shop">
      <main className="page-main" id="main" tabIndex={-1}>
        <TicketAddonsLiveLoader ticketId={ticketId} orderRouteAvailable={ORDER_ROUTE_AVAILABLE} />
      </main>
    </AppShell>
  );
}
