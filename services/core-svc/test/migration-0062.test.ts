// F-06-10 N-T33: 0062 알림함 표·검사·인덱스·역할 권한 마이그레이션 시험.
// 정본: docs/data.md notification_inbox, docs/features/notify.md §4.11, ADR-0390.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../migrations/0062_notification_inbox.sql', import.meta.url), 'utf8');
const journal = JSON.parse(readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as {
  entries: { idx: number; when: number; tag: string }[];
};
/** 주석을 뺀 문장만 본다(주석에 적은 칸 이름이 권한 검사에 걸리지 않게) */
const statements = sql
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n');

test('N-T33 ⑦ 마이그레이션 0062는 알림함 표·유일 논리 키·분류 검사·인덱스를 만든다', () => {
  assert.match(statements, /create table "notification_inbox"/i);
  for (const column of ['id', 'account_id', 'logical_key', 'kind', 'category', 'target_ref', 'vars', 'template_version', 'created_at', 'read_at']) {
    assert.match(statements, new RegExp(`"${column}"`, 'i'), column);
  }
  assert.match(statements, /constraint "notification_inbox_account_logical_key_uq" unique\("account_id","logical_key"\)/i);
  assert.match(statements, /category" in \('BOOKING', 'PAYMENT', 'CANCEL_REFUND', 'TRANSFER', 'ENTRY', 'SUPPORT', 'SECURITY', 'EVENT_ALERT', 'AD'\)/);
  assert.match(statements, /create index "notification_inbox_account_created_idx"[^;]*\("account_id","created_at" desc,"id"\)/i);
  assert.match(statements, /create index "notification_inbox_account_unread_idx"[^;]*where "notification_inbox"\."read_at" is null/i);
  assert.match(statements, /"vars" jsonb default '\{\}'::jsonb not null/i);
});

test('N-T33 ⑥ 알림함 표에는 주소·전화번호·본문·판매자 정보 칸이 없다', () => {
  for (const forbidden of ['address', 'phone', 'email', 'body', 'seller', 'recipient', 'buyer']) {
    assert.doesNotMatch(statements, new RegExp(`"${forbidden}[a-z_]*"\\s+(text|uuid|jsonb|integer|boolean|timestamp)`, 'i'), forbidden);
  }
});

test('N-T33 ① 팬 경로는 읽기·읽음 표시만 하고, 넣기는 발송기(core_notify) 자리만이다', () => {
  assert.match(statements, /grant select, update on "notification_inbox" to core_app/i);
  assert.match(statements, /grant insert on "notification_inbox" to core_notify/i);
  assert.doesNotMatch(statements, /grant[^;]*insert[^;]*on "notification_inbox" to core_app/i);
  assert.doesNotMatch(statements, /grant[^;]*(delete|truncate)[^;]*on "notification_inbox"/i);
});

test('N-T33 ⑦ 마이그레이션 저널은 0062를 0061 뒤에 둔다', () => {
  const e61 = journal.entries.find((x) => x.tag === '0061_support_inquiry');
  const e62 = journal.entries.find((x) => x.tag === '0062_notification_inbox');
  assert.ok(e61);
  assert.ok(e62);
  assert.equal(e62.idx, 62);
  assert.ok(e62.when > e61.when);
  assert.equal(existsSync(new URL('../migrations/0062_notification_inbox.sql', import.meta.url)), true);
});
