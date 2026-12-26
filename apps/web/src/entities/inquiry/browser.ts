'use client';
// 문의 화면(SCR-056)의 브라우저 API 입구. openapi support의 네 경로만 부른다.
// 401은 withFanRefresh가 한 번 갱신하고 다시 보내고, 그래도 401이면 부르는 쪽이 로그인으로 바꾼다(docs/frontend.md §4.1).
// 아래쪽은 그 질의와 쓰기 뒤의 반영이다(§3.1.1). TanStack Query를 싣는 파일이라 화면은 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8).
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS, lateSource, type LateSource } from '@peaket/api-client/query';
import type { ListInquiriesStatusItem } from '@peaket/api-client/model';
import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { ensureBrowserApi, fanApiAvailable, withFanRefresh } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { inquiryApiStatusesOf, toInquiryDetail, toInquiryMessageView, toInquiryPage, type CreatedInquiry, type InquiryCreateBody, type InquiryFilterKey, type InquiryPageView } from './live';
import type { Inquiry, InquiryMessage } from './model';

interface InquiryListQuery {
  page: number;
  limit: number;
  /** 없으면 전체 */
  statuses?: readonly ListInquiriesStatusItem[];
}

/** API 주소가 없거나 서버에서 부르면 503 꼴로 만들어 화면이 '잠시 뒤'로 답하게 한다 */
function unavailable(): never {
  throw Object.assign(new Error('지금은 문의를 볼 수 없습니다'), {
    status: 503,
    type: 'https://peaket.example/problems/config-unavailable',
  });
}

function assertBrowserApi(): void {
  if (!ensureBrowserApi() || !fanApiAvailable()) unavailable();
}

/** 내 문의 목록(최근 순, 페이지) */
async function listInquiryPage(q: InquiryListQuery): Promise<InquiryPageView> {
  assertBrowserApi();
  const support = await import('@peaket/api-client/endpoints/support');
  const statuses = q.statuses !== undefined && q.statuses.length > 0 ? [...q.statuses] : undefined;
  const r = await withFanRefresh(() =>
    support.listInquiries({
      page: q.page,
      limit: q.limit,
      ...(statuses === undefined ? {} : { status: statuses }),
    }),
  );
  return toInquiryPage(r.data);
}

/** 문의 상세(없는 문의·남의 문의는 404) */
async function fetchInquiryDetail(id: string): Promise<Inquiry> {
  assertBrowserApi();
  const support = await import('@peaket/api-client/endpoints/support');
  const r = await withFanRefresh(() => support.getInquiry(id));
  return toInquiryDetail(r.data, id);
}

/** 문의 접수. 201 응답의 inquiryId·Location을 상세 주소로 쓴다 */
export async function createInquiryOnServer(body: InquiryCreateBody, idempotencyKey: string): Promise<CreatedInquiry> {
  assertBrowserApi();
  const support = await import('@peaket/api-client/endpoints/support');
  const r = await withFanRefresh(() =>
    support.createInquiry(body, {
      headers: { 'idempotency-key': idempotencyKey },
    }),
  );
  return { ...r.data, location: r.headers.get('location') };
}

/** 추가 문의(닫힌 문의는 409) */
export async function addInquiryMessage(inquiryId: string, body: string, idempotencyKey: string): Promise<InquiryMessage> {
  assertBrowserApi();
  const support = await import('@peaket/api-client/endpoints/support');
  const r = await withFanRefresh(() =>
    support.createInquiryMessage(
      inquiryId,
      { body },
      {
        headers: { 'idempotency-key': idempotencyKey },
      },
    ),
  );
  return toInquiryMessageView(r.data);
}

const PAGE_LIMIT = 20;
const RECENT = { page: 1, limit: 2 };

/** 이어 받은 쪽을 하나로 잇는다. 쪽 경계에서 같은 문의가 겹쳐도 한 번만 남긴다 */
function joined({ pages }: InfiniteData<InquiryPageView>): InquiryPageView {
  const byId = new Map(pages.flatMap(({ items }) => items).map((inquiry) => [inquiry.id, inquiry]));
  return { items: [...byId.values()], total: pages.at(-1)?.total ?? 0 };
}

export const inquiryListQuery = (filter: InquiryFilterKey) => {
  const statuses = inquiryApiStatusesOf(filter);
  return infiniteQueryOptions({
    queryKey: [...apiKey('/v1/inquiries', { query: { limit: PAGE_LIMIT, ...(statuses ? { status: [...statuses] } : {}) } }), 'pages'],
    queryFn: ({ pageParam: page }) => listInquiryPage({ page, limit: PAGE_LIMIT, ...(statuses ? { statuses } : {}) }),
    initialPageParam: 1,
    getNextPageParam: (last, pages) => (last.items.length > 0 && pages.reduce((sum, { items }) => sum + items.length, 0) < last.total ? pages.length + 1 : null),
    select: joined,
    ...FRESHNESS.account,
  });
};

/** 고객센터 첫 화면이 늦게 듣는 최근 문의(useLateQuery) */
export const lateRecentInquiries = (): LateSource<readonly Inquiry[]> =>
  lateSource(webQueryClient(), { queryKey: apiKey('/v1/inquiries', { query: RECENT }), queryFn: () => listInquiryPage(RECENT), select: ({ items }: InquiryPageView) => items, ...FRESHNESS.account });

/** 받아 둔 목록들을 다음에 보일 때 새로 받게 한다 */
export const inquiryListsChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: [apiKey('/v1/inquiries')[0]] });

export const inquiryQuery = (id: string) =>
  queryOptions({
    queryKey: apiKey('/v1/inquiries/{inquiryId}', { params: { inquiryId: id } }),
    queryFn: async ({ client }) => {
      const inquiry = await fetchInquiryDetail(id);
      // 상세를 열면 서버가 본 시각을 남겨 목록의 '새 답변'이 꺼진다
      if (inquiry.newAnswer) await inquiryListsChanged(client);
      return inquiry;
    },
    ...FRESHNESS.account,
  });

function patch(client: QueryClient, id: string, change: (old: Inquiry) => Inquiry): Promise<void> {
  client.setQueryData(inquiryQuery(id).queryKey, (old) => old && change(old));
  return inquiryListsChanged(client);
}

/** 추가 문의를 보냈다. message는 서버의 답이다 */
export const messageSent = (client: QueryClient, id: string, message: InquiryMessage): Promise<void> =>
  patch(client, id, (old) => ({ ...old, status: '처리 중', newAnswer: false, messages: [...old.messages, message] }));

/** 이미 닫힌 문의였다 */
export const inquiryClosed = (client: QueryClient, id: string): Promise<void> => patch(client, id, (old) => ({ ...old, status: '닫힘', newAnswer: false }));
