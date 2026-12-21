// 주소 검색 권한이 있는 문서로 여는 판정과 한 번만 다시 열기(ADR-0507 결정 5, ADR-0455, 계획 WI-05·I-9).
// 브라우저는 문서를 처음 연 주소의 CSP를 끝까지 쓴다. 가짜는 브라우저 경계(이동 기록·저장소·location)뿐이다.
// 실제 브라우저에서 권한이 생기는지(뒤로 가기·로그인 뒤 이동 포함)는 화면 검사가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsNewDocument, reopenForPostcode } from './postcode-document.ts';

const ID = '3f0c5a52-7b1e-4c39-9d57-0a6f1f3f2b11';
const EDIT = `/events/${ID}/edit`;

test('WI-05 ③ 다른 화면에서 시작한 문서로 두 화면에 들어오면 새로 열고, 두 화면에서 시작한 문서는 그대로 쓴다', () => {
  for (const opened of ['/', '/events', '/login', '/preview', `/events/${ID}`, `/events/${ID}/seatmap`, `/events/${ID}/sale-review`]) {
    assert.equal(needsNewDocument(opened, '/events/new'), true, `${opened} → 등록`);
    assert.equal(needsNewDocument(opened, EDIT), true, `${opened} → 고치기`);
  }
  for (const [opened, path] of [
    ['/events/new', '/events/new'],
    ['/events/new', EDIT],
    [EDIT, '/events/new'],
    [EDIT, '/events/evt-autumn-fest/edit'],
  ]) {
    assert.equal(needsNewDocument(opened, path), false, `${opened} → ${path}`);
  }
});

test('WI-05 ④ 두 화면이 아닌 곳으로 갈 때는 새로 열지 않고, 비슷한 주소를 두 화면으로 보지 않는다', () => {
  for (const path of ['/events', `/events/${ID}`, `/events/${ID}/seatmap`, `/events/${ID}/sale-review`, '/events/new/x', `/events/${ID}/edit/x`, '/products/new', '/products/p1/edit', '/events/edit']) {
    assert.equal(needsNewDocument('/events', path), false, path);
    // 비슷한 주소에서 시작한 문서에는 권한이 없다
    assert.equal(needsNewDocument(path, '/events/new'), true, `${path}에서 시작`);
  }
});

/** 한 탭: 저장소는 문서를 새로 열어도 남고, 처음 연 주소는 새로 열면 바뀐다 */
function tab({ opened, path, storage = new Map(), broken = false }) {
  const state = { reloads: 0 };
  const win = {
    location: {
      get pathname() {
        return path;
      },
      reload() {
        state.reloads += 1;
        // broken: 새로 열어도 처음 연 주소가 다른 화면으로 읽히는 브라우저
        if (!broken) opened = path;
      },
    },
    performance: { getEntriesByType: (type) => (type === 'navigation' ? [{ name: `https://partner.peaket.example${opened}?a=1#b` }] : []) },
    sessionStorage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => void storage.set(k, String(v)),
      removeItem: (k) => void storage.delete(k),
    },
  };
  return { win, state, storage, go: (next) => (path = next), openedFrom: (next) => (opened = next) };
}

test('WI-05 ⑤ 다른 화면의 문서로 들어온 화면은 붙을 때 한 번 다시 열고, 다시 연 문서에서는 멈춘다', () => {
  const t = tab({ opened: '/events', path: '/events/new' });
  assert.equal(reopenForPostcode(t.win), true);
  assert.equal(t.state.reloads, 1);
  assert.equal(reopenForPostcode(t.win), false);
  t.go(EDIT);
  assert.equal(reopenForPostcode(t.win), false);
  assert.equal(t.state.reloads, 1);
});

test('WI-05 ⑥ 두 화면에서 시작한 문서는 다시 열지 않는다', () => {
  for (const opened of ['/events/new', EDIT]) {
    const t = tab({ opened, path: EDIT });
    assert.equal(reopenForPostcode(t.win), false);
    assert.equal(t.state.reloads, 0);
  }
});

test('WI-05 ⑦ 다시 열어도 처음 연 주소가 맞지 않으면 되풀이하지 않는다', () => {
  const t = tab({ opened: '/events', path: '/events/new', broken: true });
  assert.equal(reopenForPostcode(t.win), true);
  for (let i = 0; i < 3; i += 1) assert.equal(reopenForPostcode(t.win), false);
  assert.equal(t.state.reloads, 1);
});

test('WI-05 ⑧ 바르게 다시 연 뒤 같은 탭에서 다른 화면의 문서로 또 들어오면 그때도 한 번 다시 연다', () => {
  const t = tab({ opened: '/events', path: '/events/new' });
  reopenForPostcode(t.win);
  reopenForPostcode(t.win);
  t.openedFrom('/events');
  assert.equal(reopenForPostcode(t.win), true);
  assert.equal(t.state.reloads, 2);
});

test('WI-05 ⑨ 저장소를 쓸 수 없거나 이동 기록이 없으면 되풀이를 막을 수 없으므로 다시 열지 않고 화면은 살아 있다', () => {
  const blocked = tab({ opened: '/events', path: '/events/new' });
  const deny = () => {
    throw new DOMException('denied', 'SecurityError');
  };
  Object.defineProperty(blocked.win, 'sessionStorage', { get: deny });
  assert.equal(reopenForPostcode(blocked.win), false);
  assert.equal(blocked.state.reloads, 0);
  const none = tab({ opened: '/events', path: '/events/new' });
  none.win.performance.getEntriesByType = () => [];
  assert.equal(reopenForPostcode(none.win), false);
  assert.equal(none.state.reloads, 0);
});
