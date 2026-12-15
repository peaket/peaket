// 공연예술통합전산망 전송 일의 조립(R-T16 ⑨, AC-09, ADR-0433 결정 2, docs/api/guidelines.md 3등급(판매·환급을 막지 않는다), 계획 docs/review/plans/F-07-16.md §3.4).
// - coreMaintenanceTasks가 원장 포트 연결(kopis: { ledger, gateway })을 받지 않으면 kopis-report 일을 넣지 않고 시작 때 경고 한 줄(kopis-report-unwired)이다.
// - 연결을 주면 kopis-report(매일) 일이 들고 경고는 없다. 그 밖의 정비 일 목록은 두 경우가 같다(판매·환급 쪽 일에 영향이 없다).
// - 로그 줄은 플랫폼 로거(createPlatformLogger)의 출력 목적지만 바꿔 받는다(통과 감시: 진짜 로거를 그대로 부르고 목적지만 시험의 배열로).
import { readFileSync } from 'node:fs';
import { fakeClock, type Database } from '@peaket/platform';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { MemoryReconciledLedger } from '../src/modules/kopis/index.js';
import { kst, ScriptedGateway } from './kopis-doubles.js';

const { lines } = vi.hoisted(() => ({ lines: [] as string[] }));

vi.mock(import('@peaket/platform'), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    createPlatformLogger: (o: Parameters<typeof real.createPlatformLogger>[0]) => real.createPlatformLogger({ ...o, destination: { write: (s: string) => void lines.push(s) } }),
  };
});

afterEach(() => {
  lines.length = 0;
});

// type-escape: 조립만 보고 DB를 부르지 않는다(정비 일을 돌리지 않음). 같은 꼴을 test/review-purge-legacy.test.ts가 쓴다 R-T16
const fakeDb = { db: { execute: async () => ({ rows: [] }) }, transaction: async () => undefined } as unknown as Database;
const parsed = () => lines.map((l) => JSON.parse(l) as Record<string, unknown>);
const unwiredLines = () => parsed().filter((l) => JSON.stringify(l).includes('kopis-report-unwired'));

describe('R-T16 ⑨ 원장 연결이 없으면 전송 일을 등록하지 않는다', () => {
  test('R-T16 ⑨ kopis 연결이 없으면 kopis-report 일이 없고 경고(warn) 한 줄이다', () => {
    const { tasks } = coreMaintenanceTasks(fakeDb, fakeClock({ now: kst('2026-12-02T10:00') }), { PEAKET_ENV: 'local' });
    expect(tasks.map((t) => t.name)).not.toContain('kopis-report');
    expect(unwiredLines()).toHaveLength(1);
    expect(unwiredLines()[0]).toMatchObject({
      level: 'warn',
      kind: 'kopis-report-unwired',
      missing: ['PEAKET_KOPIS_URL', 'PEAKET_PAYMENT_GRPC_ADDR', 'PEAKET_PURCHASE_GRPC_ADDR'],
    });
  });

  test('R-T16 ⑨ kopis 연결을 주면 kopis-report(매일) 일이 하나 들고 경고가 없으며, 나머지 정비 일 목록은 같다', () => {
    const clock = fakeClock({ now: kst('2026-12-02T10:00') });
    const without = coreMaintenanceTasks(fakeDb, clock, { PEAKET_ENV: 'local' }).tasks.map((t) => t.name);
    lines.length = 0;
    const withKopis = coreMaintenanceTasks(fakeDb, clock, { PEAKET_ENV: 'local' }, { kopis: { ledger: new MemoryReconciledLedger(), gateway: new ScriptedGateway() } }).tasks;
    expect(withKopis.filter((t) => t.name === 'kopis-report').map((t) => t.when)).toEqual(['daily']);
    expect(unwiredLines()).toEqual([]);
    expect(withKopis.map((t) => t.name).filter((n) => n !== 'kopis-report')).toEqual(without);
  });

  test('R-T16 G-2 기본 조립은 로그 대신 OutboxKopisOverdueCases를 쓴다', () => {
    const src = readFileSync(new URL('../src/maintenance-tasks.ts', import.meta.url), 'utf8');
    expect(src).toContain('new OutboxKopisOverdueCases(database, clock)');
    expect(src).not.toContain('new LoggingKopisOverdueCases(logger)');
  });
});
