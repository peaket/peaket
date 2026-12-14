// 반려 사유 범주 마이그레이션의 글 시험(F-07-9-partner-result, settlement §13 J-T45 ⑤⑥, ADR-0460 결정 3·4, 계획 §3.2).
// 번호는 합치기 직전에 바뀔 수 있어 이름 뒷부분으로 찾는다. 실제 PostgreSQL에서의 권한·CHECK·옛 행은 test-int/f079-partner-result.int.test.ts가 본다.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
const SUFFIX = '_seller_profile_decision_reason_category.sql';

/** 주석을 뺀 문장 목록(공백은 한 칸으로 줄인다). 파일이 없으면 단언이 실패한다 */
function statements(): { tag: string; list: string[] } {
  const names = readdirSync(dir).filter((n) => n.endsWith(SUFFIX));
  expect(names, `${SUFFIX}로 끝나는 마이그레이션`).toHaveLength(1);
  const list = readFileSync(`${dir}${names[0]!}`, 'utf8')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return { tag: names[0]!.slice(0, -4), list };
}

describe('J-T45 반려 사유 범주 마이그레이션', () => {
  test('J-T45 ⑥ 비울 수 있는 칸을 더하고 지금 있는 행을 고치는 문장이 없다', () => {
    const { tag, list } = statements();
    const journal = JSON.parse(readFileSync(`${dir}meta/_journal.json`, 'utf8')) as { entries: { tag: string }[] };
    expect(journal.entries.map((e) => e.tag)).toContain(tag);

    const add = list.filter((s) => /\badd column\b/i.test(s));
    expect(add).toHaveLength(1);
    expect(add[0]).toMatch(/^alter table "seller_profile_change" add column (if not exists )?"decision_reason_category" text$/i);
    expect(list.filter((s) => /^(with|update|insert|delete|merge|truncate|do)\b/i.test(s))).toEqual([]);
  });

  test('J-T45 ⑤ 파트너 역할의 표 전체 읽기를 거둔 뒤 보일 칸 일곱만 읽게 하고 글·결정자·감사 칸은 주지 않는다 [ASVS v5.0.0-8.2.3]', () => {
    const { list } = statements();
    const revokeAt = list.findIndex((s) => /^revoke select on "seller_profile_change" from core_partner$/i.test(s));
    const grantAt = list.findIndex((s) => /^grant\b.*\bto core_partner$/i.test(s));
    expect(revokeAt).toBeGreaterThanOrEqual(0);
    expect(grantAt).toBeGreaterThan(revokeAt);
    const grants = list.filter((s) => /^grant\b.*\bcore_partner\b/i.test(s));
    expect(grants).toHaveLength(1);
    const columns = /^grant select \(([^)]*)\) on "seller_profile_change" to core_partner$/i.exec(grants[0]!)?.[1];
    expect(columns?.split(',').map((c) => c.trim().replaceAll('"', '')).sort()).toEqual(['changes', 'decided_at', 'decision_reason_category', 'id', 'promoter_id', 'requested_at', 'status']);
  });
});
