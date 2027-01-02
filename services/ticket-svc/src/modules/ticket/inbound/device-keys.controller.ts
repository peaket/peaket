// 입장용 휴대폰 등록(openapi POST /v1/tickets/{ticketId}/device-keys, FR-012, POL-018, ADR-0025·0050·0051·0363).
// 팬 쿠키 경로(게이트웨이가 x-user-id·x-session-id·x-user-aud:fan을 넘긴다)로 받고, 키는 이 처리기에서만 만든다.
import { Controller, Headers, HttpCode, Post } from '@nestjs/common';
import {
  CreateTicketDeviceKeyBody,
  CreateTicketDeviceKeyHeader,
  CreateTicketDeviceKeyParams,
  CreateTicketDeviceKeyResponse,
} from '@peaket/contracts/openapi/tickets';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, ProblemError, type Principal, Roles } from '@peaket/platform';
import type { z } from 'zod';
import { DeviceKeyError, DeviceKeys } from '../application/device-keys.js';
import { DeviceKeyInputError } from '../domain/device-key.js';

function problem(e: unknown): never {
  if (e instanceof DeviceKeyInputError) throw new ProblemError({ type: 'invalid-device-key' });
  if (e instanceof DeviceKeyError) {
    if (e.code === 'NOT_FOUND' || e.code === 'NOT_HOLDER') throw new ProblemError({ type: 'not-found' });
    // 403 세 이름(ADR-0363 결정 2). 월렛이 이름으로 d5 §5.13의 '다시 확인 필요'·'저장소 유실, 입장 시작 전'·'저장소 유실, 입장 시작 뒤'를 가른다
    if (e.code === 'REAUTH_REQUIRED' || e.code === 'ENTRY_STARTED') throw new ProblemError({ type: 'reauth-required' });
    if (e.code === 'REISSUE_REQUIRED')
      throw new ProblemError({ type: 'reissue-required' });
    if (e.code === 'REISSUE_AT_BOOTH') throw new ProblemError({ type: 'reissue-at-booth' });
    if (e.code === 'REAUTH_UNAVAILABLE') throw new ProblemError({ type: 'reauth-unavailable', retryAfterSeconds: 5 });
    if (e.code === 'REISSUE_LIMIT') throw new ProblemError({ type: 'too-many-requests', retryAfterSeconds: 86_400 });
    if (e.code === 'BOOTH_NOT_ALLOWED') throw new ProblemError({ type: 'booth-not-authorized' });
    if (e.code === 'ON_PAPER') throw new ProblemError({ type: 'ticket-on-paper' });
    if (e.code === 'TRANSFER_NOT_ALLOWED') throw new ProblemError({ type: 'transfer-not-allowed' });
  }
  throw e;
}

@Controller('v1/tickets')
export class TicketDeviceKeysController {
  constructor(private readonly keys: DeviceKeys) {}

  @Post(':ticketId/device-keys')
  @HttpCode(201)
  @Roles(['fan'])
  @ContractRouteSchema({
    params: CreateTicketDeviceKeyParams,
    headers: CreateTicketDeviceKeyHeader,
    body: CreateTicketDeviceKeyBody,
    responses: { 201: CreateTicketDeviceKeyResponse },
  })
  async create(
    @ContractParams(CreateTicketDeviceKeyParams) params: z.output<typeof CreateTicketDeviceKeyParams>,
    @ContractBody(CreateTicketDeviceKeyBody) body: z.output<typeof CreateTicketDeviceKeyBody>,
    @CurrentPrincipal() me: Principal,
    @Headers('x-reauth-token') reauthToken: string | undefined,
  ): Promise<z.output<typeof CreateTicketDeviceKeyResponse>> {
    try {
      return await this.keys.register({
        ticketId: params.ticketId,
        accountId: me.accountId,
        sessionId: me.sessionId,
        ...(reauthToken !== undefined ? { reauthToken } : {}),
        publicKeyJwk: body.publicKeyJwk,
        reason: body.reason,
        ...(body.boothRequestId !== undefined ? { boothRequestId: body.boothRequestId } : {}),
      });
    } catch (e) {
      problem(e);
    }
  }
}
