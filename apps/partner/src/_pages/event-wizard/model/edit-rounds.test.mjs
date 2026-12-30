// 등록 정보 고치기의 회차 시각 고치기(openapi PATCH /v1/partner/events/{eventId}, ADR-0507 결정 1·4, 계획 WI-16·WI-19).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { addedRoundDraft, canDeleteRound, lockedFields, roundCreateBody, roundDeleteProblemOf, roundDraftOf, roundLock, roundPatch, roundSaveProblemOf, validateAddedRound, validateRoundEdit } from './edit-rounds.ts';

const TZ = process.env.TZ;
afterEach(() => {
  if (TZ === undefined) delete process.env.TZ;
  else process.env.TZ = TZ;
});

const NOW = Date.parse('2026-12-01T12:00:00+09:00');
/** 서버 값(UTC). 한국 시각으로 오픈 12-10 20:00, 공연 12-24 19:00~21:00, 입장 18:00 */
const event = (o = {}) => ({
  eventId: '3f0c5a52-7b1e-4c39-9d57-0a6f1f3f2b11',
  version: 7,
  pending: false,
  openAt: '2026-12-10T11:00:00.000Z',
  lobbyMinutes: 10,
  entryOpensAt: '2026-12-24T09:00:00.000Z',
  startsAt: '2026-12-24T10:00:00.000Z',
  endsAt: '2026-12-24T12:00:00.000Z',
  reentryAllowed: false,
  lobbyShuffle: true,
  openBatch: true,
  seatAssignment: 'PICK',
  perPersonLimit: 4,
  virtualAccountAllowed: true,
  pendingChange: null,
  status: 'SCHEDULED',
  saleStatus: null,
  ...o,
});
const cells = ({ openAt, startsAt, entryOpensAt, endsAt }) => ({ openAt, startsAt, entryOpensAt, endsAt });

test('WI-19 ① 서버 시각을 한국 시각 칸 값으로 바꾸고 기기 시간대를 타지 않으며, 없는 입장 시작은 빈 칸이다', () => {
  for (const tz of ['Asia/Seoul', 'America/New_York']) {
    process.env.TZ = tz;
    const d = roundDraftOf(event());
    assert.deepEqual(cells(d), { openAt: '2026-12-10T20:00', startsAt: '2026-12-24T19:00', entryOpensAt: '2026-12-24T18:00', endsAt: '2026-12-24T21:00' }, tz);
    assert.equal(d.key, event().eventId);
  }
  assert.equal(roundDraftOf(event({ startsAt: '2026-12-31T15:30:00Z' })).startsAt, '2027-01-01T00:30');
  assert.equal(roundDraftOf(event({ entryOpensAt: null })).entryOpensAt, '');
});

test('WI-19 ② 바뀐 칸만 한국 시각 그대로 본문에 담고, 바뀐 것이 없으면 빈 본문이다', () => {
  const before = roundDraftOf(event());
  assert.deepEqual(roundPatch(before, { ...before }), {});
  assert.deepEqual(roundPatch(before, { ...before, openAt: '2026-12-11T20:00' }), { openAt: '2026-12-11T20:00:00+09:00' });
  assert.deepEqual(roundPatch(before, { ...before, startsAt: '2026-12-25T19:00', endsAt: '2026-12-25T21:00', entryOpensAt: '2026-12-25T18:00' }), {
    startsAt: '2026-12-25T19:00:00+09:00',
    endsAt: '2026-12-25T21:00:00+09:00',
    entryOpensAt: '2026-12-25T18:00:00+09:00',
  });
  // 재입장은 입장 정책 화면이 맡아 싣지 않는다
  assert.deepEqual(roundPatch(before, { ...before, reentryAllowed: true }), {});
});

test('WI-21 화면 ① 시각이 아닌 칸도 바뀐 것만 담고, 정렬 방식은 서버의 두 설정으로 바꾼다', () => {
  const before = roundDraftOf(event());
  assert.deepEqual([before.queueOrder, before.seatAssignment, before.perPersonLimit, before.virtualAccountAllowed], ['HYBRID', 'PICK', 4, true]);
  assert.deepEqual(roundPatch(before, { ...before, queueOrder: 'FIFO' }), { lobbyShuffle: false, openBatch: true });
  assert.deepEqual(roundPatch(before, { ...before, queueOrder: 'PREQUEUE_SHUFFLE', lobbyMinutes: 30, seatAssignment: 'AUTO', perPersonLimit: 2, virtualAccountAllowed: false }), {
    lobbyShuffle: true, openBatch: false, lobbyMinutes: 30, seatAssignment: 'AUTO', perPersonLimit: 2, virtualAccountAllowed: false,
  });
  // 가상계좌 칸이 없던 옛 서버의 답은 받는 것으로 읽는다
  assert.equal(roundDraftOf(event({ virtualAccountAllowed: undefined })).virtualAccountAllowed, true);
});

test('WI-21 화면 ② 승인을 기다리는 고침이 있으면 그 값에서 이어 고친다', () => {
  const draft = roundDraftOf(event({ pendingChange: { endsAt: '2026-12-24T13:00:00.000Z', perPersonLimit: 2, lobbyShuffle: false } }));
  assert.deepEqual([draft.endsAt, draft.perPersonLimit, draft.queueOrder, draft.startsAt], ['2026-12-24T22:00', 2, 'FIFO', '2026-12-24T19:00']);
});

test('WI-21 화면 ③ 더할 회차는 시각을 비우고 앞 회차의 설정을 따르며, 모든 칸을 보낸다', () => {
  const draft = addedRoundDraft(event({ lobbyMinutes: 20, lobbyShuffle: false, seatAssignment: 'AUTO', perPersonLimit: 2, virtualAccountAllowed: false, reentryAllowed: true }));
  assert.deepEqual(cells(draft), { openAt: '', startsAt: '', entryOpensAt: '', endsAt: '' });
  assert.deepEqual(validateAddedRound(draft, '120', NOW).map((x) => x.field).sort(), ['endsAt', 'entryOpensAt', 'openAt', 'startsAt']);
  const filled = { ...draft, openAt: '2026-12-10T20:00', startsAt: '2026-12-24T19:00', entryOpensAt: '2026-12-24T18:00', endsAt: '2026-12-24T21:00' };
  assert.deepEqual(validateAddedRound(filled, '120', NOW), []);
  assert.deepEqual(roundCreateBody(filled), {
    openAt: '2026-12-10T20:00:00+09:00', startsAt: '2026-12-24T19:00:00+09:00', entryOpensAt: '2026-12-24T18:00:00+09:00', endsAt: '2026-12-24T21:00:00+09:00',
    lobbyMinutes: 20, lobbyShuffle: false, openBatch: true, seatAssignment: 'AUTO', perPersonLimit: 2, virtualAccountAllowed: false, reentryAllowed: true,
  });
});

const access = (o = {}) => ({ hasApprovalHistory: false, isSuspended: false, isMember: false, ...o });

test('WI-19 ③ 취소된 회차, 판매 중지된 공연, 승인된 공연의 실무자, 승인을 기다리는 더한 회차는 읽기만 한다', () => {
  const approved = access({ hasApprovalHistory: true });
  assert.equal(roundLock(event(), approved), null, '승인된 공연도 관리자는 고친다');
  assert.equal(roundLock(event(), { ...approved, isMember: true }), 'ADMIN_ONLY');
  assert.equal(roundLock(event({ pending: true }), approved), 'ADDED');
  assert.equal(roundLock(event(), { ...approved, isSuspended: true }), 'SUSPENDED');
  assert.equal(roundLock(event({ status: 'CANCELLED' }), access()), 'CANCELLED');
  assert.equal(roundLock(event(), access({ isMember: true })), null, '승인 전에는 실무자도 고친다');
});

test('WI-19 ④ 한 번도 승인되지 않은 공연은 오픈 시각이 지난 회차도 고칠 수 있다(WI-17로 막힌 승인 요청을 푸는 길)', () => {
  for (const o of [{}, { status: 'POSTPONED' }, { openAt: '2020-01-01T00:00:00.000Z' }]) {
    assert.equal(roundLock(event(o), access()), null, JSON.stringify(o));
    assert.deepEqual(lockedFields(event(o), false, NOW), []);
  }
});

test('WI-21 화면 ④ 승인된 공연이 오픈하면 서버가 막는 네 칸만 잠근다(오픈하는 그 순간부터)', () => {
  const openAt = Date.parse(event().openAt);
  assert.deepEqual(lockedFields(event(), true, openAt - 1), []);
  assert.deepEqual([...lockedFields(event(), true, openAt)].sort(), ['openAt', 'queueOrder', 'seatAssignment', 'startsAt']);
});

test('WI-24 화면 ① 승인 전 회차와, 승인된 공연에서 더해 놓은 회차만 지울 수 있다', () => {
  const approved = access({ hasApprovalHistory: true });
  assert.equal(canDeleteRound(event(), access({ isMember: true })), true);
  assert.equal(canDeleteRound(event(), approved), false);
  assert.equal(canDeleteRound(event({ pending: true }), approved), true);
  assert.equal(canDeleteRound(event({ pending: true }), { ...approved, isMember: true }), false);
  assert.equal(canDeleteRound(event({ pending: true }), { ...approved, isSuspended: true }), false);
});

test('WI-24 화면 ② 지우지 못한 까닭마다 할 일을 알린다', () => {
  const of = (reason) => roundDeleteProblemOf({ status: 409, type: 'production-delete-blocked', extensions: { reason } }).text;
  assert.match(of('LAST_ROUND'), /하나 남은 회차/);
  assert.match(of('SALE_POLICY'), /판매 정책/);
  assert.match(of('LINKED_PRODUCTS'), /상품/);
  assert.match(roundDeleteProblemOf({ status: 409, type: 'production-approved-not-deletable' }).text, /회차 취소/);
});

const before = roundDraftOf(event());
const check = (o, from = before, minutes = '120', now = NOW) => validateRoundEdit(from, { ...from, ...o }, minutes, now).map((e) => e.field).sort();

test('WI-19 ⑤ 고친 칸은 등록 화면과 같은 규칙으로 본다', () => {
  assert.deepEqual(check({}), []);
  assert.deepEqual(check({ endsAt: '2026-12-24T20:59' }), ['endsAt']);
  assert.deepEqual(check({ endsAt: '2026-12-24T22:00' }), []);
  assert.deepEqual(check({ entryOpensAt: '2026-12-23T18:59' }), ['entryOpensAt']);
  assert.deepEqual(check({ entryOpensAt: '2026-12-23T19:00' }), []);
  assert.deepEqual(check({ entryOpensAt: '2026-12-24T19:01' }), ['entryOpensAt']);
  assert.deepEqual(check({ openAt: '2026-12-23T19:00' }), ['openAt']);
  assert.deepEqual(check({ openAt: '2026-12-01T12:00' }), ['openAt']);
  assert.deepEqual(check({ openAt: '2026-12-01T12:01' }), []);
  assert.deepEqual(check({ endsAt: '2026-12-24T19:01' }, before, ''), []);
  for (const field of ['openAt', 'startsAt', 'entryOpensAt', 'endsAt']) assert.ok(check({ [field]: '' }).includes(field), field);
});

test('WI-19 ⑯ 공연 시작을 앞당겨 그대로 둔 오픈 시각이 판매 종료와 같거나 뒤가 되면 오픈 칸을 짚는다', () => {
  // 오픈은 12-10 20:00이다. 공연 시작을 12-11 20:00으로 앞당기면 판매 종료가 오픈과 같아진다
  const at = (startsAt, endsAt, entryOpensAt) => check({ startsAt, endsAt, entryOpensAt });
  assert.deepEqual(at('2026-12-11T19:00', '2026-12-11T21:00', '2026-12-11T18:00'), ['openAt']);
  assert.deepEqual(at('2026-12-11T20:00', '2026-12-11T22:00', '2026-12-11T19:00'), ['openAt']);
  assert.deepEqual(at('2026-12-11T20:01', '2026-12-11T22:01', '2026-12-11T19:01'), []);
});

test('WI-16 화면 ① 새 규칙에 어긋나는 옛 회차도 오픈 시각은 고칠 수 있고, 관련 칸을 고치면 새 규칙을 본다', () => {
  // 입장 시작이 판매 종료(12-23 19:00)보다 앞이고 종료가 러닝타임보다 짧은 옛 회차
  const old = roundDraftOf(event({ entryOpensAt: '2026-12-22T09:00:00.000Z', endsAt: '2026-12-24T11:00:00.000Z' }));
  assert.deepEqual(check({ openAt: '2026-12-11T20:00' }, old), []);
  assert.deepEqual(check({ startsAt: '2026-12-24T19:10' }, old), ['endsAt', 'entryOpensAt']);
  // 입장 시작이 비어 있던 옛 회차
  assert.deepEqual(check({ openAt: '2026-12-11T20:00' }, roundDraftOf(event({ entryOpensAt: null }))), []);
});

test('WI-16 화면 ② 지금보다 뒤여야 하는 규칙은 오픈 시각을 고칠 때만 본다(서버와 같다)', () => {
  const late = Date.parse('2026-12-11T00:00:00+09:00');
  assert.deepEqual(check({ endsAt: '2026-12-24T22:00' }, before, '120', late), []);
  assert.deepEqual(check({ openAt: '2026-12-10T21:00' }, before, '120', late), ['openAt']);
});

test('WI-16 화면 ③ 입장 시작이나 종료 예정만 고쳐도 새 규칙 둘을 함께 봐, 그대로 둔 칸이 어긋나면 그 칸을 짚는다(서버와 같다)', () => {
  const shortEnd = roundDraftOf(event({ endsAt: '2026-12-24T11:59:00.000Z' }));
  assert.deepEqual(check({ entryOpensAt: '2026-12-24T18:30' }, shortEnd), ['endsAt']);
  const earlyEntry = roundDraftOf(event({ entryOpensAt: '2026-12-23T09:59:00.000Z' }));
  assert.deepEqual(check({ endsAt: '2026-12-24T21:30' }, earlyEntry), ['entryOpensAt']);
});

test('WI-19 ⑥ 버전이 어긋나면(412) 새로 불러오게 하고, 그 밖의 거절은 까닭과 칸을 가른다', () => {
  const of = (status, type, extensions = {}) => roundSaveProblemOf({ status, type, title: '서버 제목', detail: '서버 설명', extensions });
  const stale = of(412, 'precondition-failed');
  assert.deepEqual([stale.reload, stale.field], [true, null]);
  assert.match(stale.text, /다른 사람이 먼저/);
  assert.match(stale.text, /다시 불러/);

  assert.deepEqual(of(422, 'event-schedule-invalid', { eventIndex: 0 }), { text: '회차 시각을 다시 확인해 주세요', reload: false, field: null });

  const near = of(409, 'open-too-close', { suggestedOpenAt: '2026-12-10T11:05:00Z' });
  assert.deepEqual([near.reload, near.field], [false, 'openAt']);
  assert.match(near.text, /5분/);
  assert.match(near.text, /20:05/);
  const maintenance = of(409, 'open-maintenance-window');
  assert.deepEqual([maintenance.reload, maintenance.field], [false, 'openAt']);
  assert.match(maintenance.text, /수요일/);

  // 등록 정보 저장의 같은 이름 오류는 공연장 문구다. 회차에서는 오픈 때문이다
  const opened = of(409, 'sale-setting-locked');
  assert.deepEqual([opened.reload, opened.field], [true, null]);
  assert.match(opened.text, /오픈/);
  assert.doesNotMatch(opened.text, /공연장/);
  assert.match(of(403, 'partner-admin-required').text, /파트너 관리자/);
  const limit = of(422, 'sale-policy-invalid');
  assert.equal(limit.field, 'perPersonLimit');
  assert.match(limit.text, /판매 정책/);

  const texts = [stale, near, maintenance, opened, of(403, 'partner-admin-required'), of(409, 'production-suspended'), of(404, 'not-found'), of(503, 'server-busy'), roundSaveProblemOf(new TypeError('fetch failed'))].map((p) => p.text);
  for (const text of texts) assert.ok(text && !/서버 제목|서버 설명|undefined|fetch failed/.test(text), text);
  assert.equal(new Set(texts.slice(0, 6)).size, 6);
});
