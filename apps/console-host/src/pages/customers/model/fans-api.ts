// SCR-066 팬 조회의 찾기·열람 호출과 읽기 질의(F-06-5, docs/frontend.md §3.1.1). 화면은 이 파일로만 관제 API를 부른다.
// 조회마다 접속기록이 하나 남는다(ADR-0600의 관제 규칙): 읽기는 모두 FRESHNESS.decision이라 창 초점·재연결로 다시 묻지 않고, 화면을 떠나면 바로 버린다.
// 정본: docs/api/openapi.yaml /v1/ops/fan-lookups, /v1/ops/fans/{accountId}(단건·unmaskings·orders·tickets·transfers·queue-entries·cases).
// 찾는 값은 본문으로만 보내고 주소·로그에 남기지 않는다(POST …-lookups, guidelines §9). 원문은 메모리에만 둔다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey, type ReadPath } from '@peaket/api-client/query/key';
import { infiniteQueryOptions, queryOptions, type InfiniteData } from '@tanstack/react-query';
import { ensureConsoleApi } from '@/shared/api';
import { cursorParam, nextCursorOf, readOps } from '@/shared/api/ops-read';
import {
  caseOf,
  detailOf,
  lookupPlan,
  orderOf,
  pageOf,
  problemOf,
  problemText,
  queueEntryOf,
  summaryOf,
  ticketOf,
  transferOf,
  unmaskingOf,
  type FanDetail,
  type FanSummary,
  type FanUnmasking,
  type UnmaskField,
} from './fans';

export type ApiResult<T> =
  | { kind: 'done'; value: T }
  | { kind: 'problem'; status: number; type: string; message: string }
  | { kind: 'config' };

const failure = <T,>(e: unknown): ApiResult<T> => {
  const p = problemOf(e);
  return { kind: 'problem', status: p.status, type: p.type, message: problemText(p.status, p.type) };
};

export type SearchResult =
  | { kind: 'done'; value: FanSummary; via: string }
  | { kind: 'not-found'; via: string }
  | { kind: 'problem'; status: number; type: string; message: string }
  | { kind: 'config' };

/** 주문번호·예매번호·회원 코드 하나로 찾는다. 앞의 모양이 틀리면 다음 모양으로 한 번 더 시도한다 */
export async function searchFan(input: string): Promise<SearchResult> {
  const plan = lookupPlan(input);
  if (plan.length === 0) return { kind: 'not-found', via: '' };
  if (!ensureConsoleApi()) return { kind: 'config' };
  for (const step of plan) {
    try {
      const { createOpsFanLookup } = await import('@peaket/api-client/endpoints/ops');
      const r = await createOpsFanLookup(step.body);
      const found = summaryOf(r.data);
      if (!found) return { kind: 'problem', status: 0, type: '', message: '서버 응답에서 계정을 읽지 못했습니다. 다시 시도해 주세요' };
      return { kind: 'done', value: found, via: step.label };
    } catch (e) {
      const p = problemOf(e as never);
      // 404일 때만 다음 모양(예매번호)을 시도한다. 권한·한도·장애는 그대로 알린다
      if (p.status !== 404) return { kind: 'problem', status: p.status, type: p.type, message: problemText(p.status, p.type) };
    }
  }
  return { kind: 'not-found', via: plan[0]!.label };
}

export const fanQuery = (accountId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/fans/{accountId}', { params: { accountId } }),
    queryFn: ({ signal }) =>
      readOps(async (ops): Promise<{ data: FanDetail }> => {
        const data = detailOf((await ops.getOpsFan(accountId, { signal })).data);
        if (!data) throw Object.assign(new Error('팬 상세 답의 모양이 다르다'), { status: 0, type: 'invalid-fan' });
        return { data };
      }),
    ...FRESHNESS.decision,
  });

/** 주문 하나의 남은 환급액. 이 금액으로 승인 업무를 만들므로 열 때마다 새로 묻는다 */
export const refundBasisQuery = (accountId: string, orderId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/fans/{accountId}/orders/{orderId}/refund-basis', { params: { accountId, orderId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsFanOrderRefundBasis(accountId, orderId, { signal })),
    ...FRESHNESS.decision,
  });

/** 가린 값 열기. 성공 값은 화면 메모리에만 두고 브라우저 저장소에 쓰지 않는다 */
export async function revealFan(accountId: string, body: { fields: UnmaskField[]; reason: string; orderId?: string }): Promise<ApiResult<FanUnmasking>> {
  if (!ensureConsoleApi()) return { kind: 'config' };
  try {
    const { createOpsFanUnmasking } = await import('@peaket/api-client/endpoints/ops');
    const r = await createOpsFanUnmasking(accountId, body);
    const out = unmaskingOf(r.data);
    if (!out) return { kind: 'problem', status: 0, type: '', message: '서버 응답에서 열람 값을 읽지 못했습니다. 다시 시도해 주세요' };
    return { kind: 'done', value: out };
  } catch (e) {
    return failure(e);
  }
}

interface RawPage {
  items?: unknown[];
  nextCursor?: string | null;
}
type FanListPath = Exclude<Extract<ReadPath, `/v1/ops/fans/{accountId}/${string}`>, '/v1/ops/fans/{accountId}/orders/{orderId}/refund-basis'>;
type Ops = Parameters<Parameters<typeof readOps>[0]>[0];

/** 팬 한 명의 이력 하나. 이어 받은 쪽까지 하나의 목록이고 깨진 줄은 버린다 */
function fanListQuery<T>(path: FanListPath, accountId: string, itemOf: (raw: unknown) => T | null, read: (ops: Ops, page: { cursor?: string; limit: number }, signal: AbortSignal) => Promise<{ data: RawPage }>, filter: { caseId?: string } = {}) {
  return infiniteQueryOptions({
    queryKey: [...apiKey(path, { params: { accountId }, query: { ...filter, limit: 50 } }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => read(ops, { ...cursorParam(pageParam), limit: 50 }, signal)),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: ({ pages }: InfiniteData<RawPage>): T[] => pages.flatMap((page) => pageOf(page, itemOf).items),
    ...FRESHNESS.decision,
  });
}

export const fanOrdersQuery = (accountId: string) => fanListQuery('/v1/ops/fans/{accountId}/orders', accountId, orderOf, (ops, page, signal) => ops.listOpsFanOrders(accountId, page, { signal }));
export const fanTicketsQuery = (accountId: string) => fanListQuery('/v1/ops/fans/{accountId}/tickets', accountId, ticketOf, (ops, page, signal) => ops.listOpsFanTickets(accountId, page, { signal }));
export const fanTransfersQuery = (accountId: string) => fanListQuery('/v1/ops/fans/{accountId}/transfers', accountId, transferOf, (ops, page, signal) => ops.listOpsFanTransfers(accountId, page, { signal }));
export const fanCasesQuery = (accountId: string) => fanListQuery('/v1/ops/fans/{accountId}/cases', accountId, caseOf, (ops, page, signal) => ops.listOpsFanCases(accountId, page, { signal }));
/** 대기 참여는 본인 확인을 요청한 문의·건(caseId)을 대야 볼 수 있다 */
export const fanQueueQuery = (accountId: string, caseId: string) =>
  fanListQuery('/v1/ops/fans/{accountId}/queue-entries', accountId, queueEntryOf, (ops, page, signal) => ops.listOpsFanQueueEntries(accountId, { caseId, ...page }, { signal }), { caseId });
