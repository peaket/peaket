// 그리기 도우미(render.test.harness.mjs)의 실행부가 상태와 요소를 React의 규칙대로 남기고 버리는지 본다.
// '아래 화면의 입력이 남는다'(FEAT-partner-urgent-notice-2026-12-22 UN-14) 같은 시험이 이 규칙에 기댄다. 규칙: 같은 자리에 같은 종류면 남고, 자신이나 조상의 종류·key가 바뀌면 그 아래를 모두 버린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContext, createElement as h, Fragment, useEffect, useState } from 'react';
import { open, serverOf } from './render.test.harness.mjs';

const PlainA = ({ children }) => children;
const PlainB = ({ children }) => children;
const One = createContext(null);
const Two = createContext(null);

/** 글을 쓰는 칸을 둔 화면을 열고, 감싼 것을 wrap(false) → wrap(true)로 바꾼 뒤 남은 것을 본다 */
async function rewrap(t, wrap) {
  const life = [];
  function Field() {
    const [text, setText] = useState('');
    useEffect(() => {
      life.push('붙음');
      return () => void life.push('떨어짐');
    }, []);
    return h('input', { id: 'field', value: text, onChange: (e) => setText(e.target.value) });
  }
  function Page() {
    const [on, setOn] = useState(false);
    return h('main', null, h('button', { type: 'button', onClick: () => setOn(true) }, '바꾸기'), wrap(on, h(Field)));
  }
  const s = await open(t, { pathname: '/', server: serverOf({}), screen: async () => h(Page) });
  const field = () => s.all((n) => n.getAttribute('id') === 'field')[0];
  await s.change(field(), '쓰던 글');
  const before = field();
  // 누르면 초점이 버튼으로 가므로 처리기만 부른다
  s.button('바꾸기').props.onClick();
  before.focus();
  await s.settle();
  return { value: field().getAttribute('value'), sameElement: field() === before, focused: s.focused() === field(), life };
}

const KEPT = { value: '쓰던 글', sameElement: true, focused: true, life: ['붙음'] };
const DROPPED = { value: '', sameElement: false, focused: false, life: ['붙음', '떨어짐', '붙음'] };

for (const [n, what, wrap] of [
  ['①', '감싼 태그의 속성만 바뀌면', (on, field) => h('div', { className: on ? 'b' : 'a' }, field)],
  ['②', '앞에 형제가 생기면', (on, field) => h('div', null, on && h('p', null, '알림'), field)],
  ['③', '감싼 컴포넌트가 다시 그려지기만 하면', (on, field) => h(PlainA, { on }, field)],
  ['④', 'key 없는 Fragment 하나를 씌우면', (on, field) => h('div', null, on ? h(Fragment, null, field) : field)],
]) {
  test(`UN-14 ⑧ 도우미 ${n} ${what} 쓴 글·요소·초점이 남는다`, async (t) => {
    assert.deepEqual(await rewrap(t, wrap), KEPT);
  });
}

for (const [n, what, wrap] of [
  ['⑤', '감싼 태그가 바뀌면', (on, field) => h(on ? 'section' : 'div', null, field)],
  ['⑥', '감싼 컴포넌트가 바뀌면', (on, field) => h(on ? PlainB : PlainA, null, field)],
  ['⑦', '두 단계 위의 태그가 바뀌면', (on, field) => h(on ? 'section' : 'div', null, h('p', null, h(PlainA, null, field)))],
  ['⑧', '감싼 문맥이 다른 문맥으로 바뀌면', (on, field) => h(on ? One : Two, { value: 1 }, field)],
  ['⑨', '태그 하나를 더 씌우면', (on, field) => (on ? h('div', null, field) : field)],
  ['⑩', '감싼 것의 key가 바뀌면', (on, field) => h('div', { key: on ? 'b' : 'a' }, field)],
]) {
  test(`UN-14 ⑧ 도우미 ${n} ${what} 쓴 글이 사라지고 새 요소가 되며 초점을 잃는다`, async (t) => {
    assert.deepEqual(await rewrap(t, wrap), DROPPED);
  });
}
