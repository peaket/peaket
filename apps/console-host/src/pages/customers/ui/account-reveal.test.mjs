// F-06-5 ⑫ 세부 6 SCR-066 계정 요약 [열람] 단추와 보존 끝 안내 부품(2026-12-04 kind 확인 결함 K2, 시험 리뷰 TR-03).
// 정본: d5 CMP-001 disabled-with-reason(막은 단추는 까닭을 함께 보인다: 단추의 aria-describedby가 까닭 글 요소를 가리키고 title에도 같은 글),
// 계획 F-06-5 K2 '기대 동작'(계정 요약에 보존 끝 안내 role="status"와 [열람] 비활성 + 까닭).
// 부품은 props만으로 그리는 서버 그리기로 본다: state = model/reveal.ts revealStateOf의 결과, onReveal = 사유 대화상자 열기.
// 구현 전 트리에는 ui/AccountReveal.tsx가 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from '../../dashboard/ui/live/live.test.html.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { AccountRevealButton, RetentionNotice } = await import('./AccountReveal.tsx');

const noop = () => undefined;
const ENDED = { enabled: false, reason: '탈퇴·보존 기간이 끝나 값을 지웠습니다', retentionEnded: true };
const EMPTY = { enabled: false, reason: '열 수 있는 가린 값이 없습니다', retentionEnded: false };
const OPEN = { enabled: true, reason: null, retentionEnded: false };

const attrsOf = (tag) => Object.fromEntries([...tag.matchAll(/([^\s"'>/=]+)(?:="([^"]*)")?/g)].slice(1).map((a) => [a[1], a[2] ?? '']));
function buttonOf(html) {
  const m = /<button(\s[^>]*)?>([\s\S]*?)<\/button>/.exec(html);
  assert.ok(m, '단추가 없다');
  return { attrs: attrsOf(`<button${m[1] ?? ''}>`), text: textOf(m[2]) };
}
/** id가 그 값인 요소의 글(요소 이름은 묻지 않는다) */
function textById(html, id) {
  const at = html.indexOf(` id="${id}"`);
  if (at < 0) return null;
  const open = html.lastIndexOf('<', at);
  const name = /^<([a-z0-9]+)/.exec(html.slice(open))?.[1];
  const bodyStart = html.indexOf('>', at) + 1;
  const close = html.indexOf(`</${name}>`, bodyStart);
  return name && close > 0 ? textOf(html.slice(bodyStart, close)) : null;
}

test('F-06-5 ⑫ 세부 6 막힌 [열람] 단추는 disabled이고 aria-describedby가 가리키는 요소와 title이 까닭 글이다(보존 끝·가린 값 없음 둘 다)', () => {
  for (const state of [ENDED, EMPTY]) {
    const html = renderToString(createElement(AccountRevealButton, { state, onReveal: noop }));
    const b = buttonOf(html);
    assert.match(b.text, /열람/);
    assert.ok('disabled' in b.attrs, `${state.reason}: disabled가 없다`);
    assert.equal(b.attrs.title, state.reason);
    const target = b.attrs['aria-describedby'];
    assert.ok(target, `${state.reason}: aria-describedby가 없다`);
    assert.equal(textById(html, target), state.reason, `${state.reason}: aria-describedby가 가리키는 요소의 글`);
  }
});

test('F-06-5 ⑫ 세부 6 켜진 [열람] 단추는 disabled가 없고 까닭 글을 그리지 않는다', () => {
  const html = renderToString(createElement(AccountRevealButton, { state: OPEN, onReveal: noop }));
  const b = buttonOf(html);
  assert.match(b.text, /열람/);
  assert.equal('disabled' in b.attrs, false);
  assert.doesNotMatch(textOf(html), /지웠습니다|가린 값이 없습니다/);
});

test('F-06-5 ⑫ 세부 6 보존 끝이면 안내가 role="status"로 그 까닭 글을 보이고, 보존 끝이 아니면 아무것도 그리지 않는다', () => {
  const html = renderToString(createElement(RetentionNotice, { state: ENDED }));
  const m = /<(\w+)[^>]*\srole="status"[^>]*>([\s\S]*?)<\/\1>/.exec(html);
  assert.ok(m, 'role="status" 안내가 없다');
  assert.ok(textOf(m[2]).includes(ENDED.reason), textOf(m[2]));
  assert.equal(renderToString(createElement(RetentionNotice, { state: EMPTY })), '');
  assert.equal(renderToString(createElement(RetentionNotice, { state: OPEN })), '');
});
