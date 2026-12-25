// 현장 스태프의 인증 작업을 법정 접속기록에 남긴다(소유자 결정 D25-8 다12, docs/security/asvs/offline-gate.md 16.3.1).
// 스캐너 로그인 승인·거부와 스태프 초대 수락의 성공·실패다. 확인 코드·초대 토큰·이메일은 싣지 않는다.
import type { FastifyRequest } from 'fastify';
import { DeviceApprovalError } from '../application/device-approvals.js';
import { StaffInvitationError } from '../application/staff-invitations.js';
import { type LegalAccessEvent, type LegalAccessFailure, recordLegalAccess } from '../legal-access-log.js';

const APPROVAL: Record<DeviceApprovalError['code'], LegalAccessFailure> = {
  NOT_FOUND: 'code',
  ALREADY_HANDLED: 'code',
  STAFF_ASSIGNMENT_MISSING: 'assignment',
  ASSIGNMENT_NOT_ALLOWED: 'assignment',
  ASSIGNMENT_REQUIRED: 'assignment',
  OTHER_PARTNER_DEVICE: 'assignment',
  PROXY_NOT_ALLOWED: 'assignment',
  OUTSIDE_STAFF_HOURS: 'hours',
  ACCOUNT_INACTIVE: 'account',
  RATE_LIMITED: 'limited',
  APPROVAL_CONFLICT: 'conflict',
};
const INVITATION: Record<Exclude<StaffInvitationError['code'], 'LIMIT'>, LegalAccessFailure> = {
  INVITATION_INVALID: 'invitation',
  EMAIL_MISMATCH: 'account',
  EMAIL_UNVERIFIED: 'account',
  PHONE_UNVERIFIED: 'account',
  PHONE_UNAVAILABLE: 'unavailable',
  ASSIGNMENT_EXISTS: 'conflict',
  CONSENT_REQUIRED: 'consent',
  CONSENT_OUTDATED: 'consent',
};

/** 실패의 종류. 모르는 오류(저장소가 답하지 않음 등)는 unavailable이다 */
function failureOf(e: unknown): LegalAccessFailure {
  if (e instanceof DeviceApprovalError) return APPROVAL[e.code];
  if (e instanceof StaffInvitationError && e.code !== 'LIMIT') return INVITATION[e.code];
  return 'unavailable';
}

/** run을 돌리고 그 결과를 한 줄 남긴다. 실패는 남긴 뒤 그대로 던진다 */
export async function withStaffAccessLog<T>(i: { event: Extract<LegalAccessEvent, 'SCANNER_APPROVAL' | 'INVITATION_ACCEPT'>; act?: 'APPROVE' | 'DENY'; accountId: string; request: FastifyRequest }, run: () => Promise<T>): Promise<T> {
  const ua = i.request.headers['user-agent'];
  const rid = i.request.headers['x-request-id'];
  const common = {
    event: i.event,
    ...(i.act !== undefined ? { act: i.act } : {}),
    accountId: i.accountId,
    clientIp: i.request.ip,
    ...(typeof ua === 'string' && ua !== '' ? { userAgent: ua } : {}),
    requestId: typeof rid === 'string' && rid !== '' ? rid : i.request.id,
  };
  try {
    const r = await run();
    recordLegalAccess({ ...common, result: 'SUCCESS' });
    return r;
  } catch (e) {
    recordLegalAccess({ ...common, result: 'FAILED', failure: failureOf(e) });
    throw e;
  }
}
