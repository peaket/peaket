// FE-T27 파트너 판매 현황 대역의 순수 응답. 화면이 부르는 공연 개요와 회차의 live-snapshot만 답하고, 모르는 경로는 503으로 닫는다.
// 모양은 docs/api/openapi.yaml의 PartnerProductionDetail·LiveSnapshot이다. 값은 시각의 함수라 대역이 들고 있는 것이 없다.
import { corsHeaders } from '../budgets/partner-home.mjs';

const MIN = 60_000;
/** 분당 판매 점 수. 처음부터 계약의 상한이라 점이 느는 것이 힙 기울기에 섞이지 않는다 */
const MINUTE_POINTS = 180;
const MINUTES_PER_DAY = 1_440;
const CAPACITY = 30_000;

export const PARTNER_PRODUCTION_ID = '0190f3a1-7c2e-7a00-8000-000000000401';
const EVENT_IDS = ['0190f3a1-7c2e-7a00-8000-000000000411', '0190f3a1-7c2e-7a00-8000-000000000412'];

const iso = (ms) => new Date(ms).toISOString();

const overview = {
  productionId: PARTNER_PRODUCTION_ID,
  version: 3,
  title: 'LUMEN 라이브 공연',
  genre: '콘서트',
  ageRating: null,
  runningMinutes: 120,
  place: null,
  requestedPlace: null,
  artists: [{ artistId: null, name: 'LUMEN' }],
  aliases: [],
  saleReview: 'APPROVED',
  hasApprovalHistory: true,
  saleApprovedAt: '2026-11-20T03:00:00.000Z',
  rejectionReason: null,
  suspensionReasonCode: null,
  hasPendingRevision: false,
  pendingRevisionFields: [],
  progressStage: 'SALE',
  images: [],
  events: EVENT_IDS.map((eventId, i) => ({
    eventId,
    version: 1,
    pending: false,
    openAt: '2026-12-01T11:00:00.000Z',
    startsAt: `2027-03-2${i}T09:00:00.000Z`,
    endsAt: `2027-03-2${i}T11:00:00.000Z`,
    status: 'SCHEDULED',
    saleStatus: 'ON_SALE',
    soldPercent: 40,
  })),
};

/** 그 1분 동안 판 좌석(4~10석) */
const soldIn = (minute, eventIndex) => 4 + ((minute * 3 + eventIndex) % 7);

/** 1분마다 바뀌는 전체 상태. 누적은 하루(UTC)마다 처음으로 돌아가 잔여석이 0 밑으로 내려가지 않는다 */
function snapshot(eventIndex, nowMs) {
  const minute = Math.floor(nowMs / MIN);
  let sold = 10_000;
  for (let m = minute - (minute % MINUTES_PER_DAY); m <= minute; m += 1) sold += soldIn(m, eventIndex);
  const remaining = CAPACITY - sold;
  const sectionA = Math.floor(remaining / 3);
  return {
    asOf: iso(minute * MIN),
    nextUpdateAt: iso((minute + 1) * MIN),
    sold,
    remaining,
    projectedSoldOutAt: null,
    waiting: 1_200 + (minute % 300),
    queueEntries: 50_000 + (minute % MINUTES_PER_DAY),
    sections: [
      { sectionId: 'A', remaining: sectionA },
      { sectionId: 'B', remaining: remaining - sectionA },
    ],
    soldPerMinute: Array.from({ length: MINUTE_POINTS }, (_, i) => {
      const m = minute - MINUTE_POINTS + 1 + i;
      return { minute: iso(m * MIN), sold: soldIn(m, eventIndex) };
    }),
  };
}

/** 그 경로의 본문. 모르는 경로면 undefined */
function bodyOf(path, nowMs) {
  if (path === `/v1/partner/productions/${PARTNER_PRODUCTION_ID}`) return overview;
  const index = EVENT_IDS.findIndex((id) => path === `/v1/partner/events/${id}/live-snapshot`);
  return index < 0 ? undefined : snapshot(index, nowMs);
}

/**
 * @param {{ method: string, path: string, origin?: string, nowMs: number }} req
 * @returns {{ status: number, headers: Record<string, string>, body?: string }}
 */
export function partnerLiveResponse({ method, path, origin, nowMs }) {
  const common = { ...corsHeaders(origin), 'cache-control': 'no-store' };
  if (method === 'OPTIONS') return { status: 204, headers: common };
  const body = method === 'GET' ? bodyOf(path, nowMs) : undefined;
  if (body === undefined) {
    return { status: 503, headers: { ...common, 'content-type': 'application/problem+json' }, body: JSON.stringify({ type: 'about:blank', title: 'Service Unavailable', status: 503 }) };
  }
  return { status: 200, headers: { ...common, 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) };
}
