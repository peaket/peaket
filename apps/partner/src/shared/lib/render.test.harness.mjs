// 파트너 화면을 실제로 부르고 누르는 시험 도우미(시험 전용, 계획 FEAT-partner-shell-account-2026-12-22 §5).
// 저장소에 jsdom이 없어, 부품·훅·문맥·효과를 그대로 부르는 작은 실행부를 둔다. 제품 코드는 하나도 가짜로 바꾸지 않는다.
// 바꾸는 경계는 셋뿐이다: 네트워크(fetch), 브라우저 전역(window·document·저장소·주소·바깥 스크립트), next의 라우터(render.test.resolve.mjs).
//   const s = await open({ pathname, search, server, screen: async (load) => element });
//   s.text() · s.button('로그아웃') · await s.click(노드) · await s.until(() => 조건) · server.count('GET', 경로)
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { environmentManager, timeoutManager } from '@tanstack/react-query';
import * as React from 'react';
import { renderToString } from 'react-dom/server';

register('./render.test.resolve.mjs', import.meta.url);

// 서버 값 캐시는 처음 읽힐 때 창이 있는지로 서버인지 정한다. 이 실행부는 화면을 열 때 창을 만드므로 물을 때마다 보게 한다
environmentManager.setIsServer(() => typeof window === 'undefined');
// 화면을 닫은 뒤 캐시를 치우는 타이머(5분)가 시험 프로세스를 붙잡지 않게 한다. 전역은 부를 때 읽어 시험이 멈춘 시계도 따르고,
// 지울 때는 만든 시계로 지운다(앞 시험이 멈춘 시계의 타이머를 다음 시험의 시계로 지우면 Node의 가짜 시계가 깨진다)
const startWith = (start, clear) => (fn, ms) => {
  const stop = globalThis[clear];
  const timer = globalThis[start](fn, ms);
  timer?.unref?.();
  return { stop: () => stop(timer) };
};
timeoutManager.setTimeoutProvider({
  setTimeout: startWith('setTimeout', 'clearTimeout'),
  clearTimeout: (timer) => timer?.stop(),
  setInterval: startWith('setInterval', 'clearInterval'),
  clearInterval: (timer) => timer?.stop(),
});

const SRC = new URL('../../', import.meta.url).href;
export const API = 'https://partner-api.peaket.example';

/* ---------- 작은 React 실행부 ---------- */

// 훅은 react가 지금 실행부(H)에 넘긴다. react-dom도 같은 자리를 채운다. react 판은 잠금 파일에 고정돼 있다
const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
const TYPE = Object.fromEntries(['fragment', 'strict_mode', 'suspense', 'profiler', 'context', 'consumer', 'memo', 'forward_ref', 'lazy', 'portal'].map((n) => [n, Symbol.for(`react.${n}`)]));
const changed = (a, b) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
const ACTIVITY = Symbol.for('react.activity');
const PASS_THROUGH = new Set([TYPE.fragment, TYPE.strict_mode, TYPE.suspense, TYPE.profiler, ACTIVITY]);

/** 선택자의 풀이. 줄이 백 개를 넘는 표에서는 요소마다 다시 풀면 시험이 느려진다 */
const parsed = new Map();
const selectorsOf = (selector) => parsed.get(selector) ?? (parsed.set(selector, selector.split(',').map(selectorOf)), parsed.get(selector));
/** 선택자 하나(콤마 없이): .클래스, 태그, [속성], [속성="값"], :not([속성…]) */
function selectorOf(one) {
  const byClass = /^\.([\w-]+)$/.exec(one.trim());
  if (byClass) return { tag: '', className: byClass[1], attributes: [] };
  const m = /^([a-z]*)((?:\[[\w-]+(?:="[^"]*")?\]|:not\(\[[\w-]+(?:="[^"]*")?\]\))*)$/.exec(one.trim());
  if (!m || one.trim() === '') throw new Error(`시험 실행부가 모르는 선택자: ${one}`);
  const attributes = [...m[2].matchAll(/(:not\()?\[([\w-]+)(?:="([^"]*)")?\]/g)].map(([, not, name, value]) => ({ wanted: !not, name, value }));
  return { tag: m[1], attributes };
}
/** React가 다른 이름으로 받는 속성 */
const PROP_OF = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', autofocus: 'autoFocus' };

/** 종류(태그·컴포넌트·문맥)마다의 번호. 자식의 자리에 넣어, 부모의 종류가 바뀌면 React처럼 그 아래의 상태와 요소를 모두 버린다 */
const typeIds = new Map();
const idOf = (type) => typeIds.get(type) ?? (typeIds.set(type, typeIds.size), typeIds.size - 1);

/** 화면 요소 하나. DOM에서 시험과 제품 코드가 쓰는 만큼만 흉내 낸다. 다시 그려도 같은 자리의 같은 태그는 같은 요소다 */
class Node {
  #listeners = new Map();
  /** 화면이 값을 들고 있지 않은 입력 칸(value 속성 없음)에 사람이 적은 값 */
  #typed;
  /** 파일 칸에 고른 파일들(브라우저처럼 value에 빈 글을 넣으면 비운다) */
  files = [];
  /** 포털이 붙을 자리로 쓸 수 있는 진짜 요소로 본다(react-dom이 nodeType을 본다) */
  nodeType = 1;
  constructor(tag, props, parent) {
    Object.assign(this, { tag, props, parent, children: [], isConnected: true, style: {}, firstDefault: props.defaultValue });
  }
  /** 자리를 재지 않는다. 화면에 붙어 있으면 보이는 것으로 답한다 */
  get offsetParent() {
    return this.isConnected ? this.parent : null;
  }
  get value() {
    const own = this.props.value ?? this.#typed ?? this.props.defaultValue;
    // React는 고르기 칸의 defaultValue를 처음 만들 때만 쓴다. 값만 바꾸면 고른 것이 그대로다(react-dom의 select 갱신)
    if (this.tag === 'select' && this.props.value === undefined && this.#typed === undefined && this.firstDefault !== undefined) return String(this.firstDefault);
    // 아무것도 고르지 않은 고르기 칸은 브라우저가 첫 선택지를 고른 채 보인다
    if (own === undefined && this.tag === 'select') return optionsOf(this)[0]?.value ?? '';
    return String(own ?? '');
  }
  set value(v) {
    this.#typed = String(v);
    if (v === '') this.files = [];
  }
  get id() {
    return this.getAttribute('id') ?? '';
  }
  // 사람 확인 창처럼 React 밖의 코드가 이 자리에 넣는 것은 그리지 않고 받아만 둔다
  append() {}
  appendChild(child) {
    return child;
  }
  replaceChildren() {}
  getAttribute(name) {
    const v = this.props[PROP_OF[name] ?? name];
    return v === undefined || v === null || v === false ? null : String(v);
  }
  matches(selector) {
    return selectorsOf(selector).some(({ tag, className, attributes }) => {
      if (tag && tag !== this.tag) return false;
      if (className && !(this.getAttribute('class') ?? '').split(' ').includes(className)) return false;
      return attributes.every(({ wanted, name, value }) => {
        const v = this.getAttribute(name);
        return (v !== null && (value === undefined || value === v)) === wanted;
      });
    });
  }
  closest(selector) {
    for (let n = this; n; n = n.parent) if (n.matches(selector)) return n;
    return null;
  }
  contains(other) {
    for (let n = other; n; n = n.parent) if (n === this) return true;
    return false;
  }
  querySelectorAll(selector) {
    return flat(this).filter((n) => n.matches(selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getClientRects() {
    return [];
  }
  /** 크기와 스크롤도 재지 않는다. 붙박이 막대의 높이 재기와 단계를 옮긴 뒤의 스크롤이 부른다 */
  getBoundingClientRect() {
    return { height: 0, width: 0, top: 0, left: 0, right: 0, bottom: 0 };
  }
  /** 새 크롬은 스크롤이 끝나는 Promise를 준다. 효과가 이 값을 그대로 돌려주면 React가 치우는 함수로 알고 불러 화면이 멈춘다 */
  async scrollIntoView() {}
  addEventListener(type, fn) {
    this.#listeners.set(type, new Set([...(this.#listeners.get(type) ?? []), fn]));
  }
  removeEventListener(type, fn) {
    this.#listeners.get(type)?.delete(fn);
  }
  /** 이 요소에 직접 건 듣개를 부른다(React의 onKeyDown 같은 속성은 따로 부른다) */
  fire(type, event) {
    for (const fn of this.#listeners.get(type) ?? []) fn(event);
  }
  /** 브라우저처럼 꺼진 칸은 초점을 받지 못한다 */
  focus() {
    if (this.isConnected && !isDisabled(this)) globalThis.document.activeElement = this;
  }
  /** 글을 모두 고른다. 고른 채 치면 있던 글이 새 글로 바뀐다(typeInto) */
  select() {
    this.focus();
    this.selected = true;
  }
  setSelectionRange(from, to) {
    this.selected = from === 0 && to >= this.value.length;
  }
}

/** 고르기 칸의 선택지들: 값(없으면 글)과 보이는 글 */
export const optionsOf = (select) => flat(select).filter((n) => n.tag === 'option').map((n) => ({ value: String(n.props.value ?? textOf(n)), text: textOf(n).replace(/\s+/g, ' ').trim(), disabled: n.props.disabled === true }));

/** 브라우저의 FormData처럼 폼에서 이름 있는 칸의 지금 값을 읽는다(꺼진 칸과 켜지 않은 체크 상자는 뺀다) */
class ScreenFormData extends FormData {
  constructor(form) {
    super();
    if (!form) return;
    for (const n of flat(form)) {
      const name = n.getAttribute('name');
      if (!name || !['input', 'textarea', 'select'].includes(n.tag) || isDisabled(n)) continue;
      if (['checkbox', 'radio'].includes(n.getAttribute('type')) && n.props.checked !== true) continue;
      if (n.getAttribute('type') === 'file') for (const f of n.files) this.append(name, f);
      else this.append(name, n.value);
    }
  }
}

/** 브라우저에만 있는 파일 읽기(Node에 없다). 화면이 file.arrayBuffer() 대신 써도 된다 */
class ScreenFileReader extends EventTarget {
  result = null;
  error = null;
  #read(file, make) {
    const say = (type) => {
      this[`on${type}`]?.({ type, target: this, currentTarget: this });
      this.dispatchEvent(new Event(type));
    };
    file.arrayBuffer().then((bytes) => ((this.result = make(bytes)), say('load'), say('loadend')), (error) => ((this.error = error), say('error'), say('loadend')));
  }
  readAsArrayBuffer(file) {
    this.#read(file, (bytes) => bytes);
  }
  readAsText(file, label = 'utf-8') {
    this.#read(file, (bytes) => new TextDecoder(label).decode(bytes));
  }
}

/** React 밖에서 만든 요소(document.createElement). 바깥 스크립트 싣기를 보는 데 쓴다 */
class LooseElement {
  #listeners = new Map();
  constructor(tag) {
    Object.assign(this, { tagName: tag.toUpperCase(), style: {}, dataset: {}, isConnected: false });
  }
  setAttribute(name, value) {
    this[name] = String(value);
  }
  getAttribute(name) {
    return this[name] ?? null;
  }
  append() {}
  appendChild(child) {
    return child;
  }
  replaceChildren() {}
  addEventListener(type, fn) {
    this.#listeners.set(type, new Set([...(this.#listeners.get(type) ?? []), fn]));
  }
  removeEventListener(type, fn) {
    this.#listeners.get(type)?.delete(fn);
  }
  remove() {
    this.isConnected = false;
  }
  /** 내려받기 링크를 코드로 누른 것(<a download>). 화면의 downloads에 쌓인다 */
  click() {
    if (this.tagName === 'A' && this.download !== undefined) this.onDownload?.({ name: this.download, href: this.href });
    this.fire('click');
  }
  fire(type) {
    const event = { type, target: this, currentTarget: this };
    this[`on${type}`]?.(event);
    for (const fn of this.#listeners.get(type) ?? []) fn(event);
  }
}

/** 요소에 ref를 잇거나(el) 끊는다(null). 함수 ref가 정리 함수를 돌려줬으면 끊을 때 null 대신 그것을 부른다 */
function attachRef(el, ref) {
  if (el.ref === ref) return;
  el.ref = ref;
  if (typeof ref === 'function') el.releaseRef = ref(el);
  else if (ref) ref.current = el;
}
function detachRef(el) {
  const { ref, releaseRef } = el;
  Object.assign(el, { ref: undefined, releaseRef: undefined });
  if (typeof releaseRef === 'function') releaseRef();
  else if (typeof ref === 'function') ref(null);
  else if (ref) ref.current = null;
}

/** 지금 그림을 베껴 둔다. 요소는 다시 그릴 때 고쳐 쓰므로 그대로 두면 지난 그림이 바뀐다 */
function snapshot(node, parent = null) {
  const copy = Object.assign(new Node(node.tag, node.props, parent), { offscreen: node.offscreen, firstDefault: node.firstDefault });
  copy.children = node.children.map((c) => (typeof c === 'string' ? c : snapshot(c, copy)));
  return copy;
}

function createRoot(element) {
  const fibers = new Map();
  /** 자리(key 경로)마다의 요소 */
  let nodes = new Map();
  let drawn = new Map();
  let dirty = true;
  let tree = [];
  /** 사람이 볼 수 있던 그림 모두(처음 것부터). 잠깐 보였다 사라진 값을 찾는 데 쓴다 */
  const frames = [];
  let context = new Map();
  let effects = [];
  let ids = 0;
  let closed = false;
  /** 지금 그리는 자리가 <Activity mode="hidden"> 안인가 */
  let offscreen = false;

  const mark = () => {
    dirty = true;
  };

  function dispatcher(fiber) {
    let at = 0;
    const cell = (make) => {
      const i = at++;
      return (fiber.cells[i] ??= make());
    };
    const useReducer = (reduce, init, start) => {
      const c = cell(() => {
        const made = { value: start ? start(init) : init };
        made.dispatch = (action) => {
          if (fiber.gone) return;
          const next = made.reduce(made.value, action);
          if (Object.is(next, made.value)) return;
          made.value = next;
          mark();
        };
        return made;
      });
      c.reduce = reduce;
      return [c.value, c.dispatch];
    };
    const useState = (init) => useReducer((old, v) => (typeof v === 'function' ? v(old) : v), undefined, () => (typeof init === 'function' ? init() : init));
    const useMemo = (make, deps) => {
      const c = cell(() => ({}));
      if (changed(c.deps, deps)) Object.assign(c, { deps, value: make() });
      return c.value;
    };
    const effect = (order) => (run, deps) => {
      const c = cell(() => ({ effect: true }));
      if (!changed(c.deps, deps)) return;
      c.deps = deps;
      fiber.effects.push({ order, fiber, run: () => { c.stop?.(); c.stop = run() ?? undefined; } });
    };
    const read = (ctx) => (context.has(ctx) ? context.get(ctx) : ctx._currentValue);
    return {
      useReducer,
      useState,
      useMemo,
      useCallback: (fn, deps) => useMemo(() => fn, deps),
      useRef: (v) => cell(() => ({ current: v })),
      useId: () => cell(() => ({ id: `t${++ids}` })).id,
      useInsertionEffect: effect(0),
      useLayoutEffect: effect(1),
      useEffect: effect(2),
      useImperativeHandle: () => {},
      useDebugValue: () => {},
      useEffectEvent: (fn) => {
        const c = cell(() => ({ call: (...a) => c.fn(...a) }));
        c.fn = fn;
        return c.call;
      },
      useContext: read,
      readContext: read,
      useDeferredValue: (v) => v,
      useTransition: () => [false, (run) => void run()],
      useOptimistic: (v) => [v, () => {}],
      useSyncExternalStore: (subscribe, snapshot) => {
        const c = cell(() => ({}));
        c.value = snapshot();
        effect(1)(() => subscribe(() => {
          if (!Object.is(snapshot(), c.value)) mark();
        }), [subscribe]);
        return c.value;
      },
      use: (usable) => {
        if (usable?.$$typeof === TYPE.context) return read(usable);
        if (usable.status === 'fulfilled') return usable.value;
        if (usable.status === 'rejected') throw usable.reason;
        throw usable;
      },
    };
  }

  function call(type, props, key, parent, seen) {
    let fiber = fibers.get(key);
    if (!fiber || fiber.type !== type) {
      if (fiber) unmount(key, fiber);
      fiber = { type, cells: [], gone: false };
      fibers.set(key, fiber);
    }
    seen.add(key);
    fiber.effects = [];
    const before = internals.H;
    internals.H = dispatcher(fiber);
    let out;
    try {
      out = type(props);
    } catch (thrown) {
      if (typeof thrown?.then !== 'function') throw thrown;
      thrown.status ??= 'pending';
      thrown.then(
        (value) => { Object.assign(thrown, { status: 'fulfilled', value }); mark(); },
        (reason) => { Object.assign(thrown, { status: 'rejected', reason }); mark(); },
      );
      out = null;
    } finally {
      internals.H = before;
    }
    walk(out, `${key}>${idOf(type)}`, parent, seen);
    // 가려 둔 <Activity> 안은 React처럼 상태를 두고 효과만 거둔다. 다시 보이면 효과를 새로 돌린다
    if (offscreen) {
      for (const c of fiber.cells) if (c.effect) effects.push({ order: 0, fiber, run: () => { c.stop?.(); Object.assign(c, { stop: undefined, deps: undefined }); } });
      return;
    }
    // React처럼 자식의 효과가 먼저다
    effects.push(...fiber.effects);
  }

  /** 늦게 받는 부품(React.lazy)의 알맹이. 아직 받는 중이면 undefined이고, 받으면 다시 그린다. Suspense의 fallback은 그리지 않는다 */
  function loaded({ _init, _payload }) {
    try {
      return _init(_payload);
    } catch (e) {
      if (typeof e?.then !== 'function') throw e;
      const redraw = () => void (dirty = true);
      e.then(redraw, redraw);
      return undefined;
    }
  }

  /** sole: 형제가 없는 자식인가 */
  function walk(node, key, parent, seen, sole = true) {
    if (node === null || node === undefined || typeof node === 'boolean') return;
    if (typeof node === 'string' || typeof node === 'number') return void parent.children.push(String(node));
    if (Array.isArray(node)) return node.forEach((child, i) => walk(child, `${key}/${child?.key ?? i}`, parent, seen, false));
    if (node.$$typeof === TYPE.lazy) return walk(loaded(node), key, parent, seen);
    if (typeof node[Symbol.iterator] === 'function') return walk([...node], key, parent, seen);
    // 포털은 type이 없는 노드다. 붙을 자리와 상관없이 부른 자리에 그린다
    if (node.$$typeof === TYPE.portal) return walk(node.children, `${key}#${node.key ?? ''}`, parent, seen);
    let { type } = node;
    const { props } = node;
    const at = `${key}#${node.key ?? ''}`;
    if (typeof type === 'string') {
      const kept = drawn.has(at) ? undefined : nodes.get(at);
      const el = kept?.tag === type ? Object.assign(kept, { props, parent, children: [] }) : new Node(type, props, parent);
      el.offscreen = offscreen;
      drawn.set(at, el);
      parent.children.push(el);
      // React처럼 바뀐 ref를 모두 끊은 뒤에 잇는다. 요소마다 끊고 이으면 ref를 앞 요소로 옮길 때 뒤 요소가 새 값을 지운다
      effects.push({ order: -1, fiber: {}, run: () => el.ref !== (props.ref ?? undefined) && detachRef(el) }, { order: 0, fiber: {}, run: () => attachRef(el, props.ref ?? undefined) });
      return walk(props.children, `${at}<${idOf(type)}`, el, seen);
    }
    // key 없는 Fragment 하나만 있는 자리는 React가 없는 것처럼 본다. 씌우거나 벗겨도 안쪽이 남는다
    if (type === TYPE.fragment && sole && node.key == null) return walk(props.children, key, parent, seen);
    if (type === ACTIVITY) {
      const before = offscreen;
      offscreen ||= props.mode === 'hidden';
      walk(props.children, `${at}<${idOf(type)}`, parent, seen);
      offscreen = before;
      return;
    }
    if (PASS_THROUGH.has(type)) return walk(props.children, `${at}<${idOf(type)}`, parent, seen);
    if (type.$$typeof === TYPE.context) {
      const before = context;
      context = new Map(before).set(type, props.value);
      walk(props.children, `${at}<${idOf(type)}`, parent, seen);
      context = before;
      return;
    }
    if (type.$$typeof === TYPE.consumer) return walk(props.children(context.has(type._context) ? context.get(type._context) : type._context._currentValue), at, parent, seen);
    while (type?.$$typeof === TYPE.memo || type?.$$typeof === TYPE.lazy) type = type.$$typeof === TYPE.memo ? type.type : loaded(type);
    if (type === undefined) return;
    if (type.$$typeof === TYPE.forward_ref) return call((type.asFunction ??= (p) => type.render(p, p.ref ?? null)), props, at, parent, seen);
    if (type.prototype?.isReactComponent) return walk(props.children, at, parent, seen);
    return call(type, props, at, parent, seen);
  }

  function unmount(key, fiber) {
    fiber.gone = true;
    for (const c of fiber.cells) if (c.effect) c.stop?.();
    fibers.delete(key);
  }

  function render() {
    for (let round = 0; dirty; round += 1) {
      assert.ok(round < 100, '화면이 끝없이 다시 그려진다');
      dirty = false;
      effects = [];
      const root = new Node('root', {}, null);
      const seen = new Set();
      drawn = new Map();
      walk(element, 'r', root, seen);
      tree = root;
      // 사라진 요소는 화면에서 떼고, 초점이 거기 있었으면 브라우저처럼 잃는다
      const alive = new Set(drawn.values());
      // ref는 React처럼 null로 되돌린다. 그대로 두면 사라진 칸의 값을 화면이 아직 든 것처럼 보인다
      for (const gone of nodes.values()) {
        if (alive.has(gone)) continue;
        gone.isConnected = false;
        detachRef(gone);
      }
      nodes = drawn;
      const focused = globalThis.document?.activeElement;
      if (focused?.isConnected === false || (focused instanceof Node && isDisabled(focused))) globalThis.document.activeElement = null;
      // 그리는 중에 상태가 바뀐 그림(이전 값과 견주는 꼴)은 React가 화면에 내보내지 않으므로 세지 않는다.
      // 그 판의 효과는 버리지 않고 그대로 돌린다: React와 달라도 지금 화면들에서는 결과가 같다
      if (!dirty) frames.push(snapshot(root));
      for (const [key, fiber] of [...fibers]) if (!seen.has(key)) unmount(key, fiber);
      for (const e of effects.sort((a, b) => a.order - b.order)) if (!e.fiber.gone) e.run();
    }
  }

  return {
    frames,
    render() {
      if (!closed) render();
      return tree;
    },
    close() {
      if (closed) return;
      closed = true;
      for (const [key, fiber] of [...fibers]) unmount(key, fiber);
      for (const el of nodes.values()) detachRef(el);
    },
    /** 살아 있는 부품의 상태와 ref에 이 글이 남아 있는가 */
    remembers(secret) {
      const seen = new Set();
      const holds = (v) => {
        if (typeof v === 'string') return v.includes(secret);
        if (typeof v !== 'object' || v === null || seen.has(v)) return false;
        seen.add(v);
        if (v instanceof Node) return ['input', 'textarea'].includes(v.tag) && v.value.includes(secret);
        if (v instanceof Map || v instanceof Set) return [...v].some(holds);
        return Object.values(v).some(holds);
      };
      return [...fibers.values()].some((f) => f.cells.some((c) => holds(c.value) || holds(c.current)));
    },
  };
}

/* ---------- 화면에서 찾기 ---------- */

export const flat = (node) => node.children.flatMap((c) => (typeof c === 'string' ? [] : [c, ...flat(c)]));
/** 화면에 보이는 글. 그림(aria-hidden)은 빼지 않는다: 동그란 글자처럼 눈에 보이는 값도 시안 값이면 안 된다 */
export const textOf = (node) => node.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
export const nameOf = (node) => (node.getAttribute('aria-label') ?? textOf(node)).replace(/\s+/g, ' ').trim();
/** 지금 화면의 폭(px). 폭을 정하지 않고 연 화면은 null이고, 폭마다의 클래스를 보지 않는다 */
let screenWidth = null;
/** SEED 중단점(packages/ds/src/gen/theme.css의 --breakpoint-*) */
const BREAKPOINTS = { sm: 480, md: 768, lg: 1280, xl: 1440 };
const DISPLAYS = new Set(['hidden', 'block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'table', 'table-row', 'table-cell', 'contents', 'flow-root', 'list-item']);
/** 이 폭에서 display를 정하는 클래스가 hidden인가. 폭을 단 것(md:·max-md:)이 달지 않은 것을 이기고, 폭이 여럿이면 좁게 고른 것이 이긴다 */
export function hiddenAt(classes, width) {
  let best = { rank: -1, name: '' };
  for (const token of classes.split(/\s+/)) {
    const parts = token.split(':');
    const name = parts.pop();
    if (!DISPLAYS.has(name)) continue;
    let rank = 0;
    const fits = parts.every((v) => {
      const max = v.startsWith('max-');
      const at = BREAKPOINTS[max ? v.slice(4) : v];
      if (at === undefined) return false;
      rank = Math.max(rank, max ? 10_000 - at : at);
      return max ? width < at : width >= at;
    });
    if (fits && rank >= best.rank) best = { rank, name };
  }
  return best.name === 'hidden';
}
/** 미디어 질의를 폭으로만 답한다. 폭이 아닌 질의(움직임·색)는 맞지 않는다고 한다 */
export function mediaMatches(query, width) {
  const px = (n, unit) => Number(n) * (unit === 'px' ? 1 : 16);
  const rules = [...query.matchAll(/\((min|max)-width:\s*([\d.]+)(px|rem|em)\)/g)].map(([, kind, n, unit]) => (kind === 'min' ? width >= px(n, unit) : width <= px(n, unit)));
  rules.push(...[...query.matchAll(/\(width\s*(>=|<=|>|<)\s*([\d.]+)(px|rem|em)\)/g)].map(([, op, n, unit]) => ({ '>=': width >= px(n, unit), '<=': width <= px(n, unit), '>': width > px(n, unit), '<': width < px(n, unit) })[op]));
  return rules.length > 0 && rules.every(Boolean);
}
/** 이 요소나 그 바깥이 사람에게 보이지 않게 가려졌는가(hidden·display:none·가리는 클래스·<Activity mode="hidden">) */
export const isHidden = (node, width = screenWidth) => {
  for (let n = node; n; n = n.parent) {
    if (n.offscreen || (n.props.hidden !== undefined && n.props.hidden !== false && n.props.hidden !== null)) return true;
    if (n.props.style?.display === 'none' || n.props.style?.visibility === 'hidden') return true;
    const classes = n.getAttribute('class') ?? '';
    if (classes.split(/\s+/).some((c) => c === 'invisible' || (width === null && c === 'hidden'))) return true;
    if (width !== null && hiddenAt(classes, width)) return true;
  }
  return false;
};
/** 가려진 곳을 뺀 글 */
export const shownTextOf = (node) => (node.tag !== 'root' && isHidden(node) ? '' : node.children.map((c) => (typeof c === 'string' ? c : shownTextOf(c))).join(''));
/** 눌러도 되지 않는 버튼인가(disabled·aria-disabled) */
export const isOff = (node) => isDisabled(node) || node.getAttribute('aria-disabled') === 'true';
/** 브라우저가 누르기를 아예 보내지 않는 버튼인가(제 disabled나 바깥 fieldset의 disabled) */
const isDisabled = (node) => {
  if (node.props.disabled === true) return true;
  for (let n = node.parent; n; n = n.parent) if (n.tag === 'fieldset' && n.props.disabled === true) return true;
  return false;
};

/* ---------- 네트워크 대역 ---------- */

const json = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json', ...headers } });
export const ok = (body) => () => json(200, body);
/** 200이 아닌 성공(201·202). body가 없으면 빈 답이다 */
export const done = (code, body) => () => (body === undefined ? new Response(null, { status: code }) : json(code, body));
/** 오류 답. headers로 Retry-After 같은 머리를, more로 본문의 확장 칸(remainingAttempts 등)을 싣는다 */
export const status = (code, type = 'about:blank', headers = {}, more = {}) => () => (code === 204 ? new Response(null, { status: 204 }) : json(code, { type: type.includes(':') ? type : `https://peaket.example/problems/${type}`, title: type, status: code, ...more }, headers));
/** 연결이 끊긴 때 브라우저 fetch가 던지는 오류. 읽기(GET)에는 쓰지 않는다: 클라이언트가 잠시 뒤 다시 보내 그 요청이 다음 시험으로 샌다 */
export const offline = () => {
  throw new TypeError('Failed to fetch');
};
/** 답을 붙잡아 둔다. release()하면 그 답을 준다 */
export function held(answer) {
  let release;
  const gate = new Promise((r) => (release = r));
  return Object.assign(async (req) => (await gate, answer(req)), { release });
}

/** 서버 대역: '메서드 경로' → 답 만드는 함수. 표에 없는 경로는 404다. calls에 받은 요청이 쌓인다 */
export function serverOf(routes, origin = API) {
  const calls = [];
  return {
    routes: { ...routes },
    calls,
    count: (method, path) => calls.filter((c) => c.method === method && c.path === path).length,
    /** 읽기가 아닌 요청 */
    writes: () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`),
    async fetch(input, init = {}) {
      const url = new URL(String(input));
      assert.equal(url.origin, origin, '이 앱의 API가 아닌 곳을 불렀다');
      const req = { method: init.method ?? 'GET', path: url.pathname, query: url.search, body: init.body, credentials: init.credentials, headers: Object.fromEntries(new Headers(init.headers)) };
      calls.push(req);
      const answer = this.routes[`${req.method} ${req.path}`] ?? status(404, 'not-found');
      const aborted = new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
      return Promise.race([Promise.resolve().then(() => answer(req)), aborted]);
    },
  };
}

/* ---------- 화면 열기 ---------- */

/** 탭 사이 알림. 듣는 채널이 열려 있어도 시험이 끝나면 프로세스가 끝난다 */
class ScreenBroadcastChannel extends BroadcastChannel {
  constructor(name) {
    super(name);
    this.unref();
  }
}

function memoryStorage(seed) {
  const map = new Map(Object.entries(seed));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, String(v)), removeItem: (k) => void map.delete(k), clear: () => map.clear(), key: (i) => [...map.keys()][i] ?? null, get length() { return map.size; } };
}

function eventTarget() {
  const fns = new Map();
  return {
    addEventListener: (type, fn) => void fns.set(type, new Set([...(fns.get(type) ?? []), fn])),
    removeEventListener: (type, fn) => void fns.get(type)?.delete(fn),
    fire: (type, event) => [...(fns.get(type) ?? [])].forEach((fn) => fn(event)),
  };
}

/** blob:과 data: 주소를 읽는 Node의 fetch(화면의 fetch는 서버 대역으로 바뀐다) */
const fetchHere = globalThis.fetch;
const tick = () => new Promise((resolve) => setImmediate(resolve));
/** 시험이 시계를 멈춰도(mock.timers) 도우미의 기다림은 끝나야 하므로 진짜 타이머를 쥐어 둔다 */
const { setTimeout: later, clearTimeout: notLater } = globalThis;
/** 화면이 setTimeout(0)이나 다음 그림(requestAnimationFrame)으로 미룬 일이 돌 때까지 기다린다 */
const nextFrame = () => new Promise((resolve) => later(resolve, 1));
/** 다음 그림에 부를 일. 부르는 때만 흉내 낸다 */
const drawLater = (fn) => later(() => fn(performance.now()), 1);
let versions = 0;

/**
 * 새 문서로 화면 하나를 연다. screen은 load(파트너 앱 src 기준 경로)로 모듈을 가져와 그릴 요소를 돌려준다.
 * wide는 미디어 질의(matchMedia)가 모두 맞는 넓은 화면이다. 기본은 모두 맞지 않는 화면이다.
 * width를 주면 그 폭의 화면이다: 미디어 질의가 폭으로 답하고, 그 폭에서 숨기는 클래스(max-md:hidden 등)의 요소는 가려진 것이다. 주지 않으면 폭마다의 클래스를 보지 않는다.
 * moves에는 문서 이동(location.replace)이 쌓인다. 묻는 창(confirm)과 location.assign은 부르면 실패한다.
 * hash는 처음 주소의 조각, env는 이 문서 동안의 환경 값(빌드 때 박히는 공개 값), nonce는 이 응답의 스크립트 nonce다.
 */
export async function open(t, { pathname, search = '', hash = '', server, screen, storage = {}, tab = {}, wide = false, width = null, env = {}, nonce = 'bm9uY2Utb2YtdGhpcy1yZXNwb25zZQ==' }) {
  const version = `?v=${++versions}`;
  screenWidth = width;
  const moves = [];
  const localStorage = memoryStorage(storage);
  const win = eventTarget();
  const doc = eventTarget();
  const envBefore = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  const location = { pathname, search, hash, origin: 'https://partner.peaket.example', hostname: 'partner.peaket.example', href: `https://partner.peaket.example${pathname}${search}${hash}`, replace: (to) => void moves.push(String(to)), assign: (to) => assert.fail(`location.assign(${to}): 뒤로 가기로 돌아오지 않게 replace를 쓴다`), reload: () => assert.fail('문서를 다시 열었다') };
  // 주소창. Next 라우터는 첫 효과가 돈 뒤 replaceState를 감싸고, 제 상태(__NA)가 아닌 부름에서만 기억한 주소를 바꾼다(next app-router.js)
  const addresses = [];
  /** 기록에 함께 넘긴 상태(탭을 되살려도 남는다) */
  const historyStates = [];
  let remembered = location.href;
  let hydrated = false;
  const show = (url) => {
    const next = new URL(String(url), location.href);
    Object.assign(location, { pathname: next.pathname, search: next.search, hash: next.hash, href: next.href });
    addresses.push(next.href);
  };
  const write = (state, _, url) => {
    if (hydrated && !state?.__NA) remembered = new URL(String(url ?? location.href), location.href).href;
    history.state = state ?? { __NA: true };
    historyStates.push(JSON.stringify(history.state));
    if (url !== undefined && url !== null) show(url);
  };
  const history = { state: { __NA: true }, length: 1, replaceState: write, pushState: write, back() {} };
  /** 화면이 실은 바깥 스크립트 */
  const scripts = [];
  const put = (el) => {
    el.isConnected = true;
    if (el.tagName === 'SCRIPT') scripts.push(el);
    return el;
  };
  const place = { append: (...els) => els.forEach(put), appendChild: put, insertBefore: put, prepend: put };
  // 브라우저는 스크립트의 nonce 속성 값을 숨기고 nonce 특성으로만 준다
  const framework = Object.assign(new LooseElement('script'), { nonce, getAttribute: () => '' });
  const findScripts = (selector) => {
    if (!/^script\b/.test(selector)) return [];
    const src = /\[src[\^*]?="?([^"\]]*)"?\]/.exec(selector)?.[1];
    return src === undefined ? [framework] : scripts.filter((x) => x.isConnected && x.src.includes(src));
  };
  /** 화면이 내려받게 한 파일. href가 blob:이면 text()로 읽는다 */
  const downloads = [];
  const onDownload = ({ name, href }) => void downloads.push({ name, href, text: async () => (await fetchHere(href)).text() });
  const logs = [];
  const consoleBefore = Object.fromEntries(['log', 'info', 'warn', 'error', 'debug'].map((k) => [k, console[k]]));
  for (const k of Object.keys(consoleBefore)) {
    console[k] = (...a) => {
      logs.push(a.map((x) => (x instanceof Error ? `${x.stack} ${JSON.stringify(x)}` : typeof x === 'string' ? x : (JSON.stringify(x) ?? String(x)))).join(' '));
      consoleBefore[k](...a);
    };
  }
  const document = { ...doc, visibilityState: 'visible', hidden: false, activeElement: null, body: new Node('body', {}, null), documentElement: Object.assign(new Node('html', {}, null), { dataset: {} }), contains: (node) => node?.isConnected === true, querySelector: (selector) => findScripts(selector)[0] ?? null, querySelectorAll: findScripts, getElementById: () => null, createElement: (tag) => Object.assign(new LooseElement(tag), { onDownload }), head: place, cookie: '' };
  Object.assign(document.body, place);
  const window = { ...win, dispatchEvent: (event) => (win.fire(event.type, event), true), location, history, document, localStorage, sessionStorage: memoryStorage(tab), navigator: globalThis.navigator, confirm: () => assert.fail('브라우저의 묻는 창(confirm)을 열었다'), matchMedia: (query) => ({ matches: width === null ? wide : mediaMatches(query, width), media: query, addEventListener() {}, removeEventListener() {} }), setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame: drawLater, cancelAnimationFrame: notLater, performance: { now: () => 0, getEntriesByType: () => [] } };
  const navigate = (to) => void moves.push(`router:${to}`);
  const globals = { BroadcastChannel: ScreenBroadcastChannel, window, document, localStorage, location, history, FormData: ScreenFormData, FileReader: ScreenFileReader, requestAnimationFrame: drawLater, cancelAnimationFrame: notLater, fetch: (u, i) => server.fetch(u, i), testNext: { pathname, search, nonce, router: { push: navigate, replace: navigate, refresh() {}, prefetch() {}, back() {} } } };
  const before = Object.fromEntries(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });

  const load = (path) => import(`${SRC}${path}${version}`);
  // 누가 로그인했는지는 앱 밖 패키지의 모듈이 기억해 화면마다 새로 읽히지 않는다. 새 문서처럼 잊게 한다
  const { forgetSession } = await import('@peaket/api-client/query/session');
  forgetSession();
  // 늦게 가져오는 모듈을 미리 읽어 둔다. '요청이 나가지 않는다'를 볼 때 모듈 읽기가 늦어서 안 나간 것과 섞이지 않는다
  await Promise.all(['shared/api/index.ts', 'shared/api/partner-live.ts', 'shared/api/reauth.ts'].map(load));
  // 토스트 저장소는 디자인 부품 패키지에 있어 화면마다 새로 읽지 않는다. 앞 시험이 띄운 것을 내린다
  const { dismissToast, toastStore } = await import('@peaket/ds/Toast');
  for (const { id } of toastStore.getSnapshot()) dismissToast(id);
  const element = await screen(load);
  // Next 서버가 내려 주는 첫 HTML과 같은 그림(효과가 돌기 전, react-dom 진짜 실행부)
  const serverHtml = renderToString(element);
  const root = createRoot(element);
  root.render();
  hydrated = true;

  /** 폼을 보낸다(보내기 버튼을 누르거나 칸에서 Enter). 브라우저의 required 같은 검사는 흉내 내지 않는다 */
  const submit = (form, submitter = null) => {
    const event = { type: 'submit', target: form, currentTarget: form, nativeEvent: { submitter }, defaultPrevented: false, preventDefault: () => void (event.defaultPrevented = true), stopPropagation: () => {} };
    form.props.onSubmit?.(event);
    assert.ok(event.defaultPrevented, '폼이 브라우저의 기본 보내기로 나가 칸의 값이 주소에 실린다');
  };
  /** 누르기를 부모까지 올려 보내고, 막지 않았으면 보내기 버튼의 폼을 보낸다 */
  const press = (node, event) => {
    let stopped = false;
    event.stopPropagation = () => void (stopped = true);
    for (let n = node; n && !stopped; n = n.parent) {
      event.currentTarget = n;
      n.props.onClick?.(event);
    }
    if (!stopped) doc.fire('click', event);
    const button = node.closest('button');
    const form = button && !event.defaultPrevented && isSubmit(button) ? formOf(button) : null;
    if (form) submit(form, button);
  };
  const clickEvent = (node) => {
    const event = { type: 'click', target: node, currentTarget: node, defaultPrevented: false, button: 0, preventDefault: () => void (event.defaultPrevented = true) };
    return event;
  };
  const isSubmit = (button) => ['submit', null].includes(button.getAttribute('type'));
  /** 칸에서 Enter: 브라우저는 폼의 첫 보내기 버튼을 누른 것으로 치고, 그 버튼이 꺼져 있으면 보내지 않는다 */
  const enter = (form) => {
    const [first] = s.all((n) => n.tag === 'button' && isSubmit(n) && formOf(n) === form);
    if (!first) submit(form);
    else if (!isDisabled(first)) press(first, clickEvent(first));
  };
  const formOf = (button) => (button.getAttribute('form') ? s.all((n) => n.tag === 'form' && n.id === button.getAttribute('form'))[0] : button.closest('form'));

  const s = {
    server,
    moves,
    localStorage,
    sessionStorage: window.sessionStorage,
    /** 화면이 바꾼 주소와 기록의 상태 모두, 화면이 실은 바깥 스크립트, 콘솔에 적은 글 */
    addresses,
    historyStates,
    scripts,
    downloads,
    logs,
    window,
    serverHtml,
    frames: root.frames,
    /** 모듈 하나를 이 화면과 같은 문서 것으로 가져온다 */
    load,
    tree: () => root.render(),
    all: (pick) => flat(root.render()).filter(pick),
    text: () => textOf(root.render()),
    buttons: (name) => s.all((n) => n.tag === 'button' && (name instanceof RegExp ? name.test(nameOf(n)) : nameOf(n) === name)),
    button(name) {
      const [found] = s.buttons(name);
      assert.ok(found, `[${name}] 버튼이 없다. 있는 버튼: ${s.all((n) => n.tag === 'button').map(nameOf).join(' | ')}`);
      return found;
    },
    /** aria-describedby가 가리키는 글(그 id의 요소가 화면에 있어야 한다) */
    described(node) {
      const ids = (node.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
      return s.all((n) => ids.includes(n.getAttribute('id'))).map(textOf).join(' ');
    },
    alerts: () => s.all((n) => n.getAttribute('role') === 'alert').map(textOf).join('\n'),
    /** 가려지지 않은 요소와 글 */
    shown: (pick) => s.all((n) => pick(n) && !isHidden(n)),
    shownText: () => shownTextOf(root.render()).replace(/\s+/g, ' ').trim(),
    /** 지금 화면(부품의 상태·ref와 입력 칸)이 이 글을 들고 있는가 */
    remembers: (secret) => (root.render(), root.remembers(secret) || s.all((n) => ['input', 'textarea'].includes(n.tag) && n.value.includes(secret)).length > 0),
    /** 이 화면을 떠난다(부품을 모두 거둔다) */
    leave() {
      root.close();
      return tick();
    },
    /** 라우터가 제 상태를 바꾸며 기억한 주소를 주소창에 다시 쓴다 */
    routerWritesAddress: () => show(remembered),
    /** 같은 탭의 주소창에 조각만 다른 주소를 붙여 넣는다 */
    async pasteHash(next) {
      show(`${location.pathname}${location.search}${next}`);
      addresses.pop();
      win.fire('hashchange', { type: 'hashchange' });
      await s.settle();
    },
    /** 끝난 답이 화면에 다 반영될 때까지 돌린다(붙잡힌 요청은 기다리지 않는다) */
    async settle() {
      for (let round = 0; round < 3; round += 1) {
        for (let i = 0; i < (round === 0 ? 25 : 3); i += 1) {
          root.render();
          await tick();
        }
        await nextFrame();
      }
      root.render();
    },
    async until(check, what) {
      // 시험이 시계(Date·타이머)를 멈춰 두어도 기다림은 끝나야 한다
      const limit = performance.now() + 5_000;
      for (;;) {
        root.render();
        if (check()) return;
        assert.ok(performance.now() < limit, `${what}: 5초 안에 되지 않았다.\n화면: ${s.text()}\n요청: ${server.calls.map((c) => `${c.method} ${c.path}`).join(', ')}`);
        await tick();
      }
    },
    /** 탭을 숨기거나 다시 보인다 */
    async show(visible) {
      Object.assign(document, { visibilityState: visible ? 'visible' : 'hidden', hidden: !visible });
      // 이 사건은 문서에서 창으로 올라간다(TanStack Query는 창에서 듣는다)
      for (const on of [doc, win]) on.fire('visibilitychange', { type: 'visibilitychange', target: document });
      await s.settle();
    },
    /** 사람이 누른 것처럼 부모까지 올려 보낸다. disabled면 브라우저처럼 아무 일도 없다. 링크를 눌러 막히지 않았으면 그 주소를 돌려준다 */
    /** init으로 누를 때의 키를 준다(예: 새 탭으로 여는 { ctrlKey: true }) */
    async click(node, init = {}) {
      const event = Object.assign(clickEvent(node), init);
      win.fire('pointerdown', event);
      doc.fire('pointerdown', event);
      const focusable = node.closest('button,a[href],input,textarea,select');
      if (focusable && !isDisabled(focusable)) focusable.focus();
      root.render();
      const button = node.closest('button');
      if (!button || !isDisabled(button)) press(node, event);
      const followed = event.defaultPrevented ? null : (node.closest('a')?.getAttribute('href') ?? null);
      await s.settle();
      return followed;
    },
    /** 지금 초점이 있는 요소 */
    focused: () => (root.render(), document.activeElement),
    /** 초점이 있는 요소에서 키를 누른다. 듣는 차례는 창 → 초점 요소부터 부모로 → 문서다 */
    async key(key, { shiftKey = false } = {}) {
      root.render();
      let stopped = false;
      const target = document.activeElement ?? document.body;
      const event = { type: 'keydown', key, shiftKey, target, currentTarget: target, defaultPrevented: false, preventDefault: () => void (event.defaultPrevented = true), stopPropagation: () => void (stopped = true) };
      win.fire('keydown', event);
      for (let n = target; n && !stopped; n = n.parent) {
        event.currentTarget = n;
        n.fire('keydown', event);
        if (!stopped) n.props.onKeyDown?.(event);
      }
      if (!stopped) doc.fire('keydown', event);
      const form = key === 'Enter' && !event.defaultPrevented && target.tag === 'input' ? target.closest('form') : null;
      if (form) enter(form);
      await s.settle();
      return event.defaultPrevented;
    },
    async change(node, value) {
      node.value = value;
      const at = { value, checked: value, name: node.getAttribute('name'), id: node.id };
      node.props.onChange?.({ target: at, currentTarget: at });
      await s.settle();
    },
    /** 지금 초점이 있는 칸에 이어 친다(QR 리더기도 이렇게 친다). 초점이 없거나 꺼졌거나 읽기 전용이면 아무 일도 없다 */
    async type(text) {
      const at = document.activeElement;
      if (!['input', 'textarea'].includes(at?.tag) || isDisabled(at) || at.props.readOnly === true) return;
      const before = at.selected ? '' : at.value;
      at.selected = false;
      await s.change(at, before + text);
    },
    /** 체크 상자나 라디오를 켠다(끈다). 브라우저처럼 value는 그 칸의 값 그대로다 */
    async check(node, checked = true) {
      const at = { value: String(node.props.value ?? 'on'), checked, name: node.getAttribute('name'), id: node.id };
      node.props.onChange?.({ target: at, currentTarget: at });
      await s.settle();
    },
    /** 파일 칸에서 파일을 고른다. 화면이 value를 비우면 고른 것도 비워진다 */
    async attach(node, ...files) {
      node.files = files;
      node.props.onChange?.({ target: node, currentTarget: node });
      await s.settle();
    },
  };
  t.after(async () => {
    screenWidth = null;
    root.close();
    for (const answer of Object.values(server.routes)) answer.release?.();
    await tick();
    Object.assign(console, consoleBefore);
    for (const [k, v] of Object.entries(envBefore)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    for (const [k, d] of Object.entries(before)) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  });
  await s.settle();
  return s;
}
