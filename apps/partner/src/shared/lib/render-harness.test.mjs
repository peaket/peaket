// 그리기 도우미(render.test.harness.mjs)의 실행부가 상태와 요소를 React의 규칙대로 남기고 버리는지 본다.
// '아래 화면의 입력이 남는다'(FEAT-partner-urgent-notice-2026-12-22 UN-14) 같은 시험이 이 규칙에 기댄다. 규칙: 같은 자리에 같은 종류면 남고, 자신이나 조상의 종류·key가 바뀌면 그 아래를 모두 버린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Activity, createContext, createElement as h, Fragment, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { open, serverOf, textOf } from './render.test.harness.mjs';
import { leavesNoTrace } from './render.test.auth.mjs';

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

test('AS 도우미 ⑤ 사라진 요소의 ref는 React처럼 null이 되거나 정리 함수를 부르고, 그 칸의 값을 더 든 것으로 보지 않는다', async (t) => {
  const calls = [];
  const plain = (el) => void calls.push(el === null ? '끊음' : '이음');
  const withCleanup = () => () => void calls.push('정리');
  let kept;
  function Page() {
    const [on, setOn] = useState(true);
    const ref = useRef(null);
    kept = ref;
    return h(Fragment, null, on ? h('input', { ref, id: 'secret', defaultValue: '' }) : null, on ? h('p', { ref: plain }) : null, on ? h('p', { ref: withCleanup }) : null, h('button', { type: 'button', onClick: () => setOn(false) }, '지우기'));
  }
  const s = await openPage(t, Page);
  await s.change(s.all((n) => n.id === 'secret')[0], 'secret-1');
  assert.deepEqual([kept.current?.id, s.remembers('secret-1'), calls], ['secret', true, ['이음']]);
  await s.click(s.button('지우기'));
  assert.deepEqual([kept.current, s.remembers('secret-1')], [null, false]);
  assert.deepEqual(calls.toSorted(), ['끊음', '이음', '정리'].toSorted());
});

test('AS 도우미 ⑥ 첫 보내기 버튼이 꺼져 있으면 칸에서 Enter를 쳐도 폼이 가지 않는다', async (t) => {
  let sent = 0;
  function Page() {
    const [busy, setBusy] = useState(false);
    const onSubmit = (e) => {
      e.preventDefault();
      sent += 1;
      setBusy(true);
    };
    return h('form', { onSubmit }, h('input', { id: 'field' }), h('button', { type: 'submit', disabled: busy }, '보내기'));
  }
  const s = await openPage(t, Page);
  s.all((n) => n.id === 'field')[0].focus();
  await s.key('Enter');
  await s.key('Enter');
  assert.equal(sent, 1);
});

for (const [n, what, write] of [
  ['⑦', '빈칸을 +로 적은 주소', (secret) => window.history.replaceState(null, '', `/memo?${new URLSearchParams({ p: secret })}`)],
  ['⑧', '%20으로 적은 주소', (secret) => window.history.replaceState(null, '', `/memo?p=${encodeURIComponent(secret)}`)],
  ['⑨', '주소 안의 주소', (secret) => window.location.replace(`/login?next=${encodeURIComponent(`/memo?${new URLSearchParams({ p: secret })}`)}`)],
  ['⑩', '기록의 상태', (secret) => window.history.replaceState({ secret }, '', '/memo')],
  ['⑪', '저장소', (secret) => window.sessionStorage.setItem('p', JSON.stringify({ secret }))],
  ['⑫', '콘솔의 오류', (secret) => console.debug(new Error(secret).message)],
]) {
  test(`AS 도우미 ${n} 비밀이 남은 자리를 찾는다: ${what}`, async (t) => {
    const secret = '강가의 돌 +50% & 100';
    const s = await openPage(t, () => h('button', { type: 'button', onClick: () => write(secret) }, '남기기'));
    leavesNoTrace(s, [secret]);
    await s.click(s.button('남기기'));
    assert.throws(() => leavesNoTrace(s, [secret]), /비밀 값이 남았다/);
  });
}

/* 공연 화면의 시험(FEAT-partner-event-truth-2026-12-23)이 기대는 규칙 */

test('ET 도우미 ① ref 하나를 다른 요소로 옮기면 앞으로든 뒤로든 새 요소를 가리킨다(RV-14)', async (t) => {
  let ref;
  function Page() {
    const [at, setAt] = useState('b');
    ref = useRef(null);
    return h(Fragment, null, ...['a', 'b', 'c'].map((id) => h('p', { key: id, id, ref: at === id ? ref : undefined })), ...['a', 'c'].map((id) => h('button', { key: `to-${id}`, type: 'button', onClick: () => setAt(id) }, id)));
  }
  const s = await openPage(t, Page);
  const seen = [ref.current.id];
  for (const id of ['a', 'c', 'a']) {
    await s.click(s.button(id));
    seen.push(ref.current?.id);
  }
  assert.deepEqual(seen, ['b', 'a', 'c', 'a']);
});

test('ET 도우미 ② body로 보낸 포털도 그린다(RV-15)', async (t) => {
  function Page() {
    const [on, setOn] = useState(false);
    return h(Fragment, null, h('button', { type: 'button', onClick: () => setOn(true) }, '열기'), on ? createPortal(h('div', { role: 'dialog' }, '묻는 글'), document.body) : null);
  }
  const s = await openPage(t, Page);
  await s.click(s.button('열기'));
  assert.deepEqual(s.shown((n) => n.getAttribute('role') === 'dialog').map(textOf), ['묻는 글']);
});

test('ET 도우미 ③ 고르기 칸은 고르지 않았으면 첫 선택지이고, 라디오는 제 값을, 파일 칸은 고른 파일을 준다. 값을 비우면 파일도 비워진다', async (t) => {
  const seen = [];
  function Page() {
    const file = useRef(null);
    return h('form', { id: 'f' }, h('select', { name: 'pick' }, h('option', null, '전체'), h('option', { value: 'b' }, '둘째')), h('input', { type: 'radio', value: 'grade', onChange: (e) => seen.push([e.target.value, e.target.checked]) }), h('input', { ref: file, name: 'list', type: 'file', onChange: (e) => seen.push(e.target.files[0].name) }), h('button', { type: 'button', onClick: () => (file.current.value = '') }, '비우기'));
  }
  const s = await openPage(t, Page);
  const [radio] = s.all((n) => n.getAttribute('type') === 'radio');
  const [file] = s.all((n) => n.getAttribute('type') === 'file');
  const data = () => [...new FormData(s.all((n) => n.tag === 'form')[0])].map(([k, v]) => [k, typeof v === 'string' ? v : v.name]);
  await s.check(radio);
  await s.attach(file, new File(['x'], '명단.csv'));
  assert.deepEqual(seen, [['grade', true], '명단.csv']);
  assert.deepEqual(data(), [['pick', '전체'], ['list', '명단.csv']]);
  await s.click(s.button('비우기'));
  assert.deepEqual(data(), [['pick', '전체']]);
});

test('ET 도우미 ④ 고르기 칸은 처음의 defaultValue로 고르고, 값만 바꾸면 그대로이며, key가 바뀌면 새 값이다', async (t) => {
  let set;
  function Page() {
    const [{ value, key }, change] = useState({ value: 'a', key: 1 });
    set = change;
    return h('select', { key, defaultValue: value }, ...['a', 'b', 'c'].map((x) => h('option', { key: x, value: x }, x)));
  }
  const s = await openPage(t, Page);
  const now = () => s.all((n) => n.tag === 'select')[0].value;
  const seen = [now()];
  for (const next of [{ value: 'b', key: 1 }, { value: 'c', key: 2 }]) {
    set(next);
    await s.settle();
    seen.push(now());
  }
  assert.deepEqual(seen, ['a', 'a', 'c']);
});

/* 상품 화면의 시험(FEAT-partner-merch-screens-2026-12-23)이 기대는 규칙 */

test('MS 도우미 ① 꺼진 칸은 초점을 받지 못하고, 초점이 있던 칸을 끄면 초점을 잃는다', async (t) => {
  let set;
  let field;
  function Page() {
    const [off, change] = useState(false);
    set = change;
    field = useRef(null);
    return h('input', { ref: field, disabled: off });
  }
  const s = await openPage(t, Page);
  field.current.focus();
  assert.equal(s.focused(), field.current);
  set(true);
  await s.settle();
  assert.equal(s.focused(), null);
  field.current.focus();
  assert.equal(s.focused(), null);
  set(false);
  await s.settle();
  field.current.focus();
  assert.equal(s.focused(), field.current);
});

test('MS 도우미 ② 코드로 누른 내려받기 링크와 그 내용이 남는다', async (t) => {
  function save() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['가,나']));
    a.download = '양식.csv';
    document.body.append(a);
    a.click();
    a.remove();
  }
  const s = await openPage(t, () => h('button', { type: 'button', onClick: save }, '받기'));
  await s.click(s.button('받기'));
  assert.deepEqual([s.downloads.map((d) => d.name), await s.downloads[0].text()], [['양식.csv'], '가,나']);
});

test('MS 도우미 ③ FileReader로도 파일을 읽는다. 읽을 글자 표를 고를 수 있다', async (t) => {
  const seen = [];
  const read = (e) => {
    const reader = new FileReader();
    reader.onload = () => seen.push(reader.result);
    reader.readAsText(e.target.files[0], 'euc-kr');
  };
  const s = await openPage(t, () => h('input', { type: 'file', onChange: read }));
  await s.attach(s.all((n) => n.tag === 'input')[0], new File([new Uint8Array([0xb0, 0xa1])], 'x.csv'));
  assert.deepEqual(seen, ['가']);
});

test('MS 도우미 ⑤ 다음 그림(requestAnimationFrame)이나 setTimeout(0)으로 미룬 일도 누른 뒤에 끝나 있다. 잇달아 미뤄도, 거두면 돌지 않는다', async (t) => {
  const seen = [];
  function Page() {
    const [n, set] = useState(0);
    useEffect(() => {
      if (n === 1) setTimeout(() => (seen.push('타이머'), set(2)), 0);
      if (n === 2) requestAnimationFrame(() => seen.push('그림'));
      if (n === 1) cancelAnimationFrame(requestAnimationFrame(() => seen.push('거둔 일')));
    }, [n]);
    return h('button', { type: 'button', onClick: () => set(1) }, '누르기');
  }
  const s = await openPage(t, Page);
  await s.click(s.button('누르기'));
  assert.deepEqual(seen, ['타이머', '그림']);
});

test('MS 도우미 ⑥ 폭을 정해 열면 그 폭에서 숨기는 것만 가려지고, 미디어 질의도 폭으로 답한다. 폭이 없으면 폭마다의 클래스를 보지 않는다', async (t) => {
  const rows = [['표', 'max-md:hidden'], ['카드', 'col md:hidden'], ['큰 화면', 'hidden md:flex'], ['데스크톱', 'hidden lg:block'], ['태블릿만', 'hidden md:max-lg:inline'], ['늘', 'flex'], ['없음', 'hidden']];
  const seen = {};
  for (const width of [375, 767, 768, 1279, 1280, undefined]) {
    await t.test(String(width), async (t2) => {
      const Page = () => h(Fragment, null, ...rows.map(([name, className]) => h('p', { key: name, className }, name)), window.matchMedia('(min-width: 768px)').matches ? h('p', null, '넓음') : null, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? h('p', null, '움직임') : null);
      const s = await openPage(t2, Page, width === undefined ? {} : { width });
      seen[width] = s.shown((n) => n.tag === 'p').map(textOf).join(' ');
    });
  }
  assert.deepEqual(seen, { 375: '카드 늘', 767: '카드 늘', 768: '표 큰 화면 태블릿만 늘 넓음', 1279: '표 큰 화면 태블릿만 늘 넓음', 1280: '표 큰 화면 데스크톱 늘 넓음', undefined: '표 카드 늘' });
});

test('MS 도우미 ④ 이어 치면 있던 글 뒤에 붙고, 글을 모두 고른 뒤 치면 바뀐다. 초점이 없으면 쳐지지 않는다', async (t) => {
  let field;
  function Page() {
    const [value, set] = useState('');
    field = useRef(null);
    return h('input', { ref: field, value, onChange: (e) => set(e.target.value) });
  }
  const s = await openPage(t, Page);
  const seen = [];
  const type = async (text) => (await s.type(text), seen.push(field.current.value));
  await type('가');
  field.current.focus();
  await type('나');
  await type('다');
  field.current.select();
  await type('라');
  await type('마');
  assert.deepEqual(seen, ['', '나', '나다', '라', '라마']);
});
