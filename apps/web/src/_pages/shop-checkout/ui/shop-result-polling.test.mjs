// SCR-015 결과 화면의 이어 묻기 시험: 탭을 숨겼다 돌아올 때, 끝난 결제, 10분이 지난 결제, 화면을 떠난 뒤.
// 정본: docs/frontend.md §3.6 '결제 결과 기계'(화면이 보이는 동안 접수 뒤 10분까지 확인한다).
// ShopResultLive.tsx를 esbuild로 묶어 실제 useEffect 본문과 조회 간격(model/payment)을 그대로 돌린다.
// 바꾸는 것은 경계뿐이다: React 실행기(브라우저 DOM이 없다), next/link, 서버 호출(../api/orders), 장바구니 저장소(@/entities/product/browser).
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '../../..');
const HOOK = '__shopResultPolling';

/** 대역 모듈의 원본. 값은 모두 globalThis[HOOK]에서 읽어 시험마다 새로 만든다 */
const STUBS = {
  react: `const h = () => globalThis.${HOOK}.react;
export const useState = (init) => h().useState(init);
export const useRef = (init) => h().useRef(init);
export const useEffect = (run, deps) => h().useEffect(run, deps);`,
  'react/jsx-runtime': `export const Fragment = 'fragment';
export const jsx = (type, props) => ({ type, props });
export const jsxs = jsx;`,
  'next/link': `export default 'a';`,
  '../api/orders': `const h = () => globalThis.${HOOK}.server;
export const getShopPaymentStatus = (orderId) => h().status(orderId);
export const getShopOrderDetail = (orderId) => h().detail(orderId);
export const shopProblemOf = (e) => e.problem;`,
  '@/entities/product': `export const won = (n) => n + '원';`,
  '@/entities/product/browser': `export const removeLinesFromShopCart = () => undefined;`,
};

const built = await build({
  entryPoints: [join(here, 'ShopResultLive.tsx')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  external: ['qrcode'],
  tsconfigRaw: { compilerOptions: { jsx: 'react-jsx', jsxImportSource: 'react' } },
  plugins: [
    {
      name: 'boundary-stubs',
      setup(b) {
        b.onResolve({ filter: /.*/ }, (a) => {
          if (Object.hasOwn(STUBS, a.path)) return { path: a.path, namespace: 'stub' };
          if (a.path.startsWith('@/')) return b.resolve(`./${a.path.slice(2)}`, { resolveDir: src, kind: a.kind });
          return undefined;
        });
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: STUBS[a.path], loader: 'js' }));
      },
    },
  ],
});
const { ShopResultLive } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].contents).toString('base64')}`);

const ORDER = 'order-1';
const T0 = Date.parse('2026-12-16T01:00:00.000Z');
/** 가짜 시계가 건드리지 않는 setImmediate로 밀린 Promise를 모두 흘린다 */
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

/**
 * 화면을 하나 연다. answers는 조회마다 차례로 주는 답이고 마지막 답을 되풀이한다.
 * 문자열은 결제 상태, 객체 { problem }은 서버 오류, Promise는 아직 오지 않은 답이다.
 */
async function open(t, answers, { acceptedAgoMs = 0 } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  const calls = [];
  const listeners = new Set();
  const doc = {
    visibilityState: 'visible',
    addEventListener: (type, fn) => type === 'visibilitychange' && listeners.add(fn),
    removeEventListener: (type, fn) => type === 'visibilitychange' && listeners.delete(fn),
  };
  const stored = new Map([[`peaket.shop.accept.${ORDER}`, JSON.stringify({ key: 'k-1', at: T0 - acceptedAgoMs })]]);
  const storage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) };

  // React 실행기: 상태는 자리 순서로 기억하고, 효과는 처음 한 번 돈다(orderId가 바뀌지 않는다). 상태가 바뀌면 다음 render()가 새 값으로 그린다
  const slots = [];
  const effects = [];
  let at = 0;
  let mounted = false;
  const react = {
    useState(init) {
      const i = at++;
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
      return [slots[i], (v) => (slots[i] = typeof v === 'function' ? v(slots[i]) : v)];
    },
    useRef(init) {
      const i = at++;
      slots[i] ??= { current: init };
      return slots[i];
    },
    useEffect(run) {
      if (!mounted) effects.push(run);
    },
  };
  const server = {
    async status(orderId) {
      calls.push(orderId);
      const a = await answers[Math.min(calls.length, answers.length) - 1];
      if (typeof a !== 'string') throw Object.assign(new Error('서버 오류'), a);
      return { status: a };
    },
    detail: async () => ({ orderId: ORDER, items: [] }),
  };
  const before = new Map(['document', 'sessionStorage', HOOK].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of [['document', doc], ['sessionStorage', storage], [HOOK, { react, server }]]) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });

  const render = () => {
    at = 0;
    return ShopResultLive({ orderId: ORDER });
  };
  render();
  mounted = true;
  const cleanups = effects.map((run) => run()).filter((c) => typeof c === 'function');
  const leave = () => cleanups.splice(0).forEach((c) => c());
  t.after(() => {
    leave();
    for (const [k, d] of before) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k];
  });
  await flush();

  /** 그린 나무에서 제목 글자를 찾는다(지금 어느 화면인지) */
  const titleOf = (node) => {
    if (!node || typeof node !== 'object') return undefined;
    if (Array.isArray(node)) return node.map(titleOf).find(Boolean);
    if (typeof node.type === 'function') return titleOf(node.type(node.props));
    if (node.type === 'h1') return String(node.props.children);
    return titleOf(node.props?.children);
  };
  return {
    get calls() {
      return calls.length;
    },
    title: () => titleOf(render()),
    /** 시계를 밀고 그 사이 예약된 일과 이어진 Promise를 끝낸다 */
    async pass(ms) {
      t.mock.timers.tick(ms);
      await flush();
    },
    async tab(state) {
      doc.visibilityState = state;
      for (const fn of [...listeners]) fn();
      await flush();
    },
    leave,
  };
}

test('SCR-015 결과 ⑥ 세부 1 숨은 탭에서 조회가 한 번 돈 뒤 다시 보이면 바로 이어 묻는다', async (t) => {
  const s = await open(t, ['ACCEPTED']);
  assert.equal(s.calls, 1, '열자마자 한 번');
  await s.pass(300);
  await s.tab('hidden');
  await s.pass(1_500); // 숨기기 전에 예약한 조회(0.8~1.5초)가 숨은 채 한 번 돈다
  assert.equal(s.calls, 2);
  await s.pass(60_000);
  assert.equal(s.calls, 2, '숨은 동안에는 새로 예약하지 않는다');
  await s.tab('visible');
  assert.equal(s.calls, 3, '다시 보이면 기다리지 않고 한 번');
  await s.pass(10_000); // 접수 1분 뒤의 간격은 10초
  assert.equal(s.calls, 4, '그 뒤 예약도 이어진다');
  // 두 번째로 다녀와도 같다
  await s.tab('hidden');
  await s.pass(10_000);
  assert.equal(s.calls, 5);
  await s.pass(60_000);
  await s.tab('visible');
  assert.equal(s.calls, 6);
});

test('SCR-015 결과 ⑥ 세부 2 예약이 남았거나 답을 기다리는 중이면 다시 보여도 겹쳐 묻지 않는다', async (t) => {
  let answer;
  const late = new Promise((resolve) => (answer = resolve));
  const s = await open(t, ['ACCEPTED', late, 'ACCEPTED']);
  await s.pass(100);
  await s.tab('hidden');
  await s.tab('visible');
  assert.equal(s.calls, 1, '예약한 조회가 남아 있다');
  await s.pass(1_500);
  assert.equal(s.calls, 2, '예약한 조회가 돌고 답을 기다린다');
  await s.tab('hidden');
  await s.tab('visible');
  assert.equal(s.calls, 2, '답을 기다리는 중이다');
  answer('ACCEPTED');
  await flush();
  assert.equal(s.calls, 2);
  await s.pass(1_500);
  assert.equal(s.calls, 3, '답이 온 뒤 다음 예약이 이어진다');
});

const FINISHED = [
  ['PAID', '주문 완료'],
  ['AWAITING_DEPOSIT', '입금하면 주문이 확정됩니다'],
  ['FAILED', '결제하지 못했습니다'],
  [{ problem: { status: 404 } }, '주문을 찾지 못했습니다'],
  [{ problem: { status: 409, type: 'payment-not-accepted' } }, '결제가 끝나지 않았습니다'],
  [{ problem: { status: 409, type: 'order-expired' } }, '주문 시간이 끝났습니다'],
];
for (const [answer, title] of FINISHED) {
  test(`SCR-015 결과 ⑦ 끝난 결제(${title})는 다시 보여도 묻지 않는다`, async (t) => {
    const s = await open(t, [answer]);
    assert.equal(s.title(), title);
    assert.equal(s.calls, 1);
    await s.tab('hidden');
    await s.tab('visible');
    await s.pass(60_000);
    assert.equal(s.calls, 1);
  });
  test(`SCR-015 결과 ⑦ 숨은 탭에서 끝난 결제(${title})는 다시 보여도 묻지 않는다`, async (t) => {
    const s = await open(t, ['ACCEPTED', answer]);
    await s.tab('hidden');
    await s.pass(1_500);
    assert.equal(s.calls, 2);
    assert.equal(s.title(), title);
    await s.tab('visible');
    await s.pass(60_000);
    assert.equal(s.calls, 2);
  });
}

test('SCR-015 결과 ⑥ 세부 3 접수 10분이 되기 1밀리초 전에 다시 보이면 이어 묻는다', async (t) => {
  const s = await open(t, ['ACCEPTED'], { acceptedAgoMs: 9 * 60_000 });
  await s.tab('hidden');
  await s.pass(10_000);
  assert.equal(s.calls, 2);
  await s.pass(49_999);
  await s.tab('visible');
  assert.equal(s.calls, 3);
});

test('SCR-015 결과 ⑦ 숨은 동안 접수 10분이 된 결제는 다시 보여도 묻지 않는다', async (t) => {
  const s = await open(t, ['ACCEPTED'], { acceptedAgoMs: 9 * 60_000 });
  await s.tab('hidden');
  await s.pass(10_000);
  assert.equal(s.calls, 2);
  await s.pass(50_000);
  await s.tab('visible');
  await s.pass(60_000);
  assert.equal(s.calls, 2);
});

test('SCR-015 결과 ⑦ 접수 10분이 지나 연 결제는 한 번만 묻고 다시 보여도 묻지 않는다', async (t) => {
  const s = await open(t, ['ACCEPTED'], { acceptedAgoMs: 10 * 60_000 });
  assert.equal(s.calls, 1);
  await s.tab('hidden');
  await s.tab('visible');
  await s.pass(60_000);
  assert.equal(s.calls, 1);
});

test('SCR-015 결과 ⑧ 화면을 떠나면 예약도 다시 보임도 늦은 답도 더 묻지 않는다', async (t) => {
  let answer;
  const late = new Promise((resolve) => (answer = resolve));
  const s = await open(t, ['ACCEPTED', late, 'ACCEPTED']);
  await s.pass(1_500);
  assert.equal(s.calls, 2);
  s.leave();
  answer('ACCEPTED');
  await flush();
  await s.tab('hidden');
  await s.tab('visible');
  await s.pass(60_000);
  assert.equal(s.calls, 2);
});

test('SCR-015 결과 ⑧ 숨은 탭에서 멈춘 채 화면을 떠나면 다시 보여도 묻지 않는다', async (t) => {
  const s = await open(t, ['ACCEPTED']);
  await s.tab('hidden');
  await s.pass(1_500);
  assert.equal(s.calls, 2);
  s.leave();
  await s.tab('visible');
  await s.pass(60_000);
  assert.equal(s.calls, 2);
});
