// 첫 JS 기준선·예산 드리프트 가드(CIFIX-WB ③, docs/frontend.md §5.8, BUILD_ORDER F-08-1).
// 기준선은 예산을 넘은 경로의 잰 값이고, 소유자 결정 없이 올리면 안 된다. H-3는 2026-12-06 홈 기준선만 174.7→174.8kB로 올렸고
// 예산 170KB는 그대로다. H-2는 결제 첫 JS 예산을 옮긴 뒤 180.1~181.0kB일 때만 181KB로 올리도록 허용했다. 그 밖의 값은 막는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadJsBudgets } from '../lib/canon.mjs';
import { jsLimit } from './limits.mjs';

const baseline = JSON.parse(readFileSync(new URL('./js-baseline.json', import.meta.url), 'utf8')).pages ?? {};
const budgets = loadJsBudgets();

/** 기준선 키 → §5.8 행 */
const ROW_OF = {
  'web /': '홈·공연 상세·굿즈(ISR)',
  'web /events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01': '홈·공연 상세·굿즈(ISR)',
  'web /my/tickets': '월렛',
};

test('CIFIX-WB ③ F-08-1 H-3 홈 기준선은 174.8kB, 월렛 기준선은 165kB이고 예산은 홈 170·월렛 120kB다', () => {
  assert.equal(baseline['web /'], 174.8, '홈 기준선은 2026-12-06 H-3 소유자 결정으로 174.8kB다');
  assert.equal(baseline['web /my/tickets'], 165, '월렛 기준선은 165kB 그대로다(제품 고침으로 166kB를 맞춘다)');
  assert.equal(budgets.get('홈·공연 상세·굿즈(ISR)'), 170, '홈 예산 170KB는 H-3에서 올리지 않는다');
  assert.equal(budgets.get('월렛'), 120);
});

test('CIFIX-WB ③ F-08-1 H-2 결제 첫 JS 예산은 180 또는 181kB이고 그 밖의 값으로 올리지 않는다', () => {
  const checkout = budgets.get('결제 화면');
  assert.ok(checkout === 180 || checkout === 181, `결제 첫 JS 예산이 ${checkout}kB다. H-2는 180 또는 181kB만 허용한다`);
});

test('CIFIX-WB ③ F-08-1 jsLimit(170, 174.8)는 175.8kB이고 월렛 한도는 166kB다', () => {
  assert.equal(jsLimit(170, 174.8), 175.8);
  assert.equal(jsLimit(120, 165), 166);
});

test('CIFIX-WB ③ F-08-1 기준선은 예산을 넘은 경로에만 두고, 소유자 결정 밖의 기준선 변경이 없다', () => {
  // 기준선이 있는 경로는 모두 예산을 넘은 경로여야 한다(jsLimit가 예산 안 기준선을 거부한다)
  for (const [key, value] of Object.entries(baseline)) {
    const row = ROW_OF[key];
    assert.ok(row, `${key}: §5.8 행을 모르는 기준선이다`);
    assert.ok(value > budgets.get(row), `${key}: 기준선 ${value}kB는 예산 ${budgets.get(row)}kB를 넘은 경로에만 둔다`);
  }
});
