// SCR-032 ⑥ 반기 제공 현황의 반기 고르기와 내려받는 표(FR-034, ADR-0679).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../../shared/lib/test-render.mjs';

const { halfYearChoices, provisionCsv, subjectsText } = await import('./provision-statistics.ts');
const at = (iso) => Date.parse(iso);

test('SCR-032 ⑥-1 반기는 한국 시각으로 가르고, 지금 반기부터 거꾸로 네 개다', () => {
  assert.deepEqual(halfYearChoices(at('2027-01-01T00:00:00+09:00')).map((c) => c.value), ['2027-H1', '2026-H2', '2026-H1', '2025-H2']);
  assert.deepEqual(halfYearChoices(at('2026-12-31T23:59:59+09:00')).map((c) => c.label), ['2026년 하반기(진행 중)', '2026년 상반기', '2025년 하반기', '2025년 상반기']);
  assert.equal(halfYearChoices(at('2026-06-30T23:59:59+09:00'))[0].value, '2026-H1');
  assert.equal(halfYearChoices(at('2026-07-01T00:00:00+09:00'))[0].value, '2026-H2');
});

test('SCR-032 ⑥-2 ASVS-1.2.10 표는 엑셀이 식으로 읽지 않게 막고, 셀 수 없는 대상자를 0으로 적지 않는다', () => {
  const csv = provisionCsv({ halfYear: '2026-H2', from: '', to: '', items: [{ kind: 'CDR', agencyName: '=cmd("x")', documents: 2, subjects: 3 }, { kind: 'SUBSCRIBER', agencyName: '서울경찰청', documents: 1, subjects: null }] });
  assert.ok(csv.startsWith('\uFEFF"반기"'));
  assert.ok(csv.includes(`"통신사실확인자료","'=cmd(""x"")","2","3"`));
  assert.ok(csv.includes('"통신이용자정보","서울경찰청","1","대상자를 지워 셀 수 없음"'));
  assert.equal(subjectsText(null), '대상자를 지워 셀 수 없음');
});
