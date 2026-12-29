// SCR-065 파트너사 등록의 순수 함수(ADR-0656): 사업자등록번호 꼴, 칸 검사, 보낼 본문, 오류 글.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../../shared/lib/test-render.mjs';

const { formatBusinessRegNo, hasBusinessIdentity, isBusinessRegNo } = await import('./business-info.ts');
const { EMPTY_REGISTRATION, editRegistration, registrationOf, registrationProblemMessage } = await import('./promoter-registration.ts');

const DRAFT = {
  ...EMPTY_REGISTRATION,
  legalName: ' (주)새파트너 ',
  businessRegNo: '123-45-67891',
  representative: ' 김대표 ',
  address: '서울시 중구 1',
  phone: '02-0000-0001',
  email: 'seller@example.test',
};

test('SCR065 ADR-0656 ① 사업자등록번호는 입력하는 도중에도 000-00-00000 꼴로 끊고 10자리에서 자른다', () => {
  for (const [typed, shown] of [
    ['', ''],
    ['123', '123'],
    ['123-', '123'],
    ['1234', '123-4'],
    ['12345', '123-45'],
    ['123456', '123-45-6'],
    ['1234567891', '123-45-67891'],
    ['123 45 678912', '123-45-67891'],
  ]) assert.equal(formatBusinessRegNo(typed), shown, typed);
});

test('SCR065 ADR-0656 ② 번호는 10자리를 다 적었는지만 보고 검산하지 않는다', () => {
  for (const good of ['123-45-67891', '123-45-67890', '000-00-00000']) assert.equal(isBusinessRegNo(good), true, good);
  for (const bad of ['123-45-6789', '']) assert.equal(isBusinessRegNo(bad), false, bad);
});

test('SCR065 ADR-0656 ③ 번호를 적는 대로 끊고, 고친 칸의 오류만 지운다', () => {
  const start = { draft: EMPTY_REGISTRATION, errors: { businessRegNo: '앞 오류', phone: '전화 오류' } };
  const typing = editRegistration(start, { businessRegNo: '1234567890' });
  assert.equal(typing.draft.businessRegNo, '123-45-67890');
  assert.deepEqual(typing.errors, { phone: '전화 오류' });
  const other = editRegistration(start, { phone: '02' });
  assert.deepEqual(other.errors, { businessRegNo: '앞 오류' });
});

test('SCR065 ADR-0656 ④ 본문은 앞뒤 공백을 지우고, 비운 신고번호는 싣지 않는다', () => {
  assert.deepEqual(registrationOf(DRAFT), {
    ok: true,
    body: {
      legalName: '(주)새파트너',
      business: { businessRegNo: '123-45-67891', representative: '김대표', address: '서울시 중구 1', phone: '02-0000-0001', email: 'seller@example.test', isVerified: false },
      commissionRateBp: 1000,
      guaranteeRateBp: 1000,
      guaranteeKind: 'DEPOSIT',
    },
  });
  const checked = registrationOf({ ...DRAFT, mailOrderReportNo: ' 2026-서울중구-0001 ', isVerified: true });
  assert.equal(checked.body.business.mailOrderReportNo, '2026-서울중구-0001');
  assert.equal(checked.body.business.isVerified, true);
});

test('SCR065 ADR-0656 ⑤ 틀린 칸마다 오류를 준다', () => {
  const empty = registrationOf({ ...EMPTY_REGISTRATION, rate: '101', guarantee: '' });
  assert.equal(empty.ok, false);
  assert.deepEqual(Object.keys(empty.errors), ['legalName', 'businessRegNo', 'representative', 'address', 'phone', 'email', 'rate', 'guarantee']);
  for (const [field, value] of [['businessRegNo', '123-45-6789'], ['phone', '전화'], ['email', 'seller@example'], ['address', '  ']]) {
    assert.deepEqual(Object.keys(registrationOf({ ...DRAFT, [field]: value }).errors), [field], field);
  }
});

test('SCR065 ADR-0656 ⑥ 등록 거절은 계약 변경의 글을 쓰지 않는다', () => {
  assert.match(registrationProblemMessage({ status: 400 }), /사업자 정보와 계약 조건/);
  assert.match(registrationProblemMessage({ status: 403 }), /등록할 수 없습니다/);
  assert.match(registrationProblemMessage(new TypeError('offline')), /처리되었는지 알 수 없습니다/);
});

test('SCR065 ADR-0656 ⑦ 번호와 대표자가 모두 있어야 사업자를 가릴 수 있다', () => {
  assert.equal(hasBusinessIdentity({ businessRegNo: '123-45-67891', representative: '김대표' }), true);
  for (const seller of [null, { businessRegNo: null, representative: '김대표' }, { businessRegNo: '123-45-67891', representative: null }]) assert.equal(hasBusinessIdentity(seller), false);
});
