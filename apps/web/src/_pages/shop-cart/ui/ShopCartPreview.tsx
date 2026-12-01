// SCR-015 장바구니의 ?state= 미리보기 보드(/shop/cart?state=기본|빈 화면, d5 §5.15).
// 실제 화면은 로컬 장바구니를 그리는 ShopCartLive가 맡고, 이 파일은 목업(CART_GROUPS)과 보드 상태만 다룬다.
// 보드에는 장바구니 페이지가 따로 없어 데스크톱 '장바구니 드로어'의 본문을 한 단 640px 페이지에 그대로 옮겼다(추천안).
import Link from 'next/link';
import { CART_GROUPS, CartEmpty, CartGroups } from '@/entities/cart';
import { SCR015_CART_STATES, type Scr015CartState } from '@/shared/config/screens.booking';
import { PreviewSwitcher } from '@/shared/ui/PreviewSwitcher';
import { AppShell } from '@/widgets/app-shell';

export interface ShopCartPreviewProps {
  state: Scr015CartState;
  dark: boolean;
}

export function ShopCartPreview({ state, dark }: ShopCartPreviewProps) {
  return (
    <AppShell dark={dark} current="shop">
      <main className="page-main" id="main" tabIndex={-1}>
        <div className="mx-auto col w-full max-w-[704px] gap-4 px-4 pt-3 pb-10 md:px-8 md:pt-6 md:pb-12 lg:pb-16">
          <Link className="row t-sm muted" href="/shop" style={{ gap: 2, alignSelf: 'flex-start' }}>
            <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
            굿즈 스토어
          </Link>
          <h1 className="t-xl md:text-[32px] md:leading-[42px] md:tracking-[-0.01em]">장바구니</h1>
          {state === '빈 화면' ? <CartEmpty /> : <CartGroups groups={CART_GROUPS} headingLevel={2} />}
        </div>
      </main>
      <PreviewSwitcher path="/shop/cart" states={SCR015_CART_STATES} current={state} keep={{ theme: dark ? 'dark' : undefined }} />
    </AppShell>
  );
}
