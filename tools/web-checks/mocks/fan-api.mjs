// 팬 API(운영 빌드가 부르는 https://api.peaket.example) 대역이 함께 쓰는 것. 화면마다 다른 답은 그 검사가 처리기로 더한다
import { MOCK_API_ORIGIN } from '../seed-css/apps.mjs';
import { routeToMsw } from './msw-route.mjs';

/** 운영 빌드의 팬 API 출처(apps/web/src/shared/config/origins.ts의 기본값. 검사 빌드는 NEXT_PUBLIC_API_ORIGIN을 주지 않는다) */
export const FAN_API_ORIGIN = 'https://api.peaket.example';

const DAY = 24 * 3_600_000;
const HOUR = 3_600_000;

/**
 * 팬 API 요청을 처리기로 답한다. 맡은 처리기가 없으면 일시 장애(503)다.
 * 모든 화면이 계정 요약을 부르는데, 없는 주소로 나간 요청의 실패를 엔진마다 다르게 보고해(Firefox BiDi는 페이지 오류로 올린다) 처리기가 없어도 건다.
 * 비로그인(401)으로 답하면 개인 화면(/my/…)이 로그인 화면으로 보내 검사가 바뀐다.
 * 페이지나 브라우저 문맥에 단다. 문맥에 달면 서비스 워커가 맡은 요청까지 받는다
 * @param {import('@playwright/test').Page | import('@playwright/test').BrowserContext} page
 * @param {import('msw').HttpHandler[]} [handlers]
 */
export const mockFanApi = (page, handlers = [], o) => routeToMsw(page, `${FAN_API_ORIGIN}/**`, handlers, o);

/** 검사 서버로 띄운 가짜 API의 답을 그대로 옮긴다. CORS 머리는 개발 서버 출처용이라 버린다 */
export async function answerFromMockApi({ request }) {
  const { pathname, search } = new URL(request.url);
  const headers = [...request.headers].filter(([name]) => name.startsWith('x-') || name === 'accept');
  const answer = await fetch(`${MOCK_API_ORIGIN}${pathname}${search}`, { method: request.method, headers });
  const kept = ['content-type', 'cache-control', 'retry-after'].filter((name) => answer.headers.has(name)).map((name) => [name, answer.headers.get(name)]);
  return new Response(answer.body, { status: answer.status, headers: [...kept, ['access-control-expose-headers', 'retry-after']] });
}

/** 월렛 목록의 표 한 장(MyTicket, offline-gate §2 '무엇을 싣나'). 이레 뒤 공연이다 */
export function walletTicket({ ticketId, eventId, status = 'ISSUED', admissionKeyId = null }) {
  const startsAt = new Date(Date.now() + 7 * DAY).toISOString();
  return { ticketId, eventId, status, transferLocked: false, eventStartsAt: startsAt, cancelDeadline: startsAt, receivedFromNickname: null, admissionKeyId };
}

/** 월렛 카드가 읽는 회차 요약(EventSummary). isEntryOpen이면 입장이 30분 전에 시작됐다 */
export function eventSummary({ eventId, title, isEntryOpen = false }) {
  const startsAt = Date.now() + (isEntryOpen ? HOUR / 2 : 7 * DAY);
  return {
    eventId,
    title,
    startsAt: new Date(startsAt).toISOString(),
    sellerName: '주식회사 피켓 시험',
    placeName: '시험 공연장',
    entryOpensAt: new Date(startsAt - HOUR).toISOString(),
    endsAt: new Date(startsAt + 3 * HOUR).toISOString(),
  };
}
