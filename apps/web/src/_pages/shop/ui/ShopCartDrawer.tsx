'use client';
// 데스크톱 장바구니 오른쪽 드로어의 실제 화면(d5 §5.15 'lg: 장바구니는 오른쪽 드로어다').
// 공용 로컬 장바구니(entities/product/cart)를 읽어 수량·빼기가 바로 저장되고, 아래 배지/카운트도 함께 바뀐다.
// 키보드 동작(열리면 안으로 초점, Tab 가두기, Esc·바깥 누르기로 닫기, 닫히면 연 버튼으로 초점 되돌리기, 바탕 스크롤 막기)은 공용 드로어와 같다.
import { lockScroll } from '@peaket/ds/scroll-lock';
import Link from 'next/link';
import { useEffect, useId, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { useExitGhost } from '@peaket/ds/exit-ghost';
import { ModalLayer } from '@peaket/ds/modal-layer';
import { QuantityStepper } from '@/entities/cart';
import { won } from '@/entities/product';
import { removeFromShopCart, setShopCartQuantity, shopCartGroupTotal, shopCartGroups, shopCartLineMeta, shopCartSubtotal, useShopCart } from '@/entities/product/browser';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface ShopCartDrawerProps {
  open: boolean;
  onClose: () => void;
  checkoutHref?: string;
}

export function ShopCartDrawer({ open, onClose, checkoutHref = '/shop/checkout' }: ShopCartDrawerProps) {
  const lines = useShopCart();
  const groups = shopCartGroups(lines);
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  useExitGhost(scrimRef, open);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const unlock = lockScroll();
    return () => {
      unlock();
      if (trigger && document.contains(trigger)) trigger.focus();
    };
  }, [open]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeRef.current();
      return;
    }
    if (e.key !== 'Tab' || !panelRef.current) return;
    const list = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
    if (list.length === 0) return;
    const first = list[0]!;
    const last = list[list.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  const onScrimDown = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) closeRef.current();
  };

  return (
    <ModalLayer>
      <div ref={scrimRef} className="scrim right" style={{ position: 'fixed', justifyContent: 'flex-end', alignItems: 'stretch' }} onMouseDown={onScrimDown}>
        <div
          ref={panelRef}
          className="dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          style={{ maxWidth: 420, overflowY: 'auto' }}
          onKeyDown={onKeyDown}
        >
          <div className="row between">
            <h2 className="dialog-title" id={titleId}>
              장바구니
            </h2>
            <button className="icon-btn" type="button" aria-label="장바구니 닫기" onClick={() => closeRef.current()}>
              <i className="ic ic-close" aria-hidden="true" />
            </button>
          </div>
  
          {groups.length === 0 ? (
            <div className="card-flat state" style={{ padding: '32px 16px' }} role="status">
              <span className="state-icon">
                <i className="ic ic-cart" aria-hidden="true" />
              </span>
              <p className="t-md fw-b">장바구니가 비어 있습니다</p>
              <Link className="link-more" href="/shop">
                굿즈 스토어 둘러보기
                <i className="ic ic-chevron-right" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <div className="col" style={{ gap: 16 }}>
              <p className="hint">판매자·수령 방식별로 따로 결제합니다</p>
              {groups.map((g, gi) => (
                <section className="col" style={{ gap: 8 }} key={g.id} aria-labelledby={`drawer-h-${gi}`}>
                  <div className="col" style={{ gap: 2 }}>
                    <h3 className="t-sm fw-b" id={`drawer-h-${gi}`}>
                      {g.title}
                    </h3>
                    <span className="t-xs muted">판매자 {g.sellerName}</span>
                  </div>
                  <ul className="col">
                    {g.lines.map((l, li) => (
                      <li className="li" style={{ alignItems: 'flex-start' }} key={l.id}>
                        <span className="card-flat center muted" style={{ width: 56, height: 56, flex: 'none' }} aria-hidden="true">
                          <i className={`ic ic-${l.icon} ic-24`} />
                        </span>
                        <span className="col grow" style={{ gap: 8 }}>
                          <span className="col" style={{ gap: 2 }}>
                            <span className="t-sm fw-b">{l.title}</span>
                            <span className="li-sub">{shopCartLineMeta(l, false)}</span>
                            <span className="t-sm fw-b num">{won(l.unitPrice * l.quantity)}</span>
                          </span>
                          <QuantityStepper
                            label={`${l.title} 수량`}
                            value={l.quantity}
                            max={l.maxQuantity}
                            describedBy={`drawer-q-${gi}-${li}`}
                            onChange={(q) => setShopCartQuantity(l.id, q)}
                          />
                          <span className="sr-only" id={`drawer-q-${gi}-${li}`}>
                            계정당 최대 {l.maxQuantity}개
                          </span>
                        </span>
                        <button className="icon-btn icon-btn-sm" type="button" aria-label={`${l.title} 장바구니에서 빼기`} onClick={() => removeFromShopCart(l.id)}>
                          <i className="ic ic-close" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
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
                </section>
              ))}
              <Link className="btn btn-primary btn-lg btn-block" href={checkoutHref}>
                주문서로 가기
              </Link>
            </div>
          )}
        </div>
      </div>
    </ModalLayer>
  );
}
