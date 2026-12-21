// 굿즈 상세 읽기(서버, ISR. docs/frontend.md §2.5 '/shop/[productId]' 행, openapi getShopProduct, FR-014·015).
// - 'use cache' + cacheLife 300초 + cacheTag('product:{id}'): 상품 게시·수정은 그 상품 태그로 지운다(docs/frontend.md §2.5, ADR-0079).
// - 상세 응답의 Cache-Control(public, max-age=0, s-maxage=5)은 브라우저·API CDN 쪽 정책이다(계약 getShopProduct).
//   화면은 정본의 300초 ISR을 따르고 남은 수량이 조금 늦을 수 있으므로, 한정 수량은 브라우저가 이 경로를 다시 읽어 얹는다(LiveStock).
// - 404(없거나 게시 전)는 missing이다. 그 밖의 실패는 오류 결과(문의 번호·다시 시도)이고, 오류 결과에는 web-transient 태그를 달아
//   공유 캐시에 넣지 않는다(파드 메모리 60초, load-event와 같은 규칙).
// - 서버 API 주소(PEAKET_API_ORIGIN)가 없으면(CI 빌드처럼 원본이 없는 곳) 부르지 않고 missing이다.
// - 키 수 막기: 상품 ID 꼴(UUID)은 캐시 함수 밖(화면)에서 먼저 보고, 꼴 밖이면 캐시 함수를 부르지 않는다(docs/frontend.md §5.18).
import { getEvent } from '@peaket/api-client/endpoints/catalog';
import { getShopProduct } from '@peaket/api-client/endpoints/shop';
import { cacheLife, cacheTag } from 'next/cache';
import { toProductDetail, type PickupEventView, type ShopProductDetailView } from '@/entities/product';
import { ensureServerApi } from '@/shared/api';
import { isShopProductId, loadFailureOf } from '../model/detail';

export type LoadedShopProduct = { kind: 'found'; product: ShopProductDetailView } | { kind: 'missing' } | { kind: 'error'; traceId?: string };

/** 공유하지 않을 결과의 태그. apps/web/server/cache-store.mjs의 TRANSIENT_TAG와 같은 값이다 */
const TRANSIENT_TAG = 'web-transient';

/**
 * 굿즈 상품을 300초 ISR 캐시로 읽는다. 없거나 게시 전인 상품(404)은 '없음' 결과이고,
 * 그 밖의 실패는 문의 번호를 실은 오류 결과다. 두 결과 모두 web-transient 태그로 공유 캐시에서 뺀다.
 */
export async function loadShopProduct(id: string): Promise<LoadedShopProduct> {
  'use cache';
  cacheLife({ revalidate: 300 });
  // 꼴 밖은 화면이 먼저 막는다. 여기 닿아도 공유 캐시에는 넣지 않는다(태그도 달지 않는다)
  if (!isShopProductId(id) || !ensureServerApi()) return transient({ kind: 'missing' });
  cacheTag(`product:${id}`);
  try {
    const r = await getShopProduct(id);
    const product = toProductDetail(r.data);
    if (!product) return transient({ kind: 'missing' });
    const pickupEvents = await pickupEventsOf(product);
    return { kind: 'found', product: pickupEvents.length > 0 ? { ...product, pickupEvents } : product };
  } catch (e) {
    return transient(loadFailureOf(e));
  }
}

/** 현장 수령 회차의 공연장·공연 일시를 공개 요약에서 읽는다. 회차를 못 읽어도 상품 상세는 그대로 연다 */
async function pickupEventsOf(product: ShopProductDetailView): Promise<PickupEventView[]> {
  if (product.delivery !== 'site-only' && product.delivery !== 'ship-or-site') return [];
  const ids = [
    ...(product.performanceId ? [product.performanceId] : []),
    ...product.pickupSlots.flatMap((s) => (s.eventId ? [s.eventId] : [])),
  ];
  const unique = [...new Set(ids)].slice(0, 4);
  const out: PickupEventView[] = [];
  for (const eventId of unique) {
    try {
      const e = (await getEvent(eventId)).data;
      if (!e.eventId || !e.title || !e.startsAt || !e.placeName) continue;
      out.push({
        eventId: e.eventId,
        title: e.title,
        startsAt: e.startsAt,
        placeName: e.placeName,
        ...(e.placeAddress ? { placeAddress: e.placeAddress } : {}),
      });
    } catch {
      /* 회차 공개 정보를 읽지 못하면 수령 시간대만 보이고 장소·일시는 일반 안내로 둔다 */
    }
  }
  return out;
}

/** 없음·오류 결과: 태그 web-transient를 달아 돌려준다('use cache' 함수 안에서만 부른다) */
function transient<T extends LoadedShopProduct>(r: T): T {
  cacheTag(TRANSIENT_TAG);
  return r;
}
