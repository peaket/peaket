// 파트너 라이브 홈(/events)의 partner-api 대역 값과 CDP Fetch 부착 함수(CIFIX-WB ⑤·⑦, F-07-12 SCR-062, 소유자 결정 H-4).
// 값은 reflow/partner-mobile.spec.mjs의 HOME_PAGE·HOME_TODO와 같은 모양의 시험용 고정 자료다(화면 코드가 아니다).
// Lighthouse는 Playwright 페이지가 아니라 CDP로 연 자기 탭에서 문서를 열어 budgets/lighthouse.spec.mjs가 만든 탭에 붙인다.
// 그래서 page.route가 아니라 CDP Fetch로 가로챈다. 대역은 파트너 API 출처만 답하고 모르는 경로는 503으로 닫는다.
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

/** 대역이 답하는 경로(그 밖은 503) */
export const HOME_ROUTES = {
  '/v1/partner/productions': HOME_PAGE,
  '/v1/partner/todo-summary': HOME_TODO,
};

/**
 * CORS 머리. 요청의 Origin을 그대로 돌려주고(자격 증명을 쓰는 fetch라 `*`를 쓸 수 없다) credentials를 허용한다.
 * @param {string | undefined} origin
 */
export function corsHeaders(origin) {
  return {
    ...(origin ? { 'access-control-allow-origin': origin } : {}),
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type,if-match,x-requested-with',
    vary: 'Origin',
  };
}

/**
 * 대역의 순수 응답. 순수 함수라 node --test로 따로 시험한다(partner-home.test.mjs).
 * GET이면 목록·할 일에 200과 JSON, OPTIONS면 204와 CORS 머리, 모르는 경로·메서드는 503이다.
 * @param {{method?: string, path: string, origin?: string}} req
 * @returns {{status: number, headers: Record<string, string>, body?: string}}
 */
export function partnerResponse({ method = 'GET', path, origin }) {
  const cors = corsHeaders(origin);
  if (method === 'OPTIONS') return { status: 204, headers: cors };
  const hit = HOME_ROUTES[path];
  if (method !== 'GET' || hit === undefined) {
    return {
      status: 503,
      headers: { ...cors, 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
      body: JSON.stringify({ type: 'about:blank', title: 'Service Unavailable', status: 503 }),
    };
  }
  return {
    status: 200,
    headers: { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    body: JSON.stringify(hit),
  };
}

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
  cdp.on('Fetch.requestPaused', (event) => {
    const url = new URL(event.request.url);
    if (url.origin !== PARTNER_API_ORIGIN) {
      const headers = Object.entries({ ...event.request.headers, ...sessionHeaders('partner') }).map(([name, value]) => ({ name, value }));
      return void cdp.send('Fetch.continueRequest', { requestId: event.requestId, headers }).catch(() => undefined);
    }
    const origin = event.request.headers.Origin ?? event.request.headers.origin;
    const res = partnerResponse({ method: event.request.method, path: url.pathname, origin });
    hits.push({ method: event.request.method, path: url.pathname });
    void cdp
      .send('Fetch.fulfillRequest', {
        requestId: event.requestId,
        responseCode: res.status,
        responseHeaders: Object.entries(res.headers).map(([name, value]) => ({ name, value })),
        ...(res.body === undefined ? {} : { body: Buffer.from(res.body, 'utf8').toString('base64') }),
      })
      .catch(() => {
        // 탭이 닫혀 요청이 사라진 뒤의 응답은 버린다
      });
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
