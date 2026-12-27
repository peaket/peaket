// 초대 수락(SCR-020 ④).
import type { AdminInvitationAcceptance, AdminInvitationProgress, AdminInvitationTotpConfirmed, AdminInvitationTotpEnrollment, AdminPasskey, AdminPasskeyRegistration, WebAuthnAttestation } from '@peaket/api-client/model';
import { load } from './files.ts';

// 세션이 없는 공개 작업이다. 초대 토큰과 단계 토큰(acceptanceStep)은 본문에만 싣고 주소·머리에 싣지 않는다(guidelines §9).
// 멱등 키를 받지 않는 쓰기라 api-client가 스스로 다시 보내지 않는다.

/** 비밀번호·복구 코드 해시와 키 서비스가 걸려 로그인과 같은 한도를 쓴다 */
const INVITATION_TIMEOUT_MS = 20_000;

export async function startPartnerInvitation(invitationToken: string): Promise<AdminInvitationAcceptance> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminInvitationAcceptance>(OPERATIONS.createPartnerAuthInvitationAcceptance, { body: { invitationToken }, timeoutMs: INVITATION_TIMEOUT_MS });
}

export async function setPartnerInvitationPassword(acceptanceStep: string, password: string): Promise<AdminInvitationProgress> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminInvitationProgress>(OPERATIONS.createPartnerAuthInvitationPassword, { body: { acceptanceStep, password }, timeoutMs: INVITATION_TIMEOUT_MS });
}

export async function beginPartnerInvitationTotp(acceptanceStep: string): Promise<AdminInvitationTotpEnrollment> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminInvitationTotpEnrollment>(OPERATIONS.createPartnerAuthInvitationTotpEnrollment, { body: { acceptanceStep }, timeoutMs: INVITATION_TIMEOUT_MS });
}

export async function confirmPartnerInvitationTotp(acceptanceStep: string, code: string): Promise<AdminInvitationTotpConfirmed> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminInvitationTotpConfirmed>(OPERATIONS.createPartnerAuthInvitationTotpConfirmation, { body: { acceptanceStep, code }, timeoutMs: INVITATION_TIMEOUT_MS });
}

export async function beginPartnerInvitationPasskey(acceptanceStep: string): Promise<AdminPasskeyRegistration> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminPasskeyRegistration>(OPERATIONS.createPartnerAuthInvitationPasskeyRegistration, { body: { acceptanceStep }, timeoutMs: INVITATION_TIMEOUT_MS });
}

export async function finishPartnerInvitationPasskey(acceptanceStep: string, registrationId: string, credential: WebAuthnAttestation): Promise<AdminPasskey> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<AdminPasskey>(OPERATIONS.createPartnerAuthInvitationPasskey, { body: { acceptanceStep, registrationId, credential }, timeoutMs: INVITATION_TIMEOUT_MS });
}

/** 204라 본문이 없고 세션 쿠키도 주지 않는다. 화면은 로그인으로 보낸다 */
export async function completePartnerInvitation(acceptanceStep: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.createPartnerAuthInvitationCompletion, { body: { acceptanceStep, recoveryCodesSaved: true }, timeoutMs: INVITATION_TIMEOUT_MS });
}
