// 연구 내보내기 만들기 화면의 입력 검사·오류 글·메뉴 시험(LCH-330, FX-T10, A-T23).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canExport, exportBodyOf, exportProblem } from './research-export.ts';
import { navFor } from '../../../shared/config/nav.ts';

const form = { eventId: '0194B240-0000-7000-8000-000000000301', fromMinute: '0', toMinute: '30', reason: ' 다음 회차 규칙 개선 ' };

test('FX-T10 ⑯ 폼 값은 판매 시작 기준 밀리초로 바뀌고, 시간창·사유·회차가 틀리면 보내지 않는다', () => {
  assert.deepEqual(exportBodyOf(form), { ok: true, body: { eventId: '0194b240-0000-7000-8000-000000000301', fromMs: 0, toMs: 1_800_000, reason: '다음 회차 규칙 개선' } });
  for (const bad of [{ toMinute: '31' }, { fromMinute: '30' }, { fromMinute: '' }, { fromMinute: '-1' }, { toMinute: '1.5' }]) {
    const r = exportBodyOf({ ...form, ...bad });
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.message, /시간창/);
  }
  assert.match(exportBodyOf({ ...form, reason: '  ' }).message, /사유/);
  assert.match(exportBodyOf({ ...form, reason: '가'.repeat(501) }).message, /500자/);
  assert.match(exportBodyOf({ ...form, eventId: 'evt-1' }).message, /회차 ID/);
});

test('FX-T10 ⑰ 검토 결과서 승인 전 403은 정본 글로 까닭을 보이고, 지정이 없는 403만 권한 없음이다', () => {
  assert.deepEqual(exportProblem({ status: 403, type: 'pseudonymization-review-pending' }), {
    denied: false,
    message: '가명처리 적정성 검토 결과서가 승인되기 전이라 내보낼 수 없습니다. 개인정보 보호책임자에게 검토를 요청해 주세요',
  });
  assert.equal(exportProblem({ status: 403, type: 'pseudonym-handler-required' }).denied, true);
  assert.match(exportProblem({ status: 422, type: 'about:blank' }).message, /90일/);
  assert.match(exportProblem({ status: 429, type: 'about:blank' }).message, /오늘/);
  assert.match(exportProblem(new Error('x')).message, /만들지 못했습니다/);
});

test('A-T23 ⑥ 연구 리플레이 메뉴와 화면은 가명정보 취급자로 지정된 commander에게만 보인다', () => {
  const shown = (role, designations) => navFor(role, designations).some((g) => g.items.some((i) => i.href === '/research-exports'));
  assert.equal(shown('commander', ['PSEUDONYM_HANDLER']), true);
  assert.equal(canExport('commander', ['PSEUDONYM_HANDLER']), true);
  for (const [role, designations] of [['commander', []], ['commander', ['FRAUD_INVESTIGATOR']], ['cs_lead', ['FRAUD_INVESTIGATOR']], ['operator', ['PSEUDONYM_HANDLER']], ['viewer', []]]) {
    assert.equal(shown(role, designations), false, `${role} ${designations}`);
    assert.equal(canExport(role, designations), false, `${role} ${designations}`);
  }
  assert.equal(canExport('commander', ['PSEUDONYM_HANDLER', 'FRAUD_INVESTIGATOR']), false);
});
