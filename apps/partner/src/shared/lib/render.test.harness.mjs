// 파트너 화면을 실제로 부르고 누르는 시험 도우미(시험 전용, 계획 FEAT-partner-shell-account-2026-12-22 §5).
// 저장소에 jsdom이 없어, 부품·훅·문맥·효과를 그대로 부르는 작은 실행부를 둔다. 제품 코드는 하나도 가짜로 바꾸지 않는다.
// 바꾸는 경계는 셋뿐이다: 네트워크(fetch), 브라우저 전역(window·document·저장소), next의 라우터(render.test.resolve.mjs).
//   const s = await open({ pathname, search, server, screen: async (load) => element });
//   s.text() · s.button('로그아웃') · await s.click(노드) · await s.until(() => 조건) · server.count('GET', 경로)
import assert from 'node:assert/strict';
import { register } from 'node:module';
import * as React from 'react';
import { renderToString } from 'react-dom/server';

register('./render.test.resolve.mjs', import.meta.url);

const SRC = new URL('../../', import.meta.url).href;
export const API = 'https://partner-api.peaket.example';

/* ---------- 작은 React 실행부 ---------- */

// 훅은 react가 지금 실행부(H)에 넘긴다. react-dom도 같은 자리를 채운다. react 판은 잠금 파일에 고정돼 있다
const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
const TYPE = Object.fromEntries(['fragment', 'strict_mode', 'suspense', 'profiler', 'context', 'consumer', 'memo', 'forward_ref', 'lazy', 'portal'].map((n) => [n, Symbol.for(`react.${n}`)]));
const changed = (a, b) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
const PASS_THROUGH = new Set([TYPE.fragment, TYPE.strict_mode, TYPE.suspense, TYPE.profiler, Symbol.for('react.activity')]);

/** 선택자 하나(콤마 없이): 태그, [속성], [속성="값"], :not([속성…]) */
function selectorOf(one) {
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
  constructor(tag, props, parent) {
    Object.assign(this, { tag, props, parent, children: [], isConnected: true, style: {} });
  }
  /** 자리를 재지 않는다. 화면에 붙어 있으면 보이는 것으로 답한다 */
  get offsetParent() {
    return this.isConnected ? this.parent : null;
  }
  getAttribute(name) {
    const v = this.props[PROP_OF[name] ?? name];
    return v === undefined || v === null || v === false ? null : String(v);
  }
  matches(selector) {
    return selector.split(',').map(selectorOf).some(({ tag, attributes }) => {
      if (tag && tag !== this.tag) return false;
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
  focus() {
    if (this.isConnected) globalThis.document.activeElement = this;
  }
}

/** 지금 그림을 베껴 둔다. 요소는 다시 그릴 때 고쳐 쓰므로 그대로 두면 지난 그림이 바뀐다 */
function snapshot(node, parent = null) {
  const copy = new Node(node.tag, node.props, parent);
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
    // React처럼 자식의 효과가 먼저다
    effects.push(...fiber.effects);
  }

  /** sole: 형제가 없는 자식인가 */
  function walk(node, key, parent, seen, sole = true) {
    if (node === null || node === undefined || typeof node === 'boolean') return;
    if (typeof node === 'string' || typeof node === 'number') return void parent.children.push(String(node));
    if (Array.isArray(node)) return node.forEach((child, i) => walk(child, `${key}/${child?.key ?? i}`, parent, seen, false));
    if (node.$$typeof === TYPE.lazy) return walk(node._init(node._payload), key, parent, seen);
    if (typeof node[Symbol.iterator] === 'function') return walk([...node], key, parent, seen);
    // 포털은 type이 없는 노드다. 붙을 자리와 상관없이 부른 자리에 그린다
    if (node.$$typeof === TYPE.portal) return walk(node.children, `${key}#${node.key ?? ''}`, parent, seen);
    let { type } = node;
    const { props } = node;
    const at = `${key}#${node.key ?? ''}`;
    if (typeof type === 'string') {
      const kept = drawn.has(at) ? undefined : nodes.get(at);
      const el = kept?.tag === type ? Object.assign(kept, { props, parent, children: [] }) : new Node(type, props, parent);
      drawn.set(at, el);
      parent.children.push(el);
      const { ref } = props;
      if (typeof ref === 'function') effects.push({ order: 0, fiber: {}, run: () => void ref(el) });
      else if (ref) ref.current = el;
      return walk(props.children, `${at}<${idOf(type)}`, el, seen);
    }
    // key 없는 Fragment 하나만 있는 자리는 React가 없는 것처럼 본다. 씌우거나 벗겨도 안쪽이 남는다
    if (type === TYPE.fragment && sole && node.key == null) return walk(props.children, key, parent, seen);
    if (PASS_THROUGH.has(type)) return walk(props.children, `${at}<${idOf(type)}`, parent, seen);
    if (type.$$typeof === TYPE.context) {
      const before = context;
      context = new Map(before).set(type, props.value);
      walk(props.children, `${at}<${idOf(type)}`, parent, seen);
      context = before;
      return;
    }
    if (type.$$typeof === TYPE.consumer) return walk(props.children(context.has(type._context) ? context.get(type._context) : type._context._currentValue), at, parent, seen);
    while (type.$$typeof === TYPE.memo || type.$$typeof === TYPE.lazy) type = type.$$typeof === TYPE.memo ? type.type : type._init(type._payload);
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
      for (const gone of nodes.values()) if (!alive.has(gone)) gone.isConnected = false;
      nodes = drawn;
      if (globalThis.document?.activeElement?.isConnected === false) globalThis.document.activeElement = null;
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
      closed = true;
      for (const [key, fiber] of [...fibers]) unmount(key, fiber);
    },
  };
}

/* ---------- 화면에서 찾기 ---------- */

export const flat = (node) => node.children.flatMap((c) => (typeof c === 'string' ? [] : [c, ...flat(c)]));
/** 화면에 보이는 글. 그림(aria-hidden)은 빼지 않는다: 동그란 글자처럼 눈에 보이는 값도 시안 값이면 안 된다 */
export const textOf = (node) => node.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
export const nameOf = (node) => (node.getAttribute('aria-label') ?? textOf(node)).replace(/\s+/g, ' ').trim();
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
/** 오류 답. headers로 Retry-After 같은 머리를 싣는다 */
export const status = (code, type = 'about:blank', headers = {}) => () => (code === 204 ? new Response(null, { status: 204 }) : json(code, { type: type.includes(':') ? type : `https://peaket.example/problems/${type}`, title: type, status: code }, headers));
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
export function serverOf(routes) {
  const calls = [];
  return {
    routes: { ...routes },
    calls,
    count: (method, path) => calls.filter((c) => c.method === method && c.path === path).length,
    /** 읽기가 아닌 요청 */
    writes: () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`),
    async fetch(input, init = {}) {
      const url = new URL(String(input));
      assert.equal(url.origin, API, '파트너 API가 아닌 곳을 불렀다');
      const req = { method: init.method ?? 'GET', path: url.pathname, query: url.search, body: init.body, credentials: init.credentials };
      calls.push(req);
      const answer = this.routes[`${req.method} ${req.path}`] ?? status(404, 'not-found');
      const aborted = new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
      return Promise.race([Promise.resolve().then(() => answer(req)), aborted]);
    },
  };
}

/* ---------- 화면 열기 ---------- */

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

const tick = () => new Promise((resolve) => setImmediate(resolve));
let versions = 0;

/**
 * 새 문서로 화면 하나를 연다. screen은 load(파트너 앱 src 기준 경로)로 모듈을 가져와 그릴 요소를 돌려준다.
 * wide는 미디어 질의(matchMedia)가 모두 맞는 넓은 화면이다. 기본은 모두 맞지 않는 화면이다.
 * moves에는 문서 이동(location.replace)이 쌓인다. 묻는 창(confirm)과 location.assign은 부르면 실패한다.
 */
export async function open(t, { pathname, search = '', server, screen, storage = {}, wide = false }) {
  const version = `?v=${++versions}`;
  const moves = [];
  const localStorage = memoryStorage(storage);
  const win = eventTarget();
  const doc = eventTarget();
  const location = { pathname, search, hash: '', origin: 'https://partner.peaket.example', href: `https://partner.peaket.example${pathname}${search}`, replace: (to) => void moves.push(String(to)), assign: (to) => assert.fail(`location.assign(${to}): 뒤로 가기로 돌아오지 않게 replace를 쓴다`), reload: () => assert.fail('문서를 다시 열었다') };
  const document = { ...doc, visibilityState: 'visible', hidden: false, activeElement: null, body: new Node('body', {}, null), documentElement: new Node('html', {}, null), contains: (node) => node?.isConnected === true, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null };
  const window = { ...win, location, document, localStorage, sessionStorage: memoryStorage({}), navigator: globalThis.navigator, confirm: () => assert.fail('로그아웃을 물었다'), matchMedia: () => ({ matches: wide, addEventListener() {}, removeEventListener() {} }), setTimeout, clearTimeout, setInterval, clearInterval, performance: { now: () => 0, getEntriesByType: () => [] } };
  const navigate = (to) => void moves.push(`router:${to}`);
  const globals = { window, document, localStorage, location, fetch: (u, i) => server.fetch(u, i), testNext: { pathname, search, router: { push: navigate, replace: navigate, refresh() {}, prefetch() {}, back() {} } } };
  const before = Object.fromEntries(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });

  const load = (path) => import(`${SRC}${path}${version}`);
  // 늦게 가져오는 모듈을 미리 읽어 둔다. '요청이 나가지 않는다'를 볼 때 모듈 읽기가 늦어서 안 나간 것과 섞이지 않는다
  await Promise.all(['shared/api/index.ts', 'shared/api/partner-live.ts', 'shared/api/reauth.ts'].map(load));
  const element = await screen(load);
  // Next 서버가 내려 주는 첫 HTML과 같은 그림(효과가 돌기 전, react-dom 진짜 실행부)
  const serverHtml = renderToString(element);
  const root = createRoot(element);

  const s = {
    server,
    moves,
    localStorage,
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
    /** 끝난 답이 화면에 다 반영될 때까지 돌린다(붙잡힌 요청은 기다리지 않는다) */
    async settle() {
      for (let i = 0; i < 25; i += 1) {
        root.render();
        await tick();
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
      doc.fire('visibilitychange', { type: 'visibilitychange', target: document });
      await s.settle();
    },
    /** 사람이 누른 것처럼 부모까지 올려 보낸다. disabled면 브라우저처럼 아무 일도 없다. 링크를 눌러 막히지 않았으면 그 주소를 돌려준다 */
    async click(node) {
      let stopped = false;
      const event = { type: 'click', target: node, currentTarget: node, defaultPrevented: false, button: 0, preventDefault: () => void (event.defaultPrevented = true), stopPropagation: () => void (stopped = true) };
      win.fire('pointerdown', event);
      doc.fire('pointerdown', event);
      const focusable = node.closest('button,a[href],input,textarea,select');
      if (focusable && !isDisabled(focusable)) focusable.focus();
      root.render();
      const button = node.closest('button');
      if (!button || !isDisabled(button)) {
        for (let n = node; n && !stopped; n = n.parent) {
          event.currentTarget = n;
          n.props.onClick?.(event);
        }
        if (!stopped) doc.fire('click', event);
      }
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
      await s.settle();
      return event.defaultPrevented;
    },
    async change(node, value) {
      node.props.onChange?.({ target: { value, checked: value }, currentTarget: { value } });
      await s.settle();
    },
  };
  t.after(async () => {
    root.close();
    for (const answer of Object.values(server.routes)) answer.release?.();
    await tick();
    for (const [k, d] of Object.entries(before)) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  });
  await s.settle();
  return s;
}
