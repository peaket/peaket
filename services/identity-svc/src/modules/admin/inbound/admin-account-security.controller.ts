// 받는 층: '내 계정'의 보안 경로 여섯. 파트너 콘솔(SCR-020, F-07-13)과 관제 콘솔(SCR-028, ADR-0602)이 같은 규칙을 쓴다.
// 바꾼 일과 거절은 법정 접속기록에 남긴다. 다시 등록 시작은 아직 바뀐 것이 없어 거절만 남긴다.
// 재인증 토큰은 X-Reauth-Token 머리로만 받고, 응답은 모두 캐시하지 않는다. 오류는 Problem으로 바꾼다.
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ContractRouteSchema, CurrentPrincipal, type Principal, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { LegalAccessFailure } from '../../session/legal-access-log.js';
import { AccountSecurityError, type AccountSecurityErrorCode, ManageAccountSecurity } from '../application/manage-account-security.js';
import { type AdminAud, ROLES_OF_AUD } from '../domain/ports.js';
import { type AdminSecurityEvent, recordAdminSecurity } from './admin-access-log.js';

const Empty = z.object({}).strict();
const Confirm = z.object({ code: z.string().min(6).max(32) }).strict();
const SecuritySettingsView = z
  .object({ totpRegistered: z.boolean(), recoveryCodesRemaining: z.number().int().min(0).max(10), passkeyCount: z.number().int().min(0), sessionLimit: z.literal(2) })
  .strict();
const TotpEnrollmentView = z.object({ otpauthUri: z.string() }).strict();
const RecoveryCodesView = z.object({ recoveryCodes: z.array(z.string()).length(10) }).strict();
const DeviceSessionView = z
  .object({ sessionId: z.string(), deviceName: z.string().max(40).nullable(), lastActiveAt: z.string(), current: z.boolean(), otherSessions: z.number().int().min(0) })
  .strict();
const DeviceSessionListView = z.object({ items: z.array(DeviceSessionView) }).strict();
const NoBody = z.object({}).strict();

function bodyOf<T>(schema: z.ZodType<T>, body: unknown, optional = false): T {
  const input = optional && body === undefined ? {} : body;
  const r = schema.safeParse(input);
  if (!r.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
  return r.data;
}

function fail(e: unknown): never {
  if (e instanceof AccountSecurityError) {
    switch (e.code) {
      case 'REAUTH_REQUIRED':
        throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
      case 'SESSION_ENDED':
        throw new UnauthorizedException();
      case 'ENROLLMENT_INVALID':
        throw new ProblemError({ type: 'totp-enrollment-invalid', status: 410, title: '인증 앱 다시 등록을 처음부터 해 주세요' });
      case 'CODE_INVALID':
        // 남은 시도 횟수를 화면에 보여 준다(0이면 한 번 더 틀릴 때 등록이 무효가 되어 처음부터 다시 해야 한다)
        throw new ProblemError({ type: 'reauth-code-invalid', status: 422, title: '인증 앱 코드가 맞지 않습니다', normalBranch: true, extensions: { remainingAttempts: e.remainingAttempts ?? 0 } });
      case 'TOTP_NOT_REGISTERED':
        throw new ProblemError({ type: 'totp-not-registered', status: 409, title: '인증 앱이 등록되어 있지 않습니다' });
      case 'SESSION_NOT_FOUND':
        throw new ProblemError({ type: 'session-not-found', status: 404, title: '로그인한 기기가 아니거나 이미 로그아웃했습니다' });
    }
  }
  // TOTP 키·저장소·복구 코드 해셔·세션 종료 사건 장애는 닫힌 쪽으로 실패한다
  throw new ProblemError({ type: 'admin-login-unavailable', status: 503, title: '잠시 뒤 다시 시도해 주세요', retryAfterSeconds: 5 });
}

// 재인증 토큰·복구 코드·로그인 기기 목록이 브라우저·중간 캐시에 남지 않게 모든 응답에 붙인다
const noStore = (reply: FastifyReply) => void reply.header('cache-control', 'no-store');

const FAILURE: Record<AccountSecurityErrorCode, LegalAccessFailure> = {
  REAUTH_REQUIRED: 'session',
  SESSION_ENDED: 'session',
  ENROLLMENT_INVALID: 'session',
  CODE_INVALID: 'totp',
  TOTP_NOT_REGISTERED: 'conflict',
  SESSION_NOT_FOUND: 'conflict',
};
const failureOf = (e: unknown): LegalAccessFailure => (e instanceof AccountSecurityError ? FAILURE[e.code] : 'unavailable');

const PARTNER_ROLES = [...ROLES_OF_AUD.partner];
const OPS_ROLES = [...ROLES_OF_AUD.ops];
/** 요청 하나를 낸 사람과 그 응답 */
interface Call {
  aud: AdminAud;
  me: Principal;
  req: FastifyRequest;
  reply: FastifyReply;
}

@Controller()
export class AdminAccountSecurityController {
  constructor(private readonly security: ManageAccountSecurity) {}

  // ── 파트너 콘솔 ──
  @Get('v1/partner/auth/security-settings')
  @Roles(PARTNER_ROLES)
  @ContractRouteSchema({ responses: { 200: SecuritySettingsView } })
  partnerSettings(@CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<object> {
    return this.#settings({ aud: 'partner', me, req, reply });
  }

  @Post('v1/partner/auth/totp-enrollments')
  @Roles(PARTNER_ROLES)
  @ContractRouteSchema({ responses: { 201: TotpEnrollmentView } })
  @HttpCode(201)
  partnerBeginTotp(@Headers('x-reauth-token') token: string | undefined, @Body() body: unknown, @CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<object> {
    return this.#beginTotp({ aud: 'partner', me, req, reply }, token, body);
  }

  @Post('v1/partner/auth/totp-confirmations')
  @Roles(PARTNER_ROLES)
  @ContractRouteSchema({ responses: { 200: RecoveryCodesView } })
  @HttpCode(200)
  partnerConfirmTotp(@Body() body: unknown, @CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<object> {
    return this.#confirmTotp({ aud: 'partner', me, req, reply }, body);
  }

  @Post('v1/partner/auth/recovery-codes')
  @Roles(PARTNER_ROLES)
  @ContractRouteSchema({ responses: { 200: RecoveryCodesView } })
  @HttpCode(200)
  partnerRecreateRecoveryCodes(@Headers('x-reauth-token') token: string | undefined, @Body() body: unknown, @CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<object> {
    return this.#recreateRecoveryCodes({ aud: 'partner', me, req, reply }, token, body);
  }

  @Get('v1/partner/auth/sessions')
  @Roles(PARTNER_ROLES)
  @ContractRouteSchema({ responses: { 200: DeviceSessionListView } })
  partnerListSessions(@CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<object> {
    return this.#listSessions({ aud: 'partner', me, req, reply });
  }

  @Delete('v1/partner/auth/sessions/:sessionId')
  @Roles(PARTNER_ROLES)
  @ContractRouteSchema({ responses: { 204: NoBody } })
  @HttpCode(204)
  partnerEndSession(@Headers('x-reauth-token') token: string | undefined, @Param('sessionId') sessionId: string, @CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    return this.#endSession({ aud: 'partner', me, req, reply }, token, sessionId);
  }

  // ── 관제 콘솔 ──
  @Get('v1/ops/auth/security-settings')
  @Roles(OPS_ROLES)
  @ContractRouteSchema({ responses: { 200: SecuritySettingsView } })
  opsSettings(@CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<object> {
    return this.#settings({ aud: 'ops', me, req, reply });
  }

  @Post('v1/ops/auth/totp-enrollments')
  @Roles(OPS_ROLES)
  @ContractRouteSchema({ responses: { 201: TotpEnrollmentView } })
  @HttpCode(201)
  opsBeginTotp(@Headers('x-reauth-token') token: string | undefined, @Body() body: unknown, @CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<object> {
    return this.#beginTotp({ aud: 'ops', me, req, reply }, token, body);
  }

  @Post('v1/ops/auth/totp-confirmations')
  @Roles(OPS_ROLES)
  @ContractRouteSchema({ responses: { 200: RecoveryCodesView } })
  @HttpCode(200)
  opsConfirmTotp(@Body() body: unknown, @CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<object> {
    return this.#confirmTotp({ aud: 'ops', me, req, reply }, body);
  }

  @Post('v1/ops/auth/recovery-codes')
  @Roles(OPS_ROLES)
  @ContractRouteSchema({ responses: { 200: RecoveryCodesView } })
  @HttpCode(200)
  opsRecreateRecoveryCodes(@Headers('x-reauth-token') token: string | undefined, @Body() body: unknown, @CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<object> {
    return this.#recreateRecoveryCodes({ aud: 'ops', me, req, reply }, token, body);
  }

  @Get('v1/ops/auth/sessions')
  @Roles(OPS_ROLES)
  @ContractRouteSchema({ responses: { 200: DeviceSessionListView } })
  opsListSessions(@CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<object> {
    return this.#listSessions({ aud: 'ops', me, req, reply });
  }

  @Delete('v1/ops/auth/sessions/:sessionId')
  @Roles(OPS_ROLES)
  @ContractRouteSchema({ responses: { 204: NoBody } })
  @HttpCode(204)
  opsEndSession(@Headers('x-reauth-token') token: string | undefined, @Param('sessionId') sessionId: string, @CurrentPrincipal() me: Principal, @Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    return this.#endSession({ aud: 'ops', me, req, reply }, token, sessionId);
  }

  async #settings({ me, reply }: Call): Promise<object> {
    noStore(reply);
    return this.security.settings(me.accountId).catch(fail);
  }

  async #beginTotp({ aud, me, req, reply }: Call, token: string | undefined, body: unknown): Promise<object> {
    noStore(reply);
    bodyOf(Empty, body, true);
    try {
      return await this.security.beginTotp({ aud, accountId: me.accountId, sessionId: me.sessionId, reauthToken: token ?? '' });
    } catch (e) {
      recordAdminSecurity({ event: 'TOTP', act: 'REGISTER' }, me, req, failureOf(e));
      return fail(e);
    }
  }

  async #confirmTotp({ me, req, reply }: Call, body: unknown): Promise<object> {
    noStore(reply);
    const { code } = bodyOf(Confirm, body);
    return this.#recorded({ event: 'TOTP', act: 'REGISTER' }, me, req, () => this.security.confirmTotp({ accountId: me.accountId, sessionId: me.sessionId, code }));
  }

  async #recreateRecoveryCodes({ aud, me, req, reply }: Call, token: string | undefined, body: unknown): Promise<object> {
    noStore(reply);
    bodyOf(Empty, body, true);
    return this.#recorded({ event: 'RECOVERY_CODES' }, me, req, () => this.security.recreateRecoveryCodes({ aud, accountId: me.accountId, sessionId: me.sessionId, reauthToken: token ?? '' }));
  }

  async #listSessions({ aud, me, reply }: Call): Promise<object> {
    noStore(reply);
    try {
      return { items: await this.security.listSessions({ aud, accountId: me.accountId, sessionId: me.sessionId }) };
    } catch (e) {
      return fail(e);
    }
  }

  async #endSession({ aud, me, req, reply }: Call, token: string | undefined, targetSessionId: string): Promise<void> {
    noStore(reply);
    await this.#recorded({ event: 'SESSION_END' }, me, req, () => this.security.endSession({ aud, accountId: me.accountId, sessionId: me.sessionId, reauthToken: token ?? '', targetSessionId }));
  }

  /** 일을 하고 성공이나 거절을 접속기록에 남긴다. 거절은 남긴 뒤 Problem으로 답한다 */
  async #recorded<T>(what: AdminSecurityEvent, me: Principal, req: FastifyRequest, work: () => Promise<T>): Promise<T> {
    let done: T;
    try {
      done = await work();
    } catch (e) {
      recordAdminSecurity(what, me, req, failureOf(e));
      return fail(e);
    }
    recordAdminSecurity(what, me, req, null);
    return done;
  }
}
