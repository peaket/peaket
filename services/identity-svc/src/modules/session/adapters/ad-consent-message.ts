// 광고성 정보 수신 동의·철회 사건의 Outbox 메시지(asyncapi identity.ad-consents-changed `AdConsentChanged`, 정보통신망법 §50⑦, ADR-0618).
// 로그인 수단 사건(login-method-message.ts)과 같은 JSON 꼴이다. 두 저장소(메모리·PostgreSQL)가 함께 쓴다.
import type { OutboxMessage } from '@peaket/platform';
import type { AdConsentEvent } from '../domain/ports.js';

export const AD_CONSENTS_CHANGED_TOPIC = 'identity.ad-consents-changed';

export function adConsentChangedMessage(i: AdConsentEvent & { eventKey: string }): OutboxMessage {
  const value = { eventKey: i.eventKey, accountId: i.accountId, change: i.change, ...(i.change === 'RECONFIRM_DUE' ? { agreedAt: new Date(i.agreedAt).toISOString() } : {}), occurredAt: new Date(i.occurredAt).toISOString() };
  return { topic: AD_CONSENTS_CHANGED_TOPIC, key: i.accountId, payload: Buffer.from(JSON.stringify(value), 'utf8') };
}
