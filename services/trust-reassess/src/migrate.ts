// trust 원시 표 이전 실행기(data/clickhouse/trust/0001_behavior_raw.sql, F-04-21-trust).
// 파일은 운영 모양(ON CLUSTER '{cluster}', ReplicatedMergeTree)이다. 한 대짜리 ClickHouse(local·ci)면 topology 'single'로
// ON CLUSTER 구를 지우고 MergeTree로 바꾼다. 그때 표에 중복 거르기 창을 켠다(복제 표는 기본으로 켜져 있다,
// services/ops-rt/src/migrate.ts와 같은 규칙, 서비스끼리 import하지 않는다).
// 표 단위 INSERT 권한(0002_trust_raw_grants.sql)은 trust_raw_writer가 생긴 뒤에만 적용할 수 있어 여기서 적용하지 않는다.
// 적용 차례는 data/clickhouse/trust/README.md에 있다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Topology = 'single' | 'cluster';

/** 적용하는 파일 하나(0002는 사용자 생성 뒤 시험 조립·배포가 따로 적용한다) */
export const TRUST_TABLE_MIGRATION = '0001_behavior_raw.sql';

/** 파일 하나를 문장으로 나눈다(줄 끝의 ';'). 주석 줄은 지운다 */
export function statementsOf(sql: string): string[] {
  const body = sql
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('--'))
    .join('\n');
  return body
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 한 대짜리 ClickHouse에 맞춘다 */
export function forTopology(stmt: string, topology: Topology): string {
  if (topology === 'cluster') return stmt;
  let s = stmt.replace(/\s+ON CLUSTER '\{cluster\}'/g, '');
  if (/ENGINE = ReplicatedMergeTree/.test(s)) {
    s = s.replace(/ENGINE = ReplicatedMergeTree/, 'ENGINE = MergeTree');
    s = /\bSETTINGS\b/.test(s) ? s : `${s}\nSETTINGS non_replicated_deduplication_window = 1000`;
  }
  return s;
}

/** 표 DDL 파일 하나의 문장 목록 */
export function migrationStatements(dir: string, topology: Topology): string[] {
  return statementsOf(readFileSync(join(dir, TRUST_TABLE_MIGRATION), 'utf8')).map((s) => forTopology(s, topology));
}

export async function migrateTrust(exec: (sql: string) => Promise<unknown>, dir: string, topology: Topology): Promise<number> {
  const stmts = migrationStatements(dir, topology);
  for (const s of stmts) await exec(s);
  return stmts.length;
}
