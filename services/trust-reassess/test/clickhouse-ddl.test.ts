// F-04-21-trust ClickHouse 정적 시험 — trust.behavior_raw DDL과 권한, 적용 차례.
// 정본: docs/streaming.md §5.4, docs/security/data-classification.md 행동 신호, 계획 §4.
// Docker 없이 SQL 글만 읽는다. 기준 트리에는 data/clickhouse/trust/가 없으므로 단언 실패로 끝난다.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const TRUST = `${ROOT}data/clickhouse/trust`;
const ANALYTICS = `${ROOT}data/clickhouse/analytics/0001_users.sql`;

const withoutComments = (sql: string) =>
  sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');

describe('F-04-21-trust ClickHouse DDL', () => {
  test('F-04-21 ⑩ [ASVS v5.0.0-16.3.3] DDL은 journeyId 열이 없고 ORDER BY·PARTITION·30일 TTL·쓰기 권한을 지킨다', () => {
    const table = `${TRUST}/0001_behavior_raw.sql`;
    const grants = `${TRUST}/0002_trust_raw_grants.sql`;
    const readme = `${TRUST}/README.md`;

    expect(existsSync(table), '0001_behavior_raw.sql이 아직 없다').toBe(true);
    expect(existsSync(grants), '0002_trust_raw_grants.sql이 아직 없다').toBe(true);
    expect(existsSync(readme), 'data/clickhouse/trust/README.md가 아직 없다').toBe(true);
    if (!existsSync(table) || !existsSync(grants) || !existsSync(readme)) return;

    const ddl = readFileSync(table, 'utf8');
    const body = withoutComments(ddl);
    // 개인정보: 행동 신호 여정 ID를 원시 표에 싣지 않는다.
    expect(body).not.toMatch(/journey/i);
    expect(body).toMatch(/CREATE TABLE IF NOT EXISTS trust\.behavior_raw/);
    expect(body).toMatch(/ORDER BY\s*\(\s*event_id\s*,\s*ts\s*\)/i);
    expect(body).toMatch(/PARTITION BY\s+toYYYYMMDD\s*\(\s*ts\s*\)/i);
    expect(body).toMatch(/TTL\b[^;]*INTERVAL\s+30\s+DAY/i);
    expect(body).toMatch(/ENGINE\s*=\s*ReplicatedMergeTree/);
    for (const column of [
      'event_id',
      'event_key',
      'pid',
      'device_ref',
      'ref_missing',
      'screen',
      'net_class',
      'asn',
      'features_json',
      'ts',
      'received_at',
      'kafka_partition',
      'kafka_offset',
      'loaded_at',
    ]) {
      expect(body, `칸 ${column}`).toMatch(new RegExp(`\\b${column}\\b`));
    }

    const grant = withoutComments(readFileSync(grants, 'utf8'));
    expect(grant).toMatch(/GRANT\s+INSERT\s+ON\s+trust\.behavior_raw\s+TO\s+trust_raw_writer/i);
    // 쓰기 사용자에게 SELECT를 주지 않는다. 읽기 길은 다음 슬라이스에서 따로 정한다.
    expect(grant).not.toMatch(/GRANT\s+SELECT/i);

    // trust DB·사용자·데이터베이스 단위 INSERT는 analytics/0001이 먼저 만든다.
    expect(existsSync(ANALYTICS), 'analytics/0001_users.sql이 없다').toBe(true);
    if (existsSync(ANALYTICS)) {
      const users = withoutComments(readFileSync(ANALYTICS, 'utf8'));
      expect(users).toMatch(/CREATE DATABASE IF NOT EXISTS trust\b/);
      expect(users).toMatch(/CREATE USER IF NOT EXISTS trust_raw_writer\b/);
      expect(users).toMatch(/GRANT INSERT ON trust\.\* TO trust_raw_writer\b/);
      expect(users).not.toMatch(/GRANT SELECT ON trust\.\*/);
    }

    // 적용 차례: analytics/0001 → trust/0001 → trust/0002. 0002는 사용자가 생긴 뒤에만 돈다.
    const order = ['analytics/0001_users.sql', 'trust/0001_behavior_raw.sql', 'trust/0002_trust_raw_grants.sql'];
    const text = readFileSync(readme, 'utf8');
    const at = order.map((p) => text.indexOf(p));
    expect(at.every((i) => i >= 0), `README가 적용 차례를 적어야 한다: ${JSON.stringify(order)}`).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
});
