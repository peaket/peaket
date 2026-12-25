// 스캐너 로그인 승인과 스태프 초대 수락의 법정 접속기록(소유자 결정 D25-8 다12, docs/security/asvs/offline-gate.md 16.3.1, I-T22).
import type { FastifyRequest } from 'fastify';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DeviceApprovalError } from '../src/modules/session/application/device-approvals.js';
import { StaffInvitationError } from '../src/modules/session/application/staff-invitations.js';
import { DeviceApprovalController } from '../src/modules/session/inbound/device-approval.controller.js';
import { withStaffAccessLog } from '../src/modules/session/inbound/staff-access-log.js';

const request = { id: 'req-9', ip: '203.0.113.7', headers: { 'user-agent': 'Chrome/130', 'x-request-id': 'req-1' } } as unknown as FastifyRequest;
const reply = { header: () => reply } as never;
let lines: Record<string, unknown>[] = [];

beforeEach(() => {
  lines = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    const text = String(chunk);
    if (text.includes('"kind":"legal-access"')) lines.push(JSON.parse(text) as Record<string, unknown>);
    return true;
  });
});
afterEach(() => vi.restoreAllMocks());

const decide = (run: () => Promise<void>, decision: 'APPROVE' | 'DENY' = 'APPROVE') =>
  new DeviceApprovalController({ decide: run } as never).decide({ userCode: 'BCDF-GHJK', decision } as never, { accountId: 'staff-1', sessionId: 's-1' } as never, request, reply);

describe('현장 스태프 인증 작업의 접속기록', () => {
  test('16.3.1 [ASVS v5.0.0-16.3.1] 승인과 거부의 성공을 누가 어디서 했는지와 함께 한 줄씩 남기고, 확인 코드는 싣지 않는다', async () => {
    await decide(async () => {});
    await decide(async () => {}, 'DENY');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ event: 'SCANNER_APPROVAL', result: 'SUCCESS', act: 'APPROVE', account_id: 'staff-1', client_ip: '203.0.113.7', user_agent: 'Chrome/130', request_id: 'req-1', is_admin: 0 });
    expect(lines[1]).toMatchObject({ act: 'DENY' });
    expect(JSON.stringify(lines)).not.toContain('BCDF');
  });

  test('16.3.1 [ASVS v5.0.0-16.3.1] 승인 실패는 코드 불일치·배정 없음·시간 밖을 갈라 남기고 응답은 그대로다', async () => {
    const cases = [
      ['NOT_FOUND', 'code', 404],
      ['STAFF_ASSIGNMENT_MISSING', 'assignment', 403],
      ['OUTSIDE_STAFF_HOURS', 'hours', 403],
      ['RATE_LIMITED', 'limited', 429],
    ] as const;
    for (const [code, failure, status] of cases) {
      await expect(decide(() => Promise.reject(new DeviceApprovalError(code)))).rejects.toMatchObject({ status });
      expect(lines.at(-1)).toMatchObject({ event: 'SCANNER_APPROVAL', result: 'FAILED', failure, account_id: 'staff-1' });
    }
    expect(lines).toHaveLength(cases.length);
  });

  test('16.3.1 [ASVS v5.0.0-16.3.1] 초대 수락의 성공·실패와 저장소가 답하지 않은 경우를 남긴다', async () => {
    const accept = (run: () => Promise<string>) => withStaffAccessLog({ event: 'INVITATION_ACCEPT', accountId: 'staff-1', request }, run);
    expect(await accept(async () => 'ok')).toBe('ok');
    await expect(accept(() => Promise.reject(new StaffInvitationError('INVITATION_INVALID')))).rejects.toBeInstanceOf(StaffInvitationError);
    await expect(accept(() => Promise.reject(new Error('db down')))).rejects.toThrow('db down');
    expect(lines.map((l) => [l.event, l.result, l.failure])).toEqual([
      ['INVITATION_ACCEPT', 'SUCCESS', undefined],
      ['INVITATION_ACCEPT', 'FAILED', 'invitation'],
      ['INVITATION_ACCEPT', 'FAILED', 'unavailable'],
    ]);
    expect(JSON.stringify(lines)).not.toContain('db down');
  });
});
