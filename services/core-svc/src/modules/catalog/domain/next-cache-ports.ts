// 도메인 층: 소비자 웹(Next.js) 홈 캐시 무효화 포트(HOT-305, ADR-0199). 어댑터가 내부 HTTP로 구현한다.
export const NEXT_CACHE_INVALIDATOR = Symbol('NEXT_CACHE_INVALIDATOR');

export type HomeCacheInvalidationReason =
  | 'SALE_APPROVED'
  | 'SALE_SUSPENDED'
  | 'SALE_RESUMED'
  | 'PRODUCTION_IMAGE_MODERATED'
  | 'EVENT_CANCELLED'
  | 'EVENT_RESCHEDULED'
  | 'HOME_LAYOUT_SAVED'
  | 'SOLD_OUT'
  /** 공연 등록 정보(제목·장르·출연진·다른 이름·공연장)가 바뀌었다(SCR-021 1단계, updatePartnerProduction) */
  | 'PRODUCTION_UPDATED';

export interface NextCacheInvalidator {
  revalidate(tag: 'home'): Promise<void>;
}
