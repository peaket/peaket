// 대기실 머리 계정 표시(SCR-007·008·018, ADR-0481): 데이터 연결 화면도 팬 계정 요약의 닉네임과 아바타 첫 글자를 보인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

// 화면 함수를 node에서 불러오는 시험 전용 훅(lobby-notice.test.mjs와 같은 방식)
const SRC = new URL('../src/', import.meta.url).href;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('.') && ctx.parentURL?.startsWith(SRC) && !/\.[a-z]+$/i.test(spec)) {
      for (const ext of ['.ts', '/index.ts']) {
        const u = new URL(spec.replace(/\/$/, '') + ext, ctx.parentURL);
        if (existsSync(fileURLToPath(u))) return next(u.href, ctx);
      }
    }
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    const r = next(url, ctx);
    if (!url.startsWith(SRC) || !url.endsWith('.ts')) return r;
    return { ...r, source: String(r.source ?? readFileSync(fileURLToPath(url), 'utf8')).replace(/import\.meta\.env/g, '({})') };
  },
});

let htmlWrites = 0;
class FakeNode {
  constructor() {
    this.parentNode = null;
    this.childNodes = [];
  }
  get textContent() {
    return this.childNodes.map((n) => n.textContent).join('');
  }
  set textContent(v) {
    this.childNodes = [];
    if (v !== null && v !== undefined && String(v) !== '') this.appendChild(new FakeText(v));
  }
  append(...nodes) {
    for (const n of nodes) this.appendChild(n instanceof FakeNode ? n : new FakeText(n));
  }
  appendChild(n) {
    n.parentNode?.removeChild(n);
    n.parentNode = this;
    this.childNodes.push(n);
    return n;
  }
  removeChild(n) {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    n.parentNode = null;
    return n;
  }
  replaceChildren(...nodes) {
    for (const c of [...this.childNodes]) c.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  contains(n) {
    for (let x = n; x; x = x.parentNode) if (x === this) return true;
    return false;
  }
}
class FakeText extends FakeNode {
  constructor(data) {
    super();
    this.nodeType = 3;
    this.data = String(data);
  }
  get textContent() {
    return this.data;
  }
  set textContent(v) {
    this.data = String(v);
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.attrs = new Map();
    this.listeners = [];
    const el = this;
    const list = () => (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
    this.classList = {
      contains: (c) => list().includes(c),
      add: (...cs) => el.setAttribute('class', [...new Set([...list(), ...cs])].join(' ')),
      remove: (...cs) => el.setAttribute('class', list().filter((x) => !cs.includes(x)).join(' ')),
      toggle: (c, force) => {
        const on = force ?? !list().includes(c);
        if (on) el.classList.add(c);
        else el.classList.remove(c);
        return on;
      },
    };
  }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
  }
  getAttribute(k) {
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }
  hasAttribute(k) {
    return this.attrs.has(k);
  }
  removeAttribute(k) {
    this.attrs.delete(k);
  }
  toggleAttribute(k, force) {
    const on = force ?? !this.attrs.has(k);
    if (on) this.attrs.set(k, '');
    else this.attrs.delete(k);
    return on;
  }
  get hidden() {
    return this.attrs.has('hidden');
  }
  set hidden(v) {
    this.toggleAttribute('hidden', Boolean(v));
  }
  get className() {
    return this.getAttribute('class') ?? '';
  }
  set className(v) {
    this.setAttribute('class', v);
  }
  addEventListener(type, fn) {
    this.listeners.push([type, fn]);
  }
  removeEventListener(type, fn) {
    this.listeners = this.listeners.filter(([t, f]) => t !== type || f !== fn);
  }
  focus() {}
  querySelector(selector) {
    const m = /^\[([^=\]]+)="([^"]*)"\]$/.exec(selector);
    const match = (el) => {
      if (!(el instanceof FakeElement)) return false;
      if (m) return el.getAttribute(m[1]) === m[2];
      if (selector.startsWith('.')) return el.classList.contains(selector.slice(1));
      return false;
    };
    for (const c of this.childNodes) {
      if (match(c)) return c;
      if (c instanceof FakeElement) {
        const found = c.querySelector(selector);
        if (found) return found;
      }
    }
    return null;
  }
  get innerHTML() {
    return '';
  }
  set innerHTML(_v) {
    htmlWrites++;
  }
  set outerHTML(_v) {
    htmlWrites++;
  }
  insertAdjacentHTML() {
    htmlWrites++;
  }
}
globalThis.Node = FakeNode;
globalThis.Text = FakeText;
globalThis.HTMLElement = FakeElement;
globalThis.Element = FakeElement;
globalThis.document = {
  createElement: (t) => new FakeElement(t),
  createTextNode: (d) => new FakeText(d),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  visibilityState: 'visible',
  hidden: false,
};

const { focusHeader, updateAccount } = await import('../src/screens/shell.ts');
const EV = { id: 'e1', title: '시험 공연', when: '12/24(목) 19:00 · 시험 공연장' };
const ctx = (extra = {}) => ({ path: '/queue/e1', open: () => undefined, onCleanup: () => undefined, ev: EV, ...extra });

/** aria-label이 없는 버튼의 접근 이름: 낭독에서 뺀 조각을 뺀 글 */
const accessibleName = (el) => {
  assert.equal(el.getAttribute('aria-label'), null);
  return el.childNodes.filter((n) => n.getAttribute?.('aria-hidden') !== 'true').map((n) => n.textContent).join('');
};

test('SCR-008 머리: 계정 요약이 있으면 닉네임·아바타 첫 글자를 보이고, 없으면 이름 없이 계정이다', () => {
  const member = focusHeader(ctx({ account: { name: '지민', initial: '지' } }));
  const toggle = member.querySelector('[data-q="account-toggle"]');
  assert.ok(toggle, '계정 버튼이 있다');
  assert.equal(toggle.querySelector('[data-q="account-name"]').textContent, '지민');
  assert.equal(toggle.querySelector('[data-q="account-avatar"]').textContent, '지');
  assert.equal(accessibleName(toggle), '지민 계정 메뉴(로그아웃)');

  const guest = focusHeader(ctx({ account: null }));
  const none = guest.querySelector('[data-q="account-toggle"]');
  assert.equal(none.querySelector('[data-q="account-name"]').textContent, '계정');
  assert.equal(accessibleName(none), '계정 메뉴(로그아웃)');
});

test('SCR-007 머리: 계정 요약이 늦게 도착해도 머리의 그 자리만 바꾸고 나머지 화면은 다시 그리지 않는다', () => {
  const root = new FakeElement('div');
  root.append(focusHeader(ctx({ account: null })));
  const toggleBefore = root.querySelector('[data-q="account-toggle"]');
  htmlWrites = 0;
  updateAccount(root, { name: '지민', initial: '지' });
  const toggle = root.querySelector('[data-q="account-toggle"]');
  assert.equal(toggle, toggleBefore, '계정 버튼 자리를 그대로 쓴다');
  assert.equal(toggle.querySelector('[data-q="account-name"]').textContent, '지민');
  assert.equal(toggle.querySelector('[data-q="account-avatar"]').textContent, '지');
  assert.equal(accessibleName(toggle), '지민 계정 메뉴(로그아웃)');
  assert.ok(root.textContent.includes('시험 공연'), '머리의 다른 내용은 그대로 둔다');
  assert.equal(htmlWrites, 0, 'innerHTML을 쓰지 않는다');
});
