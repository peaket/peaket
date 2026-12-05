// PostgreSQL 결정 저장소의 얇은 앞단(F-04-21, 계획 §3.5).
// 무거운 drizzle-orm·플랫폼 import를 첫 호출까지 미뤄, 모듈 index를 읽는 단위 시험(도메인·메모리 저장소)이
// 10초 beforeAll 안에 끝나게 한다. 통합 시험은 이 클래스를 그대로 만들고 첫 메서드에서 실제 구현을 읽는다.
import type { Clock, Database } from '@peaket/platform';
import type { DecisionRecord, NewDecision } from '../../domain/decision.js';
import type { DecisionIdempotency, DecisionListFilter, DecisionStore } from '../../domain/ports.js';

export class DrizzleDecisionStore implements DecisionStore {
  private impl?: Promise<DecisionStore>;

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  private load(): Promise<DecisionStore> {
    this.impl ??= import('./drizzle-decision-store.impl.js').then(
      ({ DrizzleDecisionStoreImpl }) => new DrizzleDecisionStoreImpl(this.database, this.clock),
    );
    return this.impl;
  }

  async list(filter: DecisionListFilter): Promise<{ items: readonly DecisionRecord[]; nextCursor: string | null }> {
    return (await this.load()).list(filter);
  }

  async get(decisionId: string): Promise<DecisionRecord | null> {
    return (await this.load()).get(decisionId);
  }

  async findIdempotent(idem: DecisionIdempotency): Promise<DecisionRecord | null> {
    return (await this.load()).findIdempotent(idem);
  }

  async create(input: NewDecision, idem: DecisionIdempotency): Promise<DecisionRecord> {
    return (await this.load()).create(input, idem);
  }

  async update(next: DecisionRecord, expectedVersion: number): Promise<DecisionRecord | null> {
    return (await this.load()).update(next, expectedVersion);
  }

  async awaitingForEvent(eventId: string): Promise<readonly DecisionRecord[]> {
    return (await this.load()).awaitingForEvent(eventId);
  }

  async decisionIdFor(i: { eventId: string; triggerStage: DecisionRecord['triggerStage']; triggerRule: string }): Promise<string | null> {
    return (await this.load()).decisionIdFor(i);
  }
}
