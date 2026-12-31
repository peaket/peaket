// F-04-12 조사 저장소 메모리 판(시험·로컬). DB 판과 같은 인터페이스를 쓴다.
import { timingSafeEqual } from 'node:crypto';
import type {
  FraudCaseRecord,
  FraudCaseStatus,
  FraudClusterRecord,
  FraudRunRecord,
  FraudSnapshotRecord,
} from '../domain/investigation.js';
import { problem } from '../domain/investigation.js';
import type {
  CaseAuditRecord,
  CaseUpdateOutcome,
  CaseWriteOptions,
  CaseWriteOutcome,
  IdempotentLookup,
  IdempotentWrite,
  InvestigationStore,
} from '../domain/ports.js';
import { CaseAlreadyExistsError, InvalidListCursorError } from '../domain/ports.js';
import type { StepBaseline } from '../domain/step-times.js';

const clone = <T>(v: T): T => structuredClone(v);
const OPEN: readonly FraudCaseStatus[] = ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING', 'ACTIONED', 'OBJECTED'];
const scoreRank = (b: FraudClusterRecord['scoreBand']): number => (b === 'HIGH' ? 0 : b === 'MEDIUM' ? 1 : 2);
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sameHash = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

interface MemoryIdempotent {
  readonly requestHash: Uint8Array;
  readonly result: unknown;
}

export class MemoryInvestigationStore implements InvestigationStore {
  readonly snapshots = new Map<string, FraudSnapshotRecord>();
  readonly runs = new Map<string, FraudRunRecord>();
  readonly clusters = new Map<string, FraudClusterRecord>();
  readonly clustersByRun = new Map<string, string[]>();
  readonly clusterRuleVersions = new Map<string, string>();
  readonly cases = new Map<string, FraudCaseRecord>();
  readonly baselines = new Map<string, StepBaseline[]>();
  /** 규칙 돌려 보기에서 이미 사건으로 옮긴 줄 → 사건 번호 */
  readonly casesFromTrial = new Map<string, string>();
  readonly idempotent = new Map<string, MemoryIdempotent>();
  readonly auditsWrites: boolean;

  constructor(private readonly auditAppend?: (r: CaseAuditRecord) => Promise<void>) {
    this.auditsWrites = auditAppend !== undefined;
  }

  #snapshotKey(eventId: string, version: number): string {
    return `${eventId}:${version}`;
  }
  #runKey(eventId: string, generation: number, attempt: number): string {
    return `${eventId}:${generation}:${attempt}`;
  }
  #idemKey(i: IdempotentWrite): string {
    return `${i.accountRef}:${i.operation}:${i.key}`;
  }

  async putSnapshot(s: FraudSnapshotRecord): Promise<void> {
    const k = this.#snapshotKey(s.eventId, s.version);
    if (this.snapshots.has(k)) throw new Error('fraud_snapshot 중복');
    this.snapshots.set(k, clone(s));
  }
  async latestSnapshot(eventId: string): Promise<FraudSnapshotRecord | null> {
    const rows = [...this.snapshots.values()].filter((s) => s.eventId === eventId).sort((a, b) => b.version - a.version);
    return rows[0] ? clone(rows[0]) : null;
  }
  async getSnapshot(eventId: string, version: number): Promise<FraudSnapshotRecord | null> {
    const s = this.snapshots.get(this.#snapshotKey(eventId, version));
    return s ? clone(s) : null;
  }
  async putStepBaselines(eventId: string, snapshotVersion: number, baselines: readonly StepBaseline[]): Promise<void> {
    const key = this.#snapshotKey(eventId, snapshotVersion);
    if (baselines.length > 0 && !this.baselines.has(key)) this.baselines.set(key, clone([...baselines]));
  }
  async stepBaselines(eventId: string): Promise<StepBaseline[]> {
    const latest = Math.max(0, ...[...this.baselines.keys()].filter((k) => k.startsWith(`${eventId}:`)).map((k) => Number(k.slice(eventId.length + 1))));
    return clone(this.baselines.get(this.#snapshotKey(eventId, latest)) ?? []);
  }
  async verifySnapshot(eventId: string, version: number, status: 'OK' | 'MISMATCH', nowMs: number): Promise<void> {
    const s = this.snapshots.get(this.#snapshotKey(eventId, version));
    if (!s) throw new Error('fraud_snapshot 없음');
    s.verifyStatus = status;
    s.verifiedAtMs = nowMs;
  }
  async isSnapshotExportBlocked(eventId: string, version: number): Promise<boolean> {
    return this.snapshots.get(this.#snapshotKey(eventId, version))?.verifyStatus === 'MISMATCH';
  }
  async putRun(run: FraudRunRecord): Promise<void> {
    const k = this.#runKey(run.eventId, run.generation, run.attempt);
    if (this.runs.has(k)) throw new Error('fraud_cluster_run 중복');
    this.runs.set(k, clone(run));
  }
  async latestRun(eventId: string): Promise<FraudRunRecord | null> {
    const rows = [...this.runs.values()]
      .filter((r) => r.eventId === eventId)
      .sort((a, b) => b.generation - a.generation || b.attempt - a.attempt);
    return rows[0] ? clone(rows[0]) : null;
  }
  async listRuns(eventId: string): Promise<FraudRunRecord[]> {
    return [...this.runs.values()]
      .filter((r) => r.eventId === eventId)
      .sort((a, b) => a.generation - b.generation || a.attempt - b.attempt)
      .map(clone);
  }
  async putClusters(eventId: string, generation: number, clusters: readonly FraudClusterRecord[], ruleVersion: string): Promise<void> {
    const key = `${eventId}:${generation}`;
    if (this.clustersByRun.has(key)) return; // 첫 결과가 이긴다(빈 결과 포함)
    const ids: string[] = [];
    for (const c of clusters) {
      if (this.clusters.has(c.clusterId)) continue;
      this.clusters.set(c.clusterId, clone(c));
      ids.push(c.clusterId);
    }
    this.clustersByRun.set(key, ids);
    this.clusterRuleVersions.set(key, ruleVersion);
  }
  async listClusters(q: {
    eventId: string;
    generation: number;
    sort: 'SCORE_DESC' | 'PURCHASE_RATIO_DESC' | 'LATEST';
    cursor?: string;
    limit: number;
  }): Promise<{ items: FraudClusterRecord[]; nextCursor: string | null }> {
    const rows = [...this.clusters.values()].filter((c) => c.eventId === q.eventId && c.generation === q.generation && !c.ruleTrialId);
    rows.sort((a, b) => {
      if (q.sort === 'LATEST') return b.createdAtMs - a.createdAtMs || cmp(a.clusterId, b.clusterId);
      if (q.sort === 'PURCHASE_RATIO_DESC') {
        const ratio = b.purchaseCount / b.limitPerPerson - a.purchaseCount / a.limitPerPerson;
        if (ratio !== 0) return ratio;
      }
      return scoreRank(a.scoreBand) - scoreRank(b.scoreBand) || b.purchaseCount - a.purchaseCount || cmp(a.clusterId, b.clusterId);
    });
    const from = q.cursor === undefined ? -1 : rows.findIndex((c) => c.clusterId === q.cursor);
    if (q.cursor !== undefined && from < 0) throw new InvalidListCursorError();
    const after = rows.slice(from + 1);
    const page = after.slice(0, q.limit);
    return { items: page.map(clone), nextCursor: after.length > q.limit ? (page.at(-1)?.clusterId ?? null) : null };
  }
  async getCluster(clusterId: string): Promise<FraudClusterRecord | null> {
    const c = this.clusters.get(clusterId);
    return c ? clone(c) : null;
  }

  #lockVersion = 0;
  async nextLockVersion(): Promise<number> {
    this.#lockVersion += 1;
    return this.#lockVersion;
  }

  async findIdempotent(i: IdempotentWrite): Promise<IdempotentLookup> {
    const found = this.idempotent.get(this.#idemKey(i));
    if (!found) return { kind: 'none' };
    if (!sameHash(found.requestHash, i.requestHash)) return { kind: 'reused' };
    return { kind: 'replay', result: clone(found.result) };
  }

  rememberResult(i: IdempotentWrite, result: unknown): void {
    this.idempotent.set(this.#idemKey(i), { requestHash: new Uint8Array(i.requestHash), result: clone(result) });
  }

  async putCase(c: FraudCaseRecord, o?: CaseWriteOptions): Promise<CaseWriteOutcome | undefined> {
    if (o?.idem) {
      const found = this.idempotent.get(this.#idemKey(o.idem));
      if (found) {
        if (!sameHash(found.requestHash, o.idem.requestHash)) throw problem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
        return { replayed: true, result: clone(found.result) };
      }
    }
    if ([...this.cases.values()].some((x) => x.clusterId === c.clusterId)) throw new CaseAlreadyExistsError();
    if (this.cases.has(c.caseId) || (o?.fromTrial && this.casesFromTrial.has(o.fromTrial.rowId))) throw new CaseAlreadyExistsError();
    if (o?.audit && this.auditAppend) await this.auditAppend(o.audit);
    if (o?.fromTrial) {
      this.casesFromTrial.set(o.fromTrial.rowId, c.caseId);
      this.clusters.set(c.clusterId, clone(o.fromTrial.cluster));
    }
    this.cases.set(c.caseId, clone(c));
    if (o?.idem) this.rememberResult(o.idem, o.result);
    return o?.idem ? { replayed: false } : undefined;
  }

  async getCase(caseId: string): Promise<FraudCaseRecord | null> {
    const c = this.cases.get(caseId);
    return c ? clone(c) : null;
  }
  async findCaseByCluster(clusterId: string): Promise<FraudCaseRecord | null> {
    const c = [...this.cases.values()].find((x) => x.clusterId === clusterId);
    return c ? clone(c) : null;
  }
  async listCases(q: {
    eventId?: string;
    status?: readonly FraudCaseStatus[];
    cursor?: string;
    limit: number;
  }): Promise<{ items: FraudCaseRecord[]; nextCursor: string | null }> {
    const rows = [...this.cases.values()]
      .filter((c) => (q.eventId === undefined ? true : c.eventId === q.eventId))
      .filter((c) => (q.status === undefined || q.status.length === 0 ? true : q.status.includes(c.status)))
      .sort((a, b) => a.createdAtMs - b.createdAtMs || cmp(a.caseId, b.caseId));
    const from = q.cursor === undefined ? undefined : this.cases.get(q.cursor);
    if (q.cursor !== undefined && !from) throw new InvalidListCursorError();
    const after = from ? rows.filter((c) => c.createdAtMs > from.createdAtMs || (c.createdAtMs === from.createdAtMs && cmp(c.caseId, from.caseId) > 0)) : rows;
    const page = after.slice(0, q.limit);
    return { items: page.map(clone), nextCursor: after.length > q.limit ? (page.at(-1)?.caseId ?? null) : null };
  }
  async updateCase(c: FraudCaseRecord, expectedVersion: number, events: readonly FraudCaseRecord['events'][number][], o?: CaseWriteOptions): Promise<CaseUpdateOutcome> {
    if (o?.idem) {
      const found = this.idempotent.get(this.#idemKey(o.idem));
      if (found) {
        if (!sameHash(found.requestHash, o.idem.requestHash)) throw problem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
        return { ok: true, replayed: true, result: clone(found.result) };
      }
    }
    const current = this.cases.get(c.caseId);
    if (!current || current.version !== expectedVersion) return { ok: false };
    // PostgreSQL의 fraud_case_event 기본 키(case_id, seq)와 같게 겹친 순번을 거절한다
    const seqs = [...current.events, ...events].map((e) => e.seq);
    if (new Set(seqs).size !== seqs.length) throw new Error('사건 기록의 순번이 겹쳤다');
    if (o?.audit && this.auditAppend) await this.auditAppend(o.audit);
    const merged: FraudCaseRecord = { ...clone(c), events: [...current.events.map((e) => ({ ...e, detail: e.detail ? { ...e.detail } : null })), ...events.map((e) => ({ ...e, detail: e.detail ? { ...e.detail } : null }))] };
    this.cases.set(c.caseId, merged);
    if (o?.idem) this.rememberResult(o.idem, o.result);
    return { ok: true, replayed: false };
  }
  async markAppealSubmitted(caseId: string, accountId: string, nowMs: number): Promise<boolean> {
    const c = this.cases.get(caseId);
    const m = c?.members.find((x) => x.accountId === accountId && x.removedAtMs === null);
    if (!c || !m || m.appealResult !== 'PENDING') return false;
    m.appealResult = 'SUBMITTED';
    void nowMs;
    return true;
  }
  async countCases(eventId: string): Promise<{ total: number; byStatus: Record<string, number> }> {
    const rows = [...this.cases.values()].filter((c) => c.eventId === eventId);
    const byStatus: Record<string, number> = {};
    for (const c of rows) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
    return { total: rows.length, byStatus };
  }
  async hasOpenCase(eventId: string): Promise<boolean> {
    return [...this.cases.values()].some((c) => c.eventId === eventId && c.closedAtMs === null && OPEN.includes(c.status));
  }
  async frozenEvents(): Promise<string[]> {
    return [...new Set([...this.snapshots.values()].map((s) => s.eventId))].sort(cmp);
  }
  async openCaseEvents(): Promise<string[]> {
    return [...new Set([...this.cases.values()].filter((c) => c.closedAtMs === null && OPEN.includes(c.status)).map((c) => c.eventId))];
  }
}
