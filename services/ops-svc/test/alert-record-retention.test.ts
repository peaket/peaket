// F011C ① 경보 기록 표 ops_alert_record의 13개월(403일) 보존 지우기(F-01-11-close 계획 §3.1·§4).
// 정본: docs/data.md ops_alert_record 'received_at(13개월 뒤 정비 시간에 지운다)', docs/features/control-tower.md §8(13개월 [가정]),
//       docs/observability.md §5 '정비 잡이 날마다 돌고…'(보존 지우기 지연 5일 [가정] 초과 SEV2, 미완료 SEV3).
// 계획 §3.1: modules/alerts/domain/alert-record-retention.ts가 ALERT_RECORD_RETENTION_MS = 13 × 31일 = 403일,
//   alertRecordRetentionTask(database, clock, metrics): MaintenanceTask(이름 ops_alert_record-retention, when 'window'),
//   alertRecordOverdueSeconds(database, clock): number를 낸다. 지우기 기준은 starts_at이 아니라 received_at이고,
//   FIRING도 기간이 지나면 지운다. 다 지우지 못하면 incomplete=1, DB 오류면 incomplete=1을 먼저 쓰고 overdue는 best effort 뒤 원래 오류를 던진다.
//   aborted면 지표를 갱신하지 않는다(플랫폼 retentionTask와 같은 꼴).
// 단위 시험은 경계 계산과 작업 꼴·지표를 본다. 실제 표·역할(SET ROLE)은 test-int/alert-record-retention.int.test.ts(F011C ②)가 본다.
import { PlatformMetrics, fakeClock, maintenanceMetrics, type Database } from '@peaket/platform';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  ALERT_RECORD_RETENTION_MS,
  alertRecordOverdueSeconds,
  alertRecordRetentionTask,
  isAlertRecordExpired,
} from '../src/modules/alerts/index.js';
import { opsMaintenanceTasks } from '../src/relay-app.js';

const DAY = 24 * 60 * 60 * 1000;
/** 13개월 = 13 × 31일 [가정] */
const RETENTION_MS = 403 * DAY;
/** 2026-12-10 12:00 KST(정비 시간 밖이지만 단위 시험의 경계 계산에는 상관없다) */
const NOW = Date.parse('2026-12-10T03:00:00.000Z');
const LABELS = 'maintenance_retention_incomplete{service="ops-svc",table="ops_alert_record"}';

interface ExecResult {
  readonly rows: unknown[];
  readonly rowCount?: number;
}
interface FakeDbOptions {
  /** db.execute(트랜잭션 밖 질의) 응답 */
  db?: (q?: unknown) => Promise<ExecResult>;
  /** 트랜잭션 안 tx.execute 응답 */
  tx?: (q?: unknown) => Promise<ExecResult>;
  /** 트랜잭션을 열 때(차례를 세거나 멈춤 신호를 끊을 때) */
  onTransaction?: () => void;
  /** 트랜잭션의 콜백이 끝난 뒤 */
  afterTransaction?: () => void;
}

/**
 * 정비 작업이 쓰는 Database 면만 흉내 낸다(db.execute·transaction(tx.execute)). 실제 PostgreSQL은 ② 통합 시험이 본다.
 * `as Database`는 이 시험 대역을 서비스가 받는 형으로 맞추는 한 번의 단언이다(any/unknown 경유 단언을 쓰지 않는다).
 */
function fakeDatabase(o: FakeDbOptions = {}): Database {
  const exec = o.tx ?? (async () => ({ rows: [] }));
  const tx = { execute: exec };
  return {
    db: { execute: o.db ?? exec },
    pool: {},
    transaction: async <T>(fn: (t: typeof tx) => Promise<T>): Promise<T> => {
      o.onTransaction?.();
      try {
        return await fn(tx);
      } finally {
        o.afterTransaction?.();
      }
    },
    close: async () => undefined,
  } as Database;
}

describe('F011C ① 13개월(403일) 보존 경계', () => {
  test('F011C ①-1 보존 기간은 403일(13 × 31일)이고 received_at이 지금−403일−1ms면 지우며 −403일·−403일+1ms는 남긴다', () => {
    expect(ALERT_RECORD_RETENTION_MS).toBe(RETENTION_MS);
    expect(RETENTION_MS).toBe(34_819_200_000);
    expect(isAlertRecordExpired(NOW - RETENTION_MS - 1, NOW)).toBe(true);
    expect(isAlertRecordExpired(NOW - RETENTION_MS, NOW)).toBe(false);
    expect(isAlertRecordExpired(NOW - RETENTION_MS + 1, NOW)).toBe(false);
    // 받은 시각이 새로우면 남는다. starts_at이 아무리 오래돼도 판정에 쓰지 않는다(함수는 received_at 하나만 받는다)
    expect(isAlertRecordExpired(NOW - 1, NOW)).toBe(false);
  });
});

describe('F011C ① 보존 지우기 작업 alertRecordRetentionTask', () => {
  test('F011C ①-2 작업 이름은 ops_alert_record-retention, when은 window이고 두 행을 한 묶음으로 지운 뒤 incomplete=0·overdue=0을 남긴다', async () => {
    const clock = fakeClock({ now: NOW });
    const registry = new PlatformMetrics('ops-svc').registry;
    const metrics = maintenanceMetrics(registry, 'ops-svc');
    let transactions = 0;
    const database = fakeDatabase({
      tx: async () =>
        // 첫 트랜잭션은 지울 행 둘, 그다음은 없다(고르기·지우기 어느 문장이 와도 같은 꼴로 답한다)
        transactions === 1
          ? { rows: [{ id: '019a0000-0000-7000-8000-000000000001' }, { id: '019a0000-0000-7000-8000-000000000002' }], rowCount: 2 }
          : { rows: [], rowCount: 0 },
      onTransaction: () => {
        transactions += 1;
      },
    });
    const task = alertRecordRetentionTask(database, clock, metrics);

    expect(task.name).toBe('ops_alert_record-retention');
    expect(task.when).toBe('window');
    const report = await task.run();

    expect(report).toMatchObject({ deleted: 2, batches: 1, stopped: 'done' });
    expect(transactions).toBeGreaterThanOrEqual(1);
    const text = await registry.metrics();
    expect(text).toContain(`${LABELS} 0`);
    expect(text).toContain('maintenance_retention_overdue_seconds{service="ops-svc",table="ops_alert_record"} 0');
  });

  test('F011C ①-3 멈춤 신호를 받으면 aborted로 끝나고 지표를 갱신하지 않는다', async () => {
    const clock = fakeClock({ now: NOW });
    const registry = new PlatformMetrics('ops-svc').registry;
    const metrics = maintenanceMetrics(registry, 'ops-svc');
    const ctl = new AbortController();
    const database = fakeDatabase({
      tx: async () => ({ rows: [{ id: '019a0000-0000-7000-8000-000000000001' }, { id: '019a0000-0000-7000-8000-000000000002' }], rowCount: 2 }),
      // 첫 묶음이 끝난 뒤 멈춘다. 다음 묶음은 시작하지 않는다
      afterTransaction: () => ctl.abort(),
    });
    const task = alertRecordRetentionTask(database, clock, metrics);

    const report = await task.run(ctl.signal);

    expect(report).toMatchObject({ stopped: 'aborted', deleted: 2 });
    expect(await registry.metrics()).not.toContain(LABELS);
  });

  test('F011C ①-4 DB 오류면 incomplete=1을 먼저 쓰고 overdue는 best effort로 재다가 원래 오류를 그대로 던진다', async () => {
    const boom = Object.assign(new Error('connection reset by peer'), { name: 'DbError' });
    const clock = fakeClock({ now: NOW });
    const registry = new PlatformMetrics('ops-svc').registry;
    const metrics = maintenanceMetrics(registry, 'ops-svc');
    let overdueTried = 0;
    const database = fakeDatabase({
      tx: async () => {
        throw boom;
      },
      db: async () => {
        overdueTried += 1;
        throw new Error('overdue도 실패');
      },
    });
    const task = alertRecordRetentionTask(database, clock, metrics);

    await expect(task.run()).rejects.toBe(boom);
    expect(overdueTried).toBe(1);
    expect(await registry.metrics()).toContain(`${LABELS} 1`);
  });
});

describe('F011C ① 지연초와 릴레이 조립', () => {
  test('F011C ①-5 남은 가장 오래된 행의 received_at이 기한을 넘긴 초를 돌려주고, 없으면 0이다', async () => {
    const clock = fakeClock({ now: NOW });
    const row = { received_at: new Date(NOW - RETENTION_MS - DAY) };
    const database = fakeDatabase({ db: async () => ({ rows: [row] }) });
    expect(await alertRecordOverdueSeconds(database, clock)).toBe(86_400);
    const empty = fakeDatabase({ db: async () => ({ rows: [] }) });
    expect(await alertRecordOverdueSeconds(empty, clock)).toBe(0);
  });

  test('F011C ①-6 opsMaintenanceTasks가 보존 작업을 포함하고 relay-app.ts는 지표를 받는 공장으로 넘긴다', () => {
    const clock = fakeClock({ now: NOW });
    const registry = new PlatformMetrics('ops-svc').registry;
    const metrics = maintenanceMetrics(registry, 'ops-svc');
    const database = fakeDatabase();
    const names = opsMaintenanceTasks(database, clock, metrics).map((t) => t.name);
    expect(names).toContain('ops_alert_record-retention');
    const code = readFileSync(new URL('../src/relay-app.ts', import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    // 정비 일 공장: 프로세스가 만든 MaintenanceMetrics를 받아 보존 작업에 넘긴다(플랫폼 relay-process.ts의 공장형)
    expect(code).toMatch(/maintenanceTasks:\s*\(metrics\)\s*=>\s*opsMaintenanceTasks\(/);
    expect(code).toMatch(/export function opsMaintenanceTasks\([^)]*metrics/);
  });
});

describe('릴레이 정비 일 목록(F-09-2, 계획 docs/review/plans/FIX-maintenance-tasks-2026-12-14.md §3.4)', () => {
  test('BAS-060 FMT ⑨ opsMaintenanceTasks는 표가 있는 공용 일 넷(Outbox 파티션 둘, 멱등 기록, 보류 행)과 경보 기록·파기 기록 ID 비우기·소명 계정·규칙 돌려 보기의 수 지우기·분석 도우미 질문이고 통계 스냅샷은 없다(ops DB에 그 표가 없다)', () => {
    const names = opsMaintenanceTasks(fakeDatabase(), fakeClock({ now: NOW })).map((t) => t.name);
    expect([...names].sort()).toEqual(['analysis-question-retention', 'appeal-account-purge', 'booking-restriction-retention', 'erasure-refs-purge', 'fraud-case-retention', 'fraud-rule-trial-retention', 'held-events-delete', 'idempotency-records-delete', 'ops_alert_record-retention', 'outbox-partitions-drop', 'outbox-partitions-ensure']);
  });
});
