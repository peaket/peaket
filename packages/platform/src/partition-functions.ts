// 정비 역할의 파티션 함수 부르기(docs/data.md §2 '정비 역할의 파티션 함수', ADR-0458, F-09-2, BAS-060).
// 파티션을 붙이고 떼고 지우는 일은 표 주인만 할 수 있다. 주인이 아닌 정비 연결은 주인의 권한으로 도는 함수 둘만 부르고,
// 주인 연결(로컬·데모·기존 시험)은 outbox.ts·partitions.ts의 직접 DDL을 그대로 쓴다. 이 파일은 패키지 안에서만 쓴다.
import { sql, type SQL } from 'drizzle-orm';
import type { Database } from './database.js';

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 그 시각의 한국 시각 날짜(YYYY-MM-DD). 함수가 받는 날짜 꼴이다 */
export const kstDate = (ms: number): string => new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * 이 연결이 부모 표의 주인이 **아닌가**. 답이 정확히 false일 때만 함수 길이고, 모르면 지금 길(직접 DDL)이다.
 * 직접 길은 권한이 없으면 42501로 실패할 뿐 잘못 지우지 않는다
 */
export async function needsPartitionFunctions(database: Database, parent: string): Promise<boolean> {
  const { rows } = await database.db.execute(sql`select pg_has_role(current_user, c.relowner, 'USAGE') as owns from pg_class c where c.oid = ${parent}::regclass`);
  return (rows[0] as { owns?: boolean | null } | undefined)?.owns === false;
}

/**
 * 함수를 부르고 정해 둔 글만 받는다. 트랜잭션으로 감싸지 않는다: 부모의 센 잠금이 이 한 문장과 함께 끝나야 하고, 함수는 READ COMMITTED만 받는다.
 * @throws 함수의 DB 오류(없으면 42883, 권한이 없으면 42501, 잠금 한도 55P03 등) · Error 모르는 글
 */
async function callFunction<T extends string>(database: Database, call: SQL, known: readonly T[]): Promise<T> {
  const { rows } = await database.db.execute(call);
  const result = (rows[0] as { result?: unknown } | undefined)?.result;
  const answer = known.find((k) => k === result);
  if (answer === undefined) throw new Error(`파티션 함수가 모르는 글을 돌려줬다: ${String(result)}`);
  return answer;
}

/**
 * 공용 함수 대신 쓰는 그 표만의 함수(기본 파티션에서 행을 옮겨야 붙는 표, ADR-0588). 받는 값과 돌려주는 글은 공용 함수와 같다.
 * 있으면 표 주인의 연결도 이 함수를 부른다: 직접 DDL은 기본 파티션에 그 달의 행이 있으면 붙이지 못한다
 */
export interface PartitionFunctions {
  attach: string;
  drop: string;
}
const FUNCTION_NAME = /^peaket_[a-z_]{1,50}$/;
/** 함수 이름은 매개변수로 넘길 수 없어 꼴을 본 뒤 식별자로 넣는다 */
export function partitionFunctionName(name: string): string {
  if (!FUNCTION_NAME.test(name)) throw new Error('파티션 함수 이름은 peaket_로 시작하는 소문자·밑줄이다');
  return name;
}
const functionName = (name: string) => sql.identifier(partitionFunctionName(name));

/** day: 파티션이 시작하는 한국 시각 날짜(kstDate) */
export const attachPartition = (database: Database, parent: string, day: string, own?: PartitionFunctions): Promise<'created' | 'exists'> =>
  callFunction(database, sql`select public.${functionName(own?.attach ?? 'peaket_partition_attach')}(${parent}, ${day}::date) as result`, ['created', 'exists']);

export const dropPartition = (database: Database, parent: string, day: string, own?: PartitionFunctions): Promise<'dropped' | 'blocked' | 'missing'> =>
  callFunction(database, sql`select public.${functionName(own?.drop ?? 'peaket_partition_drop')}(${parent}, ${day}::date) as result`, ['dropped', 'blocked', 'missing']);

export interface DropResult {
  dropped: string[];
  /** 보내지 않은 행이 남았거나 아직 지울 때가 아니라 지우지 않은 파티션 */
  blocked: string[];
  /** 떼어 내기·지우기가 오류로 끝난 파티션(다음 정비 때 다시 한다) */
  failed: string[];
  /** 실패한 파티션 이름 → SQLSTATE(DB 오류가 아니면 그 오류의 코드, 없으면 'UNKNOWN'). 실패가 있을 때만 있다 */
  errors?: Record<string, string>;
  skipped?: 'outside-window';
}

/** Drizzle이 싼 오류는 cause에 DB 오류가 있다 */
function errorCode(error: unknown): string {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null | undefined;
  const code = e?.code ?? e?.cause?.code;
  return typeof code === 'string' ? code : 'UNKNOWN';
}

/** 실패한 파티션과 오류 코드를 적는다 */
export function recordDropFailure(result: DropResult, name: string, error: unknown): void {
  result.failed.push(name);
  result.errors = { ...result.errors, [name]: errorCode(error) };
}

/** 지우기 함수를 부르고 답을 목록으로 옮긴다. missing은 다른 정비가 먼저 지운 것이라 어디에도 넣지 않는다. 오류는 적고 돌아와 다음 파티션을 계속하게 한다 */
export async function dropPartitionInto(result: DropResult, database: Database, parent: string, name: string, day: string, own?: PartitionFunctions): Promise<void> {
  try {
    const answer = await dropPartition(database, parent, day, own);
    if (answer !== 'missing') result[answer].push(name);
  } catch (error) {
    recordDropFailure(result, name, error);
  }
}

/** 실패한 파티션 목록 글: `outbox_p20261210(55P03), …`. DB 오류의 긴 글은 싣지 않는다 */
export const describeDropFailures = (result: DropResult): string => result.failed.map((name) => `${name}(${result.errors?.[name] ?? 'UNKNOWN'})`).join(', ');
