// 승인 차례: 요청자 본인의 승인은 바깥에 갈 곳을 묻기 전에 막는다(정리 목록 lane4:43 F-02-2 RV-08, CLEANUP-ops 2026-12-24).
// 정본: docs/planning/03 POL-021(요청자는 승인하지 못한다), docs/api/guidelines.md §7(권한을 먼저 본다), ADR-0366 결정 5(갈 곳은 승인을 쓰기 전에 묻는다).
// 앞서는 결제사 배정 원천이 멈춰 있으면 요청자 본인도 403이 아니라 503을 받아, 거절인지 장애인지 알 수 없었다.
import { ProblemError } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { DecideCommand } from '../src/modules/commands/application/decide-command.js';

const REQUESTER = '0194f0aa-0000-7000-8000-000000000001';
const OTHER = '0194f0aa-0000-7000-8000-000000000002';

function harness() {
  const asked: string[] = [];
  const store = {
    find: async () => ({ commandId: 'c', state: 'PENDING_APPROVAL', requestedBy: REQUESTER, type: 'DEGRADED_MODE', params: {} }),
    approve: async (_id: string, approver: string) => (approver === REQUESTER ? { status: 'REQUESTER_CANNOT_APPROVE' } : { status: 'NOT_PENDING' }),
  };
  const execution = {
    preflight: async () => {
      asked.push('preflight');
      throw new ProblemError({ type: 'pg-check-unavailable', status: 503, title: '결제사 배정을 확인할 수 없습니다' });
    },
  };
  return { asked, decide: new DecideCommand(store as never, execution as never) };
}
const approve = (d: DecideCommand, approverRef: string) => d.approve({ commandId: 'c', approverRef, approverRole: 'commander', nowMs: 0 }).then(() => 'ok', (e: ProblemError) => e.status);

describe('명령 승인의 차례', () => {
  test('AZ-T10 요청자 본인의 승인은 결제사 배정을 묻기 전에 403이고, 다른 사람의 승인만 묻는다', async () => {
    const h = harness();
    expect(await approve(h.decide, REQUESTER)).toBe(403);
    expect(h.asked).toEqual([]);
    expect(await approve(h.decide, OTHER)).toBe(503);
    expect(h.asked).toEqual(['preflight']);
  });
});
