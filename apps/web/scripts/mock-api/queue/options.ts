// /__mock/state로 바꾸는 대기열 옵션과 기본값
export const QUEUE_DEFAULTS = {
  /** 판매 상태: on-sale | paused | all-held | sold-out | ended */
  queue: 'on-sale',
  /** 진입: normal | batching | busy | down | other-device | already-admitted | not-open | preverify-invalid | sale-eligibility | sold-out | ended | verify | hang(답하지 않음, ADR-0217) */
  queueEntry: 'normal',
  /** 입장 확정: normal | soon | verifying | restricted | unauthorized | duplicate | expired | expired-final | removed | sold-out | ended | down */
  queueAdmit: 'normal',
  /** 처음 앞 인원 */
  queueAhead: '30',
  /** 1초에 지나는 번호 */
  queueRate: '2',
  /** 빠진 번호 수 */
  queueRemoved: '0',
  queueBanner: '',
  queueSeats: '',
  /** 로비 참가: normal|verify|other-device|identity|identity-expired|sale-eligibility(판매 자격 명단 밖 403, ADR-0272 결정 4)|human-fail|busy|down|unauthorized */
  queueLobby: 'normal',
  /** 셔플 결과 파일: normal(오픈 3초 뒤 게시)|late(43초 뒤)|never|missing(내 참가 토큰이 목록에 없음) */
  queueShuffle: 'normal',
  /** 셔플 검증 정보의 로비 구간 공시(ADR-0239): normal(결과 파일 합성)|matched(⑥ 일치)|emergency(비콘 없이 비상 셔플, ⑥ 주의)|disguised(비상 셔플을 일반으로 위장, ⑥ 차단)|redisclosed(라운드 다시 공시)|invalid-emergency|invalid-redisclosures(읽지 못한 칸) */
  queueProof: 'normal',
  /** 사전 검증(공연 상세): normal|identity|identity-expired|not-found|down|unauthorized. queue-svc는 사람 확인 실패·위험 판정 장애에도 토큰을 준다(ADR-0211 결정 4) */
  queuePreverify: 'normal',
  /** 매진된 등급 ID(쉼표, 대기 상태 파일 soldOutTiers, 자동 배정 희망 조건 경고, ADR-0212) */
  queueSoldOutTiers: '',
  /** 200 대기 상태 파일에 실을 Retry-After 초(브라우저는 무시해야 한다, FE-T4, ADR-0217). 빈 값이면 싣지 않는다 */
  queueStateRetryAfter: '',
  /**
   * 추가 검증 상태(GET …/verification, ADR-0259): verifying(추가 검증 중)|accepted(CS 인정: PASSED·passedVia APPEAL, 차례 전)|accepted-after(인정, 차례 지남: graceUntil)
   * |rejected(CS 기각: BLOCKED)|not-verifying(대기 참여는 있지만 추가 검증 중이 아님 409)|none(대기 참여 없음 404)|identity(본인확인 전 403).
   * 입장 확정 queueAdmit=verifying은 추가 검증 중일 때만 VERIFYING이고, 기각이면 입장 확정·제출이 410 queue-ticket-removed + removeReason BLOCKED다
   */
  queueVerify: 'verifying',
  /**
   * 추가 검증 제출(challengeToken): normal(통과, 차례 전)|after(통과, 차례 지남: graceUntil, 입장 확정이 차례를 기다리지 않는다)|challenge-failed|reverify|mismatch|limited(429 한 번)|down(503 한 번)|not-verifying(409)|blocked|ended(410).
   * normal·after의 첫 제출은 REVERIFY_REQUIRED다(이 가짜 API는 본인확인 재통과를 모른다: 화면은 토큰을 받자마자 보내 보고, ③을 마친 뒤 다시 보낸다, ADR-0259 결정 12)
   */
  queueVerifySubmit: 'normal',
  /** 이의(appeal): normal(202, 처음 값)|down(건 요청 발행 실패 503 한 번) */
  queueVerifyAppeal: 'normal',
};

export type QueueOptions = typeof QUEUE_DEFAULTS;
type NumericOption = 'queueAhead' | 'queueRate' | 'queueRemoved' | 'queueSeats';

/** 숫자 옵션. 숫자가 아니거나 음수면 기본값 */
export function numberOf(options: QueueOptions, name: NumericOption) {
  const value = Number(options[name]);
  return Number.isFinite(value) && value >= 0 ? value : Number(QUEUE_DEFAULTS[name]);
}
