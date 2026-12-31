// 회차의 추가 오픈(SCR-075, ADR-0707). 바꾸는 일은 파트너 관리자만 부른다.
// 쓰기에 멱등 키가 없다. 같은 시각으로 다시 등록하거나 다시 취소해도 서버는 한 번만 적는다.
import type { ExtraOpen, ListPartnerEventExtraOpens200 } from '@peaket/api-client/model';
import { load } from './files.ts';

/** 최근 것부터 */
export async function listExtraOpens(eventId: string, signal?: AbortSignal): Promise<ExtraOpen[]> {
  const { partnerApi, OPERATIONS } = await load();
  return (await partnerApi().request<ListPartnerEventExtraOpens200>(OPERATIONS.listPartnerEventExtraOpens, { params: { eventId }, signal })).items;
}

export async function registerExtraOpen(eventId: string, opensAt: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.createPartnerEventExtraOpen, { params: { eventId }, body: { opensAt } });
}

export async function cancelExtraOpen(eventId: string): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.createPartnerEventExtraOpenCancellation, { params: { eventId } });
}
