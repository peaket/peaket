// 백업을 되살린 DB에 파기를 다시 적용한다(ADR-0555, RB-10, V-T32).
// 차례: preview(무엇을 지울지와 계획 값) → 두 사람이 그 계획 값을 승인 → execute(같은 계획일 때만) → 남은 행 0 확인.
// reconcile은 살아 있는 서비스 DB와 기록을 견줘, 지우고 적지 않은 것과 적고 지우지 못한 것을 찾는다. 아무것도 바꾸지 않는다.
import { createHash, randomUUID } from 'node:crypto';
import { countUnerased, DATA_ERASED_TOPIC, type Database, type ErasureRecord, missingErasureTables, reapplyErasure } from '@peaket/platform';
import type { ErasureRecordSource } from './record-store.js';

/** 복원 시점보다 이만큼 앞선 기록부터 다시 적용한다 [가정]. 기록의 시각은 커밋보다 이르다. 이미 지워진 것을 다시 지워도 그대로다 */
export const REAPPLY_MARGIN_MS = 24 * 60 * 60_000;
/** 방금 지운 것은 아직 ops에 닿지 않았을 수 있어 1시간 [가정] 지난 것만 견준다 */
export const RECONCILE_SETTLE_MS = 60 * 60_000;

export class ErasureRefused extends Error {}

export interface ErasurePlan {
  readonly service: string;
  readonly restoredTo: string;
  /** 승인하는 값. 기록이 하나라도 다르면 달라진다 */
  readonly plan: string;
  readonly records: number;
  readonly refs: number;
  /** 지금 남아 있어 지울 행(또는 파티션) 수 */
  readonly pending: number;
  readonly targets: Readonly<Record<string, number>>;
}

export interface ErasureOutcome {
  readonly result: 'SUCCESS' | 'FAILURE';
  readonly records: number;
  readonly applied: number;
  readonly changed: number;
  readonly remaining?: number;
}

export interface ErasureMismatch {
  /** 적었는데 지워지지 않은 기록의 eventKey */
  readonly notErased: string[];
  /** 지웠는데 기록이 없는 것(탈퇴 계정 ID 또는 보낸 사건의 eventKey) */
  readonly notRecorded: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class ErasureReapply {
  constructor(
    /** 되살린(또는 견줄) 서비스 DB */
    private readonly target: Database,
    /** 사본, ops DB. 둘 다 있으면 합친다: ops DB가 옛날로 돌아가 빠진 기록도 사본에는 있다 */
    private readonly sources: readonly ErasureRecordSource[],
    private readonly now: () => number,
  ) {
    if (sources.length === 0) throw new ErasureRefused('파기 기록을 읽을 곳이 없다(ops DB나 사본)');
  }

  async preview(service: string, restoredTo: string): Promise<ErasurePlan> {
    return (await this.#plan(service, restoredTo)).plan;
  }

  /** @throws ErasureRefused 승인이 모자라거나 계획이 달라져 아무것도 지우지 않았다 */
  async execute(service: string, restoredTo: string, approval: { plan: string; requestedBy: string; approvedBy: string }): Promise<ErasureOutcome> {
    const requestedBy = approval.requestedBy.toLowerCase();
    const approvedBy = approval.approvedBy.toLowerCase();
    if (!UUID.test(requestedBy) || !UUID.test(approvedBy)) throw new ErasureRefused('요청자와 승인자의 관리 계정 ID가 있어야 한다');
    if (requestedBy === approvedBy) throw new ErasureRefused('요청자와 승인자가 같다. 되돌릴 수 없는 일괄 작업은 두 사람이 승인한다(POL-038)');
    const { plan, records } = await this.#plan(service, restoredTo);
    if (approval.plan !== plan.plan) throw new ErasureRefused('승인한 계획과 지금 계획이 다르다. 미리 보기부터 다시 한다');

    const startedAt = new Date(this.now()).toISOString();
    let applied = 0;
    let changed = 0;
    let remaining: number | undefined;
    const outcome = (): ErasureOutcome => ({
      result: applied === records.length && remaining === 0 ? 'SUCCESS' : 'FAILURE',
      records: records.length,
      applied,
      changed,
      ...(remaining === undefined ? {} : { remaining }),
    });
    try {
      for (const r of records) {
        changed += await reapplyErasure(this.target, r);
        applied += 1;
      }
      remaining = await this.#pending(records);
      return outcome();
    } finally {
      // 중간에 실패해도 어디까지 했는지 남긴다. 한 곳에 남기지 못해도 다른 곳에는 남긴다
      const run = { id: randomUUID(), service, restoredTo: plan.restoredTo, plan: plan.plan, requestedBy, approvedBy, ...outcome(), startedAt, finishedAt: new Date(this.now()).toISOString() };
      const saved = await Promise.allSettled(this.sources.map((s) => s.saveRun(run)));
      if (saved.every((s) => s.status === 'rejected')) throw new Error('다시 지운 결과를 어디에도 남기지 못했다');
    }
  }

  async reconcile(service: string, from: string): Promise<ErasureMismatch> {
    const fromMs = this.#time(from);
    const until = this.now() - RECONCILE_SETTLE_MS;
    await this.#checkTarget(service);
    const records = await this.#records(service, fromMs - REAPPLY_MARGIN_MS);
    const notErased: string[] = [];
    for (const r of records) if (Date.parse(r.erasedAt) <= until && (await countUnerased(this.target, r)) > 0) notErased.push(r.eventKey);

    const known = new Set(records.map((r) => r.eventKey));
    const sent = await this.target.pool.query<{ key: string }>(
      `select convert_from(payload, 'UTF8')::jsonb ->> 'eventKey' as key from outbox
       where topic = $1 and (convert_from(payload, 'UTF8')::jsonb ->> 'erasedAt')::timestamptz between $2 and $3`,
      [DATA_ERASED_TOPIC, new Date(fromMs), new Date(until)],
    );
    const notRecorded = sent.rows.map((r) => r.key).filter((key) => !known.has(key));
    // 탈퇴한 계정 행은 남으므로 Outbox를 지운 뒤에도 견줄 수 있다. 다른 서비스는 지운 자리가 남지 않아 Outbox로만 본다
    if (service === 'identity-svc') {
      const erased = new Set(records.filter((r) => r.target === 'account').flatMap((r) => r.refs));
      const { rows } = await this.target.pool.query<{ id: string }>(`select id::text from account where status = 'DELETED' and deleted_at between $1 and $2`, [new Date(fromMs), new Date(until)]);
      notRecorded.push(...rows.map((r) => r.id).filter((id) => !erased.has(id)));
    }
    return { notErased, notRecorded };
  }

  async #plan(service: string, restoredTo: string): Promise<{ plan: ErasurePlan; records: ErasureRecord[] }> {
    const at = this.#time(restoredTo);
    await this.#checkTarget(service);
    const records = await this.#records(service, at - REAPPLY_MARGIN_MS);
    const iso = new Date(at).toISOString();
    const hash = createHash('sha256').update(JSON.stringify([service, iso, records.map((r) => [r.eventKey, r.target, r.erasedAt, r.refs])]));
    const targets: Record<string, number> = {};
    for (const r of records) targets[r.target] = (targets[r.target] ?? 0) + r.refs.length;
    return {
      records,
      plan: { service, restoredTo: iso, plan: hash.digest('hex'), records: records.length, refs: records.reduce((n, r) => n + r.refs.length, 0), pending: await this.#pending(records), targets },
    };
  }

  #time(text: string): number {
    const at = Date.parse(text);
    if (!/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(text) || !Number.isFinite(at) || at > this.now()) throw new ErasureRefused('시점은 시간대가 붙은 지난 시각이어야 한다');
    return at;
  }

  async #checkTarget(service: string): Promise<void> {
    const missing = await missingErasureTables(this.target, service);
    if (missing.length > 0) throw new ErasureRefused(`붙은 DB가 ${service}의 것이 아니다. 없는 표: ${missing.join(', ')}`);
  }

  async #records(service: string, fromMs: number): Promise<ErasureRecord[]> {
    const all = new Map<string, ErasureRecord>();
    for (const source of this.sources) for (const r of await source.list(service, fromMs)) all.set(r.eventKey, r);
    return [...all.values()].sort((a, b) => Date.parse(a.erasedAt) - Date.parse(b.erasedAt) || (a.eventKey < b.eventKey ? -1 : 1));
  }

  async #pending(records: readonly ErasureRecord[]): Promise<number> {
    let n = 0;
    for (const r of records) n += await countUnerased(this.target, r);
    return n;
  }
}
