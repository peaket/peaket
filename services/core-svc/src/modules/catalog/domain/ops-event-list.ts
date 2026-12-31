// 관제가 지켜볼 회차 고르기(openapi listOpsEvents, ADR-0650). 순수 형과 저장소 포트만 둔다.
import type { EventStatus } from './production.js';
import type { ShowScale } from './show-scale.js';

export interface OpsEventRow {
  eventId: string;
  productionId: string;
  title: string;
  promoterName: string;
  placeName: string | null;
  openAt: Date;
  /** 예정된 추가 오픈(ADR-0707). 없거나 지났으면 null */
  extraOpenAt: Date | null;
  startsAt: Date;
  status: EventStatus;
  scale: ShowScale;
}

/** 찾는 법. id는 회차나 공연의 ID이고, title은 띄어쓰기를 뺀 공연 이름의 일부다. all이면 거르지 않는다 */
export type OpsEventFilter = { by: 'all' } | { by: 'id'; id: string } | { by: 'title'; text: string };

export interface OpsEventListStore {
  /** 판매 승인된 적이 있는 회차(규모가 정해진 회차)를 판매 시작·예정된 추가 오픈·공연 시작 가운데 지금과 가까운 차례로 읽는다 */
  nearestEvents(input: { filter: OpsEventFilter; now: Date; limit: number }): Promise<OpsEventRow[]>;
}

export const OPS_EVENT_LIST_STORE = Symbol('OPS_EVENT_LIST_STORE');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function opsEventFilterOf(q: string | undefined): OpsEventFilter {
  const text = q?.trim() ?? '';
  if (text === '') return { by: 'all' };
  if (UUID.test(text)) return { by: 'id', id: text.toLowerCase() };
  return { by: 'title', text: text.replace(/\s+/g, '') };
}
