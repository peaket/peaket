// 배송지 접속기록 사건의 Outbox 행. 계약(asyncapi DataAccessed) 모양을 다시 보고 JSON 바이트로 만든다(Avro 전환은 BAS-030).
// 도메인 층은 계약 생성물을 가져오지 않으므로(architecture §3.1) 이 어댑터가 검사한다.
import { DataAccessed } from '@peaket/contracts/asyncapi';
import { DATA_ACCESSED_TOPIC, type DeliveryAccessEvent } from '../domain/merch-delivery-access.js';

export function deliveryAccessOutboxRow(event: DeliveryAccessEvent): { topic: string; key: string; payload: Uint8Array } {
  const parsed = DataAccessed.safeParse(event);
  if (!parsed.success) throw new Error('배송지 접속기록 사건이 계약 모양이 아니다');
  return { topic: DATA_ACCESSED_TOPIC, key: event.actorAccountId, payload: new TextEncoder().encode(JSON.stringify(parsed.data)) };
}
