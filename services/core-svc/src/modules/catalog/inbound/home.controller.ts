// GET /v1/home — SCR-001 홈 피드(공개 캐시, 개인 값 없음, docs/features/search.md §2.4, openapi GetHomeResponse).
import { Controller, Get, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { ContractRouteSchema, Roles } from '@peaket/platform';
import { z } from 'zod';
import { HomeFeed } from '../application/home-feed.js';

// 홈 피드 공개 캐시: 30초 신선, 그 뒤 30초는 낡은 값을 주며 갱신, 원천 장애 때는 24시간까지 낡은 값을 쓴다.
// 개인 값이 없어 CDN·브라우저가 함께 캐시해도 된다. 변경은 CDN·Next 태그 무효화가 앞당긴다
export const HOME_CACHE = 'public, max-age=30, stale-while-revalidate=30, stale-if-error=86400';

// 계약(openapi HomeFeed·ProductionCard)의 칸 이름을 그대로 적는다. 계약 Zod를 통째로 넘기면 시작 때 JSON Schema를 만드느라
// 서비스 부팅이 5초를 넘는다(실측 5.1초 → 1.5초). 그래서 같은 칸을 손으로 적되 모르는 칸은 직렬화에서 지워 계약 밖 값이
// CDN에 캐시되지 않게 한다. 칸을 더하거나 빼면 docs/api/openapi.yaml과 함께 고친다.
const GENRES = ['콘서트', '뮤지컬', '연극', '클래식', '페스티벌', '팬미팅', '기타'] as const;
const CARD_BADGES = ['PREQUEUE_SHUFFLE', 'HYBRID', 'FIFO', 'PRESALE', 'AUTO_SEAT'] as const;
const ProductionCardResponse = z.object({
  productionId: z.string().optional(),
  eventId: z.string().optional(),
  title: z.string().optional(),
  genre: z.enum(GENRES).optional(),
  posterUrl: z.string().optional(),
  posterAlt: z.string().optional(),
  placeName: z.string().optional(),
  periodStart: z.string().optional(),
  periodEnd: z.string().optional(),
  nextOpenAt: z.string().nullish(),
  nextOpenEventId: z.string().nullish(),
  saleStatus: z.enum(['UPCOMING', 'ON_SALE', 'SOLD_OUT', 'ENDED']).optional(),
  saleEndsAt: z.string().optional(),
  minPrice: z.number().int().optional(),
  badges: z.array(z.enum(CARD_BADGES)).optional(),
});
const HomeBannerResponse = z.object({
  bannerId: z.string().optional(),
  productionId: z.string().optional(),
  eventId: z.string().optional(),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  imageUrl: z.string().optional(),
  imageMaxWidth: z.number().int().optional(),
  alt: z.string().optional(),
  displayUntil: z.string().optional(),
});
const HomeFeedResponse = z.object({
  banners: z.array(HomeBannerResponse).optional(),
  upcoming: z.array(ProductionCardResponse).optional(),
  onSale: z.array(ProductionCardResponse).optional(),
  themes: z.array(z.object({ themeId: z.string().optional(), name: z.string().optional(), productions: z.array(ProductionCardResponse).optional() })).optional(),
  places: z.array(z.object({ placeId: z.string().optional(), name: z.string().optional(), initial: z.string().optional() })).optional(),
  rankingsPath: z.string().optional(),
  generatedAt: z.string().optional(),
});

@Controller('v1/home')
export class HomeController {
  constructor(private readonly home: HomeFeed) {}

  @Get()
  @ContractRouteSchema({ responses: { 200: HomeFeedResponse } })
  @Roles(['public'])
  async get(@Res({ passthrough: true }) reply: FastifyReply) {
    const body = await this.home.get();
    void reply.header('cache-control', HOME_CACHE);
    // CDN 태그 무효화는 원본이 태그 머리를 실은 응답에만 걸린다(docs/infra.md §4.1). 200 JSON에만 싣는다.
    void reply.header('x-peaket-cache-tag', 'home');
    return body;
  }
}
