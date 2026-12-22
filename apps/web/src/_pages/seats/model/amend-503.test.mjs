// 좌석 바꾸기(PATCH)가 5xx일 때 같은 본문을 한 번 다시 보내고, 그래도 안 되면 다음 동작 앞에 먼저 맞춘다
// (docs/frontend.md §4.2.2 5′행·§4.1 '기다림', ADR-0511, 계획 docs/review/plans/FIX-amend-503-2026-12-22.md AR-01~08). 실행부를 가짜 서버로 돌린다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { ApiError } = await import('@peaket/api-client');
const { PurchaseKeyError } = await import('@peaket/api-client/purchase');
const { createBooking } = await import('./booking-runtime.ts');

const DATE = 'Mon, 09 Nov 2026 12:00:00 GMT';
const NOW = Date.parse(DATE);
const EXPIRES_AT = '2026-11-09T12:07:00.000Z';
const PRICE = { A1: 110_000, A2: 99_000, A3: 88_000, A4: 77_000 };
const sorted = (ids) => [...new Set(ids)].sort();
const problem = (status, type, { retryAfter = null, date = DATE, ...extensions } = {}) => new ApiError(status, { status, type, ...extensions }, retryAfter, date);

/**
 * 가짜 서버. 좌석(좌석 Redis)과 목록(구매 세션의 홀드 좌석 목록)을 따로 든다. 조회·바꾸기·해제·연장은 목록에서 좌석을 읽는다.
 * 그래서 '좌석만 바꾸고 목록은 못 고침'도 만들 수 있는데, 이것은 ADR-0512 앞 서버의 동작이다. 지금 서버는 좌석과 목록을 Lua 한 번으로 함께 바꿔
 * 이런 어긋남이 생기지 않는다. 원본은 services/purchase-svc의 manage-holds.ts와 hold-lifecycle-lua.ts이고, 지금 서버의 답을 실제 Valkey로 확인하는
 * 짝은 services/purchase-svc/test-int/hold-list.int.test.ts의 HL-02다.
 */
function seatServer() {
  /** 좌석 → 잡은 홀드 */
  const seats = new Map();
  /** 홀드 → 목록에 적힌 좌석 */
  const lists = new Map();
  /** 놓은 지 30초가 지나지 않은 좌석 */
  const recent = new Set();
  let made = 0;
  let paused = false;
  const gone = () => problem(404, 'hold-not-found');
  const body = (holdId, ids, extendable = true) => ({
    holdId,
    seatIds: [...ids],
    expiresAt: EXPIRES_AT,
    extendable,
    seats: ids.map((seatId) => ({ seatId, label: `${seatId}석`, tierId: 'R', price: PRICE[seatId] })),
    totalAmount: ids.reduce((sum, id) => sum + PRICE[id], 0),
  });
  const take = (holdId, ids) => {
    if (ids.some((id) => seats.has(id) && seats.get(id) !== holdId)) throw problem(409, 'seat-already-held');
    const waits = ids.filter((id) => !seats.has(id) && recent.has(id));
    if (waits.length > 0) throw problem(409, 'seat-recently-released', { recentlyReleasedSeats: waits, reholdAvailableAt: new Date(NOW + 30_000).toISOString() });
    return () => ids.forEach((id) => seats.set(id, holdId));
  };
  const free = (holdId, ids) => {
    const mine = ids.filter((id) => seats.get(id) === holdId);
    for (const id of mine) {
      seats.delete(id);
      recent.add(id);
    }
    return mine.length;
  };
  const listed = (holdId) => {
    if (!lists.has(holdId)) throw gone();
    return lists.get(holdId);
  };
  /** 목록의 좌석이 하나라도 이 홀드의 것이 아니면 404다(HOLD_READ_LUA) */
  const read = (holdId, extendable) => {
    const ids = listed(holdId);
    if (ids.some((id) => seats.get(id) !== holdId)) throw gone();
    return body(holdId, ids, extendable);
  };
  return {
    create(ids) {
      const holdId = `h${made + 1}`;
      take(holdId, ids)();
      made += 1;
      lists.set(holdId, sorted(ids));
      return body(holdId, sorted(ids));
    },
    /** 답은 '목록 + add − remove'다. record가 false면 좌석은 바뀌고 목록은 그대로다. 판매 정지 중이면 좌석을 보기 전에 423이다 */
    amend(holdId, { add = [], remove = [] }, { record = true } = {}) {
      const list = listed(holdId);
      const final = sorted([...list.filter((id) => !remove.includes(id)), ...add]);
      if (add.some((id) => !list.includes(id)) && final.length > 4) throw problem(422, 'purchase-limit-exceeded');
      if (paused) throw problem(423, 'sale-paused');
      const mine = sorted([...list, ...add, ...remove]).filter((id) => seats.get(id) === holdId);
      if (mine.length === 0) throw gone();
      take(holdId, add)();
      free(holdId, remove);
      if (final.length === 0 || ![...seats.values()].includes(holdId)) {
        free(holdId, list);
        lists.delete(holdId);
        return null;
      }
      if (record) lists.set(holdId, final);
      return body(holdId, final);
    },
    read,
    extend: (holdId) => read(holdId, false),
    release(holdId) {
      if (free(holdId, listed(holdId)) === 0) throw gone();
      lists.delete(holdId);
      return null;
    },
    /** 홀드 시간이 끝났다(남은 좌석을 모두 푼다) */
    expire(holdId) {
      free(holdId, [...seats.keys()]);
      lists.delete(holdId);
    },
    /** 관제가 판매를 멈추거나 다시 연다. 해제는 정지 중에도 된다 */
    pause: (on) => void (paused = on),
    /** 다른 사람이 좌석을 잡았다 */
    takenByOther: (id) => void seats.set(id, 'other'),
    look: () => ({ seats: sorted(seats.keys()), lists: Object.fromEntries(lists) }),
  };
}

// ---- PATCH 하나의 답 ----
const OK = ({ amend }) => amend();
/** 좌석만 바꾸고 목록 쓰기에 실패했다(계획 §1 표) */
const unrecorded = (error) => ({ amend }) => {
  amend({ record: false });
  throw error;
};
/** 아무것도 하지 않았다 */
const refused = (error) => () => {
  throw error;
};
/** 좌석과 목록을 모두 바꾸고 답만 제대로 주지 못했다 */
const applied = (error) => ({ amend }) => {
  amend();
  throw error;
};
/** 이 요청부터 판매가 멈췄다(423). 시험이 다시 열 때까지 이어진다 */
const PAUSED = ({ srv, amend }) => {
  srv.pause(true);
  return amend();
};
/** 5xx를 답한 서버가 실제로 한 일. 화면은 셋을 가르지 못한다 */
const SERVER_DID = [
  ['좌석만 바꾸고 목록은 못 고침', unrecorded],
  ['아무것도 하지 않음', refused],
  ['모두 바꾸고 답만 못 줌', applied],
];
const LOST = new Error('network');
/** 좌석 Redis 일시 장애의 503에는 Retry-After 2초가 붙는다(실제 서버는 hold-list.int.test.ts의 HL-02가 확인한다). 504 deadline-exceeded에는 없다(hold-error.ts) */
const down = (retryAfter = '2', date = DATE) => problem(503, 'seat-store-unavailable', { retryAfter, date });
const late = (retryAfter = null) => problem(504, 'deadline-exceeded', { retryAfter });
const crashed = (retryAfter = null) => problem(500, 'about:blank', { retryAfter });
const badGateway = (retryAfter = null) => problem(502, 'about:blank', { retryAfter });
/** 이름 없는 401: 팬 쿠키가 만료됐다. 토큰을 한 번 갱신하고 다시 보낸다(docs/frontend.md §4.1 '401') */
const expiredCookie = () => problem(401, 'about:blank');

/** 답이나 기다림을 시험이 open()할 때까지 붙든다. 연 뒤에는 다시 붙들지 않는다(또 기다리는 틀린 실행부에서도 시험이 멈추지 않는다) */
function gate() {
  let open;
  const opened = new Promise((resolve) => (open = resolve));
  const g = { started: false, open };
  g.wait = () => {
    g.started = true;
    return opened;
  };
  return g;
}
const settle = () => new Promise((f) => setImmediate(f));

/** 표시를 남긴 뒤 가짜 서버가 받아 주는 요청 수. 시험이 기대하는 가장 긴 경우(4번)보다 넉넉하다 */
const CALL_CAP = 20;
const VERB = { createEventHold: 'POST', updateHoldSeats: 'PATCH', getHold: 'GET', deleteHold: 'DELETE', createHoldExtension: 'EXTEND', deleteEventPurchaseSession: 'LEAVE' };
/** 요청 하나를 'PATCH h1 +A3 -A2' 꼴로 적는다(+는 add, -는 remove, 빈 배열을 실으면 기호만 남는다) */
function textOf({ op, params, body }) {
  if (op === 'createEventHold') return `POST ${body.seatIds}`;
  const change = [body?.add && `+${body.add}`, body?.remove && `-${body.remove}`];
  return [VERB[op] ?? op, params?.holdId, ...change].filter((x) => x !== undefined).join(' ');
}

/**
 * 화면 하나: 실행부와 가짜 서버. patch는 PATCH가 온 차례대로 쓰는 답이고, 다 쓰면 서버가 제대로 답한다.
 * 기다림(sleep)은 적기만 하고 바로 끝낸다. sleepGate를 두면 시험이 풀 때까지 붙든다. defaultTiming이면 운영처럼 sleep·random을 주지 않는다.
 * deletes는 DELETE가 온 차례대로 던지는 오류이고, refresh는 토큰 갱신의 결과다.
 * 요청이 CALL_CAP을 넘으면 404로 끝낸다: 고리가 끝나지 않는 실행부에서도 시험이 멈추지 않고 요청 단언으로 실패한다.
 */
function openScreen({ patch = [], random = 0, sleepGate, createGate, defaultTiming = false, refresh = 'ok' } = {}) {
  const h = {
    srv: seatServer(),
    script: [...patch],
    deletes: [],
    refresh,
    refreshes: 0,
    sleepGate,
    session: { clientPublicKey: 'k', end: async () => {} },
    log: [],
    from: 0,
    waits: [],
    sleptInsideRequest: false,
    saved: { hold: null, released: [], refreshed: [], map: [] },
    mapFrom: 0,
  };
  let inFlight = 0;
  const handle = {
    createEventHold: async ({ body }) => {
      await createGate?.wait();
      return h.srv.create(body.seatIds);
    },
    updateHoldSeats: ({ params, body }) => (h.script.shift() ?? OK)({ srv: h.srv, amend: (o) => h.srv.amend(params.holdId, body, o) }),
    getHold: ({ params }) => h.srv.read(params.holdId),
    deleteHold: ({ params }) => {
      const error = h.deletes.shift();
      if (error) throw error;
      return h.srv.release(params.holdId);
    },
    createHoldExtension: ({ params }) => h.srv.extend(params.holdId),
    deleteEventPurchaseSession: () => h.srv.expire('h1'),
  };
  h.b = createBooking({
    eventId: 'e1',
    session: h.session,
    client: {
      async send(op, o = {}) {
        const call = { op: op.operationId, ...structuredClone({ params: o.params, body: o.body }), purchase: o.purchase };
        h.log.push(call);
        inFlight += 1;
        try {
          if (h.log.length - h.from > CALL_CAP) throw problem(404, 'hold-not-found');
          return { data: structuredClone(await handle[call.op](call)), headers: new Headers({ date: DATE }) };
        } finally {
          inFlight -= 1;
        }
      },
    },
    toggleOnMap: (i) => h.saved.map.push({ toggle: `A${i}` }),
    setMineOnMap: (ids, on) => h.saved.map.push({ mine: [...ids], on }),
    markReleasedOnMap: (s) => h.saved.released.push(...s),
    refreshSeatsOnMap: (ids) => h.saved.refreshed.push([...ids]),
    refreshToken: async () => {
      h.refreshes += 1;
      return h.refresh;
    },
    limit: 4,
    saveHold: (hold) => {
      h.saved.hold = hold;
    },
    clearHold: () => {
      h.saved.hold = null;
    },
    savedHoldId: () => undefined,
    now: () => 1000,
    wall: () => NOW,
    admissionToken: 'tok',
    ...(defaultTiming
      ? {}
      : {
          random: () => random,
          sleep: async (ms) => {
            h.waits.push(ms);
            h.sleptInsideRequest ||= inFlight > 0;
            await h.sleepGate?.wait();
          },
        }),
  });
  return h;
}

/** 여기부터 요청·기다림·지도에 보낸 것을 새로 센다 */
function mark(h) {
  h.from = h.log.length;
  h.mapFrom = h.saved.map.length;
  h.waits.length = 0;
}
/** 시험의 좌석 A1~A4는 지도 번호가 1~4다 */
const press = (h, id) => h.b.pick({ seatId: id, label: id, tier: 'R' }, Number(id.slice(1)));
const calls = (h) => h.log.slice(h.from).map(textOf);

/** 지도에 내 좌석으로 켜진 좌석: 지도에 보낸 뒤집기와 켜기·끄기를 차례대로 적용한다 */
function litSeats(h) {
  const on = new Set();
  const set = (id, want) => (want ? on.add(id) : on.delete(id));
  for (const m of h.saved.map) {
    if (m.toggle) set(m.toggle, !on.has(m.toggle));
    else for (const id of m.mine) set(id, m.on);
  }
  return sorted(on);
}
/** 사람이 보는 화면과 저장값: 상태, 고른 좌석, 확정 좌석, 홀드, 저장한 홀드, 지도에 켜진 좌석, 안내, 다시 받게 한 구역의 좌석 */
function screen(h) {
  const { value, context } = h.b.actor.getSnapshot();
  const idsOf = (list) => sorted(list.map((x) => x.seatId));
  const seatsOf = (hold) => hold && sorted(hold.seatIds);
  return {
    state: value,
    picks: idsOf(context.picks),
    confirmed: idsOf(context.heldPicks),
    held: seatsOf(h.b.held()),
    saved: seatsOf(h.saved.hold),
    lit: litSeats(h),
    notice: context.notice,
    refreshed: h.saved.refreshed,
  };
}
const holding = (ids, notice = null, refreshed = []) => ({ state: 'held', picks: ids, confirmed: ids, held: ids, saved: ids, lit: ids, notice, refreshed });
const nothing = (notice) => ({ state: 'selecting', picks: [], confirmed: [], held: null, saved: null, lit: [], notice, refreshed: [] });
const ERROR = { kind: 'error' };
/** 좌석과 목록이 같다 */
const both = (ids, holdId = 'h1') => ({ seats: ids, lists: { [holdId]: ids } });
const NO_HOLD = { seats: [], lists: {} };
/** 방금 놓은 좌석으로 표시한 좌석 */
const releasedIds = (h) => sorted(h.saved.released.map((x) => x.seatId));
/** 놓은 좌석의 다시 잡기 시각은 모두 30초 뒤다 */
const assertReheldIn30s = (h, name) => assert.deepEqual(h.saved.released.filter((x) => x.untilMs !== NOW + 30_000), [], name);

const near = (actual, expected, name) => assert.ok(Math.abs(actual - expected) < 1, `${name}: 기다림 ${actual}ms, 기대 ${expected}ms`);
/** 정한 만큼 기다렸다. 0이면 기다림을 아예 부르지 않아도 된다 */
const assertWaited = (h, ms, name) => {
  assert.ok(h.waits.length <= 1, `${name}: 기다림 ${h.waits.length}번`);
  near(h.waits[0] ?? 0, ms, name);
};

/**
 * 세 가지 바꾸기. before는 잡아 둔 좌석, after는 서버가 처리한 뒤 좌석, gone은 빠지는 좌석이다. 모두 A2를 눌러 만든다.
 * nextCall·nextAfter는 이 바꾸기를 맞춘 뒤 A3을 더할 때 보낼 새 차이와 그 뒤 좌석이다.
 * 맞바꾸기는 첫 홀드의 답을 기다리는 사이 A1을 빼고 A2를 골라, 더하기와 빼기를 PATCH 하나에 싣는다.
 */
const ADD = { name: '더하기', before: ['A1'], call: 'PATCH h1 +A2', after: ['A1', 'A2'], gone: [], torn: { seats: ['A1', 'A2'], lists: { h1: ['A1'] } }, nextCall: 'PATCH h1 +A3 -A2', nextAfter: ['A1', 'A3'] };
const REMOVE = { name: '빼기', before: ['A1', 'A2'], call: 'PATCH h1 -A2', after: ['A1'], gone: ['A2'], torn: { seats: ['A1'], lists: { h1: ['A1', 'A2'] } }, nextCall: 'PATCH h1 +A3', nextAfter: ['A1', 'A3'] };
const SWAP = { name: '맞바꾸기', before: ['A1'], call: 'PATCH h1 +A2 -A1', after: ['A2'], gone: ['A1'], torn: { seats: ['A2'], lists: { h1: ['A1'] } }, nextCall: 'PATCH h1 +A3 -A2', nextAfter: ['A3'] };
const CHANGES = [ADD, REMOVE, SWAP];

/** 바꾸기를 시작한다. 돌려준 pressed는 화면이 그 동작을 끝낼 때 끝난다 */
async function start(change, { patch, ...o } = {}) {
  if (change === SWAP) {
    const createGate = gate();
    const h = openScreen({ ...o, patch, createGate });
    const pressed = [press(h, 'A1'), press(h, 'A1'), press(h, 'A2')];
    mark(h);
    createGate.open();
    return { h, pressed: Promise.all(pressed) };
  }
  const h = openScreen(o);
  for (const id of change.before) await press(h, id);
  assert.deepEqual(screen(h), holding(change.before));
  h.script.push(...(patch ?? []));
  mark(h);
  return { h, pressed: press(h, 'A2') };
}
async function run(change, o) {
  const { h, pressed } = await start(change, o);
  await pressed;
  return h;
}
/** 바꾸기가 500으로 끝나 앞 바꾸기를 기억한 화면(500은 자동으로 다시 보내지 않아 PATCH 1번이다) */
async function stuck(change, did = unrecorded) {
  const h = await run(change, { patch: [did(crashed())] });
  assert.deepEqual(calls(h), [change.call]);
  assert.deepEqual(screen(h), holding(change.before, ERROR));
  mark(h);
  return h;
}
/** 되돌린 화면이 앞 바꾸기를 기억한다: A3을 누르면 앞 바꾸기를 먼저 보내 맞춘 뒤 새 차이를 보내고, 화면과 서버가 같다 */
async function assertSettlesWithA3(h, change, name) {
  mark(h);
  await press(h, 'A3');
  assert.deepEqual(calls(h), [change.call, change.nextCall], name);
  assert.deepEqual(screen(h), holding(change.nextAfter), name);
  assert.deepEqual(h.srv.look(), both(change.nextAfter), name);
}
/** 세 가지 바꾸기 × 서버가 한 일 */
async function eachCase(check, changes = CHANGES) {
  for (const change of changes) for (const [what, did] of SERVER_DID) await check(change, did, `${change.name}, 서버: ${what}`);
}

test('SCR-010 AR-01 ① 바꾸기가 503이면 2초를 기다려 같은 본문을 한 번 다시 보내고, 성공하면 오류 없이 서버와 화면이 같다(GET 0번)', async () => {
  await eachCase(async (change, did, name) => {
    const h = await run(change, { patch: [did(down())] });
    assert.deepEqual(calls(h), [change.call, change.call], name);
    assertWaited(h, 2000, name);
    assert.deepEqual(screen(h), holding(change.after), name);
    assert.deepEqual(h.srv.look(), both(change.after), name);
    assert.deepEqual(releasedIds(h), change.gone, name);
  });
});

test('SCR-010 AR-01 ② 다시 보낸 요청도 서명하고, 서버가 답한 홀드를 통째로(좌석 정보·금액) 확정하며, 뺀 좌석은 30초 동안 방금 놓은 좌석이다', async () => {
  const add = await run(ADD, { patch: [unrecorded(down())] });
  const want = {
    holdId: 'h1',
    seatIds: ['A1', 'A2'],
    expiresAt: EXPIRES_AT,
    extendable: true,
    seats: [
      { seatId: 'A1', label: 'A1석', tierId: 'R', price: 110_000 },
      { seatId: 'A2', label: 'A2석', tierId: 'R', price: 99_000 },
    ],
    totalAmount: 209_000,
  };
  assert.deepEqual(add.saved.hold, want);
  const { deadlineMono, deadlineWall, ...held } = add.b.held();
  assert.deepEqual(held, want);
  assert.equal(deadlineWall, Date.parse(EXPIRES_AT));
  assert.equal(deadlineMono, 1000 + 7 * 60_000);
  const patches = add.log.slice(add.from);
  assert.deepEqual(patches.map((x) => x.body), [{ add: ['A2'] }, { add: ['A2'] }]);
  for (const x of patches) assert.equal(x.purchase, add.session);

  const remove = await run(REMOVE, { patch: [unrecorded(down())] });
  assert.equal(remove.b.held().totalAmount, 110_000);
  assert.deepEqual(remove.saved.released, [{ seatId: 'A2', untilMs: NOW + 30_000 }]);
});

test('SCR-010 AR-01 ③ 기다림은 Retry-After를 하한으로 위쪽 0~20%만 퍼진다', async () => {
  for (const [retryAfter, random, ms] of [
    ['2', 0, 2000],
    ['2', 0.5, 2200],
    ['2', 0.9999, 2399.96],
    ['5', 0.25, 5250],
  ]) {
    const name = `Retry-After ${retryAfter}, random ${random}`;
    const h = await run(ADD, { patch: [unrecorded(down(retryAfter))], random });
    assertWaited(h, ms, name);
    assert.deepEqual(calls(h), [ADD.call, ADD.call], name);
  }
});

test('SCR-010 AR-01 ④ 기다림이 끝나야 다시 보내고, 기다리는 동안 보내는 중인 요청이 없다(요청이 쥐는 구매 세션 잠금 밖에서 기다린다)', async () => {
  const sleepGate = gate();
  const { h, pressed } = await start(ADD, { patch: [unrecorded(down())], sleepGate });
  await settle();
  assert.equal(sleepGate.started, true);
  assert.deepEqual(calls(h), [ADD.call]);
  assert.equal(h.sleptInsideRequest, false);
  assert.equal(h.b.actor.getSnapshot().value, 'amending');
  sleepGate.open();
  await pressed;
  assert.deepEqual(calls(h), [ADD.call, ADD.call]);
  assert.deepEqual(screen(h), holding(['A1', 'A2']));
});

test('SCR-010 AR-01 ⑤ sleep·random을 주지 않은 운영 조립은 setTimeout과 Math.random으로 같은 만큼 기다린다', async (t) => {
  // 시험이 끝나면 node:test가 되돌리지만, 다른 시험에 새지 않게 여기서도 되돌린다
  t.after(() => {
    t.mock.timers.reset();
    t.mock.restoreAll();
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Math, 'random', () => 0.5);
  for (const [name, error, ms] of [
    ['Retry-After 2초', down(), 2200],
    ['Retry-After 없음', down(null), 250],
  ]) {
    const { h, pressed } = await start(ADD, { patch: [unrecorded(error)], defaultTiming: true });
    await settle();
    t.mock.timers.tick(ms - 1);
    await settle();
    assert.deepEqual(calls(h), [ADD.call], `${name}: ${ms - 1}ms`);
    t.mock.timers.tick(1);
    await settle();
    assert.deepEqual(calls(h), [ADD.call, ADD.call], `${name}: ${ms}ms`);
    await pressed;
    assert.deepEqual(screen(h), holding(['A1', 'A2']), name);
  }
});

test('SCR-010 AR-02 ① Retry-After가 없는 503·504는 0~500ms를 고르게 퍼뜨려 기다린 뒤 다시 보낸다', async () => {
  for (const [status, error] of [
    [503, down(null)],
    [504, late()],
  ]) {
    for (const [random, ms] of [
      [0, 0],
      [0.5, 250],
      [0.9999, 499.95],
    ]) {
      const name = `${status}, random ${random}`;
      const h = await run(ADD, { patch: [unrecorded(error)], random });
      assert.deepEqual(calls(h), [ADD.call, ADD.call], name);
      assertWaited(h, ms, name);
      assert.deepEqual(screen(h), holding(['A1', 'A2']), name);
    }
  }
});

test('SCR-010 AR-02 ② Retry-After가 HTTP 날짜면 같은 답의 Date 머리와 견줘 기다린다(기기 시계와 견주지 않는다)', async () => {
  // 서버 시계가 기기(12:00)보다 5분 빠르다. 기기 시계로 재면 10초를 넘겨 다시 보내지 않게 된다
  const serverNow = 'Mon, 09 Nov 2026 12:05:00 GMT';
  for (const [retryAt, ms] of [
    ['Mon, 09 Nov 2026 12:05:03 GMT', 3000],
    ['Mon, 09 Nov 2026 12:04:30 GMT', 0],
  ]) {
    const h = await run(ADD, { patch: [unrecorded(down(retryAt, serverNow))] });
    assert.deepEqual(calls(h), [ADD.call, ADD.call], retryAt);
    assertWaited(h, ms, retryAt);
    assert.deepEqual(screen(h), holding(['A1', 'A2']), retryAt);
  }
});

/** 자동으로 다시 보내지 않고 되돌린 뒤, 같은 좌석을 다시 누르면 앞 바꾸기 하나로 맞는다 */
async function assertNotResent(error, random, name) {
  const h = await run(ADD, { patch: [unrecorded(error)], random });
  assert.deepEqual(calls(h), [ADD.call], name);
  assert.deepEqual(h.waits, [], name);
  assert.deepEqual(screen(h), holding(['A1'], ERROR), name);
  mark(h);
  await press(h, 'A3');
  assert.deepEqual(calls(h), [ADD.call, 'PATCH h1 +A3 -A2'], name);
  assert.deepEqual(h.srv.look(), both(['A1', 'A3']), name);
}

test('SCR-010 AR-02 ③ 기다림이 10초까지면 다시 보내고, 넘으면 기다리지 않고 되돌린 뒤 앞 바꾸기를 기억한다', async () => {
  for (const [retryAfter, random, ms] of [
    ['10', 0, 10_000],
    ['9', 0.5, 9900],
  ]) {
    const name = `Retry-After ${retryAfter}, random ${random}`;
    const h = await run(ADD, { patch: [unrecorded(down(retryAfter))], random });
    assert.deepEqual(calls(h), [ADD.call, ADD.call], name);
    assertWaited(h, ms, name);
    assert.deepEqual(screen(h), holding(['A1', 'A2']), name);
  }
  // 하한은 10초 이하여도 퍼뜨린 기다림이 넘는 경우를 함께 본다
  for (const [error, random, name] of [
    [down('11'), 0, '11초'],
    [down('10'), 0.01, '10초에 퍼뜨려 10.02초'],
    [down('9'), 0.9999, '9초에 퍼뜨려 10.8초'],
    [down('Mon, 09 Nov 2026 12:00:11 GMT'), 0, '11초 뒤 날짜'],
    [late('60'), 0, '504의 60초'],
  ]) {
    await assertNotResent(error, random, name);
  }
});

test('SCR-010 AR-02 ④ 503·504가 아닌 5xx(500·502·507)는 Retry-After가 있어도 자동으로 다시 보내지 않고 되돌린 뒤 앞 바꾸기를 기억한다', async () => {
  for (const [name, error] of [
    ['500', crashed()],
    ['502', badGateway()],
    ['507', problem(507, 'about:blank')],
    ['Retry-After가 붙은 500', crashed('1')],
    ['Retry-After가 붙은 502', badGateway('1')],
  ]) {
    await assertNotResent(error, 0, name);
  }
});

test('SCR-010 AR-03 ① 다시 보낸 것도 5xx면 PATCH 2번·GET 0번에서 멈추고, 확정 좌석으로 되돌리고 오류를 알린다. 구역은 다시 받지 않고 놓은 좌석으로 표시하지 않는다', async () => {
  for (const change of CHANGES) {
    for (const [second, error] of [
      ['503', down()],
      ['504', late()],
      ['500', crashed()],
      ['502', badGateway()],
    ]) {
      const name = `${change.name}, 503 뒤 ${second}`;
      // 장애가 이어지는 서버다. 몇 번을 보내도 같은 답이다
      const h = await run(change, { patch: [unrecorded(down()), ...Array(CALL_CAP).fill(unrecorded(error))] });
      assert.deepEqual(calls(h), [change.call, change.call], name);
      assertWaited(h, 2000, name);
      assert.deepEqual(screen(h), holding(change.before, ERROR), name);
      assert.deepEqual(releasedIds(h), [], name);
      // 서버는 계획 §1 표처럼 어긋난 채다
      assert.deepEqual(h.srv.look(), change.torn, name);
    }
  }
});

test('SCR-010 AR-03 ② 되돌리며 다시 켜는 좌석은 뒤집지 않고 setMineOnMap으로 켠다', async () => {
  for (const change of [REMOVE, SWAP]) {
    const h = await run(change, { patch: [unrecorded(down()), unrecorded(down())] });
    assert.deepEqual(calls(h), [change.call, change.call], change.name);
    const sent = h.saved.map.slice(h.mapFrom);
    const lit = sorted(sent.flatMap((m) => (m.on ? m.mine : [])));
    assert.deepEqual(change.gone.filter((id) => !lit.includes(id)), [], `${change.name}: 켜지 않은 좌석`);
    assert.deepEqual(lit.filter((id) => !change.before.includes(id)), [], `${change.name}: 잡지 않았는데 켠 좌석`);
    // 뒤집은 것은 A2를 끌 때 한 번뿐이다(빼기는 누를 때, 맞바꾸기는 되돌릴 때)
    assert.deepEqual(sent.flatMap((m) => (m.toggle ? [m.toggle] : [])), ['A2'], change.name);
  }
});

test('SCR-010 AR-03 ③ 다시 보내는 사이 좌석을 더 눌렀어도, 다시 보낸 것이 5xx면 새 차이를 보내지 않고 앞 확정 좌석으로 되돌린다', async () => {
  for (const moment of ['기다리는 사이', '둘째 답을 기다리는 사이']) {
    const pause = gate();
    const waiting = moment === '기다리는 사이';
    const second = async (x) => {
      if (!waiting) await pause.wait();
      return unrecorded(down())(x);
    };
    const { h, pressed } = await start(ADD, { patch: [unrecorded(down()), second], ...(waiting ? { sleepGate: pause } : {}) });
    await settle();
    assert.equal(pause.started, true, moment);
    const more = press(h, 'A3');
    pause.open();
    await Promise.all([pressed, more]);
    assert.deepEqual(calls(h), [ADD.call, ADD.call], moment);
    assert.deepEqual(screen(h), holding(['A1'], ERROR), moment);
    assert.deepEqual(releasedIds(h), [], moment);
  }
});

test('SCR-010 AR-04 ① 앞 바꾸기를 기억한 채 같은 좌석을 다시 누르면 앞과 같은 본문의 PATCH 하나로 끝난다', async () => {
  await eachCase(async (change, did, name) => {
    const h = await stuck(change, did);
    await press(h, 'A2');
    assert.deepEqual(calls(h), [change.call], name);
    assert.deepEqual(screen(h), holding(change.after), name);
    assert.deepEqual(h.srv.look(), both(change.after), name);
    assert.deepEqual(releasedIds(h), change.gone, name);
    assertReheldIn30s(h, name);
  });
});

test('SCR-010 AR-04 ② 더하기가 5xx로 끝난 뒤 다른 좌석을 더하면, 앞 바꾸기를 먼저 보내고 앞에서 더한 좌석은 풀며 새 좌석만 는다', async () => {
  await eachCase(async (change, did, name) => {
    const h = await stuck(change, did);
    await press(h, 'A3');
    assert.deepEqual(calls(h), ['PATCH h1 +A2', 'PATCH h1 +A3 -A2'], name);
    assert.deepEqual(screen(h), holding(['A1', 'A3']), name);
    assert.deepEqual(h.srv.look(), both(['A1', 'A3']), name);
    // 풀린 A2는 서버가 30초 동안 다시 받아 주지 않는다
    assert.deepEqual(releasedIds(h), ['A2'], name);
  }, [ADD]);
});

test('SCR-010 AR-04 ③ 빼기·맞바꾸기가 5xx로 끝난 뒤 다른 좌석을 누르면, 앞에서 뺀 좌석은 선택에서 빠져 방금 놓은 좌석이 되고 새로 누른 좌석은 잃지 않는다', async () => {
  await eachCase(async (change, did, name) => {
    const h = await stuck(change, did);
    await press(h, 'A3');
    const [diff, after, gone] = change === REMOVE ? ['PATCH h1 +A3', ['A1', 'A3'], ['A2']] : ['PATCH h1 +A3 -A2', ['A3'], ['A1', 'A2']];
    assert.deepEqual(calls(h), [change.call, diff], name);
    assert.deepEqual(screen(h), holding(after), name);
    assert.deepEqual(h.srv.look(), both(after), name);
    assert.deepEqual(releasedIds(h), gone, name);
    assertReheldIn30s(h, name);
  }, [REMOVE, SWAP]);
});

test('SCR-010 AR-04 ④ 앞에서 뺀 좌석만 남기고 나머지를 빼면 서버에 남길 좌석이 없으므로 홀드를 푼다', async () => {
  await eachCase(async (change, did, name) => {
    const h = await stuck(change, did);
    await press(h, 'A1');
    assert.deepEqual(calls(h), ['PATCH h1 -A2', 'DELETE h1'], name);
    assert.deepEqual(screen(h), nothing({ kind: 'released' }), name);
    assert.deepEqual(h.srv.look(), NO_HOLD, name);
    assert.deepEqual(releasedIds(h), ['A1', 'A2'], name);
  }, [REMOVE]);
});

test('SCR-010 AR-04 ⑤ 전체 해제는 앞 바꾸기를 맞춘 뒤 DELETE를 보내 남는 좌석이 없다', async () => {
  await eachCase(async (change, did, name) => {
    const h = await stuck(change, did);
    await h.b.release();
    assert.deepEqual(calls(h), [change.call, 'DELETE h1'], name);
    assert.deepEqual(h.srv.look(), NO_HOLD, name);
    assert.deepEqual(screen(h), nothing({ kind: 'released' }), name);
    assert.deepEqual(releasedIds(h), ['A1', 'A2'], name);
  });
  // 남은 한 좌석을 지도에서 눌러 빼도 전체 해제다
  const last = await stuck(ADD);
  await press(last, 'A1');
  assert.deepEqual(calls(last), ['PATCH h1 +A2', 'DELETE h1']);
  assert.deepEqual(last.srv.look(), NO_HOLD);
  assert.deepEqual(screen(last), nothing({ kind: 'released' }));
});

test('SCR-010 AR-04 ⑥ 맞추기도 5xx로 끝나면 새 차이를 보내지 않고 되돌리며, 앞 바꾸기를 계속 기억해 그다음 동작에서 맞춘다', async () => {
  for (const [name, answers, times, waited] of [
    ['503 두 번', [unrecorded(down()), unrecorded(down())], 2, 2000],
    ['500 한 번', [unrecorded(crashed())], 1, 0],
    ['잃음 → 503 → 503', [unrecorded(LOST), unrecorded(down()), unrecorded(down())], 3, 2000],
    ['11초를 기다리라는 503', [unrecorded(down('11'))], 1, 0],
  ]) {
    for (const [what, act, next, after] of [
      ['A3 더하기', (h) => press(h, 'A3'), 'PATCH h1 +A3 -A2', holding(['A1', 'A3'])],
      ['전체 해제', (h) => h.b.release(), 'DELETE h1', nothing({ kind: 'released' })],
    ]) {
      const h = await stuck(ADD);
      h.script.push(...answers);
      await act(h);
      assert.deepEqual(calls(h), Array(times).fill(ADD.call), `${name} ${what}`);
      assertWaited(h, waited, `${name} ${what}`);
      assert.deepEqual(screen(h), holding(['A1'], ERROR), `${name} ${what}`);
      assert.deepEqual(releasedIds(h), [], `${name} ${what}`);
      mark(h);
      await act(h);
      assert.deepEqual(calls(h), [ADD.call, next], `${name} ${what}`);
      assert.deepEqual(screen(h), after, `${name} ${what}`);
      assert.deepEqual(h.srv.look(), after.held ? both(after.held) : NO_HOLD, `${name} ${what}`);
    }
  }
});

test('SCR-010 AR-04 ⑦ 맞춘 뒤 보낸 새 차이가 5xx면 맞춘 좌석으로 되돌리고, 앞 바꾸기 대신 그 차이를 기억한다', async () => {
  const h = await stuck(ADD);
  h.script.push(OK, unrecorded(crashed()));
  await press(h, 'A3');
  assert.deepEqual(calls(h), ['PATCH h1 +A2', 'PATCH h1 +A3 -A2']);
  assert.deepEqual(screen(h), holding(['A1', 'A2'], ERROR));
  mark(h);
  await press(h, 'A3');
  assert.deepEqual(calls(h), ['PATCH h1 +A3 -A2']);
  assert.deepEqual(screen(h), holding(['A1', 'A3']));
  assert.deepEqual(h.srv.look(), both(['A1', 'A3']));
  assert.deepEqual(releasedIds(h), ['A2']);
});

test('SCR-010 AR-04 ⑧ 맞추기가 503이면 바꾸기와 같이 기다려 한 번 다시 보내고, 되면 이어서 새 차이를 보낸다', async () => {
  for (const change of CHANGES) {
    const h = await stuck(change);
    h.script.push(unrecorded(down()));
    await press(h, 'A2');
    assert.deepEqual(calls(h), [change.call, change.call], change.name);
    assertWaited(h, 2000, change.name);
    assert.deepEqual(screen(h), holding(change.after), change.name);
    assert.deepEqual(h.srv.look(), both(change.after), change.name);
  }
  const h = await stuck(ADD);
  h.script.push(unrecorded(down()));
  await press(h, 'A3');
  assert.deepEqual(calls(h), [ADD.call, ADD.call, 'PATCH h1 +A3 -A2']);
  assert.deepEqual(screen(h), holding(['A1', 'A3']));
  assert.deepEqual(h.srv.look(), both(['A1', 'A3']));
});

test('SCR-010 AR-04 ⑨ 한 번 눌러 맞추기와 새 차이가 둘 다 503이면 각각 한 번씩 다시 보내 PATCH 4번으로 끝난다', async () => {
  for (const [change, diff, after] of [
    [ADD, 'PATCH h1 +A3 -A2', ['A1', 'A3']],
    [REMOVE, 'PATCH h1 +A3', ['A1', 'A3']],
    [SWAP, 'PATCH h1 +A3 -A2', ['A3']],
  ]) {
    const ok = await stuck(change);
    ok.script.push(unrecorded(down()), OK, unrecorded(down()));
    await press(ok, 'A3');
    assert.deepEqual(calls(ok), [change.call, change.call, diff, diff], change.name);
    assert.deepEqual(ok.waits, [2000, 2000], change.name);
    assert.deepEqual(screen(ok), holding(after), change.name);
    assert.deepEqual(ok.srv.look(), both(after), change.name);

    // 새 차이가 거듭 503이어도 4번에서 멈추고, 맞춘 좌석으로 되돌린 뒤 그 차이를 기억한다
    const failed = await stuck(change);
    failed.script.push(unrecorded(down()), OK, ...Array(CALL_CAP).fill(unrecorded(down())));
    await press(failed, 'A3');
    assert.deepEqual(calls(failed), [change.call, change.call, diff, diff], change.name);
    assert.deepEqual(failed.waits, [2000, 2000], change.name);
    assert.deepEqual(screen(failed), holding(change.after, ERROR), change.name);
    failed.script.length = 0;
    mark(failed);
    await press(failed, 'A3');
    assert.deepEqual(calls(failed), [diff], change.name);
    assert.deepEqual(screen(failed), holding(after), change.name);
    assert.deepEqual(failed.srv.look(), both(after), change.name);
  }
});

test('SCR-010 AR-04 ⑩ 맞춘 뒤 DELETE나 새 차이가 실패하면 맞춘 좌석으로 되돌리고, 앞 바꾸기는 다시 보내지 않는다', async () => {
  await eachCase(async (change, did, name) => {
    const h = await stuck(change, did);
    h.deletes.push(down());
    await h.b.release();
    assert.deepEqual(calls(h), [change.call, 'DELETE h1'], name);
    assert.deepEqual(screen(h), holding(change.after, ERROR), name);
    assert.deepEqual(h.srv.look(), both(change.after), name);
    assert.deepEqual(releasedIds(h), change.gone, name);
    mark(h);
    await h.b.release();
    assert.deepEqual(calls(h), ['DELETE h1'], name);
    assert.deepEqual(screen(h), nothing({ kind: 'released' }), name);
    assert.deepEqual(h.srv.look(), NO_HOLD, name);
  });
  // 새 차이의 5xx는 ⑦이 본다. 여기서는 4xx다
  const h = await stuck(ADD);
  h.script.push(OK, refused(problem(409, 'hold-in-payment')));
  await press(h, 'A3');
  assert.deepEqual(calls(h), ['PATCH h1 +A2', 'PATCH h1 +A3 -A2']);
  assert.deepEqual(screen(h), holding(['A1', 'A2'], { kind: 'in-payment' }));
  mark(h);
  await press(h, 'A3');
  assert.deepEqual(calls(h), ['PATCH h1 +A3']);
  assert.deepEqual(screen(h), holding(['A1', 'A2', 'A3']));
});

test('SCR-010 AR-04 ⑪ 맞추기의 답이 204(다른 탭이 남은 좌석을 뺌)면 홀드가 풀린 것이다. 바꾸는 중에 머물지 않고 그 홀드에 더 보내지 않는다', async () => {
  /** 빼기가 막힌 화면. 그사이 다른 탭이 A1을 빼, 앞 바꾸기(-A2)를 처리하면 서버에 남는 좌석이 없다 */
  const emptied = async () => {
    const h = await stuck(REMOVE, refused);
    h.srv.amend('h1', { remove: ['A1'] });
    return h;
  };
  const off = await emptied();
  await off.b.release();
  assert.deepEqual(calls(off), ['PATCH h1 -A2']);
  assert.deepEqual(screen(off), nothing({ kind: 'released' }));
  assert.deepEqual(off.srv.look(), NO_HOLD);

  const more = await emptied();
  await press(more, 'A3');
  assert.deepEqual(calls(more).filter((x) => x.includes('h1')), ['PATCH h1 -A2']);
  // 새로 누른 A3으로 새 홀드가 생기는지는 정하지 않았다(계획 '시험 이의' TO-6). 어느 쪽이든 화면·저장값·서버가 같다
  const s = screen(more);
  assert.notEqual(s.state, 'amending');
  for (const part of ['confirmed', 'held', 'saved', 'lit']) assert.deepEqual(s[part] ?? [], s.picks, part);
  assert.deepEqual(more.srv.look().seats, s.picks);
  assert.equal(more.srv.look().lists.h1, undefined);
});

const REHOLD_AT = '2026-11-09T12:00:20.000Z';
/** 홀드와 세션이 남고 앞 바꾸기를 지우는 4xx: [이름, 오류, 화면 안내, 다시 받게 할 좌석, 방금 놓은 좌석]. 오류 이름은 openapi의 문제 유형 목록에서 가져왔다. 423은 지우지 않아 따로 본다(⑦·⑧) */
const REFUSALS = [
  ['409 다른 분이 잡음', problem(409, 'seat-already-held', { suggestedSeats: ['A9'] }), { kind: 'lost', suggested: ['A9'] }, [['A2']], []],
  ['409 방금 놓은 좌석', problem(409, 'seat-recently-released', { recentlyReleasedSeats: ['A2'], reholdAvailableAt: REHOLD_AT }), { kind: 'recent', seats: ['A2'], availableAt: REHOLD_AT }, [], ['A2']],
  ['409 결제 중', problem(409, 'hold-in-payment'), { kind: 'in-payment' }, [], []],
  ['422 한도', problem(422, 'purchase-limit-exceeded'), { kind: 'limit' }, [], []],
  ['422 없는 좌석', problem(422, 'invalid-seat'), ERROR, [], []],
  ['410 판매 종료', problem(410, 'sale-ended'), ERROR, [], []],
];
/** 맞추기의 답으로만 보는 4xx를 더한 것(다시 보낸 답의 403 판매 정책은 후속이다, TO-5) */
const SETTLE_REFUSALS = [...REFUSALS, ['403 판매 정책', problem(403, 'sale-policy-denied')], ['400', problem(400, 'about:blank')]];
/** 구매 세션이 끝나는 답 */
const SESSION_OVER = [
  ['401', problem(401, 'purchase-session-ended')],
  ['403', problem(403, 'forbidden')],
];

test('SCR-010 AR-05 ① 다시 보낸 답이 4xx면 지금의 4xx 처리와 같고, 앞 바꾸기를 지워 다음 동작은 제 차이만 보낸다', async () => {
  for (const [name, error, notice, refreshed, released] of REFUSALS) {
    const h = await run(ADD, { patch: [refused(down()), refused(error)] });
    assert.deepEqual(calls(h), [ADD.call, ADD.call], name);
    assert.deepEqual(screen(h), holding(['A1'], notice, refreshed), name);
    assert.deepEqual(releasedIds(h), released, name);
    mark(h);
    await press(h, 'A3');
    assert.deepEqual(calls(h), ['PATCH h1 +A3'], name);
    assert.deepEqual(screen(h), holding(['A1', 'A3'], null, refreshed), name);
  }
  const gone = await run(ADD, { patch: [refused(down()), refused(problem(404, 'hold-not-found'))] });
  assert.deepEqual(calls(gone), [ADD.call, ADD.call]);
  assert.deepEqual(screen(gone), nothing({ kind: 'expired' }));
  for (const [name, error] of SESSION_OVER) {
    const h = await run(ADD, { patch: [refused(down()), refused(error)] });
    assert.deepEqual(calls(h), [ADD.call, ADD.call], name);
    assert.equal(h.b.actor.getSnapshot().value, 'ended', name);
  }
});

test('SCR-010 AR-05 ② 맞추기의 답이 4xx면 안내 없이 새 차이로 잇고, 앞 바꾸기는 다시 보내지 않는다. 409 seat-already-held에만 앞에서 더하려던 좌석의 구역을 다시 받게 한다', async () => {
  for (const [name, error, , refreshed = []] of SETTLE_REFUSALS) {
    const h = await stuck(ADD, refused);
    h.script.push(refused(error));
    await press(h, 'A3');
    assert.deepEqual(calls(h), [ADD.call, 'PATCH h1 +A3'], name);
    assert.deepEqual(screen(h), holding(['A1', 'A3'], null, refreshed), name);
    assert.deepEqual(h.srv.look(), both(['A1', 'A3']), name);
    mark(h);
    await press(h, 'A4');
    assert.deepEqual(calls(h), ['PATCH h1 +A4'], name);
  }
});

test('SCR-010 AR-05 ③ 앞에서 더하려던 좌석을 그사이 다른 분이 잡았으면 새로 누른 좌석은 잡고, 같은 좌석을 다시 누르면 경합 안내다', async () => {
  // 맞바꾸기에서 빼려던 A1의 구역은 다시 받지 않는다. 서버는 A1을 놓지 않았으므로 그대로 남는다
  for (const change of [ADD, SWAP]) {
    const other = await stuck(change, refused);
    other.srv.takenByOther('A2');
    await press(other, 'A3');
    assert.deepEqual(calls(other), [change.call, 'PATCH h1 +A3'], change.name);
    assert.deepEqual(screen(other), holding(['A1', 'A3'], null, [['A2']]), change.name);
    assert.deepEqual(other.srv.look(), { seats: ['A1', 'A2', 'A3'], lists: { h1: ['A1', 'A3'] } }, change.name);
    assert.deepEqual(releasedIds(other), [], change.name);
  }

  const same = await stuck(ADD, refused);
  same.srv.takenByOther('A2');
  await press(same, 'A2');
  assert.deepEqual({ ...screen(same), refreshed: [] }, holding(['A1'], { kind: 'lost', suggested: [] }));
  assert.ok(same.saved.refreshed.length > 0 && same.saved.refreshed.every((ids) => ids.join() === 'A2'), `다시 받게 한 좌석 ${JSON.stringify(same.saved.refreshed)}`);
});

test('SCR-010 AR-05 ④ 맞추기의 답이 404면 홀드 끝이고, 이름 있는 401과 403이면 세션 끝이다. 새 차이는 보내지 않는다', async () => {
  for (const change of [ADD, REMOVE]) {
    const h = await stuck(change);
    h.script.push(refused(problem(404, 'hold-not-found')));
    await press(h, 'A3');
    assert.deepEqual(calls(h), [change.call], change.name);
    assert.deepEqual(screen(h), nothing({ kind: 'expired' }), change.name);
  }
  for (const [name, error] of SESSION_OVER) {
    const h = await stuck(ADD);
    h.script.push(refused(error));
    await press(h, 'A3');
    assert.deepEqual(calls(h), [ADD.call], name);
    assert.equal(h.b.actor.getSnapshot().value, 'ended', name);
  }
});

test('SCR-010 AR-05 ⑤ 전체 해제 앞 맞추기의 답이 4xx여도 안내 없이 DELETE로 이어 홀드를 푼다', async () => {
  for (const [name, error, , refreshed = []] of SETTLE_REFUSALS) {
    const h = await stuck(ADD, refused);
    h.script.push(refused(error));
    await h.b.release();
    assert.deepEqual(calls(h), [ADD.call, 'DELETE h1'], name);
    assert.deepEqual(screen(h), { ...nothing({ kind: 'released' }), refreshed }, name);
    assert.deepEqual(h.srv.look(), NO_HOLD, name);
  }
});

test('SCR-010 AR-05 ⑥ 이름 없는 401이면 토큰을 한 번 갱신하고 같은 본문을 다시 보낸다. 갱신 뒤에도 401이거나 갱신이 거절되면 세션 끝이다', async () => {
  for (const change of [ADD, REMOVE]) {
    const resent = await run(change, { patch: [unrecorded(down()), refused(expiredCookie())] });
    assert.deepEqual(calls(resent), Array(3).fill(change.call), change.name);
    assert.equal(resent.refreshes, 1, change.name);
    assert.deepEqual(screen(resent), holding(change.after), change.name);
    assert.deepEqual(resent.srv.look(), both(change.after), change.name);

    const settling = await stuck(change);
    settling.script.push(refused(expiredCookie()));
    await press(settling, 'A3');
    assert.deepEqual(calls(settling), [change.call, change.call, change.nextCall], change.name);
    assert.equal(settling.refreshes, 1, change.name);
    assert.deepEqual(screen(settling), holding(change.nextAfter), change.name);
    assert.deepEqual(settling.srv.look(), both(change.nextAfter), change.name);
  }
  for (const [name, answers, refresh] of [
    ['갱신 뒤에도 401', [refused(expiredCookie()), refused(expiredCookie())], 'ok'],
    ['갱신이 거절됨', [refused(expiredCookie())], 'rejected'],
  ]) {
    const h = await stuck(ADD);
    h.refresh = refresh;
    h.script.push(...answers);
    await press(h, 'A3');
    assert.deepEqual(calls(h), Array(answers.length).fill(ADD.call), name);
    assert.equal(h.refreshes, 1, name);
    assert.equal(h.b.actor.getSnapshot().value, 'ended', name);
  }
});

test('SCR-010 AR-05 ⑦ 다시 보낸 답이 423(판매 일시정지)이면 되돌리고 오류를 알리되 앞 바꾸기를 지우지 않아, 재개 뒤 다음 동작에서 맞춘다', async () => {
  await eachCase(async (change, did, name) => {
    const h = await run(change, { patch: [did(down()), PAUSED] });
    assert.deepEqual(calls(h), [change.call, change.call], name);
    assert.deepEqual(screen(h), holding(change.before, ERROR), name);
    assert.deepEqual(releasedIds(h), [], name);
    h.srv.pause(false);
    await assertSettlesWithA3(h, change, name);
  });
  // 5xx 없이 처음부터 423이면 서버가 아무것도 하지 않았다: 앞 바꾸기로 기억하지 않는다
  const plain = await run(ADD, { patch: [PAUSED] });
  assert.deepEqual(calls(plain), [ADD.call]);
  assert.deepEqual(screen(plain), holding(['A1'], ERROR));
  plain.srv.pause(false);
  mark(plain);
  await press(plain, 'A3');
  assert.deepEqual(calls(plain), ['PATCH h1 +A3']);
});

test('SCR-010 AR-05 ⑧ 맞추기의 답이 423이면 새 차이를 보내지 않고 되돌리며 앞 바꾸기를 계속 기억한다. 전체 해제면 DELETE로 잇는다', async () => {
  await eachCase(async (change, did, name) => {
    const h = await stuck(change, did);
    h.srv.pause(true);
    for (const time of ['처음', '정지가 이어질 때 다시']) {
      mark(h);
      await press(h, 'A3');
      assert.deepEqual(calls(h), [change.call], `${name}, ${time}`);
      assert.deepEqual(h.waits, [], `${name}, ${time}`);
      assert.deepEqual(screen(h), holding(change.before, ERROR), `${name}, ${time}`);
      assert.deepEqual(releasedIds(h), [], `${name}, ${time}`);
    }
    h.srv.pause(false);
    await assertSettlesWithA3(h, change, name);
  });

  // 좌석만 바뀐 503이면 더한 좌석이 만료까지 남는다(계획 §4 '남는 빈틈'). 그래서 서버는 아무것도 하지 않은 503에서만 본다
  await eachCase(async (change, did, name) => {
    const h = await stuck(change, did);
    h.srv.pause(true);
    await h.b.release();
    assert.deepEqual(calls(h), [change.call, 'DELETE h1'], name);
    assert.deepEqual(screen(h), nothing({ kind: 'released' }), name);
    if (did === refused) assert.deepEqual(h.srv.look(), NO_HOLD, name);
    h.srv.pause(false);
    await assertFreshHold(h, name);
  }, [ADD, REMOVE]);

  // DELETE까지 실패하면 홀드가 이어지므로 앞 바꾸기도 그대로다
  const kept = await stuck(ADD);
  kept.srv.pause(true);
  kept.deletes.push(down());
  await kept.b.release();
  assert.deepEqual(calls(kept), [ADD.call, 'DELETE h1']);
  assert.deepEqual(screen(kept), holding(['A1'], ERROR));
  kept.srv.pause(false);
  await assertSettlesWithA3(kept, ADD, 'DELETE도 실패');
});

/** 다시 보내기를 기다리는 화면. during이 그사이 일어난 일이다 */
async function whileWaiting(change, did, during) {
  const sleepGate = gate();
  const { h, pressed } = await start(change, { patch: [did(down())], sleepGate });
  await settle();
  assert.equal(sleepGate.started, true, change.name);
  assert.deepEqual(calls(h), [change.call], change.name);
  const more = during(h);
  await settle();
  // 기다리는 동안에는 새로 누른 것도 보내지 않는다
  const before = structuredClone({ calls: calls(h), saved: h.saved });
  return { h, before, finish: () => (sleepGate.open(), Promise.all([pressed, more])) };
}

test('SCR-010 AR-06 ① 기다리는 사이 홀드가 만료되거나 예매를 그만두면 다시 보내지 않고 끝난 홀드를 되살리지 않는다', async () => {
  for (const change of CHANGES) {
    const expired = await whileWaiting(change, unrecorded, (h) => {
      h.srv.expire('h1');
      h.b.expire();
    });
    assert.deepEqual(screen(expired.h), nothing({ kind: 'expired' }), change.name);
    await expired.finish();
    assert.deepEqual(screen(expired.h), nothing({ kind: 'expired' }), change.name);
    assert.deepEqual({ calls: calls(expired.h), saved: expired.h.saved }, expired.before, change.name);
    assert.deepEqual(calls(expired.h), [change.call], change.name);

    const left = await whileWaiting(change, unrecorded, (h) => h.b.leave());
    await left.finish();
    assert.deepEqual({ calls: calls(left.h), saved: left.h.saved }, left.before, change.name);
    assert.deepEqual(calls(left.h), [change.call, 'LEAVE'], change.name);
    assert.equal(left.h.saved.hold, null, change.name);
  }
});

test('SCR-010 AR-06 ② 기다리는 사이 좌석을 더 누르면 같은 본문을 먼저 다시 보내고 그다음 차이를 보낸다. 누른 좌석을 잃지 않는다', async () => {
  for (const [name, change, ids, next, after, gone] of [
    ['A2를 더하는 사이 A3을 더 고름', ADD, ['A3'], ['PATCH h1 +A3'], ['A1', 'A2', 'A3'], []],
    ['A2를 더하는 사이 A2를 다시 뺌', ADD, ['A2'], ['PATCH h1 -A2'], ['A1'], ['A2']],
    ['A2를 더하는 사이 A1을 뺌', ADD, ['A1'], ['PATCH h1 -A1'], ['A2'], ['A1']],
    ['A2를 빼는 사이 A3을 고름', REMOVE, ['A3'], ['PATCH h1 +A3'], ['A1', 'A3'], ['A2']],
    ['A1을 A2로 바꾸는 사이 A3을 더 고름', SWAP, ['A3'], ['PATCH h1 +A3'], ['A2', 'A3'], ['A1']],
    ['A2를 더하는 사이 모두 뺌', ADD, ['A1', 'A2'], ['DELETE h1'], [], ['A1', 'A2']],
  ]) {
    for (const [what, did] of SERVER_DID) {
      const label = `${name}, 서버: ${what}`;
      const { h, before, finish } = await whileWaiting(change, did, (x) => Promise.all(ids.map((id) => press(x, id))));
      assert.deepEqual(before.calls, [change.call], label);
      await finish();
      assert.deepEqual(calls(h), [change.call, change.call, ...next], label);
      assert.deepEqual(screen(h), after.length > 0 ? holding(after) : nothing({ kind: 'released' }), label);
      assert.deepEqual(h.srv.look(), after.length > 0 ? both(after) : NO_HOLD, label);
      assert.deepEqual(releasedIds(h), gone, label);
    }
  }
});

test('SCR-010 AR-06 ③ 빼던 좌석을 기다리는 사이 다시 골라도, 서버가 30초 동안 받아 주지 않으므로 화면은 서버 좌석과 같게 끝난다', async () => {
  for (const [what, did] of SERVER_DID) {
    const { h, finish } = await whileWaiting(REMOVE, did, (x) => press(x, 'A2'));
    await finish();
    assert.deepEqual(calls(h).slice(0, 2), [REMOVE.call, REMOVE.call], what);
    // 안내(없음 또는 '방금 놓은 좌석')는 정하지 않았다
    assert.deepEqual({ ...screen(h), notice: null }, holding(['A1']), what);
    assert.deepEqual(h.srv.look(), both(['A1']), what);
  }
});

test('SCR-010 AR-06 ④ 맞추기를 다시 보내려고 기다리는 사이에도 같다: 만료되면 보내지 않고, 더 누른 좌석은 새 차이에 함께 싣는다', async () => {
  const waitingToSettle = async () => {
    const h = await stuck(ADD);
    const sleepGate = gate();
    h.sleepGate = sleepGate;
    h.script.push(unrecorded(down()));
    const pressed = press(h, 'A3');
    await settle();
    assert.equal(sleepGate.started, true);
    assert.deepEqual(calls(h), [ADD.call]);
    return { h, pressed, sleepGate };
  };
  const expired = await waitingToSettle();
  expired.h.srv.expire('h1');
  expired.h.b.expire();
  expired.sleepGate.open();
  await expired.pressed;
  assert.deepEqual(calls(expired.h), [ADD.call]);
  assert.deepEqual(screen(expired.h), nothing({ kind: 'expired' }));

  const more = await waitingToSettle();
  const pressed = press(more.h, 'A4');
  more.sleepGate.open();
  await Promise.all([more.pressed, pressed]);
  assert.deepEqual(calls(more.h), [ADD.call, ADD.call, 'PATCH h1 +A3,A4 -A2']);
  assert.deepEqual(screen(more.h), holding(['A1', 'A3', 'A4']));
  assert.deepEqual(more.h.srv.look(), both(['A1', 'A3', 'A4']));
});

test('SCR-010 AR-06 ⑤ 맞추는 사이 새로 누른 좌석을 다시 빼 선택이 옛 확정 좌석과 같아져도, 서버 좌석과 다르면 차이를 보낸다', async () => {
  for (const [change, diff] of [
    [ADD, ['PATCH h1 -A2']],
    // 앞에서 뺀 A2는 선택에서도 빠지므로 더 보낼 것이 없다
    [REMOVE, []],
  ]) {
    for (const moment of ['맞추기의 답을 기다리는 사이', '맞추기를 다시 보내려고 기다리는 사이']) {
      const name = `${change.name}, ${moment}`;
      const pause = gate();
      const waiting = moment === '맞추기를 다시 보내려고 기다리는 사이';
      const h = await stuck(change);
      if (waiting) h.sleepGate = pause;
      h.script.push(waiting ? unrecorded(down()) : (x) => pause.wait().then(() => OK(x)));
      const first = press(h, 'A3');
      await settle();
      assert.equal(pause.started, true, name);
      const undo = press(h, 'A3');
      pause.open();
      await Promise.all([first, undo]);
      assert.deepEqual(calls(h), [...Array(waiting ? 2 : 1).fill(change.call), ...diff], name);
      assert.deepEqual(screen(h), holding(['A1']), name);
      assert.deepEqual(h.srv.look(), both(['A1']), name);
      assert.deepEqual(releasedIds(h), ['A2'], name);
    }
  }
});

test('SCR-010 AR-07 ① 응답을 잃은 것과 5xx가 섞이면 PATCH는 많아야 3번이고, 성공하면 오류 없이 서버와 같다(GET 0번)', async () => {
  for (const change of CHANGES) {
    for (const [name, answers] of [
      ['잃음 → 503 → 성공', [unrecorded(LOST), unrecorded(down())]],
      ['503 → 잃음 → 성공', [unrecorded(down()), unrecorded(LOST)]],
      ['처리됐는데 잃음 → 503 → 성공', [applied(LOST), refused(down())]],
    ]) {
      const label = `${change.name}, ${name}`;
      const h = await run(change, { patch: answers });
      assert.deepEqual(calls(h), Array(3).fill(change.call), label);
      assertWaited(h, 2000, label);
      assert.deepEqual(screen(h), holding(change.after), label);
      assert.deepEqual(h.srv.look(), both(change.after), label);
      assert.deepEqual(releasedIds(h), change.gone, label);
    }
  }
});

test('SCR-010 AR-07 ② 5xx를 하나라도 받고 성공·4xx 없이 끝나면 GET을 보내지 않고 되돌린 뒤, 다음 동작에서 앞 바꾸기를 먼저 보낸다', async () => {
  for (const change of [ADD, REMOVE]) {
    for (const [name, errors, patches, waited] of [
      ['잃음 → 503 → 503', [LOST, down(), down()], 3, 2000],
      ['잃음 → 503 → 잃음', [LOST, down(), LOST], 3, 2000],
      ['503 → 잃음 → 잃음', [down(), LOST, LOST], 3, 2000],
      ['503 → 잃음 → 503', [down(), LOST, down()], 3, 2000],
      ['503 → 잃음 → 500', [down(), LOST, crashed()], 3, 2000],
      ['잃음 → 500', [LOST, crashed()], 2, 0],
      ['잃음 → 11초를 기다리라는 503', [LOST, down('11')], 2, 0],
    ]) {
      const label = `${change.name}, ${name}`;
      const h = await run(change, { patch: errors.map((e) => unrecorded(e)) });
      assert.deepEqual(calls(h), Array(patches).fill(change.call), label);
      assertWaited(h, waited, label);
      assert.deepEqual(screen(h), holding(change.before, ERROR), label);
      assert.deepEqual(releasedIds(h), [], label);
      mark(h);
      await press(h, 'A3');
      assert.deepEqual(calls(h), [change.call, change === ADD ? 'PATCH h1 +A3 -A2' : 'PATCH h1 +A3'], label);
      assert.deepEqual(screen(h), holding(['A1', 'A3']), label);
      assert.deepEqual(h.srv.look(), both(['A1', 'A3']), label);
    }
  }
});

test('SCR-010 AR-07 ③ 응답을 잃고 5xx를 받은 뒤 4xx면 끝난 답이라 지금의 4xx 처리와 같고 앞 바꾸기를 지운다', async () => {
  const h = await run(ADD, { patch: [refused(LOST), refused(down()), refused(problem(409, 'seat-already-held'))] });
  assert.deepEqual(calls(h), Array(3).fill(ADD.call));
  assert.deepEqual(screen(h), holding(['A1'], { kind: 'lost', suggested: [] }, [['A2']]));
  mark(h);
  await press(h, 'A3');
  assert.deepEqual(calls(h), ['PATCH h1 +A3']);
});

test('SCR-010 AR-07 ④ 5xx 없이 응답만 두 번 잃으면 지금처럼 기다리지 않고 다시 읽어 맞추고, 앞 바꾸기를 기억하지 않는다', async () => {
  const done = await run(ADD, { patch: [applied(LOST), applied(LOST)] });
  assert.deepEqual(calls(done), [ADD.call, ADD.call, 'GET h1']);
  assert.deepEqual(done.waits, []);
  assert.deepEqual(screen(done), holding(['A1', 'A2']));

  const missed = await run(ADD, { patch: [refused(LOST), refused(LOST)] });
  assert.deepEqual(calls(missed), [ADD.call, ADD.call, 'GET h1']);
  assert.deepEqual(screen(missed), holding(['A1'], ERROR));
  mark(missed);
  await press(missed, 'A3');
  assert.deepEqual(calls(missed), ['PATCH h1 +A3']);
  assert.deepEqual(screen(missed), holding(['A1', 'A3']));
});

test('SCR-010 AR-07 ⑤ 맞추기 차례는 5xx 없이 응답만 두 번 잃어도 GET을 보내지 않고(앞 차례의 5xx로 목록이 낡았을 수 있다) 되돌리며, 앞 바꾸기를 계속 기억해 다음 동작에서 맞춘다', async () => {
  await eachCase(async (change, did, label) => {
    for (const [what, act, next, after] of [
      ['A3 더하기', (h) => press(h, 'A3'), change === ADD ? 'PATCH h1 +A3 -A2' : 'PATCH h1 +A3', holding(['A1', 'A3'])],
      ['전체 해제', (h) => h.b.release(), 'DELETE h1', nothing({ kind: 'released' })],
    ]) {
      const name = `${label}, ${what}`;
      const h = await stuck(change);
      h.script.push(did(LOST), did(LOST));
      await act(h);
      assert.deepEqual(calls(h), [change.call, change.call], name);
      assert.deepEqual(h.waits, [], name);
      assert.deepEqual(screen(h), holding(change.before, ERROR), name);
      assert.deepEqual(releasedIds(h), [], name);
      mark(h);
      await act(h);
      assert.deepEqual(calls(h), [change.call, next], name);
      assert.deepEqual(screen(h), after, name);
      assert.deepEqual(h.srv.look(), after.held ? both(after.held) : NO_HOLD, name);
    }
  }, [ADD, REMOVE]);
});

test('SCR-010 AR-07 ⑥ 서버의 답이 아닌 실패(키 저장소 오류, 토큰 갱신의 일시 장애)로 끝나도, 5xx를 받은 차례와 맞추는 차례는 되돌리고 앞 바꾸기를 계속 기억한다', async () => {
  for (const change of CHANGES) {
    for (const [why, error, refresh] of [
      ['키 저장소 오류', new PurchaseKeyError('storage'), 'ok'],
      ['토큰 갱신의 일시 장애', expiredCookie(), 'unavailable'],
    ]) {
      const resent = await run(change, { patch: [unrecorded(down()), refused(error)], refresh });
      const settling = await stuck(change);
      settling.refresh = refresh;
      settling.script.push(refused(error));
      await press(settling, 'A3');
      const releasing = await stuck(change);
      releasing.refresh = refresh;
      releasing.script.push(refused(error));
      await releasing.b.release();
      for (const [where, h, times] of [
        ['다시 보낸 요청', resent, 2],
        ['좌석을 누른 동작의 맞추기', settling, 1],
        ['전체 해제의 맞추기', releasing, 1],
      ]) {
        const name = `${change.name}, ${where}, ${why}`;
        assert.deepEqual(calls(h), Array(times).fill(change.call), name);
        assert.deepEqual(screen(h), holding(change.before, ERROR), name);
        assert.deepEqual(releasedIds(h), [], name);
        h.refresh = 'ok';
        await assertSettlesWithA3(h, change, name);
      }
    }
  }
});

/** 앞 홀드가 끝난 화면에서 새 홀드를 만들고 좌석을 하나 더한다. 앞 홀드의 바꾸기는 어디에도 나가지 않는다 */
async function assertFreshHold(h, name) {
  mark(h);
  await press(h, 'A3');
  await press(h, 'A4');
  assert.deepEqual(calls(h), ['POST A3', 'PATCH h2 +A4'], name);
  assert.deepEqual(screen(h), holding(['A3', 'A4']), name);
  assert.equal(h.b.held().holdId, 'h2', name);
  assert.deepEqual(h.srv.look().lists.h2, ['A3', 'A4'], name);
}

test('SCR-010 AR-08 ① 홀드가 끝나 새 홀드를 만들면 앞 바꾸기를 보내지 않는다', async () => {
  const expired = await stuck(ADD);
  expired.srv.expire('h1');
  expired.b.expire();
  await assertFreshHold(expired, '만료');

  // 뺀 좌석이 목록에 남아 연장이 404다(계획 §1 표)
  const extended = await stuck(REMOVE);
  await extended.b.extend();
  assert.deepEqual(calls(extended), ['EXTEND h1']);
  assert.deepEqual(screen(extended), nothing({ kind: 'expired' }));
  await assertFreshHold(extended, '연장이 404');

  const gone = await stuck(ADD);
  gone.script.push(refused(problem(404, 'hold-not-found')));
  await press(gone, 'A3');
  assert.deepEqual(screen(gone), nothing({ kind: 'expired' }));
  await assertFreshHold(gone, '맞추기가 404');

  const released = await stuck(ADD);
  await released.b.release();
  assert.deepEqual(released.srv.look(), NO_HOLD);
  await assertFreshHold(released, '전체 해제');
});

test('SCR-010 AR-08 ② 다시 보내는 사이 홀드가 끝났으면, 늦게 온 5xx를 새 홀드의 앞 바꾸기로 기억하지 않는다', async () => {
  // 기다리는 사이 만료되고 새 좌석을 골랐다: 기다림이 끝나면 새 홀드만 만든다
  const waiting = await whileWaiting(ADD, unrecorded, (x) => {
    x.srv.expire('h1');
    x.b.expire();
    return press(x, 'A3');
  });
  await waiting.finish();
  assert.deepEqual(calls(waiting.h), [ADD.call, 'POST A3']);
  assert.deepEqual(screen(waiting.h), holding(['A3']));
  mark(waiting.h);
  await press(waiting.h, 'A4');
  assert.deepEqual(calls(waiting.h), ['PATCH h2 +A4']);

  // 둘째 답을 기다리는 사이 만료됐다. 답은 그 뒤에 온다
  for (const [name, error] of [
    ['503', down()],
    ['500', crashed()],
    ['응답 잃음', LOST],
  ]) {
    const answer = gate();
    const { h, pressed } = await start(ADD, { patch: [unrecorded(down()), () => answer.wait().then(refused(error))] });
    await settle();
    assert.equal(answer.started, true, name);
    h.srv.expire('h1');
    h.b.expire();
    answer.open();
    await pressed;
    assert.deepEqual(calls(h), [ADD.call, ADD.call], `${name}: 끝난 홀드에 더 보내지 않는다`);
    assert.deepEqual(screen(h), nothing({ kind: 'expired' }), name);
    await assertFreshHold(h, name);
  }
});

test('SCR-010 AR-08 ③ 연장이 되어 같은 홀드가 이어지면 앞 바꾸기를 계속 기억한다', async () => {
  await eachCase(async (change, did, name) => {
    // 뺀 좌석이 목록에 남으면 연장이 404다(①이 본다)
    if (did === unrecorded && change !== ADD) return;
    const h = await stuck(change, did);
    await h.b.extend();
    assert.deepEqual(calls(h), ['EXTEND h1'], name);
    assert.equal(h.b.actor.getSnapshot().context.extended, true, name);
    await assertSettlesWithA3(h, change, name);
  });
});
