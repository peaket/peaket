'use client';
// 굿즈 결제 결과·폴링(SCR-015 결과, openapi getShopOrderPaymentStatus·getShopOrder, docs/frontend.md §3.6).
// 결제 접수 뒤 상태를 롱 폴링하고, 결과가 정해지면 주문 상세에서 주문 번호·상품·수령 안내·교환권을 그린다.
// 실패·취소·시간 초과·결과 불명을 구분하고, 결과 불명은 10분까지 다시 묻는다.
// 탭이 숨겨지면 새 조회를 예약하지 않는다(숨은 탭에 요청을 쌓지 않는다). 다시 보이면 이어 묻는다(끝났거나 10분이 지났으면 묻지 않는다).
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Skeleton, SkeletonGroup } from '@peaket/ds/Skeleton';
import { won } from '@/entities/product';
import { removeLinesFromShopCart } from '@/entities/product/browser';
import { dateTimeText, parseTime } from '@/shared/lib/kst';
import {
  nextShopPollMs,
  readShopAcceptRecord,
  readShopOrderRecord,
  shopOrderStorageKey,
  shopResultPhaseOf,
  shopStatusOutcome,
  virtualAccountText,
  type ShopPaymentStatusLike,
  type ShopResultPhase,
} from '../model/payment';
import { shopPaymentFailureText } from '../model/problems';
import { fulfillmentTextOf, toShopOrderView, type ShopOrderView } from '../model/result';

const CENTER = { gap: 10, alignItems: 'center', textAlign: 'center' } as const;

function Center({ tone, icon, title, role = 'status', lead, extra }: { tone: string; icon: string; title: string; role?: 'alert' | 'status'; lead?: ReactNode; extra?: ReactNode }) {
  return (
    <section className="card pad-lg col" style={{ gap: 16 }}>
      <div className="col" style={CENTER} role={role}>
        <span className={`state-icon ${tone}`}>
          <i className={`ic ${icon}`} aria-hidden="true" />
        </span>
        <h1 className="t-xl">{title}</h1>
        {lead}
      </div>
      {extra}
    </section>
  );
}

function Indeterminate({ label }: { label: string }) {
  return (
    <div className="progress indet" role="progressbar" aria-label={label}>
      <span />
    </div>
  );
}

function OrderNumber({ no }: { no: string }) {
  return (
    <div className="card-flat row gap-3 px-3.5 py-3 md:gap-4 md:px-4">
      <div className="col grow" style={{ gap: 2 }}>
        <span className="t-xs muted">주문 번호</span>
        <span className="mono fw-b" style={{ wordBreak: 'break-all' }}>
          {no}
        </span>
      </div>
    </div>
  );
}

/** 현장 수령 교환권 QR. 코드가 있으면 그린다. QR을 못 만들면 코드 글자만 남긴다 */
function VoucherQr({ code }: { code: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void import('qrcode')
      .then((m) => m.toDataURL(code, { margin: 1, width: 160, errorCorrectionLevel: 'M' }))
      .then((url) => {
        if (live) setSrc(url);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [code]);
  if (!src) return null;
  return <img src={src} alt="현장 수령 교환권 QR" width={160} height={160} style={{ borderRadius: 'var(--r-md)', background: '#fff' }} />;
}

function Items({ view }: { view: ShopOrderView }) {
  if (view.items.length === 0) return null;
  return (
    <div className="col" style={{ gap: 8 }}>
      <h2 className="eyebrow">주문 상품 {view.items.length}개</h2>
      <ul className="col">
        {view.items.map((i, n) => (
          <li className="li" style={{ alignItems: 'flex-start' }} key={`${i.name}-${n}`}>
            <span className="card-flat center muted" style={{ width: 44, height: 44, flex: 'none' }} aria-hidden="true">
              <i className="ic ic-box ic-16" />
            </span>
            <span className="col grow" style={{ gap: 2 }}>
              <span className="t-sm fw-b">{i.name}</span>
              <span className="li-sub">{[i.optionText, `${i.quantity}개`].filter(Boolean).join(' · ')}</span>
            </span>
            {typeof i.unitPrice === 'number' ? <span className="t-sm num">{won(i.unitPrice * i.quantity)}</span> : null}
          </li>
        ))}
      </ul>
      {typeof view.totalAmount === 'number' ? (
        <dl className="kv">
          {typeof view.shippingFee === 'number' && view.shippingFee > 0 ? (
            <>
              <dt>배송비</dt>
              <dd>{won(view.shippingFee)}</dd>
            </>
          ) : null}
          <dt className="kv-total">결제 금액</dt>
          <dd className="kv-total">{won(view.totalAmount)}</dd>
        </dl>
      ) : null}
    </div>
  );
}

function Fulfillment({ view }: { view: ShopOrderView }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <h2 className="eyebrow">수령 안내</h2>
      {view.fulfillment === 'DELIVERY' ? (
        <div className="card-flat col" style={{ gap: 4, padding: '14px 16px' }}>
          <span className="t-sm fw-b">택배 배송</span>
          <span className="t-sm muted">
            {[view.delivery?.recipientName, view.delivery?.recipientPhoneMasked].filter(Boolean).join(' · ')}
          </span>
          {view.delivery?.address ? <span className="t-sm">{view.delivery.address}</span> : null}
        </div>
      ) : view.fulfillment === 'PICKUP' ? (
        <div className="card-flat col" style={{ gap: 10, padding: '14px 16px' }}>
          <span className="t-sm fw-b">현장 수령</span>
          <span className="t-sm">{fulfillmentTextOf(view)?.replace('현장 수령 ', '') ?? view.pickupWindowText ?? '수령 시간대는 주문 내역에서 확인해 주세요'}</span>
          {view.pickupVoucherCode ? (
            <div className="col" style={{ gap: 4 }}>
              <span className="t-xs muted">교환권</span>
              <VoucherQr code={view.pickupVoucherCode} />
              <span className="mono fw-b" style={{ wordBreak: 'break-all' }}>
                {view.pickupVoucherCode}
              </span>
              <span className="t-xs muted">현장 수령 때 이 교환권을 보여 주세요</span>
            </div>
          ) : (
            <span className="t-xs muted">교환권은 수령 전에 주문 내역에서 확인할 수 있습니다</span>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 굿즈 주문의 결제 결과·폴링 화면. 접수 시각을 기준으로 경과 시간을 재서 화면 단계를 정하고,
 * 결제가 끝나거나 입금 대기가 되면 주문 상세를 읽어 주문 번호·상품·수령 안내·교환권까지 그린다.
 * 결제가 확정된 주문의 장바구니 줄은 이 화면에서 한 번만 지운다.
 */
export function ShopResultLive({ orderId }: { orderId: string }) {
  const [phase, setPhase] = useState<ShopResultPhase>('checking');
  const [status, setStatus] = useState<ShopPaymentStatusLike | null>(null);
  const [view, setView] = useState<ShopOrderView | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // 결제 접수 시각. 접수 기록이 없거나 읽지 못하면 이 화면을 연 시각을 쓴다.
  const acceptedAt = useRef(Date.now());

  useEffect(() => {
    acceptedAt.current = readShopAcceptRecord(sessionStorage, orderId)?.at ?? Date.now();
    let live = true;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    // 지금 단계. 화면 상태(phase)는 이 효과 안에서 처음 값으로 굳어 있으므로 따로 둔다
    let current: ShopResultPhase = 'checking';
    const ordersHref = `/my/orders/${encodeURIComponent(orderId)}`;

    // 결제가 끝났거나 입금 대기일 때만 주문 상세를 읽는다(접수·확인 중에는 아직 주문 값이 확정되지 않았다).
    const loadDetail = async (api: typeof import('../api/orders')) => {
      if (!live) return;
      setLoadingDetail(true);
      try {
        const d = await api.getShopOrderDetail(orderId);
        if (live) setView(toShopOrderView(d));
      } catch {
        if (live) setNotice('주문 정보를 불러오지 못했습니다. 주문 내역에서 확인해 주세요');
      } finally {
        if (live) setLoadingDetail(false);
      }
    };

    // 결제가 확정되면 이 주문으로 만든 장바구니 줄을 지운다(같은 상품을 또 담아 두지 않게). 기록이 없으면 아무것도 하지 않는다.
    const clearOrderLines = () => {
      const rec = readShopOrderRecord(sessionStorage, orderId);
      if (!rec) return;
      removeLinesFromShopCart(rec.lineIds);
      sessionStorage.removeItem(shopOrderStorageKey(orderId));
    };

    const clearTimer = () => {
      clearTimeout(timer);
      timer = undefined;
    };

    const show = (p: ShopResultPhase) => {
      current = p;
      setPhase(p);
    };

    // 다음 조회를 예약한다. 숨은 탭이거나 결과를 더 묻지 않는 단계(10분 경과 포함)면 nextShopPollMs가 null이라 타이머를 두지 않는다.
    const schedule = (p: ShopResultPhase, elapsed: number) => {
      clearTimer();
      const wait = nextShopPollMs(p, elapsed, document.visibilityState === 'visible');
      if (wait !== null) timer = setTimeout(() => void tick(), wait);
    };

    // 결제 상태를 한 번 묻고 다음 단계를 정한다. inFlight는 늦게 끝난 응답이 다음 응답과 겹치지 않게 한다.
    const tick = async (): Promise<void> => {
      if (stopped || inFlight) return;
      clearTimer(); // 남은 번호가 '예약 있음'으로 읽히지 않게 비운다
      inFlight = true;
      try {
        const api = await import('../api/orders');
        const s = await api.getShopPaymentStatus(orderId);
        if (!live || stopped) return;
        const elapsed = Date.now() - acceptedAt.current;
        const next = shopResultPhaseOf(s.status, elapsed);
        setStatus(s);
        show(next);
        if (next === 'paid' || next === 'awaitingDeposit') await loadDetail(api);
        if (next === 'paid') {
          clearOrderLines();
          return;
        }
        schedule(next, elapsed);
      } catch (e) {
        if (!live || stopped) return;
        const api = await import('../api/orders');
        const out = shopStatusOutcome(api.shopProblemOf(e));
        if (out.kind === 'gone' || out.kind === 'refresh') {
          show('gone');
          return;
        }
        if (out.kind === 'notAccepted') {
          show('notAccepted');
          return;
        }
        if (out.kind === 'expired') {
          show('expired');
          return;
        }
        // 서버가 이르라고 한 때가 없거나 너무 짧으면 2초는 쉰다(같은 오류로 곧바로 몰리지 않게).
        const wait = Math.max(2_000, (out.retryAfterSeconds ?? 0) * 1000);
        clearTimer();
        timer = setTimeout(() => void tick(), wait);
      } finally {
        inFlight = false;
      }
    };

    // 숨겨서 멈췄다면 다시 보일 때 바로 이어 묻는다. 예약이 남았거나, 답을 기다리거나, 끝났거나, 10분이 지났으면 묻지 않는다.
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || timer !== undefined || inFlight) return;
      if (nextShopPollMs(current, Date.now() - acceptedAt.current, true) !== null) void tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    void tick();
    return () => {
      live = false;
      stopped = true;
      clearTimer();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [orderId]);

  const ordersHref = `/my/orders/${encodeURIComponent(orderId)}`;
  const account = virtualAccountText(status?.virtualAccount);
  const dueAt = parseTime(status?.virtualAccount?.dueAt);

  if (phase === 'paid') {
    return (
      <div className="col" style={{ gap: 20 }}>
        <section className="card pad-lg col gap-[18px] lg:gap-4" aria-labelledby="shop-done-h">
          <div className="col items-center gap-2.5 text-center lg:flex-row lg:gap-3.5 lg:text-left" role="alert">
            <span className="state-icon is-success size-14 lg:size-12">
              <i className="ic ic-check-circle" aria-hidden="true" />
            </span>
            <h1 className="t-xl" id="shop-done-h">
              주문 완료
            </h1>
            <span className="badge badge-success badge-lg">
              <i className="ic ic-bag" aria-hidden="true" />
              결제 완료
            </span>
          </div>
          <OrderNumber no={view?.orderNumber ?? orderId} />
          {view ? <Items view={view} /> : loadingDetail ? (
            <SkeletonGroup label="주문 정보를 불러오는 중" className="col gap-2">
              <Skeleton variant="text" width="42%" />
              <Skeleton variant="text" width="72%" />
            </SkeletonGroup>
          ) : null}
          {view ? <Fulfillment view={view} /> : null}
          {view?.sellerName ? <p className="t-xs muted">판매자 {view.sellerName}</p> : null}
          <Link className="btn btn-primary btn-lg btn-block" href={ordersHref}>
            주문 상세 보기
          </Link>
        </section>
        {notice ? (
          <div className="banner banner-warning" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            <div className="banner-body">{notice}</div>
          </div>
        ) : null}
      </div>
    );
  }

  if (phase === 'awaitingDeposit') {
    return (
      <div className="col" style={{ gap: 20 }}>
        <Center
          tone="is-primary"
          icon="ic-bank"
          title="입금하면 주문이 확정됩니다"
          role="alert"
          lead={<p className="t-sm muted">입금 기한 안에 아래 계좌로 입금해 주세요</p>}
          extra={
            <>
              <dl className="kv">
                <dt>입금 계좌</dt>
                <dd>{account ?? '계좌를 확인하고 있습니다. 주문 내역에서 다시 확인해 주세요'}</dd>
                <dt>입금 기한</dt>
                <dd>{dueAt !== undefined ? dateTimeText(dueAt) : '주문 내역에서 확인해 주세요'}</dd>
                <dt>주문 번호</dt>
                <dd className="mono">{view?.orderNumber ?? orderId}</dd>
              </dl>
              {view ? <Items view={view} /> : null}
              <p className="t-sm muted">기한이 지나면 주문이 취소되고 재고가 돌아갑니다</p>
              <Link className="btn btn-secondary btn-lg btn-block" href={ordersHref}>
                주문 상세 보기
              </Link>
            </>
          }
        />
      </div>
    );
  }

  if (phase === 'failed') {
    return (
      <div className="col" style={{ gap: 20 }}>
        <Center
          tone="is-danger"
          icon="ic-x-circle"
          title="결제하지 못했습니다"
          role="alert"
          lead={<p className="t-md">{shopPaymentFailureText(status?.reason)}</p>}
          extra={
            <div className="col" style={{ gap: 10 }}>
              <Link className="btn btn-primary btn-lg btn-block" href="/shop/cart">
                장바구니로 가기
              </Link>
              <Link className="link-more self-center" href={ordersHref}>
                주문 상세 보기
                <i className="ic ic-chevron-right" aria-hidden="true" />
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  if (phase === 'notAccepted') {
    return (
      <Center
        tone="is-warning"
        icon="ic-alert-circle"
        title="결제가 끝나지 않았습니다"
        role="alert"
        lead={<p className="t-md">요금은 청구되지 않았습니다. 장바구니에서 다시 결제해 주세요</p>}
        extra={
          <Link className="btn btn-primary btn-lg btn-block" href="/shop/checkout">
            다시 결제하기
          </Link>
        }
      />
    );
  }

  if (phase === 'expired') {
    return (
      <Center
        tone="is-warning"
        icon="ic-clock"
        title="주문 시간이 끝났습니다"
        role="alert"
        lead={<p className="t-md">재고 예약 시간이 지나 주문이 취소되었습니다. 요금은 청구되지 않았습니다</p>}
        extra={
          <Link className="btn btn-primary btn-lg btn-block" href="/shop/cart">
            장바구니로 가기
          </Link>
        }
      />
    );
  }

  if (phase === 'gone') {
    return (
      <Center
        tone="is-warning"
        icon="ic-alert-circle"
        title="주문을 찾지 못했습니다"
        role="alert"
        lead={<p className="t-md">주문 내역에서 결제 상태를 확인해 주세요</p>}
        extra={
          <Link className="btn btn-secondary btn-lg btn-block" href="/my/orders">
            주문 내역 보기
          </Link>
        }
      />
    );
  }

  if (phase === 'cancelled' || phase === 'declined') {
    return (
      <Center
        tone="is-warning"
        icon="ic-alert-circle"
        title={phase === 'cancelled' ? '결제를 취소했습니다' : '결제가 승인되지 않았습니다'}
        role="alert"
        lead={<p className="t-md">요금은 청구되지 않았습니다. 주문은 결제 전 상태로 남아 있습니다</p>}
        extra={
          <div className="col" style={{ gap: 10 }}>
            <Link className="btn btn-primary btn-lg btn-block" href="/shop/checkout">
              다시 결제하기
            </Link>
            <Link className="link-more self-center" href={ordersHref}>
              주문 상세 보기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </Link>
          </div>
        }
      />
    );
  }

  // checking · checkingLong · unknown · unknownLong
  const long = phase === 'checkingLong' || phase === 'unknownLong';
  const unknown = phase === 'unknown' || phase === 'unknownLong';
  return (
    <Center
      tone="is-primary"
      icon={unknown ? 'ic-history' : 'ic-clock'}
      title={unknown ? '결제 결과를 확인하고 있습니다' : '결제 확인 중'}
      lead={
        <>
          <p className="t-md">{unknown ? '결제사 답을 기다리고 있습니다. 결과가 확정되는 대로 알려 드립니다' : '결제 접수 뒤 확정까지 몇 초가 걸립니다'}</p>
          {long ? <p className="t-xs muted">이 화면을 열어 두면 10분 동안 계속 확인합니다</p> : null}
        </>
      }
      extra={
        <>
          <Indeterminate label={unknown ? '결제 결과 확인 중' : '결제 확인 중'} />
          {unknown ? (
            <div className="banner banner-info">
              <i className="ic ic-shield" aria-hidden="true" />
              <div className="banner-body fw-b">확인 중이며 중복 청구는 발생하지 않습니다</div>
            </div>
          ) : null}
          <OrderNumber no={view?.orderNumber ?? orderId} />
          <Link className="btn btn-secondary btn-lg btn-block" href={ordersHref}>
            주문 상세 보기
          </Link>
        </>
      }
    />
  );
}
