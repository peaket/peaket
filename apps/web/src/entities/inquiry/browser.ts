'use client';
// 문의 화면(SCR-056)의 브라우저 API 입구. openapi support의 네 경로만 부른다.
// 401은 withFanRefresh가 한 번 갱신하고 다시 보내고, 그래도 401이면 부르는 쪽이 로그인으로 바꾼다(docs/frontend.md §4.1).
// 생성 호출 함수·실행부는 누를 때 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8).
import type { ListInquiriesStatusItem } from '@peaket/api-client/model';
import { ensureBrowserApi, fanApiAvailable, withFanRefresh } from '@/shared/api';
import { toInquiryDetail, toInquiryMessageView, toInquiryPage, type CreatedInquiry, type InquiryCreateBody, type InquiryPageView } from './live';
import type { Inquiry, InquiryMessage } from './model';

export interface InquiryListQuery {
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
export async function listInquiryPage(q: InquiryListQuery): Promise<InquiryPageView> {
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
export async function fetchInquiryDetail(id: string): Promise<Inquiry> {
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
