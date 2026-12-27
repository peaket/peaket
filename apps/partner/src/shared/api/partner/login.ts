// 로그인 1·2단계(SCR-020).
import { load } from './files.ts';

/** POST /v1/partner/auth/sessions 본문 1단계(openapi AdminLoginPasswordStep) */
export interface PartnerLoginPasswordStep {
  email: string;
  password: string;
  deviceId?: string;
  humanCheckToken?: string;
}

/** POST /v1/partner/auth/sessions 본문 2단계(openapi AdminLoginSecondStep) */
export interface PartnerLoginSecondStep {
  loginStep: string;
  code: string;
}

/** 200 1단계 통과(openapi AdminLoginStep). 세션 쿠키는 아직 없고 loginStep을 2단계에 그대로 보낸다 */
export interface PartnerLoginStep {
  next: 'TOTP';
  loginStep: string;
  expiresInSeconds: number;
}

/** 200 2단계 통과(openapi AdminLoginDone). 세션 쿠키 둘은 응답 머리(Set-Cookie)로만 온다 */
export interface PartnerLoginDone {
  next: 'DONE';
}

export type PartnerLoginResponse = PartnerLoginStep | PartnerLoginDone;

/**
 * 로그인 1·2단계(openapi createPartnerAuthSession). 같은 경로에 본문 모양으로 단계를 고른다.
 * 토큰·비밀번호·코드를 주소·쿼리에 싣지 않고 본문에만 넣는다. 쿠키는 브라우저가 `credentials: include`로 받는다.
 */
export async function createPartnerLoginSession(
  body: PartnerLoginPasswordStep | PartnerLoginSecondStep,
  signal?: AbortSignal,
): Promise<PartnerLoginResponse> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerLoginResponse>(OPERATIONS.createPartnerAuthSession, { body, signal, timeoutMs: 20_000 });
}
