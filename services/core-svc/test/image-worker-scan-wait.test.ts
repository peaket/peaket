// LCH-150 T1 image-worker 검사 태그 대기 시험(계획 docs/review/plans/LCH-150-demo-2026-12-16.md 공개 인터페이스).
// 실제 시간·Docker·moto를 쓰지 않고 가짜 시계·가짜 태그 읽기로 PENDING 대기·시한·기본 0 동작을 본다.
// 보안 규칙(NO_THREATS_FOUND만 CLEAN, THREATS_FOUND는 바로 거절, 시한까지 없으면 PENDING)은 바꾸지 않는다.
// 시험 먼저: 구현 전에는 scan.ts에 awaitScanVerdict가 없어 실패한다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';

type Verdict = 'CLEAN' | 'THREATS_FOUND' | 'PENDING';
type AwaitScanVerdict = (o: {
  readTags: () => Promise<Record<string, string>>;
  waitMs: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}) => Promise<Verdict>;

const CLEAN = { GuardDutyMalwareScanStatus: 'NO_THREATS_FOUND' };
const THREATS = { GuardDutyMalwareScanStatus: 'THREATS_FOUND' };

let awaitScanVerdict: AwaitScanVerdict | undefined;
let startFailure: string | undefined;
const ready = (): AwaitScanVerdict => {
  if (startFailure) throw new Error(startFailure);
  if (!awaitScanVerdict) throw new Error('awaitScanVerdict가 없다');
  return awaitScanVerdict;
};

beforeAll(async () => {
  try {
    const mod = (await import('../src/image-worker/scan.js')) as { awaitScanVerdict?: AwaitScanVerdict };
    if (typeof mod.awaitScanVerdict !== 'function') startFailure = 'src/image-worker/scan.js에 awaitScanVerdict가 없다';
    else awaitScanVerdict = mod.awaitScanVerdict;
  } catch (e) {
    startFailure = e instanceof Error ? e.message : String(e);
  }
});

function fakeClock() {
  let t = 0;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
    at: () => t,
  };
}

const source = (rel: string) => readFileSync(fileURLToPath(new URL(`../src/image-worker/${rel}`, import.meta.url)), 'utf8');

describe('LCH-150 T1 image-worker 스캔 태그 대기', () => {
  test('LCH150-SCAN ① 태그가 아직 없으면 poll 간격으로 다시 읽고 CLEAN이 되면 CLEAN, THREATS_FOUND는 재시도 없이 그대로, 시한까지 없으면 PENDING이다', async () => {
    const fn = ready();
    // 셋째 읽기에서 NO_THREATS_FOUND가 붙는다
    const seq: Record<string, string>[] = [{}, {}, CLEAN];
    let reads = 0;
    const c1 = fakeClock();
    const clean = await fn({
      readTags: async () => seq[Math.min(reads++, seq.length - 1)]!,
      waitMs: 1000,
      pollMs: 200,
      now: c1.now,
      sleep: c1.sleep,
    });
    expect(clean).toBe('CLEAN');
    expect(reads).toBe(3);
    expect(c1.sleeps).toEqual([200, 200]);
    expect(c1.at()).toBe(400);

    // THREATS_FOUND는 한 번에 거절하고 더 기다리지 않는다
    let threatReads = 0;
    const c2 = fakeClock();
    const threat = await fn({
      readTags: async () => {
        threatReads++;
        return THREATS;
      },
      waitMs: 1000,
      pollMs: 200,
      now: c2.now,
      sleep: c2.sleep,
    });
    expect(threat).toBe('THREATS_FOUND');
    expect(threatReads).toBe(1);
    expect(c2.sleeps).toEqual([]);

    // 500ms 시한: 200 + 200 + 남은 100만 기다리고 더 읽지 않는다
    let pendingReads = 0;
    const c3 = fakeClock();
    const pending = await fn({
      readTags: async () => {
        pendingReads++;
        return {};
      },
      waitMs: 500,
      pollMs: 200,
      now: c3.now,
      sleep: c3.sleep,
    });
    expect(pending).toBe('PENDING');
    expect(pendingReads).toBe(4);
    expect(c3.sleeps).toEqual([200, 200, 100]);
    expect(c3.at()).toBe(500);
  });

  test('LCH150-SCAN ② waitMs 0은 한 번만 읽고, 잘못된 시한·간격은 RangeError이며, main.ts가 환경 값 PEAKET_IMAGE_SCAN_WAIT_MS를 넘긴다', async () => {
    const fn = ready();
    // 기본 0: 첫 읽기가 PENDING이면 두 번째에 태그가 붙어도 다시 읽지 않는다(기존 동작)
    let reads = 0;
    const c = fakeClock();
    const out = await fn({
      readTags: async () => {
        reads++;
        return reads === 1 ? {} : CLEAN;
      },
      waitMs: 0,
      pollMs: 200,
      now: c.now,
      sleep: c.sleep,
    });
    expect(out).toBe('PENDING');
    expect(reads).toBe(1);
    expect(c.sleeps).toEqual([]);

    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(fn({ readTags: async () => CLEAN, waitMs: bad, now: c.now, sleep: c.sleep })).rejects.toBeInstanceOf(RangeError);
    }
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      await expect(fn({ readTags: async () => CLEAN, waitMs: 100, pollMs: bad, now: c.now, sleep: c.sleep })).rejects.toBeInstanceOf(RangeError);
    }

    // 배포 조립: main.ts가 PEAKET_IMAGE_SCAN_WAIT_MS를 검사해 startImageWorker로 넘기고, server.ts가 awaitScanVerdict를 쓴다
    const main = source('main.ts');
    expect(main).toMatch(/PEAKET_IMAGE_SCAN_WAIT_MS/);
    expect(main).toMatch(/scanWaitMs/);
    expect(main).toMatch(/startImageWorker\s*\(\s*\{[^}]*scanWaitMs/s);
    const server = source('server.ts');
    expect(server).toMatch(/scanWaitMs/);
    expect(server).toMatch(/awaitScanVerdict\s*\(/);
  });
});
