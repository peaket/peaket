// 좌석 바꾸기(PATCH)가 5xx일 때 같은 본문을 한 번 다시 보내고, 그래도 안 되면 다음 동작 앞에 먼저 맞춘다
// (docs/frontend.md §4.2.2 5′행·§4.1 '기다림', ADR-0511, 계획 docs/review/plans/FIX-amend-503-2026-12-22.md AR-01~08). 실행부를 가짜 서버로 돌린다.
// 앞 바꾸기를 기억하는 것은 다시 읽기(GET)도 실패할 때뿐이다(ADR-0513 결정 2). 다시 읽어 맞추는 길은 amend-read-back.test.mjs가 본다
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ADD, applied, assertFreshHold, assertReheldIn30s, assertSettlesWithA3, assertWaited, badGateway, both, CALL_CAP, calls, CHANGES, crashed, down, eachCase, ERROR, expiredCookie, EXPIRES_AT, gate, GET, holding, late, LOST, mark, NO_HOLD, nothing, NOW, OK, PAUSED, press, problem, PurchaseKeyError, REFUSALS, refused, releasedIds, REMOVE, run, screen, SERVER_DID, SESSION_OVER, settle, SETTLE_REFUSALS, sorted, start, stuck, SWAP, unrecorded } from './amend.test.harness.mjs';

/** 다시 읽기의 실패 */
const NO_READ = refused(LOST);

test('SCR-010 AR-01 ① 바꾸기가 503이면 2초를 기다려 같은 본문을 한 번 다시 보내고, 성공하면 오류 없이 서버와 화면이 같다(GET 0번)', async () => {
  await eachCase(async (change, did, name) => {
    const h = await run(change, { patch: [did(down())] });
    assert.deepEqual(calls(h), [change.call, change.call], name);
    assertWaited(h, 2000, name);
    assert.deepEqual(screen(h), holding(change.after), name);
    assert.deepEqual(h.srv.look(), both(change.after), name);
    assert.deepEqual(releasedIds(h), change.gone, name);
  }, CHANGES, SERVER_DID);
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

/** 자동으로 다시 보내지 않고, 다시 읽기도 실패하면 되돌린 뒤 앞 바꾸기를 기억한다 */
async function assertNotResent(error, random, name) {
  const h = await run(ADD, { patch: [applied(error)], reads: [NO_READ], random });
  assert.deepEqual(calls(h), [ADD.call, GET], name);
  assert.deepEqual(h.waits, [], name);
  assert.deepEqual(screen(h), holding(['A1'], ERROR), name);
  mark(h);
  await press(h, 'A3');
  assert.deepEqual(calls(h), [ADD.call, 'PATCH h1 +A3 -A2'], name);
  assert.deepEqual(h.srv.look(), both(['A1', 'A3']), name);
}

test('SCR-010 AR-02 ③ 기다림이 10초까지면 다시 보내고, 넘으면 기다리지 않고 다시 읽으며, 그것도 실패하면 되돌린 뒤 앞 바꾸기를 기억한다', async () => {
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

test('SCR-010 AR-02 ④ 503·504가 아닌 5xx(500·502·507)는 Retry-After가 있어도 자동으로 다시 보내지 않고, 다시 읽기도 실패하면 되돌린 뒤 앞 바꾸기를 기억한다', async () => {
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

test('SCR-010 AR-03 ① 다시 보낸 것도 5xx이고 다시 읽기도 실패하면 PATCH 2번·GET 1번에서 멈추고, 확정 좌석으로 되돌리고 오류를 알린다. 구역은 다시 받지 않고 놓은 좌석으로 표시하지 않는다', async () => {
  for (const change of CHANGES) {
    for (const [second, error] of [
      ['503', down()],
      ['504', late()],
      ['500', crashed()],
      ['502', badGateway()],
    ]) {
      const name = `${change.name}, 503 뒤 ${second}`;
      // 장애가 이어지는 서버다. 몇 번을 보내도 같은 답이다
      const h = await run(change, { patch: [applied(down()), ...Array(CALL_CAP).fill(applied(error))], reads: [refused(down())] });
      assert.deepEqual(calls(h), [change.call, change.call, GET], name);
      assertWaited(h, 2000, name);
      assert.deepEqual(screen(h), holding(change.before, ERROR), name);
      assert.deepEqual(releasedIds(h), [], name);
      // 서버는 바꿨는데 화면은 아직 모른다
      assert.deepEqual(h.srv.look(), both(change.after), name);
    }
  }
});

test('SCR-010 AR-03 ② 되돌리며 다시 켜는 좌석은 뒤집지 않고 setMineOnMap으로 켠다', async () => {
  for (const change of [REMOVE, SWAP]) {
    const h = await run(change, { patch: [applied(down()), applied(down())], reads: [NO_READ] });
    assert.deepEqual(calls(h), [change.call, change.call, GET], change.name);
    const sent = h.saved.map.slice(h.mapFrom);
    const lit = sorted(sent.flatMap((m) => (m.on ? m.mine : [])));
    assert.deepEqual(change.gone.filter((id) => !lit.includes(id)), [], `${change.name}: 켜지 않은 좌석`);
    assert.deepEqual(lit.filter((id) => !change.before.includes(id)), [], `${change.name}: 잡지 않았는데 켠 좌석`);
    // 뒤집은 것은 A2를 끌 때 한 번뿐이다(빼기는 누를 때, 맞바꾸기는 되돌릴 때)
    assert.deepEqual(sent.flatMap((m) => (m.toggle ? [m.toggle] : [])), ['A2'], change.name);
  }
});

test('SCR-010 AR-03 ③ 다시 보내는 사이 좌석을 더 눌렀어도, 다시 보낸 것이 5xx이고 다시 읽기도 실패하면 새 차이를 보내지 않고 앞 확정 좌석으로 되돌린다', async () => {
  for (const moment of ['기다리는 사이', '둘째 답을 기다리는 사이']) {
    const pause = gate();
    const waiting = moment === '기다리는 사이';
    const second = async (x) => {
      if (!waiting) await pause.wait();
      return applied(down())(x);
    };
    const { h, pressed } = await start(ADD, { patch: [applied(down()), second], reads: [NO_READ], ...(waiting ? { sleepGate: pause } : {}) });
    await settle();
    assert.equal(pause.started, true, moment);
    const more = press(h, 'A3');
    pause.open();
    await Promise.all([pressed, more]);
    assert.deepEqual(calls(h), [ADD.call, ADD.call, GET], moment);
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

test('SCR-010 AR-04 ⑥ 맞추기도 5xx로 끝나고 다시 읽기도 실패하면 새 차이를 보내지 않고 되돌리며, 앞 바꾸기를 계속 기억해 그다음 동작에서 맞춘다', async () => {
  for (const [name, answers, times, waited] of [
    ['503 두 번', [applied(down()), applied(down())], 2, 2000],
    ['500 한 번', [applied(crashed())], 1, 0],
    ['잃음 → 503 → 503', [applied(LOST), applied(down()), applied(down())], 3, 2000],
    ['11초를 기다리라는 503', [applied(down('11'))], 1, 0],
  ]) {
    for (const [what, act, next, after] of [
      ['A3 더하기', (h) => press(h, 'A3'), 'PATCH h1 +A3 -A2', holding(['A1', 'A3'])],
      ['전체 해제', (h) => h.b.release(), 'DELETE h1', nothing({ kind: 'released' })],
    ]) {
      const h = await stuck(ADD);
      h.script.push(...answers);
      h.reads.push(NO_READ);
      await act(h);
      assert.deepEqual(calls(h), [...Array(times).fill(ADD.call), GET], `${name} ${what}`);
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

test('SCR-010 AR-04 ⑦ 맞춘 뒤 보낸 새 차이가 5xx이고 다시 읽기도 실패하면 맞춘 좌석으로 되돌리고, 앞 바꾸기 대신 그 차이를 기억한다', async () => {
  const h = await stuck(ADD);
  h.script.push(OK, applied(crashed()));
  h.reads.push(NO_READ);
  await press(h, 'A3');
  assert.deepEqual(calls(h), ['PATCH h1 +A2', 'PATCH h1 +A3 -A2', GET]);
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
    h.script.push(applied(down()));
    await press(h, 'A2');
    assert.deepEqual(calls(h), [change.call, change.call], change.name);
    assertWaited(h, 2000, change.name);
    assert.deepEqual(screen(h), holding(change.after), change.name);
    assert.deepEqual(h.srv.look(), both(change.after), change.name);
  }
  const h = await stuck(ADD);
  h.script.push(applied(down()));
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
    ok.script.push(applied(down()), OK, applied(down()));
    await press(ok, 'A3');
    assert.deepEqual(calls(ok), [change.call, change.call, diff, diff], change.name);
    assert.deepEqual(ok.waits, [2000, 2000], change.name);
    assert.deepEqual(screen(ok), holding(after), change.name);
    assert.deepEqual(ok.srv.look(), both(after), change.name);

    // 새 차이가 거듭 503이고 다시 읽기도 실패하면 PATCH 4번·GET 1번에서 멈추고, 맞춘 좌석으로 되돌린 뒤 그 차이를 기억한다
    const failed = await stuck(change);
    failed.script.push(applied(down()), OK, ...Array(CALL_CAP).fill(applied(down())));
    failed.reads.push(NO_READ);
    await press(failed, 'A3');
    assert.deepEqual(calls(failed), [change.call, change.call, diff, diff, GET], change.name);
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
    h.deletes.push(refused(down()));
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
    const resent = await run(change, { patch: [applied(down()), refused(expiredCookie())] });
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

test('SCR-010 AR-05 ⑦ 다시 보낸 답이 423(판매 일시정지)이고 다시 읽기도 실패하면 되돌리고 오류를 알리되 앞 바꾸기를 지우지 않아, 재개 뒤 다음 동작에서 맞춘다', async () => {
  await eachCase(async (change, did, name) => {
    const h = await run(change, { patch: [did(down()), PAUSED], reads: [NO_READ] });
    assert.deepEqual(calls(h), [change.call, change.call, GET], name);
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

test('SCR-010 AR-05 ⑧ 맞추기의 답이 423이고 다시 읽기도 실패하면 새 차이를 보내지 않고 되돌리며 앞 바꾸기를 계속 기억한다. 전체 해제면 DELETE로 잇는다', async () => {
  await eachCase(async (change, did, name) => {
    const h = await stuck(change, did);
    h.srv.pause(true);
    for (const time of ['처음', '정지가 이어질 때 다시']) {
      mark(h);
      h.reads.push(NO_READ);
      await press(h, 'A3');
      assert.deepEqual(calls(h), [change.call, GET], `${name}, ${time}`);
      assert.deepEqual(h.waits, [], `${name}, ${time}`);
      assert.deepEqual(screen(h), holding(change.before, ERROR), `${name}, ${time}`);
      assert.deepEqual(releasedIds(h), [], `${name}, ${time}`);
    }
    h.srv.pause(false);
    await assertSettlesWithA3(h, change, name);
  });

  await eachCase(async (change, did, name) => {
    const h = await stuck(change, did);
    h.srv.pause(true);
    h.reads.push(NO_READ);
    await h.b.release();
    assert.deepEqual(calls(h), [change.call, GET, 'DELETE h1'], name);
    assert.deepEqual(screen(h), nothing({ kind: 'released' }), name);
    assert.deepEqual(h.srv.look(), NO_HOLD, name);
    h.srv.pause(false);
    await assertFreshHold(h, name);
  }, [ADD, REMOVE]);

  // DELETE까지 실패하면 홀드가 이어지므로 앞 바꾸기도 그대로다
  const kept = await stuck(ADD);
  kept.srv.pause(true);
  kept.deletes.push(refused(down()));
  kept.reads.push(NO_READ);
  await kept.b.release();
  assert.deepEqual(calls(kept), [ADD.call, GET, 'DELETE h1']);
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
    h.script.push(applied(down()));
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
      h.script.push(waiting ? applied(down()) : (x) => pause.wait().then(() => OK(x)));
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

test('SCR-010 AR-07 ② 5xx를 하나라도 받고 성공·4xx 없이 끝난 뒤 다시 읽기도 실패하면 되돌리고, 다음 동작에서 앞 바꾸기를 먼저 보낸다', async () => {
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
      const h = await run(change, { patch: errors.map((e) => applied(e)), reads: [NO_READ] });
      assert.deepEqual(calls(h), [...Array(patches).fill(change.call), GET], label);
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

test('SCR-010 AR-07 ④ 5xx 없이 응답만 두 번 잃어도 기다리지 않고 다시 읽어 맞추고, 읽었으면 앞 바꾸기를 기억하지 않는다', async () => {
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

test('SCR-010 AR-07 ⑤ 맞추기 차례에 5xx 없이 응답만 두 번 잃고 다시 읽기도 실패하면 되돌리며, 앞 바꾸기를 계속 기억해 다음 동작에서 맞춘다', async () => {
  await eachCase(async (change, did, label) => {
    for (const [what, act, next, after] of [
      ['A3 더하기', (h) => press(h, 'A3'), change === ADD ? 'PATCH h1 +A3 -A2' : 'PATCH h1 +A3', holding(['A1', 'A3'])],
      ['전체 해제', (h) => h.b.release(), 'DELETE h1', nothing({ kind: 'released' })],
    ]) {
      const name = `${label}, ${what}`;
      const h = await stuck(change, did);
      h.script.push(did(LOST), did(LOST));
      h.reads.push(NO_READ);
      await act(h);
      assert.deepEqual(calls(h), [change.call, change.call, GET], name);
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

test('SCR-010 AR-07 ⑥ 서버의 답이 아닌 실패(키 저장소 오류, 토큰 갱신의 일시 장애)로 끝나고 다시 읽기도 실패하면, 5xx를 받은 차례와 맞추는 차례는 되돌리고 앞 바꾸기를 계속 기억한다', async () => {
  for (const change of CHANGES) {
    for (const [why, error, refresh] of [
      ['키 저장소 오류', new PurchaseKeyError('storage'), 'ok'],
      ['토큰 갱신의 일시 장애', expiredCookie(), 'unavailable'],
    ]) {
      const resent = await run(change, { patch: [applied(down()), refused(error)], reads: [NO_READ], refresh });
      const settling = await stuck(change);
      settling.refresh = refresh;
      settling.script.push(refused(error));
      settling.reads.push(NO_READ);
      await press(settling, 'A3');
      const releasing = await stuck(change);
      releasing.refresh = refresh;
      releasing.script.push(refused(error));
      releasing.reads.push(NO_READ);
      await releasing.b.release();
      for (const [where, h, times] of [
        ['다시 보낸 요청', resent, 2],
        ['좌석을 누른 동작의 맞추기', settling, 1],
        ['전체 해제의 맞추기', releasing, 1],
      ]) {
        const name = `${change.name}, ${where}, ${why}`;
        assert.deepEqual(calls(h), [...Array(times).fill(change.call), GET], name);
        assert.deepEqual(screen(h), holding(change.before, ERROR), name);
        assert.deepEqual(releasedIds(h), [], name);
        h.refresh = 'ok';
        await assertSettlesWithA3(h, change, name);
      }
    }
  }
});

test('SCR-010 AR-08 ① 홀드가 끝나 새 홀드를 만들면 앞 바꾸기를 보내지 않는다', async () => {
  const expired = await stuck(ADD);
  expired.srv.expire('h1');
  expired.b.expire();
  await assertFreshHold(expired, '만료');

  // 서버에서는 이미 만료됐는데 화면은 아직 모른다
  const extended = await stuck(REMOVE);
  extended.srv.expire('h1');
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
    const { h, pressed } = await start(ADD, { patch: [applied(down()), () => answer.wait().then(refused(error))] });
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
    const h = await stuck(change, did);
    await h.b.extend();
    assert.deepEqual(calls(h), ['EXTEND h1'], name);
    assert.equal(h.b.actor.getSnapshot().context.extended, true, name);
    await assertSettlesWithA3(h, change, name);
  });
});
