// 초대 손님에게 종이 표를 주는 기능(ADR-0712, docs/features/reserved-seats.md §5.2)
export { InvitationDesk, type InvitationApi, type InvitationDeskView } from './model/invitation-desk.ts';
export { foundInvitations, invitationStatusOf } from './model/invitation-text.ts';
