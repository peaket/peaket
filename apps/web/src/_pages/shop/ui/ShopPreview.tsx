// SCR-015 굿즈 스토어의 ?state= 미리보기 보드(d5 §5.15, 캔버스 보드 SCR-015-m·t·d의 카탈로그를 한 페이지 반응형으로 합쳤다).
// 실제 /shop 경로는 서버 API로 그린다(ShopPage). 이 파일은 미리보기 목업(PRODUCTS)과 보드 상태만 다룬다.
// 휴대폰: 제목 줄(장바구니 아이콘 링크) → 칩 → 안내 배너 → 2열 카드. 태블릿(md): 3열, 장바구니 글자 버튼 링크.
// 데스크톱(lg): 폭 1280 안 4열, 장바구니 버튼은 오른쪽 드로어를 연다. 셸 바닥글이 통신판매중개자 고지와 구매안전서비스 줄을 싣는다.
// 상태: 보드 state 열거값 그대로(옵션 고르기·장바구니 드로어는 열린 채로, 담음·품절·한도 초과는 토스트를 띄운 채로 그린다).
// '로딩'은 보드에 없고 d5 상태 표 '로딩·빈 화면'에서 더했다(상품 목록 스켈레톤).
import { PRODUCTS, PRODUCT_CATEGORIES } from '@/entities/product';
import { CART_GROUPS } from '@/entities/cart';
import { SCR015_SHOP_STATES, type Scr015ShopState } from '@/shared/config/screens.booking';
import { PreviewSwitcher } from '@/shared/ui/PreviewSwitcher';
import { AppShell } from '@/widgets/app-shell';
import { EmptyShop, ShopCatalog, ShopGridSkeleton, type ShopCatalogProps } from './ShopCatalog';

const WRAP = 'mx-auto col w-full max-w-[1280px] gap-4 px-4 pt-5 pb-10 md:px-6 md:pt-6 md:pb-12 lg:gap-6 lg:px-8 lg:pt-8 lg:pb-16';

export interface ShopPreviewProps {
  state: Scr015ShopState;
  dark: boolean;
  /** 지금 사용자가 티켓을 가진 회차 id(티켓 보유자 전용 상품 판단) */
  ownedPerformanceIds: readonly string[];
}

function previewProps(state: Scr015ShopState): Partial<ShopCatalogProps> {
  switch (state) {
    case '옵션 고르기':
      return { initialSheetProductId: 'gds-lumen-tee' };
    case '장바구니 드로어':
      return { initialDrawer: true };
    case '장바구니에 담음':
      return { initialToast: { kind: 'added' } };
    case '품절':
      return { initialToast: { kind: 'soldout' } };
    case '한도 초과':
      return { initialToast: { kind: 'limit', limit: 2 } };
    default:
      return {};
  }
}

function TitleBlock() {
  return (
    <div className="col" style={{ gap: 4 }}>
      <h1 className="t-xl md:text-[32px] md:leading-[42px] md:tracking-[-0.01em]">굿즈 스토어</h1>
      <p className="t-sm muted lg:text-base lg:leading-[22px]">공식 굿즈와 티켓 연동 부가 상품</p>
    </div>
  );
}

export function ShopPreview({ state, dark, ownedPerformanceIds }: ShopPreviewProps) {
  let body;
  if (state === '빈 화면') {
    body = (
      <>
        <TitleBlock />
        <EmptyShop />
      </>
    );
  } else if (state === '로딩') {
    body = (
      <>
        <TitleBlock />
        <ShopGridSkeleton />
      </>
    );
  } else {
    body = (
      <ShopCatalog
        initial={{ products: PRODUCTS, nextCursor: null }}
        filters={PRODUCT_CATEGORIES}
        ownedPerformanceIds={ownedPerformanceIds}
        previewGroups={CART_GROUPS}
        {...previewProps(state)}
      />
    );
  }

  return (
    <AppShell dark={dark} current="shop">
      <main className="page-main" id="main" tabIndex={-1}>
        <div className={WRAP}>{body}</div>
      </main>
      <PreviewSwitcher path="/shop" states={SCR015_SHOP_STATES} current={state} keep={{ theme: dark ? 'dark' : undefined }} />
    </AppShell>
  );
}
