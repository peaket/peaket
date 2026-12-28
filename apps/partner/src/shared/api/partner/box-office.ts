// 회차의 매표소 판매(SCR-037, ADR-0648). 켜기와 끄기는 파트너 관리자만 한다.
import type { PartnerBoxOffice } from '@peaket/api-client/model';
import { load } from './files.ts';

export async function getPartnerBoxOffice(eventId: string, signal?: AbortSignal): Promise<PartnerBoxOffice> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerBoxOffice>(OPERATIONS.getPartnerEventBoxOffice, { params: { eventId }, signal });
}

/** 매표소 판매 켜기·끄기. 바뀐 값을 돌려준다. 같은 값을 다시 보내도 된다 */
export async function putPartnerBoxOffice(eventId: string, enabled: boolean): Promise<PartnerBoxOffice> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerBoxOffice>(OPERATIONS.putPartnerEventBoxOffice, { params: { eventId }, body: { enabled } });
}
