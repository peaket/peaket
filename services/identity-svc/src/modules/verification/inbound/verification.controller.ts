// 받는 층: 휴대폰 본인확인 시작·결과 확정·결과 조회(openapi /v1/identity/verifications*, docs/features/identity.md §5, FR-002).
// 팬 경로라 게이트웨이가 넘긴 신원으로 계정을 정하고, 남의 건은 404다. 결과 응답은 캐시하지 않는다.
import { Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ContractBody, ContractRouteSchema, CurrentPrincipal, type Principal, ProblemError, Roles, type ProblemType } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { ConfirmVerification } from '../application/confirm-verification.js';
import { GetVerificationResult } from '../application/get-verification-result.js';
import { StartBoothReverification } from '../application/start-booth-reverification.js';
import { StartVerification } from '../application/start-verification.js';
import { VerificationError } from '../application/verification-error.js';
import { PURPOSES } from '../domain/verification.js';

// openapi 요청 본문 모양(계약 생성물의 작업별 스키마가 operationId 정리(wbs 0.2.3) 뒤 이름이 바뀌어 여기 같은 모양으로 둔다)
const StartBody = z.object({ purpose: z.enum(PURPOSES).default('FIRST'), next: z.string().max(512) }).strict();
const BoothStartBody = z.object({ ticketId: z.string(), consent: z.boolean(), next: z.string().max(512).optional() }).strict();
const BoothStartResult = z.object({
  verificationId: z.string(),
  window: z.object({ url: z.string(), method: z.enum(['GET', 'POST']), fields: z.record(z.string(), z.string()), mode: z.enum(['POPUP', 'REDIRECT']) }),
  expiresAt: z.string(),
});
const ResultBody = z.object({ providerResult: z.record(z.string(), z.string()) }).strict();

const PROBLEM: Record<VerificationError['code'], { type: ProblemType; retryAfterSeconds?: number }> = {
  NEXT_INVALID: { type: 'next-invalid' },
  ALREADY_VERIFIED: { type: 'already-verified' },
  NOT_FOUND: { type: 'verification-not-found' },
  DUPLICATE_ACCOUNT: { type: 'duplicate-account' },
  PROVIDER_DOWN: { type: 'provider-down', retryAfterSeconds: 30 },
  PURPOSE_UNSUPPORTED: { type: 'purpose-not-supported' },
  UNDER_14: { type: 'under-14' },
  CONSENT: { type: 'booth-consent-required' },
  NOT_VERIFIED: { type: 'booth-mismatch' },
  BOOTH_MISMATCH: { type: 'booth-mismatch' },
  TOKEN: { type: 'invalid-booth-token' },
};

async function problem<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof VerificationError) throw new ProblemError(PROBLEM[e.code]);
    throw e;
  }
}

@Controller('v1/identity/verifications')
export class VerificationController {
  constructor(
    private readonly startVerification: StartVerification,
    private readonly confirmVerification: ConfirmVerification,
    private readonly getResult: GetVerificationResult,
  ) {}
  @Post()
  @Roles(['fan', 'staff'])
  @HttpCode(201)
  async start(@ContractBody(StartBody) body: z.output<typeof StartBody>, @CurrentPrincipal() me: Principal) {
    const r = await problem(this.startVerification.run({ accountId: me.accountId, sessionId: me.sessionId, purpose: body.purpose, next: body.next }));
    return { verificationId: r.verificationId, window: r.window, expiresAt: new Date(r.expiresAt).toISOString() };
  }

  @Post(':verificationId/result')
  @Roles(['fan', 'staff'])
  @HttpCode(200)
  async confirm(@Param('verificationId') id: string, @ContractBody(ResultBody) body: z.output<typeof ResultBody>, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply) {
    void reply.header('cache-control', 'no-store');
    return problem(this.confirmVerification.run({ accountId: me.accountId, verificationId: id, providerResult: body.providerResult }));
  }

  @Get(':verificationId/result')
  @Roles(['fan', 'staff'])
  async result(@Param('verificationId') id: string, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply) {
    void reply.header('cache-control', 'no-store');
    return problem(this.getResult.run({ accountId: me.accountId, verificationId: id }));
  }
}

/**
 * 부스 재발급 1/3단계: 대조 목적 동의를 받고 본인확인을 시작한다(openapi createIdentityBoothReverification, F-05-12).
 * 결과 확정은 기존 POST /v1/identity/verifications/{id}/result가 BOOTH 목적이면 resultToken(reverificationToken)을 준다.
 */
@Controller('v1/identity')
export class BoothReverificationController {
  constructor(private readonly boothReverifications: StartBoothReverification) {}

  @Post('booth-reverifications')
  @Roles(['fan'])
  @HttpCode(201)
  @ContractRouteSchema({ body: BoothStartBody, responses: { 201: BoothStartResult } })
  async start(@ContractBody(BoothStartBody) body: z.output<typeof BoothStartBody>, @CurrentPrincipal() me: Principal) {
    const r = await problem(
      this.boothReverifications.run({ accountId: me.accountId, sessionId: me.sessionId, ticketId: body.ticketId, consent: body.consent, next: body.next ?? '/' }),
    );
    return { verificationId: r.verificationId, window: r.window, expiresAt: new Date(r.expiresAt).toISOString() };
  }
}
