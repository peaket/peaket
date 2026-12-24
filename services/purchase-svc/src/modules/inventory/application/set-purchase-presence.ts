// 구매 세션 화면 가시성·하트비트 유스케이스(ADR: 구매 세션 이탈 수명주기). 서버 시각으로 세션의 away·seen을 갱신하고
// 정리 색인을 다음 점검 시각으로 best-effort 재배치한다. 색인 갱신이 실패해도 세션은 존재하고 다음 스위퍼 점검에서 다시 본다.
import type { PurchaseSessionStore, SessionIndex } from '../domain/ports.js';

export interface SetPurchasePresenceDeps {
  store: Pick<PurchaseSessionStore, 'presence'>;
  /** 정리 색인(없으면 세션 필드만 바꾼다) */
  index?: Pick<SessionIndex, 'requeue'>;
  logger?: { warn(obj: object, msg: string): void };
}

/** LIVE면 세션이 끝나는 시각도 준다(판매 일시정지로 돌려받은 시간이 든 값, ADR-0546) */
export type PresenceOutcome = { kind: 'LIVE'; sessionExpiresAtMs: number } | { kind: 'GONE' } | { kind: 'MISMATCH' };

export class SetPurchasePresence {
  constructor(private readonly deps: SetPurchasePresenceDeps) {}

  async execute(i: { sessionId: string; eventId: string; visible: boolean }): Promise<PresenceOutcome> {
    const r = await this.deps.store.presence(i.sessionId, i.eventId, i.visible);
    if (r.kind === 'LIVE') {
      try {
        await this.deps.index?.requeue(i.eventId, i.sessionId, r.nextCheckMs);
      } catch (err) {
        this.deps.logger?.warn({ errorName: err instanceof Error ? err.name : typeof err }, '구매 세션 프레즌스 정리 색인 갱신 실패');
      }
      return { kind: 'LIVE', sessionExpiresAtMs: r.sessionExpiresAtMs };
    }
    return { kind: r.kind };
  }
}
