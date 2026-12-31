// 유보석(기획사가 판매에서 빼 둔 좌석)과 추가 오픈(ADR-0707·0710·0711). 등록·취소·풀기는 모두 파트너의 진짜 API다.
import { FlowHttpError } from './http.mjs';
import { lit } from './stage.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 추가 오픈은 5분 단위이고 24시간 뒤보다 늦어야 한다. 다른 공연의 오픈과 겹치면 서버가 권하는 시각으로 다시 보낸다 */
const STEP_MS = 5 * MINUTE;
const NOTICE_MS = 24 * HOUR;
const SLOT_TRIES = 5;

const eventPath = (event) => `/v1/partner/events/${event.eventId}`;

/** 추가 오픈을 정할 수 있는 회차 시각. 판매가 이틀 넘게 열려 있어야 한다(판매 종료는 공연 시작 24시간 전) */
export function longSaleSchedule(nowMs) {
  const startsAt = nowMs + 74 * HOUR;
  const iso = (ms) => new Date(ms).toISOString();
  return { entryOpensAt: iso(startsAt - 2 * HOUR), startsAt: iso(startsAt), endsAt: iso(startsAt + 2 * HOUR) };
}

/** 지금 정할 수 있는 가장 이른 추가 오픈 시각. 요청이 닿는 사이 24시간 안으로 들어오지 않게 1분을 더 본다 */
export const earliestExtraOpen = (nowMs) => Math.ceil((nowMs + NOTICE_MS + MINUTE) / STEP_MS) * STEP_MS;

/**
 * 유보석을 뺀 판매 숫자(ADR-0713 결정 6). 판매할 수 있는 좌석 = 전체 − 유보석, 판매율은 내림이다. 팔 좌석이 없으면 판매율도 없다
 * @param {{ total: number, sold: number, reserved: number }} seats
 */
export function salesWithoutReserved({ total, sold, reserved }) {
  const sellable = total - reserved;
  return { remaining: sellable - sold, soldPercent: sellable === 0 ? null : Math.floor((sold * 100) / sellable) };
}

export const reservedBoard = async (partner, event) => (await partner.client.call('유보석 보기', `GET ${eventPath(event)}/reserved-seats`)).body;

export async function reserveSeats(partner, event, seatIds) {
  return (await partner.client.call('좌석 유보', `POST ${eventPath(event)}/reserved-seats`, { body: { seatIds, reason: 'PROMOTER', note: '흐름 시험' }, expected: [201] })).body.items;
}

/** 자동으로 풀 시각을 정한다. null이면 지운다 */
export const scheduleRelease = (partner, event, reservationIds, releaseAt) =>
  partner.client.call('유보석을 풀 시각', `PUT ${eventPath(event)}/reserved-seat-schedule`, { body: { reservationIds, releaseAt } });

export const listExtraOpens = async (partner, event) => (await partner.client.call('추가 오픈 목록', `GET ${eventPath(event)}/extra-opens`)).body.items;

/** 응답을 그대로 준다. expected를 주지 않으면 성공만 받는다 */
export const postExtraOpen = (partner, event, opensAt, { expected } = {}) => partner.client.call('추가 오픈 등록', `POST ${eventPath(event)}/extra-opens`, { body: { opensAt }, expected });
export const cancelExtraOpen = (partner, event, { expected } = {}) => partner.client.call('추가 오픈 취소', `POST ${eventPath(event)}/extra-open-cancellations`, { expected });

/** 가장 이른 때로 추가 오픈을 정한다. 다른 공연의 오픈이나 정비 시간과 겹치면 서버가 권한 시각을 쓴다 */
export async function scheduleExtraOpen(partner, event) {
  let opensAtMs = earliestExtraOpen(Date.now());
  for (let tries = 1; ; tries += 1) {
    try {
      return (await postExtraOpen(partner, event, new Date(opensAtMs).toISOString())).body;
    } catch (e) {
      const suggested = e instanceof FlowHttpError ? Date.parse(e.body?.suggestedOpenAt ?? '') : NaN;
      if (Number.isNaN(suggested) || tries === SLOT_TRIES) throw e;
      opensAtMs = suggested;
    }
  }
}

/** 대기열이 가진 추가 오픈 시각과 입장을 멈추기 시작하는 시각. 0이면 예정이 없다 */
export function queueExtraOpen(stage, event) {
  const [opensAtMs, holdFromMs] = stage.valkey('HMGET', `q:{event:${event.eventId}}:cfg`, 'extraOpenAtMs', 'extraOpenHoldFromMs').split(/\r?\n/).map(Number);
  return { opensAtMs, holdFromMs };
}

/**
 * 정해 둔 추가 오픈을 가까운 시각으로 당긴다. 규칙이 24시간 앞을 요구해 그대로는 하루를 기다려야 한다. 예정의 시각만 DB에서 고치고,
 * 같은 시각으로 등록을 다시 눌러(대기열에 닿지 못했을 때의 길) 대기열에 알리는 일은 서버가 하게 한다
 */
export async function pullForward({ stage, results, partner, event, opensAt }) {
  stage.write(
    'core',
    `update event_extra_open set opens_at = ${lit(opensAt)}::timestamptz where event_id = ${lit(event.eventId)} and status = 'SCHEDULED';
     update event e set version = greatest(e.version, (select p.sale_policy_version from production p where p.id = e.production_id)) + 1 where e.id = ${lit(event.eventId)};`,
  );
  results.adjusted('core DB event_extra_open·event: 추가 오픈 시각만 내일에서 몇 분 뒤로 당김(등록 규칙이 24시간 앞을 요구함)');
  return (await postExtraOpen(partner, event, opensAt)).body;
}
