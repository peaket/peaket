// 회차의 매표소 판매(SCR-037, ADR-0648). 켜기와 끄기는 파트너 관리자만 한다.
import type { PartnerBoxOffice, PartnerWalkupSale, PartnerWalkupSalePage } from '@peaket/api-client/model';
import { load } from './files.ts';

export async function getPartnerBoxOffice(eventId: string, signal?: AbortSignal): Promise<PartnerBoxOffice> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerBoxOffice>(OPERATIONS.getPartnerEventBoxOffice, { params: { eventId }, signal });
}

/** 매표소 판매 기록을 끝까지 읽는다. 하루에 수천 건이라 한 번에 모아도 된다 */
export async function listPartnerBoxOfficeSales(eventId: string): Promise<PartnerWalkupSale[]> {
  const { partnerApi, OPERATIONS } = await load();
  const sales: PartnerWalkupSale[] = [];
  let cursor: string | null = null;
  do {
    const page: PartnerWalkupSalePage = await partnerApi().request<PartnerWalkupSalePage>(OPERATIONS.listPartnerEventBoxOfficeSales, { params: { eventId }, query: cursor === null ? {} : { cursor } });
    sales.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return sales;
}

/** 매표소 판매 켜기·끄기. 바뀐 값을 돌려준다. 같은 값을 다시 보내도 된다 */
export async function putPartnerBoxOffice(eventId: string, enabled: boolean): Promise<PartnerBoxOffice> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerBoxOffice>(OPERATIONS.putPartnerEventBoxOffice, { params: { eventId }, body: { enabled } });
}
