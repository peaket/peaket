// SCR-021 등록 정보 수정의 실제 API 값 시험(openapi GET /v1/partner/productions/{productionId}, d5 §6.4).
// 실제 값 → 화면 줄, 목업/미리보기 갈래, 오류 갈래를 순수 함수로 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editModeOf, headerOf, infoRowsOf, pendingFieldsText, problemOf, reviewOf, roundRowsOf } from './edit-live.ts';

const event = (over = {}) => ({
  eventId: '0190f3a1-7c2e-7a00-8000-0000000000e1',
  version: 3,
  pending: false,
  openAt: '2026-11-10T11:00:00.000Z',
  lobbyMinutes: 10,
  entryOpensAt: '2026-12-24T09:30:00.000Z',
  startsAt: '2026-12-24T10:00:00.000Z',
  endsAt: '2026-12-24T12:30:00.000Z',
  reentryAllowed: false,
  lobbyShuffle: true,
  openBatch: true,
  seatAssignment: 'PICK',
  perPersonLimit: 4,
  status: 'SCHEDULED',
  saleStatus: 'ON_SALE',
  soldPercent: 62,
  ...over,
});

const detail = (over = {}) => ({
  productionId: '0190f3a1-7c2e-7a00-8000-000000000001',
  version: 7,
  title: '겨울 콘서트',
  genre: '콘서트',
  ageRating: '만 7세 이상',
  runningMinutes: 120,
  place: { placeId: '0190f3a1-7c2e-7a00-8000-0000000000a1', name: '피켓홀' },
  requestedPlace: null,
  artists: [{ artistId: '0190f3a1-7c2e-7a00-8000-0000000000b1', name: 'LUMEN' }],
  aliases: ['WINTER CONCERT'],
  saleReview: 'APPROVED',
  hasApprovalHistory: true,
  saleApprovedAt: '2026-10-08T00:00:00.000Z',
  rejectionReason: null,
  suspensionReasonCode: null,
  hasPendingRevision: false,
  pendingRevisionFields: [],
  progressStage: 'SALE',
  images: [],
  events: [event()],
  ...over,
});

test('SCR-021 수정 ① 실제 공연 UUID·?state= 없음만 서버 값이고, 목업·미리보기는 지금 보드다', () => {
  assert.equal(editModeOf('0190f3a1-7c2e-7a00-8000-000000000001', undefined), 'live');
  assert.equal(editModeOf('0190f3a1-7c2e-7a00-8000-000000000001', '1단계 기본 정보'), 'preview');
  assert.equal(editModeOf('evt-lumen-2026', undefined), 'preview');
  assert.equal(editModeOf('evt-lumen-2026', '판매 승인됨'), 'preview');
});

test('SCR-021 수정 ② 실제 값으로 머리를 만들고, 재승인·변경 반려를 가른다', () => {
  const head = headerOf(detail());
  assert.equal(head.id, '0190f3a1-7c2e-7a00-8000-000000000001');
  assert.equal(head.name, '겨울 콘서트');
  assert.equal(head.review, 'APPROVED');
  assert.equal(head.firstOpenAt, '11/10(화) 20:00 KST');
  assert.equal(reviewOf(detail({ saleReview: 'SUBMITTED' })), 'RESUBMITTED');
  assert.equal(reviewOf(detail({ saleReview: 'REJECTED' })), 'CHANGE_REJECTED');
  assert.equal(reviewOf(detail({ saleReview: 'SUBMITTED', hasApprovalHistory: false })), 'SUBMITTED');
});

test('SCR-021 수정 ③ 회차 표·등록 정보 줄은 서버 값을 KST로 옮기고 없는 값은 —다', () => {
  const rows = roundRowsOf(detail({ events: [event(), event({ eventId: 'e2', pending: true, version: 1, saleStatus: 'UPCOMING', soldPercent: null })] }));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].openText, '11/10(화) 20:00 KST');
  assert.equal(rows[0].startsText, '12/24(목) 19:00 KST');
  assert.equal(rows[0].doorsText, '18:30 KST');
  assert.equal(rows[0].limitText, '4매');
  assert.equal(rows[0].saleText, '판매 중');
  assert.equal(rows[0].rateText, '62%');
  assert.equal(rows[1].pending, true);
  assert.equal(rows[1].rateText, '—');
  const info = infoRowsOf(detail({ requestedPlace: { name: '새 공연장', address: '서울 예시로 1' }, place: null, runningMinutes: null }));
  assert.equal(info.find((r) => r.label === '공연장').value, '요청: 새 공연장 (서울 예시로 1)');
  assert.equal(info.find((r) => r.label === '러닝타임').value, '—');
  assert.equal(info.find((r) => r.label === '진행 단계').value, '판매');
  assert.equal(pendingFieldsText(detail({ pendingRevisionFields: ['가격', '회차'] })), '가격, 회차');
});

test('SCR-021 수정 ④ 404는 없는 공연, 401은 로그인, 5xx는 문의 번호를 남긴다', () => {
  assert.equal(problemOf({ status: 404 }).kind, 'notfound');
  assert.equal(problemOf({ status: 401 }).kind, 'login');
  assert.equal(problemOf({ status: 403 }).kind, 'forbidden');
  assert.equal(problemOf({ status: 409 }).kind, 'locked');
  assert.deepEqual(problemOf({ status: 500, traceId: 'trace-9' }), {
    kind: 'error',
    text: '공연 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
    traceId: 'trace-9',
  });
  assert.equal(problemOf({ status: 0 }).kind, 'error');
});
