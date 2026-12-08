// F-04-8-hot: 인기 회차(ST-T17) 측정 하네스가 정본 조건대로 넣고 그 조건을 스스로 확인하는지 본다.
// 계획 docs/review/plans/F-04-8-hot.md §2·§4, 정본 docs/streaming.md §10 ST-T17 줄과 §7 '인기 회차 쏠림'.
// 정본: 한 회차의 trade.seats 약 3,000/초·trade.orders 약 1,500/초를 한 파티션에, 다른 회차 11개는 그 10분의 1로,
// 그 파티션 소비 밀림 5초 [가정] 안. Docker·Kafka·ClickHouse·네트워크는 쓰지 않는다(순수 함수와 원본 글자만 본다).
// 새 이름은 모듈을 통째로 가져와 시험 안에서 typeof를 먼저 본다(구현 전 트리에서도 모듈 연결 오류 없이 실패하게).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as lib from '../analytics/lib.mjs';
import * as records from '../analytics/records.mjs';
import * as verify from '../analytics/verify.mjs';
import * as produce from '../analytics/produce.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ANALYTICS = join(HERE, '..', 'analytics');
const source = (name) => readFileSync(join(ANALYTICS, name), 'utf8');

const SEATS = 'trade.seats';
const ORDERS = 'trade.orders';
const TOPIC = { seat: SEATS, order: ORDERS };

// 2026-12-08 실행 인자(--hot-rate 4500 --duration 1800 --background-events 11 --partitions 12).
// 정본 ST-T17: 핫 좌석 3,000/초·주문 1,500/초(합 4,500), 배경 회차 11개는 각 1/10(좌석 300/초·주문 150/초), 30분.
const BIG = { hotRate: 4500, durationMs: 1_800_000, partitions: 12, backgroundEvents: 11 };
const BIG_SPLIT = {
  seat: { total: 3_000 * 1_800 + 300 * 1_800 * 11, hot: 3_000 * 1_800, perBackground: 300 * 1_800 },
  order: { total: 1_500 * 1_800 + 150 * 1_800 * 11, hot: 1_500 * 1_800, perBackground: 150 * 1_800 },
};

// 작은 계획(계획 §4 ②): 핫 좌석 60/초·주문 30/초, 배경 좌석 6/초·주문 3/초, 10초.
const SMALL = { hotRate: 90, durationMs: 10_000, partitions: 12, backgroundEvents: 11 };
const SMALL_SPLIT = {
  seat: { total: 1_260, hot: 600, perBackground: 60 },
  order: { total: 630, hot: 300, perBackground: 30 },
};

const HOT_ID = 'aaaaaaaa-0000-4000-8000-000000000000';
const BG_IDS = Array.from({ length: 11 }, (_, e) => `bbbbbb${String(e).padStart(2, '0')}-0000-4000-8000-000000000000`);

/** 계획 §2.2의 규칙을 시험 안에서 따로 계산한다: hotBefore(i) = floor(i × H / T) */
function refSlot(split, backgroundEvents, i) {
  const hotBefore = (x) => Math.floor((x * split.hot) / split.total);
  if (hotBefore(i + 1) > hotBefore(i)) return { hot: true, event: null };
  return { hot: false, event: (i - hotBefore(i)) % backgroundEvents };
}

/** 토픽마다 파티션 0..P-1 키를 모두 둔 기대 건수(파티션 0 = 핫, 배경 e = 1 + e mod (P-1)) */
function refByPartition(split, partitions, backgroundEvents) {
  const out = {};
  for (const kind of ['seat', 'order']) {
    const parts = Object.fromEntries(Array.from({ length: partitions }, (_, p) => [p, 0]));
    parts[0] = split[kind].hot;
    for (let e = 0; e < backgroundEvents; e++) parts[1 + (e % (partitions - 1))] += split[kind].perBackground;
    out[TOPIC[kind]] = parts;
  }
  return out;
}

const sumValues = (o) => Object.values(o).reduce((a, b) => a + b, 0);

/** 계획과 그대로 맞는 시작·끝 오프셋과 매니페스트(계획 §2.5 대조의 기준 입력) */
function matchingRun(byPartition, split, backgroundIds) {
  const start = {};
  const end = {};
  for (const [topic, parts] of Object.entries(byPartition)) {
    start[topic] = {};
    end[topic] = {};
    for (const [p, n] of Object.entries(parts)) {
      start[topic][p] = { low: 1_000, high: 1_000 };
      end[topic][p] = { low: 1_000, high: 1_000 + n };
    }
  }
  const byEvent = { [HOT_ID]: { seat: split.seat.hot, order: split.order.hot } };
  for (const id of backgroundIds) byEvent[id] = { seat: split.seat.perBackground, order: split.order.perBackground };
  const manifest = {
    mode: 'hot',
    byRecord: { seat: split.seat.total, order: split.order.total },
    byPartition: structuredClone(byPartition),
    byEvent,
    split: structuredClone(split),
  };
  return { start, end, manifest };
}

/**
 * 외부 경계 대역: ClickHouse 클라이언트(docker.mjs clickhouseClient)와 Kafka 관리 클라이언트(platform createKafkaAdmin).
 * 업무 로직이 아니라 저장소·브로커 경계라 가짜로 바꿀 수 있다(mock-policy 허용 목록). 진짜와 같은 메서드·반환 모양만 둔다:
 * ch.rows(sql) → 행 배열(여기서는 빈 결과), admin.fetchOffsets({ groupId }) → [{ topic, partitions: [{ partition, offset }] }]
 * (끝 오프셋까지 커밋해 '밀림 남음' 까닭이 붙지 않게 한다). 단언은 이 대역의 답이 아니라 verifyRun이 만든 판정을 본다.
 */
function boundaryFakes(end) {
  const ch = { rows: async () => [] };
  const admin = {
    fetchOffsets: async () =>
      Object.entries(end ?? {}).map(([topic, parts]) => ({
        topic,
        partitions: Object.entries(parts).map(([p, o]) => ({ partition: Number(p), offset: String(o.high) })),
      })),
  };
  return { ch, admin };
}

/** 핫 밀림 표본 n개(정상 구간). ms = 1,000 + 10i, 건수 = 10(i + 1) */
function hotSamples(n) {
  return Array.from({ length: n }, (_, i) => ({ at: i * 2_000, phase: 'steady', hotLagMs: 1_000 + i * 10, hotLagRecords: (i + 1) * 10 }));
}

/** matchingRun 꼴의 입력을 실제 verifyRun 길로 넘긴다(매니페스트는 mergeManifests로 합친 모양) */
async function verifyHot(r, extra = {}) {
  const manifest = verify.mergeManifests([
    {
      runId: 'f048-hot-test',
      shard: 0,
      status: 'done',
      producerFailures: 0,
      sent: sumValues(r.manifest.byRecord),
      sums: { orderAmount: 0, paymentAmount: 0 },
      results: { hold: {}, verdict: {} },
      ...r.manifest,
    },
  ]);
  return verify.verifyRun({
    ...boundaryFakes(r.end),
    manifest,
    start: r.start,
    end: r.end,
    groups: { analytics: 'g-analytics', rt: 'g-rt' },
    samples: hotSamples(20),
    mode: 'hot',
    ...extra,
  });
}

/** 판정 까닭 가운데 기준 보고에 없는 것(대역 때문에 붙는 공통 까닭을 걸러 낸다) */
const extraReasons = (report, baseline) => report.reasons.filter((r) => !baseline.reasons.includes(r));

/** 원본에서 top-level 함수 한 덩어리(다음 0열 선언 전까지)를 잘라 낸다 */
function topLevelSection(src, name) {
  const m = new RegExp(`^(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\b`, 'm').exec(src);
  assert.ok(m, `${name} 함수가 원본에 없다`);
  const rest = src.slice(m.index + 1);
  const next = rest.search(/\n(?=[^\s}])/);
  return next < 0 ? src.slice(m.index) : src.slice(m.index, m.index + 1 + next);
}

/** from 위치부터 처음 만나는 open 괄호의 짝까지 잘라 낸다 */
function balancedFrom(src, from, open) {
  const close = open === '{' ? '}' : ')';
  const s = src.indexOf(open, from);
  assert.ok(s >= 0, `${open} 괄호를 찾지 못했다`);
  let depth = 0;
  for (let i = s; i < src.length; i++) {
    if (src[i] === open) depth += 1;
    else if (src[i] === close) {
      depth -= 1;
      if (depth === 0) return src.slice(s, i + 1);
    }
  }
  assert.fail(`${open} 괄호의 짝이 없다`);
}

/** name( 호출의 인자 덩어리들(가져오기 줄과 함수 선언은 빼고) */
function callsOf(src, name) {
  const out = [];
  const re = new RegExp(`(?<![\\w.])${name}\\(`, 'g');
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const before = src.slice(Math.max(0, m.index - 20), m.index);
    if (/function\s+$/.test(before)) continue;
    out.push(balancedFrom(src, m.index + name.length, '('));
  }
  return out;
}

// ───────────────────────── ① 핫 계획의 몫 ─────────────────────────

test('ST-T17 ① 핫 계획은 좌석·주문을 핫 회차와 배경 회차 몫으로 나누고 토픽·파티션별 기대 건수를 낸다', () => {
  const plan = lib.buildHotPlan(BIG);
  // 지금 값은 바뀌지 않는다(2026-12-08 입력 총량은 맞았다)
  assert.deepEqual(plan.byRecord, { seat: 11_340_000, order: 5_670_000 });
  assert.equal(plan.total, 17_010_000);

  assert.deepEqual(plan.split, BIG_SPLIT);
  assert.deepEqual(plan.split.seat, { total: 11_340_000, hot: 5_400_000, perBackground: 540_000 });
  assert.deepEqual(plan.split.order, { total: 5_670_000, hot: 2_700_000, perBackground: 270_000 });

  const seats = plan.byPartition?.[SEATS];
  const orders = plan.byPartition?.[ORDERS];
  assert.ok(seats && orders, 'plan.byPartition에 trade.seats·trade.orders가 없다');
  const keys12 = Array.from({ length: 12 }, (_, p) => String(p));
  assert.deepEqual(Object.keys(seats).sort((a, b) => a - b), keys12);
  assert.deepEqual(Object.keys(orders).sort((a, b) => a - b), keys12);
  assert.equal(seats[0], 5_400_000);
  assert.equal(orders[0], 2_700_000);
  for (let p = 1; p < 12; p++) {
    assert.equal(seats[p], 540_000, `좌석 파티션 ${p}`);
    assert.equal(orders[p], 270_000, `주문 파티션 ${p}`);
  }
  assert.equal(sumValues(seats), 11_340_000);
  assert.equal(sumValues(orders), 5_670_000);
  // 정본 ST-T17: 핫 파티션 좌석 도착률 약 3,000/초
  assert.equal(seats[0] / (BIG.durationMs / 1_000), 3_000);
  assert.deepEqual(plan.byPartition, refByPartition(BIG_SPLIT, 12, 11));

  assert.deepEqual(plan.byEventSlot?.hot, { seat: 5_400_000, order: 2_700_000 });
  assert.equal(plan.byEventSlot.background.length, 11);
  for (const slot of plan.byEventSlot.background) assert.deepEqual(slot, { seat: 540_000, order: 270_000 });
  assert.equal(lib.HOT_PARTITION, 0, 'lib.HOT_PARTITION(핫 회차 파티션 번호 한 곳)이 0이 아니다');
  assert.equal(plan.hotPartition, lib.HOT_PARTITION);

  // 파티션 8개·배경 11: 1~4는 배경 둘 몫, 5~7은 하나 몫. 파티션 0에는 핫만
  const p8 = lib.buildHotPlan({ ...BIG, partitions: 8 });
  assert.deepEqual(p8.byPartition[SEATS], { 0: 5_400_000, 1: 1_080_000, 2: 1_080_000, 3: 1_080_000, 4: 1_080_000, 5: 540_000, 6: 540_000, 7: 540_000 });
  assert.deepEqual(p8.byPartition[ORDERS], { 0: 2_700_000, 1: 540_000, 2: 540_000, 3: 540_000, 4: 540_000, 5: 270_000, 6: 270_000, 7: 270_000 });
  assert.equal(sumValues(p8.byPartition[SEATS]), p8.byRecord.seat);
  assert.equal(sumValues(p8.byPartition[ORDERS]), p8.byRecord.order);

  // 파티션 16개·배경 11: 12~15는 키가 있고 0건(빈 파티션에 새어 든 것도 잡기 위해)
  const p16 = lib.buildHotPlan({ ...BIG, partitions: 16 });
  for (const topic of [SEATS, ORDERS]) {
    assert.deepEqual(Object.keys(p16.byPartition[topic]).sort((a, b) => a - b), Array.from({ length: 16 }, (_, p) => String(p)));
    for (let p = 12; p < 16; p++) assert.equal(p16.byPartition[topic][p], 0, `${topic} 파티션 ${p}`);
  }
  assert.equal(sumValues(p16.byPartition[SEATS]), p16.byRecord.seat);
  assert.equal(sumValues(p16.byPartition[ORDERS]), p16.byRecord.order);

  assert.throws(() => lib.buildHotPlan({ ...BIG, partitions: 1 }));
});

// ───────────────────────── ② i번째 레코드의 몫 ─────────────────────────

test('ST-T17 ② i번째 좌석·주문 레코드의 회차 몫은 어느 구간에서나 고르게 섞이고 회차별 총량이 계획과 정확히 같다', () => {
  assert.equal(typeof lib.hotSlotOf, 'function', 'lib.hotSlotOf가 없다');
  const N = SMALL.backgroundEvents;

  for (const kind of ['seat', 'order']) {
    const split = SMALL_SPLIT[kind];
    const slots = Array.from({ length: split.total }, (_, i) => lib.hotSlotOf(split, N, i));
    slots.forEach((s, i) => assert.deepEqual(s, refSlot(split, N, i), `${kind} ${i}번째`));
    assert.equal(slots.filter((s) => s.hot).length, split.hot, `${kind} 핫 수`);
    for (let e = 0; e < N; e++) {
      assert.equal(slots.filter((s) => !s.hot && s.event === e).length, split.perBackground, `${kind} 배경 회차 ${e}`);
    }
  }

  // 좌석의 길이 100 연속 구간마다 핫 수는 floor·ceil(100 × 600 / 1,260) = 47 또는 48
  const seatHot = Array.from({ length: SMALL_SPLIT.seat.total }, (_, i) => (lib.hotSlotOf(SMALL_SPLIT.seat, N, i).hot ? 1 : 0));
  let inWindow = seatHot.slice(0, 100).reduce((a, b) => a + b, 0);
  for (let from = 0; from + 100 <= seatHot.length; from++) {
    if (from > 0) inWindow += seatHot[from + 99] - seatHot[from - 1];
    assert.ok(inWindow === 47 || inWindow === 48, `구간 [${from}, ${from + 100})의 핫 수 ${inWindow}`);
  }

  // 발생기 샤드(produce.shardCounts)가 나눈 번호 구간마다 핫 수가 구간 길이의 비율 안이다
  const shards = produce.shardCounts({ seat: SMALL_SPLIT.seat.total, order: SMALL_SPLIT.order.total }, 2);
  for (const kind of ['seat', 'order']) {
    const split = SMALL_SPLIT[kind];
    let lo = 0;
    for (const shard of shards) {
      const len = shard[kind];
      const hot = Array.from({ length: len }, (_, j) => lib.hotSlotOf(split, N, lo + j)).filter((s) => s.hot).length;
      const exact = (len * split.hot) / split.total;
      assert.ok(hot === Math.floor(exact) || hot === Math.ceil(exact), `${kind} 샤드 구간 [${lo}, ${lo + len})의 핫 수 ${hot}(비율 ${exact})`);
      lo += len;
    }
    assert.equal(lo, split.total);
  }

  // 범위 밖·정수 아님은 RangeError(발생기 번호와 계획의 어긋남을 조용히 넘기지 않는다)
  for (const bad of [-1, SMALL_SPLIT.seat.total, 1.5]) {
    assert.throws(() => lib.hotSlotOf(SMALL_SPLIT.seat, N, bad), RangeError, `번호 ${bad}`);
  }

  // 큰 계획(30분)의 첫 번호와 마지막 번호도 정수 넘침 없이 몫을 낸다
  const big = BIG_SPLIT.seat;
  assert.deepEqual(lib.hotSlotOf(big, N, 0), refSlot(big, N, 0));
  assert.deepEqual(lib.hotSlotOf(big, N, 0), { hot: false, event: 0 });
  assert.deepEqual(lib.hotSlotOf(big, N, big.total - 1), { hot: true, event: null });

  // 곱 i × H가 2^53을 넘는 몫: 조용히 반올림하지 않고 BigInt로 정확히 계산하거나 RangeError다(계획 §2.2).
  // 이 몫에서 Number 곱셈은 끝 번호 근처(T − 50 등)에서 BigInt와 다른 답을 낸다.
  const huge = { total: 1_209_876_530, hot: 123_456_789, perBackground: 98_765_431 };
  assert.equal(huge.hot + huge.perBackground * N, huge.total);
  assert.ok(huge.total * huge.hot > Number.MAX_SAFE_INTEGER);
  const refBig = (i) => {
    const before = (x) => (BigInt(x) * BigInt(huge.hot)) / BigInt(huge.total);
    if (before(i + 1) > before(i)) return { hot: true, event: null };
    return { hot: false, event: Number((BigInt(i) - before(i)) % BigInt(N)) };
  };
  for (let i = huge.total - 60; i < huge.total; i++) {
    let outcome;
    try {
      outcome = { value: lib.hotSlotOf(huge, N, i) };
    } catch (err) {
      outcome = { err };
    }
    if (outcome.err) assert.ok(outcome.err instanceof RangeError, `번호 ${i}: RangeError가 아닌 오류 ${outcome.err}`);
    else assert.deepEqual(outcome.value, refBig(i), `번호 ${i}: 정수 넘침으로 몫이 어긋났다`);
  }
});

// ───────────────────────── ③ 파티션과 회차 ID ─────────────────────────

test('ST-T17 ③ 핫 모드의 partitionOf와 eventIdOf는 같은 몫을 따라 핫 회차는 파티션 0, 배경 회차는 1..P-1에 보낸다', () => {
  const P = SMALL.partitions;
  const N = SMALL.backgroundEvents;
  const ctx = records.contextOf({ partitions: P, hot: true, hotEventId: HOT_ID, backgroundEventIds: BG_IDS, hotSplit: SMALL_SPLIT, backgroundEvents: N });

  const counted = { [SEATS]: {}, [ORDERS]: {} };
  for (const topic of Object.keys(counted)) for (let p = 0; p < P; p++) counted[topic][p] = 0;
  for (const kind of ['seat', 'order']) {
    for (let i = 0; i < SMALL_SPLIT[kind].total; i++) {
      const slot = refSlot(SMALL_SPLIT[kind], N, i);
      const id = records.eventIdOf(ctx, kind, i);
      const partition = records.partitionOf(ctx, kind, i);
      assert.equal(id === HOT_ID, partition === 0, `${kind} ${i}번째: 회차 ${id}, 파티션 ${partition}(키가 회차라 둘이 어긋나면 안 된다)`);
      if (slot.hot) {
        assert.equal(id, HOT_ID, `${kind} ${i}번째는 핫 회차 몫`);
        assert.equal(partition, 0, `${kind} ${i}번째는 핫 파티션`);
      } else {
        assert.equal(id, BG_IDS[slot.event], `${kind} ${i}번째는 배경 회차 ${slot.event} 몫`);
        assert.equal(partition, 1 + (slot.event % (P - 1)), `${kind} ${i}번째 배경 파티션`);
      }
      counted[TOPIC[kind]][partition] += 1;
    }
  }
  // 2026-12-08 결함의 회귀: 좌석·주문이 모두 파티션 0으로 가면 여기서 다르다
  assert.deepEqual(counted, refByPartition(SMALL_SPLIT, P, N));
  assert.deepEqual(counted, lib.buildHotPlan(SMALL).byPartition);

  // 핫 모드인데 몫(hotSplit)이 없거나 회차 ID 수가 다르면 조용히 파티션 0으로 떨어지지 않고 오류다
  const firstRecord = (o) => {
    const c = records.contextOf(o);
    records.partitionOf(c, 'seat', 0);
    records.eventIdOf(c, 'seat', 0);
  };
  assert.throws(() => firstRecord({ partitions: P, hot: true, hotEventId: HOT_ID, backgroundEventIds: BG_IDS, backgroundEvents: N }), 'hotSplit 없음');
  assert.throws(
    () => firstRecord({ partitions: P, hot: true, hotEventId: HOT_ID, backgroundEventIds: BG_IDS.slice(0, 10), hotSplit: SMALL_SPLIT, backgroundEvents: N }),
    '회차 ID 10개',
  );

  // 핫 모드가 아니면 지금 동작 그대로
  const hash = records.contextOf({ partitions: P, partitionMode: 'hash', hotEventId: HOT_ID });
  assert.equal(records.partitionOf(hash, 'seat', 17), 0);
  assert.equal(records.eventIdOf(hash, 'order', 17), HOT_ID);
  const spread = records.contextOf({ partitions: P, partitionMode: 'spread', hotEventId: HOT_ID });
  assert.equal(records.partitionOf(spread, 'seat', 17), 5);
  assert.equal(records.partitionOf(spread, 'payment', 30), 6);
  assert.equal(records.eventIdOf(spread, 'seat', 17), HOT_ID);
});

// ───────────────────────── ④ 매니페스트의 셈 ─────────────────────────

test('ST-T17 ④ 발생기는 보낸 레코드를 파티션별·회차별로 매니페스트에 세고 샤드 매니페스트를 합친다', () => {
  assert.equal(typeof produce.countSent, 'function', 'produce.countSent가 없다');
  const manifest = {
    byRecord: { seat: 0, order: 0 },
    sums: { orderAmount: 0, paymentAmount: 0 },
    results: { hold: {}, verdict: {} },
    sent: 0,
    byPartition: {},
    byEvent: {},
  };
  produce.countSent(manifest, { kind: 'seat', topic: SEATS, partition: 0, eventId: HOT_ID, amount: 0, result: null, resultKind: null });
  produce.countSent(manifest, { kind: 'seat', topic: SEATS, partition: 3, eventId: BG_IDS[2], amount: 0, result: null, resultKind: null });
  produce.countSent(manifest, { kind: 'order', topic: ORDERS, partition: 0, eventId: HOT_ID, amount: 12_000, result: null, resultKind: null });

  assert.deepEqual(manifest.byRecord, { seat: 2, order: 1 });
  assert.equal(manifest.sent, 3);
  assert.deepEqual(manifest.sums, { orderAmount: 12_000, paymentAmount: 0 });
  assert.deepEqual(Object.keys(manifest.byPartition).sort(), [ORDERS, SEATS].sort());
  assert.equal(manifest.byPartition[SEATS][0], 1);
  assert.equal(manifest.byPartition[SEATS][3], 1);
  assert.equal(sumValues(manifest.byPartition[SEATS]), 2);
  assert.equal(manifest.byPartition[ORDERS][0], 1);
  assert.equal(sumValues(manifest.byPartition[ORDERS]), 1);
  assert.deepEqual(Object.keys(manifest.byEvent).sort(), [BG_IDS[2], HOT_ID].sort());
  assert.equal(manifest.byEvent[HOT_ID].seat, 1);
  assert.equal(manifest.byEvent[HOT_ID].order, 1);
  assert.equal(manifest.byEvent[BG_IDS[2]].seat, 1);
  assert.equal(manifest.byEvent[BG_IDS[2]].order ?? 0, 0);

  // sendBatch에서 옮겨 오는 다른 셈(결제 금액·홀드·판정 결과)도 같은 함수가 한다(노멀 실행의 정확성 기대)
  const other = { byRecord: { payment: 0, hold: 0, verdict: 0 }, sums: { orderAmount: 0, paymentAmount: 0 }, results: { hold: {}, verdict: {} }, sent: 0, byPartition: {}, byEvent: {} };
  produce.countSent(other, { kind: 'payment', topic: 'trade.payments', partition: 2, eventId: HOT_ID, amount: 35_000, result: null, resultKind: null });
  produce.countSent(other, { kind: 'hold', topic: 'telemetry.purchase', partition: 0, eventId: HOT_ID, amount: 0, result: 'HELD', resultKind: 'hold' });
  produce.countSent(other, { kind: 'hold', topic: 'telemetry.purchase', partition: 0, eventId: HOT_ID, amount: 0, result: 'CONFLICT', resultKind: 'hold' });
  produce.countSent(other, { kind: 'verdict', topic: 'telemetry.trust-verdicts', partition: 1, eventId: HOT_ID, amount: 0, result: 'PASS', resultKind: 'verdict' });
  assert.deepEqual(other.byRecord, { payment: 1, hold: 2, verdict: 1 });
  assert.equal(other.sent, 4);
  assert.deepEqual(other.sums, { orderAmount: 0, paymentAmount: 35_000 });
  assert.deepEqual(other.results, { hold: { HELD: 1, CONFLICT: 1 }, verdict: { PASS: 1 } });
  assert.equal(other.byPartition['trade.payments'][2], 1);
  assert.equal(other.byEvent[HOT_ID].hold, 2);

  // 샤드 매니페스트 합치기: 키별로 더하고 한쪽에만 있는 키도 남는다
  const shard = (n, byPartition, byEvent) => ({ runId: 'r', mode: 'hot', shard: n, status: 'done', sent: 0, producerFailures: 0, byRecord: {}, byPartition, byEvent });
  const merged = verify.mergeManifests([
    shard(0, { [SEATS]: { 0: 5, 1: 2 }, [ORDERS]: { 0: 3 } }, { [HOT_ID]: { seat: 5, order: 3 }, [BG_IDS[0]]: { seat: 2 } }),
    shard(1, { [SEATS]: { 0: 4, 2: 1 } }, { [HOT_ID]: { seat: 4 }, [BG_IDS[1]]: { seat: 1 } }),
  ]);
  assert.deepEqual(merged.byPartition, { [SEATS]: { 0: 9, 1: 2, 2: 1 }, [ORDERS]: { 0: 3 } });
  assert.deepEqual(merged.byEvent, { [HOT_ID]: { seat: 9, order: 3 }, [BG_IDS[0]]: { seat: 2 }, [BG_IDS[1]]: { seat: 1 } });

  // 정적 확인: 셈은 sendBatch가 countSent로 한 곳에서 하고, 핫 문맥에 몫을 넘기고, 배치 항목에 회차 ID를 싣는다
  const src = source('produce.mjs');
  const at = src.search(/sendBatch\s*=\s*async|function\s+sendBatch/);
  assert.ok(at >= 0, 'produce.mjs에 sendBatch가 없다');
  // 함수 몸통은 매개변수 뒤의 첫 `=> {` 또는 `) {`에서 시작한다
  const head = /=>\s*\{|\)\s*\{/.exec(src.slice(at));
  assert.ok(head, 'sendBatch 몸통을 찾지 못했다');
  const body = balancedFrom(src, at + head.index, '{');
  assert.match(body, /\bcountSent\(/, 'sendBatch가 countSent를 부르지 않는다');
  assert.doesNotMatch(body, /manifest\.byRecord\[/, 'sendBatch가 아직 byRecord를 직접 더한다');
  const ctxCalls = callsOf(src, 'contextOf');
  assert.ok(ctxCalls.length >= 1, 'produce.mjs에 contextOf 호출이 없다');
  assert.ok(ctxCalls.every((c) => /\bhotSplit\b/.test(c)), `contextOf 호출에 hotSplit이 없다: ${ctxCalls.join(' / ')}`);
  assert.match(src, /\beventId\s*:\s*value\.eventId\b/, '배치 항목에 eventId(= value.eventId)가 없다');
});

// ───────────────────────── ⑤ 조건 확인(무효) ─────────────────────────

test('ST-T17 ⑤ 핫 실행은 토픽·파티션별 오프셋이 다시 계산한 계획과 다르면 조건 불일치로 무효다', async () => {
  assert.equal(typeof lib.hotConditionOf, 'function', 'lib.hotConditionOf가 없다');
  const plan = lib.buildHotPlan(SMALL);
  const eventIds = { hot: HOT_ID, background: BG_IDS };
  const ok = matchingRun(refByPartition(SMALL_SPLIT, 12, 11), SMALL_SPLIT, BG_IDS);
  const good = lib.hotConditionOf({ plan, eventIds, ...ok });
  assert.equal(good.valid, true, `맞는 실행이 불일치로 나왔다: ${good.reasons?.join(' / ')}`);
  assert.deepEqual(good.reasons, []);

  // 2026-12-08 꼴: 좌석·주문이 전부 파티션 0, 1..11은 0, 매니페스트 byEvent도 핫 ID 하나
  const bad = structuredClone(ok);
  for (const [topic, kind] of [[SEATS, 'seat'], [ORDERS, 'order']]) {
    for (let p = 0; p < 12; p++) bad.end[topic][p].high = 1_000 + (p === 0 ? SMALL_SPLIT[kind].total : 0);
  }
  bad.manifest.byEvent = { [HOT_ID]: { seat: 1_260, order: 630 } };
  bad.manifest.byPartition = { [SEATS]: { 0: 1_260 }, [ORDERS]: { 0: 630 } };
  const r0812 = lib.hotConditionOf({ plan, eventIds, ...bad });
  assert.equal(r0812.valid, false);
  assert.ok(r0812.reasons.some((r) => r.includes(SEATS)), `까닭에 trade.seats가 없다: ${r0812.reasons.join(' / ')}`);
  const row0 = r0812.rows.find((r) => r.topic === SEATS && Number(r.partition) === 0);
  assert.ok(row0, 'rows에 trade.seats 파티션 0 줄이 없다');
  assert.equal(row0.expected, 600);
  assert.equal(row0.actual, 1_260);
  const row5 = r0812.rows.find((r) => r.topic === SEATS && Number(r.partition) === 5);
  assert.ok(row5, 'rows에 trade.seats 파티션 5 줄이 없다');
  assert.equal(row5.expected, 60);
  assert.equal(row5.actual, 0);

  // 배경 파티션 하나에 1건 더
  const leak = structuredClone(ok);
  leak.end[SEATS][5].high += 1;
  const rLeak = lib.hotConditionOf({ plan, eventIds, ...leak });
  assert.equal(rLeak.valid, false);
  const leakRow = rLeak.rows.find((r) => r.topic === SEATS && Number(r.partition) === 5);
  assert.equal(leakRow?.expected, 60);
  assert.equal(leakRow?.actual, 61);

  // 빈 몫 파티션(16개 중 12~15)에 새어 든 1건
  const plan16 = lib.buildHotPlan({ ...SMALL, partitions: 16 });
  const ok16 = matchingRun(refByPartition(SMALL_SPLIT, 16, 11), SMALL_SPLIT, BG_IDS);
  assert.equal(lib.hotConditionOf({ plan: plan16, eventIds, ...ok16 }).valid, true);
  ok16.end[SEATS][13].high += 1;
  const r16 = lib.hotConditionOf({ plan: plan16, eventIds, ...ok16 });
  assert.equal(r16.valid, false);
  const row13 = r16.rows.find((r) => r.topic === SEATS && Number(r.partition) === 13);
  assert.equal(row13?.expected, 0);
  assert.equal(row13?.actual, 1);

  // 매니페스트의 배경 회차 하나가 1건 모자람
  const short = structuredClone(ok);
  short.manifest.byEvent[BG_IDS[4]].order -= 1;
  assert.equal(lib.hotConditionOf({ plan, eventIds, ...short }).valid, false);

  // 끝 오프셋에 토픽이나 파티션이 없으면 맞음이 아니다
  const noOrders = structuredClone(ok);
  delete noOrders.end[ORDERS];
  assert.equal(lib.hotConditionOf({ plan, eventIds, ...noOrders }).valid, false);
  const noPartition = structuredClone(ok);
  delete noPartition.end[SEATS][11];
  assert.equal(lib.hotConditionOf({ plan, eventIds, ...noPartition }).valid, false);

  // 회차 ID가 없거나 모자라면 배경 회차 대조를 건너뛰지 않고 무효다(빈 값은 맞음이 아니다)
  assert.equal(lib.hotConditionOf({ plan, eventIds: { hot: HOT_ID, background: [] }, ...ok }).valid, false, '배경 회차 ID 0개');
  assert.equal(lib.hotConditionOf({ plan, eventIds: { hot: HOT_ID, background: BG_IDS.slice(0, 10) }, ...ok }).valid, false, '배경 회차 ID 10개');
  assert.equal(lib.hotConditionOf({ plan, eventIds: { background: BG_IDS }, ...ok }).valid, false, '핫 회차 ID 없음');

  // 집계기(verifyRun)가 조건 확인 결과를 실제로 판정에 쓴다: 외부 경계만 대역으로 두고 진짜 verifyRun 길을 지난다
  const goodReport = await verifyHot(ok, { plan, eventIds });
  assert.equal(goodReport.hotCondition?.valid, true, `맞는 실행의 report.hotCondition: ${JSON.stringify(goodReport.hotCondition)}`);
  assert.ok(!goodReport.reasons.some((r) => r.includes('인기 회차 조건 불일치')), `맞는 실행에 조건 불일치 까닭: ${goodReport.reasons.join(' / ')}`);

  const badReport = await verifyHot(bad, { plan, eventIds });
  assert.equal(badReport.hotCondition?.valid, false);
  assert.equal(badReport.verdict, 'invalid');
  assert.ok(badReport.reasons.some((r) => r.includes('인기 회차 조건 불일치')), `무효 까닭에 '인기 회차 조건 불일치'가 없다: ${badReport.reasons.join(' / ')}`);

  // 핫 모드인데 계획이나 회차 ID가 없으면 무효다(맞는 실행보다 무효 까닭이 하나 이상 더 붙는다)
  const noPlan = await verifyHot(ok, { eventIds });
  assert.equal(noPlan.verdict, 'invalid');
  assert.ok(extraReasons(noPlan, goodReport).length >= 1, `plan 없는 핫 실행에 더 붙은 까닭이 없다: ${noPlan.reasons.join(' / ')}`);
  const noIds = await verifyHot(ok, { plan });
  assert.equal(noIds.verdict, 'invalid');
  assert.ok(extraReasons(noIds, goodReport).length >= 1, `회차 ID 없는 핫 실행에 더 붙은 까닭이 없다: ${noIds.reasons.join(' / ')}`);

  // 정적 확인: 집계기가 핫 모드에서 조건을 보고, 실행기와 verify 명령이 실행 인자로 다시 만든 계획을 넘긴다
  const verifySrc = source('verify.mjs');
  assert.match(topLevelSection(verifySrc, 'verifyRun'), /\bhotConditionOf\(/, 'verifyRun이 hotConditionOf를 부르지 않는다');
  const verifyMain = topLevelSection(verifySrc, 'main');
  const mainCalls = callsOf(verifyMain, 'verifyRun');
  assert.equal(mainCalls.length, 1, 'verify.mjs main의 verifyRun 호출 수');
  assert.match(mainCalls[0], /\bplan\b/, 'verify.mjs main의 verifyRun 호출에 plan이 없다');
  assert.match(mainCalls[0], /\beventIds\b/, 'verify.mjs main의 verifyRun 호출에 eventIds가 없다');
  assert.match(verifyMain, /config\??\.mode/, 'verify.mjs main이 모드를 run.json config.mode에서 읽지 않는다(최상위 mode는 없다)');
  const run = source('run.mjs');
  assert.match(run, /\bbuildHotPlan\(/, 'run.mjs가 buildHotPlan으로 계획을 만들지 않는다');
  const verifyCalls = callsOf(run, 'verifyRun');
  assert.ok(verifyCalls.length >= 2, `run.mjs의 verifyRun 호출이 ${verifyCalls.length}개다(실행 끝·verify 명령)`);
  for (const c of verifyCalls) {
    assert.match(c, /\bplan\b/, `verifyRun 호출에 plan이 없다: ${c.slice(0, 120)}`);
    assert.match(c, /\beventIds\b/, `verifyRun 호출에 eventIds가 없다: ${c.slice(0, 120)}`);
  }
});

// ───────────────────────── ⑥ 회차별 관제 집계 ─────────────────────────

test('ST-T17 ⑥ 회차별 관제 집계의 기대는 매니페스트의 회차별 건수이고 한 회차로 몰아 센 실제는 정확성 실패다', () => {
  const { manifest } = matchingRun(refByPartition(SMALL_SPLIT, 12, 11), SMALL_SPLIT, BG_IDS);
  manifest.sums = { orderAmount: 7_000_000, paymentAmount: 0 };
  manifest.results = { hold: {}, verdict: {} };
  const exp = verify.expectedAccuracy(manifest);
  const wantByEvent = { [HOT_ID]: { seatSold: 600, orderConfirmed: 300 } };
  for (const id of BG_IDS) wantByEvent[id] = { seatSold: 60, orderConfirmed: 30 };
  assert.deepEqual(exp.rtByEvent, wantByEvent);
  // rt 표의 칸은 수만 남는다(rtByEvent는 rt 밖 최상위 칸)
  assert.ok(Object.values(exp.rt).every((v) => typeof v === 'number'), 'rt 안에 객체가 섞였다');

  assert.equal(lib.judgeAccuracy({ expected: exp, actual: structuredClone(exp) }).pass, true);

  // 배경 몫까지 핫 ID로 몰고 배경 ID는 0인 실제 → 정확성 실패, 까닭에 배경 ID
  const lumped = structuredClone(exp);
  lumped.rtByEvent = { [HOT_ID]: { seatSold: 1_260, orderConfirmed: 630 } };
  for (const id of BG_IDS) lumped.rtByEvent[id] = { seatSold: 0, orderConfirmed: 0 };
  const miss = lib.judgeAccuracy({ expected: exp, actual: lumped });
  assert.equal(miss.pass, false);
  assert.ok(miss.reasons.some((r) => r.includes(BG_IDS[0])), `까닭에 배경 회차 ID가 없다: ${miss.reasons.join(' / ')}`);
  assert.ok(miss.reasons.some((r) => r.includes(HOT_ID)), `까닭에 핫 회차 ID가 없다: ${miss.reasons.join(' / ')}`);

  // 모드가 아니면 rtByEvent가 없고 지금 결과와 같다
  const normal = {
    mode: 'normal',
    byRecord: { seat: 10, order: 5, payment: 3, ticket: 2, hold: 4, verdict: 6, queue: 1 },
    sums: { orderAmount: 50_000, paymentAmount: 90_000 },
    results: { hold: { HELD: 3, CONFLICT: 1 }, verdict: { PASS: 6 } },
    byPartition: { [SEATS]: { 0: 10 } },
    byEvent: { [HOT_ID]: { seat: 10, order: 5 } },
  };
  assert.deepEqual(verify.expectedAccuracy(normal), {
    bronze: { seat: 10, order: 5, payment: 3, ticket: 2, hold: 4, verdict: 6, queue: 1, orderAmount: 50_000, paymentAmount: 90_000 },
    rt: { seatSold: 10, orderConfirmed: 5, paymentApproved: 3, ticketIssued: 2, paymentAmount: 90_000, holdHelped: 3, holdConflict: 1, verdictPass: 6 },
  });

  // 정적 확인: readAccuracy가 rt.sale_event를 회차(event_id)로 묶어 센다
  const section = topLevelSection(source('verify.mjs'), 'readAccuracy');
  const queries = section.match(/`[^`]*`/g) ?? [];
  assert.ok(
    queries.some((q) => q.includes('rt.sale_event') && /GROUP BY[^`]*\bevent_id\b/.test(q)),
    'readAccuracy에 rt.sale_event를 event_id로 묶는 질의가 없다',
  );
});

// ───────────────────────── ⑦ 밀림을 시간으로 ─────────────────────────

test('ST-T17 ⑦ 핫 파티션 밀림은 오프셋–시각 기록으로 보간해 ms로 바꾸고 알 수 없으면 0이 아니라 null이다', () => {
  assert.equal(typeof lib.offsetAgeMs, 'function', 'lib.offsetAgeMs가 없다');
  assert.equal(typeof lib.hotLagOf, 'function', 'lib.hotLagOf가 없다');
  const seatHistory = [{ at: 0, high: 100 }, { at: 1_000, high: 1_100 }, { at: 2_000, high: 2_100 }];
  // 칸 600은 (601 − 100) / 1,000 × 1,000 = 501ms에 들어왔다 → 2,000 − 501
  assert.equal(lib.offsetAgeMs(seatHistory, 600, 2_000), 1_499);
  assert.equal(lib.offsetAgeMs(seatHistory, 2_100, 2_000), 0);
  assert.equal(lib.offsetAgeMs(seatHistory, 50, 2_000), null);
  assert.equal(lib.offsetAgeMs([], 600, 2_000), null);
  assert.equal(lib.offsetAgeMs(seatHistory, 600, 400), 0);

  const orderHistory = [{ at: 0, high: 0 }, { at: 1_000, high: 500 }, { at: 2_000, high: 1_000 }];
  const history = { [SEATS]: seatHistory, [ORDERS]: orderHistory };
  const lagging = [
    { group: 'analytics', topic: SEATS, partition: 0, lag: 1_500, committed: 600, high: 2_100 }, // 1,499ms
    { group: 'analytics', topic: SEATS, partition: 3, lag: 9_999, committed: 1, high: 10_000 }, // 핫 파티션 아님
    { group: 'rt', topic: ORDERS, partition: 0, lag: 800, committed: 200, high: 1_000 }, // (201 − 0) / 500 × 1,000 = 402 → 1,598ms
    { group: 'rt', topic: 'trade.payments', partition: 0, lag: 7_777, committed: 1, high: 7_778 }, // 핫 토픽 아님
    { group: 'rt', topic: SEATS, partition: 0, lag: 500, committed: 1_600, high: 2_100 }, // 1,000 + 501 = 1,501 → 499ms
  ];
  const args = { history, now: 2_000, hotTopics: [SEATS, ORDERS], hotPartition: 0 };
  const r = lib.hotLagOf({ ...args, lagging });
  assert.equal(r.records, 1_500);
  assert.equal(r.ms, 1_598);
  assert.deepEqual(r.byGroup, { analytics: 1_499, rt: 1_598 });

  const none = lib.hotLagOf({ ...args, lagging: [] });
  assert.equal(none.records, 0);
  assert.equal(none.ms, 0);
  assert.deepEqual(none.byGroup, { analytics: 0, rt: 0 });

  // 기록 시작 전에 들어온 칸은 알 수 없다 → 0이나 하한으로 채우지 않는다
  const unknown = lib.hotLagOf({ ...args, lagging: [...lagging, { group: 'rt', topic: SEATS, partition: 0, lag: 2_050, committed: 50, high: 2_100 }] });
  assert.equal(unknown.ms, null);
  assert.equal(unknown.byGroup.rt, null);
  assert.equal(unknown.byGroup.analytics, 1_499);
  assert.equal(unknown.records, 2_050);

  // 정적 확인: 샘플러가 hotLagOf로 ms 밀림을 적고, 파티션 0을 글자 그대로 견주지 않는다
  const run = source('run.mjs');
  const sampler = topLevelSection(run, 'startSampler');
  assert.match(sampler, /\bhotLagOf\(/, 'startSampler가 hotLagOf를 부르지 않는다');
  assert.match(sampler, /\bhotLagMs\b/, 'startSampler가 hotLagMs를 적지 않는다');
  assert.doesNotMatch(run, /partition\s*===\s*0\b/, 'run.mjs에 p.partition === 0 글자 비교가 남았다');
});

// ───────────────────────── ⑧ 핫 판정 ─────────────────────────

test('ST-T17 ⑧ 핫 판정은 ms 밀림 표본만 쓰고 표본이 없으면 통과가 아니라 무효이며 보고서는 시간과 건수를 따로 적는다', async () => {
  const f = verify.freshnessFromSamples([
    { at: 0, phase: 'steady', hotLag: 4_999 }, // 예전 산출물의 건수 칸: ms로 읽지 않는다
    { at: 1_000, phase: 'steady', hotLagMs: 1_200, hotLagRecords: 3_600 },
    { at: 2_000, phase: 'warm', hotLagMs: 9_999, hotLagRecords: 1 }, // 예열은 뺀다
    { at: 3_000, phase: 'drain', hotLagMs: 800, hotLag: 300, hotLagRecords: 300 },
  ]);
  assert.deepEqual(f.hot, [1_200, 800]);

  const base = {
    freshness: { samples: Array.from({ length: 60 }, () => 2_000) },
    loss: { expected: 1_000_000, covered: 1_000_000, rejected: 0, producerFailures: 0 },
    accuracy: { expected: { rt: { seatSold: 1 } }, actual: { rt: { seatSold: 1 } } },
  };
  const missing = lib.judgeRun({ ...base, mode: 'hot' });
  assert.equal(missing.verdict, 'invalid', '핫 모드인데 밀림 결과 없이 판정이 나왔다');
  assert.equal(lib.judgeRun({ ...base, mode: 'hot', hot: { samples: [1_000, 1_500, 2_000, 2_500, 3_000] } }).verdict, 'pass');
  assert.equal(lib.judgeRun({ ...base, mode: 'hot', hot: { samples: [1_000, 1_500, 2_000, 2_500, lib.HOT_LAG_LIMIT_MS] } }).verdict, 'fail');
  assert.equal(lib.judgeRun({ ...base, mode: 'hot', hot: { samples: [1_000, 1_500] } }).verdict, 'invalid');
  assert.equal(lib.judgeRun({ ...base, mode: 'run' }).verdict, 'pass');

  // 진짜 verifyRun 길(외부 경계만 대역): 핫 모드면 표본 수와 상관없이 report.hot이 실리고, 건수 p95는 따로 낸다
  const plan = lib.buildHotPlan(SMALL);
  const eventIds = { hot: HOT_ID, background: BG_IDS };
  const ok = matchingRun(refByPartition(SMALL_SPLIT, 12, 11), SMALL_SPLIT, BG_IDS);
  const withSamples = await verifyHot(ok, { plan, eventIds });
  assert.ok(withSamples.hot, 'report.hot이 없다');
  assert.equal(withSamples.hot.count, 20);
  assert.equal(withSamples.hot.p95, 1_180); // ms 1,000..1,190의 가장 가까운 순위 p95(19번째)
  assert.equal(withSamples.hot.recordsP95, 190); // 건수 10..200의 p95(19번째)
  assert.ok(!withSamples.reasons.some((r) => r.includes('밀림 샘플')), `표본 20개인데 표본 부족 까닭: ${withSamples.reasons.join(' / ')}`);

  const zero = await verifyHot(ok, { plan, eventIds, samples: [] });
  assert.ok(zero.hot, '표본 0개인 핫 실행에 report.hot이 없다(핫 판정을 건너뛰었다)');
  assert.equal(zero.hot.count, 0);
  assert.equal(zero.hot.valid, false);
  assert.equal(zero.verdict, 'invalid');
  assert.ok(zero.reasons.some((r) => r.includes('밀림 샘플이 0개')), `표본 부족 까닭이 없다: ${zero.reasons.join(' / ')}`);

  // 보고서: 핫이면 조건 줄과 시간·건수 밀림 줄, 핫이 아니면 둘 다 없다
  const minimal = (mode, extra) => ({
    runId: 'f048-hot-test',
    mode,
    verdict: 'pass',
    reasons: [],
    manifest: { total: 1_890, producerFailures: 0 },
    freshness: { rt: { p95: 2_000, count: 60, fullWindows: 1, windows: [], limitMs: 5_000 }, bronze: { p95: 1_000 }, queryP95: 50 },
    loss: { ratio: 0, denominator: 1_890, missing: 0 },
    coverage: { rejected: 0 },
    accuracy: {
      pass: true,
      compared: 1,
      reasons: [],
      expected: { bronze: { seat: 1_260 }, rt: { seatSold: 1_260 }, ...(mode === 'hot' ? { rtByEvent: { [HOT_ID]: { seatSold: 600, orderConfirmed: 300 } } } : {}) },
      actual: { bronze: { seat: 1_260 }, rt: { seatSold: 1_260 }, ...(mode === 'hot' ? { rtByEvent: { [HOT_ID]: { seatSold: 600, orderConfirmed: 300 } } } : {}) },
    },
    lag: { analytics: { total: 0 }, rt: { total: 0 } },
    cpu: { hostP95: 30, clickhouseP95: 40 },
    hot: null,
    ...extra,
  });
  const hotReport = minimal('hot', {
    hot: { valid: true, pass: true, p95: 1_234, recordsP95: 321, count: 7, limitMs: lib.HOT_LAG_LIMIT_MS, reasons: [] },
    hotCondition: { valid: true, reasons: [], rows: [] },
  });
  const md = verify.reportMarkdown(hotReport).split('\n');
  assert.ok(md.some((l) => l.includes('인기 회차 조건') && l.includes('맞음')), '보고서에 인기 회차 조건 줄(맞음)이 없다');
  const lagLine = md.find((l) => l.includes('인기 회차 파티션 밀림 p95'));
  assert.ok(lagLine, '보고서에 인기 회차 파티션 밀림 줄이 없다');
  assert.match(lagLine, /1\.23s|1234ms|1,234ms/, `밀림 p95가 시간 표기가 아니다: ${lagLine}`);
  assert.match(lagLine, /321\s*건/, `건수 p95가 '건'으로 따로 적히지 않았다: ${lagLine}`);

  const mismatch = minimal('hot', {
    hot: { valid: true, pass: true, p95: 1_234, recordsP95: 321, count: 7, limitMs: lib.HOT_LAG_LIMIT_MS, reasons: [] },
    hotCondition: { valid: false, reasons: ['trade.seats 파티션 0: 기대 600, 실제 1260'], rows: [{ topic: SEATS, partition: 0, expected: 600, actual: 1_260 }] },
  });
  const mdBad = verify.reportMarkdown(mismatch).split('\n');
  assert.ok(mdBad.some((l) => l.includes('인기 회차 조건') && l.includes('불일치') && l.includes('trade.seats 파티션 0')), '보고서에 조건 불일치 줄이 없다');

  const plain = verify.reportMarkdown(minimal('run', {}));
  assert.doesNotMatch(plain, /인기 회차 조건/);
  assert.doesNotMatch(plain, /인기 회차 파티션 밀림/);

  // 정적 확인: 표본이 없을 때 핫 판정을 건너뛰는 길이 없다
  assert.doesNotMatch(topLevelSection(source('verify.mjs'), 'verifyRun'), /f\.hot\.length\s*\?/, 'verifyRun이 표본 수로 핫 판정을 건너뛴다');
});
