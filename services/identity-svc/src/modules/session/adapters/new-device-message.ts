// 새 기기 로그인 사건의 Outbox 메시지(asyncapi identity.new-device-logins `NewDeviceLogin`, identity §7 '새 기기 로그인 알림', POL-019, ADR-0001).
// 로그인 수단 사건(login-method-message.ts)과 같은 JSON 꼴이다. 두 저장소(메모리·PostgreSQL)가 함께 쓴다.
import type { OutboxMessage } from '@peaket/platform';

export const NEW_DEVICE_LOGINS_TOPIC = 'identity.new-device-logins';

export function newDeviceLoginMessage(i: { eventKey: string; accountId: string; deviceLabel: string | null; occurredAt: number }): OutboxMessage {
  const value = { eventKey: i.eventKey, accountId: i.accountId, ...(i.deviceLabel === null ? {} : { deviceLabel: i.deviceLabel }), occurredAt: new Date(i.occurredAt).toISOString() };
  return { topic: NEW_DEVICE_LOGINS_TOPIC, key: i.accountId, payload: Buffer.from(JSON.stringify(value), 'utf8') };
}
