// 좌석 상태 표현은 진한 테두리와 연한 안쪽 배경을 함께 쓴다(2026-12-18 수동 검수).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../src/styles/kit.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\n)${escaped}\\{([^}]*)\\}`).exec(css);
  assert.ok(m, `${selector} 규칙이 없다`);
  return Object.fromEntries(
    m[1]
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => {
        const at = x.indexOf(':');
        return [x.slice(0, at).trim(), x.slice(at + 1).trim()];
      }),
  );
};

test('좌석 범례 아이콘은 진한 테두리와 연한 배경을 쓰고 무늬·아이콘은 진한 상태 색이다', () => {
  const seat = rule('.seat');
  assert.equal(seat.border, '2px solid var(--seat-available)');
  assert.match(seat['background-color'], /^color-mix\(in srgb,var\(--seat-available\) 12%,var\(--surface\)\)$/);
  for (const cls of ['.seat.held', '.seat.sold', '.seat.unav', '.seat.mine', '.seat.wc']) {
    const r = rule(cls);
    assert.match(r['border-color'], /^color-mix\(|^var\(/, `${cls} 테두리`);
    assert.match(r['background-color'], /^color-mix\(in srgb,var\(--seat-/, `${cls} 연한 배경`);
  }
  assert.equal(rule('.seat.mine::after').background, 'var(--seat-mine)');
  assert.equal(rule('.seat.wc::after').background, 'var(--seat-wheelchair)');
  assert.equal(rule('.seat.gap')['border-color'], 'transparent');
});
