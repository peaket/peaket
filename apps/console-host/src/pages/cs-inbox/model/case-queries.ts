// SCR-045 CS 처리함의 질의(docs/frontend.md §3.1.1). 이어진 승인은 다른 화면과 나눠 쓴다(shared/api/approvals-query.ts).
// 건 상세에는 팬이 쓴 문의 글이 들어 있다: 화면을 떠나면 바로 버리고, 창을 오가는 것만으로 다시 묻지 않는다(FRESHNESS.decision).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { CsCasePage, ListOpsCasesParams, ListOpsNotificationDeliveries200, ListOpsNotificationDeliveriesParams, ListOpsUnansweredInquiriesParams } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { approvalsQuery } from '@/shared/api/approvals-query';
import { cursorParam, nextCursorOf, readOps } from '@/shared/api/ops-read';
import { deliveryPageOf, type DeliveryView } from './deliveries';
import { entryReviewOf, handedOverFromOf, type EntryReviewView } from './entry-review';
import { inquiryKindOf, merchReturnOf, type MerchReturnView } from './merch-return';
import { inquiryRecordOf, type InquiryRecord } from './inquiry-record';
import { inquiryRetentionOf, type InquiryRetention } from './inquiry-retention';
import { statementDisputeOf, type StatementDisputeView } from './statement-dispute';
import { casePageOf, caseViewOf, reviewDetailOf, verificationAppealOf, versionOfEtag, type CaseView, type VerificationAppealView } from './live';

const CASES = '/v1/ops/cases';
const DELIVERIES = '/v1/ops/notification-deliveries';
const UNANSWERED = '/v1/ops/unanswered-inquiries';

const caseRowsOf = ({ pages }: InfiniteData<CsCasePage>): CaseView[] => pages.flatMap((page) => casePageOf(page).items);

export function casesQuery(filter: Pick<ListOpsCasesParams, 'kind' | 'status' | 'dueWithinDays'>) {
  const query = { ...filter, limit: 50 };
  return infiniteQueryOptions({
    queryKey: [...apiKey(CASES, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsCases({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: caseRowsOf,
    ...FRESHNESS.account,
  });
}

export interface CaseDetailView {
  c: CaseView;
  /** 갱신의 If-Match. 상세의 ETag에서 읽고, 없으면 본문의 version이다 */
  version: number;
  appeal: VerificationAppealView | null;
  /** 문의가 이어진 건은 같은 응답의 messages 칸이 문의 기록이다(F-06-5 K4, 칸이 없으면 못 읽음) */
  record: InquiryRecord;
  retention: InquiryRetention | null;
  entryReview: EntryReviewView | null;
  /** 굿즈 반품 건이 아니면 null */
  merchReturn: MerchReturnView | null;
  handedOverFrom: ReturnType<typeof handedOverFromOf>;
  /** 정산 이의 건이 아니거나 정산서를 읽지 못했으면 null */
  statementDispute: StatementDisputeView | null;
}

/** 캐시에 드는 모양: 서버의 본문과 그 판(ETag) */
interface CaseAnswer {
  body: object;
  etag: string | null;
}

/** 건이나 판을 읽지 못하면 null이다 */
function caseDetailOf({ body, etag }: CaseAnswer): CaseDetailView | null {
  const c = caseViewOf(body);
  const version = versionOfEtag(etag) ?? c?.version ?? null;
  if (!c || version === null) return null;
  return {
    c,
    version,
    appeal: c.kind === 'VERIFICATION_APPEAL' ? verificationAppealOf(body) : null,
    record: inquiryRecordOf(body, inquiryKindOf(c)),
    retention: inquiryRetentionOf((body as { inquiryRetention?: unknown }).inquiryRetention),
    entryReview: entryReviewOf(body, c),
    merchReturn: merchReturnOf(body, c),
    handedOverFrom: handedOverFromOf(body),
    statementDispute: statementDisputeOf(body),
  };
}

const caseKey = (caseId: string) => apiKey('/v1/ops/cases/{caseId}', { params: { caseId } });

export const caseQuery = (caseId: string) =>
  queryOptions({
    queryKey: caseKey(caseId),
    queryFn: ({ signal }) =>
      readOps(async (ops): Promise<{ data: CaseAnswer }> => {
        const r = await ops.getOpsCase(caseId, { signal });
        return { data: { body: r.data, etag: r.headers.get('etag') } };
      }),
    select: caseDetailOf,
    ...FRESHNESS.decision,
  });

/** 건에 이어질 수 있는 예매 제한 승인들. 그 건의 것은 relatedApprovalOf가 고른다 */
export const restrictionApprovalsQuery = approvalsQuery({ kind: ['BOOKING_RESTRICTION'], status: ['PENDING_APPROVAL', 'EXECUTING', 'FAILED'], limit: 100 });

/** 아직 끝나지 않은 수기 조정 승인들. 정산 이의를 두 번 처리하지 않게 그 정산서의 것을 찾는다 */
export const adjustmentApprovalsQuery = approvalsQuery({ kind: ['SETTLEMENT_ADJUSTMENT'], status: ['PENDING_APPROVAL', 'EXECUTING', 'FAILED'], limit: 100 });

export const reportedReviewQuery = (reviewId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/reviews/{reviewId}', { params: { reviewId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsReview(reviewId, { signal })),
    select: reviewDetailOf,
    ...FRESHNESS.decision,
  });

/**
 * 갱신의 답을 받아 둔 상세에 넣는다. 답은 바뀐 칸만 싣기도 하므로(문의 기록이 없다) 받아 둔 본문에 겹친다.
 * 답에 판이 없으면 다음 갱신을 보낼 수 없어 상세를 다시 읽는다
 */
export async function caseAnswered(client: QueryClient, caseId: string, changed: object, etag: string | null): Promise<void> {
  const next = caseViewOf(changed);
  if ((versionOfEtag(etag) ?? next?.version ?? null) === null) await client.invalidateQueries({ queryKey: caseKey(caseId) });
  else client.setQueryData<CaseAnswer>(caseKey(caseId), (old) => old && { body: { ...old.body, ...changed }, etag });
}

/** 문의 보존 표시의 답은 보존 칸만 준다. 판이 없으면 받아 둔 판을 쓴다 */
export function retentionAnswered(client: QueryClient, caseId: string, inquiryRetention: unknown, etag: string | null): void {
  client.setQueryData<CaseAnswer>(caseKey(caseId), (old) => old && { body: { ...old.body, inquiryRetention }, etag: versionOfEtag(etag) === null ? old.etag : etag });
}

/** 건 하나와 그에 이어진 승인·신고된 후기를 다시 읽는다. 보고 있지 않은 것은 묻지 않는다 */
export async function caseChanged(client: QueryClient, caseId: string): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: caseKey(caseId) }),
    client.invalidateQueries({ queryKey: restrictionApprovalsQuery.queryKey }),
    client.invalidateQueries({ queryKey: adjustmentApprovalsQuery.queryKey }),
    client.invalidateQueries({ predicate: ({ queryKey: [path] }) => typeof path === 'string' && path.startsWith('/v1/ops/reviews/') }),
  ]);
}

export const caseListChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(CASES) });

/** 답을 기다리는 같은 회차·같은 유형의 문의(ADR-0709). 제목이 팬이 쓴 글이라 화면을 떠나면 버린다 */
export const unansweredQuery = (query: ListOpsUnansweredInquiriesParams) =>
  queryOptions({
    queryKey: apiKey(UNANSWERED, { query }),
    queryFn: ({ signal }) => readOps((ops) => ops.listOpsUnansweredInquiries(query, { signal })),
    ...FRESHNESS.decision,
  });

export const unansweredChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(UNANSWERED) });

const deliveryRowsOf = ({ pages }: InfiniteData<ListOpsNotificationDeliveries200>): DeliveryView[] => pages.flatMap((page) => deliveryPageOf(page).items);

/** 닿지 않은 알림. status를 비우면 미도달 모두다. 받는 사람은 서버가 가려 준다 */
export function deliveriesQuery(status: string) {
  const query = { ...(status ? { status: status as ListOpsNotificationDeliveriesParams['status'] } : {}), limit: 50 };
  return infiniteQueryOptions({
    queryKey: [...apiKey(DELIVERIES, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsNotificationDeliveries({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: deliveryRowsOf,
    ...FRESHNESS.account,
  });
}

export const deliveriesChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(DELIVERIES) });
