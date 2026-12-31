// 대기실 로비 ⑤ 운영 공지·비상 처리 공지(묶음 F-03-5-lobby, 계획 docs/review/plans/F-03-5-lobby.md §3.1·§4.1, D-1·D-2·D-3 (가), d5 §5.7).
// 진짜 상태 기계(src/live/controller.ts)를 가짜 시계·가짜 네트워크 틀(harness.mjs)로 돌리고, 그 화면 값을 진짜 로비 화면 함수
// (src/screens/lobby.ts lobbyScreen)로 작은 가짜 DOM에 그려 본다. 화면 값의 칸 이름에는 기대지 않는다(상태 기계 → 화면 사이는 구현 몫).
// 약속: 공지 값은 상태 기계가 낸 화면 값(QueueView)에 실리고, lobbyScreen(c)가 c.view만으로 그린다. 읽기는 env.net·env.sleep·env.hidden·env.onWake로 한다.
// 시간 값은 정본(계획 D-2: 60초 하한 + 0~20% 지터, pollHintMs가 크면 그 값. D-3: 20초 하한 + 0~20% 지터)에서 가져왔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { harness, iso, reply, sha, START, stateFile } from './harness.mjs';

// ── 화면 함수를 node에서 불러오는 시험 전용 훅: 확장자 없는 상대 경로를 .ts로 풀고, Vite의 import.meta.env는 빈 값(운영 빌드처럼 DEV 아님)으로 둔다 ──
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

// ── 작은 가짜 DOM(글은 텍스트 노드로만 들어간다. innerHTML 같은 HTML 쓰기는 세기만 하고 해석하지 않는다) ──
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
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (v !== null && v !== undefined && String(v) !== '') this.appendChild(new FakeText(v));
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  appendChild(n) {
    return this.insertBefore(n, null);
  }
  insertBefore(n, ref) {
    if (n instanceof FakeFragment) {
      for (const c of [...n.childNodes]) this.insertBefore(c, ref);
      return n;
    }
    n.parentNode?.removeChild(n);
    n.parentNode = this;
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n);
    else this.childNodes.splice(i, 0, n);
    return n;
  }
  removeChild(n) {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    n.parentNode = null;
    return n;
  }
  append(...ns) {
    for (const n of ns) this.appendChild(n instanceof FakeNode ? n : new FakeText(n));
  }
  prepend(...ns) {
    const first = this.firstChild;
    for (const n of ns) this.insertBefore(n instanceof FakeNode ? n : new FakeText(n), first);
  }
  replaceChildren(...ns) {
    this.textContent = '';
    this.append(...ns);
  }
  before(...ns) {
    for (const n of ns) this.parentNode?.insertBefore(n instanceof FakeNode ? n : new FakeText(n), this);
  }
  after(...ns) {
    const p = this.parentNode;
    if (!p) return;
    const next = p.childNodes[p.childNodes.indexOf(this) + 1] ?? null;
    for (const n of ns) p.insertBefore(n instanceof FakeNode ? n : new FakeText(n), next);
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  contains(n) {
    for (let x = n; x; x = x.parentNode) if (x === this) return true;
    return false;
  }
}
class FakeText extends FakeNode {
  constructor(d) {
    super();
    this.nodeType = 3;
    this.data = String(d);
  }
  get textContent() {
    return this.data;
  }
  set textContent(v) {
    this.data = String(v);
  }
}
class FakeFragment extends FakeNode {}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.attrs = new Map();
    this.listeners = [];
    this.style = { setProperty: () => undefined, removeProperty: () => undefined };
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
  get id() {
    return this.getAttribute('id') ?? '';
  }
  set id(v) {
    this.setAttribute('id', v);
  }
  get children() {
    return this.childNodes.filter((n) => n instanceof FakeElement);
  }
  addEventListener(type, fn) {
    this.listeners.push([type, fn]);
  }
  removeEventListener(type, fn) {
    this.listeners = this.listeners.filter(([t, f]) => t !== type || f !== fn);
  }
  focus() {}
  blur() {}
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
  createDocumentFragment: () => new FakeFragment(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  visibilityState: 'visible',
  hidden: false,
};
// 화면 카운트다운은 window 타이머를 쓴다. 그린 뒤 바로 정리하므로 돌리지 않는다
globalThis.window = { setTimeout: () => 0, clearTimeout: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined };

const { lobbyScreen } = await import('../src/screens/lobby.ts');

const EV = { id: 'e1', title: '시험 공연', when: '12/24(목) 19:00 · 시험 공연장', ordering: 'HYBRID', autoAssign: false, rounds: [], currentRound: 'e1', tierStatus: null, openLabel: '', tiers: [], perPersonLimit: 4 };

/** 상태 기계의 화면 값 하나를 진짜 로비 화면 함수로 그린다 */
function render(view) {
  const cleanups = [];
  const c = {
    path: '/queue/e1',
    open: () => undefined,
    onCleanup: (f) => cleanups.push(f),
    ev: EV,
    view,
    pref: null,
    cancelAlert: {},
    navigate: () => undefined,
    actions: { cancel: async () => false, rejoin: () => undefined, retry: () => undefined, admitNow: () => undefined },
  };
  const root = new FakeElement('body');
  root.append(...lobbyScreen(c));
  for (const f of cleanups) f();
  return root;
}
/** 문서 차례(깊이 우선)의 요소 목록 */
function elements(root) {
  const out = [];
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c instanceof FakeElement) {
        out.push(c);
        walk(c);
      }
    }
  };
  walk(root);
  return out;
}
/** 문서 차례의 텍스트 노드 목록 */
function textNodes(root) {
  const out = [];
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c instanceof FakeText) out.push(c);
      else walk(c);
    }
  };
  walk(root);
  return out;
}
/** 요소가 시작하는 글자 자리(앞선 모든 텍스트 노드 길이의 합) */
function offsetOf(root, target) {
  let off = 0;
  let found = -1;
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (found >= 0) return;
      if (c === target) {
        found = off;
        return;
      }
      if (c instanceof FakeText) off += c.data.length;
      else walk(c);
    }
  };
  walk(root);
  return found;
}
const NOTICE_TITLE = '운영 공지';
const EMERGENCY_TEXT = '비상 절차로 순서를 정했습니다';
const REVEAL_TEXT = '곧 순번이 공개됩니다';
const DELAYED_TEXT = '순서 발표가 늦어지고 있습니다';
const SHUFFLE_LINK = '/events/e1/shuffle-proof';

/** ⑤ 운영 공지 띠: role status, 제목 '운영 공지', 본문 = 글. ④ 법정 고지 아래, ⑦ 시드 해시(있으면) 위 */
function assertNotice(root, text, label) {
  const boxes = elements(root).filter((e) => e.getAttribute('role') === 'status' && e.textContent.includes(NOTICE_TITLE) && e.textContent.includes(text));
  assert.ok(boxes.length >= 1, `${label}: ⑤ 운영 공지 띠(role status, '운영 공지' + 글)가 있어야 한다`);
  const box = boxes[boxes.length - 1];
  assert.ok(elements(box).some((e) => e.textContent.trim() === NOTICE_TITLE), `${label}: 제목 '운영 공지'`);
  assert.ok(textNodes(box).some((n) => n.data === text), `${label}: 본문은 받은 글 그대로(텍스트 노드 하나)`);
  const all = root.textContent;
  assert.ok(all.indexOf('법정 고지') >= 0 && all.indexOf('법정 고지') < all.indexOf(text), `${label}: ④ 법정 고지 아래`);
  if (all.includes('시드 해시')) assert.ok(all.indexOf(text) < all.indexOf('시드 해시'), `${label}: ⑦ 시드 해시 위`);
}
function assertNoNotice(root, label) {
  assert.equal(root.textContent.includes(NOTICE_TITLE), false, `${label}: ⑤ 운영 공지가 없어야 한다`);
}

// ── 시험 무대 ──
const LT = 'lt-1';
const SEED = 'ab'.repeat(32);
const SEG0 = 'https://f/v1/queues/e1/segment-states/0.json';
const PROOF = 'https://q/v1/queues/e1/shuffle-proof';
/** 틀의 저장소가 만드는 기기 ID(16바이트 0x01, base64url)의 로비 버튼 지연(§5.9 식, lobbySpreadSec 60) */
const UNLOCK_MS = Number.parseInt(sha('PEAKET-lobby-open-v1e1AQEBAQEBAQEBAQEBAQEBAQ').slice(0, 8), 16) % 60_000;
/** 구간 0 상태 파일(openapi QueueState). banner를 주면 싣는다 */
const file0 = (banner, over = {}) => stateFile({ serving: 0, ...(banner === undefined ? {} : { banner }), ...over });
const EMERGENCY = { at: iso(START), reason: '공개 비콘이 늦어 책임자 두 명이 허가했습니다', stopReason: 'beacon', limitation: '이 처리는 공개 비콘 값을 쓰지 않았습니다' };
/** 셔플 검증 정보(openapi QueueShuffleProof). lobby 구간 기록을 준다(null이면 로비 셔플을 끈 회차) */
const proofBody = (lobby) => ({ eventId: 'e1', opensAt: iso(START), seedRevealAt: iso(START + 3_600_000), lobby, batch: null });
const group = (over = {}) => ({ chain: 'quicknet', algorithm: 'v1', resultPathPrefix: '/v1/queues/e1/shuffle-results/', fileCount: 0, commit: SEED, stopped: { reason: 'beacon', at: iso(START) }, ...over });

/**
 * 참가 토큰을 저장해 둔 탭(다시 연 로비, countdown부터). 처리기는 시각을 기록한다.
 * seg0·proof·result는 시각을 받아 응답(또는 던짐 = 연결 실패)을 낸다
 */
function lobbyTab({ openAt = START + 30 * 60_000, random = 0.5, seg0 = () => reply(200, file0()), proof = () => reply(200, proofBody(null)), result = () => reply(404) } = {}) {
  const log = { seg0: [], proof: [], results: [], proofMethods: [] };
  const resultAt = openAt + 3000;
  const h = harness({
    schedule: { openAtMs: openAt, lobbyOpensAtMs: START - 60_000 },
    rec: { lobby: { lobbyToken: LT, seedHash: SEED, shuffleResultAtMs: resultAt, shuffleSpreadSec: 0 } },
    handler: ({ m, url, now }) => {
      if (url === SEG0) {
        log.seg0.push(now);
        return seg0(now);
      }
      if (url === PROOF) {
        log.proof.push(now);
        log.proofMethods.push(m);
        return proof(now);
      }
      if (url.includes('/shuffle-results/')) {
        log.results.push(now);
        return result(now);
      }
      if (url.includes('/segment-states/')) return reply(200, stateFile({ serving: 1, generatedAtMs: Math.floor(now / 1000) * 1000 }));
      return reply(500);
    },
  });
  h.env.random = () => random;
  // 공개 예정 시각(지연 0) + 60초가 '순서 발표 지연'으로 바뀌는 때(§3.4 shuffle-fetch)
  return { h, log, resultAt, delayedAt: resultAt + 60_000 };
}
const gaps = (ts) => ts.slice(1).map((t, i) => t - ts[i]);

test('F035-LB ① 로비 참가 전(lobby-join)과 참가 뒤(countdown)에 구간 0을 쿠키 없이·캐시 없이 한 번 읽고, banner가 있으면 ④ 법정 고지 아래·⑦ 시드 해시 위에 ⑤ 운영 공지 띠(role status, 제목, 본문 글)가 선다', async () => {
  const BANNER = '오늘 공연장 주차장은 18시에 엽니다';
  const T0 = START + 30 * 60_000;
  // (가) 참가 전: 이 기기의 로비 버튼이 열리기 전(not-yet)
  assert.ok(UNLOCK_MS > 0, '틀의 기기 ID는 로비 버튼 지연이 0보다 크다');
  const h = harness({
    schedule: { openAtMs: T0, lobbyOpensAtMs: START },
    handler: ({ m, url, now }) => {
      if (url === SEG0) return reply(200, file0(BANNER));
      if (m === 'POSTJSON') return reply(201, { lobbyToken: LT, seedHash: SEED, drandChain: 'quicknet', drandRound: 100, algorithmVersion: 'v1', lobbyOpenedAt: iso(START), shuffleResultAt: iso(T0 + 3000), shuffleSpreadSec: 0, serverTimeMs: now });
      return reply(404);
    },
  });
  await h.start();
  assert.deepEqual([h.last().state, h.last().phase], ['lobby-join', 'not-yet']);
  const reads = h.calls.filter((c) => c.url === SEG0);
  assert.equal(reads.length, 1, '로비 화면에 들어서면 구간 0을 한 번 읽는다');
  // 대기열 파일 읽기(getFile)에 noStore: credentials omit + cache no-store(src/live/net.ts의 약속)
  assert.deepEqual([reads[0].m, reads[0].noStore], ['GET', true], '쿠키 없이·브라우저 캐시 없이');
  assertNotice(render(h.last()), BANNER, '참가 전');
  // 참가 뒤 countdown에도 같은 공지가 남는다
  await h.run(UNLOCK_MS);
  assert.deepEqual([h.last().state, h.last().phase], ['lobby', 'countdown']);
  assertNotice(render(h.last()), BANNER, '참가 뒤 countdown');

  // (나) 저장한 참가 토큰으로 다시 연 로비(countdown부터): 한 번 읽고 ⑤가 시드 해시 위에 선다
  const t = lobbyTab({ seg0: () => reply(200, file0(BANNER)) });
  await t.h.start();
  assert.deepEqual([t.h.last().state, t.h.last().phase], ['lobby', 'countdown']);
  assert.deepEqual(t.log.seg0, [START], '들어선 때 한 번');
  const root = render(t.h.last());
  assert.ok(root.textContent.includes('시드 해시'));
  assertNotice(root, BANNER, '다시 연 로비');
});

test('F035-LB ② 200에 banner 없음·공백뿐·404면 ⑤가 없고, 503·연결 실패·모양 틀림·JSON 아님이면 마지막 글이 남는다(처음이면 없음). 어느 경우도 로비 단계·카운트다운이 바뀌지 않는다', async () => {
  let mode = () => reply(503);
  const t = lobbyTab({ seg0: (now) => mode(now) });
  const { h } = t;
  await h.start();
  const openAt = h.last().openAt;
  assert.equal(t.log.seg0.length, 1);
  assertNoNotice(render(h.last()), '처음 503');
  const step = async (next, label, expect) => {
    mode = next;
    const before = t.log.seg0.length;
    await h.run(72_000); // 보이는 탭의 다음 읽기 상한(60초 + 20%)
    assert.ok(t.log.seg0.length > before, `${label}: 다음 읽기가 있었다`);
    const root = render(h.last());
    if (expect === null) assertNoNotice(root, label);
    else assertNotice(root, expect, label);
  };
  await step(() => {
    throw new Error('연결 끊김');
  }, '처음 연결 실패', null);
  await step(() => reply(200, file0('A 안내')), '200 글', 'A 안내');
  await step(() => reply(503), '503', 'A 안내');
  await step(() => {
    throw new Error('연결 끊김');
  }, '연결 실패', 'A 안내');
  await step(() => reply(200, { banner: 'B 안내' }), '모양 틀림(serving 없음)', 'A 안내');
  await step(() => reply(200, undefined), 'JSON 아님', 'A 안내');
  await step(() => reply(500), '500', 'A 안내');
  await step(() => reply(200, file0()), '200 banner 없음', null);
  await step(() => reply(200, file0('A 안내')), '다시 글', 'A 안내');
  await step(() => reply(200, file0('  \n ')), '200 공백뿐', null);
  await step(() => reply(200, file0('A 안내')), '다시 글', 'A 안내');
  await step(() => reply(404, { type: 'https://peaket.example/problems/queue-not-found' }, { problem: 'queue-not-found' }), '404', null);
  // 공지 읽기 결과는 로비 단계·카운트다운을 바꾸지 않는다
  assert.ok(h.views.every((v) => v.state === 'lobby' && v.phase === 'countdown' && v.openAt === openAt), `단계가 그대로: ${[...new Set(h.views.map((v) => `${v.state}/${v.phase}`))]}`);
  assert.ok(!render(h.last()).textContent.includes('비상'), '공지 실패가 다른 안내를 띄우지 않는다');
});

test('F035-LB ③ 보이는 탭은 [60초, 72초] 안에 다음 읽기를 하고 그 전에는 다시 읽지 않는다. 숨긴 탭은 읽지 않고, 다시 보이면 마지막 읽기에서 60초가 지났을 때만 바로 한 번 읽는다', async () => {
  const firstGap = {};
  for (const random of [0, 0.5, 0.999]) {
    const t = lobbyTab({ random, seg0: () => reply(200, file0('A 안내')) });
    const { h, log } = t;
    await h.start();
    assert.deepEqual(log.seg0, [START], `r=${random}: 들어선 때 한 번`);
    await h.run(59_999);
    assert.equal(log.seg0.length, 1, `r=${random}: 60초 전에는 다시 읽지 않는다`);
    await h.run(72_000 - 59_999);
    assert.equal(log.seg0.length, 2, `r=${random}: 72초 안에 다음 읽기`);
    firstGap[random] = log.seg0[1] - log.seg0[0];
    assert.ok(firstGap[random] >= 60_000 && firstGap[random] <= 72_000, `r=${random}: 간격 ${firstGap[random]}`);
    // 숨긴 동안(5분) 읽지 않는다
    await h.setHidden(true);
    await h.run(5 * 60_000);
    assert.equal(log.seg0.length, 2, `r=${random}: 숨긴 탭은 읽지 않는다`);
    // 다시 보이면(마지막 읽기에서 60초 넘음) 바로 한 번
    await h.setHidden(false);
    assert.equal(log.seg0.length, 3, `r=${random}: 다시 보이면 바로 한 번`);
    assert.equal(log.seg0[2], h.now);
    // 20초 뒤 숨겼다가 다시 보이면(마지막 읽기에서 30초) 바로 읽지 않는다
    const last = log.seg0[2];
    await h.run(20_000);
    await h.setHidden(true);
    await h.run(10_000);
    await h.setHidden(false);
    assert.equal(log.seg0.length, 3, `r=${random}: 60초가 안 지났으면 다시 보여도 읽지 않는다`);
    await h.run(last + 59_999 - h.now);
    assert.equal(log.seg0.length, 3, `r=${random}: 마지막 읽기에서 60초 전에는 읽지 않는다`);
    await h.run(last + 60_000 + 72_000 - h.now);
    assert.ok(log.seg0.length >= 4, `r=${random}: 보이는 동안 읽기를 이어 간다`);
    assert.ok(gaps(log.seg0).every((g) => g >= 60_000), `r=${random}: 어느 두 읽기도 60초보다 가깝지 않다 ${gaps(log.seg0)}`);
  }
  // 0~20% 지터: 같은 하한 위에서 무작위 값에 따라 다음 읽기 시각이 달라진다
  assert.ok(firstGap[0.999] - firstGap[0] >= 10_000, `지터가 있다: ${JSON.stringify(firstGap)}`);
});

test('F035-LB ④ 다음 읽기에서 글이 바뀌면 새 글로, 없어지면 ⑤가 사라진다', async () => {
  let text = 'A 안내';
  const t = lobbyTab({ seg0: () => reply(200, file0(text)) });
  await t.h.start();
  assertNotice(render(t.h.last()), 'A 안내', '처음');
  text = 'B 안내';
  await t.h.run(72_000);
  let root = render(t.h.last());
  assertNotice(root, 'B 안내', '바뀐 글');
  assert.equal(root.textContent.includes('A 안내'), false, '옛 글은 없다');
  text = undefined;
  await t.h.run(72_000);
  root = render(t.h.last());
  assertNoNotice(root, '글이 없어짐');
  assert.equal(root.textContent.includes('B 안내'), false);
});

test('F035-LB ⑤ reveal·calculating 동안 구간 0을 읽지 않고 delayed에서 다시 60초 주기로 읽는다. 순번을 받아 대기 화면으로 넘어간 뒤에는 로비 공지 읽기가 없다', async () => {
  const openAt = START + 5 * 60_000;
  let published = false;
  let admittedAt = null;
  const t = lobbyTab({
    openAt,
    random: 0.5,
    seg0: () => reply(200, file0('A 안내')),
    // 순번 1500 → 대기 화면은 구간 1을 읽는다(구간 0 요청은 로비 공지 읽기뿐)
    result: (now) => {
      if (!published) return reply(404);
      admittedAt ??= now;
      return reply(200, { [sha(LT)]: 1500 });
    },
  });
  const { h, log, delayedAt } = t;
  await h.start();
  await h.run(openAt - h.now);
  const beforeOpen = log.seg0.length;
  assert.ok(beforeOpen >= 4, `오픈 전 countdown에서는 주기대로 읽는다(${beforeOpen})`);
  await h.run(delayedAt - h.now - 1);
  assert.ok(h.views.some((v) => v.phase === 'reveal') && h.views.some((v) => v.phase === 'calculating'), '무대가 reveal·calculating을 지났다');
  assert.deepEqual(log.seg0.filter((x) => x >= openAt), [], '오픈 ~ 순서 발표 지연 전(reveal·calculating)에는 읽지 않는다');
  await h.run(1);
  assert.equal(h.last().phase, 'delayed');
  await h.run(150_000);
  const inDelayed = log.seg0.filter((x) => x >= delayedAt);
  assert.ok(inDelayed.length >= 2, `delayed에서 다시 읽는다(${inDelayed.map((x) => x - delayedAt)})`);
  assert.ok(inDelayed[0] - delayedAt <= 72_000, '들어선 뒤 72초 안에 첫 읽기');
  assert.ok(gaps(inDelayed).every((g) => g >= 60_000 && g <= 72_000), `delayed 주기 ${gaps(inDelayed)}`);
  // 결과가 나와 대기 화면(구간 1)으로 넘어간다
  published = true;
  await h.run(25_000);
  assert.notEqual(admittedAt, null, '순번을 받았다');
  assert.equal(h.store.read().ticket.segment, 1);
  await h.run(5 * 60_000);
  assert.notEqual(h.last().state, 'lobby', '대기 화면에 있다');
  assert.deepEqual(log.seg0.filter((x) => x > admittedAt), [], '대기 화면으로 넘어간 뒤 로비 공지 읽기(구간 0)가 없다');
});

test('F035-LB ⑥ 구간 0 파일의 pollHintMs가 120000이면 다음 읽기는 120초 뒤 이후다', async () => {
  const t = lobbyTab({ random: 0, seg0: () => reply(200, file0('A 안내', { pollHintMs: 120_000 })) });
  await t.h.start();
  assert.deepEqual(t.log.seg0, [START]);
  await t.h.run(119_999);
  assert.equal(t.log.seg0.length, 1, 'pollHintMs가 60초보다 크면 그 값이 하한');
  await t.h.run(144_000 - 119_999);
  assert.equal(t.log.seg0.length, 2, '하한 + 20% 안에 다음 읽기');
  assert.ok(t.log.seg0[1] - START >= 120_000);
});

test('F035-LB ⑦ countdown·reveal·calculating에서는 셔플 검증 정보를 읽지 않고 delayed에서 [20초, 24초] 주기로 읽는다. lobby.emergency가 있으면 ⑤ 맨 앞에 비상 처리 공지와 셔플 검증 링크, ①은 "곧 순번이 공개됩니다". invalidDisclosures에 emergency·lobby null·404·5xx면 그리지 않고, 결과 받기 주기는 그대로다', async () => {
  const openAt = START + 2 * 60_000;
  const run = async (proof) => {
    const t = lobbyTab({ openAt, random: 0.5, proof });
    await t.h.start();
    await t.h.run(t.delayedAt + 75_000 - t.h.now);
    return t;
  };
  const t = await run(() => reply(200, proofBody(group({ emergency: EMERGENCY }))));
  const { h, log, delayedAt } = t;
  assert.equal(h.last().phase, 'delayed');
  assert.ok(log.proof.length >= 3, `delayed에서 읽는다(${log.proof.map((x) => x - delayedAt)})`);
  assert.ok(log.proof.every((x) => x >= delayedAt), `countdown·reveal·calculating에서는 읽지 않는다(${log.proof.map((x) => x - delayedAt)})`);
  assert.ok(log.proof[0] - delayedAt <= 24_000, '들어선 뒤 24초 안에 첫 읽기');
  assert.ok(gaps(log.proof).every((g) => g >= 20_000 && g <= 24_000), `주기 ${gaps(log.proof)}`);
  assert.ok(log.proofMethods.every((m) => m === 'GET' || m === 'GETPUBLIC'), `쿠키 없는 공개 읽기(${log.proofMethods})`);
  const root = render(h.last());
  const all = root.textContent;
  assert.ok(all.includes(EMERGENCY_TEXT), '비상 처리 공지');
  assert.ok(all.includes(REVEAL_TEXT), "① '곧 순번이 공개됩니다'");
  assert.equal(all.includes(DELAYED_TEXT), false, "① '순서 발표 지연'을 보이지 않는다");
  assert.ok(all.indexOf('법정 고지') < all.indexOf(EMERGENCY_TEXT), '⑤ 자리(④ 아래)');
  // 셔플 검증 링크: ⑦의 링크와 따로, 비상 공지 뒤·시드 해시 앞에 하나 더
  const links = elements(root).filter((e) => e.tagName === 'A' && e.getAttribute('href') === SHUFFLE_LINK);
  const at = links.map((a) => offsetOf(root, a));
  assert.equal(links.length, 2, `셔플 검증 링크 둘(⑤ 비상 공지·⑦ 시드 해시): ${at}`);
  assert.ok(at.some((x) => x > all.indexOf(EMERGENCY_TEXT) && x < all.indexOf('시드 해시')), '비상 공지의 링크는 ⑤ 자리에');

  // 대조: 비상 기록이 없으면(lobby null) 그리지 않고, 결과 받기 시각은 비상 공지 무대와 같다
  const control = await run(() => reply(200, proofBody(null)));
  assert.deepEqual(log.results, control.log.results, '셔플 검증 정보 읽기가 결과 받기 주기를 바꾸지 않는다');
  for (const [label, proof] of [
    ['lobby null', () => reply(200, proofBody(null))],
    ['invalidDisclosures emergency', () => reply(200, proofBody(group({ emergency: EMERGENCY, invalidDisclosures: ['emergency'] })))],
    ['emergency 없음', () => reply(200, proofBody(group()))],
    ['404', () => reply(404, { type: 'https://peaket.example/problems/queue-not-found' }, { problem: 'queue-not-found' })],
    ['503', () => reply(503)],
    ['500', () => reply(500)],
  ]) {
    const x = label === 'lobby null' ? control : await run(proof);
    assert.ok(x.log.proof.length >= 1, `${label}: 읽었다`);
    const text = render(x.h.last()).textContent;
    assert.equal(text.includes(EMERGENCY_TEXT), false, `${label}: 비상 처리 공지를 그리지 않는다`);
    assert.ok(text.includes(DELAYED_TEXT), `${label}: ①은 순서 발표 지연 그대로`);
  }
});

test('F035-LB ⑧ 비상 처리 공지와 운영 공지가 함께면 DOM 차례가 비상 → 운영이다', async () => {
  const openAt = START + 2 * 60_000;
  const t = lobbyTab({ openAt, seg0: () => reply(200, file0('C 안내')), proof: () => reply(200, proofBody(group({ emergency: EMERGENCY }))) });
  await t.h.start();
  await t.h.run(t.delayedAt + 30_000 - t.h.now);
  const root = render(t.h.last());
  assertNotice(root, 'C 안내', '운영 공지');
  const all = root.textContent;
  assert.ok(all.includes(EMERGENCY_TEXT), '비상 처리 공지');
  assert.ok(all.indexOf(EMERGENCY_TEXT) < all.indexOf(NOTICE_TITLE), '비상 공지가 먼저');
  assert.ok(all.indexOf(EMERGENCY_TEXT) < all.indexOf('C 안내'), '운영 공지가 뒤');
});

test('F035-LB ⑨ banner가 HTML 모양 글이면 글자 그대로 보이고 img 요소가 없다(HTML로 넣지 않는다)', async () => {
  const XSS = '<img src=x onerror=alert(1)>';
  const t = lobbyTab({ seg0: () => reply(200, file0(XSS)) });
  await t.h.start();
  htmlWrites = 0;
  const root = render(t.h.last());
  assertNotice(root, XSS, 'HTML 모양 글');
  assert.equal(elements(root).some((e) => e.tagName === 'IMG'), false, 'img 요소가 없다');
  assert.equal(htmlWrites, 0, 'innerHTML·outerHTML·insertAdjacentHTML을 쓰지 않는다');
});

test('C-T80 ⑦ 로비에서 다음 안내 시각이 지나면 새로 읽지 않고 그 문장만 거둔다', async () => {
  const atMs = START + 20_000;
  const NEXT = '다음 안내는 20:00에 이 자리에 올립니다.';
  const t = lobbyTab({ seg0: () => reply(200, file0('확인하고 있습니다.', { nextNotice: { atMs, texts: { ko: NEXT, en: 'e', ja: 'j', zh: 'z' } } })) });
  await t.h.start();
  assertNotice(render(t.h.last()), `확인하고 있습니다. ${NEXT}`, '시각 전');
  await t.h.run(20_000);
  assertNotice(render(t.h.last()), '확인하고 있습니다.', '시각 뒤');
  assert.equal(t.log.seg0.length, 1, '그 시각에 새로 읽지 않는다');
});
