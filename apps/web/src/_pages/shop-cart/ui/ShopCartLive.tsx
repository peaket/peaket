'use client';
// SCR-015 장바구니의 실제 화면(/shop/cart, d5 §5.15). 로컬 장바구니(entities/product/browser)를 읽어
// 판매자·수령 방식별 묶음, 수량 바꾸기·빼기, 서버 가격 기준 합계를 보인다. 서버 장바구니 API는 없다.
// 한 주문은 한 판매자·한 수령 방식이라 묶음마다 따로 결제한다. 수령 시간대·배송지는 주문서에서 고른다.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { QuantityStepper } from '@/entities/cart';
import { useShopCart, removeFromShopCart, setShopCartQuantity, shopCartGroupProblems, shopCartGroupTotal, shopCartGroups, shopCartLineMeta, shopCartLineProblem, shopCartSubtotal, updateShopCartLines } from '@/entities/product/browser';
import { won } from '@/entities/product';
import { fetchCartProduct } from '../api/product';
import { refreshShopCartLines } from '../model/refresh';

const GROUP_CARD = 'card-flat col gap-4 px-4 py-4 md:px-5 md:py-5';

export function ShopCartLive() {
  const lines = useShopCart();
  const groups = shopCartGroups(lines);
  const [notice, setNotice] = useState<{ text: string; tone: 'danger' | 'warning' } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const didRefresh = useRef(false);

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
        const problems = shopCartGroupProblems(g);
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
                return (
                  <li className="li" style={{ alignItems: 'flex-start' }} key={l.id}>
                    <span className="card-flat center muted" style={{ width: 64, height: 64, flex: 'none' }} aria-hidden="true">
                      <i className={`ic ic-${l.icon} ic-24`} />
                    </span>
                    <span className="col grow" style={{ gap: 8 }}>
                      <span className="col" style={{ gap: 2 }}>
                        <span className="t-sm fw-b">{l.title}</span>
                        <span className="li-sub">{shopCartLineMeta(l, false)}</span>
                        <span className="t-sm fw-b num">{won(l.unitPrice * l.quantity)}</span>
                        {problem ? (
                          <span className="t-xs" style={{ color: 'var(--danger)' }} role="status">
                            {problem}
                          </span>
                        ) : null}
                      </span>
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
              <dd>{won(shopCartSubtotal(g))}</dd>
              {g.kind === 'ship' ? (
                <>
                  <dt>배송비</dt>
                  <dd>{won(g.shippingFee)}</dd>
                </>
              ) : null}
              <dt className="kv-total">결제 예정 금액</dt>
              <dd className="kv-total">{won(shopCartGroupTotal(g))}</dd>
            </dl>

            {problems.length > 0 ? (
              <div className="banner banner-warning" role="alert">
                <i className="ic ic-alert-circle" aria-hidden="true" />
                <div className="banner-body">
                  <span className="banner-title">이 묶음은 지금 주문할 수 없습니다</span>
                  {problems.join(' · ')}
                </div>
              </div>
            ) : (
              <Link className="btn btn-outline btn-block" href={`/shop/checkout?group=${encodeURIComponent(g.id)}`}>
                이 묶음 주문하기
              </Link>
            )}
          </section>
        );
      })}

      <p className="hint">{refreshing ? '최신 가격을 확인하고 있습니다' : '가격은 서버가 계산하며, 결제 금액은 결제창에서 다시 확인합니다.'}</p>
      <Link className="btn btn-primary btn-lg btn-block" href="/shop/checkout">
        주문서로 가기
      </Link>
    </div>
  );
}
