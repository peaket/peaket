'use client';
// SCR-013 ③ / SCR-015 티켓 연동 부가 상품의 실제 화면(/my/tickets/[ticketId]/addons, d5 §5.15).
// 차례: 티켓 상세(보유 확인) → 이 회차 상품(listShopProducts?linkedEventId) + 이미 산 이용권(listTicketAddons)
//       → 상품·수량·옵션 고르기 → createTicketAddon → createShopOrderPayment → 공통 결제창(entities/payment/windows).
// 계약 대조: createTicketAddon 본문은 productId·quantity·options뿐이고 수령 방식은 WALLET 고정이다. pickupSlotId·동의·금액은
// 본문/응답에 없어서 그 칸은 '안내 값'으로만 보인다. 결제 금액은 결제 시도 응답의 amount/totalAmount를 최종으로 보여 준다.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@peaket/ds/Button';
import { productBrokerNotice, saleStatusBadge, won, type ProductOption, type ShopProductDetailView } from '@/entities/product';
import type { PaymentWindow, WindowAttempt, WindowPayMethod } from '@/entities/payment/browser';
import { fanApiAvailable } from '@/shared/api';
import { cx } from '@/shared/lib/cx';
import {
  ADDON_TERMS,
  addonLoadFailureOf,
  addonOrderBlockedReason,
  addonOrderBodyOf,
  addonOrderFingerprint,
  addonProblemOf,
  addonTotalOf,
  canOrderAddon,
  clampQuantity,
  defaultOptionsOf,
  maxQuantityOf,
  orderFailureText,
  orderOptionsOf,
  paymentAmountOf,
  purchasedAddonOf,
  ticketViewOf,
  type AddonDetailState,
  type AddonNotice,
  type AddonProductView,
  type AddonTicketView,
  type PurchasedAddonView,
} from '../model/live';

const WRAP = 'mx-auto col w-full max-w-[1280px] gap-4 px-4 pt-3 pb-10 md:px-6 md:pt-6 md:pb-12 lg:gap-6 lg:px-8 lg:pb-16';
const BADGE: Record<PurchasedAddonView['tone'], string> = {
  success: 'badge badge-success',
  warning: 'badge badge-warning',
  danger: 'badge badge-danger',
  neutral: 'badge',
};
const PAY_METHOD_LABEL: Record<WindowPayMethod, string> = {
  CARD: '신용·체크카드',
  EASY_PAY: '간편결제',
  TRANSFER: '계좌이체',
  VIRTUAL_ACCOUNT: '가상계좌',
  MOBILE: '휴대폰 결제',
};

type Load =
  | { kind: 'loading' }
  | { kind: 'login' }
  | { kind: 'forbidden' }
  | { kind: 'missing' }
  | { kind: 'offline' }
  | { kind: 'error'; text: string; traceId?: string }
  | { kind: 'ready'; ticket: AddonTicketView; products: readonly AddonProductView[]; purchased: readonly PurchasedAddonView[] };

type Detail =
  | { kind: 'idle' }
  | { kind: 'loading'; productId: string }
  | { kind: 'ready'; productId: string; product: ShopProductDetailView }
  | { kind: 'error'; productId: string; text: string; traceId?: string };

interface ActiveOrder {
  orderId: string;
  amount: number;
  stockReservedUntil?: string;
  attempt: WindowAttempt | null;
  stage: 'preparing' | 'idle' | 'ready' | 'paying';
}

export interface TicketAddonsLiveProps {
  ticketId: string;
  /** 계약(OPERATIONS)에 부가 상품 주문·결제 경로가 있는가. false면 버튼을 비활성하고 안내한다 */
  orderRouteAvailable: boolean;
}

function ticketHrefOf(ticketId: string): string {
  return `/my/tickets/${encodeURIComponent(ticketId)}`;
}

function loginHrefOf(ticketId: string): string {
  return `/login?next=${encodeURIComponent(`${ticketHrefOf(ticketId)}/addons`)}`;
}

export function TicketAddonsLive({ ticketId, orderRouteAvailable }: TicketAddonsLiveProps) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [reload, setReload] = useState(0);
  const [online, setOnline] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [detail, setDetail] = useState<Detail>({ kind: 'idle' });
  const [detailTry, setDetailTry] = useState(0);
  const [options, setOptions] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<AddonNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<ActiveOrder | null>(null);
  const [method, setMethod] = useState<WindowPayMethod | null>(null);
  const winRef = useRef<PaymentWindow | null>(null);
  const idemRef = useRef<{ key: string; fingerprint: string } | null>(null);

  // 오프라인(연결 끊김)은 주문·조회를 막고 배너로 알린다. 첫 HTML에는 배너를 그리지 않는다(서버·브라우저 첫 그림이 같게)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // 티켓 → 이 회차 상품 → 이미 산 이용권. 하나라도 읽지 못하면 화면 갈래를 정한다
  useEffect(() => {
    let live = true;
    setLoad({ kind: 'loading' });
    setNotice(null);
    setSelectedId(null);
    setDetail({ kind: 'idle' });
    setOptions({});
    setActive(null);
    void (async () => {
      if (!fanApiAvailable()) {
        if (live) setLoad({ kind: 'error', text: '지금은 부가 상품을 불러올 수 없습니다. 잠시 뒤 다시 시도해 주세요' });
        return;
      }
      try {
        const api = await import('../api/client');
        const raw = await api.loadAddonTicket(ticketId);
        const ticket = ticketViewOf(raw, ticketId);
        if (!ticket) throw new Error('ticket-shape');
        const [products, addonPage] = await Promise.all([api.loadAddonProducts(ticket.eventId), api.loadPurchasedAddons(ticketId)]);
        const purchased = (addonPage.items ?? []).flatMap((a): PurchasedAddonView[] => {
          const p = purchasedAddonOf(a);
          return p ? [p] : [];
        });
        if (!live) return;
        setLoad({ kind: 'ready', ticket, products, purchased });
        const first = products.find(canOrderAddon);
        if (first) setSelectedId(first.id);
      } catch (e) {
        if (live) setLoad(addonLoadFailureOf(e, !navigator.onLine));
      }
    })();
    return () => {
      live = false;
    };
  }, [ticketId, reload]);

  const selected = load.kind === 'ready' && selectedId ? load.products.find((p) => p.id === selectedId) : undefined;
  const detailForSelected = selected && detail.kind !== 'idle' && detail.productId === selected.id ? detail : undefined;
  const detailState: AddonDetailState = !selected ? 'idle' : detailForSelected ? detailForSelected.kind : 'loading';
  const detailProduct = detailForSelected?.kind === 'ready' ? detailForSelected.product : undefined;
  const maxQuantity = selected ? maxQuantityOf(selected) : 0;

  // 고른 상품의 옵션·판매 기간은 상세에서 읽는다(목록 계약에는 옵션이 없다)
  useEffect(() => {
    if (!selectedId) {
      setDetail({ kind: 'idle' });
      return;
    }
    let live = true;
    setDetail({ kind: 'loading', productId: selectedId });
    setOptions({});
    void (async () => {
      try {
        const api = await import('../api/client');
        const product = await api.loadAddonDetail(selectedId);
        if (!live) return;
        if (!product) {
          setDetail({ kind: 'error', productId: selectedId, text: '상품 정보를 찾지 못했습니다. 상품 목록을 다시 확인해 주세요' });
          return;
        }
        setDetail({ kind: 'ready', productId: selectedId, product });
        setOptions(defaultOptionsOf(product.options));
      } catch (e) {
        if (!live) return;
        const p = addonProblemOf(e);
        setDetail({
          kind: 'error',
          productId: selectedId,
          text: '상품 정보를 불러오지 못했습니다. 다시 시도해 주세요',
          ...(p.traceId ? { traceId: p.traceId } : {}),
        });
      }
    })();
    return () => {
      live = false;
    };
  }, [selectedId, detailTry]);

  // 남은 수량·한도가 줄면 고른 수량을 그 안으로 맞춘다
  useEffect(() => {
    if (maxQuantity > 0) setQuantity((q) => clampQuantity(q, maxQuantity));
  }, [maxQuantity]);

  const blockedReason = addonOrderBlockedReason({
    routeAvailable: orderRouteAvailable,
    offline: !online,
    selected: Boolean(selected),
    orderable: selected ? canOrderAddon(selected) : false,
    detail: detailState,
    quantity,
    maxQuantity,
    active: active !== null,
  });

  const preparePayment = useCallback(async (orderId: string) => {
    setActive((a) => (a && a.orderId === orderId ? { ...a, stage: 'preparing', attempt: null } : a));
    try {
      const api = await import('../api/client');
      const attempt = await api.startAddonPayment(orderId, crypto.randomUUID());
      setActive((a) => (a && a.orderId === orderId ? { ...a, stage: 'preparing', attempt, amount: paymentAmountOf(attempt) ?? a.amount } : a));
      setMethod(attempt.pg === 'PORTONE' ? (attempt.allowedPayMethods?.[0] ?? 'CARD') : null);
    } catch (e) {
      const p = addonProblemOf(e);
      if (p.status === 409 && p.type === 'payment-already-accepted') {
        window.location.assign(`/shop/checkout/return?order=${encodeURIComponent(orderId)}`);
        return;
      }
      setNotice(orderFailureText(p));
      setActive((a) => (a && a.orderId === orderId ? { ...a, stage: 'idle', attempt: null } : a));
    }
  }, []);

  const startOrder = async () => {
    if (blockedReason) {
      setNotice({ text: blockedReason, tone: 'warning' });
      return;
    }
    if (!selected) return;
    setNotice(null);
    setBusy(true);
    try {
      const api = await import('../api/client');
      const chosen = detailProduct?.options?.length ? orderOptionsOf(detailProduct, options) : undefined;
      const body = addonOrderBodyOf(selected.id, quantity, chosen);
      const fingerprint = addonOrderFingerprint(ticketId, body);
      const rec = idemRef.current?.fingerprint === fingerprint ? idemRef.current : { key: crypto.randomUUID(), fingerprint };
      idemRef.current = rec;
      const created = await api.createAddonOrder(ticketId, body, rec.key);
      const orderId = created?.orderId;
      if (!orderId) {
        setNotice({ text: '주문 번호를 받지 못했습니다. 다시 시도해 주세요', tone: 'danger' });
        return;
      }
      setActive({
        orderId,
        amount: addonTotalOf(selected.price, quantity),
        ...(created.stockReservedUntil ? { stockReservedUntil: created.stockReservedUntil } : {}),
        attempt: null,
        stage: 'preparing',
      });
      await preparePayment(orderId);
    } catch (e) {
      setNotice(orderFailureText(addonProblemOf(e), selected.perAccountLimit));
    } finally {
      setBusy(false);
    }
  };

  const activeOrderId = active?.orderId;
  const activeAttempt = active?.attempt;

  // 결제창을 싣고 위젯 자리에 붙인다(토스 위젯만 그리는 것이 있다). 시도가 바뀌면 창을 다시 만든다
  useEffect(() => {
    if (!activeOrderId || !activeAttempt) {
      winRef.current = null;
      return;
    }
    let cancelled = false;
    void (async () => {
      let payment: typeof import('@/entities/payment/browser');
      try {
        payment = await import('@/entities/payment/browser');
      } catch {
        setNotice({ text: '결제 화면을 불러오지 못했습니다. 다시 시도해 주세요', tone: 'danger' });
        return;
      }
      try {
        const win = await payment.loadPaymentWindow(activeAttempt);
        if (cancelled) return;
        await win.mount({ methods: '#addon-payment-methods', agreement: '#addon-payment-agreement' });
        if (cancelled) return;
        winRef.current = win;
        setActive((a) => (a && a.orderId === activeOrderId ? { ...a, stage: 'ready' } : a));
      } catch (e) {
        if (cancelled) return;
        winRef.current = null;
        setActive((a) => (a && a.orderId === activeOrderId ? { ...a, stage: 'idle', attempt: null } : a));
        setNotice({
          text:
            e instanceof payment.PaymentWindowError && e.reason === 'method-not-allowed'
              ? '이 주문에서는 고를 수 없는 결제수단입니다'
              : '결제 화면을 불러오지 못했습니다. 다시 시도해 주세요',
          tone: 'danger',
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeOrderId, activeAttempt]);

  const pay = async () => {
    if (!active || !active.attempt || active.stage !== 'ready') return;
    if (!navigator.onLine) {
      setNotice({ text: '오프라인입니다. 연결이 돌아오면 다시 시도해 주세요', tone: 'warning' });
      return;
    }
    setNotice(null);
    setActive((a) => (a ? { ...a, stage: 'paying' } : a));
    try {
      const win = winRef.current;
      if (!win) {
        setActive((a) => (a ? { ...a, stage: 'idle', attempt: null } : a));
        return;
      }
      await win.pay(active.attempt.pg === 'PORTONE' && method ? { payMethod: method } : {});
      // 결제창은 성공하면 복귀 주소(/shop/checkout/return)로 보내 돌아오지 않는다. 돌아왔다면 취소·실패다
      setActive((a) => (a ? { ...a, stage: 'ready' } : a));
    } catch (e) {
      const { PaymentWindowError } = await import('@/entities/payment/browser');
      const reason = e instanceof PaymentWindowError ? e.reason : 'failed';
      if (reason === 'cancelled') {
        setNotice({ text: '결제를 취소했습니다. 요금은 청구되지 않았습니다', tone: 'warning' });
        setActive((a) => (a ? { ...a, stage: 'ready' } : a));
        return;
      }
      if (reason === 'method-not-allowed') {
        setNotice({ text: '이 주문에서는 고를 수 없는 결제수단입니다. 다른 수단을 골라 주세요', tone: 'warning' });
        setActive((a) => (a ? { ...a, stage: 'ready' } : a));
        return;
      }
      setNotice({ text: '결제창에서 결제하지 못했습니다. 요금은 청구되지 않았습니다', tone: 'danger' });
      setActive((a) => (a ? { ...a, stage: 'idle', attempt: null } : a));
    }
  };

  const ticketHref = ticketHrefOf(ticketId);

  return (
    <div className={WRAP}>
      <Link className="row t-sm muted" href={ticketHref} style={{ gap: 2, alignSelf: 'flex-start' }}>
        <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
        티켓 상세
      </Link>

      <div className="col" style={{ gap: 4 }}>
        <h1 className="t-xl md:text-[32px] md:leading-[42px] md:tracking-[-0.01em]">티켓 연동 부가 상품</h1>
        {load.kind === 'ready' ? (
          <p className="t-sm muted lg:text-base lg:leading-[22px]">
            {load.ticket.title}
            {load.ticket.whenText ? (
              <>
                {' · '}
                <span className="num">{load.ticket.whenText}</span>
              </>
            ) : null}
            {load.ticket.seatLabel ? ` · ${load.ticket.seatLabel}` : null}
          </p>
        ) : null}
      </div>

      {!online ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">오프라인입니다. 연결이 돌아오면 조회와 주문을 다시 할 수 있습니다</div>
        </div>
      ) : null}

      {!orderRouteAvailable ? (
        <div className="banner banner-warning" role="status">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">지금은 부가 상품을 주문할 수 없습니다</span>
            서버 주문 경로가 아직 연결되지 않았습니다. 상품 목록만 보여 드립니다.
          </div>
        </div>
      ) : null}

      {notice ? (
        <div className={`banner banner-${notice.tone}`} role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">
            {notice.text}
            {notice.traceId ? <span className="t-xs muted"> 문의 번호 {notice.traceId}</span> : null}
            {notice.login ? (
              <>
                {' '}
                <Link className="link-more" href={loginHrefOf(ticketId)}>
                  로그인
                  <i className="ic ic-chevron-right" aria-hidden="true" />
                </Link>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {load.kind === 'loading' ? <StateCard title="부가 상품을 불러오고 있습니다" /> : null}
      {load.kind === 'login' ? (
        <StateCard
          icon="ic-user"
          title="로그인이 필요합니다"
          lead="로그인한 뒤 이 티켓의 부가 상품을 확인해 주세요"
          action={
            <Link className="btn btn-primary btn-lg" href={loginHrefOf(ticketId)}>
              로그인
            </Link>
          }
        />
      ) : null}
      {load.kind === 'forbidden' ? (
        <StateCard
          icon="ic-ticket"
          title="티켓을 가진 분만 부가 상품을 살 수 있습니다"
          lead="티켓을 양도했거나 없는 티켓이면 이 화면을 볼 수 없습니다"
          action={
            <Link className="btn btn-secondary" href="/my/tickets">
              마이 티켓
            </Link>
          }
        />
      ) : null}
      {load.kind === 'missing' ? (
        <StateCard
          icon="ic-ticket"
          title="티켓을 찾을 수 없습니다"
          lead="없는 티켓이거나 지금 보유한 티켓이 아닙니다"
          action={
            <Link className="btn btn-secondary" href="/my/tickets">
              마이 티켓
            </Link>
          }
        />
      ) : null}
      {load.kind === 'offline' ? (
        <StateCard
          icon="ic-alert-circle"
          role="alert"
          title="오프라인입니다"
          lead="연결이 돌아오면 다시 불러와 주세요"
          action={<Button onClick={() => setReload((n) => n + 1)}>다시 시도</Button>}
        />
      ) : null}
      {load.kind === 'error' ? (
        <StateCard
          icon="ic-alert-circle"
          role="alert"
          title="부가 상품을 불러오지 못했습니다"
          lead={
            <>
              {load.text}
              {load.traceId ? <span className="t-xs muted"> 문의 번호 {load.traceId}</span> : null}
            </>
          }
          action={<Button onClick={() => setReload((n) => n + 1)}>다시 시도</Button>}
        />
      ) : null}

      {load.kind === 'ready' ? (
        <>
          <div className="banner banner-info">
            <i className="ic ic-ticket" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">이 티켓에만 쓸 수 있는 상품입니다</span>
              티켓을 가진 분만 살 수 있고, 결제하면 이 티켓 아래 월렛 이용권으로 표시됩니다. 연결된 티켓을 취소하거나 공연이 취소되면 함께
              전액 환급합니다.
            </div>
          </div>

          {load.purchased.length > 0 ? (
            <section className="col gap-2" aria-labelledby="h-purchased">
              <h2 className="t-md fw-b" id="h-purchased">
                이 티켓에 연동된 이용권
              </h2>
              <ul className="col gap-2">
                {load.purchased.map((a) => (
                  <li className="card-flat row between items-center gap-3 px-4 py-3" key={a.itemId}>
                    <span className="col" style={{ gap: 2 }}>
                      <span className="t-sm fw-b">{a.name}</span>
                      <span className="t-xs muted">{a.quantity}매</span>
                    </span>
                    <span className={BADGE[a.tone]}>{a.statusLabel}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <div className="col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(340px,420px)] lg:items-start lg:gap-8">
            <section className="col gap-3" aria-labelledby="h-addons">
              <div className="col" style={{ gap: 2 }}>
                <h2 className="t-lg" id="h-addons">
                  살 수 있는 부가 상품
                </h2>
                <p className="hint">월렛 이용권으로 발급되는 상품만 이 화면에서 주문할 수 있습니다</p>
              </div>

              {load.products.length === 0 ? (
                <div className="card-flat state px-5 py-12 md:px-6 md:py-16">
                  <span className="state-icon">
                    <i className="ic ic-box" aria-hidden="true" />
                  </span>
                  <h3 className="t-lg">이 회차에 판매 중인 부가 상품이 없습니다</h3>
                </div>
              ) : (
                <ul className="col gap-3">
                  {load.products.map((p) => (
                    <ProductRow
                      key={p.id}
                      product={p}
                      selected={p.id === selectedId}
                      disabled={active !== null || !canOrderAddon(p)}
                      onSelect={() => {
                        setSelectedId(p.id);
                        setQuantity(1);
                        setNotice(null);
                      }}
                    />
                  ))}
                </ul>
              )}
              {load.products.length > 0 && !load.products.some(canOrderAddon) ? (
                <p className="t-sm muted">지금은 살 수 있는 상품이 없습니다. 판매가 시작되면 다시 확인해 주세요</p>
              ) : null}
            </section>

            <section className="card col gap-4 p-4 md:px-6 md:py-5" aria-labelledby="h-order">
              <div className="col" style={{ gap: 2 }}>
                <h2 className="t-md fw-b lg:text-xl lg:leading-[27px]" id="h-order">
                  주문
                </h2>
                <p className="hint">결제 금액은 결제창에서 서버가 다시 계산합니다</p>
              </div>

              {selected ? (
                <>
                  <div className="col" style={{ gap: 2 }}>
                    <span className="t-sm fw-b">{selected.title}</span>
                    {selected.roundText ? <span className="t-xs muted">{selected.roundText}</span> : null}
                    <span className="t-xs muted">판매자 {selected.sellerName}</span>
                  </div>

                  {detailState === 'loading' ? (
                    <p className="t-sm muted" role="status">
                      상품 정보를 확인하고 있습니다
                    </p>
                  ) : null}
                  {detailState === 'error' ? (
                    <div className="col gap-2" role="alert">
                      <p className="t-sm" style={{ color: 'var(--danger)' }}>
                        {detailForSelected?.kind === 'error' ? detailForSelected.text : '상품 정보를 불러오지 못했습니다'}
                      </p>
                      {detailForSelected?.kind === 'error' && detailForSelected.traceId ? (
                        <span className="t-xs muted">문의 번호 {detailForSelected.traceId}</span>
                      ) : null}
                      <button className="btn btn-outline self-start" type="button" onClick={() => setDetailTry((n) => n + 1)}>
                        상품 정보 다시 불러오기
                      </button>
                    </div>
                  ) : null}

                  {detailProduct?.options?.length ? (
                    <div className="col gap-3">
                      {detailProduct.options.map((o, i) => (
                        <OptionField
                          key={o.label}
                          option={o}
                          index={i}
                          value={options[o.label] ?? o.defaultValue}
                          disabled={active !== null}
                          onChange={(value) => setOptions((prev) => ({ ...prev, [o.label]: value }))}
                        />
                      ))}
                    </div>
                  ) : null}

                  <div className="field">
                    <span className="label" id="addon-qty-h">
                      수량 <span className="opt">(필수)</span>
                    </span>
                    <div className="row items-center gap-2" role="group" aria-labelledby="addon-qty-h">
                      <button
                        className="icon-btn icon-btn-outline"
                        type="button"
                        aria-label="수량 줄이기"
                        disabled={active !== null || quantity <= 1}
                        onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                      >
                        −
                      </button>
                      <span className="num t-md fw-b" aria-live="polite" style={{ minWidth: 24, textAlign: 'center' }}>
                        {quantity}
                      </span>
                      <button
                        className="icon-btn icon-btn-outline"
                        type="button"
                        aria-label="수량 늘리기"
                        disabled={active !== null || quantity >= maxQuantity}
                        onClick={() => setQuantity((q) => clampQuantity(q + 1, maxQuantity))}
                      >
                        +
                      </button>
                      <span className="t-xs muted">
                        {selected.perAccountLimit !== null ? `계정당 최대 ${selected.perAccountLimit}개` : `최대 ${maxQuantity}개`}
                      </span>
                    </div>
                  </div>

                  <dl className="kv" aria-label="주문 정보">
                    {ADDON_TERMS.map((t) => (
                      <TermRow key={t.key} label={t.label} value={t.value} note={t.note} />
                    ))}
                    <TermRow label="상품 금액" value={won(addonTotalOf(selected.price, quantity))} />
                    <div className="row between" style={{ alignItems: 'baseline' }}>
                      <dt className="kv-total">결제 예정 금액</dt>
                      <dd className="kv-total num">{won(addonTotalOf(selected.price, quantity))}</dd>
                    </div>
                  </dl>

                  <div className="banner banner-legal">
                    <i className="ic ic-scale" aria-hidden="true" />
                    <div className="banner-body">
                      <span className="legal-tag">법정 고지</span>
                      {productBrokerNotice(selected.sellerName)}
                    </div>
                  </div>

                  <Button size="lg" block loading={busy} disabledReason={blockedReason} onClick={() => void startOrder()}>
                    {busy ? '주문을 준비하고 있습니다' : `${won(addonTotalOf(selected.price, quantity))} 주문하고 결제하기`}
                  </Button>
                </>
              ) : (
                <p className="t-sm muted">살 상품을 고르면 수량과 결제 금액이 여기에 표시됩니다</p>
              )}

              {active ? (
                <div className="col gap-3" aria-labelledby="h-pay">
                  <hr className="divider" />
                  <h3 className="t-md fw-b" id="h-pay">
                    결제
                  </h3>
                  <p className="t-xs muted">
                    주문번호 <span className="mono">{active.orderId}</span>
                  </p>
                  {active.stockReservedUntil ? (
                    <p className="hint">한정 재고를 잡아 둔 주문입니다. 결제를 마치지 않으면 15분 뒤 주문이 취소됩니다</p>
                  ) : null}
                  <p className="t-sm">결제하면 이 티켓 아래 월렛 이용권으로 표시됩니다</p>

                  {active.stage === 'preparing' ? (
                    <div className="col gap-2" role="status">
                      <p className="t-sm muted">결제를 준비하고 있습니다</p>
                      <div className="progress indet" role="progressbar" aria-label="결제 준비 중">
                        <span />
                      </div>
                    </div>
                  ) : null}
                  {active.stage === 'idle' ? (
                    <div className="col gap-2">
                      <p className="t-sm">결제 준비를 마치지 못했습니다. 다시 준비할 수 있습니다</p>
                      <Button variant="secondary" onClick={() => void preparePayment(active.orderId)}>
                        결제 다시 준비
                      </Button>
                      <Link className="link-more self-start" href={`/my/orders/${encodeURIComponent(active.orderId)}`}>
                        주문 내역에서 확인
                        <i className="ic ic-chevron-right" aria-hidden="true" />
                      </Link>
                    </div>
                  ) : null}

                  {active.attempt?.pg === 'TOSS' && active.stage !== 'idle' ? (
                    <div key={active.attempt.attemptId}>
                      <div id="addon-payment-methods" />
                      <div id="addon-payment-agreement" />
                    </div>
                  ) : null}
                  {active.attempt?.pg === 'PORTONE' && active.stage !== 'idle' ? (
                    <div className="col" role="radiogroup" aria-label="결제수단" style={{ gap: 8 }}>
                      {(active.attempt.allowedPayMethods ?? ['CARD']).map((m) => (
                        <label className="row" key={m} style={{ gap: 8 }}>
                          <input type="radio" name="addon-pay-method" checked={method === m} onChange={() => setMethod(m)} />
                          {PAY_METHOD_LABEL[m]}
                        </label>
                      ))}
                    </div>
                  ) : null}
                  {process.env.NEXT_PUBLIC_PEAKET_PG_SIMULATOR === '1' && active.attempt?.pg === 'SIMULATOR' ? (
                    <p className="t-sm muted">데모 결제창입니다. 실제 요금은 청구되지 않습니다</p>
                  ) : null}

                  {active.stage === 'ready' ? (
                    <Button size="lg" block onClick={() => void pay()}>
                      {won(paymentAmountOf(active.attempt) ?? active.amount)} 결제하기
                    </Button>
                  ) : null}
                  {active.stage === 'paying' ? (
                    <Button size="lg" block loading>
                      결제 중…
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </section>
          </div>
        </>
      ) : null}

      <Link className="link-more" href="/shop" style={{ alignSelf: 'flex-start' }}>
        굿즈 스토어 전체 보기
        <i className="ic ic-chevron-right" aria-hidden="true" />
      </Link>
    </div>
  );
}

/* ---------- 작은 부품 ---------- */

function StateCard({
  icon = 'ic-clock',
  title,
  lead,
  action,
  role = 'status',
}: {
  icon?: string;
  title: string;
  lead?: ReactNode;
  action?: ReactNode;
  role?: 'status' | 'alert';
}) {
  return (
    <div className="card-flat state px-5 py-12 md:px-6 md:py-16" role={role}>
      <span className="state-icon">
        <i className={`ic ${icon}`} aria-hidden="true" />
      </span>
      <h2 className="t-lg">{title}</h2>
      {lead ? <p className="t-sm muted">{lead}</p> : null}
      {action}
    </div>
  );
}

function ProductRow({ product: p, selected, disabled, onSelect }: { product: AddonProductView; selected: boolean; disabled: boolean; onSelect: () => void }) {
  const blocked = !canOrderAddon(p);
  const sale = p.saleStatus ? saleStatusBadge(p.saleStatus) : undefined;
  const whyId = `addon-why-${p.id}`;
  const why = !p.fulfillments.includes('WALLET')
    ? '월렛 이용권 상품이 아니어서 이 화면에서 살 수 없습니다'
    : p.soldOut || p.saleStatus === 'SOLD_OUT'
      ? '품절되었습니다'
      : p.saleStatus === 'UPCOMING'
        ? '판매가 아직 시작되지 않았습니다'
        : p.saleStatus === 'ENDED'
          ? '판매가 끝난 상품입니다'
          : p.remainingQuantity === 0
            ? '남은 수량이 없습니다'
            : '지금은 살 수 없습니다';
  return (
    <li>
      <label className={cx('card row cursor-pointer items-start gap-3 px-4 py-3.5 md:px-[18px] lg:py-4', selected && 'is-selected', disabled && 'cursor-not-allowed')}>
        <input
          className="cb"
          type="radio"
          name="addon-product"
          value={p.id}
          checked={selected}
          disabled={disabled}
          onChange={onSelect}
          aria-describedby={blocked ? whyId : undefined}
        />
        <span className="card-flat center muted size-14 flex-none" aria-hidden="true">
          <i className={`ic ic-${p.icon} ic-24`} />
        </span>
        <span className="col grow" style={{ gap: 2 }}>
          <span className="row between items-start gap-2">
            <span className="t-md fw-b">{p.title}</span>
            {p.soldOut || p.saleStatus === 'SOLD_OUT' ? (
              <span className={sale?.cls ?? 'badge badge-danger'}>{sale?.text ?? '품절'}</span>
            ) : sale ? (
              <span className={sale.cls}>{sale.text}</span>
            ) : null}
          </span>
          {p.roundText ? <span className="t-xs muted">{p.roundText}</span> : null}
          <span className="t-sm muted">판매자 {p.sellerName}</span>
          <span className="t-md fw-b num">{won(p.price)}</span>
          {p.stockText || p.ticketOnly ? (
            <span className="row wrap" style={{ gap: 4 }}>
              {p.stockText ? <span className="badge">{p.stockText}</span> : null}
              {p.ticketOnly ? <span className="badge badge-primary">티켓 보유자 전용</span> : null}
            </span>
          ) : null}
          {blocked ? (
            <span className="t-xs" id={whyId} style={{ color: 'var(--danger)' }}>
              {why}
            </span>
          ) : null}
        </span>
      </label>
    </li>
  );
}

function OptionField({
  option,
  index,
  value,
  disabled,
  onChange,
}: {
  option: ProductOption;
  index: number;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = `addon-option-${index}`;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {option.label} <span className="opt">(필수)</span>
      </label>
      <div className="input-group">
        <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          {option.values.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <i className="ic ic-chevron-down" aria-hidden="true" />
      </div>
    </div>
  );
}

function TermRow({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="row between" style={{ alignItems: 'baseline' }}>
      <dt>{label}</dt>
      <dd className="num">
        {value}
        {note ? (
          <span className="t-xs muted" style={{ display: 'block', fontWeight: 400 }}>
            {note}
          </span>
        ) : null}
      </dd>
    </div>
  );
}
