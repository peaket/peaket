// 파트너가 굿즈 받는 분의 원문을 본 기록(사건 `audit.data-accessed`, FR-064, POL-023, ADR-0531).
// 주문별 배송지 보기 한 번과 배송 명단 내려받기 한 번이 각각 사건 하나다. 받는 쪽은 ops-svc `admin_data_access`다.
// 받는 분의 이름·연락처·주소는 싣지 않는다. 누구의 정보를 봤는지는 주문 ID, 명단은 거른 조건으로 다시 찾는다.
// 칸이 빠졌거나 접속지가 IP 모양이 아니면 배송지를 읽기 전에 실패한다. 오류 글에 값을 싣지 않는다.
import { isIP } from 'node:net';

export const DATA_ACCESSED_TOPIC = 'audit.data-accessed';

/** 누가 어디서 보나. 접속지는 요청의 클라이언트 IP 원문이고 사건에만 싣는다 */
export interface DeliveryAccessor {
  accountId: string;
  role: string;
  clientIp: string;
}

interface DeliveryAccessBase {
  /** ops `admin_data_access.id`가 되는 새 UUIDv7 */
  eventKey: string;
  sourceService: 'core-svc';
  actorAccountId: string;
  actorRole: string;
  targetKind: 'SHIPPING_LIST';
  promoterId: string;
  targetCount: number;
  sourceIp: string;
  occurredAt: string;
}

export interface DeliveryViewedEvent extends DeliveryAccessBase {
  action: 'VIEW_UNMASKED';
  orderId: string;
}

export interface DeliveryExportedEvent extends DeliveryAccessBase {
  action: 'DOWNLOAD';
  reason: string;
  format: 'CSV' | 'XLSX' | 'PDF';
  itemStatuses: string[];
  productId?: string;
  orderedFrom?: string;
  orderedTo?: string;
}

export type DeliveryAccessEvent = DeliveryViewedEvent | DeliveryExportedEvent;

interface AccessFacts {
  eventKey: string;
  promoterId: string;
  accessor: DeliveryAccessor;
  nowMs: number;
}

function baseOf({ eventKey, promoterId, accessor, nowMs }: AccessFacts): Omit<DeliveryAccessBase, 'targetCount'> {
  if (accessor.accountId === '' || accessor.role === '') throw new Error('배송지 접속기록의 행위자가 비었다');
  if (isIP(accessor.clientIp) === 0) throw new Error('배송지 접속기록의 접속지가 IP 모양이 아니다');
  return {
    eventKey,
    sourceService: 'core-svc',
    actorAccountId: accessor.accountId,
    actorRole: accessor.role,
    targetKind: 'SHIPPING_LIST',
    promoterId,
    sourceIp: accessor.clientIp,
    occurredAt: new Date(nowMs).toISOString(),
  };
}

/** 주문 하나의 배송지를 본 사건 */
export function deliveryViewedEvent(facts: AccessFacts, orderId: string): DeliveryViewedEvent {
  return { ...baseOf(facts), action: 'VIEW_UNMASKED', orderId, targetCount: 1 };
}

export interface DeliveryExportFacts {
  reason: string;
  format: DeliveryExportedEvent['format'];
  /** 파일의 행 수 */
  count: number;
  statuses: readonly string[];
  productId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

/** 배송 명단을 내려받은 사건. 상태는 차례를 맞춰, 같은 조건을 다른 차례로 골라도 같은 명단으로 센다(REPEAT_DOWNLOAD) */
export function deliveryExportedEvent(facts: AccessFacts, exported: DeliveryExportFacts): DeliveryExportedEvent {
  if (exported.reason.trim() === '') throw new Error('배송 명단 접속기록의 사유가 비었다');
  return {
    ...baseOf(facts),
    action: 'DOWNLOAD',
    reason: exported.reason,
    format: exported.format,
    targetCount: exported.count,
    itemStatuses: [...new Set(exported.statuses)].sort(),
    ...(exported.productId === undefined ? {} : { productId: exported.productId }),
    ...(exported.from === undefined ? {} : { orderedFrom: exported.from }),
    ...(exported.to === undefined ? {} : { orderedTo: exported.to }),
  };
}
