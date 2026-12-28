// 본인확인 유효기간 안내 사건의 Outbox 메시지(asyncapi identity.verifications-expiring `VerificationExpiring`, ADR-0631).
// 두 저장소(메모리·PostgreSQL)가 함께 쓴다. 휴대폰 번호와 연계정보는 싣지 않는다.
import type { OutboxMessage } from '@peaket/platform';

export const VERIFICATIONS_EXPIRING_TOPIC = 'identity.verifications-expiring';

export function verificationExpiringMessage(i: { eventKey: string; accountId: string; expiresAt: number; now: number }): OutboxMessage {
  const value = { eventKey: i.eventKey, accountId: i.accountId, expiresAt: new Date(i.expiresAt).toISOString(), occurredAt: new Date(i.now).toISOString() };
  return { topic: VERIFICATIONS_EXPIRING_TOPIC, key: i.accountId, payload: Buffer.from(JSON.stringify(value), 'utf8') };
}
