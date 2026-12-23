// 받는 층: 스캐너 기기 승인 로그인과 기기에서 로그아웃(openapi POST /v1/scanner/device-authorizations·/v1/scanner/token,
// DELETE /v1/scanner/sessions/{sessionId}, GAT-220, ADR-0524).
// 기기 키 DPoP 증명만 요구한다(사람 토큰 없음). Origin이 스캐너 PWA 출처가 아니면 거절한다(ADR-0065 결정 10).
import { Controller, Delete, Headers, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { CreateScannerDeviceAuthorizationBody, CreateScannerDeviceAuthorizationResponse, CreateScannerTokenBody, CreateScannerTokenResponse, DeleteScannerSessionParams } from '@peaket/contracts/openapi/scanner';
import {
  assertScannerOrigin as assertOrigin,
  CLOCK,
  type Clock,
  ContractBody,
  ContractParams,
  ContractRouteSchema,
  DpopRejected,
  type DpopReplayStore,
  ProblemError,
  Roles,
  scannerPwaOriginFromEnv,
  verifyDpopProof,
} from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DeviceAuthorizationError, StartDeviceAuthorization } from '../application/start-device-authorization.js';
import { PollScannerToken, ScannerTokenError } from '../application/poll-scanner-token.js';
import { SignOutScanner } from '../application/sign-out-scanner.js';
import { SCANNER_DPOP_REPLAY } from '../domain/ports.js';
import { requestUrlOf } from './request-url.js';
import { rethrowScannerAuth } from './scanner-auth-problem.js';

// 허용 출처 규칙은 platform 것 하나다(offline-gate §6.1 'GAT-170 마감 규칙'). 예전 이름은 호환으로 다시 내보낸다
export { SCANNER_PWA_ORIGIN_ENV } from '@peaket/platform';

function assertScannerOrigin(origin: unknown): void {
  assertOrigin(origin, scannerPwaOriginFromEnv(process.env));
}

function rejectDevice(e: unknown): never {
  if (e instanceof DeviceAuthorizationError) {
    if (e.code === 'RATE_LIMITED') throw new ProblemError({ type: 'scanner-login-rate-limited', status: 429, title: '승인 요청이 너무 잦습니다' });
    if (e.code === 'USER_CODE_UNAVAILABLE') throw new ProblemError({ type: 'user-code-unavailable', status: 409, title: '확인 코드를 새로 받아 주세요' });
    if (e.code === 'DEVICE_REVOKED') throw new ProblemError({ type: 'device-revoked', status: 403, title: '폐기된 스캐너 기기입니다' });
    throw new ProblemError({ type: 'device-unregistered', status: 403, title: '등록되지 않은 스캐너 기기입니다' });
  }
  rethrowScannerAuth(e);
}

@Controller('v1/scanner')
export class ScannerAuthorizationController {
  constructor(
    private readonly start: StartDeviceAuthorization,
    private readonly poll: PollScannerToken,
    private readonly signOut: SignOutScanner,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SCANNER_DPOP_REPLAY) private readonly replay: DpopReplayStore,
  ) {}

  private async jktOf(proof: unknown, request: FastifyRequest): Promise<string> {
    try {
      const verified = await verifyDpopProof({
        proof: typeof proof === 'string' ? proof : '',
        method: request.method,
        url: requestUrlOf(request),
        requireAth: false,
        clock: this.clock,
        replay: this.replay,
      });
      return verified.jkt;
    } catch (e) {
      if (e instanceof DpopRejected) throw new ProblemError({ type: 'invalid-dpop-proof', status: 400, title: 'DPoP 증명이 올바르지 않습니다' });
      throw e;
    }
  }

  @Post('device-authorizations')
  @HttpCode(200)
  @ContractRouteSchema({ body: CreateScannerDeviceAuthorizationBody, responses: { 200: CreateScannerDeviceAuthorizationResponse } })
  @Roles(['public'])
  async authorize(
    @Headers('origin') origin: unknown,
    @Headers('dpop') proof: unknown,
    @ContractBody(CreateScannerDeviceAuthorizationBody) _body: z.output<typeof CreateScannerDeviceAuthorizationBody>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<z.output<typeof CreateScannerDeviceAuthorizationResponse>> {
    void reply.header('cache-control', 'no-store');
    assertScannerOrigin(origin);
    const jkt = await this.jktOf(proof, request);
    try {
      return await this.start.run({ jkt });
    } catch (e) {
      rejectDevice(e);
    }
  }

  @Post('token')
  @HttpCode(200)
  @ContractRouteSchema({ body: CreateScannerTokenBody, responses: { 200: CreateScannerTokenResponse } })
  @Roles(['public'])
  async token(
    @Headers('origin') origin: unknown,
    @Headers('dpop') proof: unknown,
    @ContractBody(CreateScannerTokenBody) body: z.output<typeof CreateScannerTokenBody>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    void reply.header('cache-control', 'no-store');
    assertScannerOrigin(origin);
    const jkt = await this.jktOf(proof, request);
    try {
      return await this.poll.run({ deviceCode: body.deviceCode, jkt });
    } catch (e) {
      if (e instanceof ScannerTokenError) {
        if (e.code === 'device_revoked') throw new ProblemError({ type: 'device-revoked', status: 403, title: '폐기된 스캐너 기기입니다' });
        void reply.code(400);
        return {
          error: e.code,
          ...(e.retryAfterSec !== undefined ? { interval: e.retryAfterSec } : {}),
          ...(e.code === 'authorization_pending' ? { error_description: '사용자의 승인을 기다리는 중입니다' } : {}),
        };
      }
      rethrowScannerAuth(e);
    }
  }

  @Delete('sessions/:sessionId')
  @HttpCode(204)
  @ContractRouteSchema({ params: DeleteScannerSessionParams, responses: { 204: z.object({}).strict() } })
  @Roles(['public'])
  async endSession(
    @Headers('origin') origin: unknown,
    @Headers('dpop') proof: unknown,
    @ContractParams(DeleteScannerSessionParams) params: z.output<typeof DeleteScannerSessionParams>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    void reply.header('cache-control', 'no-store');
    assertScannerOrigin(origin);
    const jkt = await this.jktOf(proof, request);
    try {
      await this.signOut.run({ scannerSessionId: params.sessionId, jkt });
    } catch (e) {
      rejectDevice(e);
    }
  }
}
