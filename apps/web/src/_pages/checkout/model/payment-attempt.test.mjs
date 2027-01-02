// 결제 시도·결제창의 값 시험(SCR-011, docs/frontend.md §5.3, ADR-0253·0255, BUILD_ORDER HOT-358).
// 실행: pnpm --filter @peaket/web test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { register } from 'node:module';
import { attemptOf, attemptOutcome, nextAttemptKey, readAttemptKey, tossMethodAllowed } from '../../../entities/payment-attempt/index.ts';
import { orderOutcome } from './order.ts';

// .ts 안의 상대 경로 가져오기를 node --test가 풀게 하는 해석기를 먼저 등록한다. 창 모듈은 그 뒤에 동적으로 읽는다.
register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { tossWindow } = await import('../../../entities/payment/windows/toss.ts');
const { portoneWindow } = await import('../../../entities/payment/windows/portone.ts');
const { simulatorWindow } = await import('../../../entities/payment/windows/simulator.ts');

test('HOT-358 결제 시도 실패 대응: 503 new-payment-paused는 멈춤, 그 밖의 503은 다시 시도', () => {
  assert.deepEqual(attemptOutcome({ status: 503, type: 'new-payment-paused', extensions: { holdRemainingSeconds: 180 }, retryAfterSeconds: 5 }), { kind: 'pay-paused', holdRemainingSeconds: 180, retryAfterSeconds: 5 });
  assert.deepEqual(attemptOutcome({ status: 503, type: 'pg-unavailable' }), { kind: 'unavailable' });
  assert.equal(attemptOutcome({ status: 503 }).kind, 'unavailable');
});

test('HOT-358 모르는 코드는 성공이나 확정 실패로 단정하지 않고 다시 시도다', () => {
  assert.equal(attemptOutcome({ status: 500 }).kind, 'retry');
  assert.equal(attemptOutcome({}).kind, 'retry');
  assert.equal(attemptOutcome({ status: 409, type: 'unknown-409' }).kind, 'retry');
});

test('HOT-358 409·401·404 뜻이 서버와 같다', () => {
  assert.equal(attemptOutcome({ status: 409, type: 'payment-already-accepted' }).kind, 'already-accepted');
  assert.equal(attemptOutcome({ status: 409, type: 'order-expired' }).kind, 'order-expired');
  assert.equal(attemptOutcome({ status: 409, type: 'payment-attempts-exceeded' }).kind, 'exceeded');
  assert.equal(attemptOutcome({ status: 401, type: 'about:blank' }).kind, 'refresh');
  assert.equal(attemptOutcome({ status: 401, type: 'purchase-session-ended' }).kind, 'ended');
  assert.equal(attemptOutcome({ status: 404 }).kind, 'hold-gone');
  assert.equal(attemptOutcome({ status: 423 }).kind, 'sale-paused');
});

test('P-T25 H1 창을 열기 전 같은 수단은 같은 키, 창을 열었거나 수단이 바뀌면 새 키', () => {
  let n = 0;
  const make = () => `k${(n += 1)}`;
  const a = nextAttemptKey(null, '', make);
  assert.equal(nextAttemptKey(a, '', make).key, a.key);
  assert.notEqual(nextAttemptKey(a, 'CARD', make).key, a.key);
  assert.notEqual(nextAttemptKey({ ...a, opened: true }, '', make).key, a.key);
  assert.deepEqual(readAttemptKey(JSON.stringify(a)), a);
  assert.equal(readAttemptKey('{"key":1}'), null);
  assert.equal(readAttemptKey('망가짐'), null);
});

test('HOT-358 응답 모양이 틀리면 쓰지 않는다', () => {
  assert.equal(attemptOf({ attemptId: 'a', pg: 'OTHER', checkout: {} }), null);
  assert.equal(attemptOf(null), null);
  assert.equal(attemptOf({ attemptId: 'a', pg: 'SIMULATOR' }), null);
  assert.ok(attemptOf({ attemptId: 'a', pg: 'SIMULATOR', checkout: {} }));
});

test('HOT-358 ADR-0255 409 hold-already-ordered에 orderId가 있으면 주문을 잇고 없으면 다른 곳 진행 안내다', () => {
  assert.deepEqual(orderOutcome({ status: 409, type: 'hold-already-ordered', extensions: { orderId: 'o1' } }), { kind: 'other-tab', orderId: 'o1' });
  assert.deepEqual(orderOutcome({ status: 409, type: 'hold-already-ordered' }), { kind: 'other-tab' });
});

test('P-T25 시도 시작 401은 재발급(문제 이름 없음·http-)이거나 끝남이고, 403은 끝남이며, 3회 넘음은 exceeded다', () => {
  assert.equal(attemptOutcome({ status: 401 }).kind, 'refresh');
  assert.equal(attemptOutcome({ status: 401, type: 'about:blank' }).kind, 'refresh');
  assert.equal(attemptOutcome({ status: 401, type: 'http-token-expired' }).kind, 'refresh');
  assert.equal(attemptOutcome({ status: 401, type: 'purchase-session-ended' }).kind, 'ended');
  assert.equal(attemptOutcome({ status: 403, type: 'forbidden' }).kind, 'ended');
  assert.equal(attemptOutcome({ status: 409, type: 'payment-attempts-exceeded' }).kind, 'exceeded');
});

test('P-T9 PRF-190 토스 위젯에서 허용되지 않은 수단은 막고 모르는 값도 막는다', () => {
  assert.equal(tossMethodAllowed('VIRTUAL_ACCOUNT', ['CARD']), false);
  assert.equal(tossMethodAllowed('CARD', ['CARD']), true);
  assert.equal(tossMethodAllowed('NEW_METHOD', ['CARD']), false);
  // L2: 허용 목록이 없으면 막는다
  assert.equal(tossMethodAllowed('CARD', undefined), false);
});

// 서버가 준 결제 시도의 최소 모양. 토스 창이 위젯을 그리는 데 필요한 값만 둔다.
const tossAttempt = { attemptId: 'a1', pg: 'TOSS', allowedPayMethods: ['CARD'], checkout: { clientKey: 'test_gck_docs', customerKey: 'c', orderId: 'order-1', orderName: 'n', amount: 1000, successUrl: 'https://w/s', failUrl: 'https://w/f' } };
const tossLegacyAttempt = { ...tossAttempt, allowedPayMethods: ['CARD', 'EASY_PAY', 'TRANSFER', 'VIRTUAL_ACCOUNT', 'MOBILE'], checkout: { ...tossAttempt.checkout, clientKey: 'test_ck_docs' } };

// 토스 SDK 대역. 결제 요청 횟수를 세고, 고른 결제 수단(method)을 그대로 돌려준다.
function fakeToss(method = 'CARD') {
  const calls = { requested: 0 };
  const widgets = {
    setAmount: async () => {},
    renderPaymentMethods: async () => ({ getSelectedPaymentMethod: async () => ({ method }) }),
    renderAgreement: async () => ({}),
    requestPayment: async () => {
      calls.requested += 1;
    },
  };
  return { sdk: { widgets: () => widgets }, calls };
}

function fakeTossPayment() {
  const calls = { requests: [] };
  const payment = {
    requestPayment: async (p) => {
      calls.requests.push(p);
    },
  };
  return { sdk: { payment: () => payment }, calls };
}

test('HOT-358 토스 창: 위젯을 그린 뒤 허용된 수단이면 결제를 요청한다', async () => {
  const { sdk, calls } = fakeToss('CARD');
  const w = tossWindow(tossAttempt, async () => sdk);
  await w.mount({ methods: '#m', agreement: '#a' });
  await w.pay({});
  assert.equal(calls.requested, 1);
});

test('토스 API 개별 키(test_ck)·결제창: payment().requestPayment에 V2 통합 서명 값을 넘긴다', async () => {
  const { sdk, calls } = fakeTossPayment();
  const w = tossWindow(tossLegacyAttempt, async () => sdk);
  await w.mount({ methods: '#m', agreement: '#a' });
  assert.equal(calls.requests.length, 0, '결제창 키는 위젯을 그리지 않는다');
  await w.pay({ payMethod: 'TRANSFER' });
  assert.equal(calls.requests.length, 1);
  assert.deepEqual(calls.requests[0], {
    method: 'TRANSFER',
    amount: { currency: 'KRW', value: 1000 },
    orderId: 'order-1',
    orderName: 'n',
    successUrl: 'https://w/s',
    failUrl: 'https://w/f',
  });
  await w.pay({ payMethod: 'MOBILE' });
  await w.pay({ payMethod: 'EASY_PAY' });
  assert.deepEqual([calls.requests[1].method, calls.requests[2].method], ['MOBILE_PHONE', 'CARD']);
});

test('토스 API 개별 키: 서버 허용 목록 밖 수단이면 결제창을 열지 않는다', async () => {
  const { sdk, calls } = fakeTossPayment();
  const w = tossWindow(tossLegacyAttempt, async () => sdk);
  await w.mount({ methods: '#m', agreement: '#a' });
  await w.pay({ payMethod: undefined });
  assert.equal(calls.requests[0].method, 'CARD', '수단을 고르지 않았으면 허용 목록 첫 값을 쓴다');
  const narrow = tossWindow({ ...tossLegacyAttempt, allowedPayMethods: ['CARD'] }, async () => sdk);
  await narrow.mount({ methods: '#m', agreement: '#a' });
  await assert.rejects(() => narrow.pay({ payMethod: 'TRANSFER' }), (e) => e.reason === 'method-not-allowed');
  assert.equal(calls.requests.length, 1);
});

test('토스 결제창 취소 코드는 cancelled로, 모르는 오류는 failed로 읽는다', async () => {
  for (const [code, reason] of [[ 'USER_CANCEL', 'cancelled' ], [ 'PAY_PROCESS_CANCELED', 'cancelled' ], [ 'UNKNOWN', 'failed' ]]) {
    const sdk = { payment: () => ({ requestPayment: async () => Promise.reject({ code }) }) };
    const w = tossWindow(tossLegacyAttempt, async () => sdk);
    await w.mount({ methods: '#m', agreement: '#a' });
    await assert.rejects(() => w.pay({ payMethod: 'CARD' }), (e) => e.reason === reason);
  }
});

test('L3 토스 창: 정본에 없는 구매자 이름을 결제사에 넘기지 않는다', async () => {
  const seen = [];
  const { sdk } = fakeToss('CARD');
  const widgets = sdk.widgets();
  widgets.requestPayment = async (p) => {
    seen.push(p);
  };
  const w = tossWindow(tossAttempt, async () => sdk);
  await w.mount({ methods: '#m', agreement: '#a' });
  await w.pay({ buyerName: '김피켓' });
  assert.equal('customerName' in seen[0], false);
  // 결제창(API 개별 키)에도 구매자 이름을 넘기지 않는다
  const legacy = { requests: [] };
  const legacySdk = { payment: () => ({ requestPayment: async (p) => { legacy.requests.push(p); } }) };
  const lw = tossWindow(tossLegacyAttempt, async () => legacySdk);
  await lw.mount({ methods: '#m', agreement: '#a' });
  await lw.pay({ payMethod: 'CARD', buyerName: '김피켓' });
  assert.equal('customerName' in legacy.requests[0], false);
});

test('L13 포트원: 취소 코드만 취소이고 모르는 코드는 실패다. 스크립트 오류는 창을 열지 못한 것이다', async () => {
  const attempt = { attemptId: 'a1', pg: 'PORTONE', allowedPayMethods: ['CARD'], checkout: { storeId: 's', channelKey: 'c', paymentId: 'pay-o', orderName: 'n', totalAmount: 100, currency: 'KRW', redirectUrl: 'https://w/r' } };
  const of = (code) => portoneWindow(attempt, async () => ({ code }));
  await assert.rejects(() => of('PAY_PROCESS_CANCELED').pay({}), (e) => e.reason === 'cancelled');
  await assert.rejects(() => of('PAY_PROCESS_ABORTED').pay({}), (e) => e.reason === 'cancelled');
  await assert.rejects(() => of('FAILURE_TYPE_SYSTEM').pay({}), (e) => e.reason === 'failed');
  await assert.rejects(() => of('NEW_CODE').pay({}), (e) => e.reason === 'failed');
  const threw = portoneWindow(attempt, async () => {
    throw new Error('script');
  });
  await assert.rejects(() => threw.pay({}), (e) => e.reason === 'not-opened');
});

test('P-T9 HOT-358 토스 창: 고를 수 없는 수단을 고르면 결제를 요청하지 않는다', async () => {
  const { sdk, calls } = fakeToss('VIRTUAL_ACCOUNT');
  const w = tossWindow(tossAttempt, async () => sdk);
  await w.mount({ methods: '#m', agreement: '#a' });
  await assert.rejects(() => w.pay({}), (e) => e.reason === 'method-not-allowed');
  assert.equal(calls.requested, 0);
});

test('HOT-358 포트원 창: forceRedirect로 페이지 이동을 요청하고 돌아온 실패를 알린다', async () => {
  const attempt = { attemptId: 'a1', pg: 'PORTONE', allowedPayMethods: ['CARD', 'TRANSFER'], checkout: { storeId: 's', channelKey: 'c', paymentId: 'pay-o', orderName: 'n', totalAmount: 100, currency: 'KRW', redirectUrl: 'https://w/r' } };
  const seen = [];
  const w = portoneWindow(attempt, async (p) => {
    seen.push(p);
    return undefined;
  });
  await w.pay({ payMethod: 'TRANSFER' });
  assert.equal(seen[0].forceRedirect, true);
  assert.equal(seen[0].payMethod, 'TRANSFER');
  const failed = portoneWindow(attempt, async () => ({ code: 'FAILURE_TYPE_PG' }));
  await assert.rejects(() => failed.pay({}), (e) => e.reason === 'failed');
});

test('HOT-358 데모 창: 서버 경로로 인증하고 복귀 주소로 넘긴다. 비밀 키는 브라우저에 없다', async () => {
  const attempt = { attemptId: 'a1', pg: 'SIMULATOR', checkout: { clientKey: 'k', customerKey: 'c', orderId: 'order-1', orderName: 'n', amount: 1000, successUrl: 'https://w/booking/e/checkout/return?order=o&pg=SIMULATOR', failUrl: 'https://w/f' } };
  const urls = [];
  const bodies = [];
  const w = simulatorWindow(attempt, (u) => urls.push(u), async (u, init) => {
    bodies.push({ u, init });
    return new Response(JSON.stringify({ paymentKey: 'tsim_x' }), { status: 200 });
  });
  await w.pay({ payMethod: 'VIRTUAL_ACCOUNT' });
  assert.equal(bodies[0].u, '/demo/pg-simulator/authenticate');
  assert.equal(JSON.parse(bodies[0].init.body).payMethod, 'VIRTUAL_ACCOUNT');
  assert.ok(!JSON.stringify(bodies[0]).includes('sim_sk'));
  const u = new URL(urls[0]);
  assert.equal(u.searchParams.get('paymentKey'), 'tsim_x');
  assert.equal(u.searchParams.get('amount'), '1000');
  assert.equal(u.searchParams.get('pg'), 'SIMULATOR');
});
