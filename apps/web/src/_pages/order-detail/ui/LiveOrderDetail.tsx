'use client';
// SCR-055 실제 주문 상세(F-07-2 남은 몫, openapi GET /v1/orders/{orderId}·GET /v1/shop/orders/{orderId}, d5 §5.29).
// 목록(SCR-055 LiveOrders)의 링크 /my/orders/{orderId}로 들어온 실제 주문 ID를 두 경로로 읽는다:
// 티켓 주문은 purchase-svc, 굿즈·부가 상품 주문은 core-svc다. 둘 다 404면 없는 주문(남의 주문도 같은 404)이라 notFound()로 기존 404 화면을 연다.
// 401은 /login?next=로 보내고, 그 밖의 실패(5xx·연결 실패)는 문의 번호와 [다시 시도]를 보인다. 서버 title·detail은 화면에 쓰지 않는다.
// 목업 보드는 OrderDetailPage가 ?state=·목업 주문 ID에만 그리고, 이 부품은 목업 자료를 가져오지 않는다.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OrderDetail, ShopOrderDetail } from '@peaket/api-client/model';
import { orderQuery } from '@/entities/order/browser';
import { WebQueryProvider } from '@/shared/api/query-client';
import { isUnauthorizedError } from '@/shared/api/refresh';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { AppShell } from '@/widgets/app-shell';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import { RestrictedViewNote } from '@/shared/ui/RestrictedViewNote';
import { VoucherQr } from '@/shared/ui/VoucherQr';
import { badgeClass } from '@/widgets/order-history';
import {
  cancellationsOf,
  compensationOf,
  entryOpensText,
  eventWhenText,
  FULFILLMENT_TEXT,
  GOODS_TITLE,
  goodsBadgesOf,
  goodsItemsOf,
  goodsRefundsOf,
  orderedText,
  paymentText,
  pickupWindowText,
  purchaseConfirmedText,
  quantityOf,
  seatsText,
  sellerViewOf,
  tiersText,
  ticketBadgesOf,
  ticketTitleOf,
  traceIdOf,
  virtualAccountOf,
  type SellerView,
} from '../model/live';
import { cancelFormOf } from '../model/cancel-request';
import { returnFormOf } from '../model/return-request';
import { CancelRequestLive } from './CancelRequestLive';
import { ReturnRequestLive } from './ReturnRequestLive';
import { BackLink, DetailHead, InquiryLink, LegalBanner, MinorNotice, MORE, NumberCard } from './DetailParts';

const won = (n: number): string => `₩${new Intl.NumberFormat('ko-KR').format(n)}`;

export interface LiveOrderDetailProps {
  orderId: string;
}

export function LiveOrderDetail(props: LiveOrderDetailProps) {
  return (
    <WebQueryProvider>
      <OrderScreen {...props} />
    </WebQueryProvider>
  );
}

type OrderScreenProps = LiveOrderDetailProps;

function OrderScreen({ orderId }: OrderScreenProps) {
  const { data: order, error, isFetching, refetch } = useQuery(orderQuery(orderId));
  const isSignedOut = !order && isUnauthorizedError(error);

  useEffect(() => {
    if (isSignedOut) window.location.assign(loginHrefAfterRefresh(`/my/orders/${encodeURIComponent(orderId)}`));
  }, [isSignedOut, orderId]);

  if (isSignedOut) return <LoginMoving />;
  if (!order) return isFetching ? <Loading /> : <LoadError traceId={traceIdOf(error)} onRetry={() => void refetch()} />;
  // 없는 주문은 기존 404 화면((request)/not-found)으로 보낸다. 반드시 그리는 중에 던져야 경계가 받는다.
  if (order.kind === 'notfound') notFound();
  if (order.kind === 'forbidden') return <Forbidden />;

  return <AppShell>{order.kind === 'ticket' ? <TicketView d={order.detail} /> : <GoodsView d={order.detail} />}</AppShell>;
}

function PageMain({ children }: { children: ReactNode }) {
  return (
    <main className="page-main px-4 pt-4 pb-8 md:px-6 md:pt-5 md:pb-10 lg:px-8 lg:pt-8 lg:pb-16" id="main" tabIndex={-1}>
      <div className="col mx-auto w-full max-w-[640px] gap-4 md:gap-5 lg:max-w-[760px] lg:gap-6">{children}</div>
    </main>
  );
}

function Loading() {
  return (
    <AppShell>
      <PageMain>
        <PageLoadingSkeleton label="주문을 불러오는 중" lines={4} className="card" />
      </PageMain>
    </AppShell>
  );
}

function LoginMoving() {
  return (
    <AppShell>
      <PageMain>
        <div className="card state" role="status">
          <p className="t-md">로그인이 필요합니다. 로그인 화면으로 이동합니다…</p>
        </div>
      </PageMain>
    </AppShell>
  );
}

function Forbidden() {
  return (
    <AppShell>
      <PageMain>
        <div className="card state col" style={{ gap: 12 }} role="alert">
          <h1 className="t-lg">이 주문을 볼 권한이 없습니다</h1>
          <p className="t-sm">로그인한 계정의 주문만 볼 수 있습니다. 계정을 확인한 뒤 다시 시도해 주세요.</p>
          <div className="row" style={{ gap: 8 }}>
            <Link className="btn btn-primary" href="/my/orders">
              예매·주문 내역으로
            </Link>
            <Link className="btn btn-outline" href="/login">
              로그인
            </Link>
          </div>
        </div>
      </PageMain>
    </AppShell>
  );
}

function LoadError({ traceId, onRetry }: { traceId: string | undefined; onRetry: () => void }) {
  return (
    <AppShell>
      <PageMain>
        <div className="card state col" style={{ gap: 12 }} role="alert">
          <h1 className="t-lg">주문을 불러오지 못했습니다</h1>
          <p className="t-sm">잠시 뒤 다시 시도해 주세요. 계속되면 고객센터에 문의해 주세요.</p>
          {traceId ? <p className="t-xs muted">문의 번호 {traceId}</p> : null}
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-primary" type="button" onClick={onRetry}>
              다시 시도
            </button>
            <Link className="btn btn-outline" href="/my/orders">
              예매·주문 내역으로
            </Link>
          </div>
        </div>
      </PageMain>
    </AppShell>
  );
}

function TicketView({ d }: { d: OrderDetail }) {
  const payment = paymentText(d.payment);
  const title = ticketTitleOf(d);
  const badges = ticketBadgesOf(d);
  const seats = seatsText(d.seats);
  const va = virtualAccountOf(d);
  const tickets = (d.seats ?? []).flatMap((s) => (s.ticketId ? [{ ticketId: s.ticketId, seatLabel: s.seatLabel }] : []));
  const sub = [eventWhenText(d), d.placeName, entryOpensText(d) ? `입장 시작 ${entryOpensText(d)}` : undefined].filter(Boolean).join(' · ');
  const comp = compensationOf(d);
  const cancellations = cancellationsOf(d);
  const seller = sellerViewOf(d.seller);

  return (
    <PageMain>
      <BackLink />
      <DetailHead title={title} badges={badges} />
      <NumberCard label={title === '예매 확인서' ? '예매번호' : '주문번호'} number={d.bookingNumber} />

      <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
        <span className="card-flat center muted h-[52px] w-[52px] flex-none md:h-14 md:w-14 lg:h-[52px] lg:w-[52px]" aria-hidden="true">
          <i className="ic ic-ticket ic-24" />
        </span>
        <div className="col grow" style={{ gap: 4 }}>
          <h2 className="t-md fw-b">{d.eventTitle || '공연'}</h2>
          <p className="t-sm muted">{sub || '공연 정보를 확인 중입니다'}</p>
        </div>
      </div>

      {va ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-clock" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">입금 대기 · {va.bank}</span>
            입금 기한은 {va.dueText}입니다. 입금이 확인되면 예매가 확정됩니다. 입금 계좌는 결제 안내에서 확인해 주세요.
            <Link className="link-more" href={`/booking/${encodeURIComponent(d.eventId)}/result?order=${encodeURIComponent(d.orderId)}`} style={{ marginLeft: 8 }}>
              입금 안내 보기
              {MORE}
            </Link>
          </div>
        </div>
      ) : null}

      {d.status === 'FAILED' ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">주문이 취소되었습니다</span>
            {d.failureReason === 'DEPOSIT_OVERDUE' ? '입금 기한이 지나 주문이 취소되고 좌석이 풀렸습니다.' : '결제·발권이 끝나지 않아 주문이 취소되었습니다.'}
          </div>
        </div>
      ) : null}

      <RestrictedViewNote seats={(d.seats ?? []).map((s) => ({ ...(s.seatLabel ? { label: s.seatLabel } : {}), ...(s.restrictedView ? { restrictedView: true } : {}) }))} />
      <dl className="kv">
        {seats ? (
          <>
            <dt>좌석</dt>
            <dd>{seats}</dd>
          </>
        ) : null}
        <dt>매수</dt>
        <dd>{tiersText(d.tiers) || `${quantityOf(d)}매`}</dd>
        {payment === null ? null : (
          <>
            <dt>결제 수단</dt>
            <dd>{payment}</dd>
          </>
        )}
        <dt>결제 금액</dt>
        <dd className="kv-total">{won(d.amount)}</dd>
        <dt>주문일</dt>
        <dd>{orderedText(d) || '—'}</dd>
      </dl>

      {d.refundPending ? <p className="t-sm">환급을 보류 중인 취소가 있습니다. 처리가 끝나면 알림으로 알려 드립니다.</p> : null}

      {title === '예매 확인서' ? (
        <div className="banner banner-info">
          <i className="ic ic-info" aria-hidden="true" />
          <div className="banner-body col" style={{ gap: 6 }}>
            <span>공연일까지 10일이 남지 않은 때 취소하면 기준에 따른 공제 후 환불</span>
            <Link className="link-more" href="/policy/terms" target="_blank" rel="noopener noreferrer" style={{ alignSelf: 'flex-start' }}>
              취소 기준
              {MORE}
            </Link>
            <MinorNotice />
          </div>
        </div>
      ) : null}

      {comp ? (
        <div className={comp.accountRequired ? 'banner banner-warning' : 'banner banner-info'} role="status">
          <i className="ic ic-won" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">배상금 {won(comp.amount)} · {comp.statusText}</span>
            {comp.accountRequired ? '회차 취소 배상금입니다. 받을 계좌를 입력해 주세요.' : '회차 취소 배상금입니다.'}
            {comp.accountRequired && comp.id ? (
              <Link className="link-more" href={`/my/compensations/${encodeURIComponent(comp.id)}`}>
                배상금 계좌 입력하기
                {MORE}
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

      {seller ? <SellerSectionLive seller={seller} kind="ticket" /> : null}

      {cancellations.length > 0 ? (
        <section className="col" style={{ gap: 10 }} aria-labelledby="h-hist">
          <h2 id="h-hist" className="t-md fw-b">
            취소·환불 이력
          </h2>
          {cancellations.map((c) => (
            <article key={c.id} className="card col" style={{ padding: '14px 16px', gap: 10 }} aria-label={`${c.target} 취소·환불`}>
              <div className="row between" style={{ gap: 8 }}>
                <strong className="t-sm fw-b">{c.target}</strong>
                <span className={badgeClass(c.accountRequired ? 'warning' : c.statusText === '환급 완료' ? 'success' : 'neutral')}>{c.statusText}</span>
              </div>
              <dl className="kv">
                <dt>취소 접수</dt>
                <dd>{c.requestedText}</dd>
                <dt>공제</dt>
                <dd>{c.deduction > 0 ? `−${won(c.deduction)}` : '없음'}</dd>
                <dt>환급액</dt>
                <dd className="kv-total">{won(c.refund)}</dd>
                <dt>환급 예정</dt>
                <dd>{c.dueText}</dd>
              </dl>
              {c.accountRequired ? (
                <Link className="btn btn-primary btn-sm self-start" href={`/my/refunds/${encodeURIComponent(c.id)}/account`}>
                  환불 계좌 입력하기
                </Link>
              ) : null}
            </article>
          ))}
        </section>
      ) : null}

      {tickets.length > 0 ? (
        <div className="row wrap" style={{ gap: 8 }}>
          {tickets.map((t) => (
            <Link key={t.ticketId} className="btn btn-secondary grow" href={`/my/tickets/${encodeURIComponent(t.ticketId)}`}>
              <i className="ic ic-ticket" aria-hidden="true" />
              {tickets.length === 1 ? '티켓 보기' : `티켓 보기 · ${t.seatLabel ?? t.ticketId.slice(0, 8)}`}
            </Link>
          ))}
          <p className="t-xs muted w-full">양도와 예매 취소는 티켓 화면에서 할 수 있습니다</p>
        </div>
      ) : null}

      <InquiryLink />
    </PageMain>
  );
}

function GoodsView({ d }: { d: ShopOrderDetail }) {
  const badges = goodsBadgesOf(d);
  const items = goodsItemsOf(d);
  const refunds = goodsRefundsOf(d);
  const seller = sellerViewOf(d.seller);
  const shippingFee = d.shippingFee ?? 0;
  const itemTotal = Math.max(0, d.totalAmount - shippingFee);
  const pickupWindow = pickupWindowText(d);
  const confirmed = purchaseConfirmedText(d);
  const returnForm = returnFormOf(d, Date.now());
  const cancelForm = cancelFormOf(d);

  return (
    <PageMain>
      <BackLink />
      <DetailHead title={GOODS_TITLE} badges={badges} top />
      <NumberCard label="주문번호" number={d.orderNumber} />

      <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
        <span className="card-flat center muted h-[52px] w-[52px] flex-none md:h-14 md:w-14 lg:h-[52px] lg:w-[52px]" aria-hidden="true">
          <i className="ic ic-box ic-24" />
        </span>
        <div className="col grow" style={{ gap: 4 }}>
          <h2 className="t-md fw-b">{items[0]?.name ?? '굿즈 주문'}</h2>
          <p className="t-sm muted">
            {[FULFILLMENT_TEXT[d.fulfillment], `${items.length}건`, seller ? `판매자 ${seller.legalName}` : undefined].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>

      <section className="col" style={{ gap: 10 }} aria-labelledby="h-items">
        <h2 id="h-items" className="t-md fw-b">
          주문 상품
        </h2>
        {items.map((it) => (
          <article key={it.id} className="card col" style={{ padding: '14px 16px', gap: 8 }} aria-label={it.name}>
            <div className="row between wrap" style={{ gap: 8 }}>
              <strong className="t-sm fw-b">
                {it.name} · {it.quantity}개
              </strong>
              <span className={badgeClass(it.badge.tone)}>{it.badge.text}</span>
            </div>
            {it.optionText ? <p className="t-sm muted">{it.optionText}</p> : null}
            <p className="t-sm">
              {it.unitPrice === null ? '가격 확인 중' : `${won(it.unitPrice)} × ${it.quantity} = ${won(it.unitPrice * it.quantity)}`}
            </p>
            {it.shipmentText ? <p className="t-sm muted">배송 {it.shipmentText}</p> : null}
            {it.returnShipmentText ? <p className="t-sm muted">반품 송장 {it.returnShipmentText}</p> : null}
            {it.pickedUpText ? <p className="t-sm muted">수령 {it.pickedUpText}</p> : null}
            {it.returnDueText ? <p className="t-xs muted">반품은 {it.returnDueText}까지(받은 날부터 7일)</p> : null}
          </article>
        ))}
        {cancelForm ? <CancelRequestLive orderId={d.orderId} form={cancelForm} /> : null}
        {returnForm ? <ReturnRequestLive orderId={d.orderId} form={returnForm} /> : null}
      </section>

      <dl className="kv">
        <dt>상품 금액</dt>
        <dd>{won(itemTotal)}</dd>
        <dt>배송비</dt>
        <dd>{shippingFee > 0 ? won(shippingFee) : '없음'}</dd>
        <dt>결제 금액</dt>
        <dd className="kv-total">{won(d.totalAmount)}</dd>
        <dt>주문일</dt>
        <dd>{orderedText(d) || '—'}</dd>
      </dl>

      {d.delivery ? (
        <section className="col" style={{ gap: 10 }} aria-labelledby="h-ship">
          <h2 id="h-ship" className="t-md fw-b">
            배송
          </h2>
          <dl className="kv">
            <dt>받는 분</dt>
            <dd>
              {d.delivery.recipientName} · {d.delivery.recipientPhoneMasked}
            </dd>
            <dt>배송지</dt>
            <dd>{d.delivery.address}</dd>
          </dl>
        </section>
      ) : null}

      {d.fulfillment === 'PICKUP' ? (
        <section className="col" style={{ gap: 10 }} aria-labelledby="h-pickup">
          <h2 id="h-pickup" className="t-md fw-b">
            현장 수령
          </h2>
          <dl className="kv">
            <dt>수령 시간대</dt>
            <dd>{pickupWindow || '공연 당일 현장에서 확인해 주세요'}</dd>
          </dl>
          {d.pickupVoucher?.code ? (
            <div className="card-flat col" style={{ gap: 8, padding: '14px 16px', alignItems: 'flex-start' }}>
              <span className="t-sm">현장 수령 때 이 교환권을 보여 주세요</span>
              <VoucherQr code={d.pickupVoucher.code} />
              <span className="t-xs muted">교환권 번호</span>
              <span className="mono t-xs" style={{ wordBreak: 'break-all' }}>
                {d.pickupVoucher.code}
              </span>
            </div>
          ) : null}
        </section>
      ) : null}

      {d.escrow ? (
        <div className="banner banner-info">
          <i className="ic ic-shield" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">결제대금예치</span>
            상품을 받으면 토스페이먼츠가 보내는 이메일에서 구매를 확정해 주세요. 3영업일 동안 고르지 않으면 자동으로 확정됩니다. 일부 상품만 반품하려면 구매를
            확정한 뒤 요청해 주세요.{confirmed ? ` (${confirmed})` : ''}
          </div>
        </div>
      ) : null}

      {refunds.length > 0 ? (
        <section className="col" style={{ gap: 10 }} aria-labelledby="h-refunds">
          <h2 id="h-refunds" className="t-md fw-b">
            취소·환불 이력
          </h2>
          {refunds.map((r) => (
            <article key={r.id} className="card col" style={{ padding: '14px 16px', gap: 8 }}>
              <div className="row between" style={{ gap: 8 }}>
                <span className="t-sm fw-b">환급액 {won(r.refund)}</span>
                <span className={badgeClass(r.statusText === '환급 완료' ? 'success' : 'neutral')}>{r.statusText}</span>
              </div>
              <dl className="kv">
                <dt>반품 배송비 공제</dt>
                <dd>{r.deducted > 0 ? won(r.deducted) : '없음'}</dd>
                <dt>환급 예정</dt>
                <dd>{r.dueText}</dd>
              </dl>
              {r.accountRequired ? (
                <Link className="btn btn-primary btn-sm self-start" href={`/my/refunds/${encodeURIComponent(r.id)}/account?order=${encodeURIComponent(d.orderId)}`}>
                  환불 계좌 입력하기
                </Link>
              ) : null}
            </article>
          ))}
        </section>
      ) : null}

      {seller ? <SellerSectionLive seller={seller} kind="goods" /> : null}
      <MinorNotice />
      <InquiryLink />
    </PageMain>
  );
}

/** 실제 판매자 7항목(계약 SellerInfo). 값이 비면 '—'로 두고 목업 판매자를 빌리지 않는다. */
function SellerSectionLive({ seller, kind }: { seller: SellerView; kind: 'ticket' | 'goods' }) {
  return (
    <section className="col" style={{ gap: 10 }} aria-labelledby="h-seller">
      <h2 id="h-seller" className="t-md fw-b">
        판매자 정보
      </h2>
      <LegalBanner kind={kind} sellerName={seller.legalName} />
      <dl className="kv md:max-lg:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] md:max-lg:rounded-(--r-xl) md:max-lg:border md:max-lg:border-(--border) md:max-lg:bg-(--surface) md:max-lg:px-[18px] md:max-lg:py-4">
        <dt>상호</dt>
        <dd>{seller.legalName}</dd>
        <dt>대표자</dt>
        <dd>{seller.representative}</dd>
        <dt>주소</dt>
        <dd>{seller.address}</dd>
        <dt>전화</dt>
        <dd>{seller.phone}</dd>
        <dt>전자우편</dt>
        <dd>{seller.email}</dd>
        <dt>사업자등록번호</dt>
        <dd>{seller.businessNo}</dd>
        <dt>통신판매업 신고번호</dt>
        <dd>{seller.mailOrderNo}</dd>
      </dl>
    </section>
  );
}
