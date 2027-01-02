// 받는 층: 스캐너 승인 화면 조회·승인·거부(openapi POST /v1/device-approval-lookups·/v1/device-approvals, SCR-051, GAT-220).
// 확인 코드는 URL 조각에서 꺼내 본문으로만 받고, 응답에 배정 파트너 이름은 싣지 않는다.
import { Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { CreateDeviceApprovalBody, CreateDeviceApprovalLookupBody, CreateDeviceApprovalLookupResponse } from '@peaket/contracts/openapi/identity';
import { ContractBody, ContractRouteSchema, CurrentPrincipal, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DeviceApprovalError, DeviceApprovals } from '../application/device-approvals.js';
import { rethrowScannerAuth } from './scanner-auth-problem.js';
import { withStaffAccessLog } from './staff-access-log.js';

function reject(e: unknown): never {
  if (e instanceof DeviceApprovalError) {
    if (e.code === 'NOT_FOUND') throw new ProblemError({ type: 'not-found' });
    if (e.code === 'STAFF_ASSIGNMENT_MISSING') throw new ProblemError({ type: 'staff-assignment-missing' });
    if (e.code === 'OTHER_PARTNER_DEVICE') throw new ProblemError({ type: 'other-partner-device' });
    if (e.code === 'OUTSIDE_STAFF_HOURS') throw new ProblemError({ type: 'outside-staff-hours' });
    if (e.code === 'ACCOUNT_INACTIVE') throw new ProblemError({ type: 'staff-account-inactive' });
    if (e.code === 'ASSIGNMENT_REQUIRED') throw new ProblemError({ type: 'assignment-required' });
    if (e.code === 'ASSIGNMENT_NOT_ALLOWED') throw new ProblemError({ type: 'staff-assignment-missing' });
    if (e.code === 'PROXY_NOT_ALLOWED') throw new ProblemError({ type: 'proxy-approval-forbidden' });
    if (e.code === 'RATE_LIMITED') throw new ProblemError({ type: 'scanner-login-rate-limited', retryAfterSeconds: Math.max(1, Math.ceil((e.retryAfterMs ?? 0) / 1000)) });
    // 이미 처리된 코드는 '없음'과 같은 404로 답한다. 코드가 있었는지 없었는지를 응답으로 알려 주지 않는다
    if (e.code === 'ALREADY_HANDLED') throw new ProblemError({ type: 'not-found' });
    if (e.code === 'APPROVAL_CONFLICT') throw new ProblemError({ type: 'device-approval-conflict' });
  }
  rethrowScannerAuth(e);
}

@Controller()
export class DeviceApprovalController {
  constructor(private readonly approvals: DeviceApprovals) {}

  @Post('v1/device-approval-lookups')
  @HttpCode(200)
  @ContractRouteSchema({ body: CreateDeviceApprovalLookupBody, responses: { 200: CreateDeviceApprovalLookupResponse } })
  @Roles(['staff'])
  async lookup(
    @ContractBody(CreateDeviceApprovalLookupBody) body: z.output<typeof CreateDeviceApprovalLookupBody>,
    @CurrentPrincipal() me: Principal,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<z.output<typeof CreateDeviceApprovalLookupResponse>> {
    void reply.header('cache-control', 'no-store');
    try {
      return await this.approvals.lookup({ userCode: body.userCode, accountId: me.accountId });
    } catch (e) {
      reject(e);
    }
  }

  @Post('v1/device-approvals')
  @HttpCode(204)
  @ContractRouteSchema({ body: CreateDeviceApprovalBody, responses: { 204: z.object({}).strict() } })
  @Roles(['staff'])
  async decide(
    @ContractBody(CreateDeviceApprovalBody) body: z.output<typeof CreateDeviceApprovalBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    void reply.header('cache-control', 'no-store');
    try {
      await withStaffAccessLog({ event: 'SCANNER_APPROVAL', act: body.decision, accountId: me.accountId, request }, () =>
        this.approvals.decide({
          userCode: body.userCode,
          accountId: me.accountId,
          sessionId: me.sessionId,
          decision: body.decision,
          ...(body.assignmentId !== undefined ? { assignmentId: body.assignmentId } : {}),
          ...(body.proxy !== undefined ? { proxy: body.proxy } : {}),
        }),
      );
    } catch (e) {
      reject(e);
    }
  }
}
