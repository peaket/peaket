// 예매 줄(CMP-065, ADR-0635)을 소스로 확인한다. 그려지는 모양과 나가기 확인은 apps/web/src/widgets/app-shell/booking-bar.test.mjs가 본다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('CMP-065 예매 줄의 이전 단계 화살표는 backHref가 있을 때만 닫기보다 앞에 둔다', () => {
  const bar = read('../src/components/WebShell/BookingBar.tsx');
  assert.match(bar, /booking\.backHref\s*\n\s*\? renderLinkOrAnchor\(/);
  assert.match(bar, /"aria-label": booking\.backLabel \?\? "이전 단계로 가기"/);
  assert.ok(bar.indexOf('ic-arrow-left') < bar.lastIndexOf('{closeIcon}'));
});

test('CMP-065 예매 줄 모양은 한 파일에 두고 소비자 웹과 대기실이 함께 싣는다', () => {
  for (const entry of ['../src/styles/web.css', '../src/styles/index.css', '../../../apps/web/queue-room/src/styles/entry.css']) {
    assert.match(read(entry), /@import "(\.|@peaket\/ds)\/booking-bar\.css"/, entry);
  }
  const css = read('../src/styles/booking-bar.css');
  assert.match(css, /\.booking-bar \{ position: sticky; top: 0;/);
  assert.match(css, /@media \(max-height: 320px\) \{\s*\.booking-bar \{ position: static; \}/);
});
