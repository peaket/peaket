// SCR-015 굿즈 상세(/shop/[productId], d5 §5.15 '상세', docs/frontend.md §2.5 '/shop/[productId]' 행).
// - 목업 상품(gds-…·add-…)이나 ?state= 보드는 ShopProductPreview가 그대로 그린다(미리보기 보드 유지).
// - 실제 상품(UUID)은 서버가 계약 getShopProduct로 읽어 ShopProductLive로 그린다(api/load-product.ts, 300초 ISR).
//   404(없거나 게시 전)는 기존 not-found, 그 밖의 실패는 문의 번호와 [다시 시도]를 보인다.
import { notFound } from 'next/navigation';
import { resolvePreviewState, resolvePreviewTheme } from '@peaket/ds/Preview';
import { TICKETS } from '@/entities/ticket';
import { SCR015_PRODUCT_STATES } from '@/shared/config/screens.booking';
import type { PageProps } from '@/shared/lib/page-props';
import { loadShopProduct } from '../api/load-product';
import { isShopProductId } from '../model/detail';
import { ProductLoadError } from './ProductLoadError';
import { ShopProductLive } from './ShopProductLive';

type Props = PageProps<{ productId: string }>;

/** 티켓을 가진 것으로 보는 상태(취소 접수·공연 취소·지난 공연은 뺀다) */
const GONE = new Set(['취소 접수', '공연 취소됨', '지난 공연']);
const HELD = TICKETS.filter((t) => !GONE.has(t.status));

export async function ShopProductPage({ params, searchParams }: Props) {
  const { productId } = await params;

  // 미리보기 보드는 목업 상품으로 그린다(/preview 갤러리의 경로 포함). 목업 보드는 실제 경로의 첫 묶음에서 늦게 싣고,
  // 실제 상품(UUID)은 요청 값을 읽지 않고(테마는 보드 전용) 서버 캐시로 그린다.
  if (!isShopProductId(productId)) {
    const { previewProductOf, ShopProductPreview } = await import('./ShopProductPreview');
    const mock = previewProductOf(productId);
    if (!mock) notFound();
    const sp = await searchParams;
    const dark = resolvePreviewTheme(sp) === 'dark';
    const state = resolvePreviewState(sp, SCR015_PRODUCT_STATES, '상품 상세');
    return <ShopProductPreview product={mock} state={state} dark={dark} />;
  }

  const loaded = await loadShopProduct(productId);
  if (loaded.kind === 'missing') notFound();
  if (loaded.kind === 'error') return <ProductLoadError traceId={loaded.traceId} />;

  return <ShopProductLive product={loaded.product} ownedPerformanceIds={HELD.map((t) => t.performanceId)} />;
}
