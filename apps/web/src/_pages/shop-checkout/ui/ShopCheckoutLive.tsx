'use client';
// SCR-015 굿즈 주문·결제의 실제 화면(/shop/checkout, d5 §5.15 '주문서', openapi createShopOrder·createShopOrderPayment).
// 로컬 장바구니의 묶음(판매자·수령 방식)마다 한 주문을 만든다. 택배는 배송지·판매자 제공 동의, 현장 수령은 수령 시간대를 받는다.
// 결제창은 티켓 결제와 같은 공통 결제창(entities/payment)을 쓴다. 결과는 /shop/checkout/return이 접수·폴링한다.
import Link from 'next/link';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@peaket/ds/Button';
import { ConsentCheckbox } from '@peaket/ds/ConsentCheckbox';
import { ErrorState } from '@peaket/ds/ErrorState';
import { MenuSelect } from '@peaket/ds/MenuSelect';
import { contactBlockReason, refreshFanSession, useFanSession } from '@/entities/me';
import { useAccountContact } from '@/features/account-contact';
import { CartThumbnail, productBrokerNotice, won } from '@/entities/product';
import { isShopCartOf, useShopCart, readShopCheckoutSelection, selectedShopCartLines, shopCartGroupProblems, shopCartGroupTotal, shopCartGroups, shopCartLineProblem, shopCartSubtotal, type ShopCartGroup } from '@/entities/product/browser';
import { dateTimeText, parseTime, timeText } from '@/shared/lib/kst';
import { isTossWidgetKey } from '@/shared/lib/toss-key';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import {
  SHOP_METHOD_LABEL,
  shopOrderOutcome,
  shopOrderProblemText,
  shopPaymentStartOutcome,
  shopPaymentStartText,
  type ShopProblemLike,
} from '../model/problems';
import {
  createdShopOrderOf,
  deliveryErrors,
  firstDeliveryError,
  hasDeliveryErrors,
  shopOrderFingerprint,
  shopOrderIdempotencyKey,
  toShopOrderBody,
  type ShopDeliveryInput,
} from '../model/order';
import { SHIP_CONSENT_PAY_REASON, shopPayBlockReason } from '../model/pay-block';
import { kakaoPostcode } from '@/shared/lib/kakao-postcode';

// 받는 분 연락처는 계정 등록 번호로 고정이다(ADR-0503). 칸과 [휴대폰 인증]은 본인확인 흐름과 같이 늦게 받는다
const ContactPhoneField = lazy(() => import('@/features/identity-verify').then((m) => ({ default: m.ContactPhoneField })));
import {
  paymentAmountOf,
  shopAttemptStorageKey,
  writeShopOrderRecord,
  type ShopPaymentAttempt,
  type ShopPaymentMethod,
  type ShopTossCheckout,
} from '../model/payment';
import type { PaymentWindow } from '@/entities/payment/browser';

const H3 = 'text-[18px] leading-6 font-bold md:text-base md:leading-[22px]';
const SPLIT = 'col gap-5 lg:grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start lg:gap-8';

/** 토스 키가 위젯용(gck)인지 결제창용(ck)인지 */
const tossWidgetAttempt = (a: ShopPaymentAttempt | null | undefined): boolean =>
  a?.pg === 'TOSS' && isTossWidgetKey((a.checkout as ShopTossCheckout).clientKey ?? '');

/** 주문 전에 보이는 결제수단(택배는 에스크로 상점이라 카드·계좌이체, 그 밖은 표준 네 가지) */
const STANDARD_PAY_METHODS: readonly ShopPaymentMethod[] = ['CARD', 'EASY_PAY', 'TRANSFER', 'MOBILE'];
const ESCROW_PAY_METHODS: readonly ShopPaymentMethod[] = ['CARD', 'TRANSFER'];
const initialMethodsOf = (kind: 'ship' | 'site'): readonly ShopPaymentMethod[] => (kind === 'ship' ? ESCROW_PAY_METHODS : STANDARD_PAY_METHODS);

interface ActiveOrder {
  groupId: string;
  orderId: string;
  fulfillment: 'DELIVERY' | 'PICKUP';
  paymentStore: 'STANDARD' | 'ESCROW';
  stockReservedUntil?: string;
  attempt: ShopPaymentAttempt | null;
  method: ShopPaymentMethod | null;
  /** 이 시도를 만들 때 서버에 보낸 결제수단(포트원 채널 선택). 없으면 서버 기본 */
  attemptMethod: ShopPaymentMethod | null;
  stage: 'starting' | 'ready' | 'paying';
  /** 토스 위젯 자리를 다시 그릴 때 올린다 */
  mountTry: number;
}

interface PickupChoice {
  id: string;
  text: string;
  ticketHoldersOnly?: boolean;
}

function formatLeft(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function pickupTextOf(p: { startsAt: string; endsAt: string }): string {
  const start = parseTime(p.startsAt);
  const end = parseTime(p.endsAt);
  if (start !== undefined && end !== undefined) return `${dateTimeText(start)} ~ ${timeText(end)}`;
  return '수령 시간대';
}

export interface ShopCheckoutLiveProps {
  /** 장바구니의 '이 묶음 주문하기'가 넘긴 묶음 id(없으면 모든 묶음) */
  groupId?: string;
  /** 장바구니에서 체크한 줄만 보인다(?picked=1). 선택 저장값이 없으면 모든 줄 */
  pickedOnly?: boolean;
}

export function ShopCheckoutLive({ groupId, pickedOnly = false }: ShopCheckoutLiveProps) {
  const lines = useShopCart();
  const [pickedIds, setPickedIds] = useState<readonly string[] | null>(() => (pickedOnly && typeof window !== 'undefined' ? readShopCheckoutSelection() : null));
  useEffect(() => {
    setPickedIds(pickedOnly ? readShopCheckoutSelection() : null);
  }, [pickedOnly]);
  const activeLines = useMemo(() => (pickedIds === null ? lines : selectedShopCartLines(lines, pickedIds)), [lines, pickedIds]);
  const groups = useMemo(() => shopCartGroups(activeLines), [activeLines]);
  const shown = groupId ? groups.filter((g) => g.id === groupId) : groups;
  const hasShip = shown.some((g) => g.kind === 'ship');

  const session = useFanSession();
  const [delivery, setDelivery] = useState<ShopDeliveryInput>({ recipientName: '', postalCode: '', address: '', addressDetail: '' });
  // 받는 분 연락처: 서버가 계정에 등록한 휴대폰 번호로 채운다. 화면은 가린 번호를 보이거나 [휴대폰 인증]을 둔다(ADR-0503)
  const contact = useAccountContact();
  const [consents, setConsents] = useState<Record<string, boolean>>({});
  const [slots, setSlots] = useState<Record<string, string>>({});
  const [pickup, setPickup] = useState<Record<string, readonly PickupChoice[]>>({});
  const [tried, setTried] = useState(false);
  const [postcodeLoading, setPostcodeLoading] = useState(false);
  const [postcodeFailed, setPostcodeFailed] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'danger' | 'warning' } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [methods, setMethods] = useState<Record<string, ShopPaymentMethod | null>>({});
  const [active, setActive] = useState<ActiveOrder | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const winRef = useRef<PaymentWindow | null>(null);
  const idemRef = useRef(new Map<string, { key: string; fingerprint: string }>());
  const autoPayRef = useRef(false);
  const detailRef = useRef<HTMLInputElement>(null);

  // 로그인한 팬의 표시 이름을 받는 분 기본값으로 둔다(고칠 수 있다)
  useEffect(() => {
    if (session.status !== 'member') return;
    setDelivery((d) => (d.recipientName === '' ? { ...d, recipientName: session.me.name } : d));
  }, [session]);

  // 현장 수령 묶음의 수령 시간대를 상품 상세에서 읽는다(장바구니 줄에 없을 때도 고를 수 있게)
  useEffect(() => {
    const site = groups.filter((g) => g.kind === 'site');
    if (site.length === 0) return;
    let live = true;
    void (async () => {
      const api = await import('../api/orders');
      for (const g of site) {
        const productId = g.lines[0]?.productId;
        if (!productId) continue;
        try {
          const p = await api.getShopProductForOrder(productId);
          if (!live || !p) continue;
          const choices: PickupChoice[] = p.pickupSlots.map((s) => ({
            id: s.pickupSlotId,
            text: pickupTextOf(s),
            ...(s.ticketHoldersOnly ? { ticketHoldersOnly: true } : {}),
          }));
          setPickup((prev) => ({ ...prev, [g.id]: choices }));
          setSlots((prev) => {
            const current = prev[g.id] ?? g.lines[0]?.pickupSlotId;
            if (current && choices.some((c) => c.id === current)) return prev;
            const next = choices[0]?.id ?? '';
            return prev[g.id] === next ? prev : { ...prev, [g.id]: next };
          });
        } catch {
          /* 시간대를 못 읽으면 장바구니에 담은 값만 보인다 */
        }
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 묶음이 바뀔 때만 시간대를 읽는다
  }, [groups]);

  // 재고 예약 남은 시간
  useEffect(() => {
    if (!active?.stockReservedUntil) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active?.stockReservedUntil]);

  const leftMs = active?.stockReservedUntil ? Date.parse(active.stockReservedUntil) - now : undefined;
  const reservationExpired = leftMs !== undefined && leftMs <= 0;
  const formDisabled = active !== null;
  const errors = deliveryErrors(delivery, contactBlockReason(contact.state));
  const deliveryError = firstDeliveryError(errors);

  const clearActive = () => {
    winRef.current = null;
    setActive(null);
  };

  const searchAddress = async () => {
    if (formDisabled || postcodeLoading) return;
    setPostcodeLoading(true);
    setPostcodeFailed(false);
    try {
      await kakaoPostcode().open(
        (parts) => {
          setDelivery((d) => ({
            ...d,
            postalCode: parts.postalCode || d.postalCode,
            address: parts.address || d.address,
          }));
        },
        // 검색 창이 닫힌 뒤 이 창을 앞으로 가져와 상세 주소에 초점을 둔다(2026-12-21 소유자 피드백)
        () => {
          window.focus();
          setTimeout(() => detailRef.current?.focus(), 50);
        },
      );
    } catch {
      setPostcodeFailed(true);
    } finally {
      setPostcodeLoading(false);
    }
  };

  const fail = (e: unknown, fulfillment: 'DELIVERY' | 'PICKUP', kind: 'order' | 'start' = 'order') => {
    const p = e as ShopProblemLike;
    if (kind === 'order') {
      const out = shopOrderOutcome(p);
      // 계정 등록 번호가 없다고 거절됐으면 연락처를 다시 읽어 [휴대폰 인증]을 보인다
      if (out.kind === 'contact') contact.reload();
      setNotice({ text: shopOrderProblemText(out, fulfillment), tone: out.kind === 'unavailable' || out.kind === 'busy' ? 'warning' : 'danger' });
      return;
    }
    const out = shopPaymentStartOutcome(p);
    setNotice({ text: shopPaymentStartText(out, fulfillment), tone: out.kind === 'paused' || out.kind === 'unavailable' || out.kind === 'busy' ? 'warning' : 'danger' });
  };

  const prepareAttempt = async (orderId: string, group: ShopCartGroup, mountTry: number, method?: ShopPaymentMethod): Promise<void> => {
    const fulfillment = group.kind === 'ship' ? 'DELIVERY' : 'PICKUP';
    winRef.current = null;
    setActive((prev) => (prev && prev.orderId === orderId ? { ...prev, stage: 'starting', attempt: null, mountTry } : prev));
    try {
      const api = await import('../api/orders');
      const attempt = await api.startShopPayment(orderId, crypto.randomUUID(), method);
      sessionStorage.setItem(shopAttemptStorageKey(orderId), attempt.attemptId);
      const picked = method ?? attempt.allowedPayMethods?.[0] ?? null;
      setActive((prev) => (prev && prev.orderId === orderId ? { ...prev, attempt, method: picked, attemptMethod: picked, stage: 'starting', mountTry } : prev));
      // 토스 위젯 자리가 그려진 뒤에 싣는다(탭이 숨겨지면 requestAnimationFrame이 멈출 수 있어 타이머를 쓴다)
      await new Promise((r) => setTimeout(r, 30));
      const { loadPaymentWindow, PaymentWindowError } = await import('@/entities/payment/browser');
      let win: PaymentWindow;
      try {
        win = await loadPaymentWindow(attempt);
        const index = Math.max(0, groups.findIndex((g) => g.id === group.id));
        await win.mount({ methods: `#shop-methods-${index}`, agreement: `#shop-agreement-${index}` });
      } catch (e) {
        setNotice({
          text: e instanceof PaymentWindowError && e.reason === 'method-not-allowed' ? '이 주문에서는 고를 수 없는 결제수단입니다' : '결제 화면을 불러오지 못했습니다. 다시 시도해 주세요',
          tone: 'danger',
        });
        setActive((prev) => (prev && prev.orderId === orderId ? { ...prev, attempt: null, stage: 'ready' } : prev));
        return;
      }
      winRef.current = win;
      setActive((prev) => (prev && prev.orderId === orderId ? { ...prev, stage: 'ready' } : prev));
    } catch (e) {
      const api = await import('../api/orders');
      const out = shopPaymentStartOutcome(api.shopProblemOf(e));
      if (out.kind === 'already-accepted') {
        window.location.assign(`/shop/checkout/return?order=${encodeURIComponent(orderId)}`);
        return;
      }
      fail(e, fulfillment, 'start');
      setActive((prev) => (prev && prev.orderId === orderId ? { ...prev, attempt: null, stage: 'ready' } : prev));
    }
  };

  const startOrder = async (group: ShopCartGroup): Promise<void> => {
    setTried(true);
    setNotice(null);
    const fulfillment = group.kind === 'ship' ? 'DELIVERY' : 'PICKUP';
    const chosenMethod = methods[group.id] ?? null;
    if (!chosenMethod) {
      setNotice({ text: '결제수단을 골라 주세요', tone: 'warning' });
      return;
    }
    const problems = shopCartGroupProblems(group);
    if (problems.length > 0) {
      setNotice({ text: problems.join(' · '), tone: 'warning' });
      return;
    }
    if (group.kind === 'ship') {
      if (hasDeliveryErrors(errors)) {
        setNotice({ text: '배송지 입력을 확인해 주세요', tone: 'danger' });
        return;
      }
      if (consents[group.id] !== true) {
        setNotice({ text: '판매자에게 배송 정보를 제공하는 데 동의해야 주문할 수 있습니다', tone: 'warning' });
        return;
      }
    }
    const chosenSlot = slots[group.id] ?? group.lines[0]?.pickupSlotId;
    if (group.kind === 'site' && !chosenSlot) {
      setNotice({ text: '수령 시간대를 골라 주세요', tone: 'warning' });
      return;
    }
    const body = toShopOrderBody(group, { delivery, shipConsent: consents[group.id] === true, ...(chosenSlot ? { pickupSlotId: chosenSlot } : {}) });
    const rec = shopOrderIdempotencyKey(idemRef.current.get(group.id) ?? null, shopOrderFingerprint(body, group.id), () => crypto.randomUUID());
    idemRef.current.set(group.id, rec);
    setBusy(group.id);
    try {
      const api = await import('../api/orders');
      const response = await api.createShopOrder(body, rec.key);
      const created = createdShopOrderOf(response, group.kind);
      if (!created) {
        setNotice({ text: '주문 번호를 받지 못했습니다. 다시 시도해 주세요', tone: 'danger' });
        return;
      }
      writeShopOrderRecord(sessionStorage, created.orderId, { groupId: group.id, lineIds: group.lines.map((l) => l.id), at: Date.now() });
      setActive({
        groupId: group.id,
        orderId: created.orderId,
        fulfillment: created.fulfillment,
        paymentStore: created.paymentStore,
        ...(created.stockReservedUntil ? { stockReservedUntil: created.stockReservedUntil } : {}),
        attempt: null,
        method: chosenMethod,
        attemptMethod: chosenMethod,
        stage: 'starting',
        mountTry: 0,
      });
      autoPayRef.current = true;
      await prepareAttempt(created.orderId, group, 0, chosenMethod);
    } catch (e) {
      const api = await import('../api/orders');
      fail(api.shopProblemOf(e), fulfillment, 'order');
    } finally {
      setBusy(null);
    }
  };

  const payActive = async (group: ShopCartGroup): Promise<void> => {
    const a = active;
    if (!a || a.groupId !== group.id || !a.attempt || a.stage !== 'ready') return;
    if (a.stockReservedUntil && Date.parse(a.stockReservedUntil) <= Date.now()) {
      setNotice({ text: '재고 예약 시간이 지났습니다. 장바구니에서 다시 주문해 주세요', tone: 'warning' });
      return;
    }
    const widget = tossWidgetAttempt(a.attempt);
    const allowed = a.attempt.allowedPayMethods;
    if (!widget && (!a.method || (allowed !== undefined && allowed.length > 0 && !allowed.includes(a.method)))) return;
    // 포트원·시뮬레이터는 수단마다 채널이 달라, 지금 시도의 수단과 다르면 그 수단으로 시도를 다시 시작한다
    if ((a.attempt.pg === 'PORTONE' || a.attempt.pg === 'SIMULATOR') && a.method && a.method !== a.attemptMethod) {
      autoPayRef.current = true;
      setActive({ ...a, stage: 'starting' });
      await prepareAttempt(a.orderId, group, a.mountTry + 1, a.method);
      return;
    }
    setNotice(null);
    setActive({ ...a, stage: 'paying' });
    try {
      const win = winRef.current;
      if (!win) {
        autoPayRef.current = true;
        setActive({ ...a, stage: 'starting', attempt: null });
        await prepareAttempt(a.orderId, group, a.mountTry + 1, a.method ?? undefined);
        return;
      }
      await win.pay(a.method ? { payMethod: a.method } : {});
      setActive((prev) => (prev && prev.orderId === a.orderId ? { ...prev, stage: 'ready' } : prev));
    } catch (e) {
      const { PaymentWindowError } = await import('@/entities/payment/browser');
      const reason = e instanceof PaymentWindowError ? e.reason : 'failed';
      if (reason === 'cancelled') {
        setNotice({ text: '결제를 취소했습니다. 요금은 청구되지 않았습니다', tone: 'warning' });
        setActive((prev) => (prev && prev.orderId === a.orderId ? { ...prev, stage: 'ready' } : prev));
        return;
      }
      if (reason === 'method-not-allowed') {
        setNotice({ text: '이 주문에서는 고를 수 없는 결제수단입니다. 다른 수단을 골라 주세요', tone: 'warning' });
        setActive((prev) => (prev && prev.orderId === a.orderId ? { ...prev, stage: 'ready' } : prev));
        return;
      }
      setNotice({ text: '결제창에서 결제하지 못했습니다. 요금은 청구되지 않았습니다', tone: 'danger' });
      setActive((prev) => (prev && prev.orderId === a.orderId ? { ...prev, stage: 'starting', attempt: null, mountTry: a.mountTry + 1 } : prev));
      await prepareAttempt(a.orderId, group, a.mountTry + 1);
    }
  };

  const onPay = async (group: ShopCartGroup): Promise<void> => {
    if (busy) return;
    if (active && active.groupId !== group.id) {
      setNotice({ text: '진행 중인 결제를 먼저 끝내거나 [진행 중인 결제 준비 취소]를 눌러 주세요', tone: 'warning' });
      return;
    }
    if (active && active.groupId === group.id) {
      if (active.stage === 'paying' || active.stage === 'starting') return;
      if (active.attempt && active.stage === 'ready') return payActive(group);
      autoPayRef.current = true;
      return prepareAttempt(active.orderId, group, active.mountTry + 1, active.method ?? methods[group.id] ?? undefined);
    }
    return startOrder(group);
  };

  // 주문을 만든 뒤 시도·결제창 준비가 끝나면 결제창까지 이어서 연다(위젯형은 사용자가 위젯에서 고르고 결제한다)
  useEffect(() => {
    if (!autoPayRef.current || !active || active.stage !== 'ready' || !active.attempt) return;
    if (tossWidgetAttempt(active.attempt)) {
      autoPayRef.current = false;
      return;
    }
    const group = shown.find((g) => g.id === active.groupId) ?? groups.find((g) => g.id === active.groupId);
    if (!group) return;
    autoPayRef.current = false;
    void payActive(group);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- active가 준비 상태가 된 한 번만 이어 연다
  }, [active]);

  if (groups.length === 0 && session.status === 'unknown') {
    return <ErrorState title="장바구니를 불러오지 못했습니다" description="담아 둔 상품은 그대로 있습니다. 잠시 뒤 다시 시도해 주세요." onRetry={() => void refreshFanSession()} />;
  }
  if (groups.length === 0 && !isShopCartOf(session)) return <PageLoadingSkeleton label="장바구니를 불러오는 중" />;
  if (groups.length === 0) {
    return (
      <div className="card-flat state" style={{ padding: '48px 20px' }} role="status">
        <span className="state-icon">
          <i className="ic ic-cart" aria-hidden="true" />
        </span>
        <h2 className="t-lg">장바구니가 비어 있습니다</h2>
        <Link className="link-more" href="/shop">
          굿즈 스토어 둘러보기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      </div>
    );
  }
  if (shown.length === 0) {
    return (
      <div className="card-flat state" style={{ padding: '40px 20px' }} role="alert">
        <h2 className="t-lg">주문할 묶음을 찾지 못했습니다</h2>
        <Link className="btn btn-primary btn-lg" href="/shop/cart">
          장바구니로 가기
        </Link>
      </div>
    );
  }

  const activeGroup = active ? groups.find((g) => g.id === active.groupId) : undefined;

  return (
    <div className="col gap-5">
      <div className="col" style={{ gap: 4 }}>
        <h2 className="text-[18px] leading-6 font-bold lg:text-xl lg:leading-[27px]">담은 상품 {activeLines.length}개</h2>
        <p className="hint">판매자·수령 방식별로 따로 결제합니다</p>
      </div>

      {notice ? (
        <div className={`banner banner-${notice.tone}`} role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}

      {active && activeGroup ? (
        <div className="banner banner-info" role="status">
          <i className="ic ic-clock" aria-hidden="true" />
          <div className="banner-body">
            {reservationExpired
              ? '재고 예약 시간이 지났습니다. 장바구니에서 다시 주문해 주세요'
              : active.stockReservedUntil
                ? `재고를 ${formatLeft(leftMs ?? 0)} 동안 잡아 두었습니다. 그때까지 결제를 마쳐 주세요`
                : '결제를 준비했습니다. 결제창에서 결제를 마쳐 주세요'}
            <span className="t-xs muted" style={{ display: 'block', marginTop: 4 }}>
              주문서를 바꾸려면 아래 [진행 중인 결제 준비 취소]를 눌러 주세요
            </span>
          </div>
        </div>
      ) : null}

      {hasShip ? (
        <section className="card col gap-5 p-4 md:px-6 md:py-5" aria-labelledby="ship-h">
          <div className="col" style={{ gap: 4 }}>
            <h2 className={H3} id="ship-h">
              배송지
            </h2>
            <p className="hint">택배로 받는 모든 묶음에 같은 배송지를 씁니다</p>
          </div>
          <div className="col gap-3.5 md:grid md:grid-cols-2">
            <div className="field">
              <label className="label" htmlFor="shop-ad-name">
                받는 분 <span className="opt">(필수)</span>
              </label>
              <input
                className={tried && errors.recipientName ? 'input is-error' : 'input'}
                id="shop-ad-name"
                type="text"
                autoComplete="name"
                disabled={formDisabled}
                value={delivery.recipientName}
                onChange={(e) => setDelivery((d) => ({ ...d, recipientName: e.target.value }))}
                aria-invalid={tried && errors.recipientName ? true : undefined}
                aria-describedby={tried && errors.recipientName ? 'shop-ad-name-e' : undefined}
              />
              {tried && errors.recipientName ? (
                <span className="error-msg" id="shop-ad-name-e">
                  <i className="ic ic-alert-circle" aria-hidden="true" />
                  {errors.recipientName}
                </span>
              ) : null}
            </div>
            <Suspense fallback={<span className="hint">연락처를 확인하고 있습니다</span>}>
              <ContactPhoneField id="shop-ad-tel" label="연락처" state={contact.state} onReload={contact.reload} error={tried ? errors.recipientPhone : undefined} disabled={formDisabled} />
            </Suspense>
          </div>
          <div className="col gap-3.5 md:grid md:grid-cols-[140px_minmax(0,1fr)]">
            <div className="field">
              <label className="label" htmlFor="shop-ad-zip">
                우편번호 <span className="opt">(필수)</span>
              </label>
              <input
                className={tried && errors.postalCode ? 'input is-error' : 'input'}
                id="shop-ad-zip"
                type="text"
                inputMode="numeric"
                autoComplete="postal-code"
                disabled={formDisabled}
                readOnly={!postcodeFailed}
                onClick={postcodeFailed ? undefined : () => void searchAddress()}
                // 주소 찾기로만 넣는 칸은 초점도 받지 않는다: 탭 차례에서 빼고 눌러도 초점이 가지 않게 하고 검색 창만 연다(ADR-0499, 소유자 피드백 2026-12-21)
                tabIndex={postcodeFailed ? undefined : -1}
                onMouseDown={postcodeFailed ? undefined : (e) => e.preventDefault()}
                placeholder={postcodeFailed ? '01234' : '주소 찾기로 입력'}
                maxLength={5}
                value={delivery.postalCode}
                onChange={(e) => setDelivery((d) => ({ ...d, postalCode: e.target.value }))}
                aria-invalid={tried && errors.postalCode ? true : undefined}
                aria-describedby={tried && errors.postalCode ? 'shop-ad-zip-e' : undefined}
              />
              {tried && errors.postalCode ? (
                <span className="error-msg" id="shop-ad-zip-e">
                  <i className="ic ic-alert-circle" aria-hidden="true" />
                  {errors.postalCode}
                </span>
              ) : null}
            </div>
            <div className="field">
              <label className="label" htmlFor="shop-ad-street">
                주소 <span className="opt">(필수)</span>
              </label>
              <div className="row" style={{ gap: 8 }}>
                <input
                  className={tried && errors.address ? 'input is-error grow' : 'input grow'}
                  id="shop-ad-street"
                  type="text"
                  autoComplete="street-address"
                  disabled={formDisabled}
                  readOnly={!postcodeFailed}
                  onClick={postcodeFailed ? undefined : () => void searchAddress()}
                  // 주소 찾기로만 넣는 칸은 초점도 받지 않는다: 탭 차례에서 빼고 눌러도 초점이 가지 않게 하고 검색 창만 연다(ADR-0499, 소유자 피드백 2026-12-21)
                  tabIndex={postcodeFailed ? undefined : -1}
                  onMouseDown={postcodeFailed ? undefined : (e) => e.preventDefault()}
                  placeholder={postcodeFailed ? undefined : '주소 찾기로 입력'}
                  value={delivery.address}
                  onChange={(e) => setDelivery((d) => ({ ...d, address: e.target.value }))}
                  aria-invalid={tried && errors.address ? true : undefined}
                  aria-describedby={tried && errors.address ? 'shop-ad-street-e' : undefined}
                />
                <button
                  className="btn btn-outline"
                  type="button"
                  style={{ height: 48, flex: 'none' }}
                  disabled={formDisabled || postcodeLoading}
                  aria-busy={postcodeLoading || undefined}
                  onClick={() => void searchAddress()}
                >
                  <i className="ic ic-search" aria-hidden="true" />
                  주소 찾기
                </button>
              </div>
              {tried && errors.address ? (
                <span className="error-msg" id="shop-ad-street-e">
                  <i className="ic ic-alert-circle" aria-hidden="true" />
                  {errors.address}
                </span>
              ) : null}
              {postcodeFailed ? (
                <span className="error-msg" role="alert">
                  <i className="ic ic-alert-circle" aria-hidden="true" />
                  주소 검색을 불러오지 못했습니다. 우편번호와 주소를 직접 입력해 주세요
                </span>
              ) : null}
            </div>
          </div>
          <div className="field">
            <label className="label" htmlFor="shop-ad-detail">
              상세 주소 <span className="opt">(선택)</span>
            </label>
            <input
              ref={detailRef}
              className={tried && errors.addressDetail ? 'input is-error' : 'input'}
              id="shop-ad-detail"
              type="text"
              disabled={formDisabled}
              value={delivery.addressDetail ?? ''}
              onChange={(e) => setDelivery((d) => ({ ...d, addressDetail: e.target.value }))}
              aria-invalid={tried && errors.addressDetail ? true : undefined}
              aria-describedby={tried && errors.addressDetail ? 'shop-ad-detail-e' : undefined}
            />
            {tried && errors.addressDetail ? (
              <span className="error-msg" id="shop-ad-detail-e">
                <i className="ic ic-alert-circle" aria-hidden="true" />
                {errors.addressDetail}
              </span>
            ) : null}
          </div>
        </section>
      ) : null}

      {shown.map((g) => {
        const domIndex = Math.max(0, groups.findIndex((x) => x.id === g.id));
        const problems = shopCartGroupProblems(g);
        const isActive = active?.groupId === g.id;
        const amount = isActive && active?.attempt ? (paymentAmountOf(active.attempt) ?? shopCartGroupTotal(g)) : shopCartGroupTotal(g);
        const choices = pickup[g.id] ?? [];
        const chosenSlot = slots[g.id] ?? g.lines[0]?.pickupSlotId ?? '';
        const allowedMethods = isActive ? active?.attempt?.allowedPayMethods : undefined;
        const methodOptions = allowedMethods && allowedMethods.length > 0 ? allowedMethods : initialMethodsOf(g.kind);
        const selectedMethod = isActive ? (active?.method ?? methods[g.id] ?? null) : (methods[g.id] ?? null);
        const methodLocked = busy === g.id || (isActive && (active?.stage === 'starting' || active?.stage === 'paying'));
        const chooseMethod = (m: ShopPaymentMethod) => {
          setMethods((prev) => ({ ...prev, [g.id]: m }));
          if (isActive) setActive((prev) => (prev && prev.groupId === g.id ? { ...prev, method: m } : prev));
        };
        const reason = shopPayBlockReason(g.kind, {
          problems,
          deliveryError: g.kind === 'ship' ? deliveryError : null,
          shipConsent: consents[g.id] === true,
          chosenSlot,
          method: selectedMethod,
          reservationExpired: isActive && reservationExpired,
        });
        const payBlocked = reason !== null || busy === g.id || (isActive && (active?.stage === 'starting' || active?.stage === 'paying'));
        // 배송 정보 제공 동의 전에는 버튼만 막고, 버튼 아래 문구 대신 동의 체크박스로 이유를 잇는다
        const consentOnlyReason = reason === SHIP_CONSENT_PAY_REASON;
        return (
          <section className="card col gap-5 p-4 md:px-6 md:py-5 lg:px-7 lg:py-6" key={g.id} aria-labelledby={`shop-g-${domIndex}`}>
            <div className="col" style={{ gap: 2 }}>
              <h2 className="t-md fw-b lg:text-xl lg:leading-[27px]" id={`shop-g-${domIndex}`}>
                {g.title}
              </h2>
              <span className="t-sm muted">판매자 {g.sellerName}</span>
            </div>

            <div className={SPLIT}>
              <div className="col gap-5 lg:gap-6">
                <ul className="col">
                  {g.lines.map((l) => (
                    <li className="li" style={{ alignItems: 'flex-start' }} key={l.id}>
                      <CartThumbnail
                        title={l.title}
                        icon={l.icon}
                        {...(l.imageUrl ? { imageUrl: l.imageUrl } : {})}
                        {...(l.imageAlt ? { imageAlt: l.imageAlt } : {})}
                      />
                      <span className="col grow" style={{ gap: 2 }}>
                        <span className="t-sm fw-b">{l.title}</span>
                        <span className="li-sub">
                          {[Object.values(l.options ?? {}).join(' · '), `${l.quantity}개`, g.kind === 'ship' ? '택배 배송' : (l.pickupSlotText ?? '현장 수령')].filter(Boolean).join(' · ')}
                        </span>
                        <span className="t-sm fw-b num">{won(l.unitPrice * l.quantity)}</span>
                        {(() => {
                          const problem = shopCartLineProblem(l);
                          return problem ? (
                            <span className="t-xs" style={{ color: 'var(--danger)' }} role="status">
                              {problem}
                            </span>
                          ) : null;
                        })()}
                      </span>
                    </li>
                  ))}
                </ul>

                {g.kind === 'site' ? (
                  <MenuSelect
                    id={`shop-slot-${domIndex}`}
                    label="수령 시간대"
                    requiredMark
                    value={chosenSlot}
                    placeholder={choices.length === 0 ? '수령 시간대를 불러오는 중' : '수령 시간대를 고르세요'}
                    options={choices.map((c) => ({
                      value: c.id,
                      label: c.ticketHoldersOnly ? `${c.text} (티켓 소지자 전용)` : c.text,
                    }))}
                    onChange={(e) => setSlots((prev) => ({ ...prev, [g.id]: e.target.value }))}
                    disabled={formDisabled || (choices.length === 0 && chosenSlot === '')}
                    hint={g.lines[0]?.pickupSlotText ? `장바구니에서 고른 시간대 ${g.lines[0].pickupSlotText}` : '공연 당일 현장에서 받습니다'}
                  />
                ) : null}

                {g.kind === 'ship' ? <ShipConsent checked={consents[g.id] === true} onChange={(v) => setConsents((c) => ({ ...c, [g.id]: v }))} disabled={formDisabled} idPrefix={`shop-ship-${domIndex}`} /> : null}
              </div>

              <div className="col gap-5">
                <dl className="kv" aria-label={`${g.title} 합계`}>
                  <dt>상품 금액</dt>
                  <dd>{won(shopCartSubtotal(g))}</dd>
                  {g.kind === 'ship' ? (
                    <>
                      <dt>배송비</dt>
                      <dd>{won(g.shippingFee)}</dd>
                    </>
                  ) : null}
                  <dt className="kv-total">결제 예정 금액</dt>
                  <dd className="kv-total">{won(amount)}</dd>
                </dl>

                <section className="col" style={{ gap: 10 }} aria-labelledby={`shop-pay-h-${domIndex}`}>
                  <h3 className={H3} id={`shop-pay-h-${domIndex}`}>
                    결제
                  </h3>
                  {g.kind === 'ship' ? (
                    <p className="t-sm">
                      신용카드가 아닌 결제(체크카드·계좌이체·가상계좌)는 결제대금예치(에스크로)를 고를 수 있습니다. 고르면 상품을 받고 구매를 확정할 때까지
                      토스페이먼츠가 대금을 보관합니다.
                    </p>
                  ) : null}
                  {isActive && active?.paymentStore === 'ESCROW' ? (
                    <div className="banner banner-info" role="status">
                      <i className="ic ic-shield" aria-hidden="true" />
                      <div className="banner-body">이 주문은 결제대금예치(에스크로) 상점으로 결제합니다</div>
                    </div>
                  ) : null}
                  {isActive && active?.attempt?.switched ? (
                    <div className="banner banner-info" role="status">
                      <i className="ic ic-info" aria-hidden="true" />
                      <div className="banner-body">결제사 사정으로 다른 결제사로 결제합니다</div>
                    </div>
                  ) : null}
                  {isActive && active?.stage === 'starting' ? (
                    <p className="t-sm muted" role="status">
                      결제를 준비하고 있습니다
                    </p>
                  ) : null}
                  {isActive && tossWidgetAttempt(active?.attempt) ? (
                    <div key={active?.mountTry}>
                      <div id={`shop-methods-${domIndex}`} />
                      <div id={`shop-agreement-${domIndex}`} />
                    </div>
                  ) : (
                    <div className="col" role="radiogroup" aria-label="결제수단" style={{ gap: 8 }}>
                      {methodOptions.map((m) => (
                        <label className="row" key={m} style={{ gap: 8 }}>
                          <input
                            type="radio"
                            name={`shop-pay-method-${domIndex}`}
                            checked={selectedMethod === m}
                            disabled={methodLocked}
                            onChange={() => chooseMethod(m)}
                          />
                          {SHOP_METHOD_LABEL[m]}
                        </label>
                      ))}
                    </div>
                  )}
                  {process.env.NEXT_PUBLIC_PEAKET_PG_SIMULATOR === '1' && isActive && active?.attempt?.pg === 'SIMULATOR' ? <p className="t-sm muted">데모 결제창입니다. 실제 요금은 청구되지 않습니다</p> : null}
                  {isActive && tossWidgetAttempt(active?.attempt) && (active?.attempt?.allowedPayMethods?.length ?? 0) > 0 ? (
                    <p className="hint">결제수단은 위 결제창에서 고릅니다</p>
                  ) : null}
                </section>

                <SellerNotices sellerName={g.sellerName} />

                <Button
                  size="lg"
                  block
                  disabledReason={consentOnlyReason ? undefined : (reason ?? undefined)}
                  disabledReasonId={consentOnlyReason ? `shop-ship-${domIndex}-agree` : undefined}
                  loading={busy === g.id || (isActive && active?.stage === 'paying')}
                  onClick={() => void onPay(g)}
                >
                  {busy === g.id || (isActive && active?.stage === 'starting') ? '결제 준비 중…' : `${won(amount)} 결제하기`}
                </Button>
                {payBlocked ? <span className="sr-only">결제할 수 없는 까닭이 버튼 위에 있습니다</span> : null}
              </div>
            </div>
          </section>
        );
      })}

      <p className="hint">결제 금액은 서버가 상품 가격과 배송비로 다시 계산합니다. 결제창에 보이는 금액이 최종 결제 금액입니다.</p>
      {active ? (
        <button className="link-more self-center" type="button" onClick={clearActive}>
          진행 중인 결제 준비 취소
        </button>
      ) : null}
    </div>
  );
}

/** 판매자에게 배송 정보 제공 동의(개인정보 보호법 §17, 택배 묶음만, ADR-0062) */
function ShipConsent({ checked, onChange, disabled = false, idPrefix }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; idPrefix: string }) {
  return (
    <section className="card-flat col px-4 py-3.5 lg:px-[18px] lg:py-4" style={{ gap: 12 }} aria-labelledby={`${idPrefix}-h`}>
      <h3 className="t-md fw-b" id={`${idPrefix}-h`}>
        판매자에게 배송 정보 제공
      </h3>
      <dl className="col" style={{ gap: 8 }}>
        {[
          ['받는 자', '이 상품의 판매자(위 판매자 상호)'],
          ['목적', '상품 배송과 반품·교환 처리. 광고·홍보에는 쓰지 않습니다'],
          ['항목', '받는 분 이름·연락처·배송 주소, 주문번호, 주문 상품·수량'],
          ['보유 기간', '배송 완료 후 3개월까지'],
          ['거부권과 불이익', '동의를 거부할 수 있습니다. 판매자가 직접 배송하므로 동의하지 않으면 택배로 받을 수 없습니다'],
        ].map(([dt, dd]) => (
          <div key={dt} className="col" style={{ gap: 2 }}>
            <dt className="t-xs fw-b muted">{dt}</dt>
            <dd className="t-sm">{dd}</dd>
          </div>
        ))}
      </dl>
      <ConsentCheckbox id={`${idPrefix}-agree`} label="위 내용에 동의합니다" requirement="required" checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </section>
  );
}

function SellerNotices({ sellerName }: { sellerName: string }) {
  return (
    <>
      <div className="banner banner-legal">
        <i className="ic ic-scale" aria-hidden="true" />
        <div className="banner-body">
          <span className="legal-tag">법정 고지</span>
          {productBrokerNotice(sellerName)}
        </div>
      </div>
      <p className="t-md">
        만 19세 미만 미성년자가 법정대리인(부모 등)의 동의 없이 결제하면, 미성년자 본인이나 법정대리인이 이 계약을 취소할 수 있습니다.{' '}
        <Link className="link-more" href="/help" target="_blank" rel="noopener noreferrer">
          미성년자 계약 취소 안내
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      </p>
    </>
  );
}
