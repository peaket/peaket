// SCR-015 장바구니(/shop/cart, d5 §5.15 경로 표). 휴대폰·태블릿에서 카탈로그의 장바구니 버튼이 오는 페이지다(데스크톱은 오른쪽 드로어).
// 실제 화면은 로컬 장바구니(entities/product/browser)를 그린다. `?state=`가 있으면 목업 미리보기(ShopCartPreview)를 그대로 보인다.
import Link from 'next/link';
import { resolvePreviewTheme } from '@peaket/ds/Preview';
import { SCR015_CART_STATES } from '@/shared/config/screens.booking';
import type { PageProps } from '@/shared/lib/page-props';
import { AppShell } from '@/widgets/app-shell';
import { cartPreviewStateOf } from '../model/preview';
import { ShopCartLive } from './ShopCartLive';
import { ShopCartPreview } from './ShopCartPreview';

export async function ShopCartPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const dark = resolvePreviewTheme(sp) === 'dark';
  const preview = cartPreviewStateOf(sp, SCR015_CART_STATES);
  if (preview) return <ShopCartPreview state={preview} dark={dark} />;

  return (
    <AppShell dark={dark} current="shop">
      <main className="page-main" id="main" tabIndex={-1}>
        <div className="mx-auto col w-full max-w-[704px] gap-4 px-4 pt-3 pb-10 md:px-8 md:pt-6 md:pb-12 lg:pb-16">
          <Link className="row t-sm muted" href="/shop" style={{ gap: 2, alignSelf: 'flex-start' }}>
            <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
            굿즈 스토어
          </Link>
          <h1 className="t-xl md:text-[32px] md:leading-[42px] md:tracking-[-0.01em]">장바구니</h1>
          <ShopCartLive />
        </div>
      </main>
    </AppShell>
  );
}
