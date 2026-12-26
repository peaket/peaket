// 관리 계정이 자기 계정의 보안을 바꾼 일을 법정 접속기록에 한 줄 남긴다(ADR-0602, D25-30, ASVS v5.0.0-16.3.1).
// 비밀번호·시드·인증 코드·복구 코드·재인증 토큰·끊은 세션 ID는 싣지 않는다.
import type { FastifyRequest } from 'fastify';
import { type LegalAccessEvent, type LegalAccessFailure, recordLegalAccess } from '../../session/legal-access-log.js';
import { clientIpOf, requestIdOf, userAgentOf } from './admin-login.controller.js';

export interface AdminSecurityEvent {
  event: Extract<LegalAccessEvent, 'PASSKEY' | 'PASSWORD_CHANGE' | 'TOTP' | 'RECOVERY_CODES' | 'SESSION_END'>;
  act?: 'REGISTER' | 'REMOVE';
}

/** failure가 null이면 성공이다. 계정을 모르면(초대 단계 토큰이 틀림) accountId를 비운다 */
export function recordAdminSecurity(what: AdminSecurityEvent, who: { accountId?: string }, req: FastifyRequest, failure: LegalAccessFailure | null): void {
  recordLegalAccess({
    ...what,
    ...(failure === null ? { result: 'SUCCESS' } : { result: 'FAILED', failure }),
    accountId: who.accountId,
    clientIp: clientIpOf(req),
    userAgent: userAgentOf(req),
    requestId: requestIdOf(req),
    isAdmin: true,
  });
}
