// 로비·묶음 게시의 루트 공시(ADR-0459, POL-005, ADR-0232 결정 5·12, docs/features/queue-admission.md §2 '머클 루트 먼저 공시'·'루트를 공시할 시간').
// 바뀌지 않아야 하는 것: 공시 차례, 라운드 공식(목록 고정 + 3초 뒤의 첫 라운드), 라운드보다 늦으면 late_root로 멈춤, 공시 시각은 저장소 시계.
// 새로 본 것: 작업 스레드로 센 루트, 세는 동안 리더를 잃은 경우, 공시 전 실패의 구분, 걸린 시간과 남은 시간 알림.
import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
import { type FakeClock, fakeClock, type HotRedis, RedisDeadlineError } from '@peaket/platform';
import { combinedKey, merkleRoot, shuffle, sortHashes, unpackHashes } from '@peaket/shuffle';
import { expect, test } from 'vitest';
import { MemoryBatchStore, MemoryResultFiles, MemoryShuffleRecords } from '../src/modules/batch/adapters/memory-batch-store.js';
import { RedisBatchStore } from '../src/modules/batch/adapters/redis-batch-store.js';
import { TestRandomness } from '../src/modules/batch/adapters/test-randomness.js';
import { type BeaconStopReason, type ClosedBatch, denyRunbookAuth, inlineOrder, type OrderMaker, type ResultFiles, type RootCalculator, type RootDisclosure, type SeedSource, type ShuffleGroup, type ShuffleRecord } from '../src/modules/batch/domain/ports.js';
import { PublishBatchResults, RootNotDisclosedError, ThreadRootCalculator } from '../src/modules/batch/index.js';

const E = 'evt-root';
const hash = (s: string): string => createHash('sha256').update(s).digest('hex');
/**
 * drand 라운드 시각(packages/shuffle/test/vectors.json의 drand.cases, 참조 구현): 1794000000000에 고정하면 라운드 33732213(+3,000ms),
 * 1ms 늦게 고정하면 라운드 33732214(+5,999ms)다. 라운드 공식이 바뀌면 stale_round로 멈춰 아래 시험이 깨진다
 */
const FIX = 1_794_000_000_000;
const ROUND = 33_732_213;
const ROUND_AT = 1_794_000_003_000;
const START = FIX + 8 * 24 * 3600_000;
const BATCH_WINDOW_MS = 2_000;

/** 참가자 해시를 이어 붙인다(겹친 값도 그대로) */
const pack = (hexes: readonly string[]): Uint8Array => new Uint8Array(Buffer.concat(hexes.map((h) => Buffer.from(h, 'hex'))));
/** 한 번에 세는 계산기. 부를 때마다 gate를 지난 뒤 센다 */
class GatedRoots implements RootCalculator {
  calls = 0;
  constructor(private readonly gate: (call: number) => Promise<void> | void = () => undefined) {}
  async root(sorted: Uint8Array): ReturnType<RootCalculator['root']> {
    this.calls += 1;
    await this.gate(this.calls);
    return { root: merkleRoot(unpackHashes(sorted).map((h) => Buffer.from(h, 'hex'))), threads: 0 };
  }
}
/** 정해 둔 자리에서 한 번씩 실패하는 저장소. 그 밖은 진짜 메모리 저장소다 */
type FailAt = 'published' | 'closed' | 'scheduleOf' | 'earlyRootOf' | 'confirmReplicated' | 'memberBytes' | 'markRoot' | 'writeResults';
type MemberBytes = Awaited<ReturnType<MemoryBatchStore['memberBytes']>>;
class FailingStore extends MemoryBatchStore {
  readonly fail = new Map<FailAt, Error>();
  /** 공시는 쓰이지만 답을 모두 잃는다(저장소 어댑터가 세 번 부른 뒤 던지는 것과 같다) */
  rootAnswer: Error | null = null;
  onRead: () => void = () => undefined;
  /** 참가자를 다른 곳에서 읽는다(겹쳐 온 값, 흉내 Redis 위의 진짜 어댑터) */
  reader: ((eventId: string, group: ShuffleGroup) => Promise<MemberBytes>) | null = null;
  /** 닫힘 표시를 잃거나 다시 닫은 새 노드: 복제 확인은 이 값을 본다(진짜 어댑터는 표시가 읽은 값과 같을 때만 참이다, test/redis-batch-store.test.ts) */
  markerNow: ClosedBatch | 'lost' | null = null;
  #maybe(at: FailAt): void {
    const err = this.fail.get(at);
    if (err) throw err;
  }
  override async published(...a: Parameters<MemoryBatchStore['published']>): ReturnType<MemoryBatchStore['published']> {
    this.#maybe('published');
    return super.published(...a);
  }
  override async closed(...a: Parameters<MemoryBatchStore['closed']>): ReturnType<MemoryBatchStore['closed']> {
    this.#maybe('closed');
    return super.closed(...a);
  }
  override async scheduleOf(...a: Parameters<MemoryBatchStore['scheduleOf']>): ReturnType<MemoryBatchStore['scheduleOf']> {
    this.#maybe('scheduleOf');
    return super.scheduleOf(...a);
  }
  override async earlyRootOf(...a: Parameters<MemoryBatchStore['earlyRootOf']>): ReturnType<MemoryBatchStore['earlyRootOf']> {
    this.#maybe('earlyRootOf');
    return super.earlyRootOf(...a);
  }
  override async confirmReplicated(...[, , marker]: [eventId?: string, group?: ShuffleGroup, marker?: string]): Promise<boolean> {
    this.#maybe('confirmReplicated');
    if (this.markerNow === 'lost') return false;
    if (this.markerNow && marker !== `${this.markerNow.first}:${this.markerNow.size}:${this.markerNow.gen}`) return false;
    return super.confirmReplicated();
  }
  override async memberBytes(eventId: string, group: ShuffleGroup): Promise<MemberBytes> {
    this.#maybe('memberBytes');
    this.onRead();
    const read = await super.memberBytes(eventId, group);
    return this.reader ? this.reader(eventId, group) : read;
  }
  override async markRoot(...a: Parameters<MemoryBatchStore['markRoot']>): ReturnType<MemoryBatchStore['markRoot']> {
    this.#maybe('markRoot');
    const kept = await super.markRoot(...a);
    if (this.rootAnswer) throw this.rootAnswer;
    return kept;
  }
  override async writeResults(...a: Parameters<MemoryBatchStore['writeResults']>): Promise<void> {
    this.#maybe('writeResults');
    return super.writeResults(...a);
  }
}

/** 공시 기록 읽기나 멈춤 쓰기가 실패하는 저장소 */
class FailingRecords extends MemoryShuffleRecords {
  readonly fail = new Map<'read' | 'stop', Error>();
  override async read(eventId: string, group: ShuffleGroup): Promise<ShuffleRecord | null> {
    const err = this.fail.get('read');
    if (err) throw err;
    return super.read(eventId, group);
  }
  override async stop(eventId: string, group: ShuffleGroup, atMs: number, reason: BeaconStopReason): Promise<boolean> {
    const err = this.fail.get('stop');
    if (err) throw err;
    return super.stop(eventId, group, atMs, reason);
  }
}

interface Options {
  group?: ShuffleGroup;
  members?: string[];
  size?: number;
  opensAtMs?: number;
  round?: number;
  /** 저장소 시계(Redis TIME)와 파드 시계. 기본은 목록을 고정하고 1초 뒤로 같다 */
  storeNow?: number;
  podNow?: number;
  roots?: RootCalculator;
  orders?: OrderMaker;
  seeds?: SeedSource;
  files?: ResultFiles;
  beaconReady?: boolean;
  /** 비콘을 받는 순간(공시와 결과 쓰기 사이)에 부른다 */
  onBeacon?: () => void;
}
function world(o: Options = {}) {
  const group = o.group ?? 'lobby';
  const opensAtMs = o.opensAtMs ?? (group === 'lobby' ? FIX : FIX - BATCH_WINDOW_MS);
  const storeClock = fakeClock({ now: o.storeNow ?? FIX + 1_000 });
  const pod: FakeClock = fakeClock({ now: o.podNow ?? o.storeNow ?? FIX + 1_000 });
  const store = new FailingStore(storeClock);
  const members = o.members ?? ['a', 'b', 'c'].map(hash);
  const closed = { first: 11, size: o.size ?? members.length, gen: 4 };
  store.setForTest(E, { startsAtMs: START, opensAtMs, members, closed, group });
  const records = new FailingRecords();
  records.setForTest(E, group, { commit: '00'.repeat(32), round: o.round ?? ROUND, sealed: 'x', atMs: FIX - 600_000 });
  const randomness = new TestRandomness(Buffer.alloc(32, 9));
  const state = { beaconReady: o.beaconReady ?? true };
  const beacons = { round: async (e: string, g: ShuffleGroup) => (o.onBeacon?.(), state.beaconReady ? randomness.round(e, g) : null), verifyStored: () => true };
  const files = new MemoryResultFiles();
  const disclosed: RootDisclosure[] = [];
  /** 같은 저장소를 보는 리더 하나(새로 부르면 새 리더다) */
  const leader = (p: { roots?: RootCalculator; seeds?: SeedSource; files?: ResultFiles } = {}) =>
    new PublishBatchResults(store, records, p.seeds ?? o.seeds ?? randomness, beacons, p.files ?? o.files ?? files, pod, denyRunbookAuth, p.roots ?? o.roots ?? new GatedRoots(), { disclosed: (d) => void disclosed.push(d) }, o.orders);
  /** 게시가 남긴 것이 하나도 없다 */
  const expectNothingPublished = async () => {
    for (const h of members) expect(store.resultOf(h, group)).toBeNull();
    expect(files.writesOf(E)).toBe(0);
    expect(store.publishedForTest(E, group)).toBeNull();
    expect((await records.read(E, group))?.beacon).toBeUndefined();
    expect(store.removedOf(E)).toEqual([]);
  };
  return { group, store, storeClock, pod, records, randomness, files, members, disclosed, state, leader, publish: leader(), expectNothingPublished };
}
const rootHexOf = (members: readonly string[]): string => merkleRoot(sortHashes([...new Set(members)]).map((h) => Buffer.from(h, 'hex'))).toString('hex');
/** 거절한 까닭을 값으로 받는다(받지 못하면 시험이 실패한다) */
const failureOf = async (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    (v) => expect.fail(`던져야 하는데 ${JSON.stringify(v)}로 끝났다`),
    (err: unknown) => err,
  );

test('Q-T6 5천 명 게시의 루트와 순서는 참조 계산과 같다', { timeout: 120_000 }, async () => {
  const members = Array.from({ length: 5_000 }, (_, i) => hash(`member-${i}`));
  const w = world({ members, roots: new ThreadRootCalculator({ timeoutMs: 100_000 }) });
  const r = await w.publish.run({ eventId: E, group: 'lobby' });
  // reference/shuffle.py의 mth()로 센 값(packages/shuffle/test/packed.test.ts와 같은 식의 목록)
  const root = 'c1f23fba5678333c9612112a8890000274a5d3b1075df1ac636bb08e39609b1f';
  expect(r).toMatchObject({ status: 'PUBLISHED', count: 5_000, merkleRoot: root });
  expect(rootHexOf(members)).toBe(root);
  expect(await w.store.earlyRootOf(E, 'lobby')).toEqual({ root, atMs: FIX + 1_000 });
  const key = combinedKey(await w.randomness.seed(E, 'lobby'), (await w.randomness.value(E, 'lobby'))!, Buffer.from(root, 'hex'), E);
  const order = shuffle(sortHashes(members), key);
  expect(order.map((h) => w.store.resultOf(h, 'lobby')?.value)).toEqual(order.map((_, rank) => `${11 + rank}:4`));
  const written = Object.assign({}, ...w.files.written(E, 'lobby').values()) as Record<string, number>;
  expect(written).toEqual(Object.fromEntries(order.map((h, rank) => [h, 11 + rank])));
  // 실제로 스레드로 셌다(주 스레드로 조용히 돌아가지 않았다)
  expect(w.disclosed).toHaveLength(1);
  expect(w.disclosed[0]!.threads).toBeGreaterThan(0);
  expect(w.disclosed[0]!.fallback).toBeUndefined();
});

test('Q-T6 5천 명의 사람별 번호와 결과 파일은 글자 차례까지 고정한 값과 같다', { timeout: 120_000 }, async () => {
  // 순번을 워커 스레드로 옮기기 전(2026-12-28)의 코드가 낸 값이다. 셔플 식·번호·파일 안의 차례 가운데 하나라도 바뀌면 깨진다
  const members = Array.from({ length: 5_000 }, (_, i) => hash(`member-${i}`));
  const w = world({ members });
  await w.publish.run({ eventId: E, group: 'lobby' });
  expect(hash(members.map((h) => w.store.resultOf(h, 'lobby')?.value).join())).toBe('2ae87184edbf87b37e2bf5a08f3be87b5a6de0e055790d488c8701141db1f765');
  const written = w.files.written(E, 'lobby');
  expect(written.size).toBe(4_096);
  expect(hash(JSON.stringify([...written]))).toBe('bc6110001279a6d97cef5742426c855cf388c2b96cfbcb91d36e95712d20a542');
});

test('POL-005 라운드 시각에 쓴 루트는 받고 1밀리초라도 늦으면 late_root로 멈춘다', async () => {
  // 고정 시각에 따라 라운드까지 3,000ms(가장 짧음)와 5,999ms(가장 김)다
  for (const [opensAtMs, round, roundAt] of [
    [FIX, ROUND, ROUND_AT],
    [FIX + 1, 33_732_214, 1_794_000_006_000],
  ] as const) {
    const onTime = world({ opensAtMs, round, storeNow: roundAt });
    expect(await onTime.publish.run({ eventId: E, group: 'lobby' }), `라운드 ${round} 정각`).toMatchObject({ status: 'PUBLISHED', count: 3 });
    expect(await onTime.store.earlyRootOf(E, 'lobby')).toEqual({ root: rootHexOf(onTime.members), atMs: roundAt });

    // 파드 시계는 라운드 전을 가리켜도 저장소 시계로 판정한다
    const late = world({ opensAtMs, round, storeNow: roundAt + 1, podNow: roundAt - 2_000 });
    expect(await late.publish.run({ eventId: E, group: 'lobby' }), `라운드 ${round} + 1ms`).toEqual({ status: 'BEACON_STOPPED', reason: 'late_root', first: true });
    await late.expectNothingPublished();
    // 다시 불러도 멈춘 채다
    expect(await late.publish.run({ eventId: E, group: 'lobby' })).toEqual({ status: 'BEACON_STOPPED', reason: 'late_root', first: false });
    await late.expectNothingPublished();
  }
  // 공시한 라운드가 공식과 다르면 루트를 세기 전에 멈춘다(공식은 그대로다)
  for (const round of [ROUND - 1, ROUND + 1]) {
    const w = world({ round });
    expect(await w.publish.run({ eventId: E, group: 'lobby' })).toEqual({ status: 'BEACON_STOPPED', reason: 'stale_round', first: true });
    expect(await w.store.earlyRootOf(E, 'lobby')).toBeNull();
  }
});

test('Q-T6 루트를 세는 동안 라운드를 넘기면 늦은 공시 시각 그대로 late_root로 멈춘다', async () => {
  const w = world();
  // 계산에 4초가 걸렸다(2026-11-27의 3.9초와 같은 모양)
  const slow = w.leader({ roots: new GatedRoots(() => w.storeClock.advance(4_000)) });
  expect(await slow.run({ eventId: E, group: 'lobby' })).toMatchObject({ status: 'BEACON_STOPPED', reason: 'late_root' });
  expect((await w.store.earlyRootOf(E, 'lobby'))?.atMs).toBe(FIX + 5_000);
  await w.expectNothingPublished();
  // 늦은 공시도 알린다: 어디서 늦었는지 남는 것이 이 기록뿐이다(결정 5 '공시할 때마다')
  expect(w.disclosed).toHaveLength(1);
  expect(w.disclosed[0]).toMatchObject({ members: 3, sinceFixMs: 5_000, leadMs: -2_000 });
});

test('Q-T6 루트를 세는 동안 리더를 잃으면 공시하지 않는다', async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let reached!: () => void;
  const counting = new Promise<void>((r) => (reached = r));
  const w = world();
  const old = w.leader({ roots: new GatedRoots(() => (reached(), held)) });
  const running = old.run({ eventId: E, group: 'lobby' });
  // 계산을 부르지 않고 끝나면 여기서 바로 실패한다(시간 초과로 두지 않는다)
  await Promise.race([counting, running.then((r) => expect.fail(`계산기를 부르지 않고 ${JSON.stringify(r)}로 끝났다`))]);
  old.forget();
  release();
  expect(await running).toEqual({ status: 'ABANDONED' });
  expect(await w.store.earlyRootOf(E, 'lobby')).toBeNull();
  expect(w.disclosed).toEqual([]);
  await w.expectNothingPublished();
  // 새 리더가 같은 목록으로 같은 루트를 내고 게시한다
  expect(await w.leader().run({ eventId: E, group: 'lobby' })).toMatchObject({ status: 'PUBLISHED', count: 3, merkleRoot: rootHexOf(w.members) });
});

test('Q-T6 공시 전 실패만 RootNotDisclosedError다', async () => {
  // 공시됐다고 확인하기 전: 맨 앞의 읽기 넷 → 복제 확인 → 참가자 읽기 → 계산 → 공시의 실패를 모두 감싸고 원래 오류를 cause로 준다
  for (const at of ['published', 'closed', 'scheduleOf', 'earlyRootOf', 'confirmReplicated', 'memberBytes', 'markRoot'] as const) {
    const w = world();
    const cause = new Error(`${at} 실패`);
    w.store.fail.set(at, cause);
    const err = await failureOf(w.publish.run({ eventId: E, group: 'lobby' }));
    expect(err, at).toBeInstanceOf(RootNotDisclosedError);
    expect((err as Error).cause, at).toBe(cause);
    // 풀리면 같은 리더가 이어서 게시한다
    w.store.fail.clear();
    expect(await w.store.earlyRootOf(E, 'lobby'), at).toBeNull();
    expect(await w.publish.run({ eventId: E, group: 'lobby' }), at).toMatchObject({ status: 'PUBLISHED' });
  }
  // 공시 기록 읽기와, 공시 전에 멈추려고 쓰다 난 실패도 같다
  const unread = world();
  const readErr = new Error('공시 기록 읽기 실패');
  unread.records.fail.set('read', readErr);
  const unreadErr = await failureOf(unread.publish.run({ eventId: E, group: 'lobby' }));
  expect(unreadErr).toBeInstanceOf(RootNotDisclosedError);
  expect((unreadErr as Error).cause).toBe(readErr);
  const unstopped = world({ round: ROUND + 1 });
  const stopErr = new Error('멈춤 쓰기 실패');
  unstopped.records.fail.set('stop', stopErr);
  const unstoppedErr = await failureOf(unstopped.publish.run({ eventId: E, group: 'lobby' }));
  expect(unstoppedErr).toBeInstanceOf(RootNotDisclosedError);
  expect((unstoppedErr as Error).cause).toBe(stopErr);

  const broken = world();
  const cause = new Error('계산 실패');
  const err = await failureOf(broken.leader({ roots: new GatedRoots(() => Promise.reject(cause)) }).run({ eventId: E, group: 'lobby' }));
  expect(err).toBeInstanceOf(RootNotDisclosedError);
  expect((err as Error).cause).toBe(cause);

  // 공시 뒤: 시드·사람별 결과·결과 파일의 실패는 원래 오류 그대로다(0.2초마다 객체 저장소를 두드리지 않게)
  const kms = new Error('KMS 실패');
  const noSeed = world({ seeds: { seed: async () => Promise.reject(kms) } });
  expect(await failureOf(noSeed.publish.run({ eventId: E, group: 'lobby' }))).toBe(kms);
  expect(await noSeed.store.earlyRootOf(E, 'lobby')).not.toBeNull();
  const s3 = new Error('S3 503');
  const noFile = world({ files: { write: async () => Promise.reject(s3) } });
  expect(await failureOf(noFile.publish.run({ eventId: E, group: 'lobby' }))).toBe(s3);
  const results = world();
  const down = new Error('결과 쓰기 실패');
  results.store.fail.set('writeResults', down);
  expect(await failureOf(results.publish.run({ eventId: E, group: 'lobby' }))).toBe(down);

  // 이미 공시한 루트를 새 리더가 다시 읽다 실패한 것도 공시 뒤의 실패다
  const again = world({ beaconReady: false });
  expect(await again.publish.run({ eventId: E, group: 'lobby' })).toEqual({ status: 'WAITING_BEACON' });
  again.state.beaconReady = true;
  const reread = new Error('다시 읽기 실패');
  again.store.fail.set('memberBytes', reread);
  expect(await failureOf(again.leader().run({ eventId: E, group: 'lobby' }))).toBe(reread);

  // 참가자 0명은 공시할 루트가 없다. 빈 게시의 실패는 원래 오류다
  const empty = world({ members: [], files: { write: async () => Promise.reject(s3) } });
  expect(await failureOf(empty.publish.run({ eventId: E, group: 'lobby' }))).toBe(s3);
});

test('Q-T6 다시 쓰기의 실패는 원래 오류다', async () => {
  const w = world();
  await w.publish.run({ eventId: E, group: 'lobby' });
  w.store.repairForTest(E, 'lobby', 123);
  // 게시 표시를 본 뒤의 모든 실패(바로 다음 읽기인 closed부터)가 공시 뒤의 실패다
  for (const at of ['closed', 'scheduleOf', 'confirmReplicated', 'memberBytes'] as const) {
    const cause = new Error(`${at} 실패`);
    w.store.fail.set(at, cause);
    expect(await failureOf(w.leader().run({ eventId: E, group: 'lobby' })), at).toBe(cause);
    w.store.fail.clear();
  }
  // 다시 쓰기도 같은 루트를 센다(다르면 BatchMembersChanged로 던진다)
  expect(await w.leader().run({ eventId: E, group: 'lobby' })).toEqual({ status: 'REPAIRED', count: 3 });
});

test('Q-T6 겹쳐 온 참가자는 한 번만 세고 닫힌 크기보다 많으면 던진다', async () => {
  const [a, b, c] = ['a', 'b', 'c'].map(hash) as [string, string, string];
  const dup = world({ members: [a, b], size: 2 });
  dup.store.reader = async () => ({ packed: pack([b, a, b]), size: 2 });
  expect(await dup.publish.run({ eventId: E, group: 'lobby' })).toMatchObject({ status: 'PUBLISHED', count: 2, merkleRoot: rootHexOf([a, b]) });
  expect(dup.store.removedOf(E)).toEqual([]);
  expect(dup.disclosed[0]!.members).toBe(2);

  const many = world({ members: [a, b, c], size: 2 });
  const err = await failureOf(many.publish.run({ eventId: E, group: 'lobby' }));
  expect(err).toBeInstanceOf(RootNotDisclosedError);
  expect(String((err as Error).cause)).toContain('닫힌 크기(2)');
  expect(await many.store.earlyRootOf(E, 'lobby')).toBeNull();
  await many.expectNothingPublished();
});

test('Q-T6 공시하면 저장소 시각으로 걸린 시간과 남은 시간을 알린다', async () => {
  // 파드 시계가 저장소 시계보다 700ms 빠르다. 시간은 저장소 시각으로, 단계별 시간은 단조 시계로 잰다
  for (const group of ['lobby', 1] as const) {
    const w = world({ group, storeNow: FIX + 1_200, podNow: FIX + 1_900, beaconReady: false });
    w.store.onRead = () => w.pod.advance(30);
    const p = w.leader({ roots: new GatedRoots(() => w.pod.advance(50)) });
    expect(await p.run({ eventId: E, group })).toEqual({ status: 'WAITING_BEACON' });
    // 로비는 오픈, 묶음은 구간 끝이 목록 고정이다. 어느 쪽이든 고정은 FIX이고 라운드는 FIX + 3,000이다
    const want = { eventId: E, group, members: 3, sinceFixMs: 1_200, leadMs: 1_800, readMs: 30, sortMs: 0, rootMs: 50, threads: 0 };
    expect(w.disclosed, String(group)).toEqual([want]);
    // 비콘을 기다리며 다시 불러도, 게시가 끝나도, 새 리더가 이어받아도 한 번뿐이다
    await p.run({ eventId: E, group });
    w.state.beaconReady = true;
    expect(await w.leader().run({ eventId: E, group })).toMatchObject({ status: 'PUBLISHED' });
    expect(w.disclosed, String(group)).toHaveLength(1);
  }
});

test('Q-T6 공시의 답을 모두 잃었으면 다음에 공시를 확인한 때 한 번 알리고 시간은 처음 공시의 것이다', async () => {
  const lost = new RedisDeadlineError(500);
  for (const group of ['lobby', 1] as const) {
    // 파드 시계가 저장소 시계보다 700ms 빠르다
    const w = world({ group, storeNow: FIX + 1_200, podNow: FIX + 1_900, beaconReady: false });
    w.store.onRead = () => w.pod.advance(30);
    const p = w.leader({ roots: { root: async (sorted) => (w.pod.advance(50), { ...(await new GatedRoots().root(sorted)), fallback: 'timeout' }) } });
    w.store.rootAnswer = lost;
    const err = await failureOf(p.run({ eventId: E, group }));
    expect(err, String(group)).toBeInstanceOf(RootNotDisclosedError);
    expect((err as Error).cause).toBe(lost);
    expect((await w.store.earlyRootOf(E, group))?.atMs, '공시는 쓰였다').toBe(FIX + 1_200);
    // 아직 공시됐는지 모른다
    expect(w.disclosed, String(group)).toEqual([]);
    w.store.rootAnswer = null;

    // 0.2초 뒤의 부르기가 확인도 하지 못하면 그다음으로 미룬다
    for (const c of [w.storeClock, w.pod]) c.advance(200);
    w.store.fail.set('earlyRootOf', lost);
    expect(await failureOf(p.run({ eventId: E, group })), String(group)).toBeInstanceOf(RootNotDisclosedError);
    expect(w.disclosed, String(group)).toEqual([]);
    w.store.fail.clear();

    // 확인한 때(고정 + 1,600ms)가 아니라 공시한 때(고정 + 1,200ms)로 센다. 단계별 시간은 그 루트를 센 부르기의 것이다
    for (const c of [w.storeClock, w.pod]) c.advance(200);
    expect(await p.run({ eventId: E, group })).toEqual({ status: 'WAITING_BEACON' });
    const want = { eventId: E, group, members: 3, sinceFixMs: 1_200, leadMs: 1_800, readMs: 30, sortMs: 0, rootMs: 50, threads: 0, fallback: 'timeout' };
    expect(w.disclosed, String(group)).toHaveLength(1);
    expect(w.disclosed[0], String(group)).toMatchObject(want);

    // 비콘을 기다리며 다시 불러도, 게시가 끝나도 한 번뿐이다
    await p.run({ eventId: E, group });
    w.state.beaconReady = true;
    expect(await p.run({ eventId: E, group })).toMatchObject({ status: 'PUBLISHED', merkleRoot: rootHexOf(w.members) });
    expect(w.disclosed, String(group)).toHaveLength(1);
  }
});

test('Q-T6 답을 잃은 공시가 라운드보다 늦었어도 알린다', async () => {
  // 가장 느린 실행이 기록에서 빠지면 지표가 좋은 쪽으로 치우친다(결정 5 '공시할 때마다')
  const w = world();
  const slow = w.leader({ roots: new GatedRoots(() => w.storeClock.advance(4_000)) });
  w.store.rootAnswer = new RedisDeadlineError(500);
  expect(await failureOf(slow.run({ eventId: E, group: 'lobby' }))).toBeInstanceOf(RootNotDisclosedError);
  w.store.rootAnswer = null;
  expect(await slow.run({ eventId: E, group: 'lobby' })).toEqual({ status: 'BEACON_STOPPED', reason: 'late_root', first: true });
  expect(w.disclosed).toHaveLength(1);
  expect(w.disclosed[0]).toMatchObject({ members: 3, sinceFixMs: 5_000, leadMs: -2_000 });
  expect(await slow.run({ eventId: E, group: 'lobby' })).toMatchObject({ status: 'BEACON_STOPPED', reason: 'late_root', first: false });
  expect(w.disclosed).toHaveLength(1);
});

test('Q-T6 쓰이지 않은 공시는 알리지 않고, 다시 공시한 것만 한 번 알린다', async () => {
  const w = world({ beaconReady: false });
  // 첫 부르기는 읽기에 400ms, 둘째는 30ms가 걸렸다. 첫 공시는 서버에 닿지 않았다
  const readTimes = [400, 30];
  w.store.onRead = () => w.pod.advance(readTimes.shift()!);
  w.store.fail.set('markRoot', new RedisDeadlineError(500));
  expect(await failureOf(w.publish.run({ eventId: E, group: 'lobby' }))).toBeInstanceOf(RootNotDisclosedError);
  w.store.fail.clear();
  w.storeClock.advance(200);
  expect(await w.publish.run({ eventId: E, group: 'lobby' })).toEqual({ status: 'WAITING_BEACON' });
  expect(w.disclosed).toHaveLength(1);
  expect(w.disclosed[0]).toMatchObject({ sinceFixMs: 1_200, leadMs: 1_800, readMs: 30 });
  // 앞의 실패가 남긴 기록으로 또 알리지 않는다
  expect(await w.publish.run({ eventId: E, group: 'lobby' })).toEqual({ status: 'WAITING_BEACON' });
  expect(w.disclosed).toHaveLength(1);
});

test('Q-T6 답을 잃은 공시는 회차마다 따로 기억하고, 자기가 세지 않은 공시는 알리지 않는다', async () => {
  const OTHER = 'evt-other';
  const w = world({ beaconReady: false });
  const four = ['p', 'q', 'r', 's'].map(hash);
  w.store.setForTest(OTHER, { startsAtMs: START, opensAtMs: FIX, members: four, closed: { first: 1, size: 4, gen: 4 }, group: 'lobby' });
  w.records.setForTest(OTHER, 'lobby', { commit: '00'.repeat(32), round: ROUND, sealed: 'x', atMs: FIX - 600_000 });
  w.store.rootAnswer = new RedisDeadlineError(500);
  for (const eventId of [E, OTHER]) {
    expect(await failureOf(w.publish.run({ eventId, group: 'lobby' })), eventId).toBeInstanceOf(RootNotDisclosedError);
    w.storeClock.advance(300);
  }
  w.store.rootAnswer = null;
  // 이어받은 리더는 걸린 시간을 모른다. 지어낸 값으로 알리지 않는다
  expect(await w.leader().run({ eventId: E, group: 'lobby' })).toEqual({ status: 'WAITING_BEACON' });
  expect(w.disclosed).toEqual([]);

  for (const eventId of [E, OTHER]) expect(await w.publish.run({ eventId, group: 'lobby' }), eventId).toEqual({ status: 'WAITING_BEACON' });
  expect(w.disclosed.map((d) => [d.eventId, d.members, d.sinceFixMs])).toEqual([
    [E, 3, 1_000],
    [OTHER, 4, 1_300],
  ]);

  // 답을 잃은 사이 다른 루트가 먼저 공시돼 있었으면 이 리더의 공시가 아니다
  const beaten = world();
  const answer = new RedisDeadlineError(500);
  const roots = new GatedRoots(async () => {
    await beaten.store.markRoot(E, 'lobby', rootHexOf(four));
    beaten.store.rootAnswer = answer;
  });
  const late = beaten.leader({ roots });
  expect(((await failureOf(late.run({ eventId: E, group: 'lobby' }))) as Error).cause).toBe(answer);
  beaten.store.rootAnswer = null;
  expect(await late.run({ eventId: E, group: 'lobby' })).toEqual({ status: 'BEACON_STOPPED', reason: 'members_changed', first: true });
  expect(beaten.disclosed).toEqual([]);
});

test('Q-T6 결과 파일만 다시 쓰다 실패한 것도 공시 뒤의 실패다', async () => {
  // 객체 저장소가 멈춘 동안 0.2초마다 4,096개 파일을 다시 쓰지 않는다(공시 전 실패만 0.2초다, ADR-0459 결정 4)
  const s3 = new Error('S3 503');
  let writes = 0;
  const w = world({ files: { write: async () => ((writes += 1), Promise.reject(s3)) } });
  for (const nth of [1, 2, 3]) {
    expect(await failureOf(w.publish.run({ eventId: E, group: 'lobby' })), `${nth}번째`).toBe(s3);
    expect(writes).toBe(nth);
  }
  // 둘째부터는 정말로 파일만 다시 쓴 부르기다
  expect(w.store.writeCallsForTest()).toBe(1);
  expect(w.store.membersCallsForTest()).toBe(1);
});

test('Q-T6 순번을 정하는 동안 리더를 잃으면 비콘도 결과도 쓰지 않는다', async () => {
  const orders: OrderMaker = {
    ...inlineOrder,
    order: async (count, key) => {
      w.publish.forget();
      return inlineOrder.order(count, key);
    },
  };
  const w = world({ orders });
  expect(await w.publish.run({ eventId: E, group: 'lobby' })).toEqual({ status: 'ABANDONED' });
  await w.expectNothingPublished();
});

test('Q-T6 작업 스레드가 실패한 까닭을 공시와 함께 알린다', { timeout: 120_000 }, async () => {
  // 스레드는 4,096명부터 띄운다
  const members = Array.from({ length: 4_096 }, (_, i) => hash(`why-${i}`));
  const threadUrl = new URL('data:text/javascript,throw new Error("thread-boom")');
  const w = world({ members, roots: new ThreadRootCalculator({ threadUrl, timeoutMs: 100_000 }), beaconReady: false });
  expect(await w.publish.run({ eventId: E, group: 'lobby' })).toEqual({ status: 'WAITING_BEACON' });
  expect((await w.store.earlyRootOf(E, 'lobby'))?.root).toBe(rootHexOf(members));
  expect(w.disclosed).toHaveLength(1);
  expect(w.disclosed[0]).toMatchObject({ threads: 0, fallback: 'exit' });
  // 칸의 이름은 정하지 않는다. 처음 난 오류의 글이 들어 있으면 된다
  expect(inspect(w.disclosed[0])).toContain('thread-boom');
});

test('Q-T6 계산기가 주 스레드로 돌아간 까닭을 함께 알린다', async () => {
  const back: RootCalculator = {
    root: async (sorted) => ({ ...(await new GatedRoots().root(sorted)), threads: 0, fallback: 'timeout' }),
  };
  const w = world({ roots: back });
  await w.publish.run({ eventId: E, group: 'lobby' });
  expect(w.disclosed).toHaveLength(1);
  expect(w.disclosed[0]).toMatchObject({ threads: 0, fallback: 'timeout' });
});

test('Q-T6 세는 동안 다른 리더가 다른 루트를 먼저 공시했으면 members_changed로 멈춘다', async () => {
  // 공시한 지문과 다른 명단으로 섞으면 안 된다. markRoot는 먼저 쓴 값을 돌려준다
  const other = rootHexOf(['x', 'y', 'z'].map(hash));
  const w = world();
  const p = w.leader({ roots: new GatedRoots(async () => void (await w.store.markRoot(E, 'lobby', other))) });
  expect(await p.run({ eventId: E, group: 'lobby' })).toEqual({ status: 'BEACON_STOPPED', reason: 'members_changed', first: true });
  expect((await w.store.earlyRootOf(E, 'lobby'))?.root).toBe(other);
  await w.expectNothingPublished();
});

test('Q-T6 두 리더가 함께 세면 늦은 쪽도 먼저 쓴 공시 시각으로 판정하고 결과는 하나다', async () => {
  const w = world();
  const gate = () => {
    let open!: () => void;
    let arrived!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    const reached = new Promise<void>((r) => (arrived = r));
    return { open, reached, roots: new GatedRoots(() => (arrived(), opened)) };
  };
  const [first, second] = [gate(), gate()];
  const runs = [first, second].map((g) => w.leader({ roots: g.roots }).run({ eventId: E, group: 'lobby' }));
  // 둘 다 공시된 루트가 없는 것을 보고 세고 있다(세지 않고 끝나면 여기서 실패한다)
  await Promise.race([Promise.all([first.reached, second.reached]), Promise.race(runs).then((r) => expect.fail(`세지 않고 ${JSON.stringify(r)}로 끝났다`))]);

  first.open();
  expect(await runs[0]).toMatchObject({ status: 'PUBLISHED', merkleRoot: rootHexOf(w.members) });
  const results = w.members.map((h) => w.store.resultOf(h, 'lobby'));
  const publishedAt = w.store.publishedForTest(E, 'lobby');
  const written = w.files.written(E, 'lobby');

  // 라운드를 500ms 넘긴 뒤에 둘째가 공시를 부른다. 저장소는 첫 리더의 시각(라운드 전)을 돌려준다
  w.storeClock.advance(2_500);
  w.pod.advance(2_500);
  second.open();
  expect(await runs[1]).toMatchObject({ status: 'PUBLISHED', merkleRoot: rootHexOf(w.members) });
  expect(await w.store.earlyRootOf(E, 'lobby')).toEqual({ root: rootHexOf(w.members), atMs: FIX + 1_000 });
  expect((await w.records.read(E, 'lobby'))?.stopped).toBeUndefined();
  expect(w.members.map((h) => w.store.resultOf(h, 'lobby'))).toEqual(results);
  expect(w.store.publishedForTest(E, 'lobby')).toBe(publishedAt);
  expect(w.files.written(E, 'lobby')).toEqual(written);
});

/** 장애 전환 앞뒤의 두 노드를 흉내 낸 Redis: 이어 읽기 Lua의 답을 정해진 차례로 준다. 부른 커서를 적는다 */
function nodes(answers: readonly (unknown[] | Error)[]): { store: RedisBatchStore; cursors: string[] } {
  const left = [...answers];
  const cursors: string[] = [];
  const redis: HotRedis = {
    evalScript: async (_script, _keys, args) => {
      cursors.push(args[0]!);
      const next = left.shift();
      if (next === undefined) throw new Error(`정하지 않은 읽기: 커서 ${args[0]}`);
      if (next instanceof Error) throw next;
      return next;
    },
    command: async () => null,
    sendCommand: async () => null,
    close: async () => {},
  };
  return { store: new RedisBatchStore(redis), cursors };
}
const page = (next: string, hashes: string[], size: number): unknown[] => [next, hashes.length, hashes.join(''), size];
const FIVE = ['a', 'b', 'c', 'd', 'e'].map(hash) as [string, string, string, string, string];
/** 커서 17에서 노드가 바뀌어 같은 커서가 다른 표의 자리를 가리킨다: c·d가 빠진다 */
const shortRead = (): (unknown[] | Error)[] => [page('17', [FIVE[0], FIVE[1]], 5), new RedisDeadlineError(500), page('0', [FIVE[4]], 5)];
const fullRead = (): unknown[][] => [page('17', [FIVE[0], FIVE[1], FIVE[2]], 5), page('0', [FIVE[3], FIVE[4], FIVE[2]], 5)];

test('Q-T6 장애 전환으로 덜 읽은 목록은 공시하지 않고 처음부터 다시 읽는다', async () => {
  const w = world({ members: [...FIVE] });
  // 둘째 읽기는 c가 두 번 와 여섯 개지만 서로 다른 수가 크기(5)와 같다
  const n = nodes([...shortRead(), ...fullRead()]);
  w.store.reader = (e, g) => n.store.memberBytes(e, g);
  const err = await failureOf(w.publish.run({ eventId: E, group: 'lobby' }));
  expect(err).toBeInstanceOf(RootNotDisclosedError);
  // 운영자가 얼마나 빠졌는지 보게 읽은 수와 집합 크기를 적는다
  expect(String((err as Error).cause)).toMatch(/3[\s\S]*5|5[\s\S]*3/);
  expect(n.cursors).toEqual(['0', '17', '17']);
  expect(await w.store.earlyRootOf(E, 'lobby')).toBeNull();
  expect(w.disclosed).toEqual([]);
  expect((await w.records.read(E, 'lobby'))?.stopped).toBeUndefined();
  await w.expectNothingPublished();

  expect(await w.publish.run({ eventId: E, group: 'lobby' })).toMatchObject({ status: 'PUBLISHED', count: 5, merkleRoot: rootHexOf(FIVE) });
  expect(n.cursors.slice(3)).toEqual(['0', '17']);
  expect(w.store.removedOf(E)).toEqual([]);
});

test('Q-T6 새 리더와 다시 쓰기도 덜 읽은 목록을 쓰지 않는다', async () => {
  for (const at of ['새 리더', '다시 쓰기'] as const) {
    const w = world({ members: [...FIVE], beaconReady: at === '다시 쓰기' });
    await w.publish.run({ eventId: E, group: 'lobby' });
    w.state.beaconReady = true;
    if (at === '다시 쓰기') w.store.repairForTest(E, 'lobby', 123);
    const before = FIVE.map((h) => w.store.resultOf(h, 'lobby'));
    const n = nodes([...shortRead(), ...fullRead()]);
    w.store.reader = (e, g) => n.store.memberBytes(e, g);
    const next = w.leader();
    // 루트를 견주기 전에 던진다. 견준 뒤면 members_changed로 영영 멈추거나(새 리더) BatchMembersChanged로 그 구간을 포기한다(다시 쓰기)
    const err = await failureOf(next.run({ eventId: E, group: 'lobby' }));
    expect(err, at).not.toBeInstanceOf(RootNotDisclosedError);
    expect((err as Error).name, at).not.toBe('BatchMembersChanged');
    expect(String(err), at).toMatch(/3[\s\S]*5|5[\s\S]*3/);
    expect((await w.records.read(E, 'lobby'))?.stopped, at).toBeUndefined();
    expect(FIVE.map((h) => w.store.resultOf(h, 'lobby')), at).toEqual(before);
    // 다음 온전한 읽기로 이어 간다
    const done = await next.run({ eventId: E, group: 'lobby' });
    expect(done, at).toMatchObject(at === '새 리더' ? { status: 'PUBLISHED', count: 5, merkleRoot: rootHexOf(FIVE) } : { status: 'REPAIRED', count: 5 });
    expect(w.store.removedOf(E), at).toEqual([]);
  }
});

test('Q-T6 크기까지 줄어든 장애 전환은 복제 확인이 게시를 막는다', async () => {
  const three = FIVE.slice(0, 3);
  // 새 노드가 목록의 끝과 닫힘 표시를 받지 못했다. 읽은 수와 크기가 똑같이 3이라 맞춰 보기로는 모른다
  for (const [name, markerNow] of [['표시를 잃음', 'lost'], ['다시 닫음', { first: 11, size: 5, gen: 5 }]] as const) {
    const w = world({ members: three, size: 5, onBeacon: () => void (w.store.markerNow = markerNow) });
    expect(await w.publish.run({ eventId: E, group: 'lobby' }), name).toEqual({ status: 'WAITING_REPLICA' });
    for (const h of three) expect(w.store.resultOf(h, 'lobby'), name).toBeNull();
    expect(w.files.writesOf(E), name).toBe(0);
    expect(w.store.publishedForTest(E, 'lobby'), name).toBeNull();
    expect(w.store.removedOf(E), name).toEqual([]);
  }
  // 표시가 그대로면 SADD 하나를 잃은 회차다: 닫힌 크기 4, 집합 3. 지금처럼 게시하고 남는 번호를 빠진 번호로 돌린다
  const lostOne = world({ members: three, size: 4 });
  expect(await lostOne.publish.run({ eventId: E, group: 'lobby' })).toMatchObject({ status: 'PUBLISHED', count: 3, merkleRoot: rootHexOf(three) });
  expect(lostOne.store.removedOf(E)).toEqual([14]);
});
