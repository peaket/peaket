// F-05-9-t1 K10 하네스 2초 고정 일정 시험(계획 docs/review/plans/F-05-9-t1.md §4).
// 정본: docs/features/offline-gate.md §11 O-T40(정상 티켓 QR을 2초 [가정]마다 300건 [가정], 150번째 무렵 비행기 모드),
//       §6.4·docs/design/d3-screens.md SCR-034(판정 화면은 2초 [가정] 뒤 뷰파인더로 돌아간다).
// Docker·브라우저·네트워크 없이 순수 함수와 파일 읽기만 쓴다. 실행: tools/web-checks에서
//   node --test scanner-k10/k10-schedule.test.mjs
// 불러오기 규칙(계획 §4): 새 함수는 이름으로 가져오지 않고 모듈을 통째로 가져와 typeof로 먼저 본다.
// 그래야 함수가 없을 때 모듈 연결 오류가 아니라 시험 실패가 된다. fixture.mjs·k10-measure.spec.mjs는
// @playwright/test를 부르지 않도록 글로만 읽는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as lib from './k10-lib.mjs';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const libSource = readFileSync(here('./k10-lib.mjs'), 'utf8');
const fixtureSource = readFileSync(here('./fixture.mjs'), 'utf8');
const specSource = readFileSync(here('./k10-measure.spec.mjs'), 'utf8');

/** 새 함수가 있는지 먼저 본다. 없으면 이름을 적어 실패한다. */
function need(name) {
  assert.equal(typeof lib[name], 'function', `k10-lib.mjs에 ${name} 함수가 없다(계획 F-05-9-t1 §3.1)`);
  return lib[name];
}

/** `header`로 시작하는 최상위 함수의 글: 머리부터 다음 0열 `}`까지. 없으면 빈 글. */
function topLevelBlock(source, header) {
  const text = source.replace(/\r\n/g, '\n');
  const start = text.indexOf(header);
  if (start < 0) return '';
  const end = text.indexOf('\n}', start);
  return end < 0 ? text.slice(start) : text.slice(start, end + 2);
}

/** 판정 함수가 통과로 보는 O-T40 합성 실행(330건, 2초 간격, 지연 100ms, 네트워크 증거 정상). */
function passingRun() {
  const scans = Array.from({ length: 330 }, (_, i) => {
    const index = i + 1;
    const phase = index < 150 ? 'online' : index <= 300 ? 'offline' : 'recovery';
    return {
      index,
      ticketId: `ticket-${index}`,
      phase,
      presentedAtMs: 10_000 + index * 2_000,
      decodedAtMs: 10_000 + index * 2_000 + 60,
      verdictAtMs: 10_000 + index * 2_000 + 100,
      result: 'PASS',
    };
  });
  const offlineScans = scans.filter((s) => s.phase === 'offline').length;
  return {
    scans,
    expectedScans: 330,
    warmupLastPresentedAtMs: 10_000,
    transitionAtScan: 150,
    reconnectAtScan: 301,
    queueAfter: 0,
    expectedUploadedIds: scans.map((s) => `id-${s.index}`),
    uploadedIds: scans.map((s) => `id-${s.index}`),
    pageReloaded: false,
    unknownPaths: 0,
    networkEvidence: {
      observed: 'offline',
      before: 'online',
      afterOffline: 'offline',
      beforeReconnect: 'offline',
      afterReconnect: 'online',
      apiReachableBefore: true,
      apiReachableOffline: false,
      apiReachableAfter: true,
      offlineScans,
      offlineScansWithOnlineTrue: 0,
      queueBeforeReconnect: offlineScans,
    },
  };
}

test('O-T40 ① 2초 고정 일정은 첫 QR 기준 절대 시각이라 늦음이 쌓이지 않는다', () => {
  const scheduleOf = need('scheduleOf');

  // 예열 10칸 + 측정 330칸 = 340칸. 칸 k는 첫 QR 기준 k × 2초다.
  const slots = scheduleOf({ t0Ms: 1000.25, count: 340 });
  assert.equal(slots.length, 340);
  for (let k = 0; k < 340; k++) {
    assert.equal(slots[k].slot, k, `칸 ${k}의 번호`);
    assert.equal(slots[k].scheduledAtMs, 1000.25 + k * 2000, `칸 ${k}의 목표 시각`);
  }
  assert.equal(slots[339].scheduledAtMs, 679_000.25);

  // 간격을 주면 그 값. 곱으로 내므로 2000.1처럼 이진수로 딱 떨어지지 않는 간격도 칸마다 오차가 쌓이지 않는다
  // (더해 가면 칸 339가 679034.1499999957이 된다).
  const odd = scheduleOf({ t0Ms: 1000.25, count: 340, intervalMs: 2000.1 });
  assert.equal(odd.length, 340);
  assert.equal(odd[339].scheduledAtMs, 1000.25 + 339 * 2000.1);
  assert.deepEqual(
    scheduleOf({ t0Ms: 0, count: 3, intervalMs: 1500 }).map((s) => s.scheduledAtMs),
    [0, 1500, 3000],
  );

  // 잘못된 입력은 그 인자 이름을 담아 던진다(우연한 RangeError 등으로 지나지 않게, 시험 리뷰 TR-03).
  assert.throws(() => scheduleOf({ t0Ms: 1000, count: 0 }), /count/);
  assert.throws(() => scheduleOf({ t0Ms: 1000, count: 1.5 }), /count/);
  assert.throws(() => scheduleOf({ t0Ms: Number.NaN, count: 3 }), /t0Ms/);
  assert.throws(() => scheduleOf({ t0Ms: 1000, count: 3, intervalMs: 0 }), /intervalMs/);
});

test('O-T40 ② 고정 일정 간격은 지금 간격 규칙을 통과하고, 닫힌 고리 2.167초 간격은 여전히 무효다', () => {
  const scheduleOf = need('scheduleOf');
  const slots = scheduleOf({ t0Ms: 1500, count: 340 });
  assert.equal(slots.length, 340);
  const jitter = [0, 3, -5, 5, -2]; // ±5ms 브라우저 타이머 흔들림
  const presentedAt = slots.map((s) => s.scheduledAtMs + jitter[s.slot % jitter.length]);
  // 예열은 칸 0~9, 측정 1~330번째는 칸 10~339다.
  const scans = presentedAt.slice(10).map((at, i) => ({ index: i + 1, presentedAtMs: at }));
  const stats = lib.intervalStatsOf(scans, { previousPresentedAtMs: presentedAt[9] });
  assert.equal(stats.intervals.length, 330);
  assert.ok(Math.abs(stats.medianMs - 2000) <= 5, `간격 중앙값 ${stats.medianMs}ms가 2000±5ms 밖이다`);
  assert.equal(stats.overruns, 0);
  assert.ok(stats.maxIntervalMs <= 2500, `최대 간격 ${stats.maxIntervalMs}ms`);
  assert.equal(stats.maxIntervalMs, 2010); // 흔들림 -5 → +5 한 번이 가장 길다

  // 한 칸만 200ms 늦어도 다음 칸 목표는 그대로라 초과는 그 한 건뿐이다(늦음이 다음으로 옮겨 가지 않는다).
  const lateOne = slots.slice(10).map((s, i) => ({ index: i + 1, presentedAtMs: s.scheduledAtMs + (i + 1 === 100 ? 200 : 0) }));
  const lateStats = lib.intervalStatsOf(lateOne, { previousPresentedAtMs: slots[9].scheduledAtMs });
  assert.equal(lateStats.overruns, 1);
  assert.equal(lateStats.maxIntervalMs, 2200);
  assert.equal(lateStats.medianMs, 2000);

  // 고정 일정 실행은 판정 함수의 간격 규칙에서 까닭이 나오지 않는다.
  const fixed = passingRun();
  fixed.scans = fixed.scans.map((s, i) => {
    const shift = scans[i].presentedAtMs - s.presentedAtMs;
    return { ...s, presentedAtMs: s.presentedAtMs + shift, decodedAtMs: s.decodedAtMs + shift, verdictAtMs: s.verdictAtMs + shift };
  });
  fixed.warmupLastPresentedAtMs = presentedAt[9];
  const fixedVerdict = lib.judgeTransition(fixed);
  assert.deepEqual(fixedVerdict.reasons.filter((r) => r.includes('간격')), []);

  // 대조: 2026-11-27 측정의 닫힌 고리 간격 2,167ms는 판정 규칙을 느슨하게 하지 않았으므로 여전히 걸린다.
  const closed = Array.from({ length: 330 }, (_, i) => ({ index: i + 1, presentedAtMs: 1000 + (i + 1) * 2167 }));
  const closedStats = lib.intervalStatsOf(closed);
  assert.equal(closedStats.overruns, 329);
  assert.equal(closedStats.medianMs, 2167);
  const closedVerdict = lib.judgeTransition({ ...passingRun(), scans: passingRun().scans.map((s, i) => ({ ...s, presentedAtMs: closed[i].presentedAtMs, decodedAtMs: closed[i].presentedAtMs + 60, verdictAtMs: closed[i].presentedAtMs + 100 })), warmupLastPresentedAtMs: undefined });
  assert.equal(closedVerdict.pass, false);
  assert.ok(closedVerdict.reasons.some((r) => r.includes('간격 중앙값 2167ms')), closedVerdict.reasons.join(' / '));
  assert.ok(closedVerdict.reasons.includes('2초+150ms를 넘긴 간격 329건'), closedVerdict.reasons.join(' / '));
});

test('O-T40 ③ 티켓마다 다른 좌석 표시로 판정 화면을 티켓에 잇고, 떠 있는 화면이 다른 티켓으로 바뀐 것도 가른다', () => {
  const seatLabelOf = need('seatLabelOf');
  const attributeScreens = need('attributeScreens');

  // 측정 1~330번째와 예열 1001~1010.
  const numbers = [...Array.from({ length: 330 }, (_, i) => i + 1), ...Array.from({ length: 10 }, (_, i) => 1001 + i)];
  const labels = numbers.map((n) => seatLabelOf(n));
  assert.equal(new Set(labels).size, labels.length, '좌석 표시가 겹친다');
  for (let a = 0; a < labels.length; a++) {
    for (let b = 0; b < labels.length; b++) {
      if (a !== b) assert.ok(!labels[a].includes(labels[b]), `${numbers[b]}번 표시 '${labels[b]}'가 ${numbers[a]}번 표시 '${labels[a]}'의 일부다`);
    }
  }
  // 네 자리로 채운 번호를 담는다.
  assert.ok(seatLabelOf(1).includes('0001'), seatLabelOf(1));
  assert.ok(seatLabelOf(11).includes('0011'), seatLabelOf(11));
  assert.ok(seatLabelOf(101).includes('0101'), seatLabelOf(101));
  assert.ok(seatLabelOf(1001).includes('1001'), seatLabelOf(1001));
  assert.ok(seatLabelOf(9999).includes('9999'), seatLabelOf(9999));
  assert.throws(() => seatLabelOf(0));
  assert.throws(() => seatLabelOf(10000));
  assert.throws(() => seatLabelOf(1.5));

  // 1·11·101은 번호가 서로의 일부라 화면 글로 가르기 가장 어려운 짝이다.
  const A = 'ticket-a';
  const B = 'ticket-b';
  const C = 'ticket-c';
  const byTicket = new Map([
    [A, seatLabelOf(1)],
    [B, seatLabelOf(11)],
    [C, seatLabelOf(101)],
  ]);
  const screens = [
    { shownAtMs: 100, clearedAtMs: 1100, text: `통과 ${seatLabelOf(1)}` }, // 0: A가 뜸
    { shownAtMs: 1100, clearedAtMs: 3100, text: `통과 ${seatLabelOf(11)}` }, // 1: 떠 있는 채로 B로 바뀜(앞 줄을 그 순간 닫음)
    { shownAtMs: 3300, clearedAtMs: 5300, text: `통과 ${seatLabelOf(101)}` }, // 2: 사라진 뒤 C
    { shownAtMs: 6000, clearedAtMs: 8000, text: `통과 ${seatLabelOf(1)}` }, // 3: A가 다시(늦은 쪽은 쓰지 않음)
    { shownAtMs: 8100, clearedAtMs: 10100, text: '거부 위조가 의심됩니다' }, // 4: 좌석 표시 없음
    { shownAtMs: 10200, clearedAtMs: 12200, text: `통과 ${seatLabelOf(11)} ${seatLabelOf(101)}` }, // 5: 표시 둘
  ];
  const out = attributeScreens(screens, byTicket);
  assert.ok(out.verdictAt instanceof Map, 'verdictAt은 Map이다');
  assert.deepEqual(
    out.verdictAt,
    new Map([
      [A, 100],
      [B, 1100],
      [C, 3300],
    ]),
  );
  assert.deepEqual(out.unattributed, [4, 5]);
});

test('O-T40 ④ 줄 선 QR은 들어온 차례로 읽히고 10초를 넘기면 결과 없음으로 빠지며, Worker 글로 옮겨도 같다', () => {
  const takeFromLine = need('takeFromLine');
  const a = { ticketId: 'a', raw: 'RAW-A', presentedAtMs: 1_000_000 };
  const b = { ticketId: 'b', raw: 'RAW-B', presentedAtMs: 1_002_000 };
  const c = { ticketId: 'c', raw: 'RAW-C', presentedAtMs: 1_004_000 };
  const line = [a, b, c];
  const snapshot = structuredClone(line);

  // 정본 판정의 결과 없음 상한 10초(K10.scanTimeoutMs)와 같은 경계를 쓴다.
  const cases = [
    { now: 1_000_500, timeout: 10_000, expect: { item: a, expired: [], rest: [b, c] } },
    { now: 1_010_000, timeout: 10_000, expect: { item: a, expired: [], rest: [b, c] } }, // 딱 10초는 남는다
    { now: 1_010_001, timeout: 10_000, expect: { item: b, expired: [a], rest: [c] } }, // 1ms 넘으면 빠진다
    { now: 1_012_001, timeout: 10_000, expect: { item: c, expired: [a, b], rest: [] } },
    { now: 1_020_000, timeout: 10_000, expect: { item: undefined, expired: [a, b, c], rest: [] } },
    { now: 1_000_600, timeout: 500, expect: { item: b, expired: [a], rest: [c] } }, // 상한을 주면 그 값
  ];
  for (const { now, timeout, expect } of cases) {
    assert.deepEqual(takeFromLine(line, now, timeout), expect, `now=${now} timeout=${timeout}`);
  }
  // 기본 상한은 10초다.
  assert.deepEqual(takeFromLine(line, 1_010_000), { item: a, expired: [], rest: [b, c] });
  assert.deepEqual(takeFromLine(line, 1_010_001), { item: b, expired: [a], rest: [c] });
  assert.deepEqual(takeFromLine([], 5), { item: undefined, expired: [], rest: [] });
  // 입력 배열은 그대로다.
  assert.deepEqual(line, snapshot);
  assert.equal(line.length, 3);

  // Worker 앞 스크립트에 글로 넣은 사본: 모듈 안 이름에 닿지 못하는 전역 함수로 다시 만든다.
  // Worker 쪽은 상한을 늘 넘겨 주므로 사본에도 상한을 준다.
  const copy = new Function('return (' + lib.takeFromLine.toString() + ')')();
  assert.equal(typeof copy, 'function');
  for (const { now, timeout, expect } of cases) {
    assert.deepEqual(copy(line, now, timeout), expect, `사본 now=${now} timeout=${timeout}`);
  }
  assert.deepEqual(copy([], 5, 10_000), { item: undefined, expired: [], rest: [] });
  assert.deepEqual(line, snapshot);
});

test('O-T40 ⑤ 판정 화면이 떠 있는 동안 댄 QR의 겹침과 화면 대기를 읽은 시각 기준으로 센다', () => {
  const waitPartsOf = need('waitPartsOf');
  const sum = (p) => p.screenWaitMs + p.tickWaitMs + p.judgeMs;

  // 판정 화면 없음: 기다림은 읽기 틱과 판정뿐이다.
  const free = { presentedAtMs: 1000, decodedAtMs: 1100, verdictAtMs: 1112 };
  const freeParts = waitPartsOf(free, []);
  assert.deepEqual(freeParts, { overlapped: false, readyAtMs: 1000, screenWaitMs: 0, tickWaitMs: 100, judgeMs: 12 });
  assert.equal(sum(freeParts), free.verdictAtMs - free.presentedAtMs);

  // 화면 [1000, 3000) 중 1500에 대고, 화면이 사라진 뒤 첫 틱(150ms)인 3150에 읽힘: 지금 제품.
  const screen = [{ shownAtMs: 1000, clearedAtMs: 3000, text: '통과 A' }];
  const held = { presentedAtMs: 1500, decodedAtMs: 3150, verdictAtMs: 3167 };
  const heldParts = waitPartsOf(held, screen);
  assert.deepEqual(heldParts, { overlapped: true, readyAtMs: 3000, screenWaitMs: 1500, tickWaitMs: 150, judgeMs: 17 });
  assert.equal(sum(heldParts), 1667);

  // 같은 상황에서 판정 화면 중에도 읽는 제품: 1600에 읽혀 1617에 화면이 B로 바뀜.
  const swapped = [
    { shownAtMs: 1000, clearedAtMs: 1617, text: '통과 A' },
    { shownAtMs: 1617, clearedAtMs: 3617, text: '통과 B' },
  ];
  const eager = { presentedAtMs: 1500, decodedAtMs: 1600, verdictAtMs: 1617 };
  const eagerParts = waitPartsOf(eager, swapped);
  assert.deepEqual(eagerParts, { overlapped: true, readyAtMs: 1500, screenWaitMs: 0, tickWaitMs: 100, judgeMs: 17 });
  assert.equal(sum(eagerParts), 117);

  // 화면 두 줄을 거쳐 읽힘: (댄 시각, 읽은 시각] 안에서 가장 늦게 사라진 시각.
  const two = [
    { shownAtMs: 1000, clearedAtMs: 3000, text: '통과 A' },
    { shownAtMs: 3010, clearedAtMs: 5010, text: '통과 B' },
  ];
  const queued = { presentedAtMs: 1500, decodedAtMs: 5160, verdictAtMs: 5177 };
  const queuedParts = waitPartsOf(queued, two);
  assert.deepEqual(queuedParts, { overlapped: true, readyAtMs: 5010, screenWaitMs: 3510, tickWaitMs: 150, judgeMs: 17 });
  assert.equal(sum(queuedParts), queued.verdictAtMs - queued.presentedAtMs);

  // 겹침 경계: 화면이 뜬 순간은 겹침, 사라진 순간은 겹침이 아니다. 닫히지 않은 줄은 끝이 없다.
  assert.equal(waitPartsOf({ presentedAtMs: 1000, decodedAtMs: 3150, verdictAtMs: 3167 }, screen).overlapped, true);
  assert.equal(waitPartsOf({ presentedAtMs: 3000, decodedAtMs: 3150, verdictAtMs: 3167 }, screen).overlapped, false);
  assert.equal(waitPartsOf({ presentedAtMs: 9000, decodedAtMs: 0, verdictAtMs: 0 }, [{ shownAtMs: 8000, text: '통과 A' }]).overlapped, true);

  // 읽히지 않은 건: 조각은 비고 겹침만 있다.
  const unread = waitPartsOf({ presentedAtMs: 1500, decodedAtMs: 0, verdictAtMs: 0 }, screen);
  assert.equal(unread.overlapped, true);
  assert.equal(unread.readyAtMs, undefined);
  assert.equal(unread.screenWaitMs, undefined);
  assert.equal(unread.tickWaitMs, undefined);
  assert.equal(unread.judgeMs, undefined);

  // 읽혔지만 판정 화면이 없는 건: 판정 조각만 빈다.
  const noVerdict = waitPartsOf({ presentedAtMs: 1500, decodedAtMs: 3150, verdictAtMs: 0 }, screen);
  assert.equal(noVerdict.readyAtMs, 3000);
  assert.equal(noVerdict.screenWaitMs, 1500);
  assert.equal(noVerdict.tickWaitMs, 150);
  assert.equal(noVerdict.judgeMs, undefined);
});

test('O-T40 ⑥ 한 건 시간을 화면 대기·읽기 틱·판정으로 나눠 보고하고 O-T40 판정에는 쓰지 않는다', () => {
  const cycleBreakdownOf = need('cycleBreakdownOf');
  const scans = [
    { overlapped: false, withdrawn: false, lineLength: 0, screenWaitMs: 0, tickWaitMs: 40, judgeMs: 12 },
    { overlapped: true, withdrawn: false, lineLength: 1, screenWaitMs: 1500, tickWaitMs: 150, judgeMs: 17 },
    { overlapped: true, withdrawn: false, lineLength: 2, screenWaitMs: 1800, tickWaitMs: 140, judgeMs: 20 },
    { overlapped: true, withdrawn: true, lineLength: 3 }, // 빠진 건: 조각이 없다
    { overlapped: false, withdrawn: false, lineLength: 0, screenWaitMs: 0, tickWaitMs: 90, judgeMs: 15 },
  ];
  // 손으로 낸 값(빈 칸은 빼고 4개씩). 중앙값은 가운데 둘의 평균, p95는 가까운 차례 ceil(0.95×4)=4번째.
  //   화면 대기 [0, 0, 1500, 1800] → 750 / 1800 / 1800
  //   읽기 틱   [40, 90, 140, 150] → 115 / 150 / 150
  //   판정      [12, 15, 17, 20]   → 16 / 20 / 20
  const out = cycleBreakdownOf(scans);
  assert.equal(out.count, 5);
  assert.equal(out.overlapped, 3);
  assert.equal(out.withdrawn, 1);
  assert.equal(out.maxLineLength, 3);
  assert.deepEqual(out.screenWaitMs, { median: 750, p95: 1800, max: 1800 });
  assert.deepEqual(out.tickWaitMs, { median: 115, p95: 150, max: 150 });
  assert.deepEqual(out.judgeMs, { median: 16, p95: 20, max: 20 });

  const empty = cycleBreakdownOf([]);
  assert.equal(empty.count, 0);
  assert.equal(empty.overlapped, 0);
  assert.equal(empty.withdrawn, 0);
  // 세 조각 칸은 있되 값이 비어 있다(시험 리뷰 TR-03).
  for (const key of ['screenWaitMs', 'tickWaitMs', 'judgeMs']) {
    assert.deepEqual(empty[key], { median: undefined, p95: undefined, max: undefined }, key);
  }

  // 판정 함수는 breakdown을 보지 않는다: 넣어도 빼도 결과가 같다.
  const base = passingRun();
  const before = lib.judgeTransition(base);
  assert.equal(before.pass, true, before.reasons.join(' / '));
  const withBreakdown = lib.judgeTransition({ ...base, breakdown: out });
  assert.equal(withBreakdown.pass, before.pass);
  assert.deepEqual(withBreakdown.reasons, before.reasons);
  // 실패하는 실행에서도 같다(판정 지연 200ms).
  const slow = { ...base, scans: base.scans.map((s) => ({ ...s, verdictAtMs: s.presentedAtMs + 200 })) };
  const slowBefore = lib.judgeTransition(slow);
  assert.equal(slowBefore.pass, false);
  const slowWith = lib.judgeTransition({ ...slow, breakdown: cycleBreakdownOf(scans) });
  assert.equal(slowWith.pass, false);
  assert.deepEqual(slowWith.reasons, slowBefore.reasons);
});

test('O-T40 ⑦ 하네스 자체 무효를 까닭과 함께 낸다(늦게 댄 QR·잇지 못한 판정 화면·Worker 대역 미연결·판정 Worker 바뀜·판정에 안 간 QR)', () => {
  const harnessValidity = need('harnessValidity');
  const healthy = () => ({
    scans: [{ lateMs: 0 }, { lateMs: 150 }, { lateMs: -3 }, { lateMs: 42 }],
    unattributedScreens: 0,
    worker: { created: 1, decoded: 4, judgeRequests: 4, judged: 4, withdrawn: 0 },
    workerCreatedAtStart: 1,
  });

  assert.deepEqual(harnessValidity(healthy()), []);

  // 1. 일정보다 늦게 댄 QR: 150ms는 통과, 151ms는 까닭.
  const late = healthy();
  late.scans[3].lateMs = 151;
  const lateReasons = harnessValidity(late);
  assert.equal(lateReasons.length, 1, lateReasons.join(' / '));
  assert.match(lateReasons[0], /늦게 댄 QR 1건/);
  assert.deepEqual(harnessValidity(late, { toleranceMs: 200 }), []);

  // 2. 잇지 못한 판정 화면.
  const unattributed = { ...healthy(), unattributedScreens: 2 };
  const unattributedReasons = harnessValidity(unattributed);
  assert.equal(unattributedReasons.length, 1, unattributedReasons.join(' / '));
  assert.match(unattributedReasons[0], /잇지 못했다 2줄/);

  // 3. 가짜 디코더가 판정 Worker에 닿지 않음: 한 번도 읽히지 않음 / 감싼 Worker 없음.
  const neverRead = { ...healthy(), worker: { created: 1, decoded: 0, judgeRequests: 0, judged: 0, withdrawn: 0 } };
  const neverReadReasons = harnessValidity(neverRead);
  assert.equal(neverReadReasons.length, 1, neverReadReasons.join(' / '));
  assert.match(neverReadReasons[0], /닿지 않았다/);
  const noWorker = { ...healthy(), worker: { created: 0, decoded: 0, judgeRequests: 0, judged: 0, withdrawn: 0 }, workerCreatedAtStart: 0 };
  const noWorkerReasons = harnessValidity(noWorker);
  assert.equal(noWorkerReasons.length, 1, noWorkerReasons.join(' / '));
  assert.match(noWorkerReasons[0], /닿지 않았다/);

  // 4. 측정 중 판정 Worker가 새로 만들어짐.
  const recreated = { ...healthy(), worker: { created: 2, decoded: 4, judgeRequests: 4, judged: 4, withdrawn: 0 }, workerCreatedAtStart: 1 };
  const recreatedReasons = harnessValidity(recreated);
  assert.equal(recreatedReasons.length, 1, recreatedReasons.join(' / '));
  assert.match(recreatedReasons[0], /바뀌었다/);

  // 5. 읽힌 QR 수와 제품 판정 요청 수가 다름.
  const dropped = { ...healthy(), worker: { created: 1, decoded: 4, judgeRequests: 3, judged: 3, withdrawn: 0 } };
  const droppedReasons = harnessValidity(dropped);
  assert.equal(droppedReasons.length, 1, droppedReasons.join(' / '));
  assert.match(droppedReasons[0], /판정에 가지 않았다/);

  // 까닭이 있는 기록을 무효로 판정 함수에 넣으면 '무효 실행' 까닭이 붙는다(판정 함수는 바꾸지 않는다).
  const verdict = lib.judgeTransition({ ...passingRun(), valid: lateReasons.length === 0, invalidReasons: lateReasons });
  assert.equal(verdict.pass, false);
  const invalid = verdict.reasons.find((r) => r.startsWith('무효 실행'));
  assert.ok(invalid, verdict.reasons.join(' / '));
  assert.match(invalid, /늦게 댄 QR 1건/);
});

test('O-T40 ⑧ 가짜 디코더는 판정 Worker 안에 있고 제품의 판정 Worker 원본을 불러 판정은 제품이 한다(정적)', () => {
  const src = fixtureSource;
  assert.ok(/window\.Worker\s*=(?!=)/.test(src), 'window.Worker를 감싸는 대입이 없다');
  assert.ok(src.includes('self.BarcodeDetector'), 'Worker 앞 스크립트에 self.BarcodeDetector 가짜가 없다');
  assert.ok(src.includes('__k10_push'), '페이지 → Worker 줄 세우기 메시지 __k10_push가 없다');
  assert.ok(src.includes('takeFromLine'), 'Worker 앞 스크립트에 takeFromLine을 넣지 않았다');
  assert.ok(src.includes('import('), '모듈 Worker 갈래(import(주소))가 없다');
  assert.ok(src.includes('importScripts('), '고전 Worker 갈래(importScripts(주소))가 없다');
  // 판정은 제품의 판정 Worker가 한다: 앞 스크립트가 스스로 판정·디코딩 응답을 만들지 않는다(scanner-scan의 판정 대역과 다름).
  assert.ok(!/type:\s*['"]judged['"]/.test(src), '하네스가 judged 응답을 스스로 만든다');
  assert.ok(!/type:\s*['"]decoded['"]/.test(src), '하네스가 decoded 응답을 스스로 만든다');
  // 화면 스레드의 BarcodeDetector 가짜는 두지 않는다.
  assert.ok(!/window\.BarcodeDetector\s*=(?!=)/.test(src), '화면 스레드 BarcodeDetector 가짜가 남아 있다');
  // Worker → 페이지 하네스 메시지는 가로채 앱에 넘기지 않는다.
  assert.ok(src.includes('__k10_decoded'), '__k10_decoded 메시지가 없다');
  assert.ok(src.includes('__k10_expired'), '__k10_expired 메시지가 없다');
  assert.ok(/startsWith\(\s*['"]__k10_['"]\s*\)|===\s*['"]__k10_(decoded|expired)['"]/.test(src), '__k10_ 메시지를 가르는 갈래가 없다');
  // 닫힌 고리 도우미는 뜻 그대로: presentQr는 여전히 앞 판정 화면이 사라지기를 기다린다.
  const presentQr = topLevelBlock(src, 'export async function presentQr(');
  assert.ok(presentQr.length > 0, 'presentQr가 없다');
  assert.ok(presentQr.includes('waitCleared('), 'presentQr가 waitCleared를 부르지 않는다');
  // 새 도우미를 내보낸다.
  for (const name of ['scheduleQr', 'pageNow', 'k10Records']) {
    assert.ok(new RegExp(`export (async )?function ${name}\\b`).test(src), `fixture.mjs가 ${name}를 내보내지 않는다`);
  }
});

test('O-T40 ⑨ 측정 실행은 2초 고정 일정을 페이지 시계로 대고 판정 화면을 기다리지 않는다(정적)', () => {
  const spec = specSource;
  const body = topLevelBlock(spec, 'async function runTransition(');
  assert.ok(body.length > 0, 'runTransition이 없다');
  for (const call of ['scheduleOf(', 'scheduleQr(', 'k10Records(', 'harnessValidity(', 'cycleBreakdownOf(']) {
    assert.ok(body.includes(call), `runTransition이 ${call}를 부르지 않는다`);
  }
  assert.ok(!body.includes('lastPresentWall'), 'runTransition이 아직 직전 QR 벽시계(lastPresentWall)로 목표를 잡는다');
  assert.ok(!body.includes('scanOnce('), 'runTransition이 아직 닫힌 고리 scanOnce를 쓴다');
  for (const field of ['scheduledAtMs', 'overlapped', 'screenWaitMs', 'withdrawn', 'breakdown']) {
    assert.ok(body.includes(field), `runTransition 기록에 ${field}가 없다`);
  }
  // 다시 연결 전 큐는 오프라인 칸 수(151)가 아니라 다시 연결 전에 판정 화면이 뜬 오프라인 칸 수와 견준다.
  // 줄이 쌓여 빠진 QR(제품 탓 미달)을 무효로 돌리지 않기 위해서다(계획 §2.6 끝 줄, 시험 리뷰 TR-01).
  assert.ok(!/queueBeforeReconnect\s*>=\s*offlineScans(?![A-Za-z])/.test(body), '다시 연결 전 큐를 오프라인 칸 수와 견주는 무효 규칙이 남아 있다');
  assert.ok(/queueBeforeReconnect\s*>=\s*offlineVerdictsBeforeReconnect(?![A-Za-z])/.test(body), '다시 연결 전 큐를 다시 연결 전 오프라인 판정 화면 수와 견주지 않는다');
  assert.ok(/offlineVerdictsBeforeReconnect\s*=\s*scans\.filter\([\s\S]*?withdrawn[\s\S]*?verdictAtMs[\s\S]*?reconnectAtPageMs/.test(body), '다시 연결 전 오프라인 판정 화면 수가 빠짐 제외·판정 화면·다시 연결 시각으로 세어지지 않는다');
  // 줄에 세우지 못한 QR은 하네스 무효 까닭이다(시험 리뷰 TR-06).
  assert.ok(body.includes('줄에 세우지 못한 QR'), '줄에 세우지 못한 QR을 하네스 무효로 내지 않는다');
  assert.ok(body.includes('MR-07: 간격 초과는 runTransition 안에서 expect로 멈추지 않고 invalidReasons에 남긴다'), 'MR-07 주석 문장이 사라졌다');
  assert.ok(!spec.includes('page.clock'), '측정 실행에서 가짜 시계(page.clock)를 쓴다');
  assert.ok(/test\('K10-O-T40-t1 고정 일정 맛보기/.test(spec), '맛보기 시험이 없다');

  // 측정 실행이 가져오는 이름이 실제로 그 파일에 있는지(이름만 맞추고 연결이 빠진 것을 막는다).
  const importsFrom = (file) => {
    const m = spec.match(new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'\\./${file.replace('.', '\\.')}'`));
    assert.ok(m, `${file} 가져오기가 없다`);
    return m[1]
      .split(',')
      .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
      .filter(Boolean);
  };
  const exported = (source, name) => new RegExp(`export\\s+(async\\s+)?(function|const)\\s+${name}\\b`).test(source);
  const fromLib = importsFrom('k10-lib.mjs');
  const fromFixture = importsFrom('fixture.mjs');
  assert.ok(fromLib.length > 0 && fromFixture.length > 0);
  for (const name of fromLib) assert.ok(exported(libSource, name), `k10-lib.mjs가 ${name}를 내보내지 않는다`);
  for (const name of fromFixture) assert.ok(exported(fixtureSource, name), `fixture.mjs가 ${name}를 내보내지 않는다`);
});

test('O-T40 ⑩ 판정 함수의 간격·150ms 규칙과 측정 상수는 그대로다(지킴)', () => {
  // 기준 커밋 aadadb36d의 값. 정본 O-T40(2초·300건·150번째)·QR-PE-4(150ms)와 F-05-9 계획 §5의 측정 상수.
  assert.equal(lib.K10.intervalMs, 2_000);
  assert.equal(lib.K10.intervalToleranceMs, 150);
  assert.equal(lib.K10.intervalMaxMs, 2_500);
  assert.equal(lib.K10.passMs, 150);
  assert.equal(lib.K10.stoppedAfterMs, 3_000);
  assert.equal(lib.K10.scanTimeoutMs, 10_000);
  assert.equal(lib.K10.transitionScans, 300);
  assert.equal(lib.K10.transitionAt, 150);
  assert.equal(lib.K10.recoveryScans, 30);

  const judge = topLevelBlock(libSource, 'export function judgeTransition(');
  assert.ok(judge.length > 0, 'judgeTransition이 없다');
  assert.ok(judge.includes('간격 중앙값'), '간격 중앙값 검사가 없다');
  assert.ok(judge.includes('stats.overruns > 0'), '간격 초과 검사가 없다');
  assert.ok(judge.includes('stats.maxIntervalMs <= maxIntervalMs'), '최대 간격 검사가 없다');
  assert.ok(judge.includes('평소 p95'), '평소 p95 검사가 없다');
  assert.ok(judge.includes('전환 앞뒤 최대'), '전환 앞뒤 최대 검사가 없다');
  assert.ok(judge.includes('멈춘 시간'), '멈춘 시간 검사가 없다');
});
