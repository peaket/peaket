// inv 표·사용자 DDL 시험(docs/data.md '부정 예매 사후 조사의 표', docs/streaming.md §6.4 ST-T24, F-04-10).
// [ASVS v5.0.0-13.2.2] 최소 권한.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { statementsOf } from '../src/migrate.js';
import { ingestRankOf } from '../src/records.js';

const DIR = fileURLToPath(new URL('../../../data/clickhouse/inv', import.meta.url));
const read = (name: string) => readFileSync(fileURLToPath(new URL(`../../../data/clickhouse/inv/${name}`, import.meta.url)), 'utf8');
const tables = read('0001_inv_tables.sql');
const users = read('0002_inv_users.sql');

const TABLES: Record<string, string> = {
  'inv.inv_request': '(event_id, request_id)',
  'inv.inv_step': '(event_id, source_key)',
  'inv.inv_behavior': '(event_id, event_key)',
  'inv.inv_link': '(event_id, kind, value, account_id, pid, journey_id)',
};

describe('inv 표 넷과 권한', () => {
  test('ST-T24 ④ 표 넷은 회차 파티션·retain_until·TTL 보조를 갖는다', () => {
    for (const [name, order] of Object.entries(TABLES)) {
      const at = tables.indexOf(`CREATE TABLE IF NOT EXISTS ${name}`);
      expect(at, name).toBeGreaterThanOrEqual(0);
      const body = tables.slice(at, tables.indexOf(';', at));
      expect(body).toContain('ENGINE = ReplicatedReplacingMergeTree(ingest_rank)');
      expect(body).toContain('PARTITION BY event_id');
      expect(body).toContain(`ORDER BY ${order}`);
      expect(body).toContain('retain_until');
      expect(body).toContain('ingested_at');
      expect(body).toContain('TTL toDate(retain_until) + INTERVAL 30 DAY DELETE');
    }
    // 표마다 정본의 칸이 있다
    expect(tables).toContain('request_id');
    expect(tables).toContain('edge_bot_labels');
    expect(tables).toContain('source_key');
    expect(tables).toContain('payment_method_ref');
    expect(tables).toContain('pointer_entropy');
    expect(tables).toContain('first_seen_at');
    expect(tables).toContain('inv.inv_ingest_progress');
    expect(tables).toContain('ingest_rank');
  });

  test('ST-T24 ③ 표 넷과 사용자의 권한이 최소 권한이다', () => {
    const sql = users.replace(/\s+/g, ' ');
    expect(sql).toContain('CREATE USER IF NOT EXISTS inv_ingest');
    expect(sql).toContain('CREATE USER IF NOT EXISTS inv_reader');
    expect(sql).toContain('CREATE USER IF NOT EXISTS inv_purger');
    expect(sql).toContain("CREATE SETTINGS PROFILE IF NOT EXISTS inv_reader_profile SETTINGS readonly = 1, max_execution_time = 60, max_memory_usage = 4294967296");
    // 권한 줄 전체를 못박는다. 표 하나에 넓은 권한을 더하거나 다른 DB에 권한을 주면 실패한다
    const grants = users
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('GRANT '));
    expect(grants).toEqual([
      'GRANT INSERT ON inv.* TO inv_ingest;',
      'GRANT SELECT ON inv.* TO inv_reader;',
      'GRANT ALTER TABLE ON inv.* TO inv_purger;',
    ]);
    expect(sql).not.toMatch(/GRANT\s+ALL/);
    expect(sql).not.toContain('ON *.*');
    expect(sql).not.toContain('GRANT SELECT ON inv.* TO inv_ingest');
    expect(sql).not.toContain('GRANT INSERT ON inv.* TO inv_reader');
    expect(sql).not.toContain('GRANT SELECT ON inv.* TO inv_purger');
    expect(sql).not.toContain('GRANT INSERT ON inv.* TO inv_purger');
  });
});

// docs/data.md '적재 진행 표', ADR-0464 결정 1·2·3·6. 식은 ADR의 글자다. 실제 병합 결과는 통합 시험 ⑭-3이 본다.
describe('적재 진행 표의 판 칸', () => {
  const LATEST_RANK = 'bitNot(toUInt64(3471292800000 - toUnixTimestamp64Milli(ingested_at)))';
  const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
  const createOf = (name: string) => statementsOf(tables).find((s) => s.startsWith(`CREATE TABLE IF NOT EXISTS ${name} `)) ?? '';

  test('ST-T21 ⑭-1 진행 표의 판 칸은 늦을수록 크고 조사 기록 네 표와 반대다', () => {
    // 새 클러스터용 표(0001)와 이미 있는 표를 올리는 이전(0004)이 같은 기본값을 쓴다
    const create = flat(createOf('inv.inv_ingest_progress'));
    expect(create).toContain(`, ingest_rank UInt64 DEFAULT ${LATEST_RANK} )`);
    expect(create).toContain(', ingested_at DateTime64(3), read_to DateTime64(3) DEFAULT toDateTime64(0, 3), ');
    expect(create).toContain('ReplacingMergeTree(ingest_rank)');

    const name = '0004_inv_ingest_progress_latest.sql';
    expect(readdirSync(DIR)).toContain(name);
    const alters = statementsOf(read(name)).map(flat);
    expect(alters).toHaveLength(1);
    const alter = alters[0]!;
    expect(alter.startsWith("ALTER TABLE inv.inv_ingest_progress ON CLUSTER '{cluster}' ")).toBe(true);
    expect(alter).toContain('ADD COLUMN IF NOT EXISTS read_to DateTime64(3) DEFAULT toDateTime64(0, 3) AFTER ingested_at');
    expect(alter).toMatch(/MODIFY COLUMN ingest_rank (UInt64 )?DEFAULT /);
    expect(alter.endsWith(`DEFAULT ${LATEST_RANK}`)).toBe(true);
    // 이전 실행기는 모든 파일을 매번 다시 돌린다. 행이나 표를 없애는 문장이 있으면 안 된다
    expect(alter).not.toMatch(/\b(DROP|RENAME|DELETE|TRUNCATE|UPDATE)\b/i);

    // 조사 기록 네 표는 작업자가 값을 넣는 칸 그대로다(먼저 온 행을 남긴다)
    for (const table of Object.keys(TABLES)) expect(flat(createOf(table)), table).toMatch(/, ingest_rank UInt64 \) ENGINE = /);
    // 네 표에 작업자가 넣는 값은 2^64 - 1에서 적재 시각을 뺀 것이라 이를수록 크다
    expect(ingestRankOf(1_797_000_000_123)).toBe(String(2n ** 64n - 1n - 1_797_000_000_123n));
    const others = readdirSync(DIR)
      .filter((f) => f.endsWith('.sql'))
      .flatMap((f) => statementsOf(read(f)))
      .filter((s) => /^ALTER TABLE/.test(s) && !/^ALTER TABLE inv\.inv_ingest_progress\b/.test(s));
    expect(others).toEqual([]);
  });
});
