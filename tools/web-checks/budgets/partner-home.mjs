// 파트너 라이브 홈(/events)의 partner-api 대역 값과 CDP Fetch 부착 함수(CIFIX-WB ⑤·⑦, F-07-12 SCR-062, 소유자 결정 H-4).
// 값은 reflow/partner-mobile.spec.mjs의 HOME_PAGE·HOME_TODO와 같은 모양의 시험용 고정 자료다(화면 코드가 아니다).
// Lighthouse는 Playwright 페이지가 아니라 CDP로 연 자기 탭에서 문서를 열어 budgets/lighthouse.spec.mjs가 만든 탭에 붙인다.
// 그래서 page.route가 아니라 CDP Fetch로 가로챈다. 대역은 파트너 API 출처만 답하고 모르는 경로는 503으로 닫는다.
import { http, HttpResponse } from 'msw';
import { answerRequest } from '../mocks/msw-route.mjs';
import { sessionHeaders } from '../seed-css/apps.mjs';

/** 파트너 앱이 운영 빌드에서 부르는 API 출처(apps/partner/src/shared/config/origins.ts) */
export const PARTNER_API_ORIGIN = 'https://partner-api.peaket.example';

/** 라이브 홈 공연 목록 대역(reflow HOME_PAGE와 같은 값) */
export const HOME_PAGE = {
  items: [
    {
      productionId: '0190f3a1-7c2e-7a00-8000-000000000401',
      title: 'LUMEN 라이브 공연',
      eventCount: 1,
      saleReview: 'APPROVED',
      hasApprovalHistory: true,
      rejectionReason: null,
      suspensionReasonCode: null,
      firstOpenAt: '2026-10-14T11:00:00.000Z',
      saleStatus: 'ON_SALE',
      pgPrimary: null,
      payoutHoldReason: null,
    },
    {
      productionId: '0190f3a1-7c2e-7a00-8000-000000000403',
      title: '가을 뮤지컬 — 이름이 길어도 휴대폰 카드에서 잘리지 않는지 보는 값',
      eventCount: 12,
      saleReview: 'REJECTED',
      hasApprovalHistory: false,
      rejectionReason: '통신판매업 신고번호 누락',
      suspensionReasonCode: null,
      firstOpenAt: '2026-11-02T11:00:00.000Z',
      saleStatus: null,
      pgPrimary: null,
      payoutHoldReason: null,
    },
  ],
  nextCursor: null,
};

/** 라이브 홈 할 일 요약 대역(reflow HOME_TODO와 같은 값) */
export const HOME_TODO = {
  asOf: '2026-12-02T00:00:00.000Z',
  rejectedSaleReviewCount: 1,
  settlementDisputeDueCount: 0,
  settlementDisputeEarliestDueAt: null,
  openGateFlagCount: null,
  pendingStaffInvitationCount: 3,
};

/** 라이브 홈이 부르는 세 경로. 작성 중인 공연은 없는 것으로 둔다. 그 밖은 503이다(answerRequest의 기본) */
export const homeHandlers = [http.get('*/v1/partner/productions', () => HttpResponse.json(HOME_PAGE)), http.get('*/v1/partner/todo-summary', () => HttpResponse.json(HOME_TODO)), http.get('*/v1/partner/drafts', () => HttpResponse.json({ items: [] }))];

/**
 * 탭에 파트너 API 대역을 붙인다. CDP `Fetch.enable`은 이 탭의 요청만 가로채고, Lighthouse가 그 탭에서 문서를 열어도 유지된다.
 * 받은 요청을 hits에 모아 시험이 목록·할 일이 모두 불렸는지 본다.
 * 화면 문서(pageUrl)는 가로채지 않고 세션 쿠키만 더해 그대로 보낸다. 없으면 운영 빌드가 /login으로 넘겨 게시판이 아니라 로그인 화면을 잰다
 * @param {import('puppeteer-core').Page} tab
 * @param {string} pageUrl
 */
export async function attachPartnerApiStub(tab, pageUrl) {
  const cdp = await tab.createCDPSession();
  /** @type {{method: string, path: string}[]} */
  const hits = [];
  const fulfill = async ({ requestId, request }) => {
    const response = await answerRequest(new Request(request.url, { method: request.method, headers: request.headers }), homeHandlers);
    await cdp.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: response.status,
      responseHeaders: [...response.headers].map(([name, value]) => ({ name, value })),
      body: Buffer.from(await response.arrayBuffer()).toString('base64'),
    });
  };
  const sendWithSession = ({ requestId, request }) => {
    const headers = Object.entries({ ...request.headers, ...sessionHeaders('partner') }).map(([name, value]) => ({ name, value }));
    return cdp.send('Fetch.continueRequest', { requestId, headers });
  };
  cdp.on('Fetch.requestPaused', (event) => {
    const url = new URL(event.request.url);
    const isPartnerApi = url.origin === PARTNER_API_ORIGIN;
    if (isPartnerApi) hits.push({ method: event.request.method, path: url.pathname });
    // 탭이 닫혀 요청이 사라진 뒤의 답은 버린다
    void (isPartnerApi ? fulfill(event) : sendWithSession(event)).catch(() => undefined);
  });
  await cdp.send('Fetch.enable', {
    patterns: [
      { urlPattern: `${PARTNER_API_ORIGIN}/*`, requestStage: 'Request' },
      { urlPattern: pageUrl, resourceType: 'Document', requestStage: 'Request' },
    ],
  });
  return {
    hits,
    async close() {
      await cdp.send('Fetch.disable').catch(() => undefined);
      await cdp.detach().catch(() => undefined);
    },
  };
}
