// 회차 기준 자료 파일 싣기(docs/features/analytics.md §3.2 '싣는 방법·싣기 전 검사·형식 검사·기록과 경보', ASVS 5.2.1, F-04-6).
// 수집 폴더마다(INTAKE_TARGETS) JSONEachRow 파일(.json·.jsonl)을 짝이 되는 브론즈 표에 싣는다.
// 열 구조 밖의 칸이나 맞지 않는 줄이 하나라도 있으면 그 파일 전체를 싣지 않고(input_format_skip_unknown_fields = 0), 실은 파일은
// bronze.brz_intake_log(경로·ETag(SHA-256)·행 수·결과)에 남겨 다시 싣지 않는다. 수집 자리는 local의 폴더와 운영의 S3 수집 버킷(s3-intake.ts) 둘이다.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ClickHouseError, type ClickHouse } from './clickhouse.js';

/** 회차 기준 자료 크기 상한(50MB [가정], analytics §3.2 표) */
export const REF_MAX_BYTES = 50 * 1024 * 1024;
// ref-reserved-seat/는 core-svc가 purchase-svc에서 읽은 유보석이 바뀐 기록이다(ADR-0720)
// ops-forecast/는 ops-svc 수요 예측 줄(T-30분 예측을 남길 때 그 회차 줄 전부, ADR-0416 결정 5). 상한은 같은 50MB다
// ops-fraud-summary/는 ops-svc fraudSummaryJsonLines의 camelCase JSONEachRow 줄이다. snake_case 브론즈 칸으로 옮겨 싣는다(ADR-0470)
// ops-slo/는 판매 시작 시간대의 단계별 요청·실패·목표다(ADR-0726)
// ops-command/·ops-case/는 ops-svc 운영 명령과 CS 건이다(칸 이름이 브론즈와 같다, ADR-0703)
export const INTAKE_TARGETS = { 'ref-event': 'bronze.brz_ref_event', 'ref-seat-map': 'bronze.brz_ref_seat_map', 'ref-reserved-seat': 'bronze.brz_ref_reserved_seat', 'ops-forecast': 'bronze.brz_ops_forecast', 'ops-fraud-summary': 'bronze.brz_ops_fraud_summary', 'ops-command': 'bronze.brz_ops_command', 'ops-case': 'bronze.brz_ops_case', 'ops-slo': 'bronze.brz_slo_snapshot' } as const;
const EXT = /\.(json|jsonl)$/;
/** S3 키에서 접두사 뒤의 이름. 하위 접두사(/)와 낯선 글자가 든 키는 싣지 않는다 */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;

const FRAUD_SUMMARY_REASONS = new Set(['MACRO_BOT', 'QUEUE_BYPASS', 'CAPTCHA_BYPASS', 'ACCOUNT_LENDING', 'LIMIT_EVASION', 'OTHER']);
const FRAUD_SUMMARY_FIELDS = [
  ['eventId', 'event_id', 'string'],
  ['reasonCategory', 'reason_category', 'string'],
  ['caseCount', 'case_count', 'count'],
  ['appealRequestedAccounts', 'appeal_requested_accounts', 'count'],
  ['appealAcceptedAccounts', 'appeal_accepted_accounts', 'count'],
  ['objectionAcceptedAccounts', 'objection_accepted_accounts', 'count'],
  ['actionedAccounts', 'actioned_accounts', 'count'],
  ['actionedTickets', 'actioned_tickets', 'count'],
] as const;

/** 글자 칸은 비어 있지 않아야 하고(사유 분류는 정해 둔 값만), 수 칸은 0 이상 정수여야 한다 */
function isFraudSummaryValue(field: string, kind: 'string' | 'count', v: unknown): v is string | number {
  if (kind === 'count') return typeof v === 'number' && Number.isInteger(v) && v >= 0;
  if (typeof v !== 'string' || v === '') return false;
  return field !== 'reasonCategory' || FRAUD_SUMMARY_REASONS.has(v);
}

/** 요약 한 줄을 브론즈 칸 차례의 행으로 옮긴다. 칸이 모자라거나 남거나 값이 틀리면 null이다 */
function mapFraudSummaryRow(line: string): Record<string, string | number> | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const src = value as Record<string, unknown>;
  if (Object.keys(src).length !== FRAUD_SUMMARY_FIELDS.length) return null;
  const row: Record<string, string | number> = {};
  for (const [from, to, kind] of FRAUD_SUMMARY_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(src, from)) return null;
    const v = src[from];
    if (!isFraudSummaryValue(from, kind, v)) return null;
    row[to] = v;
  }
  return row;
}

/** fraudSummaryJsonLines의 camelCase JSONEachRow 줄을 브론즈 snake_case 칸으로 옮긴다. 모양이 틀리면 파일 전체를 거절한다(ADR-0470). */
function mapFraudSummaryBody(body: string): string | null {
  const lines = body.split('\n').filter((line) => line.trim() !== '');
  if (lines.length === 0) return '';
  const out: string[] = [];
  for (const line of lines) {
    const row = mapFraudSummaryRow(line);
    if (row === null) return null;
    out.push(JSON.stringify(row));
  }
  return `${out.join('\n')}\n`;
}

export const ensureIntakeLog = (ch: ClickHouse): Promise<void> =>
  ch.command(
    'CREATE TABLE IF NOT EXISTS bronze.brz_intake_log (path String, etag String, target String, rows UInt64, loaded_at DateTime64(3) DEFAULT now64(3), result String, reason String) ENGINE = MergeTree ORDER BY (path, loaded_at)',
  );

export interface IntakeOutcome {
  path: string;
  result: 'LOADED' | 'REJECTED' | 'SKIPPED';
  rows: number;
  reason: string;
}

/** 수집 자리의 파일 하나. etag가 있으면(S3) 내려받기 전에 이미 처리한 파일인지 안다 */
export interface IntakeFile {
  /** 하위 폴더(접두사) 뒤의 이름 */
  readonly name: string;
  readonly size: number;
  readonly etag?: string;
  /** 내용. 실을 수 없는 파일이면 IntakeRejected, 읽는 사이 바뀌었으면 IntakeChanged, 수집 자리가 답하지 않으면 그 밖의 오류를 던진다 */
  read(): Promise<string>;
}

export interface IntakeSource {
  list(sub: string): Promise<IntakeFile[]>;
}

/** 이 파일은 싣지 않는다. 까닭은 적재 기록에 남긴다 */
export class IntakeRejected extends Error {}
/** 목록을 본 뒤 파일이 바뀌거나 지워졌다. 다음 실행이 새 내용을 본다 */
export class IntakeChanged extends Error {}

/** 같은 내용이면 다시 봐도 결과가 같은 거절. S3 파일은 버킷에 남아 있으므로 10분마다 다시 내려받지 않는다 */
const PERMANENT_REASONS = new Set(['EXTENSION', 'TOO_LARGE', 'KEY', 'CHECKSUM_MISSING', 'INCOMPLETE', 'ENCODING', 'INVALID_ROW']);

/** 폴더 판(local·시험). 하위 폴더가 없으면 파일이 없는 것과 같다 */
export function folderIntake(dir: string): IntakeSource {
  return {
    async list(sub) {
      let names: string[];
      try {
        names = readdirSync(join(dir, sub)).sort();
      } catch {
        return [];
      }
      return names.flatMap((name) => {
        const full = join(dir, sub, name);
        const stat = statSync(full);
        return stat.isFile() ? [{ name, size: stat.size, read: async () => readFileSync(full, 'utf8') }] : [];
      });
    },
  };
}

export const loadIntakeDir = (ch: ClickHouse, dir: string): Promise<IntakeOutcome[]> => loadIntake(ch, folderIntake(dir));

/**
 * 수집 자리의 하위 폴더를 차례로 읽어 파일 단위로 싣는다.
 * 확장자·크기·이미 실은 내용을 먼저 보고, 한 줄이라도 틀리면 그 파일 전체를 거절한다.
 * 수집 자리나 ClickHouse가 답하지 않으면 던진다(빈 목록으로 보고 지나가지 않는다).
 */
export async function loadIntake(ch: ClickHouse, source: IntakeSource): Promise<IntakeOutcome[]> {
  await ensureIntakeLog(ch);
  const out: IntakeOutcome[] = [];
  for (const [sub, table] of Object.entries(INTAKE_TARGETS)) {
    const files = await source.list(sub);
    const known = files.some((f) => f.etag !== undefined) ? await processedFiles(ch, sub) : undefined;
    for (const f of files) {
      const before = f.etag === undefined ? undefined : known?.get(processedKey(`${sub}/${f.name}`, f.etag));
      out.push(await loadIntakeFile(ch, sub, table, f, before));
    }
  }
  return out;
}

/** 이미 결과가 정해진 파일을 찾는 열쇠(경로와 ETag) */
const processedKey = (path: string, etag: string): string => `${path} ${etag}`;

/** 내려받기 전에 이름과 크기만으로 거절할 까닭. 없으면 undefined다 */
function refusalBeforeRead(f: IntakeFile): string | undefined {
  if (f.etag !== undefined && !SAFE_NAME.test(f.name)) return 'KEY';
  if (!EXT.test(f.name)) return 'EXTENSION';
  if (f.size > REF_MAX_BYTES) return 'TOO_LARGE';
  return undefined;
}

/** 같은 경로·같은 내용을 이미 실었나(폴더 파일. S3 파일은 processedFiles가 미리 본다) */
async function alreadyLoaded(ch: ClickHouse, path: string, etag: string): Promise<boolean> {
  const seen = await ch.query<{ n: string }>("SELECT toString(count()) AS n FROM bronze.brz_intake_log WHERE path = {p:String} AND etag = {t:String} AND result = 'LOADED'", { p: path, t: etag });
  return Number(seen[0]?.n ?? 0) > 0;
}

/**
 * 파일 하나를 싣거나 거절한다. before는 앞 실행이 정한 결과(processedFiles의 값, 없으면 undefined)다.
 * 파일을 거절하는 까닭은 적재 기록에 남기고, 수집 자리나 적재 기록이 답하지 않으면 던진다.
 */
async function loadIntakeFile(ch: ClickHouse, sub: string, table: string, f: IntakeFile, before: string | undefined): Promise<IntakeOutcome> {
  const rel = `${sub}/${f.name}`;
  const skipped = (reason: string): IntakeOutcome => ({ path: rel, result: 'SKIPPED', rows: 0, reason });
  const reject = (reason: string, etag = f.etag ?? ''): Promise<IntakeOutcome> => record(ch, rel, etag, table, 0, 'REJECTED', reason);

  if (before === '') return skipped('ALREADY_LOADED');
  // 거절한 파일은 치울 때까지 실행마다 거절로 알린다(기록 줄은 더하지 않는다)
  if (before !== undefined) return { path: rel, result: 'REJECTED', rows: 0, reason: before };
  const refusal = refusalBeforeRead(f);
  if (refusal !== undefined) return reject(refusal);

  let body: string;
  try {
    body = await f.read();
  } catch (e) {
    if (e instanceof IntakeRejected) return reject(e.message);
    if (e instanceof IntakeChanged) return skipped('CHANGED');
    throw e;
  }
  // 폴더 파일은 ETag가 없어 내용의 SHA-256을 쓴다. 같은 경로·같은 내용을 이미 실었으면 다시 싣지 않는다
  const etag = f.etag ?? createHash('sha256').update(body).digest('hex');
  if (f.etag === undefined && (await alreadyLoaded(ch, rel, etag))) return skipped('ALREADY_LOADED');

  const payload = sub === 'ops-fraud-summary' ? mapFraudSummaryBody(body) : body;
  if (payload === null) return reject('INVALID_ROW', etag);
  // 줄이 없는 요약 파일은 넣을 것이 없어 0행으로 실은 것으로 남긴다
  if (sub === 'ops-fraud-summary' && payload === '') return record(ch, rel, etag, table, 0, 'LOADED', '');

  // 실은 뒤 기록을 남기기 전에 죽어도 다음 실행이 같은 파일을 두 번 싣지 않게, 파일마다 정한 표시로 ClickHouse가 거른다
  const token = createHash('sha256').update(`${rel} ${etag}`).digest('hex');
  let rows: number;
  try {
    rows = await ch.insertJsonEachRow(table, payload, { input_format_skip_unknown_fields: 0, input_format_allow_errors_num: 0, date_time_input_format: 'best_effort', insert_deduplication_token: token });
  } catch (e) {
    // 원문 줄은 남기지 않고 오류 번호만(기준 자료에 개인정보는 없지만 로그 크기를 막는다)
    return reject(e instanceof ClickHouseError ? `CLICKHOUSE_${e.code ?? e.status}` : 'ERROR', etag);
  }
  return record(ch, rel, etag, table, rows, 'LOADED', '');
}

/** 한 접두사에서 이미 결과가 정해진 파일: '경로 ETag' → 거절 까닭(실었으면 빈 글) */
async function processedFiles(ch: ClickHouse, sub: string): Promise<Map<string, string>> {
  const rows = await ch.query<{ path: string; etag: string; result: string; reason: string }>(
    'SELECT path, etag, result, reason FROM bronze.brz_intake_log WHERE startsWith(path, {p:String}) ORDER BY loaded_at',
    { p: `${sub}/` },
  );
  const out = new Map<string, string>();
  for (const r of rows) {
    if (r.result === 'LOADED') out.set(processedKey(r.path, r.etag), '');
    else if (PERMANENT_REASONS.has(r.reason)) out.set(processedKey(r.path, r.etag), r.reason);
  }
  return out;
}

async function record(ch: ClickHouse, path: string, etag: string, target: string, rows: number, result: IntakeOutcome['result'], reason: string): Promise<IntakeOutcome> {
  await ch.insertJsonEachRow('bronze.brz_intake_log', `${JSON.stringify({ path, etag, target, rows, result, reason })}\n`);
  return { path, result, rows, reason };
}
