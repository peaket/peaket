// 그리기 도우미(render.test.harness.mjs)의 실행부가 상태와 요소를 React의 규칙대로 남기고 버리는지 본다.
// '아래 화면의 입력이 남는다'(FEAT-partner-urgent-notice-2026-12-22 UN-14) 같은 시험이 이 규칙에 기댄다. 규칙: 같은 자리에 같은 종류면 남고, 자신이나 조상의 종류·key가 바뀌면 그 아래를 모두 버린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Activity, createContext, createElement as h, Fragment, useEffect, useRef, useState } from 'react';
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

/* 로그인·계정 보안 화면의 시험(FEAT-partner-account-security-2026-12-23)이 기대는 규칙 */

const openPage = (t, Page, o = {}) => open(t, { pathname: '/memo', server: serverOf({}), screen: async () => h(Page), ...o });

test('AS 도우미 ① 보내기 버튼이나 Enter만 폼을 보내고, FormData는 켜진 칸의 지금 값을 읽는다', async (t) => {
  const sent = [];
  const onSubmit = (e) => {
    e.preventDefault();
    sent.push(Object.fromEntries(new FormData(e.currentTarget)));
  };
  const s = await openPage(t, () => h('form', { onSubmit }, h('input', { name: 'free', defaultValue: '처음' }), h('input', { name: 'off', defaultValue: 'x', disabled: true }), h('button', { type: 'button' }, '보기'), h('button', null, '보내기')));
  await s.click(s.button('보기'));
  assert.deepEqual(sent, []);
  const [free] = s.all((n) => n.getAttribute('name') === 'free');
  await s.change(free, '고친 값');
  await s.click(s.button('보내기'));
  free.focus();
  await s.key('Enter');
  assert.deepEqual(sent, [{ free: '고친 값' }, { free: '고친 값' }]);
});

test('AS 도우미 ② <Activity mode="hidden">과 hidden은 상태를 두고 가리며, Activity는 효과도 거뒀다가 다시 돌린다', async (t) => {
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
    const [mode, setMode] = useState('visible');
    return h(Fragment, null, h('button', { type: 'button', onClick: () => setMode(mode === 'visible' ? 'hidden' : 'visible') }, '바꾸기'), h(Activity, { mode }, h(Field), '가린 글'), h('p', { hidden: mode === 'hidden' }, '함께 가린 글'));
  }
  const s = await openPage(t, Page);
  const seen = () => [s.shown((n) => n.id === 'field').length, /함께 가린 글/.test(s.shownText())];
  await s.change(s.all((n) => n.id === 'field')[0], '쓰던 글');
  await s.click(s.button('바꾸기'));
  assert.deepEqual([seen(), life], [[0, false], ['붙음', '떨어짐']]);
  await s.click(s.button('바꾸기'));
  assert.deepEqual([seen(), life], [[1, true], ['붙음', '떨어짐', '붙음']]);
  assert.equal(s.all((n) => n.id === 'field')[0].value, '쓰던 글');
});

test('AS 도우미 ③ 화면이 든 비밀은 상태·ref·칸 어디에 있든 찾고, 버리면 찾지 못한다', async (t) => {
  for (const where of ['state', 'ref', 'input']) {
    await t.test(where, async (t2) => {
      function Page() {
        const [state, setState] = useState({ deep: [where === 'state' ? 'secret-1' : ''] });
        const ref = useRef(where === 'ref' ? 'secret-1' : '');
        return h(Fragment, null, where === 'input' && state !== null ? h('input', { defaultValue: 'secret-1' }) : null, h('button', { type: 'button', onClick: () => ((ref.current = ''), setState(null)) }, '버리기'));
      }
      const s = await openPage(t2, Page);
      assert.equal(s.remembers('secret-1'), true);
      await s.click(s.button('버리기'));
      assert.equal(s.remembers('secret-1'), false);
    });
  }
});

test('AS 도우미 ④ 첫 효과에서 고친 주소를 라우터는 모르고, 그 뒤에 라우터의 상태 없이 고친 주소는 기억한다', async (t) => {
  let later;
  function Page() {
    useEffect(() => {
      window.history.replaceState(window.history.state, '', '/memo');
      later = () => window.history.replaceState(null, '', '/memo');
    }, []);
    return null;
  }
  const s = await openPage(t, Page, { hash: '#token=x' });
  assert.equal(s.window.location.hash, '');
  s.routerWritesAddress();
  assert.equal(s.window.location.hash, '#token=x');
  later();
  s.routerWritesAddress();
  assert.equal(s.window.location.hash, '');
});
