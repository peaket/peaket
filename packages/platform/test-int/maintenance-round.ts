// 서비스 여섯의 maintenance-round.int.test.ts(BAS-060 FMT ①~⑥, 계획 docs/review/plans/FIX-maintenance-tasks-2026-12-14.md §4.1)가 함께 쓰는 도구.
// 실제 정비 로그인으로 정비 일 한 바퀴를 돌 때 일마다 무엇이 실패했는지 적고, 여러 서비스에 있는 표의 씨앗을 넣고 남은 행을 읽는다.
// 씨앗과 확인은 표 주인 연결로 한다. 무대(partition-service-stage.ts)처럼 pg만 쓰고 플랫폼 원본은 가져오지 않는다.
import { randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';

interface RoundTask {
  name: string;
  run(signal?: AbortSignal): Promise<unknown>;
}

const codeOf = (error: unknown): string => {
  const e = error as { code?: string; cause?: { code?: string } };
  // Drizzle은 DB 오류를 cause에 싼다
  return e.code ?? e.cause?.code ?? String(error);
};

/** 일은 그대로 돌리고, 돌려준 값(reports)과 던진 오류의 SQLSTATE(failures)를 이름마다 적는다 */
export function recorded<T extends RoundTask>(tasks: readonly T[]): { tasks: T[]; reports: Record<string, unknown>; failures: Record<string, string> } {
  const reports: Record<string, unknown> = {};
  const failures: Record<string, string> = {};
  return {
    reports,
    failures,
    tasks: tasks.map((t) => ({
      ...t,
      run: async (signal?: AbortSignal) => {
        try {
          return (reports[t.name] = await t.run(signal));
        } catch (error) {
          failures[t.name] = codeOf(error);
          throw error;
        }
      },
    })),
  };
}

// ---- 멱등 기록(docs/data.md §2 '서비스마다 둔 멱등 기록 표') ----

/** DB 시계로 ago 전에 만든 기록 하나. 키를 돌려준다 */
export async function insertIdempotency(c: pg.Client, table: string, operation: string, ago: string): Promise<string> {
  const key = randomUUID();
  await c.query(`insert into public."${table}" (account_ref, operation, idempotency_key, request_hash, result_ref, created_at) values ($1, $2, $3, $4, 'r', now() - $5::interval)`, [randomUUID(), operation, key, randomBytes(32), ago]);
  return key;
}

export const idempotencyKeys = async (c: pg.Client, table: string): Promise<string[]> => (await c.query<{ k: string }>(`select idempotency_key::text as k from public."${table}"`)).rows.map((r) => r.k).sort();

// ---- 보류 표(docs/data.md §4의 15) ----

let offset = 0;
/** 보류 행 하나(토픽·파티션·오프셋이 유일해야 해 오프셋을 올린다). reprocessedAgo가 null이면 아직 다시 처리하지 않았다 */
export async function insertHeld(c: pg.Client, reprocessedAgo: string | null): Promise<string> {
  const id = randomUUID();
  await c.query(
    `insert into public.held_event (id, topic, partition, kafka_offset, business_key, error, record_at, held_at, reprocessed_at)
     values ($1, 'fmt.test', 0, $4, $2, 'fmt', now() - interval '60 days', now() - interval '60 days', now() - $3::interval)`,
    [id, id, reprocessedAgo, ++offset],
  );
  return id;
}

export const heldIds = async (c: pg.Client): Promise<string[]> => (await c.query<{ id: string }>('select id::text as id from public.held_event')).rows.map((r) => r.id).sort();

// ---- 통계 스냅샷(docs/data.md §5, 보관 90일) ----

export async function insertSnapshot(c: pg.Client, relname: string, ago: string): Promise<void> {
  await c.query(`insert into public.stat_snapshot (taken_at, kind, relname) values (now() - $2::interval, 'table', $1)`, [relname, ago]);
}

/** 씨앗 행 가운데 남은 이름과, 정비가 오늘 새로 남긴 행의 종류 */
export async function snapshotFacts(c: pg.Client, seeds: string[], takenAtMs: number): Promise<{ left: string[]; taken: string[] }> {
  const left = (await c.query<{ r: string }>('select relname as r from public.stat_snapshot where relname = any($1) order by 1', [seeds])).rows.map((x) => x.r);
  const taken = (await c.query<{ k: string }>('select distinct kind as k from public.stat_snapshot where taken_at = $1 order by 1', [new Date(takenAtMs)])).rows.map((x) => x.k);
  return { left, taken };
}
