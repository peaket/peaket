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
  // 테두리는 진한 색(--k), 안쪽은 상태 색(--b)을 바탕에 옅게(--f) 섞은 색이다. 상태는 세 값만 바꾼다
  assert.equal(seat.border, '2px solid var(--k)');
  assert.equal(seat['background-color'], 'color-mix(in srgb,var(--b) var(--f),var(--surface))');
  assert.deepEqual([seat['--b'], seat['--f'], seat['--k']], ['var(--seat-available)', '12%', 'var(--b)']);
  const mixed = (n) => `color-mix(in srgb,var(--b) ${n}%,var(--text))`;
  for (const [cls, b, f, k] of [
    ['.seat.held', 'held', '32%', mixed(40)],
    ['.seat.sold', 'sold', '14%', mixed(55)],
    ['.seat.unav', 'unavailable', '42%', mixed(40)],
    ['.seat.mine', 'mine', undefined, undefined],
    ['.seat.wc', 'wheelchair', undefined, undefined],
  ]) {
    const r = rule(cls);
    assert.deepEqual([r['--b'], r['--f'], r['--k']], [`var(--seat-${b})`, f, k], cls);
    // 색 선언을 다시 적으면 세 값이 먹지 않고, 빌드가 규칙을 두 벌로 만든다
    assert.ok(!('border-color' in r) && !('background-color' in r), `${cls}가 색을 다시 적는다`);
    if (k) assert.match(r['background-image'], /var\(--k\)/, `${cls} 무늬는 진한 색이다`);
  }
  assert.match(css, /\.seat\.mine::after,\.seat\.wc::after\{[^}]*background:var\(--k\)/);
  assert.equal(rule('.seat.gap')['border-color'], 'transparent');
});
