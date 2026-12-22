// 좌석 클릭 즉시 홀드·수정·해제와 방금 놓은 좌석(docs/frontend.md §4.2.2 6·7행). 실행부를 가짜 API로 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { register } from 'node:module';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { ApiError } = await import('@peaket/api-client');
const { createBooking, REHOLD_WAIT_MS } = await import('./booking-runtime.ts');

const hold = (over = {}) => ({ holdId: 'h1', seatIds: ['A1'], expiresAt: '2026-11-09T12:07:00.000Z', extendable: true, ...over });
const seat = (id = 'A1') => ({ seatId: id, label: id, tier: 'R' });
const opId = (op) => String(op?.operationId ?? op);

const harnessRefresh = { value: 'ok' };
/**
 * 실행부(booking-runtime)를 가짜 API와 가짜 저장소로 돌린다.
 * respond가 op·옵션을 받아 응답 본문을 정하고, 모은 log로 몇 번 어떤 순서로 불렀는지 본다.
 * 응답 Date 머리는 실행부가 서버 시각을 읽는 자리라 고정값을 넣는다.
 */
function harness(respond) {
  const log = [];
  const saved = { id: 'h1', cleared: 0, mine: [], released: [], toggles: [], initial: [], refreshed: [], map: [] };
  const client = {
    async send(op, o = {}) {
      log.push({ op: opId(op), o });
      const r = await respond(op, o);
      return { data: r, headers: new Headers({ date: 'Mon, 09 Nov 2026 12:00:00 GMT' }) };
    },
  };
  const b = createBooking({
    eventId: 'e1',
    session: { clientPublicKey: 'k', end: async () => {} },
    client,
    toggleOnMap: (i) => {
      saved.toggles.push(i);
      saved.map.push({ toggle: i });
    },
    refreshToken: async () => harnessRefresh.value,
    limit: 4,
    saveHold: (h) => {
      saved.saved = h;
    },
    clearHold: () => {
      saved.cleared += 1;
    },
    now: () => 1000,
    wall: () => Date.parse('2026-11-09T12:00:00.000Z'),
    admissionToken: 'tok',
    savedHoldId: () => saved.id,
    savedHoldSeatIds: () => saved.initial,
    setMineOnMap: (ids, on) => {
      saved.mine.push([ids, on]);
      saved.map.push({ mine: [...ids], on });
    },
    markReleasedOnMap: (s) => saved.released.push(...s),
    refreshSeatsOnMap: (ids) => saved.refreshed.push([...ids]),
  });
  return { b, log, saved };
}
const apiError = (status, type) => new ApiError(status, { status, type }, null, null);

/** 가짜 서버: 홀드 하나를 들고 create/update/delete/get/extend를 좌석 집합에 맞게 답한다 */
function serverRespond(initial = ['A1'], hooks = {}) {
  const state = { hold: hold({ seatIds: [...initial] }) };
  const respond = async (op, o) => {
    const id = opId(op);
    if (hooks[id]) {
      const r = await hooks[id](op, o, state);
      if (r !== undefined) return r;
    }
    if (id === 'createEventHold') return { ...state.hold, seatIds: [...(o.body?.seatIds ?? [])] };
    if (id === 'updateHoldSeats') {
      const ids = new Set(state.hold.seatIds);
      for (const x of o.body?.remove ?? []) ids.delete(x);
      for (const x of o.body?.add ?? []) ids.add(x);
      state.hold = { ...state.hold, seatIds: [...ids].sort() };
      return state.hold;
    }
    if (id === 'deleteHold') {
      state.hold = null;
      return null;
    }
    if (id === 'getHold') return state.hold ?? hold();
    if (id === 'createHoldExtension') return { ...state.hold, extendable: false };
    return state.hold ?? hold();
  };
  return { state, respond };
}

test('SCR-010 클릭만으로 첫 좌석을 홀드하고 다음 좌석은 같은 홀드에 추가한다', async () => {
  const srv = serverRespond();
  const { b, log, saved } = harness(srv.respond);
  await b.pick(seat('A1'), 1);
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.deepEqual(log.map((x) => x.op), ['createEventHold']);
  assert.deepEqual(log[0].o.body, { seatIds: ['A1'] });
  await b.pick(seat('A2'), 2);
  await b.pick(seat('A3'), 3);
  assert.deepEqual(log.map((x) => x.op), ['createEventHold', 'updateHoldSeats', 'updateHoldSeats']);
  assert.deepEqual(log[1].o.body, { add: ['A2'] });
  assert.deepEqual(log[2].o.body, { add: ['A3'] });
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.deepEqual(b.held().seatIds, ['A1', 'A2', 'A3']);
  assert.deepEqual(saved.saved.seatIds, ['A1', 'A2', 'A3']);
  assert.deepEqual(saved.toggles, [1, 2, 3]);
});

test('SCR-010 고른 좌석이 한도에 닿으면 더 고르지 않고 한도 안내를 띄운다', async () => {
  const srv = serverRespond();
  const { b, log, saved } = harness(srv.respond);
  for (let i = 1; i <= 4; i += 1) await b.pick(seat(`A${i}`), i);
  assert.equal(b.actor.getSnapshot().context.picks.length, 4);
  assert.equal(log.length, 4);
  await b.pick(seat('A5'), 5);
  assert.equal(b.actor.getSnapshot().context.picks.length, 4);
  assert.deepEqual(b.actor.getSnapshot().context.notice, { kind: 'limit' });
  assert.equal(log.length, 4);
  assert.deepEqual(saved.toggles, [1, 2, 3, 4]);
});

test('SCR-010 내 좌석을 다시 클릭하면 즉시 홀드에서 빼고, 마지막 좌석이면 해제한다', async () => {
  const srv = serverRespond();
  const { b, log, saved } = harness(srv.respond);
  await b.pick(seat('A1'), 1);
  await b.pick(seat('A2'), 2);
  await b.pick(seat('A1'), 1);
  assert.deepEqual(log.map((x) => x.op), ['createEventHold', 'updateHoldSeats', 'updateHoldSeats']);
  assert.deepEqual(log[2].o.body, { remove: ['A1'] });
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.deepEqual(b.held().seatIds, ['A2']);
  assert.deepEqual(b.actor.getSnapshot().context.picks.map((p) => p.seatId), ['A2']);
  assert.equal(saved.released[0].seatId, 'A1');
  await b.pick(seat('A2'), 2);
  assert.equal(log.at(-1).op, 'deleteHold');
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  assert.deepEqual(b.actor.getSnapshot().context.picks, []);
  assert.equal(b.actor.getSnapshot().context.notice.kind, 'released');
  assert.equal(saved.cleared, 1);
  assert.deepEqual(saved.toggles, [1, 2, 1, 2]);
});

test('SCR-010 추가 좌석이 경합하면 기존 확정 홀드는 그대로 두고 선택만 되돌린다', async () => {
  const srv = serverRespond(['A1'], {
    updateHoldSeats: async () => {
      throw apiError(409, 'seat-already-held');
    },
  });
  const { b, saved } = harness(srv.respond);
  await b.pick(seat('A1'), 1);
  await b.pick(seat('A2'), 2);
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.deepEqual(b.actor.getSnapshot().context.picks.map((p) => p.seatId), ['A1']);
  assert.deepEqual(b.actor.getSnapshot().context.notice, { kind: 'lost', suggested: [] });
  assert.deepEqual(b.held().seatIds, ['A1']);
  assert.deepEqual(saved.toggles, [1, 2, 2]);
});

test('SCR-010 빠르게 여러 번 클릭해도 직렬화해 최종 좌석 집합으로 수렴한다', async () => {
  const answers = [];
  const srv = serverRespond();
  const { b, log } = harness(async (op, o) => {
    if (opId(op) === 'createEventHold') {
      await new Promise((f) => {
        answers.push(f);
      });
    }
    return srv.respond(op, o);
  });
  const p1 = b.pick(seat('A1'), 1);
  const p2 = b.pick(seat('A2'), 2);
  const p3 = b.pick(seat('A3'), 3);
  answers.shift()();
  await Promise.all([p1, p2, p3]);
  assert.deepEqual(log.map((x) => x.op), ['createEventHold', 'updateHoldSeats']);
  assert.deepEqual(log[1].o.body, { add: ['A2', 'A3'] });
  assert.deepEqual(b.held().seatIds, ['A1', 'A2', 'A3']);
});

test('HOT-356 새로고침: 저장한 홀드를 다시 읽어 held로 돌아오고 지도에 내 좌석을 표시한다', async () => {
  const srv = serverRespond();
  const { b, saved } = harness(srv.respond);
  await b.restore();
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.deepEqual(saved.mine, [[['A1'], true]]);
  assert.equal(b.held().holdId, 'h1');
  assert.deepEqual(b.actor.getSnapshot().context.picks.map((p) => p.seatId), ['A1']);
});

test('HOT-356 새로고침: 서버에 없으면(404) 저장값을 지우고 고르기로 남는다', async () => {
  const { b, saved } = harness(async () => {
    throw apiError(404, 'hold-not-found');
  });
  saved.initial = ['A1'];
  await b.restore();
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  assert.equal(saved.cleared, 1);
  assert.deepEqual(saved.mine, [[['A1'], false]]);
});

test('FIX-seat-mine 복원한 홀드에 없는 저장 좌석 표시는 끄고 복원 좌석은 켠다', async () => {
  const srv = serverRespond(['A1']);
  const { b, saved } = harness(srv.respond);
  saved.initial = ['A1', 'A2'];
  await b.restore();
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.deepEqual(saved.mine, [[['A2'], false], [['A1'], true]]);
});

test('HOT-356 새로고침: 일시 장애가 이어지면 영원히 멈추지 않고 안내를 띄운다', async () => {
  let calls = 0;
  const { b, saved } = harness(async () => {
    calls += 1;
    throw apiError(503, 'seat-store-unavailable');
  });
  saved.initial = ['A1'];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (f) => realSetTimeout(f, 0);
  try {
    await b.restore();
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.equal(calls, 4);
  assert.deepEqual(b.actor.getSnapshot().context.notice, { kind: 'error' });
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  assert.deepEqual(saved.mine, [[['A1'], false]]);
});

test('HOT-356 연장: 200이면 서버의 새 만료로 맞추고 연장 표시가 켜진다', async () => {
  const srv = serverRespond();
  const { b } = harness(async (op, o) => {
    if (opId(op) === 'getHold') return hold();
    if (opId(op) === 'createHoldExtension') return hold({ expiresAt: '2026-11-09T12:10:00.000Z', extendable: false });
    return srv.respond(op, o);
  });
  await b.restore();
  await b.extend();
  assert.equal(b.held().expiresAt, '2026-11-09T12:10:00.000Z');
  assert.equal(b.actor.getSnapshot().context.extended, true);
});

test('S-T6 HOT-356 두 번째 연장 409는 서버를 다시 읽어 실제 만료로 맞춘다(응답 유실·다른 탭)', async () => {
  const { b } = harness(async (op) => {
    if (opId(op) === 'getHold') return hold({ expiresAt: '2026-11-09T12:10:00.000Z', extendable: false });
    throw apiError(409, 'hold-already-extended');
  });
  await b.restore();
  await b.extend();
  assert.equal(b.held().expiresAt, '2026-11-09T12:10:00.000Z');
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.equal(b.actor.getSnapshot().context.extended, true);
});

test('HOT-356 연장 404는 홀드가 끝난 것으로 보고 비운다', async () => {
  const srv = serverRespond();
  const { b, saved } = harness(async (op, o) => {
    if (opId(op) === 'getHold') return hold();
    if (opId(op) === 'createEventHold') return hold({ seatIds: o.body.seatIds });
    if (opId(op) === 'createHoldExtension') throw apiError(404, 'hold-not-found');
    return srv.respond(op, o);
  });
  await b.restore();
  await b.extend();
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  assert.equal(saved.cleared, 1);
});

test('S-T33 HOT-356 해제: 30초 흐리게 표시하고 그 좌석은 고르지 못한다', async () => {
  const srv = serverRespond();
  const { b, saved } = harness(srv.respond);
  await b.restore();
  await b.release();
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  assert.equal(saved.released.length, 1);
  assert.equal(saved.released[0].seatId, 'A1');
  assert.equal(saved.released[0].untilMs, Date.parse('2026-11-09T12:00:00.000Z') + REHOLD_WAIT_MS);
  await b.pick(seat('A1'), 0);
  assert.equal(b.actor.getSnapshot().context.picks.length, 0);
  assert.equal(b.actor.getSnapshot().context.notice.kind, 'recent-pick');
});

test('HOT-356 해제: 다른 좌석은 바로 고를 수 있다', async () => {
  const srv = serverRespond();
  const { b, log } = harness(srv.respond);
  await b.restore();
  await b.release();
  await b.pick(seat('A2'), 1);
  assert.equal(b.actor.getSnapshot().context.picks.length, 1);
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.equal(log.at(-1).op, 'createEventHold');
  assert.deepEqual(log.at(-1).o.body, { seatIds: ['A2'] });
});

test('HOT-356 결제가 진행 중인 홀드는 놓지 않고 안내만 한다(409 hold-in-payment)', async () => {
  const srv = serverRespond();
  const { b, saved } = harness(async (op, o) => {
    if (opId(op) === 'deleteHold') throw apiError(409, 'hold-in-payment');
    return srv.respond(op, o);
  });
  await b.restore();
  await b.release();
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.equal(saved.cleared, 0);
  assert.equal(b.actor.getSnapshot().context.notice.kind, 'in-payment');
  assert.deepEqual(b.actor.getSnapshot().context.picks.map((p) => p.seatId), ['A1']);
});

test('HOT-356 만료도 놓은 좌석으로 표시하고 새 클릭으로 새 홀드를 만든다', async () => {
  const srv = serverRespond();
  const { b, saved, log } = harness(srv.respond);
  await b.restore();
  b.expire();
  assert.equal(saved.released[0].seatId, 'A1');
  assert.equal(b.actor.getSnapshot().context.notice.kind, 'expired');
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  await b.pick(seat('A2'), 2);
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.deepEqual(b.held().seatIds, ['A2']);
  assert.equal(log.at(-1).op, 'createEventHold');
});

test('SCR-010 지도에서 방금 놓은 좌석을 누르면 다시 잡기 대기 안내만 띄우고 고르지 않는다', async () => {
  const srv = serverRespond();
  const { b } = harness(srv.respond);
  await b.restore();
  b.expire();
  const until = Date.parse('2026-11-09T12:00:00.000Z') + REHOLD_WAIT_MS;
  await b.pick(seat('A1'), 1);
  assert.equal(b.actor.getSnapshot().context.picks.length, 0);
  assert.deepEqual(b.actor.getSnapshot().context.notice, { kind: 'recent-pick', until });
});

async function heldHarness(respond) {
  const h = harness(async (op, o) => (await respond(op, o)) ?? hold());
  await h.b.restore();
  assert.equal(h.b.actor.getSnapshot().value, 'held');
  return h;
}

test('M7 연장의 이름 있는 401·403은 세션 끝이다', async () => {
  for (const e of [apiError(401, 'purchase-session-ended'), apiError(403, 'forbidden')]) {
    let n = 0;
    const { b } = await heldHarness(() => {
      if ((n += 1) > 1) throw e;
    });
    await b.extend();
    assert.equal(b.actor.getSnapshot().value, 'ended');
  }
});

test('M7 해제의 이름 있는 401·403은 세션 끝이다', async () => {
  for (const e of [apiError(401, 'purchase-session-ended'), apiError(403, 'forbidden')]) {
    let n = 0;
    const { b } = await heldHarness(() => {
      if ((n += 1) > 1) throw e;
    });
    await b.release();
    assert.equal(b.actor.getSnapshot().value, 'ended');
  }
});

test('M7 토큰 갱신의 일시 장애는 세션 끝이 아니다(연장·해제·다시 읽기)', async () => {
  harnessRefresh.value = 'unavailable';
  try {
    let n = 0;
    const { b } = await heldHarness(() => {
      if ((n += 1) > 1) throw apiError(401, 'about:blank');
    });
    await b.extend();
    assert.equal(b.actor.getSnapshot().value, 'held');
    await b.release();
    assert.equal(b.actor.getSnapshot().value, 'held');
  } finally {
    harnessRefresh.value = 'ok';
  }
});

test('L13 seat-recently-released의 reholdAvailableAt을 그 좌석 표시에 반영한다', async () => {
  const until = '2026-11-09T12:00:20.000Z';
  const { b, log, saved } = harness(async () => {
    throw new ApiError(409, { status: 409, type: 'seat-recently-released', recentlyReleasedSeats: ['A1'], reholdAvailableAt: until }, null, null);
  });
  saved.id = undefined;
  await b.pick(seat(), 3);
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  assert.deepEqual(saved.released, [{ seatId: 'A1', untilMs: Date.parse(until) }]);
  const n = log.length;
  await b.pick(seat(), 3);
  assert.equal(log.length, n);
  assert.equal(b.actor.getSnapshot().context.notice.kind, 'recent-pick');
});

test('L13 연장 404는 지도 표시를 지우고 30초 다시 잡기 표시를 남긴다', async () => {
  const srv = serverRespond();
  const h = harness(async (op, o) => {
    if (opId(op) === 'createHoldExtension') throw apiError(404, 'not-found');
    return srv.respond(op, o);
  });
  h.saved.id = undefined;
  await h.b.pick(seat(), 7);
  assert.equal(h.b.actor.getSnapshot().value, 'held');
  await h.b.extend();
  assert.equal(h.b.actor.getSnapshot().value, 'selecting');
  assert.deepEqual(h.saved.toggles, [7, 7]);
  assert.equal(h.saved.released.length, 1);
});

test('L13 해제 응답을 잃어도 서버에서 풀렸으면 놓은 것으로 끝낸다', async () => {
  const srv = serverRespond();
  let n = 0;
  const { b, saved } = harness(async (op, o) => {
    if (n === 0) {
      n += 1;
      return srv.respond(op, o);
    }
    if (n === 1) {
      n += 1;
      throw new Error('network');
    }
    throw apiError(404, 'not-found');
  });
  await b.restore();
  await b.release();
  assert.equal(b.actor.getSnapshot().context.notice.kind, 'released');
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  assert.equal(saved.released[0].seatId, 'A1');
});

test('L13 홀드 응답을 잃은 뒤 같은 좌석을 다시 누르면 같은 멱등 키로 잇는다', async () => {
  const calls = [];
  const h = harness(async (op, o) => {
    if (opId(op) === 'createEventHold') {
      calls.push(o.idempotencyKey);
      if (calls.length === 1) throw new Error('network');
      return hold({ holdId: 'h9', seatIds: o.body.seatIds });
    }
    return hold();
  });
  h.saved.id = undefined;
  await h.b.pick(seat('A1'), 1);
  assert.equal(h.b.actor.getSnapshot().value, 'selecting');
  await h.b.pick(seat('A1'), 1);
  assert.equal(calls[0], calls[1]);
  assert.equal(h.b.actor.getSnapshot().value, 'held');
  assert.equal(h.b.held().holdId, 'h9');
});

test('L13 홀드 응답을 잃은 뒤 다른 좌석을 누르면 앞 요청을 같은 키로 확인하고 새 홀드로 이어 간다', async () => {
  const calls = [];
  const srv = serverRespond();
  const h = harness(async (op, o) => {
    if (opId(op) === 'createEventHold' && calls.length === 0) {
      calls.push({ key: o.idempotencyKey, body: o.body });
      throw new Error('network');
    }
    if (calls.length === 1) calls.push({ key: o.idempotencyKey, body: o.body });
    return srv.respond(op, o);
  });
  h.saved.id = undefined;
  await h.b.pick(seat('A1'), 1);
  assert.equal(h.b.actor.getSnapshot().value, 'selecting');
  await h.b.pick(seat('B2'), 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(h.b.actor.getSnapshot().value, 'held');
  assert.deepEqual(h.b.held().seatIds, ['B2']);
});

test('L13 복원 중에는 좌석을 고르지 못한다', async () => {
  let release;
  const h = harness(() => new Promise((f) => (release = () => f(hold()))));
  const p = h.b.restore();
  await new Promise((f) => setImmediate(f));
  await h.b.pick(seat('B2'), 2);
  assert.deepEqual(h.saved.toggles, []);
  release();
  await p;
  assert.deepEqual(h.b.actor.getSnapshot().context.picks.map((p) => p.seatId), ['A1']);
});

test('H3 S-T23 멈춘 홀드는 시간이 지나도 만료로 끝내지 않고 저장값을 지우지 않는다', async () => {
  const { b, saved } = harness(async () => hold({ frozen: true }));
  await b.restore();
  b.expire();
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.equal(saved.cleared, 0);
  assert.equal(b.held().frozen, true);
});

test('SCR-010 만료 중 늦게 온 좌석 변경 응답이 홀드를 되살리지 않는다', async () => {
  let finish;
  const srv = serverRespond();
  const { b } = harness(async (op, o) => {
    if (opId(op) === 'updateHoldSeats') {
      return new Promise((f) => {
        finish = f;
      });
    }
    return srv.respond(op, o);
  });
  await b.pick(seat('A1'), 1);
  const p = b.pick(seat('A2'), 2);
  await new Promise((f) => setImmediate(f));
  b.expire();
  finish(hold({ seatIds: ['A1', 'A2'] }));
  await p;
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  assert.deepEqual(b.actor.getSnapshot().context.picks, []);
  assert.equal(b.held(), null);
});

// 자동 배정 공연의 희망 조건(docs/design/d5-screen-blueprint.md §5.10 ⑦, 계획 docs/review/plans/FIX-demo-findings-2026-12-14.md §2 D3·§4 T5). 오류 이름은 openapi createEventHold에서 가져왔다
const wish = (over = {}) => ({ firstTierId: 'R', count: 2, wheelchair: false, allowSplit: false, ...over });
/** 구독자가 알림을 받을 때마다 읽은 자동 배정 실패 값(화면이 보는 값) */
function watchFailure(b) {
  const seen = [];
  b.subscribe(() => seen.push(b.autoFailure()));
  return seen;
}

test('FIX-demo-findings T5 ⑤ 저장한 희망 조건이 없으면 홀드를 보내지 않고 choose이고, 고른 뒤 요청 하나로 홀드한다', async () => {
  const { b, log, saved } = harness(async () => hold());
  const seen = watchFailure(b);
  await b.autoHold(null);
  assert.equal(log.length, 0);
  assert.equal(b.autoFailure(), 'choose');
  assert.equal(seen.at(-1), 'choose', '화면이 알림을 받고 choose를 읽는다');
  assert.equal(b.actor.getSnapshot().value, 'selecting');

  await b.autoHold(wish());
  assert.deepEqual(log.map((x) => x.op), ['createEventHold']);
  assert.deepEqual(log[0].o.body, { auto: wish(), clientEphemeralPublicKey: 'k' });
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.equal(b.held().holdId, 'h1');
  assert.equal(saved.saved.holdId, 'h1');
  assert.equal(b.autoFailure(), null);
});

test('FIX-demo-findings T5 ⑥ 서버가 400·422로 거절하면 wish-error, 409면 no-match이고 고르기로 돌아온다', async () => {
  for (const [status, type, want] of [
    [400, 'auto-condition-invalid', 'wish-error'],
    [422, 'invalid-auto-condition', 'wish-error'],
    [422, 'purchase-limit-exceeded', 'wish-error'],
    [409, 'manual-selection-required', 'no-match'],
  ]) {
    const { b, log } = harness(async () => {
      throw apiError(status, type);
    });
    await b.autoHold(wish());
    assert.equal(log.length, 1, type);
    assert.equal(b.autoFailure(), want, type);
    assert.equal(b.actor.getSnapshot().value, 'selecting', type);
  }
});

test('FIX-demo-findings T5 ⑦ 실패 뒤 다시 고르면 앞 실패를 지우고 새 멱등 키로 보낸다(같은 조건이어도)', async () => {
  let answer;
  const { b, log } = harness((_op) => (log.length === 1 ? Promise.reject(apiError(409, 'manual-selection-required')) : new Promise((f) => (answer = f))));
  await b.autoHold(wish());
  assert.equal(b.autoFailure(), 'no-match');
  const seen = watchFailure(b);

  const again = b.autoHold(wish());
  // 응답을 기다리는 동안: 화면은 '좌석을 배정하는 중'이어야 한다
  assert.equal(b.actor.getSnapshot().value, 'holding');
  assert.equal(b.autoFailure(), null);
  assert.equal(seen.at(-1), null, '화면이 알림을 받고 앞 실패가 지워진 것을 읽는다');
  answer(hold());
  await again;

  assert.equal(log.length, 2);
  const keys = log.map((x) => x.o.idempotencyKey);
  for (const k of keys) assert.match(k, /^[0-9a-f-]{36}$/);
  assert.notEqual(keys[0], keys[1]);
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.equal(b.autoFailure(), null);
});

test('FIX-demo-findings T5 ⑧ 다시 고른 요청이 다른 까닭으로 실패하면 앞 실패가 아니라 이번 까닭을 준다', async () => {
  const { PurchaseKeyError } = await import('@peaket/api-client/purchase');
  for (const [second, want] of [
    [apiError(422, 'invalid-auto-condition'), 'wish-error'],
    [new Error('network'), 'unavailable'],
    // 서명 키를 잠시 읽지 못했다: 서버의 답이 없으므로 앞의 no-match가 남으면 안 된다
    [new PurchaseKeyError('storage'), 'unavailable'],
  ]) {
    const h = harness(async () => {
      throw h.log.length === 1 ? apiError(409, 'manual-selection-required') : second;
    });
    await h.b.autoHold(wish());
    assert.equal(h.b.autoFailure(), 'no-match');
    await h.b.autoHold(wish());
    assert.equal(h.b.autoFailure(), want, String(second));
    assert.equal(h.b.actor.getSnapshot().value, 'selecting');
  }
});

test('FIX-demo-findings T5 ⑨ 홀드 요청이 가는 중에 자동 배정을 다시 불러도 요청은 하나고 상태가 바뀌지 않는다([배정 요청]을 두 번 누름)', async () => {
  const answers = [];
  const { b, log } = harness(() => new Promise((f) => answers.push(f)));
  const calls = [b.autoHold(wish())];
  for (const again of [wish(), wish({ firstTierId: 'S' }), null]) {
    calls.push(b.autoHold(again));
    await new Promise((f) => setImmediate(f));
    assert.equal(log.length, 1, JSON.stringify(again));
    assert.equal(b.actor.getSnapshot().value, 'holding');
    assert.equal(b.autoFailure(), null);
  }
  for (const f of answers) f(hold());
  await Promise.all(calls);
  assert.equal(log.length, 1);
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.equal(b.held().holdId, 'h1');
  assert.equal(b.autoFailure(), null);
});

test('FIX-demo-findings T5 ⑩ 이미 잡은 뒤에는(배정·새로고침 복원) 자동 배정을 불러도 요청이 늘지 않고 그 홀드 그대로다', async () => {
  for (const [how, take] of [
    ['배정', (b) => b.autoHold(wish())],
    ['복원', (b) => b.restore()],
  ]) {
    const { b, log, saved } = harness(async () => hold({ holdId: `h${log.length}` }));
    await take(b);
    assert.equal(b.actor.getSnapshot().value, 'held', how);
    for (const again of [wish(), null]) {
      await b.autoHold(again);
      assert.equal(log.length, 1, `${how}: ${JSON.stringify(again)}`);
      assert.equal(b.actor.getSnapshot().value, 'held', how);
      assert.equal(b.held().holdId, 'h1', how);
      assert.equal(saved.saved.holdId, 'h1', how);
      assert.equal(b.autoFailure(), null, how);
    }
  }
});

test('FIX-demo-findings T5 ⑪ 판매 일시정지·종료와 세션 끝에서는 자동 배정을 불러도 요청을 보내지 않고 상태를 바꾸지 않는다(고르는 중에만 보낸다)', async () => {
  for (const [status, type, state] of [
    [423, 'sale-paused', 'paused'],
    [410, 'sale-ended', 'saleEnded'],
    [401, 'purchase-session-ended', 'ended'],
  ]) {
    const { b, log, saved } = harness(async () => {
      if (log.length === 1) throw apiError(status, type);
      return hold();
    });
    await b.autoHold(wish());
    assert.equal(b.actor.getSnapshot().value, state);
    const failure = b.autoFailure();
    for (const again of [wish(), null]) {
      await b.autoHold(again);
      assert.equal(log.length, 1, `${state}: ${JSON.stringify(again)}`);
      assert.equal(b.actor.getSnapshot().value, state);
      assert.equal(b.autoFailure(), failure, state);
      assert.equal(b.held(), null, state);
      assert.equal(saved.saved, undefined, state);
    }
  }
});


test('FIX-auto 자동 배정 홀드 반납은 DELETE로 풀고 다시 배정 요청할 수 있다', async () => {
  const ops = [];
  const state = { hold: hold({ holdId: 'h-auto', seatIds: ['A1'], assignResult: 'FIRST' }) };
  const { b, saved } = harness(async (op, o) => {
    ops.push(opId(op));
    if (opId(op) === 'createEventHold') {
      state.hold = hold({ holdId: 'h-auto', seatIds: o.body?.auto ? ['A1'] : o.body?.seatIds, assignResult: 'FIRST' });
      return state.hold;
    }
    if (opId(op) === 'deleteHold') return null;
    return state.hold;
  });
  saved.id = undefined;
  const wish1 = { firstTierId: 'R', count: 1, wheelchair: false, allowSplit: false };
  await b.autoHold(wish1);
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.equal(b.held().assignResult, 'FIRST');
  await b.release();
  assert.equal(ops.at(-1), 'deleteHold');
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  assert.equal(b.held(), null);
  await b.autoHold({ ...wish1, firstTierId: 'S' });
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.equal(ops.at(-1), 'createEventHold');
});

// 경합 409(seat-already-held) 뒤 그 좌석의 구역을 다시 받게 지도에 알린다(ADR-0514 결정 3, docs/frontend.md §5.2, 계획 docs/review/plans/FIX-seat-refresh-2026-12-22.md SR-08).
/** 요청 하나를 붙들어 두고 시험이 답한다 */
function pendingAnswer() {
  const p = { started: false };
  p.wait = () => {
    p.started = true;
    return new Promise((resolve, reject) => Object.assign(p, { resolve, reject }));
  };
  return p;
}
/** 경합 409. 서버가 함께 주는 추천 좌석(A9)은 진 좌석이 아니라 다시 받게 하지 않는다 */
const seatLost = () => new ApiError(409, { status: 409, type: 'seat-already-held', suggestedSeats: ['A9'] }, null, null);
const settle = () => new Promise((f) => setImmediate(f));
const pickIds = (b) => b.actor.getSnapshot().context.picks.map((p) => p.seatId);

test('FE-T11 SR-08 ① 홀드 만들기가 409 seat-already-held면 청한 좌석을 한 번 다시 받게 하고, 안내와 되돌리기는 그대로다', async () => {
  const { b, saved } = harness(async () => {
    throw seatLost();
  });
  saved.id = undefined;
  await b.pick(seat('A1'), 1);
  assert.deepEqual(saved.refreshed, [['A1']]);
  assert.equal(b.actor.getSnapshot().value, 'selecting');
  assert.deepEqual(b.actor.getSnapshot().context.notice, { kind: 'lost', suggested: ['A9'] });
  assert.deepEqual(pickIds(b), []);
  assert.deepEqual(saved.toggles, [1, 1]);
});

test('FE-T11 SR-08 ② 홀드 만들기의 답을 기다리는 사이 좌석을 더 골라도 청한 좌석만 다시 받게 한다', async () => {
  const create = pendingAnswer();
  const { b, log, saved } = harness(() => create.wait());
  saved.id = undefined;
  const first = b.pick(seat('A1'), 1);
  const second = b.pick(seat('A2'), 2);
  assert.deepEqual(log.map((x) => x.o.body), [{ seatIds: ['A1'] }]);
  create.reject(apiError(409, 'seat-already-held'));
  await Promise.all([first, second]);
  assert.deepEqual(saved.refreshed, [['A1']]);
});

test('FE-T11 SR-08 ③ 좌석 여럿을 한 번에 청한 홀드가 지면 그 좌석들을 한 번에 다시 받게 한다', async () => {
  // 홀드를 푸는 사이에 두 좌석을 고르면 새 홀드 하나가 두 좌석을 청한다
  const release = pendingAnswer();
  const srv = serverRespond(['A1'], {
    deleteHold: () => release.wait(),
    createEventHold: async (op, o) => {
      if (o.body.seatIds.length === 2) throw apiError(409, 'seat-already-held');
    },
  });
  const { b, log, saved } = harness(srv.respond);
  await b.pick(seat('A1'), 1);
  const off = b.pick(seat('A1'), 1);
  await settle();
  assert.equal(release.started, true);
  const more = [b.pick(seat('B1'), 2), b.pick(seat('B2'), 3)];
  release.resolve(null);
  await Promise.all([off, ...more]);
  assert.deepEqual(log.at(-1).o.body, { seatIds: ['B1', 'B2'] });
  assert.equal(saved.refreshed.length, 1);
  assert.deepEqual([...saved.refreshed[0]].sort(), ['B1', 'B2']);
  assert.deepEqual(b.actor.getSnapshot().context.notice, { kind: 'lost', suggested: [] });
});

test('FE-T11 SR-08 ④ 좌석 바꾸기가 지면 더하려던 좌석만 다시 받게 하고, 이미 잡은 좌석과 빼려던 좌석은 넘기지 않는다', async () => {
  const first = pendingAnswer();
  const srv = serverRespond(['A1'], {
    updateHoldSeats: (op, o) => {
      if (o.body.add?.includes('A2')) return first.wait();
      throw seatLost();
    },
  });
  const { b, log, saved } = harness(srv.respond);
  await b.pick(seat('A1'), 1);
  // A2를 더하는 사이에 A1을 빼고 A3을 고른다: 다음 요청 하나가 A3을 더하고 A1을 뺀다
  const picks = [b.pick(seat('A2'), 2)];
  await settle();
  picks.push(b.pick(seat('A1'), 1), b.pick(seat('A3'), 3));
  first.resolve(hold({ seatIds: ['A1', 'A2'] }));
  await Promise.all(picks);
  assert.deepEqual(log.at(-1).o.body, { add: ['A3'], remove: ['A1'] });
  assert.deepEqual(saved.refreshed, [['A3']]);
  // 되돌리기: 확정한 A1·A2가 그대로 내 좌석이고 안내는 경합이다
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.deepEqual(pickIds(b).sort(), ['A1', 'A2']);
  assert.deepEqual(b.actor.getSnapshot().context.notice, { kind: 'lost', suggested: ['A9'] });
});

test('FE-T11 SR-08 ⑤ 응답을 잃은 앞 홀드를 확인하다 409를 받으면 앞 홀드의 좌석을 다시 받게 하고 새 좌석의 홀드로 잇는다', async () => {
  const srv = serverRespond();
  const bodies = [];
  const { b, saved } = harness(async (op, o) => {
    if (opId(op) !== 'createEventHold') return srv.respond(op, o);
    bodies.push(o.body.seatIds);
    if (bodies.length === 1) throw new Error('network');
    if (bodies.length === 2) throw apiError(409, 'seat-already-held');
    return srv.respond(op, o);
  });
  saved.id = undefined;
  await b.pick(seat('A1'), 1);
  assert.deepEqual(saved.refreshed, []);
  await b.pick(seat('B2'), 2);
  assert.deepEqual(bodies, [['A1'], ['A1'], ['B2']]);
  assert.deepEqual(saved.refreshed, [['A1']]);
  assert.equal(b.actor.getSnapshot().value, 'held');
  assert.deepEqual(b.held().seatIds, ['B2']);
});

/** 경합이 아닌 실패. 오류 이름과 상태는 openapi의 문제 유형 목록에서 가져왔다. 마지막은 답을 받지 못한 통신 오류다 */
const OTHER_FAILURES = [
  ['seat-recently-released', () => apiError(409, 'seat-recently-released')],
  ['hold-in-payment', () => apiError(409, 'hold-in-payment')],
  ['sale-ended', () => apiError(410, 'sale-ended')],
  ['purchase-limit-exceeded', () => apiError(422, 'purchase-limit-exceeded')],
  ['sale-paused', () => apiError(423, 'sale-paused')],
  ['seat-store-unavailable', () => apiError(503, 'seat-store-unavailable')],
  ['통신 오류', () => new Error('network')],
];

test('FE-T11 SR-08 ⑥ 경합이 아닌 실패에는 홀드 만들기·앞 홀드 확인·좌석 바꾸기 어느 쪽에서도 다시 받게 하지 않는다', async () => {
  for (const [name, error] of OTHER_FAILURES) {
    const created = harness(async () => {
      throw error();
    });
    created.saved.id = undefined;
    await created.b.pick(seat('A1'), 1);
    assert.equal(created.log[0].op, 'createEventHold');
    assert.deepEqual(created.saved.refreshed, [], `홀드 만들기 ${name}`);

    let calls = 0;
    const confirmed = harness(async (op, o) => {
      calls += 1;
      if (calls === 1) throw new Error('network');
      if (calls === 2) throw error();
      return hold({ seatIds: o.body.seatIds });
    });
    confirmed.saved.id = undefined;
    await confirmed.b.pick(seat('A1'), 1);
    await confirmed.b.pick(seat('B2'), 2);
    assert.deepEqual(confirmed.log[1].o.body, { seatIds: ['A1'] });
    assert.deepEqual(confirmed.saved.refreshed, [], `앞 홀드 확인 ${name}`);

    // 답을 잃으면 실행부가 홀드를 다시 읽는다. 그 읽기도 실패시켜 되돌리기까지 간다
    const fail = async () => {
      throw error();
    };
    const srv = serverRespond(['A1'], { updateHoldSeats: fail, getHold: fail });
    const amended = harness(srv.respond);
    await amended.b.pick(seat('A1'), 1);
    await amended.b.pick(seat('A2'), 2);
    assert.equal(amended.log[1].op, 'updateHoldSeats');
    assert.deepEqual(amended.saved.refreshed, [], `좌석 바꾸기 ${name}`);
  }
});

test('FE-T11 SR-08 ⑦ 자동 배정 실패와 성공한 홀드·바꾸기에는 다시 받게 하지 않는다', async () => {
  for (const type of ['manual-selection-required', 'seat-already-held']) {
    const auto = harness(async () => {
      throw apiError(409, type);
    });
    await auto.b.autoHold(wish());
    assert.equal(auto.b.autoFailure(), 'no-match', type);
    assert.deepEqual(auto.saved.refreshed, [], type);
  }
  const ok = harness(serverRespond().respond);
  await ok.b.pick(seat('A1'), 1);
  await ok.b.pick(seat('A2'), 2);
  assert.deepEqual(ok.b.held().seatIds, ['A1', 'A2']);
  assert.deepEqual(ok.saved.refreshed, []);
});

test('FE-T11 SR-08 ⑧ 401로 토큰을 갱신하고 다시 보낸 요청이 409로 져도 홀드 만들기와 좌석 바꾸기 모두 그 좌석을 한 번 다시 받게 한다', async () => {
  /** 첫 답은 이름 없는 401, 갱신 뒤 답은 경합 409 */
  const expiredThenLost = () => {
    let calls = 0;
    return async () => {
      calls += 1;
      throw calls === 1 ? apiError(401, 'about:blank') : seatLost();
    };
  };
  const created = harness(expiredThenLost());
  created.saved.id = undefined;
  await created.b.pick(seat('A1'), 1);
  assert.deepEqual(created.log.map((x) => x.op), ['createEventHold', 'createEventHold']);
  assert.deepEqual(created.saved.refreshed, [['A1']]);
  assert.deepEqual(created.b.actor.getSnapshot().context.notice, { kind: 'lost', suggested: ['A9'] });

  const amended = harness(serverRespond(['A1'], { updateHoldSeats: expiredThenLost() }).respond);
  await amended.b.pick(seat('A1'), 1);
  await amended.b.pick(seat('A2'), 2);
  assert.deepEqual(amended.log.map((x) => x.op), ['createEventHold', 'updateHoldSeats', 'updateHoldSeats']);
  assert.deepEqual(amended.saved.refreshed, [['A2']]);
  assert.deepEqual(amended.b.actor.getSnapshot().context.notice, { kind: 'lost', suggested: ['A9'] });
});
