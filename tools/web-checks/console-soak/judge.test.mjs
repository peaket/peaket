// FE-T27 ②~⑦ 판정 시험. 한도는 docs/frontend.md §5.17 FE-T27 행과 'FE-T27 재는 법'에서 읽어 경계 양쪽을 본다.
// 가장 막고 싶은 것은 거짓 통과다: 재지 못한 값(null), 빈 기록, 연기 확인, 무효 실행이 통과로 나오면 안 된다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calmLongTasks, domGrowth, exitCodeOf, heapGrowthPerHour, inpOf, invalidReasons, judge, summaryMarkdown } from './judge.mjs';
import { clicks, criterion, goodRecord, loadCanon } from './soak.test.fixtures.mjs';

const canon = loadCanon();
const HOUR = 3_600_000;
const MIN = 60_000;
const CONSOLE_IDS = ['heap', 'dom', 'long-task', 'inp-desktop', 'inp-tablet', 'memlab', 'chart-points'];
const PARTNER_IDS = ['heap', 'dom', 'chart-points'];

/** 표본마다 칸을 바꾼 기록. f는 (표본, 처음 30분을 뺀 순번 또는 -1, 남은 수)를 받아 바꿀 칸을 준다 */
function withSamples(record, f) {
  const judged = record.samples.filter((s) => s.atMs >= record.plan.warmupMs);
  return { ...record, samples: record.samples.map((s) => ({ ...s, ...f(s, judged.indexOf(s), judged.length) })) };
}

/** 30분 시점의 힙을 기준으로 시간당 ratio만큼 곧게 느는 기록 */
const growing = (ratio, target = 'console') => {
  const base = 72_000_000;
  const record = goodRecord(target);
  return withSamples(record, (s) => ({ heapBytes: base + ((s.atMs - record.plan.warmupMs) * (base * ratio)) / HOUR }));
};

const near = (actual, expected, what) => {
  assert.equal(typeof actual, 'number', what);
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual} ≠ ${expected}`);
};

// ② 힙

test('FE-T27 ②-1 힙 증가는 최소제곱 기울기를 첫 표본의 힙으로 나눈 시간당 비율이다', () => {
  near(heapGrowthPerHour([{ atMs: 0, heapBytes: 100 }, { atMs: 2 * HOUR, heapBytes: 110 }]), 0.05, '두 시간에 10%');
  near(heapGrowthPerHour([{ atMs: HOUR, heapBytes: 200 }, { atMs: 2 * HOUR, heapBytes: 180 }]), -0.1, '줄어듦');
  // 처음과 끝은 같지만 직선은 내려간다. 첫 값과 끝 값만 보면 0이 나온다
  near(heapGrowthPerHour([100, 104, 92, 100].map((heapBytes, i) => ({ atMs: i * HOUR, heapBytes }))), -0.012, '들쭉날쭉');
  // 간격이 고르지 않다. 순번으로 재면 다른 값이 나온다
  near(heapGrowthPerHour([[0, 100], [1, 110], [3, 100]].map(([h, heapBytes]) => ({ atMs: h * HOUR, heapBytes }))), -1 / 140, '고르지 않은 간격');
});

test('FE-T27 ②-2 표본이 둘보다 적으면 기울기를 내지 않고 던진다', () => {
  assert.throws(() => heapGrowthPerHour([]), Error);
  assert.throws(() => heapGrowthPerHour([{ atMs: 0, heapBytes: 100 }]), Error);
});

test('FE-T27 ②-3 시간당 증가가 한도 바로 아래면 통과하고 바로 위면 실패한다', () => {
  // 정확히 한도인 값은 식을 세우는 차례에 따라 소수 끝자리가 갈려 보지 않는다
  const step = 0.000_001;
  for (const target of ['console', 'partner']) {
    const at = judge(growing(canon.heapPerHour - step, target));
    const heap = criterion(at, 'heap');
    assert.equal(heap.status, 'pass', target);
    near(heap.value, canon.heapPerHour - step, `${target} 값`);
    assert.equal(heap.limit, canon.heapPerHour, target);
    assert.equal(at.status, 'pass', target);

    const over = judge(growing(canon.heapPerHour + step, target));
    assert.equal(criterion(over, 'heap').status, 'fail', target);
    assert.equal(over.status, 'fail', target);
  }
});

test('FE-T27 ②-4 힙이 줄어들면 통과한다', () => {
  const verdict = judge(growing(-0.02));
  assert.equal(criterion(verdict, 'heap').status, 'pass');
  near(criterion(verdict, 'heap').value, -0.02, '값');
});

test('FE-T27 ②-5 마지막 표본만 내려가도 곧게 는 힙은 실패하고, 마지막만 튀면 통과한다', () => {
  const last = (record, heapBytes) => ({ ...record, samples: record.samples.map((s, i, all) => (i === all.length - 1 ? { ...s, heapBytes } : s)) });
  assert.equal(criterion(judge(last(growing(0.08), 72_000_000)), 'heap').status, 'fail');
  assert.equal(criterion(judge(last(goodRecord('console'), 90_000_000)), 'heap').status, 'pass');
});

test('FE-T27 ②-6 처음 30분의 힙은 기울기에도 기준값에도 쓰지 않는다', () => {
  // 처음 30분 동안 크게 부풀었다가 그 뒤 일정하다
  const warm = judge(withSamples(goodRecord('console'), (s, i) => (i < 0 ? { heapBytes: 10_000_000 + s.atMs * 10 } : {})));
  near(criterion(warm, 'heap').value, 0, '값');
  assert.equal(warm.status, 'pass');
  // 처음 30분에 아주 컸던 힙이 그 뒤의 증가를 가리지 않는다
  const masked = judge(withSamples(growing(0.06), (s, i) => (i < 0 ? { heapBytes: 900_000_000 } : {})));
  assert.equal(criterion(masked, 'heap').status, 'fail');
  near(criterion(masked, 'heap').value, 0.06, '값');
});

// ③ DOM

test('FE-T27 ③-1 첫 묶음과 마지막 묶음의 중앙값을 시간 차례로 낸다', () => {
  const nodes = [10, 999, 12, 50, 50, 50, 70, 70, 70, 21, 1, 20];
  const samples = nodes.map((n, i) => ({ atMs: i * MIN, nodes: n }));
  assert.deepEqual(domGrowth(samples), { first: 12, last: 20 });
  const shuffled = [7, 0, 11, 3, 9, 1, 5, 10, 2, 8, 4, 6].map((i) => samples[i]);
  assert.deepEqual(domGrowth(shuffled), { first: 12, last: 20 });
});

test('FE-T27 ③-2 DOM 노드 수가 같거나 줄면 통과하고 마지막 묶음이 하나라도 늘면 실패한다', () => {
  const tail = (delta) => judge(withSamples(goodRecord('console'), (s, i, n) => ({ nodes: i >= n * 0.7 ? 4_000 + delta : 4_000 })));
  assert.equal(criterion(tail(0), 'dom').status, 'pass');
  assert.equal(criterion(tail(-1), 'dom').status, 'pass');
  assert.equal(criterion(tail(1), 'dom').status, 'fail');
  assert.equal(tail(1).status, 'fail');
});

test('FE-T27 ③-3 한 표본만 튀면 통과하고, 처음 30분에 는 것은 보지 않는다', () => {
  const spike = judge(withSamples(goodRecord('console'), (s, i, n) => ({ nodes: i === n - 1 ? 9_000 : 4_000 })));
  assert.equal(criterion(spike, 'dom').status, 'pass');
  const warm = judge(withSamples(goodRecord('console'), (s, i) => ({ nodes: i < 0 ? 1_000 : 4_000 })));
  assert.equal(criterion(warm, 'dom').status, 'pass');
  // 처음 30분에 많던 노드가 그 뒤 천천히 느는 것을 가리지 않는다
  const masked = judge(withSamples(goodRecord('console'), (s, i) => ({ nodes: i < 0 ? 50_000 : 4_000 + i })));
  assert.equal(criterion(masked, 'dom').status, 'fail');
});

// ④ 긴 작업

test('FE-T27 ④-1 구간에 조금이라도 걸친 긴 작업은 빼고, 앞뒤로 떨어진 것만 평상으로 센다', () => {
  const windows = [{ startMs: 1_000, endMs: 2_000 }, { startMs: 5_000, endMs: 6_000 }];
  const before = { atMs: 900, durationMs: 99 };
  const headOverlap = { atMs: 900, durationMs: 101 };
  const inside = { atMs: 1_400, durationMs: 60 };
  const tailOverlap = { atMs: 1_999, durationMs: 60 };
  const after = { atMs: 2_001, durationMs: 60 };
  const around = { atMs: 4_900, durationMs: 1_300 };
  const tasks = [before, headOverlap, inside, tailOverlap, after, around];
  assert.deepEqual(calmLongTasks(tasks, windows), { calm: [before, after], excluded: [headOverlap, inside, tailOverlap, around] });
  assert.deepEqual(calmLongTasks(tasks, []), { calm: tasks, excluded: [] });
  assert.deepEqual(calmLongTasks([], windows), { calm: [], excluded: [] });
});

test('FE-T27 ④-2 평상 구간의 긴 작업이 하나면 실패하고, 처음 30분과 뺀 구간의 것은 세지 않는다', () => {
  const withTasks = (longTasks, patch) => judge(goodRecord('console', 'full', { longTasks, ...patch }));
  const calm = withTasks([{ atMs: 2 * HOUR, durationMs: 51 }]);
  assert.equal(criterion(calm, 'long-task').status, 'fail');
  assert.equal(criterion(calm, 'long-task').value, 1);
  assert.equal(criterion(calm, 'long-task').limit, 0);
  assert.equal(calm.status, 'fail');

  const warm = withTasks([{ atMs: 0, durationMs: 300 }, { atMs: canon.warmupMs - 10, durationMs: 60 }]);
  assert.equal(criterion(warm, 'long-task').status, 'pass');
  assert.equal(criterion(warm, 'long-task').value, 0);
  assert.equal(criterion(withTasks([{ atMs: canon.warmupMs + 1, durationMs: 60 }]), 'long-task').status, 'fail');

  const window = { excludedWindows: [{ startMs: 2 * HOUR, endMs: 2 * HOUR + 2_000 }] };
  assert.equal(criterion(withTasks([{ atMs: 2 * HOUR + 1_990, durationMs: 60 }], window), 'long-task').status, 'pass');
  assert.equal(criterion(withTasks([{ atMs: 2 * HOUR + 2_001, durationMs: 60 }], window), 'long-task').status, 'fail');
});

test('FE-T27 ④-3 경보 몰림 구간은 기록이 아니라 계획에서 읽어 뺀다', () => {
  // 정식 계획의 경보 몰림은 처음 30분 안이라 따로 드러나지 않는다. 구간을 옮긴 계획으로 본다
  const record = goodRecord('console');
  const plan = { ...record.plan, burst: { startMs: HOUR, endMs: HOUR + MIN, perSecond: canon.burstPerSecond } };
  const at = (atMs) => criterion(judge({ ...record, plan, longTasks: [{ atMs, durationMs: 60 }] }), 'long-task').status;
  assert.equal(at(HOUR + 30_000), 'pass');
  assert.equal(at(HOUR + MIN + 1), 'fail');
});

test('FE-T27 ④-4 긴 작업이나 뺀 구간의 목록이 없으면 긴 작업은 판정 못 함이다', () => {
  for (const field of ['longTasks', 'excludedWindows']) {
    for (const value of [null, undefined, {}, 0]) {
      const verdict = judge(goodRecord('console', 'full', { [field]: value }));
      assert.equal(criterion(verdict, 'long-task').status, 'undetermined', `${field} ${value}`);
      assert.equal(verdict.status, 'undetermined', `${field} ${value}`);
    }
  }
});

test('FE-T27 ④-5 처음 30분 뒤의 절반까지 빼면 보고, 절반을 넘게 빼면 긴 작업은 판정 못 함이다', () => {
  const { plan } = goodRecord('console');
  const half = (plan.durationMs - plan.warmupMs) / 2;
  const from = plan.warmupMs;
  const of = (excludedWindows, longTasks = []) => judge(goodRecord('console', 'full', { excludedWindows, longTasks }));
  const status = (windows) => criterion(of(windows), 'long-task').status;
  assert.equal(status([{ startMs: from, endMs: from + half }]), 'pass');
  assert.equal(status([{ startMs: from, endMs: from + half + 1 }]), 'undetermined');
  // 처음 30분에 걸친 몫은 세지 않고, 겹친 구간은 한 번만 센다
  assert.equal(status([{ startMs: 0, endMs: from + half }]), 'pass');
  const most = { startMs: from + MIN, endMs: from + MIN + half * 0.9 };
  const inside = { startMs: most.startMs + MIN, endMs: most.endMs - MIN };
  assert.equal(status([inside, most, most]), 'pass');
  assert.equal(status([most, { startMs: most.endMs - MIN, endMs: most.endMs + half * 0.2 }]), 'undetermined');
  // 실행 전체를 빼 긴 작업을 모두 가린 기록
  const tasks = Array.from({ length: 100 }, (_, i) => ({ atMs: from + i * MIN, durationMs: 80 }));
  assert.equal(of([{ startMs: 0, endMs: plan.durationMs }], tasks).status, 'undetermined');
});

// ⑤ INP

test('FE-T27 ⑤-1 INP는 50번마다 가장 느린 하나를 뺀 나머지의 최댓값이다', () => {
  const n = canon.inpDropEvery;
  // 1, 2, …, 개수까지의 값을 뒤섞어 넣는다
  const durations = (count) => Array.from({ length: count }, (_, i) => i + 1).sort((a, b) => (a % 7) - (b % 7) || a - b);
  assert.equal(inpOf(durations(1)), 1);
  assert.equal(inpOf(durations(n - 1)), n - 1);
  assert.equal(inpOf(durations(n)), n - 1);
  assert.equal(inpOf(durations(2 * n - 1)), 2 * n - 2);
  assert.equal(inpOf(durations(2 * n)), 2 * n - 2);
  // 글자 차례가 아니라 숫자 차례로 견준다
  assert.equal(inpOf([9, 100, 80]), 100);
  assert.throws(() => inpOf([]), Error);
});

test('FE-T27 ⑤-2 데스크톱과 태블릿 프로필을 따로 보고, 탭 전환과 명령 화면의 느린 조작을 한도 양쪽에서 가린다', () => {
  const n = canon.consoleCycles * canon.actionsPerCycle;
  for (const [id, key, otherId, other] of [
    ['inp-desktop', 'desktop', 'inp-tablet', 'tablet'],
    ['inp-tablet', 'tablet', 'inp-desktop', 'desktop'],
  ]) {
    for (const kind of ['tab', 'command']) {
      // 둘을 합치면 여든 번이라 하나가 빠진다. 느린 것을 둘 넣어 하나가 남게 한다
      const of = (ms, slow = 2) => {
        const mine = clicks(n, 90);
        mine[kind] = [...Array(n - slow).fill(90), ...Array(slow).fill(ms)];
        return judge(goodRecord('console', 'full', { interactions: { [other]: clicks(n, 90), [key]: mine } }));
      };
      const at = of(canon.inpMs);
      assert.equal(criterion(at, id).status, 'pass', `${id} ${kind}`);
      assert.equal(criterion(at, id).value, canon.inpMs, `${id} ${kind}`);
      assert.equal(criterion(at, id).limit, canon.inpMs, `${id} ${kind}`);
      assert.equal(at.status, 'pass', `${id} ${kind}`);
      const over = of(canon.inpMs + 1);
      assert.equal(criterion(over, id).status, 'fail', `${id} ${kind}`);
      assert.equal(criterion(over, otherId).status, 'pass', `${id} ${kind}`);
      assert.equal(over.status, 'fail', `${id} ${kind}`);
      // 탭과 명령 화면을 따로 내면 마흔 번씩이라 하나도 빠지지 않아 실패한다
      assert.equal(criterion(of(5_000, 1), id).value, 90, `${id} ${kind} 하나는 빠진다`);
    }
  }
});

test('FE-T27 ⑤-3 탭 전환이나 명령 화면 조작이 바퀴마다 두 번을 못 채우면 그 프로필만 판정 못 함이다', () => {
  const n = canon.consoleCycles * canon.actionsPerCycle;
  for (const [id, key, otherId, other] of [
    ['inp-desktop', 'desktop', 'inp-tablet', 'tablet'],
    ['inp-tablet', 'tablet', 'inp-desktop', 'desktop'],
  ]) {
    for (const kind of ['tab', 'command']) {
      // 다른 쪽이 아무리 많아도 채워 주지 않는다
      for (const few of [Array(n - 1).fill(80), [], null, undefined]) {
        const mine = { ...clicks(n * 5, 80), [kind]: few };
        const verdict = judge(goodRecord('console', 'full', { interactions: { [other]: clicks(n, 80), [key]: mine } }));
        assert.equal(criterion(verdict, id).status, 'undetermined', `${id} ${kind} ${few?.length}`);
        assert.equal(criterion(verdict, otherId).status, 'pass', `${id} ${kind}`);
        assert.equal(verdict.status, 'undetermined', `${id} ${kind}`);
      }
    }
  }
  assert.equal(judge(goodRecord('console', 'full', { interactions: { desktop: clicks(n, 80), tablet: clicks(n, 80) } })).status, 'pass');
});

test('FE-T27 ⑤-4 조작 시간 가운데 수가 아닌 것이 있으면 그 프로필은 판정 못 함이다', () => {
  const n = canon.consoleCycles * canon.actionsPerCycle;
  for (const bad of [null, undefined, Number.NaN]) {
    const tablet = { tab: [...Array(n).fill(80), bad], command: Array(n).fill(80) };
    const verdict = judge(goodRecord('console', 'full', { interactions: { desktop: clicks(n, 80), tablet } }));
    assert.equal(criterion(verdict, 'inp-tablet').status, 'undetermined', `${bad}`);
    assert.equal(criterion(verdict, 'inp-desktop').status, 'pass', `${bad}`);
  }
});

// ⑥ memlab·그래프

test('FE-T27 ⑥-1 memlab 누수는 0만 통과하고, 오류와 모름은 판정 못 함이다', () => {
  for (const [memlab, status] of [
    [{ leaks: 0 }, 'pass'],
    [{ leaks: 1 }, 'fail'],
    [{ error: '스냅숏을 읽지 못했다' }, 'undetermined'],
    ...[null, undefined, Number.NaN, '0', []].map((leaks) => [{ leaks }, 'undetermined']),
    [{}, 'undetermined'],
    [undefined, 'undetermined'],
    [null, 'undetermined'],
  ]) {
    const verdict = judge(goodRecord('console', 'full', { memlab }));
    assert.equal(criterion(verdict, 'memlab').status, status, JSON.stringify(memlab));
    assert.equal(verdict.status, status, JSON.stringify(memlab));
  }
});

test('FE-T27 ⑥-2 관제 그래프는 캔버스가 없으면 대상 없음이고, 있는데 점을 못 세면 판정 못 함이다', () => {
  for (const [charts, status, total] of [
    [{ canvases: 0, maxPoints: null }, 'not-applicable', 'pass'],
    [{ canvases: 2, maxPoints: null }, 'undetermined', 'undetermined'],
    [{ canvases: 2, maxPoints: undefined }, 'undetermined', 'undetermined'],
    [{ canvases: 2, maxPoints: Number.NaN }, 'undetermined', 'undetermined'],
    [{}, 'undetermined', 'undetermined'],
    [{ canvases: 2, maxPoints: canon.chartPoints }, 'pass', 'pass'],
    [{ canvases: 2, maxPoints: canon.chartPoints + 1 }, 'fail', 'fail'],
    [{ canvases: null, maxPoints: null }, 'undetermined', 'undetermined'],
    [null, 'undetermined', 'undetermined'],
  ]) {
    const verdict = judge(goodRecord('console', 'full', { charts }));
    assert.equal(criterion(verdict, 'chart-points').status, status, JSON.stringify(charts));
    assert.equal(verdict.status, total, JSON.stringify(charts));
  }
});

test('FE-T27 ⑥-3 파트너 그래프는 계약의 점 상한까지 통과하고, 점을 못 세면 캔버스가 없어도 판정 못 함이다', () => {
  for (const [charts, status] of [
    [{ canvases: 1, maxPoints: canon.minutePoints }, 'pass'],
    [{ canvases: 1, maxPoints: canon.minutePoints + 1 }, 'fail'],
    [{ canvases: 1, maxPoints: null }, 'undetermined'],
    [{ canvases: 1, maxPoints: undefined }, 'undetermined'],
    [{ canvases: 1, maxPoints: Number.NaN }, 'undetermined'],
    [{ canvases: 0, maxPoints: null }, 'undetermined'],
    [null, 'undetermined'],
  ]) {
    const verdict = judge(goodRecord('partner', 'full', { charts }));
    assert.equal(criterion(verdict, 'chart-points').status, status, JSON.stringify(charts));
    assert.equal(verdict.status, status, JSON.stringify(charts));
  }
});

// ⑦ 통과로 새지 않음

test('FE-T27 ⑦-1 모든 기준을 지킨 정식 기록은 통과이고, 대상마다 볼 기준이 빠짐없이 있다', () => {
  for (const [target, ids] of [['console', CONSOLE_IDS], ['partner', PARTNER_IDS]]) {
    const record = goodRecord(target);
    assert.deepEqual(invalidReasons(record), [], target);
    const verdict = judge(record);
    assert.equal(verdict.status, 'pass', `${target} ${JSON.stringify(verdict)}`);
    assert.deepEqual(verdict.criteria.map((c) => c.id).sort(), [...ids].sort(), target);
    for (const c of verdict.criteria) assert.ok(typeof c.label === 'string' && c.label.length > 0, `${target} ${c.id} 이름`);
  }
});

test('FE-T27 ⑦-2 연기 확인은 결과가 좋든 나쁘든 무효든 늘 판정 아님이고 값은 그대로 보인다', () => {
  for (const target of ['console', 'partner']) {
    const good = judge(goodRecord(target, 'smoke'));
    assert.equal(good.status, 'not-judged', target);
    near(criterion(good, 'heap').value, 0, target);
    assert.deepEqual(invalidReasons(goodRecord(target, 'smoke')), [], target);
    const bad = judge(goodRecord(target, 'smoke', { charts: { canvases: 1, maxPoints: 5_000 } }));
    assert.equal(bad.status, 'not-judged', target);
    assert.equal(criterion(bad, 'chart-points').value, 5_000, target);
    assert.equal(judge(goodRecord(target, 'smoke', { invalid: ['시험용 무효'], elapsedMs: 0 })).status, 'not-judged', target);
  }
});

test('FE-T27 ⑦-3 연기 확인 계획으로 돈 기록은 정식이라고 적어도 통과가 아니다', () => {
  for (const target of ['console', 'partner']) {
    const record = { ...goodRecord(target, 'smoke'), mode: 'full' };
    assert.equal(judge(record).status, 'undetermined', target);
  }
});

test('FE-T27 ⑦-4 정한 시간을 1밀리초라도 덜 채우면 무효다', () => {
  for (const target of ['console', 'partner']) {
    const { durationMs } = goodRecord(target).plan;
    const short = goodRecord(target, 'full', { elapsedMs: durationMs - 1 });
    assert.match(invalidReasons(short).join('\n'), /길이/, target);
    assert.equal(judge(short).status, 'undetermined', target);
    assert.deepEqual(invalidReasons(goodRecord(target, 'full', { elapsedMs: durationMs + 5_000 })), [], target);
  }
});

test('FE-T27 ⑦-5 표본이 계획의 90%에 못 미치면 무효이고 90%까지는 본다', () => {
  for (const target of ['console', 'partner']) {
    const record = goodRecord(target);
    const planned = record.plan.sampleMs.length;
    const mayMiss = Math.floor(planned / 10);
    // 처음 30분이 지난 뒤 하나 건너 하나씩 빼, 간격이 두 배를 넘지 않게 한다
    const first = record.plan.sampleMs.indexOf(canon.warmupMs) + 1;
    const without = (count) => {
      const dropped = new Set(Array.from({ length: count }, (_, k) => first + 2 * k));
      return { ...record, samples: record.samples.filter((_, i) => !dropped.has(i)) };
    };
    assert.equal(without(mayMiss).samples.length, planned - mayMiss, target);
    assert.deepEqual(invalidReasons(without(mayMiss)), [], target);
    assert.equal(judge(without(mayMiss)).status, 'pass', target);
    assert.match(invalidReasons(without(mayMiss + 1)).join('\n'), /표본/, target);
    assert.equal(judge(without(mayMiss + 1)).status, 'undetermined', target);
  }
});

test('FE-T27 ⑦-6 표본 간격이 계획의 두 배를 넘으면(PC가 잠듦) 무효이고 두 배까지는 본다', () => {
  const record = goodRecord('console');
  const mid = record.samples.findIndex((s) => s.atMs === 2 * HOUR);
  assert.ok(mid > 0);
  const next = record.samples[mid + 1].atMs;
  const gap = (lateMs) => ({
    ...record,
    samples: record.samples.filter((_, i) => i !== mid).map((s) => (s.atMs === next ? { ...s, atMs: next + lateMs } : s)),
  });
  assert.deepEqual(invalidReasons(gap(0)), []);
  assert.match(invalidReasons(gap(1)).join('\n'), /간격/);
  assert.equal(judge(gap(1)).status, 'undetermined');
});

test('FE-T27 ⑦-7 마지막 표본 뒤 끝까지가 간격의 두 배를 넘어도 무효다', () => {
  const record = goodRecord('partner');
  const cut = record.plan.durationMs - 2 * canon.sampleEveryMs;
  const kept = record.samples.filter((s) => s.atMs < cut);
  assert.ok(kept.length >= record.samples.length * 0.9, '표본 수만으로는 무효가 아니다');
  assert.match(invalidReasons({ ...record, samples: kept }).join('\n'), /간격/);
  assert.equal(judge({ ...record, samples: kept }).status, 'undetermined');
});

test('FE-T27 ⑦-8 스트림이나 경보가 정한 양의 90%에 못 미치면 무효이고, 아무것도 정하지 않았어도 무효다', () => {
  const enough = 1_000 * canon.streamRatio;
  const reasons = (patch, target = 'console') => {
    const record = goodRecord(target, 'full', patch);
    const found = invalidReasons(record);
    assert.equal(judge(record).status, found.length === 0 ? 'pass' : 'undetermined', JSON.stringify(patch));
    return found.join('\n');
  };
  for (const target of ['console', 'partner']) {
    assert.equal(reasons({ stream: { expected: 1_000, delivered: enough } }, target), '', target);
    assert.match(reasons({ stream: { expected: 1_000, delivered: enough - 1 } }, target), /스트림/, target);
    assert.match(reasons({ stream: { expected: 0, delivered: 0 } }, target), /스트림/, target);
  }
  assert.equal(reasons({ alerts: { expected: 1_000, delivered: enough } }), '');
  assert.match(reasons({ alerts: { expected: 1_000, delivered: enough - 1 } }), /경보/);
  assert.match(reasons({ alerts: { expected: 0, delivered: 0 } }), /경보/);
  assert.match(reasons({ alerts: null }), /경보/);
});

test('FE-T27 ⑦-9 화면 값은 표본 셋이 잇달아 같으면 어디서든 무효이고, 둘씩 같은 것은 괜찮다', () => {
  const stuck = canon.stuckSamples;
  for (const target of ['console', 'partner']) {
    const record = goodRecord(target);
    const withText = (f) => ({ ...record, samples: record.samples.map((s, i) => ({ ...s, text: f(i, s.text) })) });
    for (let from = 0; from + stuck <= record.samples.length; from += 1) {
      const frozen = withText((i, text) => (i >= from && i < from + stuck ? '멈춘 값' : text));
      assert.match(invalidReasons(frozen).join('\n'), /화면 값/, `${target} ${from}번째부터`);
      assert.equal(judge(frozen).status, 'undetermined', `${target} ${from}번째부터`);
    }
    // 모든 값이 (셋 − 하나)번씩 이어지는 기록과, 떨어진 자리에서 같은 값이 되풀이되는 기록
    for (const ok of [withText((i) => `값 ${Math.floor(i / (stuck - 1))}`), withText((i) => `값 ${i % 2}`)]) {
      assert.deepEqual(invalidReasons(ok), [], target);
      assert.equal(judge(ok).status, 'pass', target);
    }
  }
});

test('FE-T27 ⑦-23 화면 글이 비었거나 글이 아닌 표본이 하나라도 있으면 무효다', () => {
  for (const target of ['console', 'partner']) {
    for (const text of ['', null, undefined, 1_820]) {
      const record = withSamples(goodRecord(target), (s, i) => (i === 3 ? { text } : {}));
      assert.match(invalidReasons(record).join('\n'), /화면 값/, `${target} ${text}`);
      assert.equal(judge(record).status, 'undetermined', `${target} ${text}`);
    }
  }
});

test('FE-T27 ⑦-10 페이지 오류와 하네스가 적은 무효 사유는 그대로 판정 못 함이 된다', () => {
  for (const target of ['console', 'partner']) {
    const broken = goodRecord(target, 'full', { pageErrors: ['TypeError: 시험용'] });
    assert.match(invalidReasons(broken).join('\n'), /페이지 오류/, target);
    assert.equal(judge(broken).status, 'undetermined', target);
    assert.equal(judge(goodRecord(target, 'full', { invalid: ['대역이 끊겼다'] })).status, 'undetermined', target);
  }
});

test('FE-T27 ⑦-11 무효 사유가 있으면 기준이 실패해도 판정 못 함이고, 실패한 기준은 그대로 보인다', () => {
  const failing = growing(0.2);
  assert.equal(judge(failing).status, 'fail');
  const verdict = judge({ ...failing, invalid: ['대역이 끊겼다'] });
  assert.equal(verdict.status, 'undetermined');
  assert.equal(criterion(verdict, 'heap').status, 'fail');
});

test('FE-T27 ⑦-12 무효가 아니면 실패가 판정 못 함보다 앞선다', () => {
  const verdict = judge({ ...growing(0.2), memlab: null });
  assert.equal(criterion(verdict, 'memlab').status, 'undetermined');
  assert.equal(verdict.status, 'fail');
});

test('FE-T27 ⑦-13 재지 못한 칸(null·undefined·NaN)은 통과가 아니라 판정 못 함이다', () => {
  for (const field of ['elapsedMs', 'samples', 'stream', 'charts']) {
    for (const target of ['console', 'partner']) {
      for (const value of [null, undefined, Number.NaN]) {
        assert.equal(judge(goodRecord(target, 'full', { [field]: value })).status, 'undetermined', `${target} ${field} ${value}`);
      }
    }
  }
  // 오류 목록과 하네스가 적는 무효 사유는 배열이어야 '없음'을 안다
  for (const field of ['pageErrors', 'invalid']) {
    for (const target of ['console', 'partner']) {
      for (const value of [null, undefined, '', {}]) {
        const record = goodRecord(target, 'full', { [field]: value });
        assert.notDeepEqual(invalidReasons(record), [], `${target} ${field} ${value}`);
        assert.equal(judge(record).status, 'undetermined', `${target} ${field} ${value}`);
      }
    }
  }
  for (const patch of [
    { longTasks: null },
    { interactions: null },
    { memlab: null },
    { alerts: null },
    { stream: { expected: 1_000, delivered: null } },
    { stream: { expected: null, delivered: 1_000 } },
    { stream: { expected: 1_000, delivered: Number.NaN } },
    { stream: {} },
    { alerts: {} },
    { interactions: {} },
    { interactions: { desktop: null, tablet: clicks(40, 80) } },
    { interactions: { desktop: clicks(40, 80), tablet: null } },
  ]) {
    assert.equal(judge(goodRecord('console', 'full', patch)).status, 'undetermined', JSON.stringify(patch).slice(0, 60));
  }
});

test('FE-T27 ⑦-14 표본 하나라도 힙·DOM이 0보다 큰 수가 아니면 그 기준이 판정 못 함이다', () => {
  const missing = (key, value, where) => judge(withSamples(goodRecord('console'), (s, i, n) => (where(i, n) ? { [key]: value } : {})));
  const last = (i, n) => i === n - 1;
  const all = () => true;
  for (const [id, key] of [['heap', 'heapBytes'], ['dom', 'nodes']]) {
    for (const where of [last, all]) {
      for (const value of [null, undefined, Number.NaN, 0, -1]) {
        const verdict = missing(key, value, where);
        assert.equal(criterion(verdict, id).status, 'undetermined', `${id} ${value}`);
        assert.equal(verdict.status, 'undetermined', `${id} ${value}`);
      }
    }
  }
});

test('FE-T27 ⑦-15 아무것도 재지 못한 빈 기록은 판정 못 함이고 기준이 하나도 통과하지 않는다', () => {
  const nothing = {
    elapsedMs: 0,
    samples: [],
    longTasks: null,
    interactions: null,
    resumeMs: [],
    memlab: null,
    stream: { expected: 0, delivered: 0 },
    alerts: null,
    charts: { canvases: null, maxPoints: null },
  };
  for (const target of ['console', 'partner']) {
    const verdict = judge(goodRecord(target, 'full', nothing));
    assert.equal(verdict.status, 'undetermined', target);
    assert.deepEqual(verdict.criteria.filter((c) => c.status !== 'undetermined').map((c) => c.id), [], target);
  }
});

test('FE-T27 ⑦-16 판정 못 함과 대상 없음에는 사람이 읽을 까닭이 붙는다', () => {
  const verdict = judge(goodRecord('console', 'full', { memlab: { error: '스냅숏 깨짐' }, interactions: null }));
  const open = verdict.criteria.filter((c) => c.status === 'undetermined' || c.status === 'not-applicable');
  assert.deepEqual(open.map((c) => c.id).sort(), ['chart-points', 'inp-desktop', 'inp-tablet', 'memlab']);
  for (const c of open) assert.ok(typeof c.reason === 'string' && c.reason.trim().length > 0, c.id);
  assert.match(criterion(verdict, 'memlab').reason, /스냅숏 깨짐/);
});

test('FE-T27 ⑦-17 요약 글의 첫 줄이 판정이고 다른 판정과 헷갈리지 않는다', () => {
  const firstLine = (record) => summaryMarkdown(record, judge(record)).split('\n')[0];
  const pass = firstLine(goodRecord('console'));
  assert.match(pass, /통과/);
  assert.doesNotMatch(pass, /실패|판정 못 함|판정 아님/);
  const fail = firstLine(growing(0.2));
  assert.match(fail, /실패/);
  assert.doesNotMatch(fail, /통과|판정 못 함|판정 아님/);
  const open = firstLine(goodRecord('console', 'full', { memlab: null }));
  assert.match(open, /판정 못 함/);
  assert.doesNotMatch(open, /통과|실패|판정 아님/);
  for (const target of ['console', 'partner']) {
    const smoke = firstLine(goodRecord(target, 'smoke'));
    assert.match(smoke, /판정 아님\(연기 확인\)/, target);
    assert.doesNotMatch(smoke, /통과|실패|판정 못 함/, target);
  }
});

test('FE-T27 ⑦-18 요약 글에 기준마다의 이름, 대상 없음의 까닭, 무효 사유, 뺀 구간의 긴 작업 수가 있다', () => {
  const record = goodRecord('console', 'full', {
    invalid: ['대역이 끊겼다'],
    longTasks: Array.from({ length: 37 }, (_, i) => ({ atMs: i * 1_000, durationMs: 60 })),
  });
  const verdict = judge(record);
  const text = summaryMarkdown(record, verdict);
  for (const c of verdict.criteria) assert.ok(text.includes(c.label), c.id);
  assert.match(text, /대상 없음/);
  assert.ok(text.includes(criterion(verdict, 'chart-points').reason));
  assert.match(text, /대역이 끊겼다/);
  assert.match(text, /뺀 구간[^\n]*\b37\b/);
});

test('FE-T27 ⑦-19 끝 코드는 통과와 무효 없는 연기 확인만 0, 실패는 1, 판정 못 함과 무효인 연기 확인은 2다', () => {
  const code = (record) => exitCodeOf(record, judge(record));
  assert.equal(code(goodRecord('console')), 0);
  assert.equal(code(growing(0.2)), 1);
  assert.equal(code(goodRecord('console', 'full', { memlab: null })), 2);
  assert.equal(code({ ...growing(0.2), invalid: ['대역이 끊겼다'] }), 2);
  for (const target of ['console', 'partner']) {
    assert.equal(code(goodRecord(target, 'smoke')), 0, target);
    assert.equal(code(goodRecord(target, 'smoke', { invalid: ['대역이 끊겼다'] })), 2, target);
    assert.equal(code(goodRecord(target, 'smoke', { pageErrors: ['TypeError: 시험용'] })), 2, target);
    assert.equal(code(goodRecord(target, 'smoke', { samples: [] })), 2, target);
  }
});
