// ops-svc 회차 취소 환불 gRPC 명령(BAT-425 GAT-130) 단위 시험.
// EVENT_CANCEL은 StartEventRefund, 멈춤·재개는 명령으로 받지 않는다(소유자 결정 D25-8 라2).
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { HttpCommandExecutor } from '../src/adapters/http-command-executor.js';
import type { EventRefundJobView, EventRefundStarter } from '../src/adapters/grpc-event-refunds.js';
import type { Command, CommandExecutionActor } from '../src/modules/commands/domain/command.js';

const NOW = Date.parse('2026-11-15T01:00:00.000Z');
const REQUESTER = '0193a000-0000-7000-8000-000000000001';
const APPROVER = '0193a000-0000-7000-8000-000000000002';
const SESSION = '0193a000-0000-7000-8000-000000000003';
const EVENT = '0193a000-0000-7000-8000-000000000004';
const actor: CommandExecutionActor = { accountId: APPROVER, sessionId: SESSION, role: 'commander' };

const command = (type: Command['type'], params: Record<string, unknown>): Command => ({
  commandId: randomUUID(),
  type,
  state: 'APPROVED',
  reason: '회차 취소',
  params,
  requestedBy: REQUESTER,
  requestedRole: 'operator',
  eventId: EVENT,
  createdAtMs: NOW,
  updatedAtMs: NOW,
  approvals: [APPROVER],
  attempts: 0,
});

const fake = () => {
  const calls: Array<{ method: string; q: unknown }> = [];
  const view = (jobId: string): EventRefundJobView => ({ jobId, state: 'RUNNING' });
  const refunds: EventRefundStarter = {
    start: async (q) => {
      calls.push({ method: 'start', q });
      return { ...view(q.requestId), state: q.kind === 'POSTPONE' ? 'REFUND_WINDOW' : 'RUNNING', ...(q.postponedToMs !== undefined ? { refundWindowClosesAtMs: q.postponedToMs } : {}) };
    },
    pause: async (q) => {
      calls.push({ method: 'pause', q });
      return view(q.requestId);
    },
    resume: async (q) => {
      calls.push({ method: 'resume', q });
      return view(q.requestId);
    },
    get: async (q) => {
      calls.push({ method: 'get', q });
      return view(q.requestId);
    },
  };
  return { calls, refunds, executor: new HttpCommandExecutor({ refunds }) };
};

describe('GAT-130 ops 회차 취소 환불 명령', () => {
  test('GAT130_EVENT_CANCEL은_명령_ID를_멱등_키로_gRPC_StartEventRefund를_부른다', async () => {
    const f = fake();
    const c = command('EVENT_CANCEL', { eventId: EVENT, fault: 'ORGANIZER', fanNoticeReason: '공연 취소' });
    const r = await f.executor.execute(c, actor);
    expect(r).toMatchObject({ status: 'SUCCEEDED', detail: { target: 'purchase-svc', transport: 'grpc', jobId: c.commandId } });
    expect(f.calls[0]).toMatchObject({
      method: 'start',
      q: { eventId: EVENT, requestId: c.commandId, fault: 'ORGANIZER', ruledBy: REQUESTER, confirmedBy: APPROVER, kind: 'CANCEL', fanNoticeReason: '공연 취소' },
    });
  });

  test('GAT130_연기_EVENT_CANCEL은_바뀐_시작과_신청_창을_싣는다', async () => {
    const f = fake();
    const c = command('EVENT_CANCEL', { eventId: EVENT, fault: 'CONTENT_CHANGE', kind: 'POSTPONE', postponedToMs: NOW + 86_400_000 });
    const r = await f.executor.execute(c, actor);
    expect(r).toMatchObject({ status: 'SUCCEEDED', detail: { state: 'REFUND_WINDOW' } });
    expect(f.calls[0]).toMatchObject({ method: 'start', q: { kind: 'POSTPONE', postponedToMs: NOW + 86_400_000 } });
  });

  test('R-T22 ③ 거둔 멈춤·재개 명령은 옛 기록이 남아 있어도 purchase를 부르지 않는다', async () => {
    for (const type of ['EVENT_REFUND_PAUSE', 'EVENT_REFUND_RESUME'] as const) {
      const f = fake();
      expect(await f.executor.execute(command(type, { requestId: randomUUID(), pg: 'TOSS' }), actor)).toEqual({ status: 'FAILED', error: 'target-not-wired' });
      expect(f.calls).toEqual([]);
    }
  });
});
