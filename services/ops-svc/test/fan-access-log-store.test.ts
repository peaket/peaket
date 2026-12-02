// F-06-5 ⑨ admin_data_access 행과 불변 감사 체인의 결합 규칙.
// 정본: docs/data.md admin_data_access·audit_chain, docs/features/control-tower.md §7·C-T19,
// docs/security/data-classification.md '관리자 시스템 접속기록'(행 해시만 체인에 두고 접속지 원문은 행에만).
// 값은 모두 가짜 계정·가짜 접속지다.
import { describe, expect, test } from 'vitest';
import {
  ADMIN_DATA_ACCESS_RECORD_TYPE,
  MemoryAdminDataAccessStore,
  MemoryAuditChain,
  accessLogRetainUntil,
  adminDataAccessRowSha256,
  type AdminDataAccessRow,
} from '../src/modules/audit/index.js';

const NOW = Date.parse('2026-12-02T05:00:00.000Z');

function row(over: Partial<AdminDataAccessRow> = {}): AdminDataAccessRow {
  return {
    id: '0194f065-0000-7000-8000-0000000000a1',
    adminAccountId: '0194f065-0000-7000-8000-0000000000b1',
    actorRole: 'cs_lead',
    promoterId: null,
    action: 'VIEW_UNMASKED',
    targetKind: 'FAN_PROFILE',
    eventId: null,
    filter: { targetAccountId: '0194f065-0000-7000-8000-0000000000c1', fields: ['NAME', 'PHONE'] },
    occurredAtMs: NOW,
    reason: '분쟁 접수 #123 확인',
    targetCount: 2,
    format: null,
    sourceIp: '203.0.113.7',
    sourceService: 'ops-svc',
    recordedAtMs: NOW,
    retainUntilMs: accessLogRetainUntil(NOW),
    ...over,
  };
}

describe('F-06-5 ⑨ admin_data_access 행과 감사 체인 [ASVS v5.0.0-16.3.2]', () => {
  test('F-06-5 ⑨ 보존 끝은 730일이 아니라 UTC 달력 2년 뒤 같은 월·일이고 2월 29일은 3월 1일이 된다 [ASVS v5.0.0-16.3.2]', () => {
    expect(new Date(accessLogRetainUntil(Date.parse('2026-11-15T00:00:00.000Z'))).toISOString()).toBe('2028-11-15T00:00:00.000Z');
    expect(new Date(accessLogRetainUntil(Date.parse('2028-02-29T12:00:00.000Z'))).toISOString()).toBe('2030-03-01T12:00:00.000Z');
  });

  test('F-06-5 ⑨ 행 해시는 JSON 키 순서에 흔들리지 않고 같은 행이면 같은 16진 64자다 [ASVS v5.0.0-16.3.2]', () => {
    const a = row();
    const b = row({ filter: { fields: ['NAME', 'PHONE'], targetAccountId: '0194f065-0000-7000-8000-0000000000c1' } });
    expect(adminDataAccessRowSha256(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(adminDataAccessRowSha256(b)).toBe(adminDataAccessRowSha256(a));
    expect(adminDataAccessRowSha256(row({ targetCount: 3 }))).not.toBe(adminDataAccessRowSha256(a));
  });

  test('F-06-5 ⑨ 행과 체인을 함께 남기고 체인에는 행 해시만 둔다(접속지·사유·대상 계정은 체인에 없다) [ASVS v5.0.0-16.3.2]', async () => {
    const chain = new MemoryAuditChain();
    const store = new MemoryAdminDataAccessStore(chain);
    const r = row();

    expect(await store.record(r)).toBe('recorded');
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toEqual(r);
    expect(chain.entries).toHaveLength(1);
    const entry = chain.entries[0]!;
    expect(entry.recordType).toBe(ADMIN_DATA_ACCESS_RECORD_TYPE);
    expect(entry.recordId).toBe(r.id);
    expect(entry.record.payload).toEqual({ rowSha256: adminDataAccessRowSha256(r) });
    const chainText = JSON.stringify(entry.record);
    for (const inChain of [r.sourceIp, r.reason, r.filter.targetAccountId as string, '분쟁', '203.0.113.7']) expect(chainText).not.toContain(inChain);

    // 같은 행을 다시 받으면 행·체인이 그대로이고, 같은 ID에 다른 내용이면 아무것도 쓰지 않는다
    expect(await store.record(r)).toBe('duplicate');
    expect(chain.entries).toHaveLength(1);
    expect(await store.record(row({ targetCount: 3 }))).toBe('conflict');
    expect(store.rows).toHaveLength(1);
    expect(chain.entries).toHaveLength(1);
  });

  test('F-06-5 ⑨ 점검 읽기는 occurred_at이 [시작, 끝)인 행만 occurred_at·id 순으로 준다 [ASVS v5.0.0-16.3.2]', async () => {
    const store = new MemoryAdminDataAccessStore(new MemoryAuditChain());
    const atStart = row({ id: '0194f065-0000-7000-8000-0000000000d1', occurredAtMs: NOW });
    const before = row({ id: '0194f065-0000-7000-8000-0000000000d2', occurredAtMs: NOW - 1 });
    const atEnd = row({ id: '0194f065-0000-7000-8000-0000000000d3', occurredAtMs: NOW + 1 });
    await store.record(before);
    await store.record(atEnd);
    await store.record(atStart);

    expect((await store.between(NOW, NOW + 1)).map((r) => r.id)).toEqual([atStart.id]);
    expect(await store.between(NOW, NOW)).toEqual([]);
    expect((await store.between(NOW - 1, NOW + 1)).map((r) => r.id)).toEqual([before.id, atStart.id]);
  });
});
