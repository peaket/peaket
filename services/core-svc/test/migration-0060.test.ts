// F-04-15 core-svc 파트너 공연 등록 정보 고치기 권한 마이그레이션 시험(SCR-021 1단계, FR-022).
// 정본: docs/api/openapi.yaml updatePartnerProduction, docs/planning/03 §2.14 T7(재승인 대상 아님), ADR-0198 결정 1, ADR-0177.
// GRANT만 하는 마이그레이션인지(표를 만들지 않는지)와 권한이 최소인지(승인 칸·판매 정책·회차 칸을 넓히지 않는지)를 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const dir = new URL('../migrations/', import.meta.url);
const sql = readFileSync(new URL('0060_partner_production_update.sql', dir), 'utf8');
const journal = JSON.parse(readFileSync(new URL('meta/_journal.json', dir), 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };
/** 주석을 뺀 문장만 본다(주석에 적은 칸 이름이 권한 검사에 걸리지 않게) */
const statements = sql
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n');

test('FX-T20 ⑭ 마이그레이션 0060은 저널 idx 60이고 0059보다 뒤에 적용된다', () => {
  const e = journal.entries.find((x) => x.tag === '0060_partner_production_update');
  const prev = journal.entries.find((x) => x.tag === '0059_image_job');
  assert.deepEqual({ idx: e?.idx, file: existsSync(new URL('0060_partner_production_update.sql', dir)) }, { idx: 60, file: true });
  assert.equal(e!.when > prev!.when, true);
});

test('FX-T20 ⑭ 0060은 표를 만들지 않고 core_partner에만 권한을 더한다', () => {
  assert.doesNotMatch(statements, /\b(create|alter|drop)\s+(table|index|function|policy)\b/i);
  assert.doesNotMatch(statements, /\binsert\b|\bdelete\s+from\b/i);
  const granted = [...statements.matchAll(/GRANT[^;]+?TO\s+([a-z_,\s]+);/gi)].flatMap((m) => m[1]!.split(',').map((r) => r.trim()));
  assert.deepEqual([...new Set(granted)], ['core_partner']);
});

test('FX-T20 ⑭ production은 등록 칸과 판만 UPDATE한다(승인 칸·판매 정책·변경분은 넓히지 않는다)', () => {
  assert.match(
    statements,
    /GRANT UPDATE \(title, genre, age_rating, running_minutes, place_id, requested_place, requested_artists, version\) ON "production" TO core_partner/i,
  );
  for (const forbidden of ['sale_review', 'sale_approved_at', 'pending_revision', 'sale_policy', 'description', 'kopis_fields']) {
    assert.doesNotMatch(statements, new RegExp(forbidden), forbidden);
  }
});

test('FX-T20 ⑭ 아티스트는 지우기, 다른 이름은 살아 있는 PARTNER 행만 내린다(SELECT·UPDATE·넣기는 기존 부여 확인)', () => {
  assert.match(statements, /GRANT DELETE ON "production_artist" TO core_partner/i);
  // INSERT는 0004, production_artist의 SELECT는 0050이 이미 준다
  assert.doesNotMatch(statements, /GRANT[^;]*INSERT[^;]*ON "production_artist"/i);
  assert.match(statements, /GRANT SELECT \(target_kind, target_id, source, removed_at\), UPDATE \(removed_at\) ON "search_alias" TO core_partner/i);
  // INSERT는 0004가 이미 준다
  assert.doesNotMatch(statements, /GRANT[^;]*INSERT[^;]*ON "search_alias"/i);
});

test('FX-T20 ⑭ 0060 주석은 F-04-15·SCR-021과 재승인 대상이 아닌 이유를 한국어로 적는다', () => {
  assert.match(sql, /F-04-15/);
  assert.match(sql, /SCR-021/);
  assert.match(sql, /재승인 대상 아님/);
  assert.match(sql, /§2\.14 T7/);
});
