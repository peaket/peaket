// F-06-5 core-svc SupportCaseService 요청 멱등 칸 마이그레이션 시험.
// 정본: docs/api/proto/peaket/core/v1/core.proto SupportCaseService, docs/data.md inquiry·inquiry_message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../migrations/0064_support_case_grpc.sql', import.meta.url), 'utf8');
const journal = JSON.parse(readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };

test('F-06-5 ② 0064는 inquiry_message에 request_id·request_hash와 유일 제약·검사를 더한다', () => {
  assert.match(sql, /alter table "inquiry_message" add column "request_id" text/i);
  assert.match(sql, /alter table "inquiry_message" add column "request_hash" bytea/i);
  assert.match(sql, /inquiry_message_request_id_key" unique \("request_id"\)/i);
  assert.match(sql, /"inquiry_message"\."request_id" is null\) = \("inquiry_message"\."request_hash" is null\)/i);
  assert.match(sql, /octet_length\("inquiry_message"\."request_hash"\) = 32/i);
  assert.match(sql, /"inquiry_message"\."request_id" is null or "inquiry_message"\."author_kind" = 'AGENT'/i);
});

test('F-06-5 ③ 0064는 inquiry에 닫기 요청의 멱등 칸과 유일 제약·CLOSED 검사를 더한다', () => {
  assert.match(sql, /alter table "inquiry" add column "close_request_id" text/i);
  assert.match(sql, /alter table "inquiry" add column "close_request_hash" bytea/i);
  assert.match(sql, /inquiry_close_request_id_key" unique \("close_request_id"\)/i);
  assert.match(sql, /"inquiry"\."close_request_id" is null\) = \("inquiry"\."close_request_hash" is null\)/i);
  assert.match(sql, /"inquiry"\."close_request_id" is null or "inquiry"\."status" = 'CLOSED'/i);
});

test('F-06-5 ⑤ core_app 권한은 새 칸을 포함하고 core_notify는 문의 표를 읽지 않는다', () => {
  assert.match(sql, /grant select, insert, update on "inquiry" to core_app/i);
  assert.match(sql, /grant select, insert on "inquiry_message" to core_app/i);
  assert.doesNotMatch(sql, /grant [^;]*to core_notify/i);
});

test('F-06-5 ② 마이그레이션 저널은 0064를 0063 뒤에 둔다', () => {
  const e63 = journal.entries.find((x) => x.tag === '0063_home_layout_publish');
  const e64 = journal.entries.find((x) => x.tag === '0064_support_case_grpc');
  assert.ok(e63);
  assert.ok(e64);
  assert.equal(e64.idx, 64);
  assert.ok(e64.when > e63.when);
});
