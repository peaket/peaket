// 브라우저 초안과 계정 임시저장의 내용 사이의 변환(openapi PartnerDraftContentInput, ADR-0607 결정 3).
// 좌석맵은 저장 본문과 같은 모양으로 보낸다. 가격을 아직 정하지 않은 등급이 있을 수 있어 등급만 따로 싣는다.
import { docFromLayout, saveBody, type LayoutObject, type Trace } from '../../../entities/seatmap/index.ts';
import type { DraftContent, Registered, SeatmapDraft } from './record.ts';

interface AccountSeatmap {
  version: number;
  layout: LayoutObject;
  priceTiers: { tierId: string; name: string; price: number | null }[];
}

export interface AccountContent {
  wizard?: unknown;
  seatmap?: AccountSeatmap;
  trace?: Trace;
  requestKey?: { key: string; body: string };
  registered?: Registered;
}

function toAccountSeatmap({ doc, version }: SeatmapDraft): AccountSeatmap {
  const { priceTiers: _whole, ...layout } = saveBody(doc, version);
  return { version, layout, priceTiers: doc.priceTiers.map(({ tierId, name, price }) => ({ tierId, name, price })) };
}

export const toAccountContent = ({ wizard, seatmap, trace, requestKey, registered }: DraftContent): AccountContent => ({
  ...(wizard !== undefined ? { wizard } : {}),
  ...(seatmap ? { seatmap: toAccountSeatmap(seatmap) } : {}),
  ...(trace ? { trace } : {}),
  ...(requestKey ? { requestKey } : {}),
  ...(registered ? { registered } : {}),
});

export const fromAccountContent = ({ wizard, seatmap, trace, requestKey, registered }: AccountContent): DraftContent => ({
  ...(wizard !== undefined ? { wizard } : {}),
  ...(seatmap ? { seatmap: { version: seatmap.version, doc: docFromLayout({ ...seatmap.layout, priceTiers: seatmap.priceTiers }) } } : {}),
  ...(trace ? { trace } : {}),
  ...(requestKey ? { requestKey } : {}),
  ...(registered ? { registered } : {}),
});
