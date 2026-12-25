// 아코디언 패널은 hidden 대신 data-open과 inert를 써서 높이 전환 중에도 접근성을 지킨다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const files = [
  ['FaqSection.tsx', readFileSync(new URL('./FaqSection.tsx', import.meta.url), 'utf8')],
  ['DetailModalViews.tsx', readFileSync(new URL('../../event-detail/ui/DetailModalViews.tsx', import.meta.url), 'utf8')],
];

test('HOME-ACC ① FAQ와 상세 아코디언 패널은 data-open으로 열림을 알리고 닫힘에 inert를 건다', () => {
  for (const [name, src] of files) {
    assert.doesNotMatch(src, /className=\{?["'{][^>]*acc-panel[^>]*hidden=/, `${name}: acc-panel에 hidden이 남았다`);
    assert.match(src, /acc-panel[^>]*data-open=/, `${name}: acc-panel에 data-open이 없다`);
    assert.match(src, /acc-panel[^>]*inert=\{!/, `${name}: acc-panel 닫힘에 inert가 없다`);
    assert.match(src, /acc-panel-inner/, `${name}: acc-panel-inner가 없다`);
  }
});
