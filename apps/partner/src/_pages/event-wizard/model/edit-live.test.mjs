// SCR-021 등록 정보 수정의 실제 API 값 시험(openapi GET /v1/partner/productions/{productionId}, d5 §6.4).
// 실제 값 → 화면 줄, 목업/미리보기 갈래, 오류 갈래를 순수 함수로 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedFields, draftOf, ifMatchOf, saveProblemOf, validateEditDraft } from './edit-draft.ts';
import { editModeOf, headerOf, pendingFieldsText, problemOf, reviewOf, roundRowsOf } from './edit-live.ts';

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
  // jsonb에서 읽은 문서라 칸의 차례가 화면이 만드는 것과 다르다
  description: { v: 1, blocks: [{ c: [{ b: true, t: 'text', v: '첫 문단' }], t: 'p' }] },
  kopisFields: { producer: '피켓 기획', notice: null },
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

test('SCR-021 수정 ③ 회차 표는 서버 값을 KST로 옮기고 없는 값은 —다', () => {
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
});

test('SCR-021 수정 ③-1 입장 시작과 종료가 공연 시작과 다른 날이면 날짜까지 보인다', () => {
  // 자정에 시작하는 공연: 입장은 하루 전, 종료는 같은 날이다
  const [row] = roundRowsOf(detail({ events: [event({ startsAt: '2027-01-08T15:00:00.000Z', entryOpensAt: '2027-01-08T13:00:00.000Z', endsAt: '2027-01-08T17:00:00.000Z' })] }));
  assert.equal(row.doorsText, '1/8(금) 22:00 KST');
  assert.equal(row.endsText, '02:00 KST');
});

test('SCR-021 수정 ③-2 재승인을 기다리는 항목은 서버의 칸 이름이 아니라 화면 이름으로 보인다', () => {
  assert.equal(pendingFieldsText(detail({ pendingRevisionFields: ['addedEvents', 'eventChanges', 'salePolicy'] })), '더한 회차, 회차 일정·설정, 판매 정책');
  // 화면이 모르는 항목은 코드 이름을 그대로 보이지 않고 뺀다
  assert.equal(pendingFieldsText(detail({ pendingRevisionFields: ['somethingNew', 'salePolicy'] })), '판매 정책');
  assert.equal(pendingFieldsText(detail({ pendingRevisionFields: ['somethingNew'] })), '');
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

test('SCR-021 수정 ⑧ 처음 값은 GET 응답이고, 저장은 바뀐 칸만 계약 본문으로 만든다', () => {
  const base = draftOf(detail());
  assert.deepEqual(base, {
    title: '겨울 콘서트',
    genre: '콘서트',
    ageRating: '만 7세 이상',
    runningMinutes: '120',
    place: { kind: 'picked', id: '0190f3a1-7c2e-7a00-8000-0000000000a1', name: '피켓홀' },
    artists: [{ artistId: '0190f3a1-7c2e-7a00-8000-0000000000b1', name: 'LUMEN' }],
    aliases: ['WINTER CONCERT'],
    producer: '피켓 기획',
    notice: '',
    description: { v: 1, blocks: [{ t: 'p', c: [{ t: 'text', v: '첫 문단', b: true }] }] },
  });
  // 새 공연장 요청은 새 공연장 칸으로, 비어 있는 관람 연령·러닝타임은 빈 칸으로 옮긴다
  const requested = draftOf(detail({ place: null, requestedPlace: { name: '새 공연장', address: '서울 예시로 1' }, ageRating: null, runningMinutes: null }));
  assert.deepEqual(requested.place, { kind: 'new', name: '새 공연장', address: '서울 예시로 1' });
  assert.equal(requested.ageRating, '');
  assert.equal(requested.runningMinutes, '');
  assert.deepEqual(draftOf(detail({ artists: [{ artistId: null, name: '새 밴드' }], aliases: [] })).artists, [{ name: '새 밴드' }]);

  // 같은 값만 있으면 빈 본문이다
  assert.deepEqual(changedFields(base, draftOf(detail())), { body: {}, fields: [] });
  // 바꾼 칸만 보낸다(앞뒤 빈칸은 지운다)
  const changed = changedFields(base, { ...base, title: '  겨울 콘서트 앙코르 ', aliases: [...base.aliases, '겨울'] });
  assert.deepEqual(changed.fields, ['title', 'aliases']);
  assert.deepEqual(changed.body, { title: '겨울 콘서트 앙코르', aliases: ['WINTER CONCERT', '겨울'] });
  // 관람 연령·러닝타임을 비우면 null(계약이 null을 받는다)
  assert.deepEqual(changedFields(base, { ...base, ageRating: ' ', runningMinutes: '' }), {
    body: { ageRating: null, runningMinutes: null },
    fields: ['ageRating', 'runningMinutes'],
  });
  // 공연장은 고른 공연장이면 placeId, 새 공연장 요청이면 newPlace다
  assert.deepEqual(changedFields(base, { ...base, place: { kind: 'picked', id: 'p2', name: '새 홀' } }).body, { placeId: 'p2' });
  assert.deepEqual(changedFields(base, { ...base, place: { kind: 'new', name: ' 새 홀 ', address: ' 서울 예시로 2 ' } }).body, {
    newPlace: { name: '새 홀', address: '서울 예시로 2' },
  });
  // 아티스트는 고른 ID와 새 이름을 가려 보낸다
  assert.deepEqual(changedFields(base, { ...base, artists: [{ name: '새 밴드' }] }).body, { artists: [{ name: '새 밴드' }] });
  // 설명은 편집기가 돌려준 문서로 견준다. 서버가 칸의 차례를 바꿔 줘도 손대지 않은 글은 고친 것이 아니다
  const typed = { v: 1, blocks: [{ t: 'p', c: [{ t: 'text', v: '새 문단' }] }] };
  assert.deepEqual(changedFields(base, { ...base, description: JSON.parse(JSON.stringify(base.description)) }).fields, []);
  assert.deepEqual(changedFields(base, { ...base, description: typed }), { body: { description: typed }, fields: ['description'] });
  assert.deepEqual(changedFields(base, { ...base, description: null }).body, { description: null });
  // 같은 공연장(표시 이름만 다름)은 바꾸기가 아니다
  assert.deepEqual(changedFields(base, { ...base, place: { ...base.place, name: '다른 표시 이름' } }).fields, []);
});

test('SCR-021 수정 ⑨ 저장 전 검사는 계약의 길이·개수와 화면의 필수 칸을 본다', () => {
  const base = draftOf(detail());
  assert.deepEqual(validateEditDraft(base, { placeLocked: false }), []);
  const fields = (draft, placeLocked = false) => validateEditDraft(draft, { placeLocked }).map((e) => e.field);
  assert.deepEqual(fields({ ...base, title: '   ' }), ['title']);
  assert.deepEqual(fields({ ...base, title: '가'.repeat(101) }), ['title']);
  assert.deepEqual(fields({ ...base, genre: '연극2' }), ['genre']);
  // 관람 연령·러닝타임은 계약이 null을 받아 비워도 되고, 값이 있으면 상한을 본다
  assert.deepEqual(fields({ ...base, ageRating: '', runningMinutes: '' }), []);
  assert.deepEqual(fields({ ...base, ageRating: '가'.repeat(31) }), ['ageRating']);
  assert.deepEqual(fields({ ...base, runningMinutes: '0' }), ['runningMinutes']);
  assert.deepEqual(fields({ ...base, runningMinutes: '1441' }), ['runningMinutes']);
  assert.deepEqual(fields({ ...base, runningMinutes: '1.5' }), ['runningMinutes']);
  assert.deepEqual(fields({ ...base, place: null }), ['place']);
  assert.deepEqual(fields({ ...base, place: { kind: 'new', name: '', address: '' } }), ['place']);
  // 승인 이력이 있어 공연장이 잠긴 화면은 공연장을 보지 않는다
  assert.deepEqual(fields({ ...base, place: null }, true), []);
  assert.deepEqual(fields({ ...base, artists: [] }), ['artists']);
  assert.deepEqual(fields({ ...base, artists: Array.from({ length: 21 }, (_, i) => ({ artistId: `a${i}`, name: '밴드' })) }), ['artists']);
  assert.deepEqual(fields({ ...base, artists: [{ artistId: 'a1', name: '밴드' }, { artistId: 'a1', name: '밴드' }] }), ['artists']);
  assert.deepEqual(fields({ ...base, artists: [{ name: '   ' }] }), ['artists']);
  assert.deepEqual(fields({ ...base, aliases: Array.from({ length: 6 }, (_, i) => `이름 ${i}`) }), ['aliases']);
  assert.deepEqual(fields({ ...base, aliases: ['같은 이름', '같은 이름'] }), ['aliases']);
  assert.deepEqual(fields({ ...base, aliases: ['   '] }), ['aliases']);
  assert.equal(validateEditDraft({ ...base, title: '' }, { placeLocked: false })[0].message, '공연명을 입력해 주세요');
  assert.deepEqual(fields({ ...base, notice: '가'.repeat(1001) }), ['notice']);
  // 기획사가 비어 있던 옛 공연도 다른 칸은 저장한다. 기획사를 고쳤을 때만 비었는지 본다
  assert.deepEqual(fields({ ...base, producer: '' }), []);
  assert.deepEqual(validateEditDraft({ ...base, producer: ' ' }, { placeLocked: false, changed: ['producer'] }).map((e) => e.field), ['producer']);
});

test('SCR-021 수정 ⑩ 저장 실패를 다시 불러오기·공연장·칸 오류·로그인·문의 번호로 가른다', () => {
  const contradiction = saveProblemOf({ status: 412 });
  assert.equal(contradiction.kind, 'precondition');
  assert.equal(contradiction.reload, true);
  assert.match(contradiction.text, /다른 사람이 먼저 저장했습니다/);
  assert.deepEqual(saveProblemOf({ status: 428 }), {
    kind: 'reload',
    text: '지금 내용의 판(If-Match)을 보내지 못했습니다. 다시 불러온 뒤 저장해 주세요.',
    reload: true,
    fields: [],
  });
  // 승인 이력이 있는 공연의 공연장 변경은 공연장 칸을 짚는다
  const locked = saveProblemOf({ status: 409, type: 'sale-setting-locked' });
  assert.equal(locked.kind, 'place-locked');
  assert.deepEqual(locked.fields, ['place']);
  assert.match(locked.text, /공연장을 바꿀 수 없습니다/);
  assert.equal(saveProblemOf({ status: 409, type: 'production-suspended' }).kind, 'suspended');
  // 400은 보낸 칸 전부를 칸 오류로 돌려주고, 짚을 칸이 없으면 폼 전체(form)다
  assert.deepEqual(saveProblemOf({ status: 400 }, ['title', 'aliases']).fields, ['title', 'aliases']);
  assert.equal(saveProblemOf({ status: 400 }).kind, 'validation');
  assert.deepEqual(saveProblemOf({ status: 400 }).fields, ['form']);
  assert.equal(saveProblemOf({ status: 401 }).kind, 'login');
  assert.equal(saveProblemOf({ status: 403 }).kind, 'forbidden');
  assert.equal(saveProblemOf({ status: 404 }).kind, 'notfound');
  const server = saveProblemOf({ status: 503, traceId: 'trace-9' });
  assert.equal(server.kind, 'lost');
  assert.equal(server.traceId, 'trace-9');
  // 5xx는 저장됐는지 알 수 없어 다시 읽어 보게 한다(재시도와 함께)
  assert.equal(server.reload, true);
  assert.match(server.text, /이미 저장됐을 수 있습니다.*잠시 뒤 다시 저장해 주세요/);
  assert.equal(saveProblemOf(new TypeError('fetch failed')).kind, 'lost');
  // 답을 잃은 뒤의 412는 남의 고침이라고 단정하지 않는다
  assert.match(saveProblemOf({ status: 412 }, [], true).text, /앞서 보낸 저장이 들어갔거나 다른 사람이/);
  assert.equal(saveProblemOf({ status: 0 }).kind, 'unknown');
});

test('SCR-021 수정 ⑪ If-Match는 GET ETag를 그대로 쓰고, 없으면 같은 판(version)으로 만들며 새 ETag를 받는다', () => {
  // GET이 준 강한 ETag가 있으면 그대로 쓴다(판 번호를 따로 만들지 않는다)
  assert.equal(ifMatchOf('"7"', 9), '"7"');
  assert.equal(ifMatchOf('  "12" ', 9), '"12"');
  // GET 응답에 ETag가 없으면(현재 처리기) 본문의 판으로 만든다. 약한 ETag는 서버가 412로 보므로 쓰지 않는다
  assert.equal(ifMatchOf(null, 9), '"9"');
  assert.equal(ifMatchOf('', 9), '"9"');
  assert.equal(ifMatchOf('W/"7"', 9), '"9"');
});

test('WI-07 ⑦ 고를 수 있는 꼴이 아닌 옛 관람 연령은 막지 않고, 바꾸지 않으면 보내지 않는다', () => {
  const old = draftOf(detail({ ageRating: '미취학 아동 입장 불가' }));
  assert.equal(old.ageRating, '미취학 아동 입장 불가');
  const next = { ...old, title: '새 이름' };
  assert.deepEqual(validateEditDraft(next, { placeLocked: false }), []);
  assert.deepEqual(changedFields(old, next).body, { title: '새 이름' });
  assert.deepEqual(changedFields(old, { ...old, ageRating: '전체 관람가' }).body, { ageRating: '전체 관람가' });
});

test('WI-02 ③ 등록 정보 고치기도 공연장이 없으면 직접 입력하라고 알린다', () => {
  assert.equal(validateEditDraft({ ...draftOf(detail()), place: null }, { placeLocked: false })[0].message, '공연장을 찾아 고르거나 직접 입력해 주세요');
});
