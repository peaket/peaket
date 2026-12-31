// FX-T24 행동 요약은 계정을 잇지 않는다(ADR-0173 결정 5, docs/features/forensic-replay.md §6.7.2, CLEANUP-ops-4).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { type ClickHouseRows, loadClusterInput } from '../src/clickhouse.js';
import { computeClusters } from '../src/cluster.js';

/** 펼친 계정 하나의 세션만 보이는 부품. 행동 값을 보이는 자리는 여기뿐이다(ADR-0173 결정 5, FX-T25) */
const ONE_ACCOUNT_VIEW = 'MemberJourneys.tsx';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));

/** 행동 표만 값이 다른 조사 저장소. 물은 질의를 모두 남긴다. 결제 수단 하나를 두 계정이 쓰고, 다른 10계정은 행동만 비슷하다 */
function store(behaviorOf: (i: number) => number) {
  const asked: string[] = [];
  const similar = Array.from({ length: 10 }, (_, i) => `beh${i}`);
  const reader: ClickHouseRows = {
    rows: async (sql: string) => {
      asked.push(sql);
      if (sql.includes('inv_behavior')) return similar.map((a, i) => ({ account_id: a, pointer_entropy: behaviorOf(i) })) as never;
      if (sql.includes('FROM inv.inv_link')) return ['pay-a', 'pay-b'].map((a) => ({ kind: 'PAYMENT_METHOD', value: 'pm-1', account_id: a, journey_id: `j-${a}`, first_seen_at: 0, last_seen_at: 0 })) as never;
      if (sql.includes('FROM inv.inv_step'))
        return [...similar, 'pay-a', 'pay-b'].map((a, i) => ({ account_id: a, journey_id: `j-${a}`, step: 'SALE', ts: 1_000 + i * 60_000, queue_entry_id: '', seat_ids: [`s-${i}`], order_id: `o-${i}`, purchase_session_id: '', payment_method_ref: '', ref_missing: 0, ticket_id: '', source_key: `k-${i}`, result: '' })) as never;
      return [] as never;
    },
  };
  return { asked, reader };
}
const cluster = async (behaviorOf: (i: number) => number) => {
  const s = store(behaviorOf);
  const input = await loadClusterInput(s.reader, { eventId: '11111111-1111-7111-8111-111111111111', frozenAtMs: 10_000_000, rangeFromMs: null, saleStartMs: 0, limitPerPerson: 4, snapshotVersion: 1 });
  return { asked: s.asked, out: computeClusters(input) };
};

/** openapi 스키마 하나와 그것이 가리키는 스키마의 글(가리킴은 끝까지 따라간다) */
function schemaText(names: readonly string[]): string {
  const text = readFileSync(join(REPO, 'docs/api/openapi.yaml'), 'utf8').replaceAll('\r\n', '\n');
  const seen = new Map<string, string>();
  const visit = (name: string): void => {
    if (seen.has(name)) return;
    const from = text.indexOf(`\n    ${name}:`);
    expect(from, `${name} 스키마`).toBeGreaterThan(0);
    const rest = text.slice(from + 1);
    const next = /\n {4}[A-Za-z][\w]*:/.exec(rest);
    const body = rest.slice(0, next?.index ?? rest.length);
    seen.set(name, body);
    for (const m of body.matchAll(/#\/components\/schemas\/(\w+)/g)) visit(m[1]!);
  };
  names.forEach(visit);
  return [...seen.values()].join('\n').replace(/description: "(?:[^"\\]|\\.)*"/g, '');
}

test('FX-T24 약한 연결 하나뿐인 두 계정도, 행동만 비슷한 10계정도 묶이지 않고, 행동 값을 모두 바꿔도 결과 지문과 점수 범주가 같으며, 후보 질의·응답·화면에 계정끼리 견준 행동 값이 없다', async () => {
  const same = await cluster(() => 3.1);
  const changed = await cluster((i) => i * 17.7);
  expect(same.asked.length).toBeGreaterThanOrEqual(3);
  for (const sql of [...same.asked, ...changed.asked]) expect(sql).not.toMatch(/inv_behavior|pointer|entropy|scroll/i);
  expect(same.out.clusters.filter((c) => c.accounts.length > 1)).toEqual([]);
  expect(changed.out.resultFingerprint).toBe(same.out.resultFingerprint);
  expect(changed.out.clusters.map((c) => c.scoreBand)).toEqual(same.out.clusters.map((c) => c.scoreBand));

  // 후보 묶음·사건 상세·그래프·승인 요약 응답
  expect(schemaText(['FraudCluster', 'FraudCaseDetail', 'FraudCaseGraph', 'FraudCaseSummary'])).not.toMatch(/behavior|similar|entropy|pointer/i);
  // 조사 화면(SCR-069·071)
  const pages = readdirSync(join(REPO, 'apps/console-host/src/pages')).filter((d) => d.startsWith('investigation'));
  expect(pages.length).toBeGreaterThan(0);
  for (const page of pages)
    for (const f of readdirSync(join(REPO, 'apps/console-host/src/pages', page), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.tsx?$/.test(e.name)))
      expect(readFileSync(join(f.parentPath, f.name), 'utf8'), f.name).not.toMatch(f.name === ONE_ACCOUNT_VIEW ? /유사도|similarit/i : /유사도|similarit|pointerEntropy|behaviorSummary/i);
});
