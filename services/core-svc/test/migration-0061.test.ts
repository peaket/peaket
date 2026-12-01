// FR-069 core-svc support 문의 표 마이그레이션 시험.
// 정본: docs/data.md inquiry·inquiry_message, docs/api/openapi.yaml 태그 support, docs/security/asvs/support.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../migrations/0061_support_inquiry.sql', import.meta.url), 'utf8');
const journal = JSON.parse(readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };

test('R-T27 ① 마이그레이션 0061은 inquiry·inquiry_message 표·검사·인덱스·core_app 권한·Outbox 권한을 만든다', () => {
  assert.match(sql, /create table "inquiry"/i);
  for (const column of ['id', 'number', 'account_id', 'category', 'order_ref', 'title', 'status', 'case_id', 'created_at', 'answered_at', 'fan_viewed_at', 'closed_at', 'purge_at']) {
    assert.match(sql, new RegExp(`"${column}"`, 'i'), column);
  }
  assert.match(sql, /create table "inquiry_message"/i);
  for (const column of ['id', 'inquiry_id', 'author_kind', 'kind', 'body', 'created_at']) assert.match(sql, new RegExp(`"${column}"`, 'i'), column);
  assert.match(sql, /inquiry_number_key" unique \("number"\)/i);
  assert.match(sql, /create index[^;]*inquiry[^;]*account_id[^;]*created_at/i);
  assert.match(sql, /create index[^;]*inquiry_message[^;]*inquiry_id[^;]*created_at/i);
  assert.match(sql, /foreign key \("inquiry_id"\) references "inquiry"\("id"\) on delete cascade/i);
  assert.match(sql, /grant select, insert, update on "inquiry" to core_app/i);
  assert.match(sql, /grant select, insert on "inquiry_message" to core_app/i);
  assert.match(sql, /grant insert on "outbox" to core_app/i);
  assert.match(sql, /grant usage, select on sequence "outbox_seq" to core_app/i);
});

test('R-T27 ⑥ inquiry의 유형·상태·번호·제목·닫힘·파기 검사는 정본 이름과 같다', () => {
  assert.match(sql, /category" in \('BOOKING_PAYMENT', 'CANCEL_REFUND', 'TRANSFER', 'ENTRY', 'ACCOUNT', 'AUTOMATED_DECISION', 'SELLER_DISPUTE', 'MINOR_CONTRACT_CANCEL', 'MERCH', 'MODERATION_APPEAL', 'RESALE_POST_REPORT', 'OTHER'\)/);
  assert.match(sql, /status" in \('RECEIVED', 'IN_PROGRESS', 'ANSWERED', 'CLOSED'\)/);
  assert.match(sql, /number" ~ '\^Q-\[0-9\]\{4\}-\[0-9\]\{4\}\$'/);
  assert.match(sql, /char_length\("title"\) between 5 and 50/i);
  assert.match(sql, /"status" = 'CLOSED'\) = \("inquiry"\."closed_at" is not null\)/i);
  assert.match(sql, /"status" = 'CLOSED'\) = \("inquiry"\."purge_at" is not null\)/i);
  assert.match(sql, /"purge_at" is null or "inquiry"\."purge_at" > "inquiry"\."closed_at"/i);
  assert.match(sql, /"author_kind" = 'FAN' and "inquiry_message"\."kind" = 'MESSAGE' and char_length\("inquiry_message"\."body"\) between 10 and 2000/i);
});

test('R-T27 ⑧ 0061은 멱등 작업 둘을 CHECK와 core_app 행 보안 정책에 더한다', () => {
  assert.match(sql, /'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE'/);
  for (const policy of ['idempotency_record_app_read', 'idempotency_record_app_insert', 'idempotency_record_app_update']) {
    assert.match(sql, new RegExp(`create policy "${policy}"`, 'i'), policy);
    assert.match(sql, new RegExp(`"${policy}"[^;]*CREATE_INQUIRY_MESSAGE`, 'is'), policy);
  }
});

test('R-T27 ① 마이그레이션 저널은 0061을 0060 뒤에 둔다', () => {
  const e60 = journal.entries.find((x) => x.tag === '0060_partner_production_update');
  const e61 = journal.entries.find((x) => x.tag === '0061_support_inquiry');
  assert.ok(e60);
  assert.ok(e61);
  assert.equal(e61.idx, 61);
  assert.ok(e61.when > e60.when);
});
