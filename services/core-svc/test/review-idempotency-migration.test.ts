// LCH-150 MIG-72: 후기 쓰기·신고 멱등 작업 둘(CREATE_REVIEW·CREATE_REVIEW_REPORT)을 core-svc 멱등 기록 표에 더하는 0072(ADR-0402).
// 작업을 더하면 CHECK와 그 역할(팬 경로 core_app)의 행 보안 정책 작업 목록을 함께 고친다(ADR-0337 결정 1, 스키마 주석).
// 실제 PostgreSQL 적용과 core_app 로그인 재생은 test-int/review.int.test.ts(LCH-150 IDEM-INT ①)가 본다.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
const schemaFile = fileURLToPath(new URL('../src/modules/catalog/adapters/db/schema.ts', import.meta.url));
const journal = () => JSON.parse(readFileSync(`${dir}meta/_journal.json`, 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };
const TAG = '0072_review_idempotency';
const sql = () => readFileSync(`${dir}${TAG}.sql`, 'utf8').replace(/--[^\n]*/g, '');

/** 0066까지의 CHECK 작업 15개(0066_seller_profile_and_alias_versions.sql) */
const BEFORE = [
  'CREATE_PRODUCTION',
  'CREATE_PRODUCTION_EVENT',
  'CREATE_MERCH_ORDER',
  'START_MERCH_PAYMENT',
  'ACCEPT_MERCH_PAYMENT',
  'CREATE_TICKET_ADDON',
  'CANCEL_MERCH_ORDER',
  'RETURN_MERCH_ORDER',
  'SHOP_CANCEL_REFUND_ACCOUNT',
  'CREATE_OPS_PROMOTER',
  'CREATE_OPS_PROMOTER_CONTRACT_CHANGE',
  'CREATE_APPEAL',
  'CREATE_INQUIRY',
  'CREATE_INQUIRY_MESSAGE',
  'CREATE_PARTNER_SELLER_PROFILE_CHANGE',
];
/** 0061까지의 core_app 정책 작업 10개(0061_support_inquiry.sql) */
const APP_BEFORE = ['CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE'];
/** 0152가 더한 작업: 웹훅 등록·비밀 재발급, 공연 이미지, 판매 승인 요청(ADR-0616) */
const PARTNER_WRITES = ['CREATE_PARTNER_WEBHOOK', 'ROTATE_PARTNER_WEBHOOK_SECRET', 'UPLOAD_PRODUCTION_IMAGE', 'REQUEST_SALE_REVIEW'];
/** 0072 뒤에 더한 작업: 상품 만들기(ADR-0525 결정 5, MV-11). 스키마는 지금 목록이고 0072의 문장은 그대로다 */
const LATER = ['CREATE_PARTNER_PRODUCT', ...PARTNER_WRITES];
const NEW = ['CREATE_REVIEW', 'CREATE_REVIEW_REPORT'];
const sorted = (xs: readonly string[]) => [...xs].sort();
const quoted = (s: string) => [...s.matchAll(/'([A-Z][A-Z0-9_]*)'/g)].map((m) => m[1]!);

/** CREATE POLICY "<이름>" … 문장 하나의 작업 목록(USING·WITH CHECK 각각) */
function policyLists(name: string): { role: string; lists: string[][] } {
  const st = sql()
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .find((s) => s.startsWith(`CREATE POLICY "${name}"`));
  expect(st, `${name} 정책 문장`).toBeDefined();
  const role = /\bTO (\w+)/.exec(st!)?.[1] ?? '';
  const lists = [...st!.matchAll(/IN \(([^)]*)\)/g)].map((m) => quoted(m[1]!));
  return { role, lists };
}

describe('core 0072 후기 멱등 작업', () => {
  test('LCH-150 MIG-72 ① 0072 파일과 저널 idx 72가 있고 when이 앞 마이그레이션보다 크다', () => {
    expect(readdirSync(dir)).toContain(`${TAG}.sql`);
    const entries = journal().entries;
    const mine = entries.find((e) => e.tag === TAG);
    expect(mine?.idx).toBe(72);
    const before = entries.filter((e) => e.idx < 72);
    expect(mine!.when).toBeGreaterThan(Math.max(...before.map((e) => e.when)));
  });

  test('LCH-150 MIG-72 ② CHECK는 기존 15개에 두 작업을 더한 목록이고 스키마 idempotencyRecordTable 목록과 같다', () => {
    const st = sql()
      .split(';')
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .find((s) => /ADD CONSTRAINT "idempotency_record_operation_check"/.test(s));
    expect(st).toBeDefined();
    expect(sorted(quoted(st!))).toEqual(sorted([...BEFORE, ...NEW]));
    const schema = readFileSync(schemaFile, 'utf8');
    const block = /idempotencyRecordTable\(\[([\s\S]*?)\]\)/.exec(schema)?.[1] ?? '';
    expect(sorted(quoted(block.replace(/\/\/[^\n]*/g, '')))).toEqual(sorted([...BEFORE, ...NEW, ...LATER]));
  });

  test('LCH-150 MIG-72 ③ core_app 읽기·넣기·고치기 정책에만 두 작업을 더하고(기존 10개 유지) 다른 역할 정책·권한은 건드리지 않는다', () => {
    for (const name of ['idempotency_record_app_read', 'idempotency_record_app_insert', 'idempotency_record_app_update']) {
      const p = policyLists(name);
      expect(p.role).toBe('core_app');
      expect(p.lists.length).toBeGreaterThan(0);
      for (const list of p.lists) expect(sorted(list)).toEqual(sorted([...APP_BEFORE, ...NEW]));
    }
    const text = sql();
    expect(text).not.toMatch(/\bTO core_(partner|ops|maintenance)\b/);
    expect(text).not.toMatch(/\b(GRANT|REVOKE)\b/);
  });
});
