// 좌석 바꾸기(PATCH) 시험이 함께 쓰는 가짜 서버와 도우미. amend-503·amend-read-back이 가져온다(시험 파일이 아니다).
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
export const { ApiError } = await import('@peaket/api-client');
export const { PurchaseKeyError } = await import('@peaket/api-client/purchase');
const { createBooking } = await import('./booking-runtime.ts');

export const DATE = 'Mon, 09 Nov 2026 12:00:00 GMT';
export const NOW = Date.parse(DATE);
export const EXPIRES_AT = '2026-11-09T12:07:00.000Z';
/** 3분 연장한 뒤의 만료(docs/features/seat-hold.md §3) */
export const EXTENDED_AT = '2026-11-09T12:10:00.000Z';
export const PRICE = { A1: 110_000, A2: 99_000, A3: 88_000, A4: 77_000 };
export const sorted = (ids) => [...new Set(ids)].sort();
export const problem = (status, type, { retryAfter = null, date = DATE, ...extensions } = {}) => new ApiError(status, { status, type, ...extensions }, retryAfter, date);

/**
 * 가짜 서버. 좌석(좌석 Redis)과 목록(구매 세션의 홀드 좌석 목록)을 따로 든다. 조회·바꾸기·해제·연장은 목록에서 좌석을 읽는다.
 * 그래서 '좌석만 바꾸고 목록은 못 고침'도 만들 수 있는데, 이것은 ADR-0512 앞 서버의 동작이다. 지금 서버는 좌석과 목록을 Lua 한 번으로 함께 바꿔
 * 이런 어긋남이 생기지 않으므로, 조회가 끼는 시험에는 쓰지 않는다(SERVER_FACTS). 원본은 services/purchase-svc의 manage-holds.ts와 hold-lifecycle-lua.ts이고, 지금 서버의 답을 실제 Valkey로 확인하는
 * 짝은 services/purchase-svc/test-int/hold-list.int.test.ts의 HL-02다.
 */
export function seatServer() {
  /** 좌석 → 잡은 홀드 */
  const seats = new Map();
  /** 홀드 → 목록에 적힌 좌석 */
  const lists = new Map();
  /** 놓은 지 30초가 지나지 않은 좌석 */
  const recent = new Set();
  /** 한 번 연장한 홀드 */
  const extended = new Set();
  let made = 0;
  let paused = false;
  let frozen = false;
  const gone = () => problem(404, 'hold-not-found');
  /** 시간이 멈춘 홀드는 바꾸기·연장·해제가 모두 409다(hold-lifecycle-lua.ts의 PINNED) */
  const refusePinned = () => {
    if (frozen) throw problem(409, 'hold-in-payment');
  };
  const body = (holdId, ids) => ({
    holdId,
    seatIds: [...ids],
    expiresAt: extended.has(holdId) ? EXTENDED_AT : EXPIRES_AT,
    extendable: !extended.has(holdId),
    ...(frozen ? { frozen: true } : {}),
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
  const read = (holdId) => {
    const ids = listed(holdId);
    if (ids.some((id) => seats.get(id) !== holdId)) throw gone();
    return body(holdId, ids);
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
      refusePinned();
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
    /** 연장은 홀드마다 한 번이다. 두 번째는 409다 */
    extend(holdId) {
      read(holdId);
      refusePinned();
      if (extended.has(holdId)) throw problem(409, 'hold-already-extended');
      extended.add(holdId);
      return read(holdId);
    },
    release(holdId) {
      listed(holdId);
      refusePinned();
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
    /** 결제 정지로 홀드의 시간이 멈추거나 다시 흐른다(ADR-0254) */
    freeze: (on) => void (frozen = on),
    /** 다른 사람이 좌석을 잡았다 */
    takenByOther: (id) => void seats.set(id, 'other'),
    look: () => ({ seats: sorted(seats.keys()), lists: Object.fromEntries(lists) }),
  };
}

// ---- 요청 하나의 답(PATCH·GET·EXTEND). apply는 서버가 그 요청을 제대로 처리한 답이다 ----
export const OK = ({ apply }) => apply();
/** 좌석만 바꾸고 목록 쓰기에 실패했다(계획 §1 표) */
export const unrecorded = (error) => ({ apply }) => {
  apply({ record: false });
  throw error;
};
/** 아무것도 하지 않았다 */
export const refused = (error) => () => {
  throw error;
};
/** 좌석과 목록을 모두 바꾸고 답만 제대로 주지 못했다 */
export const applied = (error) => ({ apply }) => {
  apply();
  throw error;
};
/** 이 요청부터 판매가 멈췄다(423). 시험이 다시 열 때까지 이어진다 */
export const PAUSED = ({ srv, apply }) => {
  srv.pause(true);
  return apply();
};
/** 5xx를 답한 서버가 실제로 한 일. 화면은 셋을 가르지 못한다 */
export const SERVER_DID = [
  ['좌석만 바꾸고 목록은 못 고침', unrecorded],
  ['아무것도 하지 않음', refused],
  ['모두 바꾸고 답만 못 줌', applied],
];
/** 지금 서버가 할 수 있는 일(ADR-0512: 좌석과 목록을 함께 바꾼다). 조회가 끼는 시험은 이 둘만 쓴다 */
export const SERVER_FACTS = SERVER_DID.filter(([, did]) => did !== unrecorded);
export const LOST = new Error('network');
/** 좌석 Redis 일시 장애의 503에는 Retry-After 2초가 붙는다(실제 서버는 hold-list.int.test.ts의 HL-02가 확인한다). 504 deadline-exceeded에는 없다(hold-error.ts) */
export const down = (retryAfter = '2', date = DATE) => problem(503, 'seat-store-unavailable', { retryAfter, date });
export const late = (retryAfter = null) => problem(504, 'deadline-exceeded', { retryAfter });
export const crashed = (retryAfter = null) => problem(500, 'about:blank', { retryAfter });
export const badGateway = (retryAfter = null) => problem(502, 'about:blank', { retryAfter });
/** 이름 없는 401: 팬 쿠키가 만료됐다. 토큰을 한 번 갱신하고 다시 보낸다(docs/frontend.md §4.1 '401') */
export const expiredCookie = () => problem(401, 'about:blank');

/** 답이나 기다림을 시험이 open()할 때까지 붙든다. 연 뒤에는 다시 붙들지 않는다(또 기다리는 틀린 실행부에서도 시험이 멈추지 않는다) */
export function gate() {
  let open;
  const opened = new Promise((resolve) => (open = resolve));
  const g = { started: false, open };
  g.wait = () => {
    g.started = true;
    return opened;
  };
  return g;
}
/** g를 열 때까지 답을 붙든다 */
export const slowly = (g, answer) => (x) => g.wait().then(() => answer(x));
/** 가짜 서버는 타이머를 쓰지 않아, 한 번이면 이어진 요청이 모두 끝난다 */
export const settle = () => new Promise((f) => setImmediate(f));

/** 표시를 남긴 뒤 가짜 서버가 받아 주는 요청 수. 시험이 기대하는 가장 긴 경우(4번)보다 넉넉하다 */
export const CALL_CAP = 20;
export const VERB = { createEventHold: 'POST', updateHoldSeats: 'PATCH', getHold: 'GET', deleteHold: 'DELETE', createHoldExtension: 'EXTEND', deleteEventPurchaseSession: 'LEAVE' };
/** 요청 하나를 'PATCH h1 +A3 -A2' 꼴로 적는다(+는 add, -는 remove, 빈 배열을 실으면 기호만 남는다) */
export function textOf({ op, params, body }) {
  if (op === 'createEventHold') return `POST ${body.auto ? 'auto' : body.seatIds}`;
  const change = [body?.add && `+${body.add}`, body?.remove && `-${body.remove}`];
  return [VERB[op] ?? op, params?.holdId, ...change].filter((x) => x !== undefined).join(' ');
}

/**
 * 화면 하나: 실행부와 가짜 서버. patch는 PATCH가 온 차례대로 쓰는 답이고, 다 쓰면 서버가 제대로 답한다.
 * 기다림(sleep)은 적기만 하고 바로 끝낸다. sleepGate를 두면 시험이 풀 때까지 붙든다. defaultTiming이면 운영처럼 sleep·random을 주지 않는다.
 * reads는 GET, extensions는 EXTEND, deletes는 DELETE가 온 차례대로 쓰는 답이고, 다 쓰면 서버가 제대로 답한다. refresh는 토큰 갱신의 결과다.
 * creates는 POST, leaves는 LEAVE의 답이다. refreshGate를 두면 토큰 갱신을 시험이 풀 때까지 붙든다. savedHoldId는 되살릴 홀드다.
 * 요청이 CALL_CAP을 넘으면 404로 끝낸다: 고리가 끝나지 않는 실행부에서도 시험이 멈추지 않고 요청 단언으로 실패한다.
 */
export function openScreen({ patch = [], reads = [], random = 0, sleepGate, createGate, defaultTiming = false, refresh = 'ok', savedHoldId } = {}) {
  const h = {
    srv: seatServer(),
    script: [...patch],
    reads: [...reads],
    extensions: [],
    creates: [],
    leaves: [],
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
      return (h.creates.shift() ?? OK)({ srv: h.srv, apply: () => h.srv.create(body.auto ? ['A1', 'A2'] : body.seatIds) });
    },
    updateHoldSeats: ({ params, body }) => (h.script.shift() ?? OK)({ srv: h.srv, apply: (o) => h.srv.amend(params.holdId, body, o) }),
    getHold: ({ params }) => (h.reads.shift() ?? OK)({ srv: h.srv, apply: () => h.srv.read(params.holdId) }),
    deleteHold: ({ params }) => (h.deletes.shift() ?? OK)({ srv: h.srv, apply: () => h.srv.release(params.holdId) }),
    createHoldExtension: ({ params }) => (h.extensions.shift() ?? OK)({ srv: h.srv, apply: () => h.srv.extend(params.holdId) }),
    deleteEventPurchaseSession: () => (h.leaves.shift() ?? OK)({ srv: h.srv, apply: () => h.srv.expire('h1') }),
  };
  h.b = createBooking({
    eventId: 'e1',
    session: h.session,
    client: {
      async send(op, o = {}) {
        const call = { op: op.operationId, ...structuredClone({ params: o.params, body: o.body }), purchase: o.purchase, headers: o.headers };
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
      await h.refreshGate?.wait();
      return h.refresh;
    },
    limit: 4,
    saveHold: (hold) => {
      h.saved.hold = hold;
    },
    clearHold: () => {
      h.saved.hold = null;
    },
    savedHoldId: () => savedHoldId,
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
export function mark(h) {
  h.from = h.log.length;
  h.mapFrom = h.saved.map.length;
  h.waits.length = 0;
}
/** 시험의 좌석 A1~A4는 지도 번호가 1~4다 */
export const press = (h, id) => h.b.pick({ seatId: id, label: id, tier: 'R' }, Number(id.slice(1)));
export const calls = (h) => h.log.slice(h.from).map(textOf);

/** 지도에 내 좌석으로 켜진 좌석: 지도에 보낸 뒤집기와 켜기·끄기를 차례대로 적용한다 */
export function litSeats(h) {
  const on = new Set();
  const set = (id, want) => (want ? on.add(id) : on.delete(id));
  for (const m of h.saved.map) {
    if (m.toggle) set(m.toggle, !on.has(m.toggle));
    else for (const id of m.mine) set(id, m.on);
  }
  return sorted(on);
}
/** 사람이 보는 화면과 저장값: 상태, 고른 좌석, 확정 좌석, 홀드, 저장한 홀드, 지도에 켜진 좌석, 안내, 다시 받게 한 구역의 좌석 */
export function screen(h) {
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
export const holding = (ids, notice = null, refreshed = []) => ({ state: 'held', picks: ids, confirmed: ids, held: ids, saved: ids, lit: ids, notice, refreshed });
export const nothing = (notice) => ({ state: 'selecting', picks: [], confirmed: [], held: null, saved: null, lit: [], notice, refreshed: [] });
export const ERROR = { kind: 'error' };
/** 좌석과 목록이 같다 */
export const both = (ids, holdId = 'h1') => ({ seats: ids, lists: { [holdId]: ids } });
export const NO_HOLD = { seats: [], lists: {} };
/** 방금 놓은 좌석으로 표시한 좌석 */
export const releasedIds = (h) => sorted(h.saved.released.map((x) => x.seatId));
/** 놓은 좌석의 다시 잡기 시각은 모두 30초 뒤다 */
export const assertReheldIn30s = (h, name) => assert.deepEqual(h.saved.released.filter((x) => x.untilMs !== NOW + 30_000), [], name);

export const near = (actual, expected, name) => assert.ok(Math.abs(actual - expected) < 1, `${name}: 기다림 ${actual}ms, 기대 ${expected}ms`);
/** 정한 만큼 기다렸다. 0이면 기다림을 아예 부르지 않아도 된다 */
export const assertWaited = (h, ms, name) => {
  assert.ok(h.waits.length <= 1, `${name}: 기다림 ${h.waits.length}번`);
  near(h.waits[0] ?? 0, ms, name);
};

/**
 * 세 가지 바꾸기. before는 잡아 둔 좌석, after는 서버가 처리한 뒤 좌석, gone은 빠지는 좌석이다. 모두 A2를 눌러 만든다.
 * nextCall·nextAfter는 이 바꾸기를 맞춘 뒤 A3을 더할 때 보낼 새 차이와 그 뒤 좌석이다.
 * 맞바꾸기는 첫 홀드의 답을 기다리는 사이 A1을 빼고 A2를 골라, 더하기와 빼기를 PATCH 하나에 싣는다.
 */
/** 다시 읽기 */
export const GET = 'GET h1';
export const ADD = { name: '더하기', before: ['A1'], call: 'PATCH h1 +A2', after: ['A1', 'A2'], gone: [], nextCall: 'PATCH h1 +A3 -A2', nextAfter: ['A1', 'A3'] };
export const REMOVE = { name: '빼기', before: ['A1', 'A2'], call: 'PATCH h1 -A2', after: ['A1'], gone: ['A2'], nextCall: 'PATCH h1 +A3', nextAfter: ['A1', 'A3'] };
export const SWAP = { name: '맞바꾸기', before: ['A1'], call: 'PATCH h1 +A2 -A1', after: ['A2'], gone: ['A1'], nextCall: 'PATCH h1 +A3 -A2', nextAfter: ['A3'] };
export const CHANGES = [ADD, REMOVE, SWAP];

/** 바꾸기를 시작한다. 돌려준 pressed는 화면이 그 동작을 끝낼 때 끝난다 */
export async function start(change, { patch, ...o } = {}) {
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
export async function run(change, o) {
  const { h, pressed } = await start(change, o);
  await pressed;
  return h;
}
/** 바꾸기가 500으로 끝나고 다시 읽기도 실패해 앞 바꾸기를 기억한 화면(500은 자동으로 다시 보내지 않아 PATCH 1번이다, ADR-0513 결정 2) */
export async function stuck(change, did = applied) {
  const h = await run(change, { patch: [did(crashed())], reads: [refused(LOST)] });
  assert.deepEqual(calls(h), [change.call, GET]);
  assert.deepEqual(screen(h), holding(change.before, ERROR));
  mark(h);
  return h;
}
/** 되돌린 화면이 앞 바꾸기를 기억한다: A3을 누르면 앞 바꾸기를 먼저 보내 맞춘 뒤 새 차이를 보내고, 화면과 서버가 같다 */
export async function assertSettlesWithA3(h, change, name) {
  mark(h);
  await press(h, 'A3');
  assert.deepEqual(calls(h), [change.call, change.nextCall], name);
  assert.deepEqual(screen(h), holding(change.nextAfter), name);
  assert.deepEqual(h.srv.look(), both(change.nextAfter), name);
}
/** 세 가지 바꾸기 × 서버가 한 일. 조회가 끼지 않는 시험은 SERVER_DID를 준다 */
export async function eachCase(check, changes = CHANGES, dids = SERVER_FACTS) {
  for (const change of changes) for (const [what, did] of dids) await check(change, did, `${change.name}, 서버: ${what}`);
}

export const REHOLD_AT = '2026-11-09T12:00:20.000Z';
/** 홀드와 세션이 남고 앞 바꾸기를 지우는 4xx: [이름, 오류, 화면 안내, 다시 받게 할 좌석, 방금 놓은 좌석]. 오류 이름은 openapi의 문제 유형 목록에서 가져왔다. 423은 지우지 않아 따로 본다(⑦·⑧) */
export const REFUSALS = [
  ['409 다른 분이 잡음', problem(409, 'seat-already-held', { suggestedSeats: ['A9'] }), { kind: 'lost', suggested: ['A9'] }, [['A2']], []],
  ['409 방금 놓은 좌석', problem(409, 'seat-recently-released', { recentlyReleasedSeats: ['A2'], reholdAvailableAt: REHOLD_AT }), { kind: 'recent', seats: ['A2'], availableAt: REHOLD_AT }, [], ['A2']],
  ['409 결제 중', problem(409, 'hold-in-payment'), { kind: 'in-payment' }, [], []],
  ['422 한도', problem(422, 'purchase-limit-exceeded'), { kind: 'limit' }, [], []],
  ['422 없는 좌석', problem(422, 'invalid-seat'), ERROR, [], []],
  ['410 판매 종료', problem(410, 'sale-ended'), ERROR, [], []],
];
/** 맞추기의 답으로만 보는 4xx를 더한 것(다시 보낸 답의 403 판매 정책은 hold-false-end의 HE-02 ①이 본다) */
export const SETTLE_REFUSALS = [...REFUSALS, ['403 판매 정책', problem(403, 'sale-policy-denied')], ['400', problem(400, 'about:blank')]];
/** 구매 세션이 끝나는 답 */
export const SESSION_OVER = [
  ['401', problem(401, 'purchase-session-ended')],
  ['403', problem(403, 'forbidden')],
];

/** 앞 홀드가 끝난 화면에서 새 홀드를 만들고 좌석을 하나 더한다. 앞 홀드의 바꾸기는 어디에도 나가지 않는다 */
export async function assertFreshHold(h, name) {
  mark(h);
  await press(h, 'A3');
  await press(h, 'A4');
  assert.deepEqual(calls(h), ['POST A3', 'PATCH h2 +A4'], name);
  assert.deepEqual(screen(h), holding(['A3', 'A4']), name);
  assert.equal(h.b.held().holdId, 'h2', name);
  assert.deepEqual(h.srv.look().lists.h2, ['A3', 'A4'], name);
}
