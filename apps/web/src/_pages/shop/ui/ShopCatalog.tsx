'use client';
// 굿즈 스토어 카탈로그 본문(보드 SCR-015 isCatalog): 제목 줄과 장바구니 버튼 → 상품 종류 칩 → 안내 배너 → 상품 카드 격자.
// 실제 경로(live)는 서버가 읽은 첫 쪽(initial)으로 그리고, 유형 칩과 [더 보기]는 계약의 type·cursor로 API를 다시 부른다.
// 미리보기(live=false)는 받은 목업 목록에서 칩을 거르고 API를 부르지 않는다(?state= 보드 유지).
// 카드의 장바구니 버튼: 옵션 없는 상품은 1개를 바로 담고 토스트, 옵션 있는 상품은 옵션 시트, 티켓 보유자 전용인데 티켓이 없거나
// 계정당 한도에 걸리면 토스트로 알린다(d5 §5.15, ADR-0066). 목록 요약에는 옵션이 없어, 실제 경로에서는 누를 때 상세를 한 번 읽어 확인한다.
// 장바구니 버튼은 휴대폰·태블릿은 /shop/cart 링크, 데스크톱은 오른쪽 드로어다(장바구니·결제 연결은 다음 작업).
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { Skeleton, SkeletonGroup } from '@peaket/ds/Skeleton';
import { CartDrawer, cartLineCount, cartQuantities, useShopToast, type CartGroup, type ShopToastKind } from '@/entities/cart';
import {
  addToShopCart,
  pickupChoiceOf,
  productToCartProduct,
  shopCartGroups,
  shopCartInputOf,
  shopCartQuantities,
  useShopCart,
  type ShopPickupOption,
} from '@/entities/product/browser';
import {
  apiFailureOf,
  EMPTY_SHOP_PAGE,
  filterKeyOf,
  ProductGrid,
  type ProductView,
  type ShopFilter,
  type ShopPageData,
  type ShopProductDetailView,
} from '@/entities/product';
import { cx } from '@/shared/lib/cx';
import { fetchShopPage, fetchShopProduct } from '../api/client';
import { pickupOptionsForCart } from '../model/pickup';
import { OptionSheet } from './OptionSheet';
import { ShopCartDrawer } from './ShopCartDrawer';

export interface ShopCatalogProps {
  /** 서버가 읽은 첫 쪽(미리보기는 목업 목록) */
  initial: ShopPageData;
  /** 상품 종류 칩(실제 경로: 계약 product_type.code, 미리보기: 목업 상품 종류) */
  filters: readonly ShopFilter[];
  /** 지금 사용자가 티켓을 가진 회차 id(티켓 보유자 전용 상품 판단) */
  ownedPerformanceIds: readonly string[];
  /** 실제 API 연결이면 true. 미리보기면 받은 목록에서 거르고 실제 장바구니를 건드리지 않는다 */
  live?: boolean;
  /** 미리보기 보드의 목업 장바구니(실제 장바구니는 쓰지 않는다) */
  previewGroups?: readonly CartGroup[];
  /** 상태 미리보기: 처음부터 연 옵션 시트의 상품 id */
  initialSheetProductId?: string;
  initialDrawer?: boolean;
  initialToast?: { kind: ShopToastKind; limit?: number } | null;
}

const CART_HREF = '/shop/cart';
type Phase = 'idle' | 'loading' | 'appending' | 'error';
type Failure = { offline: boolean; traceId?: string };

export function ShopCatalog({
  initial,
  filters,
  ownedPerformanceIds,
  live = false,
  previewGroups = [],
  initialSheetProductId,
  initialDrawer = false,
  initialToast = null,
}: ShopCatalogProps) {
  const [filter, setFilter] = useState<string>('all');
  const [page, setPage] = useState<ShopPageData>(initial);
  const [phase, setPhase] = useState<Phase>('idle');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [cartNotice, setCartNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState<ProductView | null>(() => page.products.find((p) => p.id === initialSheetProductId) ?? null);
  const [drawer, setDrawer] = useState(initialDrawer);
  const realCart = useShopCart();
  const realGroups = useMemo(() => shopCartGroups(realCart), [realCart]);
  const [mockCounts, setMockCounts] = useState<Record<string, number>>(() => (previewGroups.length > 0 ? cartQuantities(previewGroups) : {}));
  const [mockLineCount, setMockLineCount] = useState(() => (previewGroups.length > 0 ? cartLineCount(previewGroups) : 0));
  const counts = live ? shopCartQuantities(realCart) : mockCounts;
  const lineCount = live ? realGroups.reduce((n, g) => n + g.lines.length, 0) : mockLineCount;
  const [toastNode, showToast] = useShopToast(initialToast, CART_HREF);
  const cartLabel = `장바구니, 담은 상품 ${lineCount}개`;
  const shown = live ? page.products : page.products.filter((p) => filter === 'all' || filterKeyOf(p) === filter);
  const ownsEventOf = (p: Pick<ProductView, 'performanceId'>): boolean => Boolean(p.performanceId && ownedPerformanceIds.includes(p.performanceId));
  const sheetChoices = sheet ? pickupOptionsForCart(sheet, ownsEventOf(sheet)).filter((c) => !live || c.value !== 'site') : [];
  const sheetRemaining = sheet ? Math.max(0, (sheet.perAccountLimit ?? 99) - (counts[sheet.id] ?? 0)) : undefined;
  /** 마지막 요청(다시 시도용). append면 같은 커서로, 아니면 같은 유형의 첫 쪽을 다시 부른다 */
  const last = useRef<{ type?: string; cursor?: string; append: boolean }>({ append: false });
  /** 응답 순서가 뒤집혀도 늦게 온 옛 쪽이 화면을 덮지 않게 한다 */
  const seq = useRef(0);
  /** 상세를 읽는 중인 카드(같은 카드를 두 번 누르면 한 번만 읽는다) */
  const pending = useRef(new Set<string>());

  const currentType = filter === 'all' ? undefined : filter;

  const run = async (q: { type?: string; cursor?: string; append: boolean }) => {
    last.current = { ...q };
    const token = ++seq.current;
    if (!q.append) setPage(EMPTY_SHOP_PAGE);
    setPhase(q.append ? 'appending' : 'loading');
    setFailure(null);
    try {
      const next = await fetchShopPage({ ...(q.type ? { type: q.type } : {}), ...(q.cursor ? { cursor: q.cursor } : {}) });
      if (token !== seq.current) return;
      setPage((cur) => (q.append ? { products: [...cur.products, ...next.products], nextCursor: next.nextCursor } : next));
      setPhase('idle');
    } catch (e) {
      if (token !== seq.current) return;
      const f = apiFailureOf(e);
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      setFailure({ offline, ...(f.traceId ? { traceId: f.traceId } : {}) });
      setPhase('error');
    }
  };

  const onFilter = (key: string) => {
    if (key === filter && phase === 'idle') return;
    setFilter(key);
    if (!live) {
      setFailure(null);
      setPhase('idle');
      return;
    }
    void run({ ...(key === 'all' ? {} : { type: key }), append: false });
  };

  const onMore = () => {
    if (!page.nextCursor || phase === 'appending') return;
    void run({ ...(currentType ? { type: currentType } : {}), cursor: page.nextCursor, append: true });
  };

  const retry = () => {
    void run(last.current);
  };

  const addMock = (p: ProductView, quantity: number) => {
    const have = mockCounts[p.id] ?? 0;
    if (p.perAccountLimit !== null && have + quantity > p.perAccountLimit) {
      showToast('limit', p.perAccountLimit);
      return false;
    }
    setMockCounts((c) => ({ ...c, [p.id]: have + quantity }));
    if (have === 0) setMockLineCount((n) => n + 1);
    showToast('added');
    return true;
  };

  const addLive = (p: ShopProductDetailView, options: Readonly<Record<string, string>>, quantity: number, choice: ShopPickupOption | undefined): boolean => {
    const pickup = pickupChoiceOf(choice);
    if (!pickup) {
      setCartError('수령 방식을 확인할 수 없습니다. 상품 상세에서 다시 시도해 주세요.');
      return false;
    }
    // 현장 수령은 주문에 pickupSlotId가 꼭 필요하다. 시간대가 없는 상품은 담아도 주문할 수 없다
    if (pickup.fulfillment === 'PICKUP' && !pickup.pickupSlotId) {
      setCartError('수령 시간대가 없어 주문할 수 없습니다. 상품 상세에서 확인해 주세요.');
      return false;
    }
    const change = addToShopCart(shopCartInputOf(productToCartProduct(p), options, quantity, pickup));
    switch (change.result) {
      case 'added':
        setCartNotice(null);
        setCartError(null);
        showToast('added');
        return true;
      case 'separate':
        setCartNotice('판매자·수령 방식이 달라 장바구니에서 따로 결제합니다');
        setCartError(null);
        showToast('added');
        return true;
      case 'limit':
        showToast('limit', change.max ?? (p.perAccountLimit ?? 99));
        return false;
      case 'soldout':
        showToast('soldout');
        return false;
      default:
        setCartError('지금은 담을 수 없습니다. 상품 정보를 다시 확인해 주세요.');
        return false;
    }
  };

  const addFromCard = async (p: ProductView) => {
    setCartError(null);
    setCartNotice(null);
    if (p.ticketOnly && !ownsEventOf(p)) {
      showToast('ticket');
      return;
    }
    if (p.soldOut || p.saleStatus === 'SOLD_OUT') {
      showToast('soldout');
      return;
    }
    if (p.saleStatus === 'ENDED') {
      setCartError('판매가 끝난 상품입니다.');
      return;
    }
    if (p.saleStatus === 'UPCOMING') {
      setCartError('판매가 아직 시작되지 않았습니다.');
      return;
    }
    // 미리보기는 목업 목록으로 그대로 담는다(실제 장바구니를 건드리지 않는다)
    if (!live) {
      if (p.options?.length) setSheet(p);
      else addMock(p, 1);
      return;
    }
    if (pending.current.has(p.id)) return;
    pending.current.add(p.id);
    let full: ShopProductDetailView | undefined;
    try {
      full = await fetchShopProduct(p.id);
    } catch {
      setCartError(cartLoadError());
      return;
    } finally {
      pending.current.delete(p.id);
    }
    if (!full) {
      setCartError(cartLoadError());
      return;
    }
    if (full.soldOut || full.saleStatus === 'SOLD_OUT') {
      showToast('soldout');
      return;
    }
    if (full.saleStatus === 'ENDED') {
      setCartError('판매가 끝난 상품입니다.');
      return;
    }
    if (full.saleStatus === 'UPCOMING') {
      setCartError('판매가 아직 시작되지 않았습니다.');
      return;
    }
    if (full.delivery === 'pass') {
      setCartError('티켓 연동 부가 상품은 마이 티켓의 부가 상품에서 구매할 수 있습니다.');
      return;
    }
    const choices = pickupOptionsForCart(full, ownsEventOf(full)).filter((c) => c.value !== 'site');
    if (choices.length === 0) {
      setCartError('수령 시간대가 없어 주문할 수 없습니다. 상품 상세에서 확인해 주세요.');
      return;
    }
    const limit = full.perAccountLimit ?? 99;
    if ((counts[full.id] ?? 0) >= limit) {
      showToast('limit', limit);
      return;
    }
    if (full.options?.length || choices.length > 1) {
      setSheet(full);
      return;
    }
    addLive(full, {}, 1, choices[0]);
  };

  return (
    <>
      <div className="row between items-start gap-2 md:items-end md:gap-4">
        <div className="col" style={{ gap: 4 }}>
          {/* 안내는 제목 옆 아이콘에 올리거나 초점을 두면 보인다(소유자 결정 2026-12-14). 말풍선은 제목 줄을 기준으로 놓아 좁은 화면에서도 잘리지 않는다 */}
          <div className="relative row items-center gap-1">
            <h1 className="t-xl md:text-[32px] md:leading-[42px] md:tracking-[-0.01em]">굿즈 스토어</h1>
            <button className="peer icon-btn icon-btn-sm" type="button" aria-label="굿즈 구매 안내" aria-describedby="goods-info">
              <i className="ic ic-info" aria-hidden="true" />
            </button>
            <div
              id="goods-info"
              role="tooltip"
              className="pointer-events-none invisible absolute top-full left-0 z-20 w-[min(380px,calc(100vw-32px))] translate-y-1 rounded-(--r-lg) bg-(--inverse) p-4 text-(--on-inverse) opacity-0 shadow-(--shadow-lg) transition-all duration-200 ease-enter peer-hover:visible peer-hover:translate-y-2 peer-hover:opacity-100 peer-focus:visible peer-focus:translate-y-2 peer-focus:opacity-100"
            >
              <p className="t-sm fw-b">티켓이 없어도 구매할 수 있습니다</p>
              <p className="t-sm mt-1">
                티켓이 있으면 현장 수령 때 티켓 소지자 전용 수령 시간대를 고를 수 있습니다. 티켓 보유자 전용 상품은 티켓이 있어야 구매할 수 있습니다.
              </p>
            </div>
          </div>
          <p className="t-sm muted lg:text-base lg:leading-[22px]">공식 굿즈와 티켓 연동 부가 상품</p>
        </div>
        <Link className="icon-btn icon-btn-outline md:hidden" href={CART_HREF} aria-label={cartLabel}>
          <i className="ic ic-cart" aria-hidden="true" />
          <span className="count-dot" aria-hidden="true">
            {lineCount}
          </span>
        </Link>
        <Link className="btn btn-outline hidden md:inline-flex lg:hidden" href={CART_HREF}>
          <i className="ic ic-cart" aria-hidden="true" />
          장바구니
          <span className="badge badge-primary">
            {lineCount}
          </span>
          {/* 이름은 보이는 글(장바구니·수)에서 나온다(WCAG 2.5.3) */}
          <span className="sr-only">, 담은 상품 {lineCount}개</span>
        </Link>
        <button className="btn btn-outline hidden lg:inline-flex" type="button" aria-haspopup="dialog" aria-expanded={drawer} onClick={() => setDrawer(true)}>
          <i className="ic ic-cart" aria-hidden="true" />
          장바구니
          <span className="badge badge-primary">
            {lineCount}
          </span>
          {/* 이름은 보이는 글(장바구니·수)에서 나온다(WCAG 2.5.3) */}
          <span className="sr-only">, 담은 상품 {lineCount}개</span>
        </button>
      </div>

      <div className="row wrap" style={{ gap: 8 }} role="group" aria-label="상품 종류">
        {filters.map((c) => (
          <button
            key={c.key}
            className={c.key === filter ? 'chip is-selected' : 'chip'}
            type="button"
            aria-pressed={c.key === filter}
            aria-controls="h-goods"
            onClick={() => onFilter(c.key)}
          >
            {c.label}
          </button>
        ))}
      </div>

      <section className="col gap-3.5 pt-1 md:gap-4 md:pt-2 lg:pt-0" aria-labelledby="h-goods" aria-busy={phase === 'loading' || phase === 'appending'}>
        <h2 className="sr-only" id="h-goods">
          상품 목록
        </h2>
        {phase === 'loading' ? (
          <ShopGridSkeleton />
        ) : failure && shown.length === 0 ? (
          <ShopLoadError offline={failure.offline} traceId={failure.traceId} onRetry={retry} />
        ) : (
          <>
            {failure ? <InlineError offline={failure.offline} traceId={failure.traceId} onRetry={retry} /> : null}
            {cartNotice ? (
              <div className="banner banner-info" role="status">
                <i className="ic ic-info" aria-hidden="true" />
                <div className="banner-body">{cartNotice}</div>
              </div>
            ) : null}
            {cartError ? (
              <p className="t-sm" role="alert">
                {cartError}
              </p>
            ) : null}
            {shown.length === 0 ? <EmptyShop /> : <ProductGrid products={shown} onCart={(p) => void addFromCard(p)} />}
            {page.nextCursor && !failure ? (
              <div className="center pt-2">
                <button className="btn btn-outline" type="button" onClick={onMore} disabled={phase === 'appending'}>
                  {phase === 'appending' ? '불러오는 중…' : '더 보기'}
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <OptionSheet
        product={sheet}
        pickupOptions={sheetChoices}
        {...(sheetRemaining !== undefined ? { remaining: sheetRemaining } : {})}
        onClose={() => setSheet(null)}
        onLimit={(n) => showToast('limit', n)}
        onAdd={(p, options, qty, choice) => {
          if (live) {
            if (addLive(p as ShopProductDetailView, options, qty, choice)) setSheet(null);
          } else if (addMock(p, qty)) {
            setSheet(null);
          }
        }}
      />
      {live ? (
        <ShopCartDrawer open={drawer} onClose={() => setDrawer(false)} />
      ) : (
        <CartDrawer open={drawer} onClose={() => setDrawer(false)} groups={previewGroups} />
      )}
      {toastNode}
    </>
  );
}

/** 카드의 상세(옵션)를 못 읽었을 때의 안내. 연결이 끊긴 경우와 그 밖의 실패를 가른다 */
function cartLoadError(): string {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return offline ? '인터넷 연결이 없습니다. 연결을 확인한 뒤 다시 시도해 주세요.' : '상품 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
}

/** 상품 목록 뼈대(첫 쪽을 다시 읽는 동안, 미리보기의 '로딩' 상태) */
export function ShopGridSkeleton() {
  return (
    <SkeletonGroup label="상품 목록을 불러오는 중">
      <ul className="grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-3 md:gap-x-4 md:gap-y-7 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-8" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => (
          <li key={i} className="col gap-2.5">
            <Skeleton style={{ aspectRatio: 1, width: '100%' }} radius="var(--r-lg)" />
            <Skeleton variant="text" width="80%" />
            <Skeleton variant="title" width="50%" />
            <Skeleton variant="text" width="65%" />
          </li>
        ))}
      </ul>
    </SkeletonGroup>
  );
}

/** 판매 중인 상품이 없을 때(d5 §5.15 '로딩·빈 화면') */
export function EmptyShop() {
  return (
    <div className="card-flat state px-5 py-12 md:px-6 md:py-16 lg:py-20">
      <span className="state-icon">
        <i className="ic ic-bag" aria-hidden="true" />
      </span>
      <h2 className="t-lg">판매 중인 상품이 없습니다</h2>
    </div>
  );
}

/**
 * 첫 쪽을 못 읽었을 때(5xx·연결 실패). 서버 title·detail은 쓰지 않고 문의 번호만 싣는다.
 * onRetry가 없으면(서버가 첫 쪽을 못 읽은 화면) 페이지를 다시 불러온다.
 */
export function ShopLoadError({ offline = false, traceId, onRetry }: { offline?: boolean; traceId?: string; onRetry?: () => void }) {
  return (
    <div className="card state col" role="alert" style={{ gap: 12 }}>
      <span className={cx('state-icon', offline ? '' : 'is-danger')}>
        <i className={cx('ic', offline ? 'ic-wifi-off' : 'ic-alert-circle')} aria-hidden="true" />
      </span>
      <h2 className="t-lg">{offline ? '인터넷 연결이 없습니다' : '상품을 불러오지 못했습니다'}</h2>
      <p className="t-sm muted">
        {offline ? '연결을 확인한 뒤 다시 시도해 주세요.' : '잠시 뒤 다시 시도해 주세요. 계속되면 고객센터에 문의해 주세요.'}
      </p>
      {traceId ? <p className="t-xs muted">문의 번호 {traceId}</p> : null}
      <button className="btn btn-outline" type="button" onClick={() => (onRetry ? onRetry() : window.location.reload())}>
        <i className="ic ic-refresh" aria-hidden="true" />
        다시 시도
      </button>
    </div>
  );
}

/** [더 보기]·유형 바꾸기가 실패했을 때(이미 그린 상품은 그대로 둔다) */
function InlineError({ offline, traceId, onRetry }: { offline: boolean; traceId?: string; onRetry: () => void }) {
  return (
    <div className="banner banner-warning" role="alert">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">{offline ? '인터넷 연결이 없습니다' : '상품을 더 불러오지 못했습니다'}</span>
        {offline ? '연결을 확인한 뒤 다시 시도해 주세요.' : '잠시 뒤 다시 시도해 주세요.'}
        {traceId ? <span className="t-xs muted"> 문의 번호 {traceId}</span> : null}
        <div>
          <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
            <i className="ic ic-refresh" aria-hidden="true" />
            다시 시도
          </button>
        </div>
      </div>
    </div>
  );
}
