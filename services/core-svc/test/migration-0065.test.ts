// F-06-9 제공자 결과·CS 다시 보내기 마이그레이션 시험.
// 정본: docs/data.md notification_provider_event·notification_delivery·notification_job, ADR-0388·0389.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../migrations/0065_notification_resend_provider.sql', import.meta.url), 'utf8');
const journal = JSON.parse(readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };

test('N-T29 ⑧ 0065는 notification_provider_event와 (provider, provider_event_id) 기본 키를 만든다', () => {
  assert.match(sql, /create table "notification_provider_event"/i);
  assert.match(sql, /"provider_event_id" text not null/i);
  assert.match(sql, /primary key\("provider","provider_event_id"\)/i);
  assert.match(sql, /"provider" in \('ses', 'solapi'\)/i);
  assert.doesNotMatch(sql, /"body"|"email"|"phone"|"content_hash"/i);
});

test('N-T29 ⑨ 0065는 원장에 delivery_id·요청 채널·제공자 결과 칸을 더하고 파티션 키를 포함한 유일 인덱스를 만든다', () => {
  for (const col of ['delivery_id', 'requested_channel', 'resend_of', 'resend_no', 'provider_status', 'provider_result_code', 'provider_event_id', 'provider_updated_at']) {
    assert.match(sql, new RegExp(`alter table "notification_delivery" add column "${col}"`, 'i'));
  }
  assert.match(sql, /unique index "notification_delivery_delivery_id_uq" on "notification_delivery" using btree \("delivery_id", "sent_at"\)/i);
  assert.match(sql, /'FAILED'/i);
});

test('N-T30 ⑧ 0065는 notification_job에 resend_of·resend_no를 더한다', () => {
  assert.match(sql, /alter table "notification_job" add column "resend_of" uuid/i);
  assert.match(sql, /alter table "notification_job" add column "resend_no" integer default 0 not null/i);
  assert.match(sql, /notification_job_resend_no_check/i);
});

test('N-T29 ⑨ core_notify는 제공자 사건을 넣고 원장의 provider_* 칸만 고친다', () => {
  assert.match(sql, /grant select, insert on "notification_provider_event" to core_notify/i);
  assert.match(sql, /grant update \("applied_at"\) on "notification_provider_event" to core_notify/i);
  assert.match(sql, /grant update \("provider_status", "provider_result_code", "provider_event_id", "provider_updated_at"\) on "notification_delivery" to core_notify/i);
  assert.doesNotMatch(sql, /grant update \("status"\) on "notification_delivery" to core_notify/i);
});

test('N-T29 ⑧ 마이그레이션 저널은 0065를 0064 뒤에 둔다', () => {
  const e64 = journal.entries.find((x) => x.tag === '0064_support_case_grpc');
  const e65 = journal.entries.find((x) => x.tag === '0065_notification_resend_provider');
  assert.ok(e64);
  assert.ok(e65);
  assert.equal(e65.idx, 65);
  assert.ok(e65.when > e64.when);
});
