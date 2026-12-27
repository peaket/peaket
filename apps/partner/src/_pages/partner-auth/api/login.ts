// 로그인 두 단계가 함께 쓰는 통로(openapi POST /v1/partner/auth/sessions).
import { createPartnerLoginSession } from '@/shared/api/partner-live';
import type { LoginTransport } from '../model/login-live';

export const loginTransport: LoginTransport = { createSession: createPartnerLoginSession };
