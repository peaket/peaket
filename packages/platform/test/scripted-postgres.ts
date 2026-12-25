// 질의를 적고 정해진 답을 주는 가짜 PostgreSQL 연결(F-09-2, BAS-060 F092F ③④⑤⑥). 진짜 pg.Pool과 Drizzle을 그대로 쓰고 pg.Client의 연결·질의만 바꾼다.
// 그래서 db.execute·트랜잭션·pool.connect 어느 길로 나간 글이든 한 기록에 남고, DB 오류도 운영처럼 DrizzleQueryError(cause가 pg.DatabaseError)로 싸여 온다.
// 답의 출처: 파티션 목록 칸은 src/partitions.ts·outbox.ts의 조회, 함수가 돌려주는 글은 docs/data.md §2 '정비 역할의 파티션 함수'다.
// 진짜 짝은 test-int/partition-functions.int.test.ts(PostgreSQL 18)가 본다.
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { Database } from '../src/database.js';

export interface SentQuery {
  text: string;
  values: unknown[];
}

export interface ScriptedPartition {
  name: string;
  /** 부모에 붙어 있다(기본 true) */
  attached?: boolean;
}

export interface Script {
  /**
   * 부모 표의 주인 권한이 있는가(pg_has_role의 답). 'no-row'면 빈 결과다
   */
  owns: boolean | null | 'no-row';
  /** 지금 있는 파티션 */
  partitions?: ScriptedPartition[];
  /** 함수의 답. 던지면 DB 오류다. 기본은 붙이기 created, 지우기 dropped */
  attach?: (parent: string, start: string) => string;
  drop?: (parent: string, start: string) => string;
  /** 그 밖의 글(DDL 등)의 오류. 던지지 않으면 빈 결과다 */
  other?: (text: string) => void;
}

/** PostgreSQL이 낸 오류(SQLSTATE) */
export function sqlError(code: string, message: string): pg.DatabaseError {
  const error = new pg.DatabaseError(message, message.length, 'error');
  error.code = code;
  return error;
}

const FUNCTION_CALL = /^select public\."?peaket_partition_(attach|drop)"?\(\$1(?:::text)?, ?\$2::date\) as "?result"?$/i;

export interface ScriptedDatabase extends Database {
  readonly sent: SentQuery[];
  /** 파티션 함수를 부른 기록: [붙이기·지우기, 부모 표, 시작 날짜] */
  functionCalls(): [string, unknown, unknown][];
  /** 표를 바꾸는 글과 트랜잭션·세션 설정 글 */
  directStatements(): string[];
  /** 부모 표 주인인지 물은 글 */
  ownershipQueries(): string[];
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export function scriptedDatabase(script: Script): ScriptedDatabase {
  const sent: SentQuery[] = [];

  const answer = (text: string, values: unknown[]): Record<string, unknown>[] => {
    const call = FUNCTION_CALL.exec(text);
    if (call) {
      const [parent, start] = values as [string, string];
      const reply = call[1]!.toLowerCase() === 'attach' ? (script.attach ?? (() => 'created')) : (script.drop ?? (() => 'dropped'));
      return [{ result: reply(parent, start) }];
    }
    if (/peaket_partition_/i.test(text)) throw new Error(`정한 꼴이 아닌 함수 호출: ${text}`);
    if (/\bpg_has_role\b/i.test(text)) return script.owns === 'no-row' ? [] : [{ owns: script.owns }];
    if (/\bpg_inherits\b/i.test(text)) return (script.partitions ?? []).map((p) => ({ name: p.name, attached: p.attached ?? true, pending: false }));
    script.other?.(text);
    return [];
  };

  class ScriptedClient extends pg.Client {
    override connect(): Promise<pg.Client>;
    override connect(callback: (err: Error) => void): void;
    override connect(callback?: (err: Error) => void): Promise<pg.Client> | void {
      if (!callback) return Promise.resolve(this);
      // 성공은 오류 칸이 빈 부름이다
      queueMicrotask(() => (callback as (err?: Error) => void)());
    }

    // pg의 query는 겹쳐 적은 꼴이 여섯이라 꼴 하나로 받는다: (글 또는 { text }, 값?, 콜백?)
    override query(...args: never[]): never {
      const all = args as unknown[];
      const callback = typeof all.at(-1) === 'function' ? (all.pop() as (err: unknown, result?: unknown) => void) : undefined;
      const text = oneLine(typeof all[0] === 'string' ? all[0] : (all[0] as { text: string }).text);
      const values = Array.isArray(all[1]) ? (all[1] as unknown[]) : [];
      sent.push({ text, values });
      const run = async () => {
        const rows = answer(text, values);
        return { rows, rowCount: rows.length, command: '', oid: 0, fields: [] };
      };
      if (!callback) return run() as never;
      run().then(
        (result) => callback(null, result),
        (error: unknown) => callback(error),
      );
      return undefined as never;
    }

    /** 풀이 쉬는 연결의 소켓에 부르는 둘. 소켓이 없으므로 할 일이 없다 */
    ref(): void {}
    unref(): void {}

    override end(): Promise<void>;
    override end(callback: (err: Error) => void): void;
    override end(callback?: (err: Error) => void): Promise<void> | void {
      if (!callback) return Promise.resolve();
      queueMicrotask(() => (callback as (err?: Error) => void)());
    }
  }

  const pool = new pg.Pool({ Client: ScriptedClient, max: 2, idleTimeoutMillis: 1 });
  const db = drizzle({ client: pool });
  return {
    db,
    pool,
    transaction: (fn, t = {}) => db.transaction(fn, t.isolationLevel || t.accessMode ? { isolationLevel: t.isolationLevel, accessMode: t.accessMode } : undefined),
    close: () => pool.end(),
    sent,
    functionCalls: () =>
      sent.flatMap((q): [string, unknown, unknown][] => {
        const call = FUNCTION_CALL.exec(q.text);
        return call ? [[call[1]!.toLowerCase(), q.values[0], q.values[1]]] : [];
      }),
    directStatements: () => sent.map((q) => q.text).filter((t) => /^(?:begin|commit|rollback|savepoint|create|alter|drop|set|reset|lock)\b/i.test(t) || /\bset_config\b/i.test(t) || /\bsent_at is null\b/i.test(t)),
    ownershipQueries: () => sent.map((q) => q.text).filter((t) => /\bpg_has_role\b/i.test(t)),
  };
}
