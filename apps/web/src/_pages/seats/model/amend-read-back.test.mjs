// 좌석 바꾸기(PATCH)의 끝난 답을 듣지 못하면 홀드를 한 번 다시 읽어 맞추고, 바꾸는 중의 연장을 미뤄 보내며, 떠난 화면·끝난 홀드의 늦은 답을 버린다
// (docs/frontend.md §4.2.2 5′·6행, ADR-0513, 계획 docs/review/plans/FEAT-amend-read-back-2026-12-23.md SY-01~13). 실행부를 가짜 서버로 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ADD, applied, assertFreshHold, assertReheldIn30s, assertSettlesWithA3, assertWaited, badGateway, both, CALL_CAP, calls, CHANGES, crashed, DATE, down, eachCase, ERROR,
  expiredCookie, EXPIRES_AT, EXTENDED_AT, gate, GET, holding, late, LOST, mark, NO_HOLD, nothing, NOW, OK, openScreen, PAUSED, press, problem, PurchaseKeyError,
  REFUSALS, refused, releasedIds, REMOVE, run, screen, SERVER_FACTS, SESSION_OVER, settle, slowly, sorted, start, stuck, SWAP,
} from './amend.test.harness.mjs';

const DELETE = 'DELETE h1';
const EXTEND = 'EXTEND h1';
const times = (n, x) => Array(n).fill(x);
const pressAll = (...ids) => (h) => Promise.all(ids.map((id) => press(h, id)));
const release = (h) => h.b.release();
const extend = (h) => h.b.extend();
/** 서버와 화면에서 홀드 시간이 끝났다 */
const expire = (h) => {
  h.srv.expire('h1');
  h.b.expire();
};
const context = (h) => h.b.actor.getSnapshot().context;
/** 동작 하나가 새로 보낸 요청 */
async function after(h, act) {
  mark(h);
  await act(h);
  await settle();
  return calls(h);
}

/** 5xx를 받은 채 끝난 답 없이 끝나는 차례: [이름, 답(서버가 한 일은 did가 정한다), PATCH 수, 기다림] */
const WITH_5XX = [
  ['503 → 503', [down(), down()], 2, 2000],
  ['503 → 504', [down(), late()], 2, 2000],
  ['504 → 500', [late(), crashed()], 2, 0],
  ['503 → 502', [down(), badGateway()], 2, 2000],
  ['500', [crashed()], 1, 0],
  ['502', [badGateway()], 1, 0],
  ['507', [problem(507, 'about:blank')], 1, 0],
  ['Retry-After가 붙은 500', [crashed('1')], 1, 0],
  ['11초를 기다리라는 503', [down('11')], 1, 0],
  ['60초를 기다리라는 504', [late('60')], 1, 0],
  ['잃음 → 500', [LOST, crashed()], 2, 0],
  ['잃음 → 503 → 503', [LOST, down(), down()], 3, 2000],
  ['503 → 잃음 → 잃음', [down(), LOST, LOST], 3, 2000],
  ['503 → 잃음 → 503', [down(), LOST, down()], 3, 2000],
];
const ONLY_LOST = ['잃음 → 잃음', [LOST, LOST], 2, 0];
const NO_ANSWER = [...WITH_5XX, ONLY_LOST];
/** 다시 읽기의 일시 실패: [이름, 오류, 토큰 갱신의 결과] */
const READ_FAILS = [
  ['통신 오류', LOST, 'ok'],
  ['503', down(), 'ok'],
  ['500', crashed(), 'ok'],
  ['토큰 갱신의 일시 장애', expiredCookie(), 'unavailable'],
];
/** 서버의 답이 아닌 실패 */
const NOT_SERVER = [
  ['키 저장소 오류', new PurchaseKeyError('storage'), 'ok'],
  ['토큰 갱신의 일시 장애', expiredCookie(), 'unavailable'],
];

/** 다시 읽은 홀드의 좌석: 서버가 처리했으면 after, 아니면 before */
const seatsRead = (change, did) => (did === applied ? change.after : change.before);
const goneRead = (change, did) => (did === applied ? change.gone : []);
/** 다시 읽어 맞춘 화면. 앞 바꾸기를 기억하지 않아, A4를 누르면 제 차이만 보낸다 */
async function assertSynced(h, ids, notice, name) {
  assert.deepEqual(screen(h), holding(ids, notice), name);
  assert.deepEqual(h.srv.look(), both(ids), name);
  h.refresh = 'ok';
  assert.deepEqual(await after(h, pressAll('A4')), ['PATCH h1 +A4'], `${name}: 다음 동작`);
  assert.deepEqual(screen(h), holding(sorted([...ids, 'A4'])), `${name}: 다음 동작`);
}

// ---- 한 차례의 어느 자리에서 답을 붙들고 그사이에 무언가를 한다 ----
const MOMENTS = ['다시 보내기를 기다리는 사이', '둘째 답을 기다리는 사이', '다시 읽는 사이'];
/** 보통의 바꾸기를 시작한다 */
const fresh = (change) => (o) => start(change, o);
/** 앞 바꾸기를 기억한 화면에서 act로 맞추기 차례를 시작한다. did는 앞 차례에 서버가 한 일이다 */
const settling = (change, did, act) => async ({ patch, reads, sleepGate }) => {
  const h = await stuck(change, did);
  h.script.push(...patch);
  h.reads.push(...reads);
  h.sleepGate = sleepGate;
  return { h, pressed: act(h) };
};
/** 두 번 다 503인 차례(first·second로 두 답을, read로 다시 읽기의 답을 바꾼다)를 moment에서 붙든 화면 */
async function pausedAt(moment, begin, { did = refused, first = did(down()), second = did(down()), read = OK } = {}) {
  const g = gate();
  const [waiting, answering, reading] = MOMENTS.map((m) => m === moment);
  const { h, pressed } = await begin({
    patch: [first, answering ? slowly(g, second) : second],
    reads: [reading ? slowly(g, read) : read],
    ...(waiting ? { sleepGate: g } : {}),
  });
  const all = [pressed];
  await settle();
  assert.equal(g.started, true, moment);
  assert.equal(h.b.actor.getSnapshot().value, 'amending', moment);
  return {
    h,
    /** 붙든 사이에 한다. 끝나기를 기다리지 않는다 */
    async during(act) {
      all.push(act(h));
      await settle();
    },
    async finish() {
      g.open();
      await Promise.all(all);
      await settle();
    },
  };
}

test('SCR-010 SY-01 ① 끝난 답(성공·4xx) 없이 5xx로 끝난 바꾸기는 GET을 한 번 보낸다. 503·504만 한 번 다시 보낸 뒤이고 나머지는 바로다', async () => {
  await eachCase(async (change, did, label) => {
    for (const [name, errors, patches, waited] of WITH_5XX) {
      const h = await run(change, { patch: errors.map(did) });
      assert.deepEqual(calls(h), [...times(patches, change.call), GET], `${label}, ${name}`);
      assertWaited(h, waited, `${label}, ${name}`);
    }
  });
});

test('SCR-010 SY-01 ② 장애가 이어지는 서버에서도 PATCH 2번·GET 1번에서 멈추고, 다시 보낸 것이 성공하면 GET이 없다', async () => {
  for (const change of CHANGES) {
    const outage = await run(change, { patch: times(CALL_CAP, refused(down())), reads: times(CALL_CAP, refused(down())) });
    assert.deepEqual(calls(outage), [change.call, change.call, GET], change.name);
    const recovered = await run(change, { patch: [refused(down())] });
    assert.deepEqual(calls(recovered), [change.call, change.call], change.name);
    assert.deepEqual(screen(recovered), holding(change.after), change.name);
  }
});

test('SCR-010 SY-02 ① 서버가 바꿔 두었으면 안내 없이 끝나고, 빠진 좌석은 30초 동안 방금 놓은 좌석이며, 앞 바꾸기를 기억하지 않는다', async () => {
  for (const change of CHANGES) {
    for (const [what, errors] of NO_ANSWER) {
      const name = `${change.name}, ${what}`;
      const h = await run(change, { patch: errors.map(applied) });
      assert.equal(calls(h).at(-1), GET, name);
      assert.deepEqual(releasedIds(h), change.gone, name);
      assertReheldIn30s(h, name);
      await assertSynced(h, change.after, null, name);
    }
  }
});

test('SCR-010 SY-02 ② 다시 읽은 홀드를 통째로(좌석 정보·금액·만료) 확정 값으로 쓰고 저장한다. GET은 서명 없이 입장 토큰 머리를 단다', async () => {
  const reread = {
    holdId: 'h1',
    seatIds: ['A1', 'A2'],
    expiresAt: '2026-11-09T12:05:00.000Z',
    extendable: false,
    seats: [
      { seatId: 'A1', label: 'A구역 1열 1', tierId: 'R', tierName: 'R석', price: 110_000 },
      { seatId: 'A2', label: 'B구역 2열 4', tierId: 'S', tierName: 'S석', price: 99_000 },
    ],
    totalAmount: 209_000,
  };
  const h = await run(ADD, { patch: [applied(crashed())], reads: [() => structuredClone(reread)] });
  assert.deepEqual(screen(h), holding(['A1', 'A2']));
  assert.deepEqual(h.saved.hold, reread);
  const { deadlineMono, deadlineWall, ...held } = h.b.held();
  assert.deepEqual(held, reread);
  // 서버 시각 12:00부터 만료 12:05까지 5분이다. 화면의 단조 시계는 1000에서 시작한다
  assert.deepEqual({ deadlineMono, deadlineWall }, { deadlineMono: 1000 + 5 * 60_000, deadlineWall: Date.parse(DATE) + 5 * 60_000 });
  assert.deepEqual(context(h).heldPicks, [
    { seatId: 'A1', label: 'A구역 1열 1', tier: 'R' },
    { seatId: 'A2', label: 'B구역 2열 4', tier: 'S' },
  ]);
  const { headers, purchase } = h.log.at(-1);
  assert.deepEqual({ headers, purchase }, { headers: { 'X-Admission-Token': 'tok' }, purchase: undefined });
});

test('SCR-010 SY-02 ③ 서버가 바꾸지 않았어도 그사이 눌렀던 것을 되돌려 선택이 다시 읽은 좌석과 같으면 안내 없이 끝난다', async () => {
  for (const moment of MOMENTS) {
    for (const change of [ADD, REMOVE]) {
      const name = `${change.name}, ${moment}`;
      const p = await pausedAt(moment, fresh(change));
      await p.during(pressAll('A2'));
      await p.finish();
      assert.deepEqual(calls(p.h), [change.call, change.call, GET], name);
      assert.deepEqual(releasedIds(p.h), [], name);
      await assertSynced(p.h, change.before, null, name);
    }
  }
});

test('SCR-010 SY-03 ① 서버가 바꾸지 않았고 선택이 그대로면 되돌려 오류를 알리고, 바꾸기를 더 보내지도 기억하지도 않는다', async () => {
  for (const change of CHANGES) {
    for (const [what, errors, patches] of NO_ANSWER) {
      const name = `${change.name}, ${what}`;
      const h = await run(change, { patch: errors.map(refused) });
      assert.deepEqual(calls(h), [...times(patches, change.call), GET], name);
      assert.deepEqual(releasedIds(h), [], name);
      await assertSynced(h, change.before, ERROR, name);
    }
  }
  // 그사이 눌렀다 다시 빼 선택이 그대로인 때도 같다
  for (const moment of MOMENTS) {
    const p = await pausedAt(moment, fresh(ADD));
    await p.during(pressAll('A3', 'A3'));
    await p.finish();
    assert.deepEqual(calls(p.h), [ADD.call, ADD.call, GET], moment);
    await assertSynced(p.h, ['A1'], ERROR, moment);
  }
});

test('SCR-010 SY-03 ② 다시 읽은 좌석이 앞 좌석과도 선택과도 다르면(다른 탭이 바꿈) 다시 읽은 좌석으로 되돌리고 오류를 알린다', async () => {
  for (const [name, change, onServer, seats, gone] of [
    ['더하는 사이 다른 탭이 A3을 더함', ADD, { add: ['A3'] }, ['A1', 'A3'], []],
    ['A2를 더했는데 다른 탭이 A1을 뺌', ADD, { add: ['A2'], remove: ['A1'] }, ['A2'], ['A1']],
    ['빼는 사이 다른 탭이 A3을 더함', REMOVE, { add: ['A3'] }, ['A1', 'A2', 'A3'], []],
  ]) {
    const answer = ({ srv }) => {
      srv.amend('h1', onServer);
      throw crashed();
    };
    const h = await run(change, { patch: [answer] });
    assert.deepEqual(calls(h), [change.call, GET], name);
    assert.deepEqual(releasedIds(h), gone, name);
    await assertSynced(h, seats, ERROR, name);
  }
});

/** 보통의 차례 동안 더 누른 좌석: [이름, 바꾸기, 누른 좌석, 서버가 안 바꿨을 때 이어 보낼 차이, 바꿨을 때, 끝난 뒤 좌석] */
const PRESSED_MORE = [
  ['A2를 더하는 사이 A3을 더 고름', ADD, ['A3'], 'PATCH h1 +A2,A3', 'PATCH h1 +A3', ['A1', 'A2', 'A3']],
  ['A2를 더하는 사이 A1을 뺌', ADD, ['A1'], 'PATCH h1 +A2 -A1', 'PATCH h1 -A1', ['A2']],
  ['A2를 빼는 사이 A3을 고름', REMOVE, ['A3'], 'PATCH h1 +A3 -A2', 'PATCH h1 +A3', ['A1', 'A3']],
  ['A1을 A2로 바꾸는 사이 A3을 더 고름', SWAP, ['A3'], 'PATCH h1 +A2,A3 -A1', 'PATCH h1 +A3', ['A2', 'A3']],
  ['A2를 더하는 사이 모두 뺌', ADD, ['A1', 'A2'], DELETE, DELETE, []],
];

test('SCR-010 SY-03 ③ 그사이 선택이 바뀌었으면 다시 읽은 좌석과 새 선택의 차이로 이어 보내고, 모두 뺐으면 DELETE다. 누른 좌석을 잃지 않는다', async () => {
  for (const moment of MOMENTS) {
    for (const [what, change, ids, onRefused, onApplied, seats] of PRESSED_MORE) {
      for (const [fact, did] of SERVER_FACTS) {
        const name = `${what}, ${moment}, 서버: ${fact}`;
        const p = await pausedAt(moment, fresh(change), { did });
        await p.during(pressAll(...ids));
        await p.finish();
        assert.deepEqual(calls(p.h), [change.call, change.call, GET, did === applied ? onApplied : onRefused], name);
        assert.deepEqual(screen(p.h), seats.length > 0 ? holding(seats) : nothing({ kind: 'released' }), name);
        assert.deepEqual(p.h.srv.look(), seats.length > 0 ? both(seats) : NO_HOLD, name);
        const had = [...change.before, ...seatsRead(change, did)];
        assert.deepEqual(releasedIds(p.h), sorted(had.filter((id) => !seats.includes(id))), name);
        assertReheldIn30s(p.h, name);
      }
    }
  }
  // 더하려던 A2를 그사이 다시 뺐는데 서버는 더해 두었다: 서버에서도 뺀다
  const undone = await pausedAt(MOMENTS[2], fresh(ADD), { did: applied });
  await undone.during(pressAll('A2'));
  await undone.finish();
  assert.deepEqual(calls(undone.h), [ADD.call, ADD.call, GET, 'PATCH h1 -A2']);
  assert.deepEqual(screen(undone.h), holding(['A1']));
  assert.deepEqual(undone.h.srv.look(), both(['A1']));
  // 빼려던 A2를 그사이 다시 골랐는데 서버는 빼 두었다: 다시 청하고, 서버의 '방금 놓은 좌석' 거절을 그대로 알린다
  const repicked = await pausedAt(MOMENTS[2], fresh(REMOVE), { did: applied });
  await repicked.during(pressAll('A2'));
  await repicked.finish();
  assert.deepEqual(calls(repicked.h), [REMOVE.call, REMOVE.call, GET, 'PATCH h1 +A2']);
  assert.deepEqual(screen(repicked.h), holding(['A1'], { kind: 'recent', seats: ['A2'], availableAt: '2026-11-09T12:00:30.000Z' }));
  assert.deepEqual(repicked.h.srv.look(), both(['A1']));
});

test('SCR-010 SY-03 ④ 이어 보낸 바꾸기도 5xx면 그것대로 한 번 다시 읽고, 더 누르지 않았으면 거기서 멈춘다', async () => {
  for (const [fact, did, next, seats] of [
    ['바꾸지 않음', refused, 'PATCH h1 +A2,A3', ['A1']],
    ['바꿈', applied, 'PATCH h1 +A3', ['A1', 'A2']],
  ]) {
    const p = await pausedAt(MOMENTS[2], fresh(ADD), { did });
    p.h.script.push(...times(CALL_CAP, refused(down())));
    await p.during(pressAll('A3'));
    await p.finish();
    assert.deepEqual(calls(p.h), [ADD.call, ADD.call, GET, next, next, GET], fact);
    p.h.script.length = 0;
    await assertSynced(p.h, seats, ERROR, fact);
  }
});

/** 다시 읽기를 볼 두 가지 차례. 둘째는 앞 바꾸기를 맞추는 차례다 */
const TURNS = [
  ['보통의 차례', fresh(ADD)],
  ['맞추기 차례', settling(ADD, refused, pressAll('A3'))],
];
/** 두 번 다 503인 차례를 끝까지 돌린다. 요청은 PATCH 둘과 그 뒤다 */
async function readWith(begin, { refresh = 'ok', ...answers }) {
  const p = await pausedAt(MOMENTS[1], begin, answers);
  p.h.refresh = refresh;
  await p.finish();
  assert.deepEqual(calls(p.h).slice(0, 2), [ADD.call, ADD.call]);
  return { h: p.h, rest: calls(p.h).slice(2) };
}

test('SCR-010 SY-04 ① 다시 읽기가 404면 홀드 끝이고, 이름 있는 401·403이면 세션 끝이다. 더 보내지 않는다', async () => {
  for (const [turn, begin] of TURNS) {
    const gone = await readWith(begin, {
      read: ({ srv }) => {
        srv.expire('h1');
        throw problem(404, 'hold-not-found');
      },
    });
    assert.deepEqual(gone.rest, [GET], turn);
    assert.deepEqual(screen(gone.h), nothing({ kind: 'expired' }), turn);
    assert.deepEqual(releasedIds(gone.h), ['A1'], turn);
    assertReheldIn30s(gone.h, turn);
    await assertFreshHold(gone.h, turn);
    for (const [status, error] of SESSION_OVER) {
      const { h, rest } = await readWith(begin, { read: refused(error) });
      assert.deepEqual(rest, [GET], `${turn}, ${status}`);
      assert.equal(h.b.actor.getSnapshot().value, 'ended', `${turn}, ${status}`);
    }
  }
});

test('SCR-010 SY-04 ② 다시 읽기의 이름 없는 401은 토큰을 갱신해 다시 읽고, 갱신이 거절되면 세션 끝이다', async () => {
  const renewed = await readWith(fresh(ADD), { did: applied, read: refused(expiredCookie()) });
  assert.deepEqual(renewed.rest, [GET, GET]);
  assert.equal(renewed.h.refreshes, 1);
  assert.deepEqual(screen(renewed.h), holding(['A1', 'A2']));
  const rejected = await readWith(fresh(ADD), { read: refused(expiredCookie()), refresh: 'rejected' });
  assert.deepEqual(rejected.rest, [GET]);
  assert.equal(rejected.h.b.actor.getSnapshot().value, 'ended');
});

test('SCR-010 SY-05 ① 다시 읽기도 실패하면 확정 좌석으로 되돌려 오류를 알리고, 5xx 없이 응답만 잃었어도 기억해 다음 동작 앞에 먼저 보낸다', async () => {
  await eachCase(async (change, did, label) => {
    for (const [what, errors, patches] of [WITH_5XX[0], WITH_5XX[4], ONLY_LOST]) {
      for (const [why, error, refresh] of READ_FAILS) {
        const name = `${label}, ${what}, 다시 읽기는 ${why}`;
        const h = await run(change, { patch: errors.map(did), reads: [refused(error)], refresh });
        assert.deepEqual(calls(h), [...times(patches, change.call), GET], name);
        assert.deepEqual(screen(h), holding(change.before, ERROR), name);
        assert.deepEqual(releasedIds(h), [], name);
        h.refresh = 'ok';
        await assertSettlesWithA3(h, change, name);
      }
    }
  });
});

test('SCR-010 SY-05 ② 다시 읽지 못하면 그사이 더 누르거나 모두 뺐어도 새 차이도 DELETE도 보내지 않고 되돌린다', async () => {
  for (const moment of MOMENTS) {
    for (const [what, act] of [['A3을 더 고름', pressAll('A3')], ['모두 놓음', release]]) {
      const name = `${moment}, ${what}`;
      const p = await pausedAt(moment, fresh(ADD), { did: applied, read: refused(LOST) });
      await p.during(act);
      await p.finish();
      assert.deepEqual(calls(p.h), [ADD.call, ADD.call, GET], name);
      assert.deepEqual(screen(p.h), holding(['A1'], ERROR), name);
      await assertSettlesWithA3(p.h, ADD, name);
    }
  }
});

/** 맞추기 차례가 끝난 답 없이 끝나는 꼴 */
const SETTLE_NO_ANSWER = [WITH_5XX[0], WITH_5XX[4], WITH_5XX[8], WITH_5XX[11], ONLY_LOST];
/** 앞 바꾸기를 기억한 화면에서 맞추기 차례 하나를 돌린다. 앞 차례에 서버가 한 일이 did이고, 맞추기 차례에는 아무것도 하지 못한다 */
async function settleTurn(change, did, act, { patch, read = OK, refresh = 'ok' }) {
  const h = await stuck(change, did);
  h.refresh = refresh;
  h.script.push(...patch);
  h.reads.push(read);
  await act(h);
  await settle();
  return h;
}

test('SCR-010 SY-06 ① 맞추기 차례도 끝난 답을 못 들으면 다시 읽고, 선택과 같으면 성공이다', async () => {
  for (const change of [ADD, REMOVE]) {
    for (const [what, errors, patches, waited] of SETTLE_NO_ANSWER) {
      const name = `${change.name}, ${what}`;
      const h = await settleTurn(change, applied, pressAll('A2'), { patch: errors.map(refused) });
      assert.deepEqual(calls(h), [...times(patches, change.call), GET], name);
      assertWaited(h, waited, name);
      assert.deepEqual(releasedIds(h), change.gone, name);
      assertReheldIn30s(h, name);
      await assertSynced(h, change.after, null, name);
    }
  }
});

test('SCR-010 SY-06 ② 다시 읽은 좌석이 선택과 다르고 이 차례 동안 선택이 그대로면, 다시 읽은 좌석으로 되돌려 오류를 알리고 새 차이를 보내지 않으며 앞 바꾸기를 잊는다', async () => {
  await eachCase(async (change, did, label) => {
    for (const [what, errors, patches] of SETTLE_NO_ANSWER) {
      const name = `${label}, ${what}`;
      const h = await settleTurn(change, did, pressAll('A3'), { patch: errors.map(refused) });
      assert.deepEqual(calls(h), [...times(patches, change.call), GET], name);
      assert.deepEqual(releasedIds(h), goneRead(change, did), name);
      await assertSynced(h, seatsRead(change, did), ERROR, name);
    }
  });
  // 같은 좌석을 다시 눌렀는데 서버가 바꾸지 않은 때도 같다
  for (const change of [ADD, REMOVE]) {
    const h = await settleTurn(change, refused, pressAll('A2'), { patch: [refused(crashed())] });
    assert.deepEqual(calls(h), [change.call, GET], change.name);
    await assertSynced(h, change.before, ERROR, change.name);
  }
  // 되돌린 [A1]에서 A2를 눌러 선택은 [A1, A2]인데 서버는 앞에서 A1을 A2로 바꿔 두었다. 선택과 다르고 그대로이므로 되돌린다(계획 '시험 이의' TO-1)
  const swapped = await settleTurn(SWAP, applied, pressAll('A2'), { patch: [refused(crashed())] });
  assert.deepEqual(calls(swapped), [SWAP.call, GET]);
  assert.deepEqual(releasedIds(swapped), ['A1']);
  await assertSynced(swapped, ['A2'], ERROR, SWAP.name);
});

/** 맞추기 차례(A3을 눌러 시작)에 A4를 더 눌렀을 때 이어 보낼 차이와 끝난 뒤 좌석 */
const SETTLE_MORE = [
  [ADD, refused, 'PATCH h1 +A3,A4', ['A1', 'A3', 'A4']],
  [ADD, applied, 'PATCH h1 +A3,A4 -A2', ['A1', 'A3', 'A4']],
  [REMOVE, refused, 'PATCH h1 +A3,A4', ['A1', 'A2', 'A3', 'A4']],
  // 앞에서 뺀 좌석은 되돌리며 다시 보였을 뿐이라 선택에서 빠진다
  [REMOVE, applied, 'PATCH h1 +A3,A4', ['A1', 'A3', 'A4']],
  [SWAP, refused, 'PATCH h1 +A3,A4', ['A1', 'A3', 'A4']],
  [SWAP, applied, 'PATCH h1 +A3,A4 -A2', ['A3', 'A4']],
];

test('SCR-010 SY-06 ③ 맞추기 차례 동안 선택이 바뀌었으면 새 차이로 잇고, 앞에서 뺀 좌석이 다시 보였을 뿐이면 선택에서 빼 방금 놓은 좌석으로 둔다', async () => {
  for (const moment of MOMENTS) {
    for (const [change, did, next, seats] of SETTLE_MORE) {
      const name = `${change.name}, ${moment}, 앞 차례에 서버가 ${did === applied ? '바꿈' : '바꾸지 않음'}`;
      const p = await pausedAt(moment, settling(change, did, pressAll('A3')));
      await p.during(pressAll('A4'));
      await p.finish();
      assert.deepEqual(calls(p.h), [change.call, change.call, GET, next], name);
      assert.deepEqual(screen(p.h), holding(seats), name);
      assert.deepEqual(p.h.srv.look(), both(seats), name);
      const had = [...change.before, ...seatsRead(change, did)];
      assert.deepEqual(releasedIds(p.h), sorted(had.filter((id) => !seats.includes(id))), name);
      assertReheldIn30s(p.h, name);
    }
    // 새로 누른 A3을 그사이 다시 뺐다. 옛 확정 좌석과 같아져도 서버 좌석과 다르면 차이를 보낸다
    for (const [change, did, rest, seats] of [
      [ADD, refused, [], ['A1']],
      [ADD, applied, ['PATCH h1 -A2'], ['A1']],
      [REMOVE, refused, [], ['A1', 'A2']],
      [REMOVE, applied, [], ['A1']],
    ]) {
      const name = `${change.name}, ${moment}, A3을 다시 뺌, 앞 차례에 서버가 ${did === applied ? '바꿈' : '바꾸지 않음'}`;
      const p = await pausedAt(moment, settling(change, did, pressAll('A3')));
      await p.during(pressAll('A3'));
      await p.finish();
      assert.deepEqual(calls(p.h), [change.call, change.call, GET, ...rest], name);
      await assertSynced(p.h, seats, null, name);
    }
  }
  // 그 앞에 연장이 성공했어도(홀드의 좌석은 확정 좌석 그대로다, SY-14) 다시 보인 A2를 선택에 남기지 않는다
  const extended = await pausedAt(MOMENTS[2], async (o) => {
    const h = await stuck(REMOVE, applied);
    await h.b.extend();
    assert.deepEqual(h.b.held().seatIds, ['A1', 'A2']);
    mark(h);
    h.script.push(...o.patch);
    h.reads.push(...o.reads);
    return { h, pressed: press(h, 'A3') };
  });
  await extended.during(pressAll('A4'));
  await extended.finish();
  assert.deepEqual(calls(extended.h), [REMOVE.call, REMOVE.call, GET, 'PATCH h1 +A3,A4']);
  assert.deepEqual(screen(extended.h), holding(['A1', 'A3', 'A4']));
  assert.deepEqual(releasedIds(extended.h), ['A2']);
});

test('SCR-010 SY-06 ④ 전체 해제 중이면 다시 읽은 뒤 DELETE로 잇는다. DELETE가 실패하면 다시 읽은 좌석으로 되돌리고 앞 바꾸기는 다시 보내지 않는다', async () => {
  await eachCase(async (change, did, label) => {
    for (const [what, errors, patches] of SETTLE_NO_ANSWER) {
      const name = `${label}, ${what}`;
      const h = await settleTurn(change, did, release, { patch: errors.map(refused) });
      assert.deepEqual(calls(h), [...times(patches, change.call), GET, DELETE], name);
      assert.deepEqual(screen(h), nothing({ kind: 'released' }), name);
      assert.deepEqual(h.srv.look(), NO_HOLD, name);
      assert.deepEqual(releasedIds(h), sorted([...change.before, ...seatsRead(change, did)]), name);
    }
    const h = await stuck(change, did);
    h.script.push(refused(crashed()));
    h.deletes.push(refused(down()));
    assert.deepEqual(await after(h, release), [change.call, GET, DELETE], label);
    assert.deepEqual(screen(h), holding(seatsRead(change, did), ERROR), label);
    assert.deepEqual(await after(h, release), [DELETE], label);
    assert.deepEqual(h.srv.look(), NO_HOLD, label);
  });
  // 남은 한 좌석을 지도에서 눌러 빼도 전체 해제다
  const last = await settleTurn(ADD, applied, pressAll('A1'), { patch: [refused(crashed())] });
  assert.deepEqual(calls(last), [ADD.call, GET, DELETE]);
  assert.deepEqual(last.srv.look(), NO_HOLD);
});

test('SCR-010 SY-06 ⑤ 다시 읽기도 실패하면 되돌리고 앞 바꾸기를 계속 기억한다. 전체 해제여도 DELETE를 보내지 않는다', async () => {
  await eachCase(async (change, did, label) => {
    for (const [why, error, refresh] of READ_FAILS) {
      for (const [what, act] of [['A3 더하기', pressAll('A3')], ['전체 해제', release]]) {
        const name = `${label}, ${what}, 다시 읽기는 ${why}`;
        const h = await settleTurn(change, did, act, { patch: [refused(crashed())], read: refused(error), refresh });
        assert.deepEqual(calls(h), [change.call, GET], name);
        assert.deepEqual(screen(h), holding(change.before, ERROR), name);
        assert.deepEqual(releasedIds(h), [], name);
        h.refresh = 'ok';
        await assertSettlesWithA3(h, change, name);
      }
    }
  });
});

test('SCR-010 SY-07 ① 5xx 뒤나 맞추기 차례의 423도 다시 읽어, 선택과 같으면 성공이고 다르면 되돌려 오류를 알리며, 앞 바꾸기를 잊는다', async () => {
  await eachCase(async (change, did, label) => {
    const resent = await run(change, { patch: [did(down()), PAUSED] });
    assert.deepEqual(calls(resent), [change.call, change.call, GET], label);
    resent.srv.pause(false);
    await assertSynced(resent, seatsRead(change, did), did === applied ? null : ERROR, label);

    const settled = await settleTurn(change, did, pressAll('A3'), { patch: [PAUSED] });
    assert.deepEqual(calls(settled), [change.call, GET], `${label}, 맞추기`);
    assert.deepEqual(settled.waits, [], `${label}, 맞추기`);
    settled.srv.pause(false);
    await assertSynced(settled, seatsRead(change, did), ERROR, `${label}, 맞추기`);
  });
  for (const change of [ADD, REMOVE]) {
    const same = await settleTurn(change, applied, pressAll('A2'), { patch: [PAUSED] });
    assert.deepEqual(calls(same), [change.call, GET], change.name);
    same.srv.pause(false);
    await assertSynced(same, change.after, null, change.name);
  }
});

test('SCR-010 SY-07 ② 423 뒤에 다시 읽는 사이 선택이 바뀌었으면 새 차이로 잇는다. 정지가 이어지면 그 차이의 423에서 되돌리고 멈춘다', async () => {
  const pausedOnce = refused(problem(423, 'sale-paused'));
  for (const moment of MOMENTS.slice(1)) {
    for (const [name, begin, more, call, next, seats, rolledBack] of [
      ['더하기', fresh(ADD), 'A3', ADD.call, 'PATCH h1 +A2,A3', ['A1', 'A2', 'A3'], ['A1']],
      ['빼기를 맞추는 차례', settling(REMOVE, applied, pressAll('A3')), 'A4', REMOVE.call, 'PATCH h1 +A3,A4', ['A1', 'A3', 'A4'], ['A1']],
    ]) {
      const label = `${name}, ${moment}`;
      const p = await pausedAt(moment, begin, { second: pausedOnce });
      await p.during(pressAll(more));
      await p.finish();
      assert.deepEqual(calls(p.h), [call, call, GET, next], label);
      assert.deepEqual(screen(p.h), holding(seats), label);
      assert.deepEqual(p.h.srv.look(), both(seats), label);

      const still = await pausedAt(moment, begin, { second: PAUSED });
      await still.during(pressAll(more));
      await still.finish();
      assert.deepEqual(calls(still.h), [call, call, GET, next], `${label}, 정지가 이어짐`);
      assert.deepEqual(screen(still.h), holding(rolledBack, ERROR), `${label}, 정지가 이어짐`);
    }
  }
});

test('SCR-010 SY-07 ③ 423이어도 전체 해제면 다시 읽기의 성패와 상관없이 DELETE로 잇는다', async () => {
  for (const [why, read] of [['성공', OK], ...READ_FAILS.slice(0, 3).map(([name, error]) => [name, refused(error)])]) {
    await eachCase(async (change, did, label) => {
      const name = `${label}, 맞추기, 다시 읽기는 ${why}`;
      const h = await settleTurn(change, did, release, { patch: [PAUSED], read });
      assert.deepEqual(calls(h), [change.call, GET, DELETE], name);
      assert.deepEqual(screen(h), nothing({ kind: 'released' }), name);
      assert.deepEqual(h.srv.look(), NO_HOLD, name);
    });
    for (const [fact, did] of SERVER_FACTS) {
      const name = `다시 보낸 답이 423, 서버: ${fact}, 다시 읽기는 ${why}`;
      const p = await pausedAt(MOMENTS[1], fresh(ADD), { did, second: PAUSED, read });
      await p.during(release);
      await p.finish();
      assert.deepEqual(calls(p.h), [ADD.call, ADD.call, GET, DELETE], name);
      assert.deepEqual(screen(p.h), nothing({ kind: 'released' }), name);
      assert.deepEqual(p.h.srv.look(), NO_HOLD, name);
    }
  }
});

test('SCR-010 SY-07 ④ 423 뒤의 DELETE까지 실패하면, 다시 읽었으면 그 좌석으로 되돌리고 못 읽었으면 앞 좌석으로 되돌려 계속 기억한다', async () => {
  const failed = async (read) => {
    const h = await stuck(ADD, applied);
    h.script.push(PAUSED);
    h.reads.push(read);
    h.deletes.push(refused(down()));
    assert.deepEqual(await after(h, release), [ADD.call, GET, DELETE]);
    h.srv.pause(false);
    return h;
  };
  await assertSynced(await failed(OK), ['A1', 'A2'], ERROR, '다시 읽음');
  const unread = await failed(refused(LOST));
  assert.deepEqual(screen(unread), holding(['A1'], ERROR));
  await assertSettlesWithA3(unread, ADD, '못 읽음');
});

test('SCR-010 SY-07 ⑤ 5xx 없이 응답만 한 번 잃은 뒤의 423도 다시 읽어 맞춘다. 못 읽으면 기억하고, 전체 해제면 DELETE로 잇는다', async () => {
  await eachCase(async (change, did, label) => {
    const h = await run(change, { patch: [did(LOST), PAUSED] });
    assert.deepEqual(calls(h), [change.call, change.call, GET], label);
    assert.deepEqual(h.waits, [], label);
    h.srv.pause(false);
    await assertSynced(h, seatsRead(change, did), did === applied ? null : ERROR, label);

    const unread = await run(change, { patch: [did(LOST), PAUSED], reads: [refused(LOST)] });
    assert.deepEqual(calls(unread), [change.call, change.call, GET], `${label}, 못 읽음`);
    assert.deepEqual(screen(unread), holding(change.before, ERROR), `${label}, 못 읽음`);
    unread.srv.pause(false);
    await assertSettlesWithA3(unread, change, `${label}, 못 읽음`);
  });
  for (const [why, read] of [['성공', OK], ['실패', refused(LOST)]]) {
    const p = await pausedAt(MOMENTS[1], fresh(ADD), { first: applied(LOST), second: PAUSED, read });
    await p.during(release);
    await p.finish();
    assert.deepEqual(calls(p.h), [ADD.call, ADD.call, GET, DELETE], `다시 읽기 ${why}`);
    assert.deepEqual(screen(p.h), nothing({ kind: 'released' }), `다시 읽기 ${why}`);
    assert.deepEqual(p.h.srv.look(), NO_HOLD, `다시 읽기 ${why}`);
  }
});

test('SCR-010 SY-07 ⑥ 423 뒤 전체 해제여도 다시 읽기가 404면 홀드 끝, 세션 끝이면 세션 끝이고 DELETE를 보내지 않는다', async () => {
  for (const [turn, begin] of [['보통의 차례', fresh(ADD)], ['맞추기 차례', settling(ADD, refused, pressAll('A3'))]]) {
    const releasing = async (read) => {
      const p = await pausedAt(MOMENTS[1], begin, { second: PAUSED, read });
      await p.during(release);
      await p.finish();
      assert.deepEqual(calls(p.h), [ADD.call, ADD.call, GET], turn);
      return p.h;
    };
    const gone = await releasing(refused(problem(404, 'hold-not-found')));
    assert.deepEqual(screen(gone), nothing({ kind: 'expired' }), turn);
    assert.deepEqual(releasedIds(gone), ['A1'], turn);
    for (const [status, error] of SESSION_OVER) {
      assert.equal((await releasing(refused(error))).b.actor.getSnapshot().value, 'ended', `${turn}, ${status}`);
    }
  }
});

test('SCR-010 SY-08 ① 5xx를 받은 뒤나 맞추기 차례가 서버의 답이 아닌 실패로 끝나도 다시 읽어 맞춘다', async () => {
  for (const [why, error, refresh] of NOT_SERVER) {
    await eachCase(async (change, did, label) => {
      const name = `${label}, ${why}`;
      const resent = await run(change, { patch: [did(down()), refused(error)], refresh });
      assert.deepEqual(calls(resent), [change.call, change.call, GET], name);
      await assertSynced(resent, seatsRead(change, did), did === applied ? null : ERROR, name);

      const settled = await settleTurn(change, did, pressAll('A3'), { patch: [refused(error)], refresh });
      assert.deepEqual(calls(settled), [change.call, GET], `${name}, 맞추기`);
      await assertSynced(settled, seatsRead(change, did), ERROR, `${name}, 맞추기`);

      const released = await settleTurn(change, did, release, { patch: [refused(error)], refresh });
      assert.deepEqual(calls(released), [change.call, GET, DELETE], `${name}, 전체 해제`);
      assert.deepEqual(screen(released), nothing({ kind: 'released' }), `${name}, 전체 해제`);
      assert.deepEqual(released.srv.look(), NO_HOLD, `${name}, 전체 해제`);
    });
    const p = await pausedAt(MOMENTS[1], fresh(ADD), { second: refused(error) });
    p.h.refresh = refresh;
    await p.during(pressAll('A3'));
    await p.finish();
    assert.deepEqual(calls(p.h), [ADD.call, ADD.call, GET, 'PATCH h1 +A2,A3'], `${why}, 더 누름`);
    assert.deepEqual(screen(p.h), holding(['A1', 'A2', 'A3']), `${why}, 더 누름`);
  }
});

test('SCR-010 SY-08 ② 5xx도 응답 유실도 없는 보통 차례의 같은 실패는 다시 읽지 않고 되돌리며 기억하지 않는다', async () => {
  for (const change of CHANGES) {
    for (const [why, error, refresh] of NOT_SERVER) {
      const name = `${change.name}, ${why}`;
      const h = await run(change, { patch: [refused(error)], refresh });
      assert.deepEqual(calls(h), [change.call], name);
      await assertSynced(h, change.before, ERROR, name);
    }
  }
});

test('SCR-010 SY-08 ③ 5xx 없이 응답만 한 번 잃은 뒤 서버의 답이 아닌 실패로 끝나도 다시 읽어 맞추고, 못 읽으면 기억한다', async () => {
  for (const [why, error, refresh] of NOT_SERVER) {
    await eachCase(async (change, did, label) => {
      const name = `${label}, ${why}`;
      const h = await run(change, { patch: [did(LOST), refused(error)], refresh });
      assert.deepEqual(calls(h), [change.call, change.call, GET], name);
      await assertSynced(h, seatsRead(change, did), did === applied ? null : ERROR, name);

      const unread = await run(change, { patch: [did(LOST), refused(error)], reads: [refused(LOST)], refresh });
      assert.deepEqual(calls(unread), [change.call, change.call, GET], `${name}, 못 읽음`);
      assert.deepEqual(screen(unread), holding(change.before, ERROR), `${name}, 못 읽음`);
      unread.refresh = 'ok';
      await assertSettlesWithA3(unread, change, `${name}, 못 읽음`);
    });
  }
  // 잃은 뒤라도 끝난 답(4xx)을 들으면 다시 읽지 않는다
  for (const [name, error, notice, refreshed] of REFUSALS) {
    const h = await run(ADD, { patch: [refused(LOST), refused(error)] });
    assert.deepEqual(calls(h), [ADD.call, ADD.call], name);
    assert.deepEqual(screen(h), holding(['A1'], notice, refreshed), name);
  }
});

/** 끝난 홀드에 늦게 오는 GET의 답 */
const LATE_READS = [
  ['앞 좌석 그대로', () => ({ holdId: 'h1', seatIds: ['A1'], expiresAt: EXPIRES_AT })],
  ['서버가 바꾼 좌석', () => ({ holdId: 'h1', seatIds: ['A1', 'A2'], expiresAt: EXPIRES_AT })],
  ['404', refused(problem(404, 'hold-not-found'))],
  ['이름 있는 401', refused(problem(401, 'purchase-session-ended'))],
  ['503', refused(down())],
  ['통신 오류', refused(LOST)],
];
/** 그대로여야 하는 것 전부: 화면·홀드·저장값·지도에 보낸 것·연장 표시·보낸 요청 */
const everything = (h) => structuredClone({ screen: screen(h), held: h.b.held(), saved: h.saved, extended: context(h).extended, calls: calls(h) });

test('SCR-010 SY-09 ① 다시 읽는 사이 만료되거나 예매를 그만두거나 화면을 떠나면, 늦은 답이 무엇이든 버리고 더 보내지 않는다', async () => {
  for (const [turn, begin] of TURNS) {
    for (const [what, act, sent] of [
      ['만료', expire, []],
      ['그만두기', (h) => h.b.leave(), ['LEAVE']],
      ['화면을 떠남', (h) => h.b.dispose(), []],
    ]) {
      for (const [answer, read] of LATE_READS) {
        for (const more of [[], ['A4']]) {
          const name = `${turn}, ${what}, 늦은 답은 ${answer}, 더 누른 좌석 ${more.length}`;
          const p = await pausedAt(MOMENTS[2], begin, { read });
          await p.during(pressAll(...more));
          await p.during(act);
          const before = everything(p.h);
          assert.deepEqual(before.calls, [ADD.call, ADD.call, GET, ...sent], name);
          await p.finish();
          assert.deepEqual(everything(p.h), before, name);
        }
      }
    }
  }
});

test('SCR-010 SY-09 ② 다시 읽는 사이 만료되고 새 홀드를 만들면, 늦은 답이 새 홀드를 건드리지 않고 앞 바꾸기로 기억되지도 않는다', async () => {
  for (const [answer, read] of LATE_READS) {
    const p = await pausedAt(MOMENTS[2], fresh(ADD), { read });
    await p.during(async (h) => expire(h));
    await p.during(pressAll('A3'));
    await p.finish();
    assert.deepEqual(calls(p.h), [ADD.call, ADD.call, GET, 'POST A3'], answer);
    assert.deepEqual(screen(p.h), holding(['A3']), answer);
    assert.equal(p.h.b.held().holdId, 'h2', answer);
    assert.deepEqual(await after(p.h, pressAll('A4')), ['PATCH h2 +A4'], answer);
  }
});

/** 연장이 들어간 화면: 표시·만료(홀드와 저장값)가 모두 새 값이다 */
function assertExtended(h, ids, notice, name, refreshed = []) {
  assert.deepEqual(screen(h), holding(ids, notice, refreshed), name);
  assert.equal(context(h).extended, true, name);
  const { expiresAt, extendable, deadlineWall } = h.b.held();
  assert.deepEqual({ expiresAt, extendable, deadlineWall }, { expiresAt: EXTENDED_AT, extendable: false, deadlineWall: Date.parse(EXTENDED_AT) }, name);
  assert.equal(h.saved.hold.expiresAt, EXTENDED_AT, name);
}
/** PATCH 하나의 답을 붙든 보통의 바꾸기. answer가 그 답이다 */
async function answering(change, answer) {
  const g = gate();
  const { h, pressed } = await start(change, { patch: [slowly(g, answer)] });
  const all = [pressed];
  await settle();
  assert.equal(g.started, true, change.name);
  return {
    h,
    async during(act) {
      all.push(act(h));
      await settle();
    },
    async finish() {
      g.open();
      await Promise.all(all);
      await settle();
    },
  };
}
/** 연장을 누른다. 미룬 연장의 약속이 언제 끝나는지는 정하지 않아 기다리지 않는다 */
const extendNow = async (h) => void extend(h);

test('SCR-010 SY-10 ① 바꾸는 중에 누른 연장은 바로 보내지 않고, 바꾼 뒤 한 번 보낸다. 여러 번 눌러도 한 번이다', async () => {
  for (const change of CHANGES) {
    for (const presses of [1, 3]) {
      const name = `${change.name}, ${presses}번 누름`;
      const p = await answering(change, OK);
      for (let i = 0; i < presses; i += 1) await p.during(extendNow);
      assert.deepEqual(calls(p.h), [change.call], name);
      await p.finish();
      assert.deepEqual(calls(p.h), [change.call, EXTEND], name);
      assertExtended(p.h, change.after, null, name);
      assert.deepEqual(await after(p.h, pressAll('A3')), ['PATCH h1 +A3'], name);
    }
    // 다시 보내고 다시 읽는 동안에도 같다
    for (const moment of MOMENTS) {
      const name = `${change.name}, ${moment}`;
      const p = await pausedAt(moment, fresh(change), { did: applied });
      const sent = calls(p.h);
      await p.during(extendNow);
      assert.deepEqual(calls(p.h), sent, name);
      await p.finish();
      assert.deepEqual(calls(p.h), [change.call, change.call, GET, EXTEND], name);
      assertExtended(p.h, change.after, null, name);
    }
  }
});

test('SCR-010 SY-10 ② 그사이 더 누른 좌석이 있으면 그 바꾸기까지 끝난 뒤에 보낸다', async () => {
  const p = await answering(ADD, OK);
  await p.during(extendNow);
  await p.during(pressAll('A3'));
  const second = gate();
  p.h.script.push(slowly(second, OK));
  const finished = p.finish();
  await settle();
  assert.equal(second.started, true);
  assert.deepEqual(calls(p.h), [ADD.call, 'PATCH h1 +A3']);
  const more = press(p.h, 'A4');
  second.open();
  await Promise.all([finished, more]);
  await settle();
  assert.deepEqual(calls(p.h), [ADD.call, 'PATCH h1 +A3', 'PATCH h1 +A4', EXTEND]);
  assertExtended(p.h, ['A1', 'A2', 'A3', 'A4'], null, '두 번 더 누름');
});

/** 되돌리는 거절: REFUSALS와 판매 정책 */
const ROLLED_BACK = [...REFUSALS, ['403 판매 정책', problem(403, 'sale-policy-denied', { reason: 'PRESALE_ONLY' }), { kind: 'sale-policy', reason: 'PRESALE_ONLY' }, [], []]];

test('SCR-010 SY-11 ① 바꾸기가 거절된 뒤에도 미룬 연장을 보내고, 성공하면 새 만료가 들어가되 앞 안내를 지우지 않는다', async () => {
  for (const [name, error, notice, refreshed] of ROLLED_BACK) {
    const p = await answering(ADD, refused(error));
    await p.during(extendNow);
    await p.finish();
    assert.deepEqual(calls(p.h), [ADD.call, EXTEND], name);
    assertExtended(p.h, ['A1'], notice, name, refreshed);
  }
});

test('SCR-010 SY-10 ③ 바꾸기가 5xx로 끝나도 연장을 보내고, 되돌렸으면 오류 안내가 남는다. 다시 읽지 못해 앞 바꾸기를 기억한 채여도 같고, 기억은 그대로다', async () => {
  await eachCase(async (change, did, name) => {
    const reread = await pausedAt(MOMENTS[1], fresh(change), { did });
    await reread.during(extendNow);
    await reread.finish();
    assert.deepEqual(calls(reread.h), [change.call, change.call, GET, EXTEND], name);
    assertExtended(reread.h, seatsRead(change, did), did === applied ? null : ERROR, name);

    const unread = await pausedAt(MOMENTS[1], fresh(change), { did, read: refused(LOST) });
    await unread.during(extendNow);
    await unread.finish();
    assert.deepEqual(calls(unread.h), [change.call, change.call, GET, EXTEND], name);
    assertExtended(unread.h, change.before, ERROR, name);
    await assertSettlesWithA3(unread.h, change, name);
  });
});

test('SCR-010 SY-10 ④ 맞추기 차례에 누른 연장도 새 차이까지 끝난 뒤 한 번 보낸다', async () => {
  for (const change of CHANGES) {
    const p = await pausedAt(MOMENTS[1], settling(change, applied, pressAll('A3')), { second: OK });
    await p.during(extendNow);
    await p.finish();
    assert.deepEqual(calls(p.h), [change.call, change.call, change.nextCall, EXTEND], change.name);
    assertExtended(p.h, change.nextAfter, null, change.name);
  }
});

test('SCR-010 SY-10 ⑤ 홀드나 세션이 끝났거나 새 홀드가 생겼으면 연장을 보내지 않고, 새 홀드로 새지 않는다', async () => {
  const noop = async () => {};
  const over = async (h) => expire(h);
  for (const [name, answer, act, sent] of [
    ['바꾸기가 404', ({ srv }) => (srv.expire('h1'), refused(problem(404, 'hold-not-found'))()), noop, [ADD.call]],
    ['만료', OK, over, [ADD.call]],
    ['전체 해제', OK, release, [ADD.call, DELETE]],
  ]) {
    // 만료된 뒤 늦게 닿은 바꾸기는 서버에서 404다
    const p = await answering(ADD, answer);
    await p.during(extendNow);
    await p.during(act);
    await p.finish();
    assert.deepEqual(calls(p.h), sent, name);
    await assertFreshHold(p.h, name);
    assert.equal(context(p.h).extended, false, name);
  }

  // 앞 바꾸기의 답을 기다리는 채 만료되고 새 홀드를 만들었다
  const replaced = await answering(ADD, OK);
  await replaced.during(extendNow);
  await replaced.during(over);
  await replaced.during(pressAll('A3'));
  await replaced.finish();
  assert.deepEqual(calls(replaced.h), [ADD.call, 'POST A3']);
  assert.deepEqual(await after(replaced.h, pressAll('A4')), ['PATCH h2 +A4']);
  assert.deepEqual(screen(replaced.h), holding(['A3', 'A4']));

  // 해제하는 사이 새 좌석을 골라 새 홀드로 이어졌다
  const released = await answering(ADD, OK);
  const deleting = gate();
  released.h.deletes.push(slowly(deleting, OK));
  await released.during(release);
  const finished = released.finish();
  await settle();
  assert.equal(deleting.started, true);
  await extendNow(released.h);
  const more = press(released.h, 'A3');
  deleting.open();
  await Promise.all([finished, more]);
  await settle();
  assert.deepEqual(calls(released.h), [ADD.call, DELETE, 'POST A3']);
  assert.deepEqual(await after(released.h, pressAll('A4')), ['PATCH h2 +A4']);

  for (const [status, error] of SESSION_OVER) {
    const p = await answering(ADD, refused(error));
    await p.during(extendNow);
    await p.finish();
    assert.deepEqual(calls(p.h), [ADD.call], status);
    assert.equal(p.h.b.actor.getSnapshot().value, 'ended', status);
  }
  const left = await answering(ADD, OK);
  await left.during(extendNow);
  await left.during((h) => h.b.leave());
  await left.finish();
  assert.deepEqual(calls(left.h), [ADD.call, 'LEAVE']);
});

test('SCR-010 SY-10 ⑥ 전체 해제가 실패해 홀드가 남으면 보낸다(자동 배정 홀드도 같다)', async () => {
  for (const [why, error, notice] of [
    ['503', down(), ERROR],
    ['결제 중', problem(409, 'hold-in-payment'), { kind: 'in-payment' }],
  ]) {
    for (const [kind, hold, ids] of [
      ['직접 고른 홀드', pressAll('A1', 'A2'), ['A1', 'A2']],
      ['자동 배정 홀드', (h) => h.b.autoHold(WISH), null],
    ]) {
      const name = `${kind}, ${why}`;
      const h = openScreen();
      await hold(h);
      const deleting = gate();
      h.deletes.push(slowly(deleting, refused(error)));
      mark(h);
      const releasing = release(h);
      await settle();
      assert.equal(deleting.started, true, name);
      await extendNow(h);
      await settle();
      assert.deepEqual(calls(h), [DELETE], name);
      deleting.open();
      await releasing;
      await settle();
      assert.deepEqual(calls(h), [DELETE, EXTEND], name);
      if (ids) assertExtended(h, ids, notice, name);
      // 자동 배정 홀드는 고른 좌석이 없다
      const { value } = h.b.actor.getSnapshot();
      assert.deepEqual({ value, extended: context(h).extended, notice: context(h).notice, until: h.b.held().expiresAt }, { value: 'held', extended: true, notice, until: EXTENDED_AT }, name);
    }
  }
});

test('SCR-010 SY-10 ⑦ 미룬 연장의 답을 기다리는 사이 좌석을 누르면 그 답을 기다리지 않고 바로 바꾸는 중이 되어 바꾸기를 보낸다. 어느 답이 먼저 와도 둘 다 들어간다', async () => {
  for (const first of ['연장', '바꾸기']) {
    const p = await answering(ADD, OK);
    const extending = gate();
    const amending = gate();
    p.h.extensions.push(slowly(extending, OK));
    p.h.script.push(slowly(amending, OK));
    await p.during(extendNow);
    const finished = p.finish();
    await settle();
    assert.equal(extending.started, true, first);
    assert.equal(p.h.b.actor.getSnapshot().value, 'held', first);
    const more = press(p.h, 'A3');
    await settle();
    // 연장의 답은 아직 오지 않았다. held에 머물면 A3 없이 [결제하기]가 열린다
    assert.equal(p.h.b.actor.getSnapshot().value, 'amending', first);
    assert.deepEqual(screen(p.h).picks, ['A1', 'A2', 'A3'], first);
    assert.deepEqual(calls(p.h), [ADD.call, EXTEND, 'PATCH h1 +A3'], first);
    for (const g of first === '연장' ? [extending, amending] : [amending, extending]) {
      g.open();
      await settle();
    }
    await Promise.all([finished, more]);
    assert.deepEqual(calls(p.h), [ADD.call, EXTEND, 'PATCH h1 +A3'], first);
    assertExtended(p.h, ['A1', 'A2', 'A3'], null, first);
  }
});

test('SCR-010 SY-11 ② 미룬 연장이 실패하면 지금의 연장 실패 처리와 같고, 그 안내가 앞 안내를 대신한다. 다시 보내지 않는다', async () => {
  const lostSeat = refused(problem(409, 'seat-already-held'));
  const failed = async (error, refresh = 'ok') => {
    const p = await answering(ADD, lostSeat);
    p.h.extensions.push(refused(error));
    await p.during(extendNow);
    p.h.refresh = refresh;
    await p.finish();
    assert.deepEqual(calls(p.h), [ADD.call, EXTEND]);
    return p.h;
  };
  for (const [name, error, refresh, notice] of [
    ['503', down(), 'ok', ERROR],
    ['통신 오류', LOST, 'ok', ERROR],
    ['토큰 갱신의 일시 장애', expiredCookie(), 'unavailable', ERROR],
    ['결제 중', problem(409, 'hold-in-payment'), 'ok', { kind: 'in-payment' }],
  ]) {
    const h = await failed(error, refresh);
    assert.deepEqual(screen(h), holding(['A1'], notice, [['A2']]), name);
    assert.equal(context(h).extended, false, name);
    assert.equal(h.b.held().expiresAt, EXPIRES_AT, name);
    h.refresh = 'ok';
    assert.deepEqual(await after(h, pressAll('A3')), ['PATCH h1 +A3'], name);
  }
  const gone = await failed(problem(404, 'hold-not-found'));
  assert.deepEqual(screen(gone), { ...nothing({ kind: 'expired' }), refreshed: [['A2']] });
  for (const [status, error] of SESSION_OVER) {
    assert.equal((await failed(error)).b.actor.getSnapshot().value, 'ended', status);
  }
});

test('SCR-010 SY-11 ③ 미룬 연장이 두 번째 연장이라 409면 다시 읽어 실제 만료로 맞추고, 성공과 같이 앞 안내를 지우지 않는다', async () => {
  for (const [name, answer, ids, notice, refreshed] of [
    ['바꾸기 성공', OK, ['A1', 'A2'], null, []],
    ...ROLLED_BACK.map(([what, error, said, zones]) => [what, refused(error), ['A1'], said, zones]),
  ]) {
    const p = await answering(ADD, answer);
    await p.during(extendNow);
    // 그사이 다른 탭이 연장했다
    p.h.srv.extend('h1');
    await p.finish();
    assert.deepEqual(calls(p.h), [ADD.call, EXTEND, GET], name);
    assertExtended(p.h, ids, notice, name, refreshed);
  }
  // 5xx로 되돌린 뒤의 오류 안내도 남는다
  const failed = await pausedAt(MOMENTS[1], fresh(ADD));
  await failed.during(extendNow);
  failed.h.srv.extend('h1');
  await failed.finish();
  assert.deepEqual(calls(failed.h), [ADD.call, ADD.call, GET, EXTEND, GET]);
  assertExtended(failed.h, ['A1'], ERROR, '5xx');
});

test('SCR-010 SY-11 ④ held에서 바로 누른 연장은 지금처럼 바로 보내고, 성공하면 앞 안내를 지운다', async () => {
  const h = await run(ADD, { patch: [refused(problem(409, 'seat-already-held'))] });
  assert.deepEqual(screen(h), holding(['A1'], { kind: 'lost', suggested: [] }, [['A2']]));
  assert.deepEqual(await after(h, extend), [EXTEND]);
  assertExtended(h, ['A1'], null, '바로 누름', [['A2']]);
});

test('SCR-010 SY-12 ① 화면을 떠난 뒤에는 도는 차례가 끝나도 요청이 더 나가지 않는다. 좌석을 더 눌러 두었거나 연장을 미뤄 두었어도 같다', async () => {
  const leavings = [
    ['그대로', []],
    ['A3을 더 누름', [pressAll('A3')]],
    ['모두 뺌', [release]],
    ['연장을 미룸', [extendNow]],
    ['A3을 더 누르고 연장을 미룸', [pressAll('A3'), extendNow]],
  ];
  const check = async (p, acts, name) => {
    for (const act of acts) await p.during(act);
    p.h.b.dispose();
    const before = everything(p.h);
    await p.finish();
    assert.deepEqual(everything(p.h), before, name);
  };
  for (const [what, acts] of leavings) {
    for (const [answer, reply] of [['성공', OK], ['409', refused(problem(409, 'seat-already-held'))], ['500', refused(crashed())], ['응답 잃음', refused(LOST)], ['404', refused(problem(404, 'hold-not-found'))]]) {
      await check(await answering(ADD, reply), acts, `${what}, 바꾸기의 늦은 답은 ${answer}`);
    }
    for (const moment of MOMENTS) {
      await check(await pausedAt(moment, fresh(ADD), { did: applied }), acts, `${what}, ${moment}`);
      await check(await pausedAt(moment, settling(ADD, applied, pressAll('A4'))), acts, `${what}, 맞추기 차례, ${moment}`);
    }
  }
});

test('SCR-010 SY-12 ② 첫 홀드나 해제의 답을 기다리는 사이 떠나도 더 누른 좌석의 요청이 나가지 않는다', async () => {
  const createGate = gate();
  const creating = openScreen({ createGate });
  const picked = [press(creating, 'A1'), press(creating, 'A2')];
  await settle();
  creating.b.dispose();
  createGate.open();
  await Promise.all(picked);
  await settle();
  assert.deepEqual(calls(creating), ['POST A1']);

  const deleting = gate();
  const h = openScreen();
  await press(h, 'A1');
  h.deletes.push(slowly(deleting, OK));
  mark(h);
  const released = [release(h), press(h, 'A2')];
  await settle();
  assert.equal(deleting.started, true);
  h.b.dispose();
  deleting.open();
  await Promise.all(released);
  await settle();
  assert.deepEqual(calls(h), [DELETE]);
});

test('SCR-010 SY-12 ③ 연장의 답을 기다리는 사이 떠났으면, 늦게 온 200은 저장하지 않고 두 번째 연장 409에는 다시 읽지 않는다', async () => {
  const already = refused(problem(409, 'hold-already-extended'));
  /** 떠나기 전에 서버가 처리한 답이 늦게 왔다 */
  const extendedHold = () => ({ holdId: 'h1', seatIds: ['A1'], expiresAt: EXTENDED_AT, extendable: false });
  /** 바로 누른 연장과, 바꾸기가 끝난 뒤 나간 미룬 연장 */
  const starts = [
    ['바로 누른 연장', async (h) => ({ waiting: [extend(h)], ids: ['A1'], sent: [EXTEND] })],
    ['미룬 연장', async (h) => {
      const g = gate();
      h.script.push(slowly(g, OK));
      const waiting = [press(h, 'A2')];
      await settle();
      await extendNow(h);
      g.open();
      return { waiting, ids: ['A1', 'A2'], sent: [ADD.call, EXTEND] };
    }],
  ];
  for (const [kind, begin] of starts) {
    for (const [what, go, left] of [['화면을 떠남', (h) => h.b.dispose(), []], ['그만두기', (h) => h.b.leave(), ['LEAVE']]]) {
      for (const [answer, arm, read] of [
        ['200', (h, g) => h.extensions.push(slowly(g, extendedHold)), []],
        ['409', (h, g) => h.extensions.push(slowly(g, already)), []],
        ['409 뒤 다시 읽기의 200', (h, g) => (h.extensions.push(already), h.reads.push(slowly(g, extendedHold))), [GET]],
      ]) {
        const name = `${kind}, ${what}, 늦은 답은 ${answer}`;
        const h = openScreen();
        await press(h, 'A1');
        const g = gate();
        arm(h, g);
        mark(h);
        const { waiting, ids, sent } = await begin(h);
        await settle();
        assert.equal(g.started, true, name);
        assert.deepEqual(calls(h), [...sent, ...read], name);
        await go(h);
        const before = everything(h);
        g.open();
        await Promise.all(waiting);
        await settle();
        assert.deepEqual(everything(h), before, name);
        assert.deepEqual(calls(h), [...sent, ...read, ...left], name);
        // 떠난 화면의 저장값은 연장 앞 그대로이고(결제 화면이 서버에서 다시 읽는다), 그만두면 비어 있다
        const { hold } = h.saved;
        assert.deepEqual(hold && [hold.seatIds, hold.expiresAt], left.length > 0 ? null : [ids, EXPIRES_AT], name);
      }
    }
  }
});

const WISH = { firstTierId: 'R', count: 2, wheelchair: false, allowSplit: false };
const DISPOSE = ['화면을 떠남', (h) => h.b.dispose()];
const LEAVE = ['그만두기', (h) => h.b.leave()];
const EXPIRE = ['만료', expire];
/** 좌석을 잡아 둔 화면에 답을 넣는다 */
const heldWith = async (arm) => {
  const h = openScreen();
  await press(h, 'A1');
  arm(h);
  return h;
};
/** 이름 없는 401을 받아 토큰을 갱신하는 요청: [이름, 화면, 동작, 보낸 요청, 그사이 일어날 수 있는 끝] */
const RENEWING = [
  ['첫 홀드', async () => openScreen(), (h) => (h.creates.push(refused(expiredCookie())), press(h, 'A1')), ['POST A1'], [DISPOSE, LEAVE]],
  ['자동 배정', async () => openScreen(), (h) => (h.creates.push(refused(expiredCookie())), h.b.autoHold(WISH)), ['POST auto'], [DISPOSE, LEAVE]],
  ['바꾸기', () => heldWith((h) => h.script.push(refused(expiredCookie()))), (h) => press(h, 'A2'), [ADD.call], [DISPOSE, LEAVE, EXPIRE]],
  ['연장', () => heldWith((h) => h.extensions.push(refused(expiredCookie()))), extend, [EXTEND], [DISPOSE, LEAVE, EXPIRE]],
  ['해제', () => heldWith((h) => h.deletes.push(refused(expiredCookie()))), release, [DELETE], [DISPOSE, LEAVE, EXPIRE]],
  ['바꾸기 뒤의 다시 읽기', () => heldWith((h) => (h.script.push(refused(crashed())), h.reads.push(refused(expiredCookie())))), (h) => press(h, 'A2'), [ADD.call, GET], [DISPOSE, LEAVE, EXPIRE]],
  ['두 번째 연장 409 뒤의 다시 읽기', () => heldWith((h) => (h.srv.extend('h1'), h.reads.push(refused(expiredCookie())))), extend, [EXTEND, GET], [DISPOSE, LEAVE, EXPIRE]],
  ['해제 응답을 잃은 뒤의 다시 읽기', () => heldWith((h) => (h.deletes.push(refused(LOST)), h.reads.push(refused(expiredCookie())))), release, [DELETE, GET], [DISPOSE, LEAVE, EXPIRE]],
  ['멈춘 홀드의 다시 읽기', async () => {
    const h = openScreen();
    h.srv.freeze(true);
    await press(h, 'A1');
    h.reads.push(refused(expiredCookie()));
    return h;
  }, (h) => h.b.refreshFrozen(), [GET], [DISPOSE, LEAVE]],
];

test('SCR-010 SY-12 ④ 토큰을 갱신하는 사이 떠나거나 그만두거나 만료되면, 갱신이 되어도 요청을 다시 보내지 않는다', async () => {
  for (const [kind, open, act, sent, ends] of RENEWING) {
    for (const [what, go] of ends) {
      const name = `${kind}, ${what}`;
      const h = await open();
      mark(h);
      h.refreshGate = gate();
      const waiting = act(h);
      await settle();
      assert.equal(h.refreshGate.started, true, name);
      assert.deepEqual(calls(h), sent, name);
      await go(h);
      const before = everything(h);
      assert.deepEqual(before.calls, [...sent, ...(go === LEAVE[1] ? ['LEAVE'] : [])], name);
      h.refreshGate.open();
      await waiting;
      await settle();
      assert.equal(h.refreshes, 1, name);
      assert.deepEqual(everything(h), before, name);
    }
    // 아무 일도 없으면 지금처럼 갱신한 뒤 한 번 다시 보낸다
    const h = await open();
    mark(h);
    await act(h);
    await settle();
    assert.deepEqual(calls(h).slice(0, sent.length + 1), [...sent, sent.at(-1)], `${kind}, 그대로 있음`);
  }
});

test('SCR-010 SY-12 ⑤ 새로고침 뒤 되살리려 다시 읽다가 토큰을 갱신하는 사이 떠나도 다시 읽지 않는다. 일시 장애의 되풀이도 멈춘다', async (t) => {
  t.after(() => t.mock.timers.reset());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [what, go] of [DISPOSE, LEAVE]) {
    const h = openScreen({ savedHoldId: 'h1', reads: times(CALL_CAP, refused(expiredCookie())) });
    h.refreshGate = gate();
    void h.b.restore();
    await settle();
    assert.equal(h.refreshGate.started, true, what);
    assert.deepEqual(calls(h), [GET], what);
    await go(h);
    const before = everything(h);
    h.refreshGate.open();
    // 되살리기는 일시 장애면 2초 간격으로 세 번 더 읽는다(HOT-356)
    for (let i = 0; i < 4; i += 1) {
      await settle();
      t.mock.timers.tick(2000);
    }
    await settle();
    assert.deepEqual(everything(h), before, what);
  }
});

test('SCR-010 SY-12 ⑥ 예매 그만두기 자신의 요청은 토큰을 갱신한 뒤 한 번 다시 보낸다. 그사이 화면이 사라져도 같다', async () => {
  for (const disposed of [false, true]) {
    const h = await heldWith((x) => x.leaves.push(refused(expiredCookie())));
    mark(h);
    h.refreshGate = gate();
    const leaving = h.b.leave();
    await settle();
    assert.equal(h.refreshGate.started, true);
    if (disposed) h.b.dispose();
    h.refreshGate.open();
    await leaving;
    assert.deepEqual(calls(h), ['LEAVE', 'LEAVE'], `화면이 사라짐 ${disposed}`);
    assert.equal(h.saved.hold, null);
  }
});

/** 답을 기다리는 사이 그 홀드가 끝나거나 다른 홀드로 바뀐다 */
const HOLD_OVER = [
  ['해제', release],
  ['해제하고 새 홀드', async (h) => (await release(h), await press(h, 'A3'))],
  ['예매를 그만둠', (h) => h.b.leave()],
];
const HOLD_OVER_BY_TIME = [
  ['만료', async (h) => expire(h)],
  ['만료되고 새 홀드', async (h) => (expire(h), await press(h, 'A3'))],
];
/** 늦게 온 홀드 200 */
const lateHold = (over) => () => ({ holdId: 'h1', seatIds: ['A1'], expiresAt: EXTENDED_AT, extendable: false, ...over });
/** 늦게 온 실패 */
const LATE_FAILURES = [
  ['404', refused(problem(404, 'hold-not-found'))],
  ['이름 있는 401', refused(problem(401, 'purchase-session-ended'))],
  ['이름 있는 403', refused(problem(403, 'forbidden'))],
  ['503', refused(down())],
  ['통신 오류', refused(LOST)],
];
/** A1을 잡은 화면에서 act의 답을 붙들고, over로 그 홀드를 끝낸 뒤 답을 놓는다. 답은 아무것도 바꾸지 않는다 */
async function assertLateIgnored({ arm, act, pending, over, refresh = 'ok', frozen = false }, name) {
  const h = openScreen();
  h.srv.freeze(frozen);
  await press(h, 'A1');
  assert.equal(h.b.held().frozen, frozen || undefined, name);
  const g = gate();
  arm(h, g);
  mark(h);
  const waiting = act(h);
  await settle();
  assert.equal(g.started, true, name);
  assert.deepEqual(calls(h), pending, name);
  h.srv.freeze(false);
  await over(h);
  await settle();
  assert.notEqual(h.saved.hold?.holdId, 'h1', `${name}: 홀드가 끝났다`);
  h.refresh = refresh;
  const before = everything(h);
  g.open();
  await waiting;
  await settle();
  assert.deepEqual(everything(h), before, name);
}

test('SCR-010 SY-13 ① 연장의 답을 기다리는 사이 홀드가 끝나거나 바뀌면 답을 버린다', async () => {
  for (const [what, over] of [...HOLD_OVER, ...HOLD_OVER_BY_TIME]) {
    for (const [answer, reply, refresh] of [
      ['200', lateHold()],
      ...LATE_FAILURES,
      ['결제 중', refused(problem(409, 'hold-in-payment'))],
      ['두 번째 연장 409', refused(problem(409, 'hold-already-extended'))],
      ['이름 없는 401 뒤 갱신 거절', refused(expiredCookie()), 'rejected'],
      ['이름 없는 401 뒤 갱신의 일시 장애', refused(expiredCookie()), 'unavailable'],
    ]) {
      await assertLateIgnored({ arm: (h, g) => h.extensions.push(slowly(g, reply)), act: extend, pending: [EXTEND], over, refresh }, `${what}, 늦은 답은 ${answer}`);
    }
  }
});

test('SCR-010 SY-13 ② 두 번째 연장 409 뒤의 다시 읽기도 같다', async () => {
  const arm = (reply) => (h, g) => {
    h.extensions.push(refused(problem(409, 'hold-already-extended')));
    h.reads.push(slowly(g, reply));
  };
  for (const [what, over] of [...HOLD_OVER, ...HOLD_OVER_BY_TIME]) {
    for (const [answer, reply] of [['200', lateHold()], ...LATE_FAILURES]) {
      await assertLateIgnored({ arm: arm(reply), act: extend, pending: [EXTEND, GET], over }, `${what}, 늦은 답은 ${answer}`);
    }
  }
});

test('SCR-010 SY-13 ③ 멈춘 홀드의 다시 읽기도 같다', async () => {
  // 멈춘 홀드는 화면의 시계로 만료되지 않는다(ADR-0254)
  for (const [what, over] of HOLD_OVER) {
    for (const [answer, reply] of [['멈춘 채 200', lateHold({ frozen: true })], ['풀린 200', lateHold()], ...LATE_FAILURES]) {
      const name = `${what}, 늦은 답은 ${answer}`;
      await assertLateIgnored({ frozen: true, arm: (h, g) => h.reads.push(slowly(g, reply)), act: (h) => h.b.refreshFrozen(), pending: [GET], over }, name);
    }
  }
});

test('SCR-010 SY-13 ④ 같은 홀드가 이어지면(그사이 좌석만 바뀜) 늦은 답을 버리지 않는다', async () => {
  const h = openScreen();
  await press(h, 'A1');
  const extending = gate();
  h.extensions.push(slowly(extending, OK));
  mark(h);
  const waiting = extend(h);
  await press(h, 'A2');
  extending.open();
  await waiting;
  await settle();
  assert.deepEqual(calls(h), [EXTEND, ADD.call]);
  assertExtended(h, ['A1', 'A2'], null);

  // 멈춘 동안의 바꾸기는 결제 중이라 거절된다. 서버에서 풀린 뒤 화면이 알기 전에 누른 바꾸기는 된다
  const frozen = openScreen();
  frozen.srv.freeze(true);
  await press(frozen, 'A1');
  await press(frozen, 'A2');
  assert.deepEqual(screen(frozen), holding(['A1'], { kind: 'in-payment' }));
  assert.equal(frozen.b.held().frozen, true);
  const reading = gate();
  const thawedAt = '2026-11-09T12:12:00.000Z';
  frozen.reads.push(slowly(reading, ({ apply }) => ({ ...apply(), expiresAt: thawedAt })));
  const refreshed = frozen.b.refreshFrozen();
  await settle();
  assert.equal(reading.started, true);
  frozen.srv.freeze(false);
  await press(frozen, 'A2');
  reading.open();
  await refreshed;
  assert.deepEqual(screen(frozen), holding(['A1', 'A2']));
  assert.equal(frozen.b.held().frozen, undefined);
  assert.equal(frozen.b.held().deadlineWall, Date.parse(thawedAt));
});

/** 화면이 가진 홀드(마감 시계 빼고)와 저장한 홀드. 값이 없는 칸은 적지 않은 것과 같다 */
const holdValues = (h) => {
  const { deadlineMono, deadlineWall, frozenLeftMs, ...held } = h.b.held();
  return JSON.parse(JSON.stringify({ held, saved: h.saved.hold }));
};
const NEW_SESSION_END = '2026-11-09T12:20:00.000Z';
/** 서버가 연장을 처리한 답이나 그 뒤 다시 읽은 답. 좌석 정보와 만료가 앞 답과 다르다 */
const extendedAnswer = (ids, over = {}) => () => ({
  holdId: 'h1',
  seatIds: [...ids],
  expiresAt: EXTENDED_AT,
  extendable: false,
  seats: ids.map((seatId) => ({ seatId, label: `새 표시 ${seatId}`, tierId: 'S', tierName: 'S석', price: 1000 })),
  totalAmount: 1000 * ids.length,
  sessionExpiresAt: NEW_SESSION_END,
  ...over,
});
/** 홀드를 새로 받는 세 길: [이름, 답을 넣음, 요청] */
const RENEWALS = [
  ['연장 200', (h, answer) => h.extensions.push(answer), [EXTEND]],
  ['두 번째 연장 409 뒤의 다시 읽기', (h, answer) => (h.extensions.push(refused(problem(409, 'hold-already-extended'))), h.reads.push(answer)), [EXTEND, GET]],
];

test('SCR-010 SY-14 ① 되돌린 화면에서 연장의 답이 준 좌석이 확정 좌석과 다르면 만료·연장 여부만 받고 좌석과 금액을 지키며, 다음 동작이 앞 바꾸기로 맞춘다', async () => {
  for (const change of CHANGES) {
    for (const [what, arm, sent] of RENEWALS) {
      const name = `${change.name}, ${what}`;
      // 되돌린 뒤 바로 누른 연장
      const direct = await stuck(change, applied);
      const { held, saved } = holdValues(direct);
      const kept = { expiresAt: EXTENDED_AT, extendable: false, sessionExpiresAt: NEW_SESSION_END };
      arm(direct, extendedAnswer(change.after));
      assert.deepEqual(await after(direct, extend), sent, name);
      assertExtended(direct, change.before, null, name);
      assert.deepEqual(holdValues(direct), { held: { ...held, ...kept }, saved: { ...saved, ...kept } }, name);
      await assertSettlesWithA3(direct, change, name);

      // 바꾸는 중에 눌러 미룬 연장
      const late = await pausedAt(MOMENTS[1], fresh(change), { did: applied, read: refused(LOST) });
      await late.during(extendNow);
      arm(late.h, extendedAnswer(change.after));
      await late.finish();
      assert.deepEqual(calls(late.h), [change.call, change.call, GET, ...sent], `${name}, 미룸`);
      assertExtended(late.h, change.before, ERROR, `${name}, 미룸`);
      assert.deepEqual(holdValues(late.h), { held: { ...held, ...kept }, saved: { ...saved, ...kept } }, `${name}, 미룸`);
      await assertSettlesWithA3(late.h, change, `${name}, 미룸`);
    }
  }
});

test('SCR-010 SY-14 ② 되돌린 화면에서 멈춘 홀드를 다시 읽은 답의 좌석이 확정 좌석과 다르면 만료와 멈춤만 받고 좌석과 금액을 지킨다', async () => {
  for (const frozenStill of [false, true]) {
    const name = `다시 읽은 홀드가 ${frozenStill ? '멈춤' : '풀림'}`;
    const h = openScreen();
    h.srv.freeze(true);
    await press(h, 'A1');
    const { held } = holdValues(h);
    // 서버에서 풀린 뒤 화면이 알기 전에 바꾸기가 닿았고, 5xx와 다시 읽기 실패로 되돌렸다
    h.srv.freeze(false);
    h.script.push(applied(crashed()));
    h.reads.push(refused(LOST));
    assert.deepEqual(await after(h, pressAll('A2')), [ADD.call, GET], name);
    assert.deepEqual(screen(h), holding(['A1'], ERROR), name);
    assert.equal(h.b.held().frozen, true, name);
    h.reads.push(extendedAnswer(['A1', 'A2'], { extendable: true, ...(frozenStill ? { frozen: true } : {}) }));
    assert.deepEqual(await after(h, (x) => x.b.refreshFrozen()), [GET], name);
    assert.deepEqual(screen(h), holding(['A1'], ERROR), name);
    const { frozen, ...rest } = held;
    assert.equal(frozen, true, name);
    assert.deepEqual(holdValues(h).held, { ...rest, expiresAt: EXTENDED_AT, sessionExpiresAt: NEW_SESSION_END, ...(frozenStill ? { frozen: true } : {}) }, name);
    assert.equal(h.b.held().deadlineWall, Date.parse(EXTENDED_AT), name);
    await assertSettlesWithA3(h, ADD, name);
  }
});

test('SCR-010 SY-14 ③ 답을 기다리는 사이 좌석이 바뀌었으면 늦은 옛 답이 홀드와 저장값의 좌석을 덮지 않는다', async () => {
  for (const [what, arm, sent] of RENEWALS) {
    const h = openScreen();
    await press(h, 'A1');
    const g = gate();
    arm(h, slowly(g, extendedAnswer(['A1'])));
    mark(h);
    const waiting = extend(h);
    await settle();
    assert.equal(g.started, true, what);
    await press(h, 'A2');
    const { held } = holdValues(h);
    g.open();
    await waiting;
    assert.deepEqual(calls(h), [...sent, ADD.call], what);
    assertExtended(h, ['A1', 'A2'], null, what);
    const want = { ...held, expiresAt: EXTENDED_AT, extendable: false, sessionExpiresAt: NEW_SESSION_END };
    assert.deepEqual(holdValues(h), { held: want, saved: want }, what);
    assert.deepEqual(await after(h, pressAll('A3')), ['PATCH h1 +A3'], what);
  }

  const frozen = openScreen();
  frozen.srv.freeze(true);
  await press(frozen, 'A1');
  const g = gate();
  frozen.reads.push(slowly(g, extendedAnswer(['A1'], { extendable: true, frozen: true })));
  const waiting = frozen.b.refreshFrozen();
  await settle();
  assert.equal(g.started, true);
  frozen.srv.freeze(false);
  await press(frozen, 'A2');
  g.open();
  await waiting;
  assert.deepEqual(screen(frozen), holding(['A1', 'A2']));
  assert.equal(holdValues(frozen).held.totalAmount, 209_000);
  assert.equal(frozen.b.held().expiresAt, EXTENDED_AT);
  assert.deepEqual(await after(frozen, pressAll('A3')), ['PATCH h1 +A3']);
});

test('SCR-010 SY-14 ④ 바꾸기의 답보다 다시 읽은 새 좌석이 먼저 와도 확정 좌석을 지키고, 바꾸기의 답으로 맞는다', async () => {
  const h = openScreen();
  await press(h, 'A1');
  const reading = gate();
  const amending = gate();
  h.extensions.push(refused(problem(409, 'hold-already-extended')));
  h.reads.push(slowly(reading, extendedAnswer(['A1', 'A2'])));
  h.script.push(slowly(amending, OK));
  mark(h);
  const waiting = extend(h);
  await settle();
  const pressed = press(h, 'A2');
  await settle();
  assert.deepEqual([reading.started, amending.started], [true, true]);
  reading.open();
  await waiting;
  const { state, picks, confirmed, held, saved } = screen(h);
  assert.deepEqual({ state, picks, confirmed, held, saved }, { state: 'amending', picks: ['A1', 'A2'], confirmed: ['A1'], held: ['A1'], saved: ['A1'] });
  assert.equal(context(h).extended, true);
  amending.open();
  await pressed;
  assert.deepEqual(calls(h), [EXTEND, GET, ADD.call]);
  assert.deepEqual(screen(h), holding(['A1', 'A2']));
});

test('SCR-010 SY-14 ⑤ 좌석이 같으면 차례가 달라도 답을 통째로 쓴다', async () => {
  for (const [what, arm, sent] of RENEWALS) {
    const h = openScreen();
    await pressAll('A1', 'A2')(h);
    const answer = extendedAnswer(['A2', 'A1']);
    arm(h, answer);
    assert.deepEqual(await after(h, extend), sent, what);
    assertExtended(h, ['A1', 'A2'], null, what);
    assert.deepEqual(holdValues(h), { held: answer(), saved: answer() }, what);
  }
  const frozen = openScreen();
  frozen.srv.freeze(true);
  await press(frozen, 'A1');
  const answer = extendedAnswer(['A1'], { extendable: true });
  frozen.reads.push(answer);
  await frozen.b.refreshFrozen();
  assert.deepEqual(screen(frozen), holding(['A1']));
  assert.deepEqual(holdValues(frozen).held, answer());
});
