// F-06-3 T3: CS '다시 발권' 경로와 purchase 내부 클라이언트의 계약 시험.
// 정본: openapi createOpsCaseTicketReissue, purchase POST /internal/v1/orders/{orderId}/ticket-issue-requeue.
import { describe, expect, test } from 'vitest';
import { HttpTicketIssueRequeue } from '../src/modules/cases/adapters/http-ticket-issue-requeue.js';
import { OpsCasesController } from '../src/modules/cases/inbound/ops-cases.controller.js';
import type { TicketIssueRequeue, TicketIssueRequeueResult } from '../src/modules/cases/domain/ticket-reissue.js';

const me = { accountId: '01900000-0000-7000-8000-000000000001', sessionId: 'sess-1', aud: 'ops' as const, scopes: [], role: 'cs_agent' as const };
const view = (o: Partial<{ kind: string; status: string; targetRef: string }> = {}) => ({
  view: { kind: 'TICKET_NOT_ISSUED', status: 'OPEN', targetRef: '01900000-0000-7000-8000-0000000000aa', ...o },
});
const controller = (result: TicketIssueRequeueResult, current = view()) =>
  new OpsCasesController({ get: async () => current } as never, {} as never, undefined, undefined, { requeue: async () => result });

describe('F-06-3 T3 CS 다시 발권', () => {
  test('TICKET_NOT_ISSUED의 OPEN 건은 REQUEUED와 주문 ID를 돌려준다', async () => {
    await expect(controller('ok').ticketReissue('case-1', me)).resolves.toEqual({ status: 'REQUEUED', orderId: '01900000-0000-7000-8000-0000000000aa' });
  });

  test('purchase가 큐 행을 못 찾으면 404, 주문 상태가 APPROVED가 아니면 409다', async () => {
    await expect(controller('not-found').ticketReissue('case-1', me)).rejects.toMatchObject({ status: 404, type: expect.stringContaining('order-not-found') });
    await expect(controller('not-approved').ticketReissue('case-1', me)).rejects.toMatchObject({ status: 409, type: expect.stringContaining('ticket-issue-not-approved') });
  });

  test('미발권 건이 아니거나 이미 닫힌 건은 409이고 purchase를 부르지 않는다', async () => {
    let called = 0;
    const c = new OpsCasesController({ get: async () => view({ kind: 'FLAGGED' }) } as never, {} as never, undefined, undefined, { requeue: async () => { called += 1; return 'ok'; } });
    // 오류 이름은 목록(openapi x-peaket-problem-types)의 기존 이름이다(PRF-192): 다른 종류 건은 case-action-not-applicable, 닫힌 건은 case-already-resolved
    await expect(c.ticketReissue('case-1', me)).rejects.toMatchObject({ status: 409, type: expect.stringMatching(/\/case-action-not-applicable$/) });
    const closed = new OpsCasesController({ get: async () => view({ status: 'RESOLVED' }) } as never, {} as never, undefined, undefined, { requeue: async () => { called += 1; return 'ok'; } });
    await expect(closed.ticketReissue('case-1', me)).rejects.toMatchObject({ status: 409, type: expect.stringMatching(/\/case-already-resolved$/) });
    expect(called).toBe(0);
  });

  test('연결이 없으면 503이다', async () => {
    const c = new OpsCasesController({ get: async () => view() } as never, {} as never);
    // 다시 발권 포트는 purchase-svc 내부 HTTP라 purchase 포트 없음과 같은 이름이다(PRF-192)
    await expect(c.ticketReissue('case-1', me)).rejects.toMatchObject({ status: 503, type: expect.stringMatching(/\/purchase-unavailable$/) });
  });

  test('PRF-192 ① purchase 다시 발권 호출이 실패하면 500이 아니라 503 purchase-unavailable이다(openapi createOpsCaseTicketReissue 503)', async () => {
    const down = new HttpTicketIssueRequeue({ request: async () => new Response('{}', { status: 500 }) } as never, 'token');
    const c = new OpsCasesController({ get: async () => view() } as never, {} as never, undefined, undefined, down);
    await expect(c.ticketReissue('case-1', me)).rejects.toMatchObject({ status: 503, type: expect.stringMatching(/\/purchase-unavailable$/) });
  });

  test('HTTP 클라이언트는 purchase의 202·404·409를 각각 ok·not-found·not-approved로 옮긴다', async () => {
    const fake = (status: number): TicketIssueRequeue => new HttpTicketIssueRequeue({ request: async () => new Response('{}', { status }) } as never, 'token');
    await expect(fake(202).requeue('01900000-0000-7000-8000-0000000000aa')).resolves.toBe('ok');
    await expect(fake(404).requeue('01900000-0000-7000-8000-0000000000aa')).resolves.toBe('not-found');
    await expect(fake(409).requeue('01900000-0000-7000-8000-0000000000aa')).resolves.toBe('not-approved');
    await expect(fake(500).requeue('01900000-0000-7000-8000-0000000000aa')).rejects.toThrow('500');
  });
});
