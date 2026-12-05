// 시험·local용 메모리 결정 저장소(F-04-21, 계획 §3.5). 운영은 DrizzleDecisionStore다.
// - create는 키를 먼저 잡고(in-flight) 한 마이크로태스크 뒤에 기록을 커밋한다. 같은 키·같은 지문이 처리 중이면 409,
//   다른 지문이면 422다. 커밋한 뒤 같은 키는 처음 기록을 그대로 돌려준다(멱등 재생).
// - update는 version이 같은 때만 바꾼다(낙관적 잠금).
// - 목록은 decidedAtMs·decisionId 내림차순 keyset, awaitingForEvent는 확인 대기만 decidedAtMs 오름차순이다.
import { randomUUID } from 'node:crypto';
import {
  createDecision,
  decisionProblem,
  decodeDecisionCursor,
  encodeDecisionCursor,
  type DecisionRecord,
  type NewDecision,
} from '../domain/decision.js';
import type { DecisionClock, DecisionIdempotency, DecisionListFilter, DecisionStore } from '../domain/ports.js';

interface IdempotencyEntry {
  readonly requestHash: Uint8Array;
  /** null이면 첫 요청이 아직 커밋 전이다 */
  readonly decisionId: string | null;
}

const keyOf = (idem: DecisionIdempotency): string => `${idem.accountRef}|${idem.operation}|${idem.key}`;
const sameHash = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const copy = (record: DecisionRecord): DecisionRecord => ({ ...record, expectedEffect: { ...record.expectedEffect } });
const systemClock: DecisionClock = { now: () => Date.now() };

export class MemoryDecisionStore implements DecisionStore {
  private readonly records = new Map<string, DecisionRecord>();
  private readonly idempotency = new Map<string, IdempotencyEntry>();
  private readonly clock: DecisionClock;

  constructor(clock: DecisionClock = systemClock) {
    this.clock = clock;
  }

  async list(filter: DecisionListFilter): Promise<{ items: readonly DecisionRecord[]; nextCursor: string | null }> {
    const limit = Math.min(100, Math.max(1, Math.trunc(filter.limit)));
    const cursor = filter.cursor === undefined ? undefined : decodeDecisionCursor(filter.cursor);
    const rows = [...this.records.values()]
      .filter((d) => filter.eventId === undefined || d.eventId === filter.eventId)
      .filter((d) => filter.status === undefined || d.status === filter.status)
      .filter((d) => filter.checkResult === undefined || d.checkResult === filter.checkResult)
      .filter(
        (d) =>
          cursor === undefined ||
          d.decidedAtMs < cursor.decidedAtMs ||
          (d.decidedAtMs === cursor.decidedAtMs && d.decisionId.localeCompare(cursor.decisionId) < 0),
      )
      .sort((a, b) => b.decidedAtMs - a.decidedAtMs || b.decisionId.localeCompare(a.decisionId));
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = rows.length > limit && last ? encodeDecisionCursor(last.decidedAtMs, last.decisionId) : null;
    return { items: page.map(copy), nextCursor };
  }

  async get(decisionId: string): Promise<DecisionRecord | null> {
    const found = this.records.get(decisionId);
    return found ? copy(found) : null;
  }

  async findIdempotent(idem: DecisionIdempotency): Promise<DecisionRecord | null> {
    const entry = this.idempotency.get(keyOf(idem));
    if (!entry) return null;
    if (!sameHash(entry.requestHash, idem.requestHash)) throw decisionProblem('idempotency-key-reused');
    if (entry.decisionId === null) throw decisionProblem('idempotency-request-in-progress', 1);
    const found = this.records.get(entry.decisionId);
    if (!found) throw decisionProblem('idempotency-request-in-progress', 1);
    return copy(found);
  }

  async create(input: NewDecision, idem: DecisionIdempotency): Promise<DecisionRecord> {
    const key = keyOf(idem);
    const prior = this.idempotency.get(key);
    if (prior) {
      if (!sameHash(prior.requestHash, idem.requestHash)) throw decisionProblem('idempotency-key-reused');
      if (prior.decisionId === null) throw decisionProblem('idempotency-request-in-progress', 1);
      const replay = this.records.get(prior.decisionId);
      if (!replay) throw decisionProblem('idempotency-request-in-progress', 1);
      return copy(replay);
    }

    // 키를 먼저 잡는다. 같은 키·같은 지문이 처리 중이면 둘째 요청은 409다(RV-01)
    this.idempotency.set(key, { requestHash: new Uint8Array(idem.requestHash), decisionId: null });
    // 커밋을 한 마이크로태스크 뒤로 미뤄 in-flight 상태를 실제로 만든다(시험이 붙잡는 창)
    await Promise.resolve();
    try {
      const record = createDecision(input, { id: randomUUID(), actorId: idem.accountRef, nowMs: this.clock.now() });
      this.records.set(record.decisionId, record);
      this.idempotency.set(key, { requestHash: new Uint8Array(idem.requestHash), decisionId: record.decisionId });
      return copy(record);
    } catch (e) {
      this.idempotency.delete(key);
      throw e;
    }
  }

  async update(next: DecisionRecord, expectedVersion: number): Promise<DecisionRecord | null> {
    const current = this.records.get(next.decisionId);
    if (!current || current.version !== expectedVersion) return null;
    this.records.set(next.decisionId, copy(next));
    return copy(next);
  }

  async awaitingForEvent(eventId: string): Promise<readonly DecisionRecord[]> {
    return [...this.records.values()]
      .filter((d) => d.eventId === eventId && d.status === 'AWAITING_CHECK')
      .sort((a, b) => a.decidedAtMs - b.decidedAtMs || a.decisionId.localeCompare(b.decisionId))
      .map(copy);
  }

  async decisionIdFor(i: { eventId: string; triggerStage: DecisionRecord['triggerStage']; triggerRule: string }): Promise<string | null> {
    const found = [...this.records.values()]
      .filter((d) => d.eventId === i.eventId && d.triggerStage === i.triggerStage && d.triggerRule === i.triggerRule)
      .sort((a, b) => b.decidedAtMs - a.decidedAtMs || b.decisionId.localeCompare(a.decisionId))[0];
    return found?.decisionId ?? null;
  }
}
