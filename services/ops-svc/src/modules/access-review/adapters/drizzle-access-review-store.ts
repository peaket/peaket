// PostgreSQL 저장소: access_finding_evidence·access_review_run(0055)과 긁힐 때의 집계(OPS-275, ADR-0405 결정 3·5).
// - 근거는 upsert이고 건수가 같거나 클 때만 바꾼다(하루 탐지는 점검 구간 처음부터 다시 읽어 누적 값을 낸다).
// - 배열 칸은 jsonb 글로 넘겨 DB가 배열로 푼다(드리즐 sql 틀은 배열을 매개변수 목록으로 펼친다).
// - 지표 집계는 access_review·access_finding·access_review_run을 읽기만 한다.
import { sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import { ACCESS_FINDING_RULE_NAMES, type AccessFindingRuleName } from '../domain/detect.js';
import type {
  AccessFindingEvidence,
  AccessFindingEvidenceStore,
  AccessReviewRun,
  AccessReviewRunResult,
  AccessReviewRunStore,
  AccessReviewSignalSnapshot,
  AccessReviewSignalSource,
} from '../domain/ports.js';

interface EvidenceRaw {
  finding_id: string;
  rule: AccessFindingRuleName;
  access_count: number | string;
  target_count_total: number | string;
  first_occurred_at: Date | string;
  last_occurred_at: Date | string;
  access_ids: string[];
  kst_hours: (number | string)[];
  source_networks: string[];
  updated_at: Date | string;
}

const ms = (v: Date | string) => new Date(v).getTime();

export class DrizzleAccessReviewStore implements AccessFindingEvidenceStore, AccessReviewRunStore, AccessReviewSignalSource {
  constructor(private readonly database: Database) {}

  async upsertEvidence(e: AccessFindingEvidence): Promise<void> {
    await this.database.db.execute(sql`
      insert into access_finding_evidence
        (finding_id, rule, access_count, target_count_total, first_occurred_at, last_occurred_at, access_ids, kst_hours, source_networks, updated_at)
      values
        (${e.findingId}::uuid, ${e.rule}, ${e.accessCount}, ${e.targetCountTotal},
         ${new Date(e.firstOccurredAtMs)}::timestamptz, ${new Date(e.lastOccurredAtMs)}::timestamptz,
         array(select jsonb_array_elements_text(${JSON.stringify(e.accessIds)}::jsonb))::uuid[],
         array(select jsonb_array_elements_text(${JSON.stringify(e.kstHours)}::jsonb))::smallint[],
         array(select jsonb_array_elements_text(${JSON.stringify(e.sourceNetworks)}::jsonb))::text[],
         ${new Date(e.updatedAtMs)}::timestamptz)
      on conflict (finding_id) do update set
        access_count = excluded.access_count,
        target_count_total = excluded.target_count_total,
        first_occurred_at = excluded.first_occurred_at,
        last_occurred_at = excluded.last_occurred_at,
        access_ids = excluded.access_ids,
        kst_hours = excluded.kst_hours,
        source_networks = excluded.source_networks,
        updated_at = excluded.updated_at
      where excluded.access_count >= access_finding_evidence.access_count`);
  }

  async evidenceOf(findingId: string): Promise<AccessFindingEvidence | undefined> {
    const [r] = (await this.database.db.execute(sql`
      select finding_id::text as finding_id, rule, access_count, target_count_total, first_occurred_at, last_occurred_at,
             access_ids::text[] as access_ids, kst_hours, source_networks, updated_at
      from access_finding_evidence where finding_id = ${findingId}::uuid`)).rows as unknown as EvidenceRaw[];
    if (!r) return undefined;
    return {
      findingId: r.finding_id,
      rule: r.rule,
      accessCount: Number(r.access_count),
      targetCountTotal: Number(r.target_count_total),
      firstOccurredAtMs: ms(r.first_occurred_at),
      lastOccurredAtMs: ms(r.last_occurred_at),
      accessIds: [...r.access_ids],
      kstHours: r.kst_hours.map(Number),
      sourceNetworks: [...r.source_networks],
      updatedAtMs: ms(r.updated_at),
    };
  }

  async findingExists(findingId: string): Promise<boolean> {
    const [r] = (await this.database.db.execute(sql`select exists(select 1 from access_finding where id = ${findingId}::uuid) as found`)).rows as { found: boolean }[];
    return r?.found === true;
  }

  async recordRun(run: AccessReviewRun): Promise<void> {
    await this.database.db.execute(sql`
      insert into access_review_run
        (id, runner, result, reason, period, findings_created, findings_skipped, rules_unconfigured, started_at, finished_at)
      values
        (${run.runId}::uuid, ${run.runner}, ${run.result}, ${run.reason ?? null}, ${run.period ?? null}, ${run.findingsCreated}, ${run.findingsSkipped},
         array(select jsonb_array_elements_text(${JSON.stringify(run.rulesUnconfigured)}::jsonb))::text[],
         ${new Date(run.startedAtMs)}::timestamptz, ${new Date(run.finishedAtMs)}::timestamptz)`);
  }

  async snapshot(nowMs: number): Promise<AccessReviewSignalSnapshot> {
    const db = this.database.db;
    const [overdue] = (await db.execute(sql`
      select exists(select 1 from access_review where completed_at is null and due_at < ${new Date(nowMs)}::timestamptz) as overdue`)).rows as { overdue: boolean }[];
    const findingRows = (await db.execute(sql`
      select rule, count(*)::int as total, (count(*) filter (where closed_at is null))::int as open
      from access_finding group by rule`)).rows as { rule: AccessFindingRuleName; total: number | string; open: number | string }[];
    const runRows = (await db.execute(sql`
      select result, count(*)::int as n, max(finished_at) as last_at from access_review_run group by result`)).rows as { result: AccessReviewRunResult; n: number | string; last_at: Date | string | null }[];
    const byRule = new Map(findingRows.map((r) => [r.rule, r]));
    const runs: Record<AccessReviewRunResult, number> = { SUCCESS: 0, FAILURE: 0, SKIPPED: 0 };
    let lastSuccessAtMs: number | null = null;
    for (const r of runRows) {
      runs[r.result] = Number(r.n);
      if (r.result === 'SUCCESS' && r.last_at !== null) lastSuccessAtMs = ms(r.last_at);
    }
    const purgeRows = (await db.execute(sql`
      select result, count(*)::int as n, coalesce(sum(purged), 0)::bigint as purged, max(finished_at) as last_at
      from admin_data_access_purge_run group by result`)).rows as { result: 'SUCCESS' | 'FAILURE'; n: number | string; purged: number | string; last_at: Date | string | null }[];
    const purge = { runs: { SUCCESS: 0, FAILURE: 0 }, purged: 0, lastSuccessAtMs: null as number | null };
    for (const r of purgeRows) {
      purge.runs[r.result] = Number(r.n);
      purge.purged += Number(r.purged);
      if (r.result === 'SUCCESS' && r.last_at !== null) purge.lastSuccessAtMs = ms(r.last_at);
    }
    return {
      purge,
      overdue: overdue?.overdue === true,
      findings: ACCESS_FINDING_RULE_NAMES.map((rule) => ({ rule, total: Number(byRule.get(rule)?.total ?? 0), open: Number(byRule.get(rule)?.open ?? 0) })),
      runs,
      lastSuccessAtMs,
    };
  }
}
