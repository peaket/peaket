// 머클 루트를 작업 스레드로 나눠 세는 계산기(ADR-0459 결정 3, docs/features/queue-admission.md §2 '루트를 공시할 시간').
// 스레드는 진짜로 띄운다. 감싼 Worker는 몇 개를 어떤 값으로 띄웠고 끝났는지만 본다(계산은 그대로다).
// 4,096명 이상이면 16,384명씩 잘라 최대 4개 스레드가 세고, 스레드가 실패하거나 5초를 넘기면 주 스레드가 처음부터 센다.
import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
import { BroadcastChannel, type Worker, type WorkerOptions } from 'node:worker_threads';
import { merkleRoot } from '@peaket/shuffle';
import { afterEach, expect, test, vi } from 'vitest';
import { ThreadRootCalculator } from '../src/modules/batch/index.js';

const spawned = vi.hoisted(() => [] as { worker: Worker; options: WorkerOptions | undefined }[]);
/** 스레드들이 보낸 답을 온 차례대로 적는다(계산기가 받기 바로 앞) */
const replies = vi.hoisted(() => ({ seen: [] as unknown[], onReply: undefined as (() => void) | undefined }));
/** 이 서버에서 쓸 수 있는 코어 수. 실행하는 PC와 CI 서버의 코어 수에 기대지 않게 정해 둔다 */
const cores = vi.hoisted(() => ({ n: 16 }));
vi.mock(import('node:os'), async (importOriginal) => {
  const real = await importOriginal();
  const availableParallelism = (): number => cores.n;
  return { ...real, availableParallelism, default: { ...real.default, availableParallelism } };
});
vi.mock(import('node:worker_threads'), async (importOriginal) => {
  const real = await importOriginal();
  class SeenWorker extends real.Worker {
    constructor(filename: string | URL, options?: WorkerOptions) {
      super(filename, options);
      spawned.push({ worker: this, options });
      this.on('message', (m) => {
        replies.seen.push(m);
        replies.onReply?.();
      });
    }
  }
  return { ...real, Worker: SeenWorker, default: { ...real.default, Worker: SeenWorker } };
});

/** 바쁜 PC에서 스레드가 늦게 떠도 '맞게 센다'는 시험이 시간 초과 길로 새지 않게 넉넉히 준다 */
const PATIENT_MS = 120_000;
const SLOW = { timeout: 180_000 };
const fixture = (name: string): URL => new URL(`./fixtures/${name}`, import.meta.url);

/** 정렬한 sha256('member-{i}') n개를 이어 붙인 값 */
function sortedMembers(n: number): { packed: Uint8Array; leaves: Buffer[] } {
  const leaves = Array.from({ length: n }, (_, i) => createHash('sha256').update(`member-${i}`).digest()).sort(Buffer.compare);
  const packed = new Uint8Array(new SharedArrayBuffer(n * 32));
  leaves.forEach((l, i) => packed.set(l, i * 32));
  return { packed, leaves };
}
const rootOf = (leaves: Buffer[]): string => merkleRoot(leaves).toString('hex');
/** 띄운 스레드가 모두 끝날 때까지 기다린다(끝난 스레드의 threadId는 -1이다) */
const allEnded = () => vi.waitFor(() => expect(spawned.map((s) => s.worker.threadId)).toEqual(spawned.map(() => -1)), { timeout: 60_000, interval: 10 });

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(spawned.map((s) => s.worker.terminate()));
  spawned.length = 0;
  replies.seen.length = 0;
  replies.onReply = undefined;
  cores.n = 16;
});

/** reference/shuffle.py의 mth()로 센 루트(packages/shuffle/test/packed.test.ts와 같은 목록) */
const REFERENCE_ROOTS: Record<number, string> = {
  4_095: '4e35ac9343ad45429f0951a2a589b9edfd18c6dd46c520dd1898cc2b03a69c78',
  4_096: 'd0af1452b2be59c2fb65cb2e692ea2c9c3b006bbd8479aa73cd65bc47cf5ddff',
  16_384: '007c816d82602565c761cbaffa9baddea9b196674178cbb81ae5626b957b1c90',
  16_385: 'ff0635c62abac242a1462b2daed9bb76253f2530e6d9613ab905e6faea879133',
  40_000: 'd3678aa7e98b794eff5886d8ef19eae47accf4a61612bda3587d2a624518a5af',
  81_920: '9361ac7053aad5d301a98fa4b9ca67edca8bce678195fd4429a4690ab230d5ca',
};

test('Q-T6 작업 스레드로 나눠 센 루트는 한 번에 센 루트와 같다', SLOW, async () => {
  // [인원, 스레드 수]. 코어가 넉넉할 때(16개): 4,096명 미만은 스레드를 띄우지 않고, 조각(16,384명)마다 하나, 다섯 조각이어도 최대 4개다
  for (const [n, threads] of [[4_095, 0], [4_096, 1], [16_384, 1], [16_385, 2], [40_000, 3], [81_920, 4]] as const) {
    spawned.length = 0;
    const { packed, leaves } = sortedMembers(n);
    const before = Buffer.from(packed).toString('base64');
    const got = await new ThreadRootCalculator({ timeoutMs: PATIENT_MS }).root(packed);
    expect(got.root.toString('hex'), `${n}명`).toBe(REFERENCE_ROOTS[n]);
    expect(got.root.toString('hex'), `${n}명`).toBe(rootOf(leaves));
    expect(got.fallback, `${n}명`).toBeUndefined();
    expect(got.threads, `${n}명의 스레드 수`).toBe(threads);
    expect(spawned, `${n}명이 띄운 스레드`).toHaveLength(got.threads);
    expect(Buffer.from(packed).toString('base64') === before, `${n}명: 입력을 바꾸지 않는다`).toBe(true);
    // 스레드에 환경 값과 실행 인자(추적 초기화)를 넘기지 않는다
    for (const s of spawned) expect(s.options).toMatchObject({ env: {}, execArgv: [] });
    await allEnded();
  }
});

test('Q-T6 스레드는 주 스레드 몫으로 코어 하나를 남기고 적어도 하나다', SLOW, async () => {
  const { packed } = sortedMembers(81_920);
  for (const [available, threads] of [[1, 1], [2, 1], [3, 2], [4, 3], [5, 4], [64, 4]] as const) {
    cores.n = available;
    spawned.length = 0;
    const got = await new ThreadRootCalculator({ timeoutMs: PATIENT_MS }).root(packed);
    expect([got.threads, spawned.length], `코어 ${available}개`).toEqual([threads, threads]);
    expect(got.root.toString('hex'), `코어 ${available}개`).toBe(REFERENCE_ROOTS[81_920]);
    await allEnded();
  }
});

/** 앞 40,000명 목록의 첫 조각(16,384명)의 루트(reference/shuffle.py의 mth()). fixtures/thread-first-piece-last.mjs도 같은 값을 쓴다 */
const FIRST_PIECE = '25c45a1d22ee2ec6dc1df0ad03794718d8e0764a07c4bf87dee9a1f44862691e';
/** 답 안의 32바이트 값(메시지 모양은 정하지 않는다) */
const digestsIn = (v: unknown): string[] =>
  v instanceof Uint8Array ? (v.byteLength === 32 ? [Buffer.from(v).toString('hex')] : []) : v && typeof v === 'object' ? Object.values(v).flatMap(digestsIn) : [];

test('Q-T6 첫 조각의 답이 가장 늦게 와도 루트는 조각 차례로 합친다', SLOW, async () => {
  // 시험용 스레드는 첫 조각의 답을 쥐고 알린 뒤(holding) 신호(release)를 받고서 보낸다. 신호는 쥐었고 다른 두 조각의 답이 모두 온 뒤에 낸다(시간에 기대지 않는다)
  const { packed } = sortedMembers(40_000);
  const signal = new BroadcastChannel('peaket-root-first-piece');
  let holding = false;
  const releaseWhenLast = () => {
    if (holding && replies.seen.flatMap(digestsIn).length === 2) signal.postMessage('release');
  };
  replies.onReply = releaseWhenLast;
  signal.onmessage = () => {
    holding = true;
    releaseWhenLast();
  };
  try {
    for (const maxThreads of [2, 4]) {
      replies.seen.length = 0;
      holding = false;
      const got = await new ThreadRootCalculator({ threadUrl: fixture('thread-first-piece-last.mjs'), maxThreads, timeoutMs: PATIENT_MS }).root(packed);
      const order = replies.seen.flatMap(digestsIn);
      expect(order, `스레드 ${maxThreads}개: 답 셋`).toHaveLength(3);
      expect(order[2], `스레드 ${maxThreads}개: 첫 조각이 마지막에 왔다`).toBe(FIRST_PIECE);
      expect(got.fallback, `스레드 ${maxThreads}개`).toBeUndefined();
      expect(got.root.toString('hex'), `스레드 ${maxThreads}개`).toBe(REFERENCE_ROOTS[40_000]);
      await allEnded();
    }
  } finally {
    signal.close();
  }
});

test('Q-T6 빈 목록과 한 명은 스레드 없이 센다', async () => {
  for (const n of [0, 1]) {
    const { packed, leaves } = sortedMembers(n);
    expect(await new ThreadRootCalculator().root(packed)).toEqual({ root: merkleRoot(leaves), threads: 0 });
  }
  expect(spawned).toHaveLength(0);
});

test('Q-T6 스레드가 죽거나 답하지 않거나 틀린 길이로 답하면 주 스레드가 세어 같은 루트를 낸다', SLOW, async () => {
  const { packed, leaves } = sortedMembers(40_000);
  const want = rootOf(leaves);
  // 스레드는 둘로 묶는다: 조각이 셋이라 한 스레드는 반드시 두 번째 조각을 센다(맞는 답과 틀린 답이 섞인다)
  const cases = [
    { name: '바로 끝남', threadUrl: fixture('thread-exits.mjs'), timeoutMs: PATIENT_MS, fallback: 'exit' },
    { name: '스레드 파일이 없음', threadUrl: fixture('no-such-thread.mjs'), timeoutMs: PATIENT_MS, fallback: 'exit' },
    { name: '한 조각만 세고 죽음', threadUrl: fixture('thread-second-reply-exits.mjs'), timeoutMs: PATIENT_MS, fallback: 'exit' },
    { name: '답 없음', threadUrl: fixture('thread-silent.mjs'), timeoutMs: 200, fallback: 'timeout' },
    { name: '31바이트 답', threadUrl: fixture('thread-short-reply.mjs'), timeoutMs: PATIENT_MS, fallback: 'reply' },
    { name: '한 조각만 31바이트 답', threadUrl: fixture('thread-second-reply-short.mjs'), timeoutMs: PATIENT_MS, fallback: 'reply' },
  ];
  for (const c of cases) {
    spawned.length = 0;
    const got = await new ThreadRootCalculator({ threadUrl: c.threadUrl, maxThreads: 2, timeoutMs: c.timeoutMs }).root(packed);
    expect(got.root.toString('hex'), c.name).toBe(want);
    expect(got.fallback, c.name).toBe(c.fallback);
    // 실제로 스레드를 띄워 본 사례다(띄우지 않고 주 스레드가 센 것이 아니다)
    expect(spawned.length, c.name).toBeGreaterThan(0);
    await allEnded();
  }
});

test('Q-T6 스레드가 실패하면 처음 난 오류의 글을 결과에 싣는다', SLOW, async () => {
  const { packed } = sortedMembers(40_000);
  const want = REFERENCE_ROOTS[40_000];
  const code = (js: string): URL => new URL(`data:text/javascript,${js}`);
  // 칸의 이름과 꼴은 정하지 않는다. 운영자가 로그에서 까닭을 읽을 수 있으면 된다
  const cases = [
    { name: '스레드가 던짐', threadUrl: code('throw new Error("heap-limit-like")'), why: /heap-limit-like/ },
    { name: '스레드 파일이 없음', threadUrl: fixture('no-such-thread.mjs'), why: /no-such-thread\.mjs/ },
    { name: '오류 없이 끝남', threadUrl: code('process.exit(43)'), why: /\b43\b/ },
    // Worker를 만드는 자리에서 바로 던진다
    { name: '띄우지 못함', threadUrl: new URL('https://example.invalid/thread.mjs'), why: /scheme/i },
  ];
  for (const c of cases) {
    const { root, ...rest } = await new ThreadRootCalculator({ threadUrl: c.threadUrl, maxThreads: 2, timeoutMs: PATIENT_MS }).root(packed);
    expect(root.toString('hex'), c.name).toBe(want);
    expect(rest, c.name).toMatchObject({ threads: 0, fallback: 'exit' });
    expect(inspect(rest), c.name).toMatch(c.why);
    await allEnded();
  }
});

test('Q-T6 스레드를 기다리는 한도의 처음 값은 5초다', SLOW, async () => {
  // 가짜 시계로 본다. 계산기는 전역 setTimeout으로 한도를 재야 한다
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { packed, leaves } = sortedMembers(4_096);
  let got: { root: Buffer; fallback?: string } | undefined;
  const done = new ThreadRootCalculator({ threadUrl: fixture('thread-silent.mjs') }).root(packed).then((r) => (got = r));
  const turn = () => new Promise<void>((r) => setImmediate(r));
  for (let i = 0; i < 1_000 && vi.getTimerCount() === 0; i++) await turn();
  expect(vi.getTimerCount(), '한도 타이머가 걸렸다').toBeGreaterThan(0);
  await vi.advanceTimersByTimeAsync(4_999);
  for (let i = 0; i < 20; i++) await turn();
  expect(got, '4,999ms에는 아직 기다린다').toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  await done;
  expect(got).toMatchObject({ fallback: 'timeout' });
  expect(got!.root.toString('hex')).toBe(rootOf(leaves));
  vi.useRealTimers();
  await allEnded();
});
