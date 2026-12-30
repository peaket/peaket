// 회차의 유보석과 초대권(SCR-075, ADR-0710~0712). 바꾸는 일과 초대권 목록은 파트너 관리자만 부른다.
// 쓰기에 멱등 키가 없다. 이미 유보했거나 푼 좌석은 서버가 상태로 가려 두 번 처리하지 않는다.
import type {
  CreatePartnerEventInvitations201,
  CreatePartnerEventInvitationsBody,
  CreatePartnerEventReservedSeats201,
  CreatePartnerEventReservedSeatsBody,
  CreatePartnerEventReservedSeatRelease200,
  Invitation,
  ListPartnerEventInvitations200,
  ListPartnerEventReservableSeats200,
  PutPartnerEventReservedSeatScheduleBody,
  ReservableSeat,
  ReservedSeatBoard,
} from '@peaket/api-client/model';
import { load } from './files.ts';

export async function getReservedSeatBoard(eventId: string, signal?: AbortSignal): Promise<ReservedSeatBoard> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<ReservedSeatBoard>(OPERATIONS.getPartnerEventReservedSeats, { params: { eventId }, signal });
}

export async function listReservableSeats(eventId: string, sectionId: string, signal?: AbortSignal): Promise<ReservableSeat[]> {
  const { partnerApi, OPERATIONS } = await load();
  const page = await partnerApi().request<ListPartnerEventReservableSeats200>(OPERATIONS.listPartnerEventReservableSeats, { params: { eventId }, query: { sectionId }, signal });
  return page.items;
}

export async function reserveSeats(eventId: string, body: CreatePartnerEventReservedSeatsBody): Promise<number> {
  const { partnerApi, OPERATIONS } = await load();
  return (await partnerApi().request<CreatePartnerEventReservedSeats201>(OPERATIONS.createPartnerEventReservedSeats, { params: { eventId }, body })).items.length;
}

/** 푼 좌석 수를 돌려준다 */
export async function releaseReservedSeats(eventId: string, reservationIds: string[]): Promise<number> {
  const { partnerApi, OPERATIONS } = await load();
  return (await partnerApi().request<CreatePartnerEventReservedSeatRelease200>(OPERATIONS.createPartnerEventReservedSeatRelease, { params: { eventId }, body: { reservationIds } })).releasedCount;
}

export async function scheduleReservedSeats(eventId: string, body: PutPartnerEventReservedSeatScheduleBody): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.putPartnerEventReservedSeatSchedule, { params: { eventId }, body });
}

/** 받는 사람의 이름이 든 목록. 부를 때마다 서버가 접속기록을 남긴다 */
export async function listInvitations(eventId: string, signal?: AbortSignal): Promise<Invitation[]> {
  const { partnerApi, OPERATIONS } = await load();
  return (await partnerApi().request<ListPartnerEventInvitations200>(OPERATIONS.listPartnerEventInvitations, { params: { eventId }, signal })).items;
}

export async function issueInvitations(eventId: string, body: CreatePartnerEventInvitationsBody): Promise<number> {
  const { partnerApi, OPERATIONS } = await load();
  return (await partnerApi().request<CreatePartnerEventInvitations201>(OPERATIONS.createPartnerEventInvitations, { params: { eventId }, body })).items.length;
}

export async function reclaimInvitation(eventId: string, invitationId: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.createPartnerEventInvitationCancellation, { params: { eventId }, body: { invitationId } });
}
