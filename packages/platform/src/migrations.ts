// DB 마이그레이션 공용 실행기(docs/devops.md §7.2·§7.3, ADR-0037 결정 6, ADR-0083, BAS-060, F-09-2).
// - Drizzle-kit은 SQL 파일 생성만 하고, 실행 순서·트랜잭션·잠금·기록은 이 실행기가 맡는다.
// - 파일마다 트랜잭션을 건다. 첫 줄 `-- peaket:no-transaction` 파일만 트랜잭션 밖에서 문장 단위로 실행한다.
// - `peaket_migration`에 SHA-256 체크섬을 남기고, 이미 적용한 파일은 다시 적용하지 않는다.
// - advisory 잠금으로 같은 DB의 두 실행을 막고, 문장마다 lock_timeout·statement_timeout을 건다.
// - 기존 `ops_migration`·`ticket_migration`·`drizzle.__drizzle_migrations` 기록을 한 번 이관한다.
// - DB가 이미지보다 앞서 있으면(앱만 되돌리기, ADR-0467) 이미지의 파일이 모두 같은지만 확인하고 아무것도 바꾸지 않은 채 성공한다.
// - 서비스 역할·권한 SQL(`rolesFile`, 서비스 `db/roles.sql`)은 드라이런이 아니면 매 실행 끝에 같은 DDL 연결로 다시 적용한다.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const MIGRATION_LOCK_CLASS = 0x5045414b;
export const MIGRATION_LOCK_OBJECT = 0x4554;
export const NO_TRANSACTION_MARKER = '-- peaket:no-transaction';
export const MIGRATION_LEDGER = 'peaket_migration';

const MIGRATION_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
/** 되돌리기 하한 표시. 꼴이 조금 틀린 표시도 찾아 거절한다(못 본 척하면 하한 없이 적용된다). 검사기 tools/ci/migration-check.mjs가 같은 규칙을 쓴다 */
const FLOOR_MARKER = /--[ \t]*peaket:rollback-floor(?![\w-])/;
const FLOOR_LINE = /^-- peaket:rollback-floor (\S+)$/;
/** 되돌리기 로그에 이름으로 적는 앞선 파일 수. 나머지는 개수로 적는다 */
const AHEAD_NAMES_IN_LOG = 10;

const LOCK_MESSAGE = '다른 마이그레이션 실행이 잠금을 쥐고 있다';
const DEFAULT_RETRY_DELAYS = [100, 200, 400, 800, 1600] as const;

export interface MigrationQueryResult {
  rows: Array<Record<string, unknown>>;
  rowCount?: number | null;
}

export interface MigrationClient {
  query(sql: string, params?: readonly unknown[]): Promise<MigrationQueryResult>;
}

export interface MigrationFile {
  name: string;
  path: string;
  sql: string;
  checksum: string;
  noTransaction: boolean;
  statements: string[];
  when?: number;
  /** 되돌리기 하한: 이 파일이 적용된 뒤에는 이 이름의 마이그레이션을 가진 이미지로만 되돌릴 수 있다(docs/devops.md §7.2) */
  rollbackFloor?: string;
}

export interface AppliedMigration {
  name: string;
  checksum: string;
  rollbackFloor?: string;
}

export type MigrationErrorCode =
  | 'BAD_FILE_NAME'
  | 'DUPLICATE_NUMBER'
  | 'DOWN_NOT_SUPPORTED'
  | 'JOURNAL_MISMATCH'
  | 'CHECKSUM_DRIFT'
  | 'UNKNOWN_APPLIED'
  | 'OUT_OF_ORDER'
  | 'ROLLBACK_BLOCKED'
  | 'ROLLBACK_FLOOR_INVALID'
  | 'ADOPTION_MISMATCH'
  | 'LOCK_BUSY'
  | 'LOCK_TIMEOUT'
  | 'STATEMENT_TIMEOUT'
  | 'STATEMENT_FAILED'
  | 'DIRECT_URL_REQUIRED'
  | 'CLIENT_REQUIRED';

export class MigrationError extends Error {
  readonly code: MigrationErrorCode;
  readonly file?: string;
  readonly statement?: number;

  constructor(code: MigrationErrorCode, message: string, options: { file?: string; statement?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'MigrationError';
    this.code = code;
    this.file = options.file;
    this.statement = options.statement;
  }
}

export interface RunMigrationsOptions {
  client?: MigrationClient;
  dir: string;
  dryRun?: boolean;
  lockTimeoutMs?: number;
  statementTimeoutMs?: number;
  maxLockRetries?: number;
  retryDelayMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
  /** 새로 적용한 파일이 있을 때만, 같은 실행 안에서 부르는 훅(첫 파티션 만들기 등). DDL 역할로 돈다 */
  afterMigrate?: (client: MigrationClient) => Promise<void>;
  /**
   * 역할·권한 SQL 파일(서비스 `db/roles.sql`). 드라이런이 아니면 대기 파일이 없는 실행에서도 끝(afterMigrate 뒤)에 한 트랜잭션으로 다시 적용한다.
   * 여러 번 적용해도 결과가 같아야 한다. 실행기로 처음 옮기는 기존 DB에도 역할이 들어가게 하려는 것이다(docs/devops.md §7.2 '도구 판정과 실행기 계약')
   */
  rolesFile?: string;
  legacy?: { table: string; kind: 'drizzle' | 'name' };
  log?: (line: string) => void;
}

export interface RunMigrationsResult {
  applied: string[];
  adopted: string[];
  pending: string[];
  /** 이 이미지가 모르는 뒤쪽 적용 기록. 비어 있지 않으면 앱만 되돌린 것이고 아무것도 적용하지 않았다 */
  ahead: string[];
  dryRun: boolean;
}

export interface RoleSpec {
  outboxTable?: string;
  orderEventTable?: string;
  maintenanceTables?: string[];
}

const sleepDefault = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const checksumOf = (sql: string) => createHash('sha256').update(sql, 'utf8').digest('hex');

const sqlState = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null) return undefined;
  const value = (error as { code?: unknown }).code;
  return typeof value === 'string' ? value : undefined;
};

const quoteIdent = (name: string): string => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new MigrationError('BAD_FILE_NAME', `안전하지 않은 식별자: ${name}`);
  return `"${name}"`;
};

const statementsOf = (sql: string, noTransaction: boolean): string[] => {
  const body = noTransaction ? sql.split('\n').slice(1).join('\n') : sql;
  if (!noTransaction) return [body.trim()].filter(Boolean);
  return body
    .split('--> statement-breakpoint')
    .map((part) => part.trim())
    .filter(Boolean);
};

/**
 * 맨 위 주석 묶음의 되돌리기 하한을 읽는다. 표시가 없으면 undefined다.
 * @throws MigrationError ROLLBACK_FLOOR_INVALID — 자리나 값이 틀렸다. 적용 전에 멈춰야 하한 없는 축소가 DB에 남지 않는다
 */
const rollbackFloorOf = (sql: string, name: string, names: readonly string[], noTransaction: boolean): string | undefined => {
  const lines = sql.split('\n').map((line) => line.trim());
  const marked = lines.flatMap((line, index) => (FLOOR_MARKER.test(line) ? [index] : []));
  const at = marked[0];
  if (at === undefined) return undefined;
  const invalid = (reason: string) => new MigrationError('ROLLBACK_FLOOR_INVALID', `되돌리기 하한 표시가 틀렸다(${reason}): ${name}`, { file: name });
  if (noTransaction) throw invalid('트랜잭션 밖 파일에는 쓸 수 없다');
  if (marked.length > 1) throw invalid('한 줄만 쓴다');
  if (lines.slice(0, at + 1).some((line) => line !== '' && !line.startsWith('--'))) throw invalid('맨 위 주석 묶음에만 쓴다');
  const floor = FLOOR_LINE.exec(lines[at] ?? '')?.[1];
  if (floor === undefined) throw invalid('`-- peaket:rollback-floor NNNN_이름.sql` 꼴이 아니다');
  if (!names.includes(floor)) throw invalid(`같은 폴더에 없는 이름이다: ${floor}`);
  if (names.indexOf(floor) > names.indexOf(name)) throw invalid(`자기보다 뒤의 파일이다: ${floor}`);
  return floor;
};

const journalOf = async (dir: string): Promise<Array<{ tag: string; when?: number }> | undefined> => {
  const path = join(dir, 'meta', '_journal.json');
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as { entries?: Array<{ tag?: unknown; when?: unknown }> };
    if (!Array.isArray(parsed.entries)) throw new MigrationError('JOURNAL_MISMATCH', 'journal entries가 없다');
    return parsed.entries.map((entry) => ({
      tag: typeof entry.tag === 'string' ? entry.tag : '',
      when: typeof entry.when === 'number' ? entry.when : undefined,
    }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    if (error instanceof MigrationError) throw error;
    throw new MigrationError('JOURNAL_MISMATCH', 'journal을 읽지 못했다', { cause: error });
  }
};

export async function readMigrationFiles(dir: string): Promise<MigrationFile[]> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
  } catch (error) {
    throw new MigrationError('BAD_FILE_NAME', '마이그레이션 폴더를 읽지 못했다', { cause: error });
  }
  if (names.some((name) => name.endsWith('.down.sql'))) {
    throw new MigrationError('DOWN_NOT_SUPPORTED', '되돌리기(down) 마이그레이션은 받지 않는다');
  }
  const seen = new Set<number>();
  for (const name of names) {
    if (!MIGRATION_NAME.test(name)) {
      throw new MigrationError('BAD_FILE_NAME', `마이그레이션 파일 이름이 NNNN_이름.sql 꼴이 아니다: ${name}`, { file: name });
    }
    const number = Number(name.slice(0, 4));
    if (seen.has(number)) {
      throw new MigrationError('DUPLICATE_NUMBER', `같은 번호의 마이그레이션 파일이 둘 있다: ${name}`, { file: name });
    }
    seen.add(number);
  }
  const journal = await journalOf(dir);
  if (journal) {
    const tags = journal.map((entry) => entry.tag);
    const stems = names.map((name) => name.slice(0, -4));
    if (tags.length !== stems.length || tags.some((tag, index) => tag !== stems[index])) {
      throw new MigrationError('JOURNAL_MISMATCH', 'journal과 마이그레이션 파일 이름이 다르다');
    }
  }

  const files: MigrationFile[] = [];
  for (const [index, name] of names.entries()) {
    const sql = await readFile(join(dir, name), 'utf8');
    const firstLine = sql.split('\n', 1)[0]?.trim() ?? '';
    const noTransaction = firstLine === NO_TRANSACTION_MARKER;
    files.push({
      name,
      path: join(dir, name),
      sql,
      checksum: checksumOf(sql),
      noTransaction,
      statements: statementsOf(sql, noTransaction),
      when: journal?.[index]?.when,
      rollbackFloor: rollbackFloorOf(sql, name, names, noTransaction),
    });
  }
  return files;
}

const migrationNumber = (name: string): number => Number(name.slice(0, 4));

/**
 * 이미지의 파일보다 뒤에 있는 적용 기록이 '앱만 되돌리기'로 볼 수 있는 꼴인지 본다(docs/devops.md §7.2 '앱만 되돌릴 때의 마이그레이션 잡').
 * @throws MigrationError UNKNOWN_APPLIED · OUT_OF_ORDER · ROLLBACK_BLOCKED
 */
const assertRollbackAllowed = (files: readonly MigrationFile[], ahead: readonly AppliedMigration[]): void => {
  const odd = ahead.find((row) => !MIGRATION_NAME.test(row.name));
  if (odd) throw new MigrationError('UNKNOWN_APPLIED', `DB에만 있는 마이그레이션 기록의 이름이 NNNN_이름.sql 꼴이 아니다: ${odd.name}`, { file: odd.name });

  let last = files.at(-1)!.name;
  for (const { name } of ahead) {
    if (migrationNumber(name) <= migrationNumber(last)) {
      throw new MigrationError('OUT_OF_ORDER', `DB에만 있는 기록의 번호가 앞 파일(${last})보다 크지 않다: ${name}`, { file: name });
    }
    last = name;
  }

  // 번호가 아니라 이름으로 견준다: 갈라진 가지의 같은 번호는 하한이 가리키는 출시가 아니다
  const blocked = ahead.filter((row) => row.rollbackFloor !== undefined && !files.some((file) => file.name === row.rollbackFloor));
  if (blocked.length > 0) {
    const reasons = blocked.map((row) => `${row.name}(하한 ${row.rollbackFloor})`).join(', ');
    throw new MigrationError('ROLLBACK_BLOCKED', `축소 마이그레이션이 적용돼 이 이미지로는 되돌릴 수 없다. 하한의 파일을 가진 이미지를 쓴다: ${reasons}`, { file: blocked[0]!.name });
  }
};

/**
 * 적용 기록과 이미지의 파일을 견준다. `ahead`는 이미지가 모르는 뒤쪽 기록이고, 비어 있지 않으면 적용할 것은 없다.
 * @throws MigrationError 앞부분이 이름·차례·체크섬까지 같지 않거나, 뒤쪽 기록이 되돌리기 조건에 맞지 않다
 */
export function planMigrations(
  files: MigrationFile[],
  applied: AppliedMigration[],
): { pending: MigrationFile[]; alreadyApplied: AppliedMigration[]; ahead: AppliedMigration[] } {
  if (files.length === 0 && applied.length > 0) {
    throw new MigrationError('OUT_OF_ORDER', '적용 기록은 있는데 이미지에 마이그레이션 파일이 없다');
  }
  for (const [index, file] of files.slice(0, applied.length).entries()) {
    const row = applied[index]!;
    if (row.name !== file.name) {
      if (!files.some((candidate) => candidate.name === row.name)) {
        throw new MigrationError('UNKNOWN_APPLIED', `DB에만 있는 마이그레이션 기록: ${row.name}`, { file: row.name });
      }
      throw new MigrationError('OUT_OF_ORDER', `적용 순서가 파일 순서와 다르다: ${row.name}`, { file: row.name });
    }
    if (row.checksum !== file.checksum) {
      throw new MigrationError('CHECKSUM_DRIFT', `적용한 파일의 체크섬이 다르다: ${row.name}`, { file: row.name });
    }
  }
  const ahead = applied.slice(files.length);
  if (ahead.length > 0) assertRollbackAllowed(files, ahead);
  return { pending: files.slice(applied.length), alreadyApplied: applied.slice(0, files.length), ahead };
}

export function assertDirectDatabaseUrl(url: string, options: { requireTls?: boolean } = {}): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (error) {
    throw new MigrationError('DIRECT_URL_REQUIRED', '마이그레이션 DB 주소를 읽지 못했다', { cause: error });
  }
  if (parsed.hostname.toLowerCase().includes('pgbouncer') || parsed.searchParams.has('pgbouncer')) {
    throw new MigrationError('DIRECT_URL_REQUIRED', '마이그레이션은 PgBouncer를 거치지 않는 직접 주소로만 붙는다');
  }
  const requireTls = options.requireTls ?? true;
  if (requireTls && parsed.searchParams.get('sslmode') !== 'verify-full') {
    throw new MigrationError('DIRECT_URL_REQUIRED', '마이그레이션 DB 주소는 sslmode=verify-full이어야 한다');
  }
}

export function roleStatements(service: string, spec: RoleSpec): string[] {
  const app = quoteIdent(`${service}_app`);
  const relay = quoteIdent(`${service}_outbox_relay`);
  const maintenance = quoteIdent(`${service}_maintenance`);
  const outbox = quoteIdent(spec.outboxTable ?? 'outbox');
  const statements = [
    `GRANT SELECT ON ${outbox} TO ${relay};`,
    `GRANT UPDATE (sent_at) ON ${outbox} TO ${relay};`,
  ];
  if (spec.orderEventTable) {
    statements.push(`REVOKE UPDATE, DELETE ON ${quoteIdent(spec.orderEventTable)} FROM ${app};`);
  }
  for (const table of spec.maintenanceTables ?? []) {
    const ident = quoteIdent(table);
    statements.push(`GRANT MAINTAIN ON ${ident} TO ${maintenance};`);
    statements.push(`GRANT DELETE ON ${ident} TO ${maintenance};`);
  }
  // pgstattuple 설치와 그 실행 권한 주기는 슈퍼유저만 할 수 있다. 권한이 없으면(42501) 이 둘만 건너뛰고
  // 알림을 남기며 다른 오류는 잡지 않는다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
  statements.push(
    [
      'DO $$ BEGIN',
      '  CREATE EXTENSION IF NOT EXISTS pgstattuple;',
      `  GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO ${maintenance};`,
      'EXCEPTION WHEN insufficient_privilege THEN',
      "  RAISE NOTICE 'pgstattuple 설치·실행 권한 주기를 건너뛴다: %', SQLERRM;",
      'END $$;',
    ].join('\n'),
  );
  return statements;
}

const readApplied = async (client: MigrationClient): Promise<AppliedMigration[]> => {
  // rollback_floor 칸은 되돌리기 하한이 생긴 뒤의 실행기가 더한다. 칸이 없는 표도 읽으려고 칸 이름을 적지 않는다
  const result = await client.query(`SELECT * FROM ${MIGRATION_LEDGER} ORDER BY applied_at, name`);
  return result.rows.map((row) => ({
    name: String(row.name),
    checksum: String(row.checksum),
    ...(typeof row.rollback_floor === 'string' ? { rollbackFloor: row.rollback_floor } : {}),
  }));
};

const insertApplied = async (client: MigrationClient, file: MigrationFile): Promise<void> => {
  await client.query(`INSERT INTO ${MIGRATION_LEDGER} (name, checksum, rollback_floor) VALUES ($1, $2, $3)`, [file.name, file.checksum, file.rollbackFloor ?? null]);
};

/** 되돌리기로 끝낸 실행이 남기는 한 줄 */
const rollbackLine = (ahead: readonly string[], fileCount: number): string => {
  const rest = ahead.length - AHEAD_NAMES_IN_LOG;
  const names = ahead.slice(0, AHEAD_NAMES_IN_LOG).join(', ') + (rest > 0 ? ` 외 ${rest}개` : '');
  return `[rollback] DB가 이 이미지보다 ${ahead.length}개 앞서 있다(${names}). 이미지의 ${fileCount}개는 모두 같아 앱만 되돌린다. 마이그레이션·역할 SQL·훅을 건너뛴다`;
};

/** attempt번째(0부터) 다시 시도하기 전에 쉴 시간. 정해 둔 간격이 모자라면 마지막 값을 쓴다 */
const retryDelayAt = (delays: readonly number[], attempt: number): number => delays[Math.min(attempt, delays.length - 1)] ?? 0;

const acquireLock = async (client: MigrationClient, options: Required<Pick<RunMigrationsOptions, 'lockTimeoutMs' | 'maxLockRetries' | 'retryDelayMs' | 'sleep'>>): Promise<void> => {
  await client.query(`SET lock_timeout = '${options.lockTimeoutMs}ms'`);
  for (let attempt = 0; attempt <= options.maxLockRetries; attempt += 1) {
    const result = await client.query('SELECT pg_try_advisory_lock($1, $2)', [MIGRATION_LOCK_CLASS, MIGRATION_LOCK_OBJECT]);
    const row = result.rows[0];
    const locked = Boolean(row?.locked ?? row?.pg_try_advisory_lock ?? (row ? Object.values(row)[0] : false));
    if (locked) return;
    if (attempt < options.maxLockRetries) {
      await options.sleep(retryDelayAt(options.retryDelayMs, attempt));
    }
  }
  throw new MigrationError('LOCK_BUSY', LOCK_MESSAGE);
};

const releaseLock = async (client: MigrationClient): Promise<void> => {
  await client.query('SELECT pg_advisory_unlock($1, $2)', [MIGRATION_LOCK_CLASS, MIGRATION_LOCK_OBJECT]).catch(() => undefined);
};

const adoptLegacy = async (
  client: MigrationClient,
  files: MigrationFile[],
  legacy: NonNullable<RunMigrationsOptions['legacy']>,
): Promise<AppliedMigration[]> => {
  const byName = new Map(files.map((file) => [file.name, file]));
  let names: string[];
  try {
    if (legacy.kind === 'name') {
      const table = quoteIdent(legacy.table);
      const result = await client.query(`SELECT name FROM ${table} ORDER BY name`);
      names = result.rows.map((row) => String(row.name));
    } else {
      if (legacy.table !== 'drizzle.__drizzle_migrations') {
        throw new MigrationError('ADOPTION_MISMATCH', `모르는 drizzle 이관 표: ${legacy.table}`);
      }
      const result = await client.query('SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at');
      const byWhen = new Map(files.filter((file) => file.when !== undefined).map((file) => [file.when as number, file.name]));
      names = result.rows.map((row) => {
        const name = byWhen.get(Number(row.created_at));
        if (!name) throw new MigrationError('ADOPTION_MISMATCH', `drizzle 적용 시각을 journal에서 찾지 못했다: ${String(row.created_at)}`);
        return name;
      });
    }
  } catch (error) {
    if (error instanceof MigrationError) throw error;
    if (sqlState(error) === '42P01') return [];
    throw new MigrationError('ADOPTION_MISMATCH', '기존 적용 기록을 읽지 못했다', { cause: error });
  }
  const adopted: AppliedMigration[] = [];
  for (const [index, name] of names.entries()) {
    const file = byName.get(name);
    if (!file || file.name !== files[index]?.name) {
      throw new MigrationError('ADOPTION_MISMATCH', `기존 적용 기록이 파일 순서와 다르다: ${name}`, { file: name });
    }
    adopted.push({ name: file.name, checksum: file.checksum });
  }
  // 칸을 더하기 전에 돈다. 옛 기록에는 하한도 없으므로 두 칸만 넣는다
  for (const row of adopted) {
    await client.query(`INSERT INTO ${MIGRATION_LEDGER} (name, checksum) VALUES ($1, $2)`, [row.name, row.checksum]);
  }
  return adopted;
};

interface TransactionTiming {
  lockTimeoutMs: number;
  statementTimeoutMs: number;
  maxLockRetries: number;
  retryDelayMs: readonly number[];
  sleep: (ms: number) => Promise<void>;
}

const readRolesFile = async (path: string): Promise<{ name: string; sql: string }> => {
  const name = basename(path);
  try {
    return { name, sql: await readFile(path, 'utf8') };
  } catch (error) {
    throw new MigrationError('BAD_FILE_NAME', `역할 SQL 파일을 읽지 못했다: ${name}`, { file: name, cause: error });
  }
};

/** 문장 실패를 파일 이름과 문장 번호를 단 MigrationError로 바꾼다. 시간 초과 둘(57014·55P03)에는 원인(cause)을 싣지 않는다 */
const statementError = (name: string, statement: number, error: unknown): MigrationError => {
  const code = sqlState(error);
  if (code === '57014') return new MigrationError('STATEMENT_TIMEOUT', `file ${name}: 57014 (statement ${statement})`, { file: name, statement });
  if (code === '55P03') return new MigrationError('LOCK_TIMEOUT', `file ${name}: 55P03 (statement ${statement})`, { file: name, statement });
  return new MigrationError('STATEMENT_FAILED', `file ${name}: ${code ?? 'UNKNOWN'} (statement ${statement})`, { file: name, statement, cause: error });
};

/**
 * SQL 한 덩이를 트랜잭션 하나로 적용한다. 문장 잠금 시간 초과(55P03)는 정해 둔 간격으로 다시 시도하고,
 * 그 밖의 실패는 되돌린 뒤 파일 이름을 단 MigrationError로 던진다. `inside`는 같은 트랜잭션 안에서 커밋 직전에 부른다(적용 기록 넣기)
 */
const applyInTransaction = async (
  client: MigrationClient,
  name: string,
  sql: string,
  inside: (() => Promise<void>) | undefined,
  t: TransactionTiming,
): Promise<void> => {
  for (let attempt = 0; ; attempt += 1) {
    await client.query('BEGIN');
    try {
      await client.query(`SET LOCAL lock_timeout = '${t.lockTimeoutMs}ms'`);
      await client.query(`SET LOCAL statement_timeout = '${t.statementTimeoutMs}ms'`);
      await client.query(sql);
      if (inside) await inside();
      await client.query('COMMIT');
      return;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      const code = sqlState(error);
      if (code === '55P03' && attempt < t.maxLockRetries) {
        await t.sleep(retryDelayAt(t.retryDelayMs, attempt));
        continue;
      }
      throw statementError(name, 1, error);
    }
  }
};

/**
 * 트랜잭션 밖 파일의 문장을 하나씩 적용한다. 잠금 시간 초과(55P03)는 그 문장만 정해 둔 간격으로 다시 시도하고,
 * 그 밖의 실패는 문장 번호를 단 MigrationError로 던진다. 앞 문장은 되돌리지 않으며, 적용 기록은 부르는 쪽이 넣는다
 */
const applyWithoutTransaction = async (client: MigrationClient, file: MigrationFile, t: TransactionTiming): Promise<void> => {
  await client.query(`SET lock_timeout = '${t.lockTimeoutMs}ms'`);
  await client.query(`SET statement_timeout = '${t.statementTimeoutMs}ms'`);
  for (const [index, statement] of file.statements.entries()) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await client.query(statement);
        break;
      } catch (error) {
        if (sqlState(error) !== '55P03' || attempt >= t.maxLockRetries) throw statementError(file.name, index + 1, error);
        await t.sleep(retryDelayAt(t.retryDelayMs, attempt));
      }
    }
  }
};

/** 적용하지 않고 대기 파일만 알린다. 연결이 없거나 적용 기록 표가 없으면 빈 DB로 본다 */
const dryRunMigrations = async (client: MigrationClient | undefined, files: MigrationFile[], log: (message: string) => void): Promise<RunMigrationsResult> => {
  const logFile = (file: MigrationFile) => {
    log(`[dry-run] ${file.name} (${file.noTransaction ? `no-transaction, ${file.statements.length}문장` : 'transaction'})`);
  };
  if (!client) {
    log('[dry-run] 빈 DB 가정: 적용 기록을 읽지 않는다');
    for (const file of files) logFile(file);
    return { applied: [], adopted: [], pending: files.map((file) => file.name), ahead: [], dryRun: true };
  }
  let pendingFiles: MigrationFile[];
  let ahead: string[] = [];
  try {
    // 드라이런은 기록 표를 읽기만 한다. BEGIN·INSERT·잠금·역할 SQL·훅은 하지 않는다(계획 F-09-2 §3.5).
    const appliedRows = await readApplied(client);
    const plan = planMigrations(files, appliedRows);
    pendingFiles = plan.pending;
    ahead = plan.ahead.map((row) => row.name);
    log(`[dry-run] 적용 기록을 읽었다: 적용 ${appliedRows.length}개, 대기 ${pendingFiles.length}개`);
  } catch (error) {
    // 기록 표가 없으면(42P01) 빈 DB로 본다. 그 밖의 오류(체크섬 불일치 등)는 숨기지 않는다.
    if (sqlState(error) !== '42P01') throw error;
    log('[dry-run] 빈 DB 가정: 적용 기록 표가 없어 모든 파일을 대기로 본다');
    pendingFiles = files;
  }
  if (ahead.length > 0) log(`[dry-run] ${rollbackLine(ahead, files.length)}`);
  for (const file of pendingFiles) logFile(file);
  return { applied: [], adopted: [], pending: pendingFiles.map((file) => file.name), ahead, dryRun: true };
};

export async function runMigrations(options: RunMigrationsOptions): Promise<RunMigrationsResult> {
  const files = await readMigrationFiles(options.dir);
  const dryRun = options.dryRun ?? false;
  const log = options.log ?? (() => undefined);
  if (dryRun) return dryRunMigrations(options.client, files, log);
  if (!options.client) throw new MigrationError('CLIENT_REQUIRED', '마이그레이션 연결이 필요하다');
  const client = options.client;
  const lockTimeoutMs = options.lockTimeoutMs ?? 3000;
  const statementTimeoutMs = options.statementTimeoutMs ?? 30000;
  const maxLockRetries = options.maxLockRetries ?? 5;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAYS;
  const sleep = options.sleep ?? sleepDefault;
  const timing: TransactionTiming = { lockTimeoutMs, statementTimeoutMs, maxLockRetries, retryDelayMs, sleep };
  // 역할 SQL은 잠금을 잡기 전에 읽어, 파일이 없으면 DB를 건드리지 않고 멈춘다
  const roles = options.rolesFile === undefined ? undefined : await readRolesFile(options.rolesFile);

  await acquireLock(client, { lockTimeoutMs, maxLockRetries, retryDelayMs, sleep });
  const applied: string[] = [];
  const adopted: string[] = [];
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${MIGRATION_LEDGER} (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`,
    );
    let rows = await readApplied(client);
    if (rows.length === 0 && options.legacy) {
      const adoptedRows = await adoptLegacy(client, files, options.legacy);
      adopted.push(...adoptedRows.map((row) => row.name));
      rows = adoptedRows;
    }
    const plan = planMigrations(files, rows);
    if (plan.ahead.length > 0) {
      // 새 판의 파드가 아직 돌 수 있어 옛 역할 SQL도 훅도 돌리지 않는다(ADR-0467 결정 2)
      const ahead = plan.ahead.map((row) => row.name);
      log(rollbackLine(ahead, files.length));
      return { applied, adopted, pending: [], ahead, dryRun: false };
    }
    const pending = [...plan.pending];
    if (pending.length > 0) await client.query(`ALTER TABLE ${MIGRATION_LEDGER} ADD COLUMN IF NOT EXISTS rollback_floor text`);
    for (const file of pending) {
      if (file.noTransaction) {
        await applyWithoutTransaction(client, file, timing);
        await insertApplied(client, file);
        applied.push(file.name);
        continue;
      }

      await applyInTransaction(client, file.name, file.sql, () => insertApplied(client, file), timing);
      applied.push(file.name);
    }
    if (applied.length > 0 && options.afterMigrate) await options.afterMigrate(client);
    if (roles) await applyInTransaction(client, roles.name, roles.sql, undefined, timing);
    const pendingNames = files.filter((file) => !rows.some((row) => row.name === file.name) && !applied.includes(file.name)).map((file) => file.name);
    return { applied, adopted, pending: pendingNames, ahead: [], dryRun: false };
  } catch (error) {
    if (error instanceof MigrationError) {
      log(error.message);
      throw error;
    }
    const wrapped = new MigrationError('STATEMENT_FAILED', '마이그레이션을 적용하지 못했다', { cause: error });
    log(wrapped.message);
    throw wrapped;
  } finally {
    await releaseLock(client);
  }
}
