// 받는 층: 접속기록 정기 점검(F-07-11, FR-064, openapi /v1/ops/compliance/access-reviews*).
// 목록·완료·이상 건 종결·점검 보고 요약은 commander만 한다. 점검 대상 본인의 종결은 서비스가 403으로 막는다(시연 데이터 예외).
// 계약에는 응답 스키마가 없어 화면이 읽는 칸(점검·발견·완료·시연 표시)을 이 파일에서 정한다.
import { Body, Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import {
  CreateOpsComplianceAccessFindingResolutionBody,
  GetOpsComplianceAccessReviewSummaryResponse,
  ListOpsComplianceAccessReviewsQueryParams,
} from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, Roles, type Principal } from '@peaket/platform';
import { z } from 'zod';
import { AccessReviews } from '../application/access-reviews.js';

const IdParams = z.object({ reviewId: z.string() }).strict();
const FindingIdParams = z.object({ findingId: z.string() }).strict();

const FindingView = z.object({
  findingId: z.string(),
  reviewId: z.string(),
  rule: z.string(),
  subjectAccountId: z.string(),
  detectedAt: z.iso.datetime({ offset: true }),
  reason: z.string().nullable(),
  action: z.string().nullable(),
  selfReviewDemo: z.boolean(),
  closedAt: z.iso.datetime({ offset: true }).nullable(),
});
const ReviewView = z.object({
  reviewId: z.string(),
  period: z.string(),
  windowFrom: z.iso.datetime({ offset: true }),
  windowTo: z.iso.datetime({ offset: true }),
  dueAt: z.iso.datetime({ offset: true }),
  completedAt: z.iso.datetime({ offset: true }).nullable(),
  findings: z.array(FindingView),
});
const ReviewPage = z.object({ items: z.array(ReviewView), nextCursor: z.string().nullable() });
const CompletionView = z.object({ reviewId: z.string(), completedAt: z.iso.datetime({ offset: true }) });
const ResolutionView = z.object({ findingId: z.string(), closedAt: z.iso.datetime({ offset: true }), selfReviewDemo: z.boolean() });

const actorOf = (me: Principal) => ({ accountId: me.accountId, role: me.role ?? '' });

@Controller('v1/ops/compliance')
export class ComplianceAccessReviewController {
  constructor(private readonly reviews: AccessReviews) {}

  @Get('access-reviews')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['commander'])
  @ContractRouteSchema({ responses: { 200: ReviewPage } })
  async list(@ContractQuery(ListOpsComplianceAccessReviewsQueryParams) q: z.output<typeof ListOpsComplianceAccessReviewsQueryParams>) {
    return this.reviews.list({ ...(q.period ? { period: q.period } : {}), ...(q.cursor ? { cursor: q.cursor } : {}), limit: q.limit ?? 50 });
  }

  /** 점검 보고 요약(F-03-9, C-T60, openapi getOpsComplianceAccessReviewSummary). 원문 없는 수지만 공용 캐시에 남기지 않는다 */
  @Get('access-reviews/:reviewId/summary')
  @Header('Cache-Control', 'private, no-store')
  @Roles(['commander'])
  @ContractRouteSchema({ params: IdParams, responses: { 200: GetOpsComplianceAccessReviewSummaryResponse } })
  async summary(@ContractParams(IdParams) params: z.output<typeof IdParams>) {
    return this.reviews.summary(params.reviewId);
  }

  @Post('access-reviews/:reviewId/completion')
  @HttpCode(200)
  @Roles(['commander'])
  @ContractRouteSchema({ params: IdParams, responses: { 200: CompletionView } })
  async complete(@ContractParams(IdParams) params: z.output<typeof IdParams>, @CurrentPrincipal() me: Principal) {
    return this.reviews.complete(params.reviewId, actorOf(me));
  }

  @Post('access-findings/:findingId/resolution')
  @HttpCode(200)
  @Roles(['commander'])
  @ContractRouteSchema({ params: FindingIdParams, body: CreateOpsComplianceAccessFindingResolutionBody, responses: { 200: ResolutionView } })
  async resolve(
    @ContractParams(FindingIdParams) params: z.output<typeof FindingIdParams>,
    @ContractBody(CreateOpsComplianceAccessFindingResolutionBody) body: z.output<typeof CreateOpsComplianceAccessFindingResolutionBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.reviews.resolve(params.findingId, body, actorOf(me));
  }
}
