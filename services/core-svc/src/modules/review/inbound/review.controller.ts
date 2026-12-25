// 받는 층: 관람 후기·신고(openapi reviews 태그, SCR-016, FR-016·FR-070, ADR-0063·0066, BAT-585).
// 목록·요약은 공개(팬 쿠키가 있으면 mine·reportedByMe), 쓰기·고치기·지우기·신고는 로그인 팬만이다.
// 쓰기·신고는 Idempotency-Key를 플랫폼 멱등 모듈로 다룬다(guidelines §4, ADR-0402 결정 4).
import { Controller, Delete, Get, HttpCode, Patch, Post, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  CreateEventReviewBody,
  CreateEventReviewResponse,
  CreateReviewReportBody,
  CreateReviewReportResponse,
  GetEventReviewEligibilityParams,
  GetEventReviewEligibilityResponse,
  GetEventReviewSummaryResponse,
  GetReviewParams,
  GetReviewResponse,
  ListEventReviewsQueryParams,
  ListEventReviewsResponse,
  ListReviewsQueryParams,
  ListReviewsResponse,
  UpdateReviewResponse,
} from '@peaket/contracts/openapi/reviews';
import {
  ContractBody,
  ContractParams,
  ContractQuery,
  ContractRouteSchema,
  CurrentPrincipal,
  IdempotencyRequest,
  Idempotent,
  type IdempotencyRequest as Idem,
  type Principal,
  Roles,
} from '@peaket/platform';
import { z } from 'zod';
import { Reviews } from '../application/reviews.js';
import { ReviewFeatureGuard } from '../application/review-feature.js';
import type { EligibilityView, ReviewPage, ReviewSort, ReviewSummary, ReviewView, WrittenReview } from '../domain/review.js';

const EventParams = z.object({ eventId: z.string() }).strict();
const ReviewParams = z.object({ reviewId: z.string() }).strict();
const WriteBody = CreateEventReviewBody;
const ReportBody = CreateReviewReportBody;
const NoBody = z.null();

@Controller('v1')
@UseGuards(ReviewFeatureGuard)
export class ReviewController {
  constructor(private readonly reviews: Reviews) {}

  @Get('events/:eventId/reviews')
  @ContractRouteSchema({ responses: { 200: ListEventReviewsResponse } })
  @Roles(['public', 'fan'])
  async list(
    @ContractParams(EventParams) params: z.output<typeof EventParams>,
    @ContractQuery(ListEventReviewsQueryParams) q: z.output<typeof ListEventReviewsQueryParams>,
    @CurrentPrincipal() me: Principal | undefined,
  ): Promise<ReviewPage> {
    return this.reviews.list(params.eventId.toLowerCase(), me?.accountId, q.sort as ReviewSort, q.cursor, q.limit ?? 10);
  }

  @Get('events/:eventId/review-summary')
  @ContractRouteSchema({ responses: { 200: GetEventReviewSummaryResponse } })
  @Roles(['public'])
  async summary(@ContractParams(EventParams) params: z.output<typeof EventParams>): Promise<ReviewSummary> {
    return this.reviews.summary(params.eventId.toLowerCase());
  }

  @Get('events/:eventId/review-eligibility')
  @ContractRouteSchema({ responses: { 200: GetEventReviewEligibilityResponse } })
  @Roles(['fan'])
  async eligibility(@ContractParams(GetEventReviewEligibilityParams) params: z.output<typeof GetEventReviewEligibilityParams>, @CurrentPrincipal() me: Principal): Promise<EligibilityView> {
    return this.reviews.eligibility(params.eventId.toLowerCase(), me.accountId);
  }

  @Post('events/:eventId/reviews')
  @ContractRouteSchema({ responses: { 201: CreateEventReviewResponse } })
  @Roles(['fan'])
  @Idempotent({ operation: 'CREATE_REVIEW' })
  @HttpCode(201)
  async create(
    @ContractParams(EventParams) params: z.output<typeof EventParams>,
    @ContractBody(WriteBody) body: z.output<typeof WriteBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: Idem,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<WrittenReview> {
    const made = await this.reviews.withTotals(await this.reviews.create(params.eventId.toLowerCase(), me.accountId, body, idem));
    reply.header('Location', `/v1/reviews/${made.reviewId}`);
    return made;
  }

  /** 내 가려진 글(내 차단 글 조회). 본인 글만 주므로 어디에도 저장하지 않게 한다 */
  @Get('reviews')
  @ContractRouteSchema({ responses: { 200: ListReviewsResponse } })
  @Roles(['fan'])
  async listHidden(@ContractQuery(ListReviewsQueryParams) q: z.output<typeof ListReviewsQueryParams>, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply): Promise<ReviewPage> {
    void reply.header('cache-control', 'private, no-store');
    return this.reviews.listHidden(me.accountId, q.cursor, q.limit ?? 10);
  }

  @Get('reviews/:reviewId')
  @ContractRouteSchema({ responses: { 200: GetReviewResponse } })
  @Roles(['public', 'fan'])
  async get(@ContractParams(GetReviewParams) params: z.output<typeof GetReviewParams>, @CurrentPrincipal() me: Principal | undefined): Promise<ReviewView> {
    return this.reviews.get(params.reviewId.toLowerCase(), me?.accountId);
  }

  @Patch('reviews/:reviewId')
  @ContractRouteSchema({ responses: { 200: UpdateReviewResponse } })
  @Roles(['fan'])
  async update(@ContractParams(ReviewParams) params: z.output<typeof ReviewParams>, @ContractBody(WriteBody) body: z.output<typeof WriteBody>, @CurrentPrincipal() me: Principal): Promise<WrittenReview> {
    return this.reviews.withTotals(await this.reviews.update(params.reviewId.toLowerCase(), me.accountId, body));
  }

  @Delete('reviews/:reviewId')
  @ContractRouteSchema({ responses: { 204: NoBody } })
  @Roles(['fan'])
  @HttpCode(204)
  async remove(@ContractParams(ReviewParams) params: z.output<typeof ReviewParams>, @CurrentPrincipal() me: Principal): Promise<void> {
    await this.reviews.delete(params.reviewId.toLowerCase(), me.accountId);
  }

  @Post('reviews/:reviewId/reports')
  @ContractRouteSchema({ responses: { 201: CreateReviewReportResponse } })
  @Roles(['fan'])
  @Idempotent({ operation: 'CREATE_REVIEW_REPORT' })
  @HttpCode(201)
  async report(
    @ContractParams(ReviewParams) params: z.output<typeof ReviewParams>,
    @ContractBody(ReportBody) body: z.output<typeof ReportBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: Idem,
  ): Promise<{ reportId: string }> {
    return this.reviews.report(params.reviewId.toLowerCase(), me.accountId, body, idem);
  }
}
