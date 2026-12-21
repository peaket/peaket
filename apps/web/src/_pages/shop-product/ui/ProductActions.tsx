'use client';
// 상품 상세의 [ 장바구니 담기 ] [[ 바로 구매 ]](카드가 아니라 글자 버튼 그대로, ADR-0066).
// 고른 옵션·수량·수령 방식은 ProductPurchaseProvider가 들고 있어 두 버튼이 같은 값을 쓴다.
// 휴대폰·태블릿은 화면 아래 고정 띠(.bottom-bar), 데스크톱(lg)은 고르기 칸 아래 한 줄. 두 곳에 따로 그리고 각자 토스트를 가진다
// (보이지 않는 쪽은 display:none이라 그 토스트도 보이지 않는다).
// 살 수 없을 때(티켓 미소지·품절 등)는 aria-disabled + 이유 글(배너·배지) id로 잇는다.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@peaket/ds/Button';
import { useShopToast, type ShopToastKind } from '@/entities/cart';
import { fanSessionNow, refreshFanSession, useFanSession } from '@/entities/me';
import { useStickyInset } from '@/shared/lib/sticky-inset';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { useProductPurchase, type ProductAddResult } from './ProductPurchase';

export interface ProductActionsProps {
  /** 'bar': 아래 고정 띠(lg 미만) · 'inline': 데스크톱 한 줄 */
  placement: 'bar' | 'inline';
  /** 살 수 없는 이유 글의 id(있으면 두 버튼을 aria-disabled로) */
  blockedReasonId?: string;
  checkoutHref?: string;
  initialToast?: { kind: ShopToastKind } | null;
}

export function ProductActions({ placement, blockedReasonId, checkoutHref = '/shop/checkout', initialToast = null }: ProductActionsProps) {
  const { product, preview, add } = useProductPurchase();
  const router = useRouter();
  const session = useFanSession({ enabled: !preview });
  const [toastNode, showToast] = useShopToast(initialToast);
  const [notice, setNotice] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState(false);
  // 띠의 실제 높이를 아래 스크롤 여백으로(docs/frontend.md §5.11 '초점이 가려지지 않게', BAT-171 R171-2). 데스크톱 한 줄(inline)에서는 달지 않는다
  const barRef = useStickyInset('bottom');

  const showResult = (r: ProductAddResult) => {
    switch (r.kind) {
      case 'added':
        setNotice(null);
        showToast('added');
        return;
      case 'separate':
        showToast('added');
        setNotice('판매자·수령 방식이 달라 장바구니에서 따로 결제합니다');
        return;
      case 'limit':
        setNotice(null);
        showToast('limit', r.max);
        return;
      case 'soldout':
        setNotice(null);
        showToast('soldout');
        return;
      case 'options':
        setNotice('옵션을 모두 골라 주세요');
        return;
      default:
        setNotice('지금은 담을 수 없습니다. 상품 정보를 다시 확인해 주세요');
    }
  };

  const onAdd = () => {
    setNotice(null);
    showResult(add());
  };

  const onBuy = async () => {
    if (preview || checkingSession) return;
    setNotice(null);
    // 세션 확인이 아직 끝나지 않았으면 결과를 기다린 뒤 같은 동작을 이어 간다(사용자가 다시 누르게 하지 않는다)
    if (session.status === 'loading') {
      setCheckingSession(true);
      try {
        await refreshFanSession();
      } finally {
        setCheckingSession(false);
      }
      if (fanSessionNow().status === 'loading') return;
    }
    const current = fanSessionNow();
    if (current.status === 'unknown') {
      setNotice('로그인 상태를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
      return;
    }
    if (current.status !== 'member') {
      router.push(loginHrefAfterRefresh(`/shop/${encodeURIComponent(product.id)}`));
      return;
    }
    const r = add();
    if (r.kind === 'added' || r.kind === 'separate') {
      router.push(checkoutHref);
      return;
    }
    showResult(r);
  };

  const buttons = (
    <>
      <Button variant="secondary" size="lg" className="grow" disabledReasonId={blockedReasonId} onClick={onAdd}>
        장바구니 담기
      </Button>
      {blockedReasonId ? (
        <Button size="lg" className="grow" disabledReasonId={blockedReasonId}>
          바로 구매
        </Button>
      ) : preview ? (
        <Link className="btn btn-primary btn-lg grow" href={checkoutHref}>
          바로 구매
        </Link>
      ) : (
        <Button size="lg" className="grow" loading={checkingSession} onClick={() => void onBuy()}>
          바로 구매
        </Button>
      )}
    </>
  );

  const content = (
    <div className="col w-full" style={{ gap: 8 }}>
      {notice ? (
        <p className="t-sm" role="alert">
          {notice}
        </p>
      ) : null}
      <div className="row" style={{ gap: 8 }}>
        {buttons}
      </div>
      {toastNode}
    </div>
  );

  return placement === 'bar' ? (
    <div ref={barRef} className="bottom-bar sticky bottom-0 z-10 short-screen:static md:px-6 lg:hidden">
      {content}
    </div>
  ) : (
    <div className="hidden lg:block">{content}</div>
  );
}
