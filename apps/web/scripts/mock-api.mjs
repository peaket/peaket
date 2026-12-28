// 계약 모양 가짜 API(ADR-0199 결정 2, BUILD_ORDER HOT-300). 로컬 개발·브라우저 확인 전용이다. 운영·CI 배포에는 쓰지 않는다.
// 서버가 아직 없는 화면 경로를 고정 자료(scripts/mock-api/fixtures/cards.json)로 답한다. 응답이 계약 Zod를 지나는지는 mock-api.test.mjs가 본다.
// - 127.0.0.1에만 묶는다. 소비자 웹 출처 하나에만 자격 증명 포함 CORS를 연다(PEAKET_WEB_ORIGIN, 기본 http://localhost:3000)
// - 상태 바꾸기: GET /__mock/state?home=normal|empty&ranking=normal|stale|old|missing&fan=member|unverified|pending|closing|guest&detail=normal|suspended&verify=popup|redirect|down (화면 상태를 보려고)
//   대기열(ADR-0207): queue=on-sale|paused|all-held|sold-out|ended, queueEntry=normal|batching|busy|down|other-device|already-admitted|not-open|preverify-invalid|sale-eligibility|sold-out|ended|verify,
//   queueAdmit=normal|soon|verifying|restricted|unauthorized|duplicate|expired|expired-final|removed|sold-out|ended|down, queueAhead(처음 앞 인원)·queueRate(1초에 지나는 번호)·queueRemoved(빠진 번호 수)·queueBanner·queueSeats, queueReset=1
//   로비(ADR-0208): queueOpenIn(오픈까지 남은 초, 정한 순간에 고정한다. 빈 값이면 고정 자료 일정), queueLobby=normal|verify|other-device|identity|sale-eligibility|human-fail|busy|down|unauthorized,
//   queueShuffle=normal|late|never|missing, 셔플 검증 정보의 공시(ADR-0239) queueProof=normal|matched|emergency|disguised|redisclosed|invalid-emergency|invalid-redisclosures, 사전 검증(ADR-0211) queuePreverify=normal|identity|not-found|down|unauthorized, 매진 등급(ADR-0212) queueSoldOutTiers=tier-r,…
//   검사 기록(ADR-0217): GET /__mock/requests(메서드·경로·출처·시각·끊긴 시각), logReset=1, 진입 멈춤 queueEntry=hang, 200 상태 파일 Retry-After queueStateRetryAfter=<초>
//   추가 검증(SCR-009, ADR-0259) GET·POST /v1/queues/{회차}/verification: queueVerify=verifying|accepted|accepted-after|rejected|not-verifying|none|identity,
//   queueVerifySubmit=normal|after|challenge-failed|reverify|mismatch|limited|down|not-verifying|blocked|ended(normal·after의 첫 제출은 REVERIFY_REQUIRED), queueVerifyAppeal=normal|down
//   좌석맵 파일(ADR-0216·0223) GET /v1/events/{회차}/seatmap-layouts/{1|2|3}.json(1은 8석 자리 파일, 2·3은 실제 배치). 입장 확정·대기 상태 파일은 판 2를 준다
//   홀드·구매 세션 나가기(ADR-0225): 서명을 실제로 확인한다. hold=normal|race|recent|limit|paused|ended|down|no-match|session-ended|signature-invalid|admission-invalid|seq-reused. 주문(ADR-0228): GET /v1/holds/{id}, POST /v1/orders, order=normal|no-id|restricted|hold-gone|other-tab|paused|sale-ended|consent-outdated|down. 접수(ADR-0229): POST /v1/orders/{id}/payment-acceptance, accept=normal|mismatch|already|attempt|expired|down. 결과(ADR-0230): GET /v1/orders/{id}/payment-status, GET /v1/tickets, pay=normal|checking|issuing|unknown|compensated|declined|taken|deposit|expired|gone|unauthorized
//   좌석 스냅샷(ADR-0224) GET /v1/events/{회차}/seatmap-snapshot: 입장 토큰 필수, 첫 사용에 임시 공개키 필수. seatSnapshot=expired(이름 있는 401)|cookie(이름 없는 401)|down(503)|newer(판 3)
//   좌석 스트림 대역(BAT-182, HOT-357, docs/frontend.md §4.4.1): WS /v1/events/{회차}/seats/stream. 상태 바꾸기 GET /__mock/seat-state?op=delta&section=0&seat=3&state=1 | op=close&code=4401 | op=interval&ms=1000 | op=reset, 기록 GET /__mock/seat-stream
//   예매 제한(ADR-0213) restriction=none|active|overdue|fraud(GET /v1/booking-restrictions/me), 알림 신청 subscribe=normal|limit|busy|ended(422·429·410)
//   판매 단계(ADR-0272 결정 3, HOT-346) detailSale=none|presale-before|presale-now: 공연 상세 salePhases가 없음 · 오픈부터 1시간 PRESALE 뒤 GENERAL ·
//   지금이 든 PRESALE(정한 순간부터 1시간 뒤까지) 뒤 GENERAL. 팬별 판매 자격 GET /v1/events/{회차}/sale-eligibility eligibility=eligible|ineligible|down
//   (eligible은 PRESALE도 대상, ineligible은 PRESALE만 대상 아님, down은 503. 비로그인 fan=guest면 401). 명단 밖 403은 queueLobby·queueEntry=sale-eligibility
//   verification=valid|soon|expired|unknown: 본인확인의 유효기간(ADR-0631)
//   fan: member 본인확인 완료 · unverified 본인확인 전 · pending 가입 완료 화면(SCR-005) 전 · closing 만 14세 미만 결과로 정리 중 · guest 비로그인(팬 경로 401). 팬 계정 요약 GET /v1/identity/me(ADR-0202)
//   입장용 휴대폰 등록(ADR-0336, BAT-350, ADR-0363) POST /v1/tickets/{티켓}/device-keys: deviceKey=normal|mismatch|down|reauth|reissue|booth|not-found|invalid, deviceKeyReset=1(scripts/mock-api/tickets/handlers.ts)
// - 파생본 이미지 주소(/img/{이름}/{폭}.{avif|webp})에는 자리 그림(SVG)을 낸다
// - 공연 상세(GET /v1/events/{eventId}, ADR-0200)는 고정 자료 카드의 모든 회차를 답하고 그 밖은 404다.
//   detail=suspended면 모두 410 event-suspended(한 번 공개된 뒤 판매 중지, ADR-0200 결정 3)
// - 휴대폰 본인확인(/v1/identity/verifications*)의 기관 창은 정본의 모의 기관(services/identity-svc/scripts/mock-idv.mjs)이다.
//   창 주소는 PEAKET_TEST_VERIFICATION_URL(기본 http://127.0.0.1:4020/verify), 모의 기관은 PEAKET_ENV=local
//   PEAKET_TEST_VERIFICATION_RETURN_URL=http://localhost:3000/verify/return node services/identity-svc/scripts/mock-idv.mjs 4020으로 띄운다
// - 시연 목록(소유자가 직접 눌러 보는 공연 34개): startMockApi({ catalog: 'demo' }) 또는 PEAKET_MOCK_CATALOG=demo(scripts/mock-api/demo.mjs). 기본은 고정 자료다
// 실행: node scripts/mock-api.mjs [포트, 기본 4010]
//   소비자 웹은 PEAKET_API_ORIGIN·NEXT_PUBLIC_API_ORIGIN=http://127.0.0.1:4010, PEAKET_DEV_STATIC_ORIGIN=http://127.0.0.1:4010,
//   PEAKET_CSP_ORIGINS='{"api":"http://127.0.0.1:4010","img":"http://127.0.0.1:4010"}'로 띄운다(apps/README.md)
import { fileURLToPath } from 'node:url';
import { moveFixtures } from './mock-api/fixtures/cards.ts';
import { startMockApi } from './mock-api/server.ts';

export { startMockApi };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.argv[2] ?? 4010);
  moveFixtures();
  await startMockApi({ port });
  console.log(`가짜 API${process.env.PEAKET_MOCK_CATALOG === 'demo' ? '(시연 목록)' : ''}: http://127.0.0.1:${port} (상태 바꾸기 /__mock/state?home=empty&ranking=stale&fan=guest)`);
}
