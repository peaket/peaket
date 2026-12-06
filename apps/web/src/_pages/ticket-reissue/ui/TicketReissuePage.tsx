// SCR-013 부스 재발급 별도 경로(/my/tickets/[ticketId]/reissue, CIFIX-WB ⑥, F-05-2, 소유자 결정 H-1).
// 월렛 첫 화면에서 BoothReissueLive(→entities/wallet의 Dexie, qr-matrix의 qrcode)를 빼고 이 경로만 그 무거운 부품을 가져간다.
// 서버는 티켓 ID를 기다려 화면에 넘기고, 실제 흐름(동의 → 본인확인 → 부스 코드 → 기기 등록)은 BoothReissueLive가 잇는다.
import Link from 'next/link';
import type { PageProps } from '@/shared/lib/page-props';
import { AppShell } from '@/widgets/app-shell';
import { BoothReissueLive, DeviceQrLazy } from '@/widgets/ticket-wallet/browser';

/** 주소 조각을 한 번 더 풀어 쓴다. 이미 푼 값이면 그대로 쓴다(퍼센트 부호가 든 ID도 화면을 막지 않는다) */
function decodeTicketId(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function TicketReissuePage({ params }: PageProps<{ ticketId: string }>) {
  // 주소 값을 기다려 요청 때 그린다. 기다리지 않으면 빌드가 티켓 ID 없는 대체 셸을 만든다(TicketDetailPage와 같은 까닭)
  const { ticketId: raw } = await params;
  const ticketId = decodeTicketId(raw);
  const walletHref = `/my/tickets/${encodeURIComponent(ticketId)}`;
  return (
    <AppShell dark={false}>
      <main className="page-main" id="main" tabIndex={-1}>
        <div className="col mx-auto w-full max-w-[600px] gap-6 px-4 pt-5 pb-10 md:px-6 md:pb-12 lg:px-8 lg:pt-8 lg:pb-16">
          <div className="col gap-2">
            <Link className="row t-sm gap-0.5 self-start text-(--text-muted)" href={walletHref}>
              <i className="ic ic-chevron-left ic-16" aria-hidden="true" />마이 티켓
            </Link>
            <h1 className="t-xl lg:text-[32px] lg:leading-[42px]">부스 재발급</h1>
            <p className="t-sm muted">입장이 시작된 뒤 저장 공간 정리로 이 기기의 입장 키가 지워졌을 때, 현장 부스에서 다시 받는 절차입니다.</p>
          </div>
          <BoothReissueLive
            seat="이 티켓"
            showButton
            initialOpen
            ticketId={ticketId}
            registeredQr={<DeviceQrLazy ticketId={ticketId} label="입장 QR, 부스 재발급 뒤 새로 등록한 기기" />}
          />
          <p className="t-xs muted">
            입장이 시작되기 전이라면 월렛에서 다시 로그인해 이 기기로 바로 받을 수 있습니다.{' '}
            <Link className="link-more" href={walletHref}>
              마이 티켓으로 돌아가기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          </p>
        </div>
      </main>
    </AppShell>
  );
}
