'use client';
// SCR-015 장바구니의 실제 화면(/shop/cart, d5 §5.15). 로컬 장바구니(entities/product/browser)를 읽어
// 판매자·수령 방식별 묶음, 수량 바꾸기·빼기, 서버 가격 기준 합계를 보인다. 서버 장바구니 API는 없다.
// 한 주문은 한 판매자·한 수령 방식이라 묶음마다 따로 결제한다. 수령 시간대·배송지는 주문서에서 고른다.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ErrorState } from '@peaket/ds/ErrorState';
import { QuantityStepper } from '@/entities/cart';
import { refreshFanSession, useFanSession } from '@/entities/me';
import { isShopCartOf, useShopCart, removeFromShopCart, setShopCartQuantity, shopCartGroupProblems, shopCartGroupTotal, shopCartGroups, shopCartLineMeta, shopCartLineProblem, shopCartSubtotal, updateShopCartLines, writeShopCheckoutSelection } from '@/entities/product/browser';
import { CartThumbnail, productHref, won } from '@/entities/product';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import { fetchCartProduct } from '../api/product';
import { refreshShopCartLines } from '../model/refresh';

const GROUP_CARD = 'card-flat col gap-4 px-4 py-4 md:px-5 md:py-5';

export function ShopCartLive() {
  const lines = useShopCart();
  const session = useFanSession();
  const groups = shopCartGroups(lines);
  const [notice, setNotice] = useState<{ text: string; tone: 'danger' | 'warning' } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [unselected, setUnselected] = useState<Set<string>>(() => new Set());
  const didRefresh = useRef(false);

  useEffect(() => {
    setUnselected((prev) => {
      const ids = new Set(lines.map((l) => l.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [lines]);

  // 장바구니를 열 때 한 번 서버 가격·재고·수령 시간대를 다시 읽는다(결제 금액의 최종 판단은 주문 API가 한다)
  useEffect(() => {
    if (didRefresh.current || lines.length === 0) return;
    didRefresh.current = true;
    let live = true;
    setRefreshing(true);
    void refreshShopCartLines(lines, fetchCartProduct)
      .then((r) => {
        if (!live) return;
        if (r.changed) updateShopCartLines(r.lines);
        if (r.failed.length > 0) setNotice({ text: '일부 상품의 최신 가격을 확인하지 못했습니다. 저장한 가격으로 보여 드립니다', tone: 'warning' });
      })
      .catch(() => {
        if (live) setNotice({ text: '상품 정보를 다시 읽지 못했습니다. 저장한 가격으로 보여 드립니다', tone: 'warning' });
      })
      .finally(() => {
        if (live) setRefreshing(false);
      });
    return () => {
      live = false;
    };
  }, [lines]);

  const selectedIds = new Set(lines.filter((l) => !unselected.has(l.id)).map((l) => l.id));
  const toggleLine = (id: string, checked: boolean) =>
    setUnselected((prev) => {
      const next = new Set(prev);
      if (checked) next.delete(id);
      else next.add(id);
      return next;
    });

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

  return (
    <div className="col gap-5">
      <div className="col" style={{ gap: 4 }}>
        <h2 className="text-[18px] leading-6 font-bold md:text-xl md:leading-[27px]">담은 상품 {lines.length}개</h2>
        <p className="hint">판매자·수령 방식별로 따로 결제합니다. 택배 상품의 배송지는 주문서에서 입력합니다</p>
      </div>

      {notice ? (
        <div className={`banner banner-${notice.tone}`} role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}

      {groups.map((g, gi) => {
        const picked = g.lines.filter((l) => selectedIds.has(l.id));
        const selectedGroup = { ...g, lines: picked, shippingFee: g.kind === 'ship' && picked.length > 0 ? Math.max(0, ...picked.map((l) => l.shippingFee ?? 0)) : 0 };
        const problems = shopCartGroupProblems(selectedGroup);
        return (
          <section className={GROUP_CARD} key={g.id} aria-labelledby={`cart-h-${gi}`}>
            <div className="col" style={{ gap: 2 }}>
              <h2 className="t-md fw-b" id={`cart-h-${gi}`}>
                {g.title}
              </h2>
              <span className="t-xs muted">판매자 {g.sellerName}</span>
            </div>

            <ul className="col">
              {g.lines.map((l, li) => {
                const problem = shopCartLineProblem(l);
                const checked = selectedIds.has(l.id);
                return (
                  <li className="li" style={{ alignItems: 'flex-start' }} key={l.id}>
                    <input
                      className="cb"
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => toggleLine(l.id, e.target.checked)}
                      aria-label={`${l.title} 선택`}
                      style={{ marginTop: 20 }}
                    />
                    <Link
                      className="shrink-0"
                      href={productHref(l.productId)}
                      aria-label={`${l.title} 상세 보기`}
                      style={{ display: 'block', flex: 'none' }}
                    >
                      <CartThumbnail
                        title={l.title}
                        icon={l.icon}
                        {...(l.imageUrl ? { imageUrl: l.imageUrl } : {})}
                        {...(l.imageAlt ? { imageAlt: l.imageAlt } : {})}
                      />
                    </Link>
                    <span className="col grow" style={{ gap: 8 }}>
                      <Link className="col" href={productHref(l.productId)} style={{ gap: 2, color: 'inherit' }}>
                        <span className="t-sm fw-b">{l.title}</span>
                        <span className="li-sub">{shopCartLineMeta(l, false)}</span>
                        <span className="t-sm fw-b num">{won(l.unitPrice * l.quantity)}</span>
                      </Link>
                      {problem ? (
                        <span className="t-xs" style={{ color: 'var(--danger)' }} role="status">
                          {problem}
                        </span>
                      ) : null}
                      <QuantityStepper
                        label={`${l.title} 수량`}
                        value={l.quantity}
                        max={l.maxQuantity}
                        describedBy={`cart-q-${gi}-${li}`}
                        onChange={(q) => setShopCartQuantity(l.id, q)}
                        onLimit={() => setNotice({ text: `계정당 ${l.maxQuantity}개까지 살 수 있습니다`, tone: 'warning' })}
                      />
                      <span className="sr-only" id={`cart-q-${gi}-${li}`}>
                        계정당 최대 {l.maxQuantity}개
                      </span>
                    </span>
                    <button
                      className="icon-btn icon-btn-sm"
                      type="button"
                      aria-label={`${l.title} 장바구니에서 빼기`}
                      onClick={() => {
                        removeFromShopCart(l.id);
                        setNotice(null);
                      }}
                    >
                      <i className="ic ic-close" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>

            <dl className="kv" aria-label={`${g.title} 합계`}>
              <dt>상품 금액</dt>
              <dd>{won(shopCartSubtotal(selectedGroup))}</dd>
              {g.kind === 'ship' ? (
                <>
                  <dt>배송비</dt>
                  <dd>{won(selectedGroup.shippingFee)}</dd>
                </>
              ) : null}
              <dt className="kv-total">결제 예정 금액</dt>
              <dd className="kv-total">{won(shopCartGroupTotal(selectedGroup))}</dd>
            </dl>

            {problems.length > 0 ? (
              <div className="banner banner-warning" role="alert">
                <i className="ic ic-alert-circle" aria-hidden="true" />
                <div className="banner-body">
                  <span className="banner-title">선택한 상품은 지금 주문할 수 없습니다</span>
                  {problems.join(' · ')}
                </div>
              </div>
            ) : null}
          </section>
        );
      })}

      <p className="hint">{refreshing ? '최신 가격을 확인하고 있습니다' : '가격은 서버가 계산하며, 결제 금액은 결제창에서 다시 확인합니다.'}</p>
      {selectedIds.size === 0 ? (
        <>
          <button className="btn btn-primary btn-lg btn-block" type="button" disabled aria-describedby="cart-pick-why">
            주문서로 가기
          </button>
          <p className="hint" id="cart-pick-why" role="status">
            주문할 상품을 하나 이상 선택해 주세요
          </p>
        </>
      ) : (
        <Link
          className="btn btn-primary btn-lg btn-block"
          href="/shop/checkout?picked=1"
          onClick={() => writeShopCheckoutSelection(lines.filter((l) => selectedIds.has(l.id)).map((l) => l.id))}
        >
          주문서로 가기
        </Link>
      )}
    </div>
  );
}
