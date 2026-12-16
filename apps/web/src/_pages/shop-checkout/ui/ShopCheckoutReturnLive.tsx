'use client';
// 굿즈 결제창 복귀(/shop/checkout/return, openapi createShopOrderPaymentAcceptance).
// 결제사가 준 값을 읽어 바로 지우고 서버에 접수한 뒤, GET /v1/shop/orders/{orderId}/payment-status 폴링으로 결과 화면을 그린다.
// 결제 값이 없으면(새로고침) 주문 ID만으로 결과 확인을 이어 간다.
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppShell } from '@/widgets/app-shell';
import {
  acceptBodyOf,
  parseShopReturn,
  readShopAcceptRecord,
  readShopOrderRecord,
  shopAcceptKey,
  shopAttemptStorageKey,
  shopOrderStorageKey,
  writeShopAcceptRecord,
  type ShopAcceptBody,
} from '../model/payment';
import { shopAcceptOutcome, shopAcceptText } from '../model/problems';
import { removeLinesFromShopCart } from '@/entities/product/browser';
import { ShopResultLive } from './ShopResultLive';

type Phase = 'accepting' | 'polling' | 'cancelled' | 'declined' | 'not-finished' | 'retry' | 'login' | 'expired' | 'soldOut' | 'mismatch' | 'notFound';

const CART = '/shop/cart';
const CHECKOUT = '/shop/checkout';
const LOGIN = `/login?next=${encodeURIComponent(CHECKOUT)}`;

/** 결제를 접수한 주문의 줄을 장바구니에서 지운다. 주문은 주문 내역에서 이어 보고, 장바구니에 남겨 두면 같은 상품을 또 결제하게 된다 */
function clearCartForOrder(orderId: string): void {
  const rec = readShopOrderRecord(sessionStorage, orderId);
  if (!rec) return;
  removeLinesFromShopCart(rec.lineIds);
  sessionStorage.removeItem(shopOrderStorageKey(orderId));
}

function StateCard({ tone, icon, title, lead, extra }: { tone: string; icon: string; title: string; lead?: ReactNode; extra?: ReactNode }) {
  return (
    <section className="card pad-lg col" style={{ gap: 16 }}>
      <div className="col" style={{ gap: 10, alignItems: 'center', textAlign: 'center' }} role="alert">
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

export function ShopCheckoutReturnLive() {
  const [phase, setPhase] = useState<Phase>('accepting');
  const [orderId, setOrderId] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const started = useRef(false);
  const retryRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const values = parseShopReturn(window.location.search);
    const q = new URLSearchParams(window.location.search);
    const order = values.kind === 'success' || values.kind === 'fail' ? values.orderId : (q.get('order') ?? undefined);
    if (!order) {
      setPhase('not-finished');
      return;
    }
    setOrderId(order);
    // 결제 값이 주소창·기록에 남지 않게 바로 지운다(주문 ID만 남긴다)
    window.history.replaceState(null, '', `/shop/checkout/return?order=${encodeURIComponent(order)}`);
    if (values.kind === 'fail') {
      setPhase(values.cancelled ? 'cancelled' : 'declined');
      return;
    }
    if (values.kind === 'none') {
      // 새로고침: 접수 전이면 결제 값을 잃었고, 접수 뒤면 상태 확인을 이어 간다
      setPhase('polling');
      return;
    }

    const run = () => {
      setPhase('accepting');
      setNotice(null);
      const body = values.body;
      void accept(order, body, setPhase, setNotice);
    };
    retryRef.current = run;
    run();
  }, []);

  const body = (
    <div className="w-full px-4 pt-5 pb-10 md:px-6 md:pt-6 md:pb-10 lg:px-8 lg:pt-8 lg:pb-12">
      <div className="col mx-auto w-full max-w-[600px]" style={{ gap: 20 }} aria-live="polite">
        {notice ? (
          <div className="banner banner-warning" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            <div className="banner-body">{notice}</div>
          </div>
        ) : null}
        {phase === 'polling' && orderId ? <ShopResultLive orderId={orderId} /> : null}
        {phase === 'accepting' ? (
          <StateCard
            tone="is-primary"
            icon="ic-clock"
            title="결제 결과를 접수하고 있습니다"
            lead={<p className="t-sm muted">잠시만 기다려 주세요. 창을 닫지 마세요</p>}
            extra={
              <div className="progress indet" role="progressbar" aria-label="결제 결과 접수 중">
                <span />
              </div>
            }
          />
        ) : null}
        {phase === 'cancelled' ? (
          <StateCard
            tone="is-warning"
            icon="ic-alert-circle"
            title="결제를 취소했습니다"
            lead={<p className="t-md">요금은 청구되지 않았습니다. 주문은 결제 전 상태로 남아 있습니다</p>}
            extra={
              <div className="col" style={{ gap: 10 }}>
                <Link className="btn btn-primary btn-lg btn-block" href={CHECKOUT}>
                  다시 결제하기
                </Link>
                <Link className="link-more self-center" href={CART}>
                  장바구니로 가기
                  <i className="ic ic-chevron-right" aria-hidden="true" />
                </Link>
              </div>
            }
          />
        ) : null}
        {phase === 'declined' ? (
          <StateCard
            tone="is-danger"
            icon="ic-x-circle"
            title="결제가 승인되지 않았습니다"
            lead={<p className="t-md">요금은 청구되지 않았습니다. 다른 결제수단으로 다시 시도해 주세요</p>}
            extra={
              <Link className="btn btn-primary btn-lg btn-block" href={CHECKOUT}>
                다시 결제하기
              </Link>
            }
          />
        ) : null}
        {phase === 'not-finished' ? (
          <StateCard
            tone="is-warning"
            icon="ic-alert-circle"
            title="결제 결과를 받지 못했습니다"
            lead={<p className="t-md">주문 내역에서 결제 상태를 확인해 주세요</p>}
            extra={
              <Link className="btn btn-secondary btn-lg btn-block" href="/my/orders">
                주문 내역 보기
              </Link>
            }
          />
        ) : null}
        {phase === 'retry' ? (
          <StateCard
            tone="is-danger"
            icon="ic-alert"
            title="결제 결과를 접수하지 못했습니다"
            extra={
              <button className="btn btn-primary btn-lg btn-block" type="button" onClick={() => retryRef.current?.()}>
                다시 시도
              </button>
            }
          />
        ) : null}
        {phase === 'login' ? (
          <StateCard
            tone="is-warning"
            icon="ic-user"
            title="로그인이 필요합니다"
            lead={<p className="t-md">로그인한 뒤 결제 결과를 확인해 주세요</p>}
            extra={
              <Link className="btn btn-primary btn-lg btn-block" href={LOGIN}>
                로그인하기
              </Link>
            }
          />
        ) : null}
        {phase === 'expired' ? (
          <StateCard
            tone="is-warning"
            icon="ic-clock"
            title="주문 시간이 끝났습니다"
            lead={<p className="t-md">재고 예약 시간이 지나 주문이 취소되었습니다. 요금은 청구되지 않았습니다</p>}
            extra={
              <Link className="btn btn-primary btn-lg btn-block" href={CART}>
                장바구니로 가기
              </Link>
            }
          />
        ) : null}
        {phase === 'soldOut' ? (
          <StateCard
            tone="is-danger"
            icon="ic-x-circle"
            title="결제하는 사이 품절되었습니다"
            lead={<p className="t-md">요금은 청구되지 않았습니다. 장바구니에서 상품을 확인해 주세요</p>}
            extra={
              <Link className="btn btn-primary btn-lg btn-block" href={CART}>
                장바구니로 가기
              </Link>
            }
          />
        ) : null}
        {phase === 'mismatch' ? (
          <StateCard
            tone="is-warning"
            icon="ic-alert-circle"
            title="결제 시도가 바뀌었습니다"
            lead={<p className="t-md">요금은 청구되지 않았습니다. 장바구니에서 다시 결제해 주세요</p>}
            extra={
              <Link className="btn btn-primary btn-lg btn-block" href={CHECKOUT}>
                다시 결제하기
              </Link>
            }
          />
        ) : null}
        {phase === 'notFound' ? (
          <StateCard
            tone="is-warning"
            icon="ic-alert-circle"
            title="주문을 찾지 못했습니다"
            lead={<p className="t-md">주문 내역에서 결제 상태를 확인해 주세요</p>}
            extra={
              <Link className="btn btn-secondary btn-lg btn-block" href="/my/orders">
                주문 내역 보기
              </Link>
            }
          />
        ) : null}
      </div>
    </div>
  );

  return (
    <AppShell current="shop">
      <main className="page-main" id="main" tabIndex={-1}>
        {body}
      </main>
    </AppShell>
  );
}

async function accept(orderId: string, body: ShopAcceptBody, setPhase: (p: Phase) => void, setNotice: (s: string | null) => void): Promise<void> {
  try {
    const api = await import('../api/orders');
    // 접수 멱등 키는 그래서 한 번 만든 뒤 저장해 두고 다시 읽는다. 첫 요청이 응답 없이 끊겨 [다시 시도]를 눌러도 서버가 같은 접수로 본다
    const rec = readShopAcceptRecord(sessionStorage, orderId) ?? shopAcceptKey(() => crypto.randomUUID());
    writeShopAcceptRecord(sessionStorage, orderId, rec);
    const attemptId = sessionStorage.getItem(shopAttemptStorageKey(orderId)) ?? undefined;
    await api.acceptShopPayment(orderId, acceptBodyOf(body, attemptId), rec.key);
    sessionStorage.removeItem(shopAttemptStorageKey(orderId));
    // 접수한 주문의 줄은 장바구니에서 지운다(주문은 주문 내역에서 이어 본다)
    clearCartForOrder(orderId);
    setPhase('polling');
  } catch (e) {
    const api = await import('../api/orders');
    const out = shopAcceptOutcome(api.shopProblemOf(e));
    setNotice(shopAcceptText(out));
    if (out.kind === 'already-accepted') {
      clearCartForOrder(orderId);
      setPhase('polling');
      return;
    }
    if (out.kind === 'expired') return setPhase('expired');
    if (out.kind === 'sold-out') return setPhase('soldOut');
    if (out.kind === 'mismatch' || out.kind === 'input') return setPhase('mismatch');
    if (out.kind === 'not-found') return setPhase('notFound');
    if (out.kind === 'login') return setPhase('login');
    setPhase('retry');
  }
}
