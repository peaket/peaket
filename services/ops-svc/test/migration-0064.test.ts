// F-04-15-graph-source ops 0064 마이그레이션(정적, LCH-310, F04G ③).
// 정본: docs/data.md fraud_graph_node, docs/features/forensic-replay.md §6.7.8, ADR-0171.
// [ASVS v5.0.0-8.2.3] 노드 ID 대응표·부분 유일 인덱스·사건 삭제 CASCADE·최소 권한.
// 파일이 아직 없으면(기준 트리) 빈 문자열로 읽어 내용 단언이 실패한다(모듈 적재 오류가 아니다).
// 실제 인덱스·CASCADE·권한의 실행 의미는 test-int/fraud-graph-node-store.int.test.ts가 실제 PostgreSQL에서 본다.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FILE = 'migrations/0064_fraud_graph_node.sql';
const sql = existsSync(join(ROOT, FILE)) ? readFileSync(join(ROOT, FILE), 'utf8') : '';
/** 줄 주석을 뺀 SQL 본문. 주석에 적힌 금지 낱말·값을 코드로 오해하지 않는다 */
const body = sql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim();
const lower = body.toLowerCase();
/** CREATE TABLE ... ; 본문만 */
const table = lower.match(/create\s+table[^;]*fraud_graph_node[^;]*/)?.[0] ?? '';

describe('F04G ③ 0064 연결 그래프 노드 표 마이그레이션(정적)', () => {
  test('F04G ③ [ASVS v5.0.0-8.2.3] 0064가 fraud_graph_node 표·여섯 종류·IP/비IP 값 규칙·CASCADE를 만든다', () => {
    expect(sql.trim(), `${FILE}이 있어야 한다`).not.toBe('');
    expect(table).toContain('create table if not exists fraud_graph_node');
    expect(table).toMatch(/\bcase_id\s+uuid\s+not null\s+references\s+fraud_case\s*\(\s*id\s*\)\s+on\s+delete\s+cascade/);
    expect(table).toMatch(/\bnode_id\s+uuid\s+not null/);
    expect(table).toMatch(/\bkind\s+text\s+not null/);
    expect(table).toMatch(/\bref_value\s+text\s+not null\s+default\s+''/);
    expect(table).toMatch(/\bsource_request_id\s+text\b/);
    expect(table).toMatch(/\bcreated_at\s+(?:timestamp\s+with\s+time\s+zone|timestamptz)\s+not null/);
    expect(table).toMatch(/primary\s+key\s*\(\s*case_id\s*,\s*node_id\s*\)/);
    // kind는 계약 여섯 종류만 받는다
    for (const kind of ['ACCOUNT', 'DEVICE', 'PAYMENT_METHOD', 'CONTACT', 'IP', 'ASN']) expect(table).toContain(`'${kind.toLowerCase()}'`);
    // IP는 가린 값이 없고 대표 요청 ID가 필수이며, 그 밖은 값이 있고 요청 ID가 없다
    expect(table).toMatch(/ref_value\s*=\s*''/);
    expect(table).toMatch(/source_request_id\s+is\s+not\s+null/);
    expect(table).toMatch(/ref_value\s*<>\s*''/);
    expect(table).toMatch(/source_request_id\s+is\s+null/);
    expect(table).toMatch(/'ip'/);
    expect(table).toMatch(/check\s*\(/);
  });

  test('F04G ③ [ASVS v5.0.0-8.2.3] 0064가 (사건,종류,값)과 (사건,대표요청) 부분 유일 인덱스를 만든다', () => {
    expect(sql.trim(), `${FILE}이 있어야 인덱스를 확인할 수 있다`).not.toBe('');
    expect(lower).toMatch(
      /create\s+unique\s+index\s+concurrently\s+if\s+not\s+exists\s+\w+\s+on\s+fraud_graph_node\s*\(\s*case_id\s*,\s*kind\s*,\s*ref_value\s*\)\s+where\s+kind\s*<>\s*'ip'/,
    );
    expect(lower).toMatch(
      /create\s+unique\s+index\s+concurrently\s+if\s+not\s+exists\s+\w+\s+on\s+fraud_graph_node\s*\(\s*case_id\s*,\s*source_request_id\s*\)\s+where\s+kind\s*=\s*'ip'/,
    );
    // 0063 선례(docs/devops.md §7.3): 새 빈 표라 동시 색인이 안전하다. 색인 정의는 그대로 두고 실행 방식만 바꾼다
    expect(lower.match(/create\s+unique\s+index\s+concurrently\s+if\s+not\s+exists\b/g) ?? []).toHaveLength(2);
    // 같은 사건·값은 한 행만 남고 IP는 대표 요청 ID로만 묶인다
    expect(lower).not.toMatch(/create\s+unique\s+index[^;]*on\s+fraud_graph_node\s*\(\s*case_id\s*,\s*kind\s*,\s*ref_value\s*\)\s*(?:;|$)/);
    expect(lower).not.toMatch(/create\s+unique\s+index[^;]*on\s+fraud_graph_node\s*\(\s*case_id\s*,\s*ref_value\s*\)/);
  });

  test('F04G ③ [ASVS v5.0.0-8.2.3] 0064는 ops_app에 SELECT·INSERT만 주고 기본 권한의 UPDATE·DELETE를 거두며 기존 표를 지우거나 조이지 않는다', () => {
    expect(sql.trim(), `${FILE}이 있어야 권한을 확인할 수 있다`).not.toBe('');
    expect(lower).toMatch(/grant\s+select\s*,\s*insert\s+on\s+fraud_graph_node\s+to\s+ops_app/);
    // 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 UPDATE·DELETE를 열어 두므로 0064가 명시적으로 거둔다
    expect(lower).toMatch(/revoke\s+update\s*,\s*delete\s+on\s+fraud_graph_node\s+from\s+ops_app/);
    expect(lower).not.toMatch(/grant\s+(?:all|update|delete|truncate)[^;]*on\s+fraud_graph_node/);
    // 파괴적 변경이 없다
    expect(lower).not.toMatch(/\bdrop\s+table\b/);
    expect(lower).not.toMatch(/\bdrop\s+column\b/);
    expect(lower).not.toMatch(/\balter\s+column\b/);
    expect(lower).not.toMatch(/\btruncate\b/);
    // 0063 선례와 docs/devops.md §7.3: 첫 줄 표시로 문장마다 자동 커밋에 보내고, 색인 둘은 표를 잠그지 않는 CONCURRENTLY로 만든다
    expect(sql.split('\n', 1)[0]?.trim()).toBe('-- peaket:no-transaction');
    expect(lower.match(/create\s+(?:unique\s+)?index\b/g) ?? []).toHaveLength(2);
    expect(lower.match(/create\s+(?:unique\s+)?index\s+concurrently\b/g) ?? []).toHaveLength(2);
    // 다른 사건 표의 계약을 이 묶음에서 바꾸지 않는다
    expect(lower).not.toMatch(/alter\s+table\s+fraud_case\b/);
  });
});
