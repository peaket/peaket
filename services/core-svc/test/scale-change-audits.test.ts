// 회차 규모 올리기의 사유가 관제 감사 기록으로 빠짐없이 가는지(POL-030, C-T43 ⑭, ADR-0341 결정 7). ops 받기는 대역이다. 실제 DB는 test-int/scale-change-audit.int.test.ts가 본다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { MemoryScaleChangeAuditStore } from '../src/modules/catalog/adapters/memory-scale-change-audit-store.js';
import { ScaleChangeAudits } from '../src/modules/catalog/application/scale-change-audits.js';
import { SellerChangeAuditRefused, type SellerChangeAuditSink } from '../src/modules/catalog/domain/promoter-ports.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';

const NOW = Date.parse('2026-12-25T01:00:00.000Z');
type Sent = Parameters<SellerChangeAuditSink['send']>[0];

function world(answer: () => Error | undefined = () => undefined) {
  const repo = new MemoryCatalogRepository();
  const add = (id: string, minutesAgo: number) =>
    repo.scaleChanges.push({
      id, eventId: '0190f3a1-7c2e-7a00-8000-0000000000e1', promoterId: '0190f3a1-7c2e-7a00-8000-0000000000b1', fromScale: 'SMALL', toScale: 'LARGE', reason: '구독자가 예상보다 많음', intervalException: true,
      changedBy: '0190f3a1-7c2e-7a00-8000-0000000000a1', changedByRole: 'commander', changedAt: new Date(NOW - minutesAgo * 60_000), auditSentAt: null, auditRefusedCount: 0, auditFailedAt: null,
    });
  const sent: Sent[] = [];
  const sink: SellerChangeAuditSink = {
    send: async (r) => {
      const err = answer();
      if (err) throw err;
      sent.push(r);
    },
  };
  return { repo, add, sent, audits: new ScaleChangeAudits(new MemoryScaleChangeAuditStore(repo), sink, fakeClock({ now: NOW })) };
}

describe('회차 규모 올리기의 감사 기록', () => {
  test('C-T43 ⑭ 사유·사람·앞뒤 규모·간격 예외를 바꾼 시각 차례로 보내고, 보낸 것은 다시 보내지 않는다', async () => {
    const w = world();
    w.add('b', 5);
    w.add('a', 9);
    expect(await w.audits.tick()).toEqual({ sent: 2, refused: 0, deferred: 0 });
    expect(w.sent.map((r) => r.recordId)).toEqual(['a', 'b']);
    expect(w.sent[0]).toMatchObject({ eventKey: 'event-scale-change:a', recordType: 'EVENT_SCALE_CHANGED', occurredAt: new Date(NOW - 9 * 60_000), payload: { fromScale: 'SMALL', toScale: 'LARGE', reason: '구독자가 예상보다 많음', intervalException: true, role: 'commander' } });
    expect(await w.audits.tick()).toEqual({ sent: 0, refused: 0, deferred: 0 });
  });

  test('C-T43 ⑭ ops가 답하지 않으면 남겨 두었다가 다시 보내고, 거절이 세 번이면 더 보내지 않는다', async () => {
    let err: Error | undefined = new Error('연결 실패');
    const w = world(() => err);
    w.add('a', 1);
    expect(await w.audits.tick()).toEqual({ sent: 0, refused: 0, deferred: 1 });
    expect(w.repo.scaleChanges[0]).toMatchObject({ auditSentAt: null, auditRefusedCount: 0 });
    err = new SellerChangeAuditRefused('HTTP_422');
    for (let i = 0; i < 3; i += 1) expect(await w.audits.tick()).toEqual({ sent: 0, refused: 1, deferred: 0 });
    expect(w.repo.scaleChanges[0]).toMatchObject({ auditRefusedCount: 3, auditFailedAt: new Date(NOW), auditSentAt: null });
    expect(await w.audits.tick()).toEqual({ sent: 0, refused: 0, deferred: 0 });
  });
});
