// 메모리 결정 기록 저장소(단위 시험·local 메모리 조립). Drizzle 저장소와 같은 규칙을 지킨다:
// 멱등 범위(계정 × 작업 × 키)와 지문 비교, 판이 같고 확인 대기일 때만 고치기, 작성·고치기마다 감사 한 줄.
import { idempotencyKeyReused } from '@peaket/platform';
import type { AuditChain } from '../../audit/index.js';
import { isAfter, newestFirst, type DecisionRecord, type DecisionStage } from '../domain/decision.js';
import type { DecisionAudit, DecisionIdempotency, DecisionListQuery, DecisionStore } from '../domain/ports.js';

const copy = (r: DecisionRecord): DecisionRecord => ({ ...r, expectedEffect: { ...r.expectedEffect } });
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');

export class MemoryDecisionStore implements DecisionStore {
  readonly #rows = new Map<string, DecisionRecord>();
  readonly #idempotency = new Map<string, { readonly hash: string; readonly decisionId: string }>();

  constructor(private readonly audit: AuditChain) {}

  async create(record: DecisionRecord, idem: DecisionIdempotency, audit: DecisionAudit): Promise<DecisionRecord> {
    const key = `${idem.accountRef}\n${idem.operation}\n${idem.key}`;
    const seen = this.#idempotency.get(key);
    if (seen) {
      if (seen.hash !== hex(idem.requestHash)) throw idempotencyKeyReused();
      return copy(this.#rows.get(seen.decisionId)!);
    }
    this.#rows.set(record.decisionId, copy(record));
    this.#idempotency.set(key, { hash: hex(idem.requestHash), decisionId: record.decisionId });
    await this.audit.append({ recordType: audit.recordType, recordId: record.decisionId, payload: audit.payload, nowMs: audit.nowMs });
    return copy(record);
  }

  async get(id: string): Promise<DecisionRecord | null> {
    const r = this.#rows.get(id);
    return r ? copy(r) : null;
  }

  async update(next: DecisionRecord, expectedVersion: number, audit: DecisionAudit): Promise<DecisionRecord | null> {
    const cur = this.#rows.get(next.decisionId);
    if (!cur || cur.version !== expectedVersion || cur.status !== 'AWAITING_CHECK') return null;
    this.#rows.set(next.decisionId, copy(next));
    await this.audit.append({ recordType: audit.recordType, recordId: next.decisionId, payload: audit.payload, nowMs: audit.nowMs });
    return copy(next);
  }

  async list(q: DecisionListQuery): Promise<readonly DecisionRecord[]> {
    return [...this.#rows.values()]
      .filter((r) => (q.eventId === undefined || r.eventId === q.eventId) && (q.status === undefined || r.status === q.status) && (q.checkResult === undefined || r.checkResult === q.checkResult))
      .filter((r) => !q.after || isAfter(r, q.after))
      .sort(newestFirst)
      .slice(0, q.limit)
      .map(copy);
  }

  async awaitingBefore(beforeMs: number, excludeEventId: string, limit: number): Promise<readonly DecisionRecord[]> {
    return [...this.#rows.values()]
      .filter((r) => r.status === 'AWAITING_CHECK' && r.eventId !== excludeEventId && r.decidedAtMs < beforeMs)
      .sort(newestFirst)
      .slice(0, limit)
      .map(copy);
  }

  async partnerVisible(eventId: string): Promise<readonly DecisionRecord[]> {
    return [...this.#rows.values()]
      .filter((r) => r.eventId === eventId && r.kind === 'PARTNER_RECOMMENDATION' && r.partnerNote !== undefined && r.status !== 'WITHDRAWN')
      .sort(newestFirst)
      .map(copy);
  }

  async latestPerRule(eventId: string, stage: DecisionStage): Promise<readonly DecisionRecord[]> {
    const latest = new Map<string, DecisionRecord>();
    for (const r of [...this.#rows.values()].sort(newestFirst)) {
      if (r.eventId !== eventId || r.triggerStage !== stage || r.status === 'WITHDRAWN' || latest.has(r.triggerRule)) continue;
      latest.set(r.triggerRule, r);
    }
    return [...latest.values()].map(copy);
  }
}
