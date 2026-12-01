// SCR-048 판매 중지·재개 요청 모델 시험(LCH-090, ADR-0123, d5 §7.9).
// 사유 코드·다시 열리지 않을 회차·오류 문구(403·409·422·503·5xx)를 순수 함수 바깥 경계로 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mapSaleReviewDetail,
  saleSuspensionCommand,
  saleSuspensionProblem,
  suspensionPastOpenTargets,
  suspensionReasonLabel,
  suspensionTargets,
} from './sale-review.ts';

const detail = (o = {}) => ({
  productionId: 'prd-1',
  title: '가을 야외 페스티벌',
  promoterId: 'prom-1',
  promoterName: '(주)피켓공연',
  status: 'APPROVED',
  reapproval: false,
  submittedAt: null,
  rejectionReason: null,
  seller: null,
  verifiedAt: null,
  placeId: null,
  placeName: '피켓 야외무대',
  requestedPlace: false,
  artists: [],
  accessibleSeatingCheck: true,
  accessibleSeating: null,
  salePolicy: [],
  events: [
    { eventId: 'ev-1', openAt: '2026-10-12T11:00:00.000Z', startsAt: '2026-11-07T10:00:00.000Z', status: 'SCHEDULED', scale: 'LARGE', demandForecastPath: '/v1/ops/events/ev-1/demand-forecast', pgPrimary: 'TOSS', pgFallback: 'PORTONE' },
    { eventId: 'ev-2', openAt: '2026-10-18T11:00:00.000Z', startsAt: '2026-11-08T10:00:00.000Z', status: 'SCHEDULED', scale: 'MEDIUM', demandForecastPath: '/v1/ops/events/ev-2/demand-forecast', pgPrimary: 'TOSS', pgFallback: 'PORTONE' },
    { eventId: 'ev-3', openAt: '2026-10-20T11:00:00.000Z', startsAt: '2026-11-09T10:00:00.000Z', status: 'CANCELLED', scale: null, demandForecastPath: '/v1/ops/events/ev-3/demand-forecast', pgPrimary: null, pgFallback: null },
    { eventId: 'ev-4', openAt: '2026-12-20T11:00:00.000Z', startsAt: '2027-01-09T10:00:00.000Z', status: 'SCHEDULED', scale: 'SMALL', demandForecastPath: '/v1/ops/events/ev-4/demand-forecast', pgPrimary: null, pgFallback: null },
  ],
  suspensionApprovalPending: false,
  payoutAccount: null,
  pgRegistration: null,
  ...o,
});

test('LCH-090 ㉣ 판매 중지 사유 코드는 네 값을 화면 문구로 옮긴다', () => {
  assert.equal(suspensionReasonLabel('SELLER_IDENTITY'), '판매자 신원');
  assert.equal(suspensionReasonLabel('LEGAL_REQUEST'), '법적 요청');
  assert.equal(suspensionReasonLabel('FRAUD_SUSPECTED'), '사기 의심');
  assert.equal(suspensionReasonLabel('OTHER'), '기타');
});

test('LCH-090 ㉣ 판매 중지·재개 대상은 취소되지 않은 회차이고, 오픈 시각이 지난 회차를 따로 센다', () => {
  const d = mapSaleReviewDetail(detail());
  assert.deepEqual(suspensionTargets(d).map((e) => e.eventId), ['ev-1', 'ev-2', 'ev-4']);
  // 2026-11-01 KST: ev-1·ev-2는 오픈 시각이 지났고 ev-4는 아직이다. 취소된 ev-3은 세지 않는다.
  const past = suspensionPastOpenTargets(d, Date.parse('2026-11-01T00:00:00.000Z'));
  assert.deepEqual(past.map((e) => e.eventId), ['ev-1', 'ev-2']);
  assert.deepEqual(suspensionPastOpenTargets(d, Date.parse('2026-09-01T00:00:00.000Z')), []);

  // 이미 시작한 회차는 다시 열 일이 없으므로 경고에서 뺀다
  const started = mapSaleReviewDetail(detail());
  started.events.push({ ...started.events[0], eventId: 'ev-5', openAt: '2026-09-20T11:00:00.000Z', startsAt: '2026-10-01T10:00:00.000Z' });
  assert.deepEqual(suspensionPastOpenTargets(started, Date.parse('2026-11-01T00:00:00.000Z')).map((e) => e.eventId), ['ev-1', 'ev-2']);
});

test('LCH-090 ㉣ 판매 재개 요청은 판매 중지된 공연에서만 취소되지 않은 회차마다 같은 참조로 만든다', () => {
  const d = mapSaleReviewDetail(detail({ status: 'SUSPENDED' }));
  const { commands, issues } = saleSuspensionCommand(d, 'SALE_RESUME', 'OTHER', ' 판매자 신원 확인을 마쳤습니다. ');
  assert.deepEqual(issues, []);
  assert.deepEqual(commands.map((c) => [c.type, c.params.eventId, c.params.reasonCode]), [
    ['SALE_RESUME', 'ev-1', 'OTHER'],
    ['SALE_RESUME', 'ev-2', 'OTHER'],
    ['SALE_RESUME', 'ev-4', 'OTHER'],
  ]);
  assert.equal(new Set(commands.map((c) => c.params.suspensionRef)).size, 1);
  assert.equal(commands[0].reason, '판매자 신원 확인을 마쳤습니다.');

  const notSuspended = saleSuspensionCommand(detail(), 'SALE_RESUME', 'OTHER', '재개');
  assert.deepEqual(notSuspended.commands, []);
  assert.deepEqual(notSuspended.issues, ['판매 중지된 공연만 판매 재개를 요청할 수 있습니다']);

  const notApproved = saleSuspensionCommand(mapSaleReviewDetail(detail({ status: 'SUBMITTED' })), 'SALE_STOP', 'OTHER', '판매자 신원 확인');
  assert.deepEqual(notApproved.commands, []);
  assert.deepEqual(notApproved.issues, ['승인된 공연만 판매 중지를 요청할 수 있습니다']);
});

test('LCH-090 ㉣ 판매 중지·재개 오류는 403·409·422·503·5xx를 서로 다른 문구로 가른다', () => {
  const reauth = saleSuspensionProblem({ status: 403, type: 'reauth-required' });
  assert.equal(reauth.kind, 'forbidden');
  assert.equal(reauth.reload, false);
  assert.match(reauth.message, /다시 인증/);

  const role = saleSuspensionProblem({ status: 403, type: 'command-role-forbidden' });
  assert.equal(role.kind, 'forbidden');
  assert.match(role.message, /operator·commander/);
  assert.notEqual(role.message, reauth.message);

  const cancelled = saleSuspensionProblem({ status: 409, type: 'event-cancelled' });
  assert.equal(cancelled.kind, 'conflict');
  assert.equal(cancelled.reload, true);
  assert.match(cancelled.message, /회차 취소/);

  const inProgress = saleSuspensionProblem({ status: 409, type: 'idempotency-request-in-progress' });
  assert.equal(inProgress.reload, false);
  assert.match(inProgress.message, /처리 중/);

  const invalid = saleSuspensionProblem({ status: 422, type: 'invalid-command' });
  assert.equal(invalid.kind, 'validation');
  assert.equal(invalid.reload, false);
  assert.match(invalid.message, /사유 코드/);

  const unavailable = saleSuspensionProblem({ status: 503, type: 'reauth-unavailable' });
  assert.equal(unavailable.kind, 'server');
  assert.equal(unavailable.reload, false);
  assert.match(unavailable.message, /재인증|서버/);

  const failed = saleSuspensionProblem({ status: 500 });
  assert.equal(failed.kind, 'server');
  assert.notEqual(failed.message, unavailable.message);
});
