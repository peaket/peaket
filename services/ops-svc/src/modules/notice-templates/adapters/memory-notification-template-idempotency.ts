// 메모리 멱등 기록(SCR-073). 단위·local 조립이 쓰고, 24시간 [가정]이 지나면 새 요청으로 본다.
import type {
  NotificationTemplateIdempotency,
  NotificationTemplateIdempotencyRecord,
} from '../domain/notification-template-ports.js';

const RETENTION_MS = 24 * 60 * 60 * 1000;

export class MemoryNotificationTemplateIdempotency implements NotificationTemplateIdempotency {
  readonly records = new Map<string, { requestHash: string; result: string; createdAtMs: number }>();

  async find(accountRef: string, operation: string, key: string, nowMs: number): Promise<NotificationTemplateIdempotencyRecord | undefined> {
    const found = this.records.get(`${accountRef}|${operation}|${key}`);
    if (!found || found.createdAtMs <= nowMs - RETENTION_MS) return undefined;
    return { requestHash: found.requestHash, result: found.result };
  }

  async remember(accountRef: string, operation: string, key: string, requestHash: string, result: string, nowMs: number): Promise<void> {
    this.records.set(`${accountRef}|${operation}|${key}`, { requestHash, result, createdAtMs: nowMs });
  }
}
