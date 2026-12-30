// 초대권 목록 접속기록의 Outbox 행. 계약(asyncapi DataAccessed) 모양을 다시 보고 JSON 바이트로 만든다(core-svc의 명단·배송지 기록과 같다. Avro 전환은 BAS-030).
import { DataAccessed } from '@peaket/contracts/asyncapi';
import type { OutboxMessage } from '@peaket/platform';
import { DATA_ACCESSED_TOPIC, type InvitationListAccess } from '../domain/invitation-access.js';

export function invitationAccessMessage(access: InvitationListAccess): OutboxMessage {
  const parsed = DataAccessed.safeParse(access);
  if (!parsed.success) throw new Error('초대권 접속기록 사건이 계약 모양이 아니다');
  return { topic: DATA_ACCESSED_TOPIC, key: access.actorAccountId, payload: new TextEncoder().encode(JSON.stringify(parsed.data)) };
}
