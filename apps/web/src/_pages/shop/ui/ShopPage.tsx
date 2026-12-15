// SCR-015 굿즈 스토어 목록(/shop, d5 §5.15, docs/frontend.md §2.5 '/shop' 행).
// 실제 경로: 서버가 계약 listShopProducts로 첫 쪽을 읽고(api/load-shop.ts, 300초 ISR), 유형 칩·커서 [더 보기]는
// 클라이언트가 실제 쿼리(type·cursor)로 잇는다(ShopCatalog). 5xx는 문의 번호와 [다시 시도]를 보인다.
// ?state= 보드(SCR-015 카탈로그·옵션·토스트·빈 화면·로딩)는 ShopPreview가 목업으로 그대로 그린다.
import { resolvePreviewTheme } from '@peaket/ds/Preview';
import { SHOP_TYPE_FILTERS } from '@/entities/product';
import { TICKETS } from '@/entities/ticket';
import { SCR015_SHOP_STATES } from '@/shared/config/screens.booking';
import type { PageProps } from '@/shared/lib/page-props';
import { AppShell } from '@/widgets/app-shell';
import { loadShopProducts } from '../api/load-shop';
import { previewStateOf } from '../model/catalog';
import { ShopLoadError } from './ShopCatalog';
import { ShopCatalogLive } from './ShopCatalogLive';

/** 미리보기 보드에서 티켓을 가진 것으로 보는 상태(취소 접수·공연 취소·지난 공연은 뺀다) */
const GONE = new Set(['취소 접수', '공연 취소됨', '지난 공연']);
const OWNED = TICKETS.filter((t) => !GONE.has(t.status)).map((t) => t.performanceId);

const WRAP = 'mx-auto col w-full max-w-[1280px] gap-4 px-4 pt-5 pb-10 md:px-6 md:pt-6 md:pb-12 lg:gap-6 lg:px-8 lg:pt-8 lg:pb-16';

function TitleBlock() {
  return (
    <div className="col" style={{ gap: 4 }}>
      <h1 className="t-xl md:text-[32px] md:leading-[42px] md:tracking-[-0.01em]">굿즈 스토어</h1>
      <p className="t-sm muted lg:text-base lg:leading-[22px]">공식 굿즈와 티켓 연동 부가 상품</p>
    </div>
  );
}

export async function ShopPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const dark = resolvePreviewTheme(sp) === 'dark';
  // ?state=가 있으면 미리보기 보드다(없으면 실제 화면). 목업 보드는 실제 경로의 첫 묶음에서 늦게 싣는다
  const preview = previewStateOf(sp, SCR015_SHOP_STATES);
  if (preview) {
    const { ShopPreview } = await import('./ShopPreview');
    return <ShopPreview state={preview} dark={dark} ownedPerformanceIds={OWNED} />;
  }

  const loaded = await loadShopProducts();
  return (
    <AppShell dark={dark} current="shop">
      <main className="page-main" id="main" tabIndex={-1}>
        <div className={WRAP}>
          {loaded.kind === 'error' ? (
            <>
              <TitleBlock />
              <ShopLoadError traceId={loaded.traceId} />
            </>
          ) : (
            <ShopCatalogLive initial={loaded.page} filters={SHOP_TYPE_FILTERS} />
          )}
        </div>
      </main>
    </AppShell>
  );
}
