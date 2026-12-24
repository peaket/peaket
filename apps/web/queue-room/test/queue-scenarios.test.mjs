// 대기 화면의 정본 시나리오(docs/features/queue-admission.md §12 Q-T15·Q-T18·Q-T37·Q-T54 ②)를 가짜 시계·가짜 응답으로 끝까지 돌린다(틀은 test/harness.mjs).
// 실제 브라우저의 타이머 늦추기와 화면 낭독기 소리는 여기서 보지 않는다.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertDue, titlePrefix } from '../src/live/alert.ts';
import { announceEveryMinute } from '../src/ui/timers.ts';
import { createWorld, harness, openTab, reply, START, stateFile } from './harness.mjs';

const MIN = 60_000;
const ticket = (seq) => ({ queueTicket: 'qt', seq, generation: 1, segment: Math.floor((seq - 1) / 1000) });
const admitted = (now) => reply(200, { status: 'ADMITTED', admissionToken: 'adm', serverEcdhPublicKey: { kty: 'EC' }, serverTimeMs: now });

test('Q-T37 진행 막대: 앞 인원 3,214 → 0에서 계산식대로 0~100%로 움직이고, 오래된 파일과 serving이 작은 새 파일이 섞여도 물러나지 않는다. 새로 고침은 이어지고 새로 연 탭은 0%부터다', async () => {
  const world = createWorld();
  let file = () => ({ serving: 0 });
  const handler = ({ m, url, now }) => {
    if (m === 'GET') return reply(200, stateFile({ generatedAtMs: now, ...file(now) }));
    if (url.endsWith('/admission')) return admitted(now);
    return reply(500);
  };
  const tab = openTab(world, { rec: { ticket: ticket(3_215) }, handler });
  await tab.start();
  assert.deepEqual([tab.last().ahead, tab.last().progress], [3_214, 0]);

  // 속도 0이면 가까운 구간이 아니라 20초마다 묻는다. 묻는 때마다 앞으로 나아간다
  for (const [serving, ahead] of [[1_000, 2_214], [2_000, 1_214]]) {
    file = () => ({ serving });
    await world.run(25_000);
    assert.deepEqual([tab.last().ahead, tab.last().progress], [ahead, ((3_214 - ahead) / 3_214) * 100]);
  }
  const before = tab.last();

  // 생성 시각이 이르고 앞 인원이 늘어난 파일은 버린다
  file = () => ({ serving: 500, generatedAtMs: START });
  await world.run(25_000);
  assert.deepEqual([tab.last().ahead, tab.last().progress], [before.ahead, before.progress]);

  // 생성 시각은 새롭지만 serving이 작은 파일: 판매 상태만 바뀐다. 파일을 두 번째 받을 때(10초 넘음) 새 값으로 바뀐다
  file = () => ({ serving: 1_900, saleStatus: 'ALL_HELD' });
  const gets = tab.gets();
  while (tab.gets() === gets) await world.run(500);
  assert.deepEqual([tab.last().state, tab.last().ahead, tab.last().progress], ['all-held', before.ahead, before.progress]);
  await world.run(25_000);
  assert.equal(tab.last().ahead, 1_314, '10초를 넘게 이어지면 그 값을 받는다');

  // 같은 탭 새로 고침: sessionStorage가 남아 처음 앞 인원을 이어 쓴다
  file = () => ({ serving: 2_500 });
  tab.ctl.stop();
  const again = openTab(world, { handler });
  again.session.setItem('peaket.queue.e1.firstAhead', tab.session.getItem('peaket.queue.e1.firstAhead'));
  await again.start();
  assert.deepEqual([again.last().ahead, again.last().progress], [714, ((3_214 - 714) / 3_214) * 100]);
  again.ctl.stop();

  // 탭을 닫고 새로 열면 처음 앞 인원이 없어 0%부터 시작한다
  const reopened = openTab(world, { handler });
  await reopened.start();
  assert.deepEqual([reopened.last().ahead, reopened.last().progress], [714, 0]);
  for (const v of [...tab.views, ...again.views, ...reopened.views]) if (v.progress !== undefined) assert.ok(v.progress >= 0 && v.progress <= 100);
  reopened.ctl.stop();
});

test('Q-T37 처음 앞 인원이 0이면 100%다', async () => {
  // 바로 다음 차례(serving 1,000에 내 번호 1,001)라 앞에 아무도 없지만 아직 차례는 아니다
  const h = harness({ rec: { ticket: ticket(1_001) }, handler: ({ now }) => reply(200, stateFile({ serving: 1_000, generatedAtMs: now })) });
  await h.start();
  assert.deepEqual([h.last().state, h.last().ahead, h.last().progress], ['waiting', 0, 100]);
});

test('Q-T37 낭독은 1분에 한 번이고 늘 지금 문장을 읽는다', () => {
  const timers = [];
  const win = { setInterval: (fn, ms) => timers.push({ fn, ms }), clearInterval: (id) => timers.splice(id - 1, 1), setTimeout: (fn) => fn() };
  const had = globalThis.window;
  globalThis.window = win;
  try {
    const said = [];
    const region = { set textContent(v) { if (v) said.push(v); } };
    let sentence = '앞에 3,214명, 약 10분 남음';
    const stop = announceEveryMinute(region, () => sentence);
    assert.deepEqual(timers.map((t) => t.ms), [MIN]);
    assert.deepEqual(said, [], '그리자마자 읽지 않는다');
    timers[0].fn();
    sentence = '앞에 100명, 약 1분 남음';
    timers[0].fn();
    assert.deepEqual(said, ['앞에 3,214명, 약 10분 남음', '앞에 100명, 약 1분 남음']);
    stop();
    assert.equal(timers.length, 0);
  } finally {
    globalThis.window = had;
  }
});

test('Q-T37 움직임 줄이기면 막대의 흐름 효과와 앞 인원 굴림을 끄고, 막대 채움의 값 바꾸기는 그대로다', () => {
  const css = readFileSync(new URL('../../../../packages/ds/src/styles/queue-room-screens.css', import.meta.url), 'utf8');
  const reduce = /@media \(prefers-reduced-motion: reduce\) \{((?:[^{}]|\{[^{}]*\})*)\}/.exec(css)?.[1] ?? '';
  assert.match(reduce, /\.q-flow::before, \.q-digit-stack \{ animation: none; \}/);
  // 움직이는 규칙은 둘뿐이라 위 한 줄이 모두 끈다
  const animated = [...css.matchAll(/^\s*([^\n{]+)\{[^}]*animation: q-/gm)].map((m) => m[1].trim());
  assert.deepEqual(animated, ['.q-flow::before', '.q-digit-stack']);
  assert.doesNotMatch(reduce, /transform: none|--p/, '채움 값까지 지우지 않는다');
});

test('Q-T15 5분 넘게 숨긴 탭은 타이머가 1분에 한 번만 깨도 차례를 알아채고, 15분 안에 돌아오면 입장한다. 그동안 입장 확정을 보내지 않고 탭 제목과 알림이 켜진다', async () => {
  const world = createWorld();
  // 크롬의 강한 타이머 늦추기: 숨긴 지 5분이 지나면 타이머가 1분 경계에서만 깬다
  const real = world.sleep;
  let hiddenAt = null;
  world.sleep = (ms, signal) => {
    const due = world.now + ms;
    const throttled = hiddenAt !== null && due - hiddenAt > 5 * MIN ? Math.ceil(due / MIN) * MIN : due;
    return real(throttled - world.now, signal);
  };
  let serving = 900;
  const handler = ({ m, url, now }) => {
    if (m === 'GET') return reply(200, stateFile({ serving, servingRate: 1, generatedAtMs: now }));
    if (url.endsWith('/admission')) return admitted(now);
    return reply(500);
  };
  const tab = openTab(world, { rec: { ticket: ticket(1_000) }, handler });
  await tab.start();
  assert.equal(tab.last().state, 'waiting');
  hiddenAt = world.now;
  await tab.setHidden(true);
  await world.run(7 * MIN);
  assert.equal(titlePrefix(tab.last().etaSec, true), '(약 2분) ', '숨긴 탭 제목에 남은 시간이 붙는다');
  assert.equal(alertDue(tab.last(), false), false);

  const turnAt = world.now;
  serving = 1_000;
  await world.run(2 * MIN);
  assert.equal(tab.last().state, 'grace', '늦어도 다음 깨어남에서 알아챈다');
  assert.ok(tab.last().graceUntil - turnAt <= 15 * MIN, '유예는 실제 차례보다 늦게 끝난다고 하지 않는다');
  assert.equal(alertDue(tab.last(), false), true, '알림음·브라우저 알림을 낼 때다');
  assert.equal(alertDue(tab.last(), true), false, '한 번만 알린다');
  assert.equal(tab.calls.filter((c) => c.url.endsWith('/admission')).length, 0);

  await world.run(11 * MIN);
  hiddenAt = null;
  await tab.setHidden(false);
  await world.run(1_000);
  assert.ok(world.now - turnAt < 15 * MIN);
  assert.equal(tab.last().state, 'admitted');
  assert.deepEqual(tab.navs, ['/booking/e1/seats']);
});

test('Q-T18 브라우저를 닫고 5분 뒤 다시 열어도 같은 순번으로 이어지고 앞 인원은 지금 값이다. 줄을 다시 서지 않는다', async () => {
  const world = createWorld();
  let serving = 100;
  let online = true;
  const handler = ({ m, url, now }) => {
    if (!online) throw new TypeError('끊김');
    if (m === 'POST' && url.endsWith('/entries')) return reply(201, { ...ticket(5_000), serverTimeMs: now });
    if (m === 'GET') return reply(200, stateFile({ serving, generatedAtMs: now }));
    return reply(500);
  };
  const first = openTab(world, { rec: { preverifyToken: 'pv' }, handler });
  await first.start();
  assert.equal(first.last().ahead, 4_899);
  first.ctl.stop();
  online = false;
  await world.run(5 * MIN);
  online = true;
  serving = 1_600;
  const second = openTab(world, { handler });
  await second.start();
  assert.deepEqual([second.last().state, second.last().ahead], ['waiting', 3_399]);
  assert.deepEqual([second.store.read().ticket.seq, second.store.read().ticket.queueTicket], [5_000, 'qt']);
  assert.equal(second.calls.filter((c) => c.m === 'POST').length, 0, '진입을 다시 보내지 않는다');
  second.ctl.stop();
});

test('Q-T54 ② 매진이 되면 다음 폴링에서 매진 화면으로 바뀌고 폴링을 멈춘다. 새로 고쳐도 대기 상태 파일만 읽고 대기열 원본을 부르지 않는다', async () => {
  const world = createWorld();
  let sale = 'ON_SALE';
  const handler = ({ m, now }) => (m === 'GET' ? reply(200, stateFile({ serving: 10, servingRate: 1, saleStatus: sale, generatedAtMs: now })) : reply(500));
  const tab = openTab(world, { rec: { ticket: ticket(5_000) }, handler });
  await tab.start();
  assert.equal(tab.last().state, 'waiting');
  sale = 'SOLD_OUT';
  await world.run(25_000);
  assert.equal(tab.last().state, 'sold-out', '먼 구간도 25초 안이다');
  const n = tab.calls.length;
  await world.run(5 * MIN);
  assert.equal(tab.calls.length, n);
  tab.ctl.stop();

  const refreshed = openTab(world, { handler });
  await refreshed.start();
  await world.run(MIN);
  assert.equal(refreshed.last()?.state ?? 'sold-out', 'sold-out');
  assert.deepEqual(refreshed.calls.filter((c) => !c.url.startsWith('https://f/')).filter((c) => c.m !== 'GETPUBLIC' && c.m !== 'GETFAN'), [], '진입·입장 확정(원본) 호출이 없다');
});
