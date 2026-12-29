// F-06-5 SCR-066 화면 모델 시험: 찾기 계획·열람 검사·가린 값 매핑·탭 켜짐·오류 글.
// 정본: docs/api/openapi.yaml OpsFan* 스키마, docs/design/d5-screen-blueprint.md §7.14, docs/planning/03 §3 '팬 조회' 행.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const m = await import('./fans.ts');

test('SCR-066 ② 이메일·회원 코드·이름·휴대폰 번호는 모양으로 갈라 하나로 찾고, 그 밖은 주문번호 다음 예매번호 순서로 보낸다', () => {
  const search = (body, label) => [{ kind: 'search', body, label }];
  assert.deepEqual(m.lookupPlan(''), []);
  assert.deepEqual(m.lookupPlan('  '), []);
  assert.deepEqual(m.lookupPlan('pk7-42q9'), [{ kind: 'lookup', body: { memberCode: 'PK7-42Q9' }, label: '회원 코드' }]);
  assert.deepEqual(m.lookupPlan(' 2026120200001 '), [
    { kind: 'lookup', body: { orderNo: '2026120200001' }, label: '주문번호' },
    { kind: 'lookup', body: { reservationNo: '2026120200001' }, label: '예매번호' },
  ]);
  assert.deepEqual(m.lookupPlan('M261203000001').map((s) => s.label), ['주문번호', '예매번호']);
  assert.deepEqual(m.lookupPlan(' Fan@Example.test '), search({ email: 'Fan@Example.test' }, '이메일'));
  for (const phone of ['010-0000-5678', '010 0000 5678', '01000005678', '021234567']) assert.deepEqual(m.lookupPlan(phone), search({ phone }, '휴대폰 번호'));
  for (const name of ['김테스트', '김수', 'Kim Test', "O'Test", '남궁 테스트', '김테스트2']) assert.deepEqual(m.lookupPlan(name), search({ name }, '이름'));
  assert.deepEqual(m.lookupPlan('김테스트'.normalize('NFD')), search({ name: '김테스트' }, '이름'));
  // 이름은 두 글자부터 찾는다
  assert.deepEqual(m.lookupPlan('김'), []);
  // 자릿수가 전화번호가 아니면 주문번호로 본다
  assert.deepEqual(m.lookupPlan('01000').map((s) => s.label), ['주문번호', '예매번호']);
});

test('F-06-5 ④ 열람 사유는 5~500자이고, 주문에 이메일을 섞으면 화면에서 먼저 막는다', () => {
  assert.equal(m.unmaskPlan({ fields: ['NAME'], reason: '네자' }).ok, false);
  assert.equal(m.unmaskPlan({ fields: [], reason: '분쟁 확인' }).ok, false);
  assert.match(m.unmaskPlan({ fields: ['NAME'], reason: '확인' }).message, /5자 이상/);
  assert.match(m.unmaskPlan({ fields: ['EMAIL'], reason: '분쟁 확인', orderId: 'order-1' }).message, /이메일/);
  const ok = m.unmaskPlan({ fields: ['NAME', 'NAME', 'PHONE'], reason: '  분쟁 접수 #123 확인  ' });
  assert.deepEqual(ok, { ok: true, body: { fields: ['NAME', 'PHONE'], reason: '분쟁 접수 #123 확인' } });
  assert.deepEqual(m.unmaskPlan({ fields: ['NAME'], reason: '분쟁 확인', orderId: 'order-1' }), { ok: true, body: { fields: ['NAME'], reason: '분쟁 확인', orderId: 'order-1' } });
  assert.equal(m.unmaskPlan({ fields: ['NAME'], reason: '가'.repeat(501) }).ok, false);
});

test('F-06-5 ③ 계정 요약은 가린 값과 목록 칸만 받고 모르는 칸은 버린다', () => {
  const d = m.detailOf({
    accountId: 'acc-1',
    memberCode: 'PK7-42Q9',
    nickname: '가온',
    status: 'ACTIVE',
    nameMasked: '김**트',
    phoneMasked: '****5678',
    emailMasked: 'f***@example.test',
    identityVerifiedAt: '2026-10-02T12:14:00.000Z',
    loginProviders: ['KAKAO', 'NAVER', 3],
    mergeHistory: [{ absorbedAccountId: 'acc-2', mergedAt: '2026-09-01T00:00:00.000Z' }, { bad: true }],
    bookingRestriction: { reasonCode: 'FRAUD', startsAt: 'a', endsAt: 'b', appealDueAt: 'c' },
    selfRequestCaseIds: ['case-1', 7],
    name: '김테스트',
    phone: '+821000005678',
  });
  assert.deepEqual(d, {
    accountId: 'acc-1',
    memberCode: 'PK7-42Q9',
    nickname: '가온',
    status: 'ACTIVE',
    nameMasked: '김**트',
    phoneMasked: '****5678',
    emailMasked: 'f***@example.test',
    identityVerifiedAt: '2026-10-02T12:14:00.000Z',
    loginProviders: ['KAKAO', 'NAVER'],
    mergeHistory: [{ absorbedAccountId: 'acc-2', mergedAt: '2026-09-01T00:00:00.000Z' }],
    bookingRestriction: { reasonCode: 'FRAUD', startsAt: 'a', endsAt: 'b', appealDueAt: 'c' },
    selfRequestCaseIds: ['case-1'],
  });
  assert.equal(m.detailOf({ nickname: '없는 ID' }), null);
  assert.equal(m.summaryOf({ memberCode: 'PK7-42Q9' }), null);
  assert.equal(m.unmaskingOf({ phone: '010', reason: '사유' })?.phone, '010');
});

test('F-06-5 ⑤ 목록은 items·nextCursor만 읽고 깨진 줄은 버린다', () => {
  const page = m.pageOf({ items: [{ orderId: 'order-1', orderNo: '2026120200001', amount: 120000, orderedAt: '2026-12-01T00:00:00.000Z' }, { orderNo: 'missing-id' }], nextCursor: 'c2', extra: 1 }, m.orderOf);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].orderId, 'order-1');
  assert.equal(page.items[0].amount, 120000);
  assert.equal(page.nextCursor, 'c2');
  assert.deepEqual(m.pageOf({}, m.ticketOf), { items: [], nextCursor: null });
});

test('F-06-5 ① 탭은 CS 담당자와 본인 확인을 요청한 건이 있을 때만 켠다', () => {
  const d = m.detailOf({ accountId: 'acc-1', selfRequestCaseIds: ['case-1'] });
  const cs = m.tabsFor(d, 'cs_agent');
  assert.deepEqual(cs.map((t) => [t.key, t.enabled]), [['orders', true], ['tickets', true], ['transfers', true], ['queue', true], ['cases', true]]);
  const operator = m.tabsFor(d, 'operator');
  assert.deepEqual(operator.map((t) => [t.key, t.enabled]), [['orders', false], ['tickets', false], ['transfers', false], ['queue', false], ['cases', true]]);
  assert.match(operator[0].reason, /CS 담당자/);
  const noCase = m.tabsFor(m.detailOf({ accountId: 'acc-1', selfRequestCaseIds: [] }), 'cs_lead');
  assert.equal(noCase[3].enabled, false);
  assert.match(noCase[3].reason, /본인 확인/);
});

test('F-06-5 ④ 오류는 상태 코드와 종류로 화면 글을 고른다(서버 title 원문을 쓰지 않는다)', () => {
  assert.deepEqual(m.problemOf({ status: 403, type: 'https://errors.peaket.dev/fan-list-forbidden' }), { status: 403, type: 'fan-list-forbidden' });
  assert.deepEqual(m.problemOf({}), { status: 0, type: '' });
  assert.match(m.problemText(403, ''), /권한/);
  assert.match(m.problemText(404, ''), /찾는 계정/);
  assert.match(m.problemText(410, 'retention-ended'), /보존/);
  assert.match(m.problemText(503, 'fan-lookup-unavailable'), /다시/);
  assert.match(m.problemText(422, 'reason-too-short'), /500자/);
});

test('F-06-5 ③ 시각은 KST로 보이고 금액은 원 단위다', () => {
  assert.match(m.kstClock('2026-12-02T05:00:00.000Z'), /14:00/);
  assert.match(m.kstDateTime('2026-12-02T05:00:00.000Z'), /2026/);
  assert.equal(m.wonText(120000), '120,000원');
  assert.equal(m.statusLabel('ACTIVE'), '정상');
});
