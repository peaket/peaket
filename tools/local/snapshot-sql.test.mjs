// 호스트 개발 스택의 스냅샷 복원 SQL 손질(snapshot-sql.mjs). 스냅샷을 뜬 날과 복원하는 날이 달라도 붓기가 멈추지 않는지 본다(2026-12-21).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { copyTables, dailyPartitions, kstDayStartMs, partitionSql, prepareSnapshotSql, uuidV7Floor } from './snapshot-sql.mjs';

const DUMP = [
  '--',
  '-- PostgreSQL database dump',
  'SELECT pg_catalog.set_config(\'search_path\', \'\', false);',
  'COPY public.outbox_p20261218 (id, topic) FROM stdin;',
  '01a28484-6980-7000-8000-000000000001\tcatalog',
  '\\.',
  '',
  'COPY public.peaket_migration (name, applied_at) FROM stdin;',
  '0000_catalog.sql\t2026-12-18 03:00:00+00',
  '\\.',
  '',
  'COPY public.product_type (code) FROM stdin;',
  'MERCH',
  '\\.',
  '',
  "SELECT pg_catalog.setval('public.seq', 3, true);",
  '',
].join('\n');

test('dev-stack 스냅샷 ① 한국 날짜 0시와 UUIDv7 경계는 마이그레이션이 만든 칸과 같다(outbox_p20261221 = 01a293f7-7d80…)', () => {
  assert.equal(new Date(kstDayStartMs('20261221')).toISOString(), '2026-12-20T15:00:00.000Z');
  assert.equal(uuidV7Floor(kstDayStartMs('20261221')), '01a293f7-7d80-0000-0000-000000000000');
});

test('dev-stack 스냅샷 ② COPY 대상과 일별 파티션을 찾는다', () => {
  const tables = copyTables(DUMP);
  assert.deepEqual(tables, ['public.outbox_p20261218', 'public.peaket_migration', 'public.product_type']);
  assert.deepEqual(dailyPartitions(tables), [{ table: 'public.outbox_p20261218', parent: 'public.outbox', day: '20261218' }]);
});

test('dev-stack 스냅샷 ③ 없는 파티션만 만들고, 경계는 부모 분할 열 종류(uuid·시각)로 고른다', () => {
  const sql = partitionSql({ table: 'public.outbox_p20261218', parent: 'public.outbox', day: '20261218' });
  assert.match(sql, /to_regclass\('public\.outbox_p20261218'\) IS NULL/);
  assert.match(sql, /'01a28484-6980-0000-0000-000000000000', '01a289aa-c580-0000-0000-000000000000'/);
  assert.match(sql, /'2026-12-17T15:00:00\.000Z', '2026-12-18T15:00:00\.000Z'/);
});

test('dev-stack 스냅샷 ④ 붓기 차례: 파티션 → 비우기 → 본문, 마이그레이션 기록은 붓지도 비우지도 않는다', () => {
  const out = prepareSnapshotSql(DUMP);
  const at = (s) => out.indexOf(s);
  assert.ok(at('SET session_replication_role = replica;') === 0);
  assert.ok(at('CREATE TABLE %s PARTITION OF') < at('TRUNCATE '), '파티션을 먼저 만들어야 비울 수 있다');
  assert.ok(at('TRUNCATE ') < at('COPY public.outbox_p20261218'));
  assert.match(out, /TRUNCATE public\.outbox_p20261218, public\.product_type CASCADE;/);
  assert.ok(!out.includes('peaket_migration'), '마이그레이션 기록은 지금 판이 이긴다');
  assert.ok(out.includes('COPY public.product_type (code) FROM stdin;\nMERCH\n\\.'), '다른 묶음은 그대로');
  assert.ok(out.includes("setval('public.seq'"), 'COPY 밖 줄은 그대로');
  assert.ok(out.trimEnd().endsWith('RESET session_replication_role;'));
});

test('dev-stack 스냅샷 ⑤ 한 번 손질한 덤프를 다시 손질해도 같은 결과다(캐시 덤프에 앞서 붙인 줄이 있어도 된다)', () => {
  const once = prepareSnapshotSql(DUMP);
  assert.equal(copyTables(once).length, 2);
  assert.equal(dailyPartitions(copyTables(once)).length, 1);
});

// dev-stack.mjs는 가져오면 바로 돌아 부를 수 없다. 차례는 글로 본다
test('dev-stack 스냅샷 ⑥ 좌석맵 템플릿은 스냅샷 복원 뒤에 다시 넣는다: 복원이 venue를 비워, 먼저 넣은 템플릿은 사라진다(ADR-0611)', () => {
  const stack = readFileSync(new URL('./dev-stack.mjs', import.meta.url), 'utf8');
  const up = stack.slice(stack.indexOf('async function up('));
  const at = (call) => {
    const i = up.indexOf(call);
    assert.ok(i > 0, `up에 ${call} 호출이 없다`);
    return i;
  };
  assert.ok(at("runMigration('core-svc'") < at('await restoreDumpsIfEmpty()'));
  assert.ok(at('await restoreDumpsIfEmpty()') < at('await restoreMissingCoreSeedTables()'));
  assert.ok(at('await restoreMissingCoreSeedTables()') < at('reseedSeatmapTemplates('));
});
