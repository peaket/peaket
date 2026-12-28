// 호스트 개발 스택(dev-stack.mjs)을 켤 때 대기열 Redis의 순번 기록에서 지울 것을 고른다. 순수 함수만 둔다(시험이 바로 부른다).
// 받은 대기표는 브라우저에 남는다. 그래서 판매 중인 회차의 순번을 지우면, 그 대기표를 든 화면은 오지 않을 차례를 끝없이 기다린다(2026-12-28).

const EVENT_KEY = /^q:\{event:([^}]+)\}:(.+)$/;
const PERSON_KEY = /^q:(?:adm|dup):\{[^}]*\}:(.+)$/;
const PLATFORM_KEY = /^q:\{admission\}:(?:leader|events|ctl)$/;

/**
 * 지울 키.
 * - 스냅샷을 막 부었으면(restored) 순번 기록이 스냅샷을 뜬 무대의 것이라 모두 지운다.
 * - 아니면 아직 오픈 전인 시드 회차(notYetOpen) 것만 지운다. 켤 때마다 오픈 시각이 뒤로 밀려, 옛 오픈 시각의 로비·셔플 기록이 맞지 않는다.
 * 리더 세대(q:{admission}:leader)는 회차마다 둔 세대와 짝이라 따로 지우지 않는다. 회차 일정 사본(cfg)은 늘 남긴다.
 */
export function staleQueueKeys(keys, { restored, notYetOpen }) {
  const resetEvents = new Set(notYetOpen);
  return keys.filter((k) => {
    if (PLATFORM_KEY.test(k)) return restored;
    const event = EVENT_KEY.exec(k);
    if (event) return event[2] !== 'cfg' && (restored || resetEvents.has(event[1]));
    const person = PERSON_KEY.exec(k);
    return person !== null && (restored || resetEvents.has(person[1]));
  });
}

/** 시드 공연(devContentPlan의 productions) 가운데 now에 아직 오픈 전인 회차 ID */
export function notYetOpenEventIds(productions, now) {
  return productions.filter((p) => p.openAt.getTime() > now.getTime()).map((p) => p.eventId);
}

/**
 * 시드의 매진 표시를 넣는 Redis 명령. 판매 상태가 이미 있으면 덮어쓰지 않는다:
 * queue-svc는 판(saleVersion)이 더 클 때만 상태를 바꾸므로, 덮어쓰면 매진이 풀리지 않고 기다리던 사람이 '매진' 화면으로 끝난다.
 */
export function soldOutNoticeCommands(eventId, expireAtMs) {
  const key = `q:{event:${eventId}}:notice`;
  return [
    ['HSETNX', key, 'saleState', 'SOLD_OUT'],
    ['HSETNX', key, 'soldOutTiers', '[]'],
    ['PEXPIREAT', key, String(expireAtMs)],
  ];
}
