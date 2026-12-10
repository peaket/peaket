// R-T31 ⑬ ②③ 결제 화면(SCR-011)의 부정 예매 양도 잠금 안내(F-05-11-t1, GAT-050 T1).
// 정본: docs/features/transfer-refund.md §11 R-T31 ⑬, d5 §5.11 '부정 예매 조사로 양도가 잠기는 회차', openapi FraudAppealView·GET /v1/fraud-appeal-requests.
// 안내는 이 계정에 이 회차의 PAYER 소명 요청이 있고 lockActive가 참일 때만 보이고, 결제 버튼은 그대로다(ADR-0173 결정 3).
// 미리 보기(CheckoutPreview)에만 있던 안내를 실제 화면(CheckoutLive)이 싣는지는 화면 소스를 읽어 본다(checkout-seller-notice.test.mjs와 같은 꼴).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
// 새 모듈은 동적 불러오기로 읽는다: 모듈이 없으면 각 시험이 '함수가 있다'는 단언에서 떨어진다(scanner scan-flow.test.ts와 같은 꼴)
const loaded = await import('./fraud-lock.ts').catch(() => ({}));
const checkoutFraudLockFrom = (...a) => (assert.equal(typeof loaded.checkoutFraudLockFrom, 'function', 'fraud-lock.ts의 checkoutFraudLockFrom이 없다'), loaded.checkoutFraudLockFrom(...a));
const loadCheckoutFraudLock = (...a) => (assert.equal(typeof loaded.loadCheckoutFraudLock, 'function', 'fraud-lock.ts의 loadCheckoutFraudLock이 없다'), loaded.loadCheckoutFraudLock(...a));
// 잠금 안내 문구는 결제 첫 화면에서 entities/appeal을 빼기 위해 결제 로컬 모듈로 옮겼다(CIFIX-WB ②·F-05-11)
const checkoutLockWarning = (...a) => (assert.equal(typeof loaded.checkoutLockWarning, 'function', 'fraud-lock.ts의 checkoutLockWarning이 없다'), loaded.checkoutLockWarning(...a));
/** 주석(블록·JSX·줄 주석)을 지운 화면 소스. 주석 안의 호출로 소스 단언이 통과하지 않게 한다(시험 리뷰 TR-01) */
const live = readFileSync(new URL('../ui/CheckoutLive.tsx', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

/** `name={` 다음의 균형 맞은 중괄호 안 글(JSX 속성 값) */
function attrBody(src, name) {
  const at = src.search(new RegExp(`\\b${name}=\\{`));
  if (at < 0) return undefined;
  let depth = 0;
  const start = src.indexOf('{', at);
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start + 1, i);
  }
  return undefined;
}

const EVENT = 'e7a1c0de-0000-7000-8000-000000000311';
const OTHER_EVENT = 'e7a1c0de-0000-7000-8000-000000000312';
const EXPIRES = '2026-12-19T01:00:00.000Z';

const appeal = (over) => ({ caseId: 'c0ffee00-0000-7000-8000-000000000001', eventId: EVENT, party: 'PAYER', lockActive: true, lockExpiresAt: EXPIRES, status: 'OPEN', ...over });

/** 부른 주소를 적고 정해 둔 응답을 주는 fetch 대역(브라우저 fetch와 같은 (input, init) → Response 모양) */
function fetchOf(respond) {
  const calls = [];
  const impl = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, method: init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET') });
    return respond(url);
  };
  return { impl, calls };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('R-T31 ⑬ ② 같은 회차·PAYER·lockActive 참 항목이 있을 때만 결제 전 잠금 안내를 고르고, 문구는 d5 그대로다', () => {
  assert.equal(checkoutFraudLockFrom(undefined, EVENT), undefined);
  assert.equal(checkoutFraudLockFrom({ items: [] }, EVENT), undefined);
  // 받은 사람 항목·다른 회차·잠금 풀린 항목으로는 안내하지 않는다
  const noise = [
    appeal({ party: 'HOLDER', caseId: 'c0ffee00-0000-7000-8000-000000000002', lockExpiresAt: '2026-12-20T00:00:00.000Z' }),
    appeal({ eventId: OTHER_EVENT, caseId: 'c0ffee00-0000-7000-8000-000000000003', lockExpiresAt: '2026-12-21T00:00:00.000Z' }),
    appeal({ lockActive: false, caseId: 'c0ffee00-0000-7000-8000-000000000004', lockExpiresAt: '2026-12-22T00:00:00.000Z' }),
  ];
  assert.equal(checkoutFraudLockFrom({ items: noise, nextCursor: null }, EVENT), undefined);
  // 맞는 항목이 섞여 있으면 그 항목의 잠금 기한을 고른다(여럿이면 첫 항목)
  const hit = { items: [...noise, appeal({}), appeal({ caseId: 'c0ffee00-0000-7000-8000-000000000005', lockExpiresAt: '2026-12-23T00:00:00.000Z' })], nextCursor: null };
  assert.deepEqual(checkoutFraudLockFrom(hit, EVENT), { lockExpiresAt: EXPIRES });
  // 회차마다 그 회차 항목을 고른다(noise의 다른 회차 PAYER·lockActive 항목)
  assert.deepEqual(checkoutFraudLockFrom(hit, OTHER_EVENT), { lockExpiresAt: '2026-12-21T00:00:00.000Z' });
  // 안내 글은 d5 §5.11 warning 상자 문장 그대로(날짜 자리만 바뀐다)
  assert.equal(
    checkoutLockWarning('12월 19일 10:00'),
    '이 회차 표는 부정 예매 조사가 끝날 때까지(늦어도 12월 19일 10:00) 양도가 잠깁니다. 입장과 직접 취소(취소 수수료 기준대로)는 그대로 할 수 있습니다',
  );
});

test('R-T31 ⑬ ③ 실제 결제 화면 적재가 /v1/fraud-appeal-requests를 불러 안내를 싣고, 실패하면 안내 없이 결제를 막지 않는다', async () => {
  // 적재: 소명 요청 목록을 GET으로 부르고 이 회차 PAYER 잠금을 고른다
  const ok = fetchOf(() => json({ items: [appeal({ party: 'HOLDER', lockExpiresAt: '2026-12-20T00:00:00.000Z' }), appeal({})], nextCursor: null }));
  assert.deepEqual(await loadCheckoutFraudLock(ok.impl, EVENT), { lockExpiresAt: EXPIRES });
  assert.equal(ok.calls.length, 1);
  assert.match(new URL(ok.calls[0].url, 'https://www.peaket.example').pathname, /^\/v1\/fraud-appeal-requests$/);
  assert.equal(ok.calls[0].method.toUpperCase(), 'GET');

  const none = fetchOf(() => json({ items: [appeal({ eventId: OTHER_EVENT })], nextCursor: null }));
  assert.equal(await loadCheckoutFraudLock(none.impl, EVENT), undefined);

  // 실패(401·500·네트워크 오류·깨진 본문)는 안내 없이 끝난다. 거부하지 않으므로 결제 적재를 멈추지 않는다
  const failures = [
    () => json({ type: 'https://peaket.example/problems/unauthorized', status: 401 }, 401),
    () => json({ type: 'https://peaket.example/problems/internal', status: 500 }, 500),
    () => {
      throw new TypeError('Failed to fetch');
    },
    () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }),
  ];
  for (const respond of failures) {
    const f = fetchOf(respond);
    assert.equal(await loadCheckoutFraudLock(f.impl, EVENT), undefined);
    assert.equal(f.calls.length, 1);
  }

  // 실제 화면(CheckoutLive)이 적재 → 안내 글 → 그리기로 이어 쓴다(미리 보기에만 있던 안내, 계획 F-05-11-t1 §2, 시험 리뷰 TR-01)
  assert.match(live, /import\s*\{[^}]*\bloadCheckoutFraudLock\b[^}]*\}\s*from\s*'\.\.\/model\/fraud-lock'/);
  // (a) 이 화면의 회차 ID(eventId)를 넘겨 부른다
  assert.match(live, /\bloadCheckoutFraudLock\([^;]*?\beventId\b/, 'loadCheckoutFraudLock에 이 화면의 eventId를 넘긴다');
  // (b) 적재 결과의 잠금 기한으로 d5 안내 글을 만들고, 그 글을 CheckoutForm의 lockNote 자리(미리 보기와 같은 자리·상자)에 그린다
  assert.match(live, /\bcheckoutLockWarning\([^;]*?lockExpiresAt/, 'checkoutLockWarning에 적재 결과의 lockExpiresAt이 들어간다');
  const lockNote = attrBody(live, 'lockNote');
  assert.notEqual(lockNote, undefined, 'CheckoutLive가 CheckoutForm에 lockNote를 넘긴다');
  const warningVar = /(?:const|let)\s+(\w+)\s*=[^;]*?\bcheckoutLockWarning\(/.exec(live)?.[1];
  const drawn = /\bcheckoutLockWarning\(/.test(lockNote) || (warningVar !== undefined && new RegExp(`\\{\\s*${warningVar}\\s*\\}`).test(lockNote));
  assert.ok(drawn, 'lockNote 안에서 checkoutLockWarning 결과(직접 또는 그 값을 담은 변수)를 JSX로 그린다');
  assert.match(lockNote, /role="note"/, '미리 보기와 같은 안내 상자(role="note")로 그린다');
  // (c) 적재 상태·실패가 결제 버튼을 막지 않는다: 버튼 막힘(busy·disabled·aria-disabled) 조건에 잠금 적재 값이 들어가지 않는다
  const gates = [...live.matchAll(/(?:\bbusy\s*:|\b(?:aria-)?disabled\s*=\s*\{)[^\n]*/g)].map((m) => m[0]);
  assert.ok(gates.length > 0, '결제 버튼 막힘 조건을 찾지 못했다');
  for (const g of gates) assert.doesNotMatch(g, /fraud|lock/i, `결제 막힘 조건에 잠금 적재가 들어갔다: ${g}`);
  // (d) 결제 첫 화면에서 entities/appeal을 완전히 뺀다(잠금 문구는 ../model/fraud-lock, CIFIX-WB ②)
  assert.doesNotMatch(live, /@\/entities\/appeal/, 'CheckoutLive가 아직 @/entities/appeal을 가져온다');
});
