// 규칙 돌려 보기 저장소 메모리 판(시험·로컬). DB 판과 같은 인터페이스를 쓴다. 사건 번호와 멱등 기록은 조사 저장소의 것을 함께 쓴다.
import { InvalidListCursorError, type CaseAuditRecord, type IdempotentWrite } from '../domain/ports.js';
import type { RuleTrialClusterRecord, RuleTrialFailure, RuleTrialRecord, RuleTrialVerdict } from '../domain/rule-trial.js';
import { RuleTrialInProgressError, type RuleTrialStore } from '../domain/rule-trial-ports.js';
import type { MemoryInvestigationStore } from './memory-investigation-store.js';

const VERDICT_COUNT: Readonly<Record<RuleTrialVerdict, 'fraud' | 'normal' | 'unknown'>> = { FRAUD: 'fraud', NORMAL: 'normal', UNKNOWN: 'unknown' };

export class MemoryRuleTrialStore implements RuleTrialStore {
  readonly trials = new Map<string, RuleTrialRecord>();
  readonly rows = new Map<string, RuleTrialClusterRecord>();
  readonly #claimedAt = new Map<string, number>();

  constructor(
    private readonly investigations: Pick<MemoryInvestigationStore, 'casesFromTrial' | 'rememberResult'>,
    private readonly auditAppend: (r: CaseAuditRecord) => Promise<void> = async () => {},
  ) {}

  async create(t: RuleTrialRecord, o: { audit: CaseAuditRecord; idem?: IdempotentWrite; result: unknown }): Promise<{ replayed: boolean }> {
    if (await this.hasRunning(t.eventId)) throw new RuleTrialInProgressError();
    await this.auditAppend(o.audit);
    this.trials.set(t.trialId, structuredClone(t));
    if (o.idem) this.investigations.rememberResult(o.idem, o.result);
    return { replayed: false };
  }

  async get(trialId: string): Promise<RuleTrialRecord | null> {
    return structuredClone(this.trials.get(trialId) ?? null);
  }

  async list(q: { eventId: string; cursor?: string; limit: number }): Promise<{ items: RuleTrialRecord[]; nextCursor: string | null }> {
    const all = [...this.trials.values()].filter((t) => t.eventId === q.eventId).sort((a, b) => b.requestedAtMs - a.requestedAtMs || (a.trialId < b.trialId ? 1 : -1));
    const from = q.cursor === undefined ? 0 : all.findIndex((t) => t.trialId === q.cursor) + 1;
    if (q.cursor !== undefined && from === 0) throw new InvalidListCursorError();
    const page = all.slice(from, from + q.limit);
    return { items: structuredClone(page), nextCursor: all.length > from + q.limit ? page.at(-1)!.trialId : null };
  }

  async countSince(accountId: string, sinceMs: number): Promise<number> {
    return [...this.trials.values()].filter((t) => t.requestedBy === accountId && t.requestedAtMs >= sinceMs).length;
  }

  async hasRunning(eventId: string): Promise<boolean> {
    return [...this.trials.values()].some((t) => t.eventId === eventId && t.status === 'RUNNING');
  }

  async claim(nowMs: number): Promise<RuleTrialRecord | null> {
    const waiting = [...this.trials.values()].filter((t) => t.status === 'RUNNING').sort((a, b) => a.requestedAtMs - b.requestedAtMs);
    if (waiting.some((t) => this.#claimedAt.has(t.trialId))) return null;
    const next = waiting[0];
    if (!next) return null;
    this.#claimedAt.set(next.trialId, nowMs);
    return structuredClone(next);
  }

  async claimedBefore(ms: number): Promise<RuleTrialRecord[]> {
    return structuredClone([...this.trials.values()].filter((t) => t.status === 'RUNNING' && (this.#claimedAt.get(t.trialId) ?? Infinity) <= ms));
  }

  async finish(trialId: string, r: Parameters<RuleTrialStore['finish']>[1], nowMs: number, audit: CaseAuditRecord): Promise<void> {
    const t = this.trials.get(trialId);
    if (t?.status !== 'RUNNING') return;
    await this.auditAppend(audit);
    this.trials.set(trialId, { ...t, status: 'DONE', finishedAtMs: nowMs, counts: { ...r.counts } });
    for (const row of r.rows) this.rows.set(row.rowId, { ...structuredClone(row), trialId, createdCaseId: null, verdict: null, verdictAtMs: null });
  }

  async fail(trialId: string, reason: RuleTrialFailure, nowMs: number, audit: CaseAuditRecord): Promise<void> {
    const t = this.trials.get(trialId);
    if (t?.status !== 'RUNNING') return;
    await this.auditAppend(audit);
    this.trials.set(trialId, { ...t, status: 'FAILED', failureReason: reason, finishedAtMs: nowMs });
  }

  async clusters(trialId: string): Promise<RuleTrialClusterRecord[]> {
    const rows = [...this.rows.values()].filter((r) => r.trialId === trialId);
    return rows.sort((a, b) => (a.kind === b.kind ? a.position - b.position : a.kind === 'ADDED' ? -1 : 1)).map((r) => this.#withCase(r));
  }

  async getCluster(rowId: string): Promise<RuleTrialClusterRecord | null> {
    const row = this.rows.get(rowId);
    return row ? this.#withCase(row) : null;
  }

  async setVerdict(i: Parameters<RuleTrialStore['setVerdict']>[0]): Promise<RuleTrialClusterRecord | null> {
    const [t, row] = [this.trials.get(i.trialId), this.rows.get(i.rowId)];
    if (!t || row?.trialId !== i.trialId) return null;
    await this.auditAppend(i.audit);
    const next = { ...row, verdict: i.verdict, verdictAtMs: i.nowMs };
    this.rows.set(i.rowId, next);
    const verdicts = { fraud: 0, normal: 0, unknown: 0 };
    for (const r of this.rows.values()) if (r.trialId === i.trialId && r.verdict) verdicts[VERDICT_COUNT[r.verdict]] += 1;
    this.trials.set(i.trialId, { ...t, verdicts });
    return this.#withCase(next);
  }

  #withCase(row: RuleTrialClusterRecord): RuleTrialClusterRecord {
    return { ...structuredClone(row), createdCaseId: this.investigations.casesFromTrial.get(row.rowId) ?? null };
  }
}
