// 경보 기록 표(ops_alert_record)의 13개월 보존 지우기(F-01-11-close 계획 §3.1, docs/data.md ops_alert_record, docs/features/control-tower.md §8).
// 정본: received_at(경보를 받은 시각)이 13개월 [가정] 지나면 정비 시간에 지운다. 지우기 기준은 starts_at이 아니고,
// FIRING 행도 기간이 지나면 지운다(지금도 FIRING인 오래된 행은 Alertmanager 동기화가 풀거나 정비 지우기가 지운다).
// 13개월은 달력 13개월 대신 13 × 31일 = 403일 [가정]로 보수적으로 잡는다(계획 §3.1, 감독 확인 2026-12-10).
// 지표는 정비 일 공통이다: maintenance_retention_incomplete{service,table}=0/1(다 지우지 못함, SEV3 hygiene),
// maintenance_retention_overdue_seconds{service,table}=남은 가장 오래된 행이 기한을 넘긴 초(5일 [가정] 초과면 SEV3 hygiene).
// DB 오류면 incomplete=1을 먼저 쓰고 overdue는 best effort로 재다가 원래 오류를 그대로 던진다(플랫폼 retentionTask와 같은 꼴).
import { RETENTION_DEFAULTS, type Clock, type Database, type MaintenanceMetrics, type MaintenanceTask, type RetentionResult } from '@peaket/platform';
import { sql } from 'drizzle-orm';

/** 13개월 = 13 × 31일 = 403일 [가정] */
export const ALERT_RECORD_RETENTION_MS = 13 * 31 * 24 * 60 * 60 * 1000;
/** 정비 일 이름. 표 이름 + '-retention'(플랫폼 retentionTask와 같은 꼴) */
export const ALERT_RECORD_RETENTION_TASK = 'ops_alert_record-retention';
/** 지우는 표 이름(지표 라벨) */
export const ALERT_RECORD_RETENTION_TABLE = 'ops_alert_record';
/** 한 묶음에서 지우는 행 수 [가정](플랫폼 보존 지우기와 같은 1만 건) */
export const ALERT_RECORD_RETENTION_BATCH = RETENTION_DEFAULTS.batchSize;
/** 묶음 사이 쉬는 시간(ms). 플랫폼 RETENTION_DEFAULTS.pauseMs와 같다 */
const PAUSE_MS = RETENTION_DEFAULTS.pauseMs;

/** 받은 시각이 지금 − 13개월보다 이르면 지울 행이다(경계 정각은 남긴다) */
export function isAlertRecordExpired(receivedAtMs: number, nowMs: number): boolean {
  return receivedAtMs < nowMs - ALERT_RECORD_RETENTION_MS;
}

const cutoffOf = (clock: Clock): Date => new Date(clock.now() - ALERT_RECORD_RETENTION_MS);

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 지울 ID 묶음을 지운다. 지운 행 수를 돌려준다(한 트랜잭션). id는 지우는 데만 쓰고 경계는 received_at이다 */
async function deleteBatch(database: Database, cutoff: Date, batchSize: number): Promise<number> {
  return database.transaction(async (tx) => {
    const rows = (
      await tx.execute(sql`
        select id::text as id
        from ops_alert_record
        where received_at < ${cutoff}::timestamptz
        order by received_at, id
        limit ${batchSize}
        for update`)
    ).rows as { id: string }[];
    if (rows.length === 0) return 0;
    const ids = `{${rows.map((r) => r.id).join(',')}}`;
    await tx.execute(sql`delete from ops_alert_record where id = any(${ids}::uuid[])`);
    return rows.length;
  });
}

/**
 * 13개월이 지난 행을 묶음으로 지운다(정비 시간 일). 멈춤 신호는 묶음 사이와 묶음이 끝난 직후에 본다:
 * 중간에 멈춰도 지금까지 지운 수와 aborted를 돌려주고 지표는 갱신하지 않는다(플랫폼 retentionTask와 같다).
 * 정비 시간 안인지는 MaintenanceRunner가 `when: 'window'`로 이미 본다(이 일은 그 문 안에서만 불린다).
 */
async function deleteExpiredAlertRecords(database: Database, clock: Clock, signal?: AbortSignal): Promise<RetentionResult> {
  const cutoff = cutoffOf(clock);
  const result: RetentionResult = { deleted: 0, batches: 0, stopped: 'done' };
  for (;;) {
    if (signal?.aborted) return { ...result, stopped: 'aborted' };
    const n = await deleteBatch(database, cutoff, ALERT_RECORD_RETENTION_BATCH);
    if (n > 0) {
      result.deleted += n;
      result.batches += 1;
    }
    // 묶음이 끝난 직후에도 멈춤을 본다: 마지막(덜 찬) 묶음 뒤에 프로세스가 끝나도 지운 수는 남는다
    if (signal?.aborted) return { ...result, stopped: 'aborted' };
    if (n < ALERT_RECORD_RETENTION_BATCH) return result;
    await pause(PAUSE_MS);
  }
}

/**
 * 남은 가장 오래된 지울 행의 received_at이 기한을 넘긴 초. 없으면 0.
 * 지운 뒤 곧바로 읽어 0이 되면 그날 지우기가 끝난 것이다.
 */
export async function alertRecordOverdueSeconds(database: Database, clock: Clock): Promise<number> {
  const cutoff = cutoffOf(clock);
  const rows = (
    await database.db.execute(sql`
      select received_at
      from ops_alert_record
      where received_at < ${cutoff}::timestamptz
      order by received_at
      limit 1`)
  ).rows as { received_at: Date | string }[];
  const oldest = rows[0]?.received_at;
  if (oldest === undefined) return 0;
  const receivedAtMs = new Date(oldest).getTime();
  return Math.max(0, clock.now() - (receivedAtMs + ALERT_RECORD_RETENTION_MS)) / 1000;
}

/**
 * 정비 일: 이름 ops_alert_record-retention, when 'window'. metrics가 없으면(기존 호출) 지우기만 하고 지표는 적지 않는다.
 * DB 오류면 incomplete=1을 먼저 쓰고 overdue를 best effort로 잰 뒤 원래 오류를 그대로 던진다.
 */
export function alertRecordRetentionTask(database: Database, clock: Clock, metrics?: MaintenanceMetrics): MaintenanceTask {
  const labels = { service: metrics?.service ?? '', table: ALERT_RECORD_RETENTION_TABLE };
  return {
    name: ALERT_RECORD_RETENTION_TASK,
    when: 'window',
    run: async (signal) => {
      let result: RetentionResult;
      try {
        result = await deleteExpiredAlertRecords(database, clock, signal);
      } catch (err) {
        // DB 오류로 끝나면 미완료를 먼저 남긴다. overdue는 best effort로 재되 원래 오류를 가리지 않는다
        if (metrics) {
          metrics.retentionIncomplete.set(labels, 1);
          try {
            metrics.retentionOverdue.set(labels, await alertRecordOverdueSeconds(database, clock));
          } catch {
            // 지표를 적지 못해도 원래 오류를 그대로 던진다
          }
        }
        throw err;
      }
      // 멈춤 신호를 받았으면(프로세스 종료) 그날 상태를 단정하지 않는다
      if (result.stopped === 'aborted') return result;
      if (metrics) {
        metrics.retentionIncomplete.set(labels, result.stopped === 'done' ? 0 : 1);
        metrics.retentionOverdue.set(labels, await alertRecordOverdueSeconds(database, clock));
      }
      return result;
    },
  };
}
