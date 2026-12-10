// ops-svc → core-svc 회차 결제사 지정 내부 HTTP 클라이언트(F-07-4 명령 12, ADR-0349 결정 5).
// PUT /internal/v1/events/{eventId}/pg-assignment에 {primary, fallback?, commandId}를 보내 event.pg_primary·pg_fallback 정본을 고친다.
// 2xx가 아니면 상태 코드만 실은 오류를 던진다(명령은 FAILED로 남고 같은 명령 ID의 재시도가 다시 부른다).
import type { ExternalHttpClient } from '@peaket/platform';
import type { PgAssignmentTarget } from '../modules/commands/domain/ports.js';

/** core 내부 호출 한도(다른 회차 상태 반영과 같은 5초 [가정]) */
export const CORE_PG_ASSIGNMENT_TIMEOUT_MS = 5_000;

export class HttpCorePgAssignment implements PgAssignmentTarget {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async assign(q: { eventId: string; primaryPg: 'TOSS' | 'PORTONE' | 'SIMULATOR'; fallbackPg?: 'TOSS' | 'PORTONE' | 'SIMULATOR'; commandId: string }): Promise<void> {
    const res = await this.client.request({
      method: 'PUT',
      path: '/internal/v1/events/{eventId}/pg-assignment',
      params: { eventId: q.eventId },
      headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
      body: JSON.stringify({
        primary: q.primaryPg,
        ...(q.fallbackPg !== undefined ? { fallback: q.fallbackPg } : {}),
        commandId: q.commandId,
      }),
      timeoutCapMs: CORE_PG_ASSIGNMENT_TIMEOUT_MS,
    });
    if (!res.ok) throw new Error(`core-svc pg assignment ${res.status}`);
    await res.text().catch(() => '');
  }
}
