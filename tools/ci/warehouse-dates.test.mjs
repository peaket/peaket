// 분석 저장소의 날짜는 한국 시각으로만 끊는다(docs/features/analytics.md §5.2, A-T32, ADR-0670).
// 분석 서버의 시간대는 UTC라, 시간대 없이 날짜를 만들면 한국 시각 0시~9시의 판매가 전날로 들어간다. 모델은 매크로 kst_date·kst_today만 쓴다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const DATA = resolve(import.meta.dirname, '../../data');
const sqlFiles = (dir) => readdirSync(join(DATA, dir), { recursive: true }).filter((f) => f.endsWith('.sql')).map((f) => join(dir, f));

/** 보관 기간(config의 ttl)과 정해진 날짜 글자는 뺀다. 매크로 kst_*의 본문은 시간대를 적는다 */
export const utcDatesIn = (sql) =>
  sql
    .replace(/\{\{\s*config\([\s\S]*?\)\s*\}\}/g, '')
    .replace(/--.*$/gm, '')
    .replace(/\{#[\s\S]*?#\}/g, '')
    .split('\n')
    .filter((line) => /\btoday\(\)|\btoStartOfDay\(/.test(line) || (/\btoDate\(/.test(line) && !/toDate\('/.test(line) && !line.includes("'Asia/Seoul'")));

test('A-T32 ② 모델과 매크로에 시간대 없이 만든 날짜가 없다', () => {
  const files = [...sqlFiles('models'), ...sqlFiles('macros')];
  assert.ok(files.length > 40, '모델을 읽지 못했다');
  const found = files.flatMap((f) => utcDatesIn(readFileSync(join(DATA, f), 'utf8')).map((line) => `${f}: ${line.trim()}`));
  assert.deepEqual(found, []);
});

test('A-T32 ③ 검사가 실제 잘못을 잡는다', () => {
  assert.equal(utcDatesIn('select toDate(occurred_at) as day').length, 1);
  assert.equal(utcDatesIn('select today() as day').length, 1);
  assert.equal(utcDatesIn("select toDate(at, 'Asia/Seoul'), toDate('2025-01-01')").length, 0);
});
