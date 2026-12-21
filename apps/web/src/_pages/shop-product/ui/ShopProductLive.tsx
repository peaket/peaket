'use client';
// SCR-015 굿즈 상세의 실제 화면(/shop/[productId], openapi getShopProduct, d5 §5.15 '상세').
// 휴대폰: 돌아가기 → 사진 → 이름·가격·판매자 → 옵션·수량 → 수령 방식 → 취소·반품 → 판매자 정보 → 아래 고정 [장바구니 담기][바로 구매].
// 태블릿(md): 사진 280 + 오른쪽 고르기 칸, 판매자 정보 표는 네 칸 카드. 데스크톱(lg): 12열 — 사진 5 · 고르기 칸 7(버튼 한 줄),
// 그 아래 취소·반품 6 | 판매자 정보 6. 판매자 정보와 상품용 중개자 고지(POL-037)·취소·반품 사전 고지(POL-016 §1.4)는 본문에 늘 보인다.
// 값은 전부 서버 응답(ShopProductDetailView)이다. 판매 기간·수령 시간대·1인 한도·반품 배송비·이미지도 응답에서 그린다.
// 한정 수량은 LiveStock이 브라우저에서 한 번 더 읽어 얹는다(계약 Cache-Control s-maxage=5). 목업 상수는 쓰지 않는다.
import { useHeldEventIds } from '@/features/held-tickets';
import Link from 'next/link';
import { Fragment } from 'react';
import { PicturePoster } from '@/shared/ui/PicturePoster';
import { displayPrice, productBrokerNotice, saleStatusBadge, won, type ShopProductDetailView, type ShopSellerView } from '@/entities/product';
import { AppShell } from '@/widgets/app-shell';
import { linkedEventHrefOf, pickupGuideOf, pickupOptionsOf, salePeriodTextOf, type PickupGuide as PickupGuideData } from '../model/detail';
import { LiveStock } from './LiveStock';
import { ProductActions } from './ProductActions';
import { ProductPurchaseProvider } from './ProductPurchase';
import { PurchaseForm } from './PurchaseForm';

const H2 = 't-md fw-b lg:text-xl lg:leading-[27px]';

export interface ShopProductLiveProps {
  product: ShopProductDetailView;
}

export function ShopProductLive({ product: p }: ShopProductLiveProps) {
  // 티켓 보유자 전용 상품과 수령 시간대 판단
  const ownedPerformanceIds = useHeldEventIds();
  const ownsEvent = Boolean(p.performanceId && ownedPerformanceIds.includes(p.performanceId));
  const blocked = p.ticketOnly === true && !ownsEvent;
  const soldOut = p.soldOut === true || p.saleStatus === 'SOLD_OUT';
  const notOnSale = !soldOut && (p.saleStatus === 'UPCOMING' || p.saleStatus === 'ENDED');
  const saleReasonId = notOnSale ? 'sale-note' : undefined;
  const pass = p.delivery === 'pass';
  const pickupOptions = pickupOptionsOf(p, ownsEvent);
  const reasonId = blocked ? 'nt-alert' : soldOut ? 'so-note' : pass ? 'pass-note' : saleReasonId;
  const saleReason = p.saleStatus === 'UPCOMING' ? '판매가 아직 시작되지 않았습니다' : p.saleStatus === 'ENDED' ? '판매가 끝난 상품입니다' : undefined;
  const price = displayPrice(p);
  const period = salePeriodTextOf(p);
  const eventHref = linkedEventHrefOf(p);
  const sale = p.saleStatus ? saleStatusBadge(p.saleStatus) : undefined;
  const pickupGuide = pickupGuideOf(p);

  return (
    <ProductPurchaseProvider product={p} pickupOptions={pickupOptions}>
      <AppShell current="shop">
        <main className="page-main" id="main" tabIndex={-1}>
        <div className="mx-auto col w-full max-w-[1280px] gap-5 px-4 pt-3 pb-8 md:gap-6 md:px-6 md:pt-6 md:pb-12 lg:gap-8 lg:px-8 lg:pb-16">
          <Link className="row t-sm muted" href="/shop" style={{ gap: 2, alignSelf: 'flex-start' }}>
            <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
            굿즈 스토어
          </Link>

          <div className="col gap-5 md:grid md:grid-cols-[280px_minmax(0,1fr)] md:items-start md:gap-7 lg:grid-cols-12 lg:gap-x-6 lg:gap-y-8">
            {p.imageUrl ? (
              <PicturePoster
                src={p.imageUrl}
                alt={p.imageAlt || `${p.title} 상품 사진`}
                width={pass ? 4 : 1}
                height={pass ? 3 : 1}
                sizes="(min-width: 1024px) 480px, (min-width: 768px) 280px, 100vw"
                className="w-full lg:col-span-5"
                priority
                style={{ borderRadius: 'var(--r-xl)', overflow: 'hidden' }}
              />
            ) : (
              <span
                className={`card-flat center muted lg:col-span-5 ${pass ? 'aspect-[4/3] md:aspect-square' : 'aspect-square'}`}
                role="img"
                aria-label={`${p.title} 상품 사진`}
              >
                <i className={`ic ic-${p.icon} ic-64`} aria-hidden="true" />
              </span>
            )}

            <div className="col gap-5 md:gap-[18px] lg:col-span-7 lg:gap-6 lg:pl-4">
              <div className="col" style={{ gap: 6 }}>
                {p.ticketOnly || soldOut || sale ? (
                  <span className="row wrap" style={{ gap: 4 }}>
                    {p.ticketOnly ? <span className="badge badge-primary">티켓 보유자 전용</span> : null}
                    {soldOut ? (
                      <span className={sale?.cls ?? 'badge badge-danger'} id="so-note">
                        {sale?.text ?? '품절'}
                      </span>
                    ) : sale ? (
                      <span className={sale.cls}>{sale.text}</span>
                    ) : null}
                    <LiveStock
                      productId={p.id}
                      limitedQuantity={p.limitedTotal}
                      remainingQuantity={p.remainingQuantity}
                      saleStatus={p.saleStatus}
                    />
                  </span>
                ) : null}
                <h1 className="t-xl lg:text-[32px] lg:leading-[42px] lg:tracking-[-0.01em]">{p.title}</h1>
                {p.roundText ? <p className="t-sm muted">{p.roundText}</p> : null}
                <p className="t-xl num">{price.main}</p>
                {price.sub ? <p className="t-xs muted num">{price.sub}</p> : null}
                <p className="t-sm muted">판매자 {p.sellerName}</p>
                {period ? <p className="t-sm muted">{period}</p> : null}
                {saleReason ? (
                  <p className="t-sm muted" id={saleReasonId}>
                    {saleReason}
                  </p>
                ) : null}
                {pass && !blocked ? (
                  <div className="banner banner-info" role="status" id="pass-note">
                    <i className="ic ic-ticket" aria-hidden="true" />
                    <div className="banner-body">
                      <span className="banner-title">티켓 연동 부가 상품입니다</span>
                      마이 티켓의 부가 상품에서 티켓과 함께 구매할 수 있습니다.{' '}
                      <Link className="link-more" href="/my/tickets">
                        마이 티켓 보기
                        <i className="ic ic-chevron-right" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                ) : null}
              </div>
              <div className="divider hidden lg:block" />

              {blocked ? (
                <>
                  <div className="banner banner-warning" role="alert" id="nt-alert">
                    <i className="ic ic-lock" aria-hidden="true" />
                    <div className="banner-body">이 상품은 티켓 보유자만 구매할 수 있습니다</div>
                  </div>
                  <div className="col" style={{ gap: 12 }}>
                    {eventHref ? (
                      <Link className="link-more" href={eventHref}>
                        연결된 공연 보기
                        <i className="ic ic-chevron-right" aria-hidden="true" />
                      </Link>
                    ) : null}
                    <Link className="link-more" href="/shop">
                      굿즈 스토어로 돌아가기
                      <i className="ic ic-chevron-right" aria-hidden="true" />
                    </Link>
                  </div>
                </>
              ) : (
                <PurchaseForm />
              )}
              {pickupGuide.hasPickup ? <PickupGuide guide={pickupGuide} /> : null}
              <ProductActions placement="inline" blockedReasonId={reasonId} />
            </div>
          </div>

          <div className="divider hidden lg:block" />
          <div className="col gap-5 md:gap-6 lg:gap-8">
            <RefundSection p={p} />
            <SellerSection seller={p.seller} sellerName={p.sellerName} />
          </div>
        </div>
        {/* 하단 띠는 main의 끝(셸 바닥글 앞)에 둔다. 보이는 높이 320px 이하에서 흐름에 들어가도 바닥글을 지나지 않고 닿는다(docs/frontend.md §5.11, d5 §5.2, BAT-171 R171-3) */}
        <ProductActions placement="bar" blockedReasonId={reasonId} />
        </main>
      </AppShell>
    </ProductPurchaseProvider>
  );
}

/** 현장 수령 안내(SCR-015): 공연장·공연 일시·수령 시간대를 공연별로 명확히 게시한다 */
function PickupGuide({ guide }: { guide: PickupGuideData }) {
  return (
    <section className="card-flat col gap-3 p-4 lg:p-5" aria-labelledby="h-pickup-guide">
      <h2 className="t-md fw-b" id="h-pickup-guide">
        현장 수령 안내
      </h2>
      {guide.events.length === 0 ? (
        <p className="t-sm muted">현장 수령 장소와 수령 시간대는 주문서에서 확인할 수 있습니다.</p>
      ) : null}
      {guide.events.map((event, i) => (
        <dl className="col gap-2" key={event.eventId || event.title || `pickup-${i}`} style={{ margin: 0 }}>
          {event.title ? (
            <div className="col" style={{ gap: 2 }}>
              <dt className="t-xs fw-b muted">공연</dt>
              <dd className="t-sm fw-b" style={{ margin: 0 }}>
                {event.title}
              </dd>
            </div>
          ) : null}
          <div className="col" style={{ gap: 2 }}>
            <dt className="t-xs fw-b muted">공연장</dt>
            <dd className="t-sm" style={{ margin: 0 }}>
              {event.placeName ? (
                <>
                  {event.placeName}
                  {event.placeAddress ? <span className="muted"> · {event.placeAddress}</span> : null}
                </>
              ) : (
                '공연장은 주문서에서 확인해 주세요'
              )}
            </dd>
          </div>
          <div className="col" style={{ gap: 2 }}>
            <dt className="t-xs fw-b muted">공연 일시</dt>
            <dd className="t-sm" style={{ margin: 0 }}>
              {event.startsAtText ?? '공연 일시는 주문서에서 확인해 주세요'}
            </dd>
          </div>
          <div className="col" style={{ gap: 2 }}>
            <dt className="t-xs fw-b muted">수령 시간대</dt>
            <dd className="t-sm" style={{ margin: 0 }}>
              {event.slots.length > 0 ? (
                <ul className="col" style={{ gap: 2, margin: 0, padding: 0, listStyle: 'none' }}>
                  {event.slots.map((slot) => (
                    <li key={slot.id}>
                      {slot.timeText}
                      {slot.ticketHoldersOnly ? <span className="muted"> · 티켓 소지자 전용</span> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                '수령 시간대는 추후 안내됩니다'
              )}
            </dd>
          </div>
        </dl>
      ))}
    </section>
  );
}

/** 취소·반품 사전 고지(POL-016 §1.4, d5 §5.15 ⑪). 반품 배송비는 상품 응답 값(없으면 판매자 확인) */
function RefundSection({ p }: { p: ShopProductDetailView }) {
  const fee = typeof p.returnShippingFee === 'number' ? won(p.returnShippingFee) : '판매자가 정한 금액';
  const delivery = p.delivery === 'ship-only' || p.delivery === 'ship-or-site';
  const site = p.delivery === 'site-only' || p.delivery === 'ship-or-site';
  return (
    <section className="col gap-2.5 lg:gap-3" aria-labelledby="h-refund">
      <h2 className={H2} id="h-refund">
        취소·반품
      </h2>
      {p.delivery === 'pass' ? (
        <p className="t-sm">
          연결된 공연의 입장 시작 전까지는 언제든 취소하고 전액 환급합니다. 입장이 시작되면 이용이 시작된 것으로 보아 취소할 수 없습니다. 연결된 티켓을 취소하거나 공연이 취소되면
          함께 전액 환급합니다.
        </p>
      ) : (
        <dl className="col gap-2.5 lg:gap-3">
          {delivery ? (
            <div className="col" style={{ gap: 2 }}>
              <dt className="t-xs fw-b muted">택배 배송</dt>
              <dd className="t-sm">
                발송 전에는 예매·주문 내역에서 바로 취소하고 전액 환급합니다. 받은 날부터 7일 안에 반품할 수 있습니다(단순 변심이면 반품 배송비 {fee}를 빼고 환급). 상품이
                설명과 다르면 받은 날부터 3개월 안(안 날부터 30일 안)에 배송비 없이 반품할 수 있습니다. 환급은 판매자가 반품을 받은 날부터 3영업일 안에 결제한 수단으로
                돌려드립니다.
              </dd>
            </div>
          ) : null}
          {site ? (
            <div className="col" style={{ gap: 2 }}>
              <dt className="t-xs fw-b muted">현장 수령</dt>
              <dd className="t-sm">
                수령 시간 안에 받지 않으면 다음 영업일에 주문을 취소하고 전액 환급합니다. 받은 뒤 7일 안에는 택배로 반품할 수 있습니다(반품 배송비 구매자 부담).
              </dd>
            </div>
          ) : null}
        </dl>
      )}
    </section>
  );
}

/** 판매자 정보(전자상거래법 §20②, POL-037). 응답에 신원정보가 다 찼을 때만 표를 그리고, 아니면 중개자 고지만 싣는다 */
function SellerSection({ seller, sellerName }: { seller?: ShopSellerView; sellerName: string }) {
  const rows: [string, string][] = seller
    ? [
        ['상호', seller.legalName],
        ['대표자', seller.representative],
        ['주소', seller.address],
        ['전화', seller.phone],
        ['전자우편', seller.email],
        ['사업자등록번호', seller.businessNo],
        ['통신판매업 신고번호', seller.mailOrderNo],
      ]
    : [];
  return (
    <section className="col gap-2.5 lg:gap-3" aria-labelledby="h-seller">
      <h2 className={H2} id="h-seller">
        판매자 정보
      </h2>
      <div className="banner banner-legal">
        <i className="ic ic-scale" aria-hidden="true" />
        <div className="banner-body">
          <span className="legal-tag">법정 고지</span>
          {productBrokerNotice(seller?.legalName ?? sellerName)}
        </div>
      </div>
      {rows.length > 0 ? (
        <dl className="kv md:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] md:gap-x-4 md:rounded-(--r-xl) md:border md:border-(--border) md:bg-(--surface) md:px-[18px] md:py-4 lg:gap-x-5 lg:px-5">
          {rows.map(([k, v]) => (
            <Fragment key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </Fragment>
          ))}
        </dl>
      ) : (
        <p className="t-sm muted">판매자 신원정보는 판매자에게 확인해 주세요.</p>
      )}
    </section>
  );
}
