// SCR-015 굿즈 주문·결제(/shop/checkout, d5 §5.15 '주문서'). 실제 화면은 로컬 장바구니로 주문하고,
// `?state=`가 있으면 목업 미리보기(ShopCheckoutPreview)를 그대로 보인다. 결제 결과는 /shop/checkout/return이 이어받는다.
import Link from 'next/link';
import { resolvePreviewTheme } from '@peaket/ds/Preview';
import { SCR015_CHECKOUT_STATES } from '@/shared/config/screens.booking';
import type { PageProps } from '@/shared/lib/page-props';
import { AppShell } from '@/widgets/app-shell';
import { checkoutPreviewStateOf, groupParamOf, pickedParamOf } from '../model/preview';
import { ShopCheckoutLive } from './ShopCheckoutLive';
import { ShopCheckoutPreview } from './ShopCheckoutPreview';

export async function ShopCheckoutPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const dark = resolvePreviewTheme(sp) === 'dark';
  const preview = checkoutPreviewStateOf(sp, SCR015_CHECKOUT_STATES);
  if (preview) return <ShopCheckoutPreview state={preview} dark={dark} />;
  const groupId = groupParamOf(sp);
  const pickedOnly = pickedParamOf(sp);
  return (
    <AppShell dark={dark} current="shop">
      <main className="page-main" id="main" tabIndex={-1}>
        <div className="mx-auto col w-full max-w-[1040px] gap-6 px-4 pt-3 pb-8 md:px-6 md:pt-6 md:pb-12 lg:px-8 lg:pb-16">
          <Link className="row t-sm muted" href="/shop" style={{ gap: 2, alignSelf: 'flex-start' }}>
            <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
            굿즈 스토어
          </Link>
          <h1 className="t-xl lg:text-[32px] lg:leading-[42px] lg:tracking-[-0.01em]">주문서</h1>
          <ShopCheckoutLive {...(groupId ? { groupId } : {})} pickedOnly={pickedOnly} />
        </div>
      </main>
    </AppShell>
  );
}
