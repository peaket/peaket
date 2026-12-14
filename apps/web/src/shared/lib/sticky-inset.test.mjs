// 고정 띠의 높이를 문서 스크롤 여백으로 넘기기(docs/frontend.md §5.8 '첫 화면을 붙이는 작업을 짧게 둔다' ②·§5.11 '초점이 가려지지 않게',
// 계획 docs/review/plans/FIX-tbt-2026-12-15.md §2의 2·§4 T2).
// 붙이는 순간 크기를 읽으면 브라우저가 배치를 그 자리에서 다시 계산한다. 크기는 ResizeObserver(크기 관찰 도구)의 알림에서만 읽는다.
// 실제 브라우저에서 초점이 가려지지 않는지는 tools/web-checks의 FE-T18 화면 검사가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let copies = 0;
/** 붙은 띠의 목록은 모듈 상태다. 시험마다 새 모듈을 받아 섞이지 않게 한다 */
const freshModule = () => import(`./sticky-inset.ts?document=${(copies += 1)}`);

/** 고정 띠 대역. 크기를 읽는 길마다 횟수를 센다. 안쪽 높이는 위아래 안여백(padding)만큼 작다 */
function bar(height) {
  const el = {
    height,
    padding: 16,
    reads: 0,
    size: () => ({ border: el.height, content: Math.max(0, el.height - el.padding) }),
    getBoundingClientRect: () => ((el.reads += 1), { x: 0, y: 0, top: 0, left: 0, width: 360, height: el.height, right: 360, bottom: el.height }),
    getClientRects: () => [el.getBoundingClientRect()],
  };
  for (const name of ['offsetHeight', 'clientHeight', 'scrollHeight']) {
    Object.defineProperty(el, name, { get: () => ((el.reads += 1), Math.round(el.height)) });
  }
  return el;
}

/**
 * 문서와 관찰 도구 대역. 관찰 도구는 브라우저처럼 군다: observe()는 바로 알리지 않고, 배치(layout) 때 지켜보는 상자의 높이가
 * 마지막으로 알린 값(처음은 0)과 다를 때만 알린다. 그래서 숨은 띠(높이 0)는 알림이 오지 않는다.
 */
function browser(t, { observer = true } = {}) {
  const before = { document: Object.getOwnPropertyDescriptor(globalThis, 'document'), ResizeObserver: Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver') };
  t.after(() => {
    for (const [name, desc] of Object.entries(before)) {
      if (desc) Object.defineProperty(globalThis, name, desc);
      else delete globalThis[name];
    }
  });

  const vars = new Map();
  const style = { setProperty: (k, v) => void vars.set(k, v), removeProperty: (k) => void vars.delete(k), getPropertyValue: (k) => vars.get(k) ?? '' };
  globalThis.document = { documentElement: { style } };

  const observers = new Set();
  class FakeResizeObserver {
    targets = new Map();
    constructor(callback) {
      this.callback = callback;
      observers.add(this);
    }
    observe(el, options = {}) {
      this.targets.set(el, { box: options.box === 'border-box' ? 'border' : 'content', last: 0 });
    }
    unobserve(el) {
      this.targets.delete(el);
    }
    disconnect() {
      this.targets.clear();
    }
    deliver() {
      const entries = [];
      for (const [el, seen] of this.targets) {
        const size = el.size();
        if (size[seen.box] === seen.last) continue;
        seen.last = size[seen.box];
        entries.push({
          target: el,
          borderBoxSize: [{ blockSize: size.border, inlineSize: 360 }],
          contentBoxSize: [{ blockSize: size.content, inlineSize: 360 }],
          contentRect: { width: 360, height: size.content },
        });
      }
      if (entries.length > 0) this.callback(entries, this);
    }
  }
  if (observer) globalThis.ResizeObserver = FakeResizeObserver;
  else delete globalThis.ResizeObserver;

  return {
    /** 지금 적힌 여백. 변수가 없으면 undefined */
    inset: (edge) => vars.get(`--pk-sticky-${edge}`),
    layout: () => observers.forEach((o) => o.deliver()),
    watched: () => [...observers].flatMap((o) => [...o.targets.keys()]),
  };
}

test('NFR-012 FE-T18 FIX-tbt T2 ① 붙이는 순간에는 크기를 읽지 않고, 관찰 도구의 알림에서 테두리까지의 높이를 올림해 적는다', async (t) => {
  const page = browser(t);
  const { watchInset } = await freshModule();
  const el = bar(56.2);
  watchInset('top', el);
  assert.equal(el.reads, 0, '붙이는 순간 크기를 읽었다');
  assert.equal(page.inset('top'), '0px');
  page.layout();
  assert.equal(page.inset('top'), '57px');
  assert.equal(page.inset('bottom'), undefined);
  // 안내 글이 줄을 바꿔 띠가 높아진다
  el.height = 88;
  page.layout();
  assert.equal(page.inset('top'), '88px');
  // 안여백만 늘어도 띠는 높아진다(안쪽 높이는 72px 그대로)
  el.padding = 32;
  el.height = 104;
  page.layout();
  assert.equal(page.inset('top'), '104px');
});

test('NFR-012 FE-T18 FIX-tbt T2 ② 숨은 띠는 알림이 오지 않아 0px이고, 보이면 그 높이, 다시 숨으면 0px이다', async (t) => {
  const page = browser(t);
  const { watchInset } = await freshModule();
  const el = bar(0);
  watchInset('bottom', el);
  page.layout();
  assert.equal(page.inset('bottom'), '0px');
  el.height = 64;
  page.layout();
  assert.equal(page.inset('bottom'), '64px');
  el.height = 0;
  page.layout();
  assert.equal(page.inset('bottom'), '0px');
});

test('NFR-012 FE-T18 FIX-tbt T2 ③ 같은 쪽은 가장 높은 띠를 쓰고, 위와 아래는 따로 적는다', async (t) => {
  const page = browser(t);
  const { watchInset } = await freshModule();
  const offTall = watchInset('top', bar(72));
  watchInset('top', bar(48));
  watchInset('bottom', bar(90));
  page.layout();
  assert.equal(page.inset('top'), '72px');
  assert.equal(page.inset('bottom'), '90px');
  // 잰 띠가 있는 쪽에 새 띠가 붙어도 여백이 줄지 않는다
  watchInset('top', bar(60));
  assert.equal(page.inset('top'), '72px');
  offTall();
  page.layout();
  assert.equal(page.inset('top'), '60px');
});

test('NFR-012 FE-T18 FIX-tbt T2 ④ 띠를 떼면 변수를 지우고 관찰을 멈춘다', async (t) => {
  const page = browser(t);
  const { watchInset } = await freshModule();
  const el = bar(56);
  const off = watchInset('top', el);
  page.layout();
  assert.equal(page.inset('top'), '56px');
  assert.deepEqual(page.watched(), [el]);
  off();
  assert.equal(page.inset('top'), undefined);
  assert.deepEqual(page.watched(), []);
  el.height = 80;
  page.layout();
  assert.equal(page.inset('top'), undefined, '뗀 띠가 다시 적었다');
});

test('NFR-012 FE-T18 FIX-tbt T2 ⑤ 관찰 도구가 없는 브라우저에서는 붙일 때 바로 재고, 떼면 지운다', async (t) => {
  const page = browser(t, { observer: false });
  const { watchInset } = await freshModule();
  const off = watchInset('top', bar(56.2));
  assert.equal(page.inset('top'), '57px');
  off();
  assert.equal(page.inset('top'), undefined);
});

test('NFR-012 FE-T18 FIX-tbt T2 ⑥ 화면이 쓰는 useStickyInset의 ref도 붙이는 순간 크기를 읽지 않고 알림에서 적는다', async (t) => {
  const page = browser(t);
  const { useStickyInset } = await freshModule();
  let ref;
  function Bar() {
    ref = useStickyInset('bottom');
    return null;
  }
  renderToStaticMarkup(createElement(Bar));
  assert.equal(ref(null), undefined);
  const el = bar(56.2);
  const off = ref(el);
  assert.equal(el.reads, 0, '붙이는 순간 크기를 읽었다');
  page.layout();
  assert.equal(page.inset('bottom'), '57px');
  off();
  assert.equal(page.inset('bottom'), undefined);
});
