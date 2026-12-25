// 받는 층: 계정 설정의 프로필과 선택 동의(openapi GET·PATCH /v1/identity/profile, PUT·DELETE /v1/identity/consents/{kind}, PUT /v1/identity/human-check-consent,
// docs/features/identity.md §8 '계정 설정', SCR-017 ④·⑦, FR-017, POL-019·023). gw-fan이 넘긴 신원(계정·세션)을 쓴다. 응답은 캐시하지 않는다.
// 프로필은 이메일·연계정보를 싣지 않고 휴대폰 번호는 가린 값만 준다. 선택 동의는 마케팅 알림·휴대폰 번호 수집 둘뿐이다(경로 스키마가 거른다).
import { Controller, Delete, Get, Headers, HttpCode, Param, Patch, Put, Res, UnauthorizedException } from '@nestjs/common';
import { DeleteIdentityConsentParams, GetIdentityProfileResponse, PutIdentityConsentParams, PutIdentityConsentResponse, UpdateIdentityProfileBody, UpdateIdentityProfileResponse } from '@peaket/contracts/openapi/identity';
import { COOKIE_CHALLENGE, ContractBody, ContractRouteSchema, CurrentPrincipal, type Principal, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { AccountError } from '../application/account-error.js';
import { ConsentError } from '../application/consent-error.js';
import { DeleteIdentityConsent } from '../application/delete-identity-consent.js';
import { GetIdentityProfile, type IdentityConsentView, type IdentityProfileView } from '../application/get-identity-profile.js';
import { PutIdentityConsent } from '../application/put-identity-consent.js';
import { RecordHumanCheckConsent } from '../application/record-human-check-consent.js';
import { ProfileUpdateError, type ProfileUpdateErrorCode, UpdateIdentityProfile } from '../application/update-identity-profile.js';

/** 세션이 끝난 경우는 인증 가드의 401과 같은 모양이다 */
function unauthorized(reply: FastifyReply): UnauthorizedException {
  void reply.header('www-authenticate', COOKIE_CHALLENGE);
  return new UnauthorizedException();
}

// 계약의 minProperties 1은 생성한 스키마에 실리지 않아 여기서 본다. 바꿀 칸이 없는 본문은 400이다
const UpdateBody = UpdateIdentityProfileBody.refine((b) => Object.keys(b).length > 0, { message: '바꿀 칸이 없다' });

const UPDATE_PROBLEM: Record<ProfileUpdateErrorCode, { type: string; status: number; title: string }> = {
  NICKNAME_INVALID: { type: 'nickname-invalid', status: 400, title: '닉네임 꼴이 맞지 않습니다' },
  NICKNAME_TAKEN: { type: 'nickname-taken', status: 409, title: '이미 사용 중인 닉네임입니다' },
  CONTACT_VERIFICATION_REQUIRED: { type: 'contact-verification-required', status: 422, title: '새 번호로 휴대폰 본인확인을 해 주세요' },
  ACCOUNT_CLOSING: { type: 'account-closing', status: 409, title: '탈퇴를 처리하는 중인 계정입니다' },
};

@Controller('v1/identity')
export class ProfileController {
  constructor(
    private readonly profile: GetIdentityProfile,
    private readonly consent: PutIdentityConsent,
    private readonly removeConsent: DeleteIdentityConsent,
    private readonly update: UpdateIdentityProfile,
    private readonly humanCheckConsent: RecordHumanCheckConsent,
  ) {}

  /** 내 프로필과 동의 상태(SCR-017 ①·④·⑦). 부른 세션이 이미 끝났으면 401 */
  @Get('profile')
  @ContractRouteSchema({ responses: { 200: GetIdentityProfileResponse } })
  @Roles(['fan'])
  async get(@CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply): Promise<IdentityProfileView> {
    void reply.header('cache-control', 'no-store');
    try {
      return await this.profile.run({ accountId: me.accountId, sessionId: me.sessionId });
    } catch (e) {
      if (e instanceof AccountError && e.code === 'SESSION_ENDED') throw unauthorized(reply);
      throw e;
    }
  }

  /** 내 프로필 고치기(SCR-017 ⑦). 보낸 칸만 바꾸고 바뀐 프로필을 준다. 새 연락처는 본인확인으로만 받는다(ADR-0591) */
  @Patch('profile')
  @ContractRouteSchema({ responses: { 200: UpdateIdentityProfileResponse } })
  @Roles(['fan'])
  @HttpCode(200)
  async patch(
    @ContractBody(UpdateBody) body: z.output<typeof UpdateBody>,
    @CurrentPrincipal() me: Principal,
    @Headers('x-reauth-token') reauthToken: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IdentityProfileView> {
    void reply.header('cache-control', 'no-store');
    try {
      return await this.update.run({ accountId: me.accountId, sessionId: me.sessionId, reauthToken: reauthToken ?? '', update: body });
    } catch (e) {
      if (e instanceof AccountError && e.code === 'SESSION_ENDED') throw unauthorized(reply);
      if (e instanceof AccountError && e.code === 'REAUTH_REQUIRED') throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 로그인해 확인해 주세요' });
      if (e instanceof ProfileUpdateError) throw new ProblemError(UPDATE_PROBLEM[e.code]);
      throw e;
    }
  }

  /** 사람 확인 도구를 띄우기 전의 동의(SCR-009, ADR-0590). 같은 판을 다시 보내도 204다(멱등) */
  @Put('human-check-consent')
  @ContractRouteSchema({ responses: { 204: z.object({}).strict() } })
  @Roles(['fan'])
  @HttpCode(204)
  async recordHumanCheckConsent(@CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    void reply.header('cache-control', 'no-store');
    try {
      await this.humanCheckConsent.run({ accountId: me.accountId, sessionId: me.sessionId });
    } catch (e) {
      if (e instanceof AccountError && e.code === 'SESSION_ENDED') throw unauthorized(reply);
      throw e;
    }
  }

  /** 선택 동의 켜기(SCR-017 ④). 같은 판을 다시 보내면 같은 동의 일시로 200이다(멱등) */
  @Put('consents/:kind')
  @ContractRouteSchema({ params: PutIdentityConsentParams, responses: { 200: PutIdentityConsentResponse } })
  @Roles(['fan'])
  @HttpCode(200)
  async put(@Param('kind') kind: string, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply): Promise<IdentityConsentView> {
    void reply.header('cache-control', 'no-store');
    try {
      return await this.consent.run({ accountId: me.accountId, sessionId: me.sessionId, kind });
    } catch (e) {
      if (e instanceof AccountError && e.code === 'SESSION_ENDED') throw unauthorized(reply);
      // 경로 스키마가 먼저 400을 내므로 여기 오는 것은 유스케이스를 직접 부른 길뿐이다(계약의 path enum 밖)
      if (e instanceof ConsentError) throw new ProblemError({ type: 'consent-kind-invalid', status: 400, title: '선택 동의 종류가 아닙니다' });
      throw e;
    }
  }

  /** 선택 동의 끄기(SCR-017 ④). 그 종류의 행을 모두 지우고, 없어도 204다(멱등). PRIVACY_PHONE이면 계정의 휴대폰 번호도 비운다 */
  @Delete('consents/:kind')
  @ContractRouteSchema({ params: DeleteIdentityConsentParams, responses: { 204: z.object({}).strict() } })
  @Roles(['fan'])
  @HttpCode(204)
  async remove(@Param('kind') kind: string, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    void reply.header('cache-control', 'no-store');
    try {
      await this.removeConsent.run({ accountId: me.accountId, sessionId: me.sessionId, kind });
    } catch (e) {
      if (e instanceof AccountError && e.code === 'SESSION_ENDED') throw unauthorized(reply);
      // 경로 스키마가 먼저 400을 내므로 여기 오는 것은 유스케이스를 직접 부른 길뿐이다(계약의 path enum 밖)
      if (e instanceof ConsentError) throw new ProblemError({ type: 'consent-kind-invalid', status: 400, title: '선택 동의 종류가 아닙니다' });
      throw e;
    }
  }
}
