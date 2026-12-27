// 초대 수락의 통로(openapi /v1/partner/auth/invitation-*, 일곱).
import {
  beginPartnerInvitationPasskey,
  beginPartnerInvitationTotp,
  completePartnerInvitation,
  confirmPartnerInvitationTotp,
  finishPartnerInvitationPasskey,
  setPartnerInvitationPassword,
  startPartnerInvitation,
} from '@/shared/api/partner-live';
import type { InviteTransport } from '../model/invite-live';

export const inviteTransport: InviteTransport = {
  start: startPartnerInvitation,
  setPassword: setPartnerInvitationPassword,
  beginTotp: beginPartnerInvitationTotp,
  confirmTotp: confirmPartnerInvitationTotp,
  beginPasskey: beginPartnerInvitationPasskey,
  finishPasskey: finishPartnerInvitationPasskey,
  complete: completePartnerInvitation,
};
