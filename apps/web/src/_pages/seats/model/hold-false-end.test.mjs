// 살아 있는 예매 세션을 끝난 것으로 처리하지 않는다: 판매 정책 거절(403 sale-policy-denied)과 토큰 갱신의 일시 장애
// (docs/frontend.md §3.6·§4.1 '401', 계획 docs/review/plans/FIX-hold-false-end-2026-12-22.md HE-01~07). 실행부를 가짜 서버로 돌린다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { ApiError } = await import('@peaket/api-client');
const { createBooking } = await import('./booking-runtime.ts');

const DATE = 'Mon, 09 Nov 2026 12:00:00 GMT';
const NOW = Date.parse(DATE);
const EXPIRES_AT = '2026-11-09T12:07:00.000Z';
const PRICE = { A1: 110_000, A2: 99_000, A3: 88_000 };
const sorted = (ids) => [...new Set(ids)].sort();
/** 서버가 답하는 홀드(openapi Hold) */
const holdOf = (ids, holdId = 'h1') => ({
  holdId,
  seatIds: ids,
  expiresAt: EXPIRES_AT,
  extendable: true,
  seats: ids.map((seatId) => ({ seatId, label: `${seatId}석`, tierId: 'R', price: PRICE[seatId] })),
  totalAmount: ids.reduce((sum, id) => sum + PRICE[id], 0),
});

// ---- 오류 답. 이름은 openapi createEventHold·updateHoldSeats의 것이다 ----
const problem = (status, type, extensions = {}, retryAfter = null) => new ApiError(status, { status, type, ...extensions }, retryAfter, DATE);
const denied = (extensions) => problem(403, 'sale-policy-denied', extensions);
const down = () => problem(503, 'seat-store-unavailable', {}, '2');
/** 이름 없는 401: 팬 쿠키가 만료됐다. 토큰을 한 번 갱신하고 다시 보낸다 */
const expiredCookie = () => problem(401, 'about:blank');

const ERROR = { kind: 'error' };
/** 거절 답의 확장 칸 → 화면 안내. 모르는 값은 안내에 싣지 않는다 */
const DENIALS = [
  [{ reason: 'PRESALE_ONLY' }, { kind: 'sale-policy', reason: 'PRESALE_ONLY' }],
  [{ reason: 'GRADE_NOT_ON_SALE' }, { kind: 'sale-policy', reason: 'GRADE_NOT_ON_SALE' }],
  [{}, { kind: 'sale-policy' }],
  [{ reason: null }, { kind: 'sale-policy' }],
  [{ reason: 'NEW_RULE' }, { kind: 'sale-policy' }],
  [{ reason: 'toString' }, { kind: 'sale-policy' }],
];

/** 가짜 서버가 받아 주는 요청 수. 넘으면 404로 끝내, 고리가 끝나지 않는 실행부도 멈추지 않고 요청 단언으로 실패한다 */
const CALL_CAP = 12;
const textOf = ({ op, params, body }) => {
  if (op === 'createEventHold') return `POST ${body.auto ? 'auto' : body.seatIds}`;
  if (op !== 'updateHoldSeats') return `${op} ${params.holdId}`;
  return ['PATCH', params.holdId, body.add && `+${body.add}`, body.remove && `-${body.remove}`].filter(Boolean).join(' ');
};

/** 화면 하나: 실행부와 가짜 서버. errors는 요청이 온 차례대로 던지는 오류이고, 다 쓰면 서버가 제대로 답한다. refresh는 토큰 갱신의 결과다 */
function openScreen({ errors = [], refresh = 'ok', firstAnswer } = {}) {
  const h = { errors: [...errors], refresh, refreshes: 0, log: [], from: 0, saved: null, released: [], refreshed: [], lit: new Set() };
  let server = null;
  let made = 0;
  const light = (id, on) => (on ? h.lit.add(id) : h.lit.delete(id));
  const answer = ({ op, body }) => {
    if (op === 'createEventHold') server = holdOf(body.auto ? ['A1', 'A2'] : body.seatIds, `h${(made += 1)}`);
    if (op === 'updateHoldSeats') {
      const kept = server.seatIds.filter((id) => !(body.remove ?? []).includes(id));
      server = { ...holdOf(sorted([...kept, ...(body.add ?? [])]), server.holdId), extendable: server.extendable };
    }
    if (op === 'createHoldExtension') server = { ...server, extendable: false };
    return server;
  };
  h.b = createBooking({
    eventId: 'e1',
    session: { clientPublicKey: 'k', end: async () => {} },
    client: {
      async send(op, o = {}) {
        const call = { op: op.operationId, params: o.params, body: structuredClone(o.body), key: o.idempotencyKey };
        h.log.push(call);
        if (h.log.length > CALL_CAP) throw problem(404, 'hold-not-found');
        if (h.log.length === 1) await firstAnswer;
        const error = h.errors.shift();
        if (error) throw error;
        return { data: structuredClone(answer(call)), headers: new Headers({ date: DATE }) };
      },
    },
    toggleOnMap: (i) => light(`A${i}`, !h.lit.has(`A${i}`)),
    setMineOnMap: (ids, on) => ids.forEach((id) => light(id, on)),
    markReleasedOnMap: (seats) => h.released.push(...seats.map((x) => x.seatId)),
    refreshSeatsOnMap: (ids) => h.refreshed.push([...ids]),
    refreshToken: async () => {
      h.refreshes += 1;
      return h.refresh;
    },
    limit: 4,
    saveHold: (hold) => void (h.saved = hold),
    clearHold: () => void (h.saved = null),
    savedHoldId: () => undefined,
    now: () => 1000,
    wall: () => NOW,
    sleep: async () => {},
    random: () => 0,
    admissionToken: 'tok',
  });
  return h;
}

/** 시험의 좌석 A1~A3은 지도 번호가 1~3이다 */
const press = (h, id) => h.b.pick({ seatId: id, label: id, tier: 'R' }, Number(id.slice(1)));
/** 여기부터 요청을 새로 센다 */
const mark = (h) => void (h.from = h.log.length);
const calls = (h) => h.log.slice(h.from).map(textOf);

/** 사람이 보는 화면과 저장값, 지도에 알린 것(구역 다시 받기·방금 놓은 좌석) */
function screen(h) {
  const { value, context } = h.b.actor.getSnapshot();
  const idsOf = (list) => sorted(list.map((x) => x.seatId));
  return { state: value, picks: idsOf(context.picks), confirmed: idsOf(context.heldPicks), held: h.b.held(), saved: h.saved, lit: sorted(h.lit), notice: context.notice, refreshed: h.refreshed, released: h.released };
}
const LEFT_MS = 7 * 60_000;
const heldOf = (hold) => ({ ...hold, deadlineMono: 1000 + LEFT_MS, deadlineWall: NOW + LEFT_MS });
const holding = (ids, notice = null, released = []) => ({ state: 'held', picks: ids, confirmed: ids, held: heldOf(holdOf(ids)), saved: holdOf(ids), lit: ids, notice, refreshed: [], released });
const nothing = (notice) => ({ state: 'selecting', picks: [], confirmed: [], held: null, saved: null, lit: [], notice, refreshed: [], released: [] });

/** 세 가지 바꾸기. before는 잡아 둔 좌석이다. 모두 마지막에 A2를 누른다. again은 되돌린 뒤 A2를 다시 눌렀을 때의 요청, againAfter는 그 뒤 좌석이다 */
const ADD = { name: '더하기', before: ['A1'], call: 'PATCH h1 +A2', again: 'PATCH h1 +A2', againAfter: ['A1', 'A2'], gone: [] };
const REMOVE = { name: '빼기', before: ['A1', 'A2'], call: 'PATCH h1 -A2', again: 'PATCH h1 -A2', againAfter: ['A1'], gone: ['A2'] };
/** 첫 홀드의 답을 기다리는 사이 A1을 빼고 A2를 골라, 더하기와 빼기를 PATCH 하나에 싣는다 */
const SWAP = { name: '맞바꾸기', before: ['A1'], call: 'PATCH h1 +A2 -A1', again: 'PATCH h1 +A2', againAfter: ['A1', 'A2'], gone: [] };

/** 바꾸기를 하고 끝날 때까지 기다린다. errors는 PATCH부터 차례대로 쓴다 */
async function change(kind, errors, refresh) {
  if (kind === SWAP) {
    const { promise, resolve } = Promise.withResolvers();
    const h = openScreen({ refresh, errors: [null, ...errors], firstAnswer: promise });
    const pressed = [press(h, 'A1'), press(h, 'A1'), press(h, 'A2')];
    mark(h);
    resolve();
    await Promise.all(pressed);
    return h;
  }
  const h = openScreen({ refresh });
  for (const id of kind.before) await press(h, id);
  assert.deepEqual(screen(h), holding(kind.before));
  h.errors.push(...errors);
  mark(h);
  await press(h, 'A2');
  return h;
}
/** 되돌린 화면에서 A3을 누르면 제 차이만 보내 잡는다 */
async function assertAddsOnlyA3(h, name) {
  mark(h);
  await press(h, 'A3');
  assert.deepEqual(calls(h), ['PATCH h1 +A3'], name);
  assert.deepEqual(screen(h), holding(['A1', 'A3']), name);
}

test('SCR-010 HE-01 ① 바꾸기가 판매 정책으로 거절되면 홀드를 그대로 두고 확정 좌석으로 되돌려 까닭을 알리며, 다음 동작은 제 차이만 보낸다', async () => {
  for (const kind of [ADD, SWAP]) {
    for (const [extensions, notice] of DENIALS) {
      const name = `${kind.name} ${JSON.stringify(extensions)}`;
      const h = await change(kind, [denied(extensions)]);
      assert.deepEqual(calls(h), [kind.call], name);
      assert.deepEqual(screen(h), holding(['A1'], notice), name);
      await assertAddsOnlyA3(h, name);
    }
  }
});

/** 팬 쿠키가 만료돼 토큰을 갱신한 뒤 다시 보낸 답이 판매 정책 거절이다 */
const refreshedThenDenied = () => [expiredCookie(), denied({ reason: 'GRADE_NOT_ON_SALE' })];
const GRADE_NOTICE = { kind: 'sale-policy', reason: 'GRADE_NOT_ON_SALE' };

test('SCR-010 HE-01 ② 이름 없는 401로 토큰을 갱신하고 다시 보낸 바꾸기가 판매 정책으로 거절돼도 ①과 같다', async () => {
  const h = await change(ADD, refreshedThenDenied());
  assert.deepEqual(calls(h), [ADD.call, ADD.call]);
  assert.equal(h.refreshes, 1);
  assert.deepEqual(screen(h), holding(['A1'], GRADE_NOTICE));
  await assertAddsOnlyA3(h);
});

test('SCR-010 HE-01 ③ 한 번 연장한 홀드의 바꾸기가 거절돼도 연장을 쓴 상태가 남는다', async () => {
  const h = openScreen();
  await press(h, 'A1');
  await h.b.extend();
  const extended = () => h.b.actor.getSnapshot().context.extended;
  assert.equal(extended(), true);
  h.errors.push(denied({ reason: 'GRADE_NOT_ON_SALE' }));
  mark(h);
  await press(h, 'A2');
  assert.deepEqual(calls(h), [ADD.call]);
  const hold = { ...holdOf(['A1']), extendable: false };
  assert.deepEqual(screen(h), { ...holding(['A1'], GRADE_NOTICE), held: heldOf(hold), saved: hold });
  assert.equal(extended(), true);
});

test('SCR-010 HE-02 ① 503 뒤 다시 보낸 답이 판매 정책 거절이어도 되돌려 까닭을 알리고, 앞 바꾸기를 지워 다음 동작은 제 차이만 보낸다', async () => {
  for (const kind of [ADD, SWAP]) {
    for (const [extensions, notice] of DENIALS) {
      const name = `${kind.name} ${JSON.stringify(extensions)}`;
      const h = await change(kind, [down(), denied(extensions)]);
      assert.deepEqual(calls(h), [kind.call, kind.call], name);
      assert.deepEqual(screen(h), holding(['A1'], notice), name);
      await assertAddsOnlyA3(h, name);
    }
  }
});

test('SCR-010 HE-02 ② 앞 바꾸기를 맞추는 답이 판매 정책 거절이면 안내 없이 새 차이로 잇는다(지금 누른 것의 답이 아니다)', async () => {
  // 다시 읽기까지 실패해야 앞 바꾸기를 기억한다(ADR-0513 결정 2)
  const h = await change(ADD, [problem(500, 'about:blank'), new Error('network')]);
  assert.deepEqual(calls(h), [ADD.call, 'getHold h1']);
  assert.deepEqual(screen(h), holding(['A1'], ERROR));
  h.errors.push(denied({ reason: 'GRADE_NOT_ON_SALE' }));
  mark(h);
  await press(h, 'A3');
  assert.deepEqual(calls(h), ['PATCH h1 +A2', 'PATCH h1 +A3']);
  assert.deepEqual(screen(h), holding(['A1', 'A3']));
});

test('SCR-010 HE-03 ① 바꾸기의 이름 없는 401 뒤 토큰 갱신이 일시 장애면 확정 좌석으로 되돌려 오류를 알리고, 갱신이 살아나면 같은 동작이 성공한다', async () => {
  for (const kind of [ADD, REMOVE, SWAP]) {
    const h = await change(kind, [expiredCookie()], 'unavailable');
    assert.deepEqual(calls(h), [kind.call], kind.name);
    assert.equal(h.refreshes, 1, kind.name);
    assert.deepEqual(screen(h), holding(kind.before, ERROR), kind.name);

    h.refresh = 'ok';
    h.errors.push(expiredCookie());
    mark(h);
    await press(h, 'A2');
    assert.deepEqual(calls(h), [kind.again, kind.again], kind.name);
    assert.equal(h.refreshes, 2, kind.name);
    assert.deepEqual(screen(h), holding(kind.againAfter, null, kind.gone), kind.name);
  }
});

const wish = (firstTierId) => ({ firstTierId, count: 2, wheelchair: false, allowSplit: false });

test('SCR-010 HE-04 ① 세션이 정말 끝난 답이면 바꾸기도 첫 홀드도 세션 끝이다', async () => {
  const pickFirst = async (errors, refresh) => {
    const h = openScreen({ errors, refresh });
    await press(h, 'A1');
    return h;
  };
  const autoFirst = async (errors, refresh) => {
    const h = openScreen({ errors, refresh });
    await h.b.autoHold(wish('R'));
    return h;
  };
  const actions = [
    ...[ADD, REMOVE, SWAP].map((kind) => [kind.name, kind.call, (...a) => change(kind, ...a)]),
    ['첫 홀드(직접 선택)', 'POST A1', pickFirst],
    ['첫 홀드(자동 배정)', 'POST auto', autoFirst],
  ];
  // [답, 오류, 갱신 결과, 요청 수, 갱신 수]
  const ends = [
    ['이름 있는 401', [problem(401, 'purchase-session-ended')], 'ok', 1, 0],
    ['이름 없는 403(회차가 다름)', [problem(403, 'about:blank')], 'ok', 1, 0],
    // 서버에 없는 이름, 모르는 403을 막는 방어 확인
    ['다른 이름의 403', [problem(403, 'forbidden')], 'ok', 1, 0],
    ['갱신 거절', [expiredCookie()], 'rejected', 1, 1],
    ['갱신 뒤에도 401', [expiredCookie(), expiredCookie()], 'ok', 2, 1],
  ];
  for (const [action, call, run] of actions) {
    for (const [what, errors, refresh, sent, refreshes] of ends) {
      const name = `${action}, ${what}`;
      const h = await run(errors, refresh);
      const { value, context } = h.b.actor.getSnapshot();
      assert.equal(value, 'ended', name);
      assert.equal(context.notice, null, name);
      assert.deepEqual(calls(h), Array(sent).fill(call), name);
      assert.equal(h.refreshes, refreshes, name);
    }
  }
});

test('SCR-010 HE-05 ① 첫 홀드가 판매 정책으로 거절되면 고르기로 돌아가 선택과 지도 표시를 지우고 까닭을 알리며, 다른 좌석은 새 홀드로 잡는다', async () => {
  for (const [extensions, notice] of DENIALS) {
    const name = JSON.stringify(extensions);
    const h = openScreen({ errors: [denied(extensions)] });
    await press(h, 'A1');
    assert.deepEqual(calls(h), ['POST A1'], name);
    assert.deepEqual(screen(h), nothing(notice), name);

    await press(h, 'A3');
    assert.deepEqual(calls(h), ['POST A1', 'POST A3'], name);
    assert.notEqual(h.log[1].key, h.log[0].key, name);
    assert.deepEqual(screen(h), holding(['A3']), name);
  }
});

test('SCR-010 HE-05 ② 답을 기다리는 사이 더 고른 좌석도 거절되면 함께 지우고 요청을 더 보내지 않는다', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const h = openScreen({ errors: [denied({ reason: 'PRESALE_ONLY' })], firstAnswer: promise });
  const pressed = [press(h, 'A1'), press(h, 'A2')];
  assert.deepEqual(sorted(h.lit), ['A1', 'A2']);
  resolve();
  await Promise.all(pressed);
  assert.deepEqual(calls(h), ['POST A1']);
  assert.deepEqual(screen(h), nothing({ kind: 'sale-policy', reason: 'PRESALE_ONLY' }));
});

test('SCR-010 HE-05 ③ 이름 없는 401로 토큰을 갱신하고 다시 보낸 첫 홀드가 판매 정책으로 거절돼도 ①과 같다', async () => {
  const h = openScreen({ errors: refreshedThenDenied() });
  await press(h, 'A1');
  assert.deepEqual(calls(h), ['POST A1', 'POST A1']);
  assert.equal(h.refreshes, 1);
  assert.deepEqual(screen(h), nothing(GRADE_NOTICE));
});

test('SCR-010 HE-06 ① 자동 배정이 판매 정책으로 거절되면 고르기로 돌아가고, 등급 때문이면 희망 조건 오류, 그 밖은 배정 불가다', async () => {
  for (const [extensions] of DENIALS) {
    const name = JSON.stringify(extensions);
    const h = openScreen({ errors: [denied(extensions)] });
    await h.b.autoHold(wish('R'));
    const { state, held, saved } = screen(h);
    assert.deepEqual({ state, held, saved }, { state: 'selecting', held: null, saved: null }, name);
    assert.equal(h.b.autoFailure(), extensions.reason === 'GRADE_NOT_ON_SALE' ? 'wish-error' : 'unavailable', name);
    assert.deepEqual(calls(h), ['POST auto'], name);
  }
});

test('SCR-010 HE-06 ② 등급 때문에 거절된 뒤 다시 고른 조건을 새 멱등 키로 보내 홀드한다', async () => {
  const h = openScreen({ errors: [denied({ reason: 'GRADE_NOT_ON_SALE' })] });
  await h.b.autoHold(wish('R'));
  assert.equal(h.b.autoFailure(), 'wish-error');
  await h.b.autoHold(wish('S'));
  assert.deepEqual(h.log.map((x) => x.body.auto), [wish('R'), wish('S')]);
  assert.notEqual(h.log[1].key, h.log[0].key);
  const { state, held, saved, notice } = screen(h);
  assert.deepEqual({ state, held, saved, notice }, { state: 'held', held: heldOf(holdOf(['A1', 'A2'])), saved: holdOf(['A1', 'A2']), notice: null });
  assert.equal(h.b.autoFailure(), null);
});

test('SCR-010 HE-06 ③ 이름 없는 401로 토큰을 갱신하고 다시 보낸 자동 배정이 등급 때문에 거절돼도 희망 조건 오류다', async () => {
  const h = openScreen({ errors: refreshedThenDenied() });
  await h.b.autoHold(wish('R'));
  assert.deepEqual(calls(h), ['POST auto', 'POST auto']);
  assert.equal(h.refreshes, 1);
  const { state, held, saved } = screen(h);
  assert.deepEqual({ state, held, saved }, { state: 'selecting', held: null, saved: null });
  assert.equal(h.b.autoFailure(), 'wish-error');
});

/** 안내 → 사람이 읽는 글. 시험 안에서 가져와 파일이 없어도 다른 시험을 막지 않는다 */
async function assertTexts(expected) {
  const { noticeText } = await import('./hold-notice.ts');
  for (const [notice, text] of expected) assert.equal(noticeText(notice, 4), text, JSON.stringify(notice));
}

test('SCR-010 HE-07 ① 판매 정책 안내는 까닭마다 다음에 할 일을 알리는 글이다', async () => {
  await assertTexts([
    [{ kind: 'sale-policy', reason: 'PRESALE_ONLY' }, '지금은 선예매 대상만 예매할 수 있습니다'],
    [{ kind: 'sale-policy', reason: 'GRADE_NOT_ON_SALE' }, '이 등급은 지금 예매할 수 없습니다. 다른 등급의 좌석을 골라 주세요'],
    [{ kind: 'sale-policy' }, '지금은 이 좌석을 예매할 수 없습니다. 다른 좌석을 골라 주세요'],
  ]);
});

test('SCR-010 HE-07 ② 있던 안내의 글은 그대로다', async () => {
  await assertTexts([
    [{ kind: 'limit' }, '한 공연에서 최대 4매까지 구매할 수 있습니다'],
    [ERROR, '요청을 처리하지 못했습니다. 다시 시도해 주세요'],
    [{ kind: 'lost', suggested: ['A2', 'A3'] }, '이 좌석은 방금 다른 분이 선택했습니다. 가까운 좌석: A2, A3'],
    [{ kind: 'lost', suggested: [] }, '이 좌석은 방금 다른 분이 선택했습니다'],
    [{ kind: 'expired' }, '홀드 시간이 끝나 좌석이 풀렸습니다. 요금은 청구되지 않습니다'],
    [{ kind: 'in-payment' }, '결제가 진행 중이라 좌석을 놓거나 시간을 늘릴 수 없습니다'],
  ]);
});
