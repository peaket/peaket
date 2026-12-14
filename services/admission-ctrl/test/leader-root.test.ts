// 리더가 루트 공시를 서두르는 길(ADR-0459 결정 4·5, docs/features/queue-admission.md §2 '루트를 공시할 시간'·§5 '게시 호출'):
// 목록을 닫은 주기에 바로 게시를 부르고, 루트를 공시하기 전의 실패는 0.2초 뒤에 다시 한다(공시 뒤의 실패는 2초 그대로, ADR-0232 결정 12).
// 시간은 주입한 가짜 시계로만 흐른다.
import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';
import { createPlatformLogger, fakeClock, PlatformMetrics } from '@peaket/platform';
import { drandRoundAfter } from '@peaket/shuffle';
import { describe, expect, test } from 'vitest';
import { MemoryBatchStore, MemoryResultFiles, MemoryShuffleRecords } from '../src/modules/batch/adapters/memory-batch-store.js';
import { TestRandomness } from '../src/modules/batch/adapters/test-randomness.js';
import { PublishBatchResults, RootNotDisclosedError } from '../src/modules/batch/index.js';
import { AdmissionLeader } from '../src/modules/leader/application/admission-leader.js';
import { LeaderMetrics } from '../src/modules/leader/application/leader-metrics.js';
import type { CloseInput, CloseResult, EventPlan, LeaderStore, TickResult } from '../src/modules/leader/domain/ports.js';

const T0 = Date.UTC(2026, 10, 3, 3, 0, 0);
const DAY = 86_400_000;
const TICK: Extract<TickResult, { kind: 'OK' }> = { kind: 'OK', serving: 0, advanced: 0, slots: 0, soon: 0, inFlight: 0, waiting: 0, dropped: 0, lobbyMarked: 1, batchMarked: 1, batchPublished: 1, repair: 0, ratio: 1, saleState: 'ON_SALE' };

function world(o: { plan: Partial<EventPlan>; tick: Partial<Extract<TickResult, { kind: 'OK' }>>; close?: CloseResult; fail?: () => Promise<never>; run?: () => Promise<{ status: string }> }) {
  const clock = fakeClock({ now: T0 });
  const plan: EventPlan = { opensAtMs: T0, startsAtMs: T0 + 3 * DAY, lobbyShuffle: false, openBatch: false, ...o.plan };
  const closes: CloseInput[] = [];
  const state = { gen: 1 as number | undefined, close: o.close ?? ('OK' as CloseResult), tick: { ...TICK, ...o.tick }, fail: o.fail, onClose: () => undefined as void };
  const store: LeaderStore = {
    activeEvents: async () => ['e1'],
    schedule: async () => plan,
    control: async () => ({ paused: false }),
    platformControl: async () => ({ autoStopped: false }),
    bump: async () => 'OK',
    tick: async () => state.tick,
    close: async (i) => {
      closes.push(i);
      state.onClose();
      return state.close;
    },
    rb05: async () => ({ kind: 'DONE' }),
    confirmRb05: async () => 'CONFIRMED',
    closeArrivalSlots: async () => ({ kind: 'NONE', slots: 0, returned: 0 }),
  };
  const published: (string | number)[] = [];
  /** 게시를 부른 때(T0부터 밀리초) */
  const calledAt: number[] = [];
  const publisher = {
    run: async (i: { eventId: string; group?: 'lobby' | number }) => {
      published.push(i.group ?? 1);
      calledAt.push(clock.now() - T0);
      if (o.run) return o.run();
      if (state.fail) return state.fail();
      return { status: 'WAITING_BEACON' };
    },
  };
  const logged: string[] = [];
  const destination = new Writable({ write: (chunk, _enc, cb) => (logged.push(String(chunk)), cb()) });
  const logger = createPlatformLogger({ service: 'admission-ctrl', env: 'ci', version: 'test', clock, level: 'info', destination });
  const leader = new AdmissionLeader(store, publisher, { generation: () => state.gen }, clock, logger);
  return { clock, leader, published, calledAt, closes, state, logged };
}
/** 뒤에서 도는 게시의 마무리(다시 부를 시각 적기)까지 돌린다 */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

const hash = (s: string): string => createHash('sha256').update(s).digest('hex');

/** 진짜 게시가 낸 공시 전 실패(모양을 시험이 지어내지 않는다) */
async function undisclosed(cause: Error): Promise<Error> {
  class Down extends MemoryBatchStore {
    override async memberBytes(): Promise<{ packed: Uint8Array; size: number }> {
      throw cause;
    }
  }
  const clock = fakeClock({ now: T0 + 1_000 });
  const store = new Down(clock);
  store.setForTest('e1', { startsAtMs: T0 + 3 * DAY, opensAtMs: T0, members: [hash('a')], closed: { first: 1, size: 1, gen: 1 }, group: 'lobby' });
  const records = new MemoryShuffleRecords();
  records.setForTest('e1', 'lobby', { commit: '00'.repeat(32), round: drandRoundAfter(T0), sealed: 'x', atMs: 0 });
  const randomness = new TestRandomness(Buffer.alloc(32, 9));
  const err = await new PublishBatchResults(store, records, randomness, randomness, new MemoryResultFiles(), clock).run({ eventId: 'e1', group: 'lobby' }).then(
    (v) => expect.fail(`던져야 하는데 ${JSON.stringify(v)}로 끝났다`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(RootNotDisclosedError);
  return err as Error;
}

describe('닫은 주기의 게시', () => {
  test('Q-T6 목록을 닫은 주기에 바로 게시를 부른다', async () => {
    const lobby = { plan: { lobbyShuffle: true }, tick: { lobbyMarked: 0 as const, lobbyPublished: 0 as const } };
    for (const close of ['OK', 'NONE'] as const) {
      const w = world({ ...lobby, close });
      await w.leader.tick();
      expect(w.closes, close).toHaveLength(1);
      expect(w.published, `로비 ${close}: 같은 주기에 부른다`).toEqual(['lobby']);
    }
    for (const close of ['EARLY', 'RB05', 'FENCED'] as const) {
      const w = world({ ...lobby, close });
      await w.leader.tick();
      expect(w.closes, close).toHaveLength(1);
      expect(w.published, `로비 ${close}: 목록이 고정되지 않았다`).toEqual([]);
    }
  });

  test('Q-T6 묶음은 구간 끝에서 닫은 주기에 부르고 1밀리초 앞에서는 부르지 않는다', async () => {
    const batch = { plan: { openBatch: true, batchWindowMs: 2_000 }, tick: { batchMarked: 0 as const, batchPublished: 0 as const } };
    for (const close of ['OK', 'NONE'] as const) {
      const w = world({ ...batch, close });
      w.clock.advance(1_999);
      await w.leader.tick();
      expect(w.published, `${close} closeAtMs - 1`).toEqual([]);
      w.clock.advance(1);
      await w.leader.tick();
      expect(w.published, `${close} closeAtMs`).toEqual([1]);
    }
    for (const close of ['EARLY', 'RB05', 'FENCED'] as const) {
      const w = world({ ...batch, close });
      w.clock.advance(2_000);
      await w.leader.tick();
      expect(w.closes, close).toHaveLength(1);
      expect(w.published, close).toEqual([]);
    }
  });

  test('Q-T6 둘 다 켠 회차는 오픈에 로비만 부르고 묶음은 구간 끝에 부른다', async () => {
    const w = world({ plan: { lobbyShuffle: true, openBatch: true, batchWindowMs: 2_000 }, tick: { lobbyMarked: 0, lobbyPublished: 0, batchMarked: 0, batchPublished: 0 } });
    w.clock.advance(1_999);
    await w.leader.tick();
    expect(w.published).toEqual(['lobby']);
    await settle();
    // 로비는 게시까지 끝났고 묶음만 남았다. 묶음을 닫은 주기가 끝난 로비 게시를 다시 부르지 않는다(이번에 닫은 구간만 부른다)
    Object.assign(w.state.tick, { lobbyMarked: 1, lobbyPublished: 1 });
    w.published.length = 0;
    w.clock.advance(1);
    await w.leader.tick();
    expect(w.published).toEqual([1]);
  });
});

describe('닫은 주기의 게시도 같은 문을 지난다', () => {
  const lobby = { plan: { lobbyShuffle: true }, tick: { lobbyMarked: 0 as const, lobbyPublished: 0 as const } };

  test('Q-T6 닫은 주기에 부른 게시가 도는 동안 다음 주기가 같은 구간을 다시 부르지 않는다', async () => {
    const w = world({ ...lobby, run: () => new Promise(() => undefined) });
    await w.leader.tick();
    expect(w.published).toEqual(['lobby']);
    // 표시가 선 다음 주기(있던 길)도, 표시를 아직 못 본 주기(다시 닫기는 NONE)도 겹쳐 부르지 않는다
    for (const [lobbyMarked, close] of [[1, 'OK'], [0, 'NONE']] as const) {
      Object.assign(w.state.tick, { lobbyMarked });
      w.state.close = close;
      w.clock.advance(200);
      await w.leader.tick();
      expect(w.published, `표시 ${lobbyMarked}`).toEqual(['lobby']);
    }
  });

  test('Q-T6 닫는 사이에 리더를 잃으면 게시를 시작하지 않는다', async () => {
    for (const next of [undefined, 2]) {
      const w = world(lobby);
      w.state.onClose = () => void (w.state.gen = next);
      await w.leader.tick();
      expect(w.closes).toHaveLength(1);
      expect(w.published, `세대 ${next}`).toEqual([]);
    }
  });
});

describe('다시 부르는 간격', () => {
  test('Q-T6 공시 전 실패는 0.2초, 공시 뒤 실패는 2초 뒤에 다시 한다', async () => {
    const before = await undisclosed(new Error('참가자 읽기 마감'));
    const after = new Error('S3 503');
    for (const [name, err, waitMs, reason] of [
      ['공시 전', before, 200, '참가자 읽기 마감'],
      ['공시 뒤', after, 2_000, 'S3 503'],
    ] as const) {
      const w = world({ plan: { lobbyShuffle: true }, tick: { lobbyMarked: 1, lobbyPublished: 0 }, fail: () => Promise.reject(err) });
      await w.leader.tick();
      await settle();
      expect(w.published, name).toHaveLength(1);
      w.clock.advance(waitMs - 1);
      await w.leader.tick();
      await settle();
      expect(w.published, `${name} ${waitMs - 1}ms`).toHaveLength(1);
      w.clock.advance(1);
      await w.leader.tick();
      await settle();
      expect(w.published, `${name} ${waitMs}ms`).toHaveLength(2);
      // 로그에 감싼 오류의 글만이 아니라 원래 까닭이 남는다(10초에 한 번이라 한 줄이다)
      expect(w.logged.filter((l) => l.includes(reason)), name).toHaveLength(1);
    }
  });

  test('Q-T6 공시 전 실패 뒤에 공시 뒤 실패가 나면 2초로 바뀐다', async () => {
    const before = await undisclosed(new Error('참가자 읽기 마감'));
    const w = world({ plan: { lobbyShuffle: true }, tick: { lobbyMarked: 1, lobbyPublished: 0 }, fail: () => Promise.reject(before) });
    await w.leader.tick();
    await settle();
    w.state.fail = () => Promise.reject(new Error('S3 503'));
    w.clock.advance(200);
    await w.leader.tick();
    await settle();
    expect(w.published).toHaveLength(2);
    w.clock.advance(1_999);
    await w.leader.tick();
    await settle();
    expect(w.published).toHaveLength(2);
    w.clock.advance(1);
    await w.leader.tick();
    expect(w.published).toHaveLength(3);
  });
});

describe('0.2초로 서두르는 동안(목록 고정 뒤 6초)', () => {
  const lobby = { plan: { lobbyShuffle: true }, tick: { lobbyMarked: 1 as const, lobbyPublished: 0 as const } };
  // 구간이 5초라 목록 고정(구간 끝)이 오픈 5초 뒤다. 오픈을 기준으로 재는 구현이 갈린다
  const batch = { plan: { openBatch: true, batchWindowMs: 5_000 }, tick: { batchMarked: 1 as const, batchPublished: 0 as const } };
  const groups = [
    ['로비', lobby, 0],
    ['묶음', batch, 5_000],
  ] as const;

  test('Q-T6 공시 전 실패도 목록 고정 6초 뒤부터는 2초 간격이다', async () => {
    const err = await undisclosed(new Error('참가자 읽기 마감'));
    for (const [name, o, fixAt] of groups) {
      for (const [failAt, waitMs] of [[5_999, 200], [6_000, 2_000]] as const) {
        const w = world({ ...o, fail: () => Promise.reject(err) });
        w.clock.advance(fixAt + failAt);
        await w.leader.tick();
        await settle();
        expect(w.published, `${name} 고정 + ${failAt}`).toHaveLength(1);
        w.clock.advance(waitMs - 1);
        await w.leader.tick();
        await settle();
        expect(w.published, `${name} 고정 + ${failAt}의 실패 ${waitMs - 1}ms 뒤`).toHaveLength(1);
        w.clock.advance(1);
        await w.leader.tick();
        await settle();
        expect(w.published, `${name} 고정 + ${failAt}의 실패 ${waitMs}ms 뒤`).toHaveLength(2);
      }
      // 부른 때가 아니라 실패한 때로 잰다: 5,999ms에 불러 6,001ms에 실패했다
      const slow = world({ ...o, fail: () => (slow.clock.advance(2), Promise.reject(err)) });
      slow.clock.advance(fixAt + 5_999);
      await slow.leader.tick();
      await settle();
      slow.clock.advance(1_999);
      await slow.leader.tick();
      await settle();
      expect(slow.published, `${name} 6초를 넘겨 실패`).toHaveLength(1);
    }
  });

  test('Q-T6 늘 실패하는 구간은 6초 뒤에 0.2초마다 두드리지 않는다', async () => {
    const err = await undisclosed(new Error('모양이 틀린 해시'));
    for (const [name, o, fixAt] of groups) {
      const w = world({ ...o, fail: () => Promise.reject(err) });
      w.clock.advance(fixAt);
      for (let t = 0; t <= 20_000; t += 200) {
        await w.leader.tick();
        await settle();
        w.clock.advance(200);
      }
      const at = w.calledAt.map((ms) => ms - fixAt);
      // 6초까지 0.2초마다(0, 200, …, 6,000), 그 뒤 2초마다
      const want = [...Array.from({ length: 31 }, (_, i) => i * 200), ...Array.from({ length: 7 }, (_, i) => 8_000 + i * 2_000)];
      expect(at, name).toEqual(want);
    }
  });
});

test('Q-T6 공시까지 걸린 시간의 지표는 정한 구간을 쓰고 라벨이 없다', async () => {
  // docs/observability.md §5: 이름표 없는 히스토그램. 구간 끝은 계획 F-08-4-t1-2026-12-14 §3.5의 값이다(3은 가장 짧은 라운드 여유)
  const { registry } = new PlatformMetrics('admission-ctrl');
  new LeaderMetrics().register(registry);
  const text = await registry.metrics();
  const bounds = [...text.matchAll(/^queue_shuffle_root_disclose_seconds_bucket\{([^}]*)\} \S+$/gm)].map((m) => m[1]);
  expect(bounds).toEqual(['0.25', '0.5', '1', '1.5', '2', '2.5', '3', '4', '6', '10', '+Inf'].map((le) => `le="${le}"`));
});
