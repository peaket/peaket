// 경보 기록의 PostgreSQL 구현(docs/data.md ops_alert_record, F-01-11-s5). 알림 표(ops_push_event) 줄은 마이그레이션 트리거가 남긴다.
// (alert_id, starts_at) 유일과 alert_id마다 FIRING 하나(부분 유일 색인)를 DB가 지킨다.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { AlertRecord, AlertRecordHistory, AlertRecordInput, AlertRecordList, AlertRecordStore } from '../../domain/alert-record.js';
import type { OpsAlertSeverity } from '../../domain/ops-alert.js';

interface Row {
  alert_id: string;
  severity: string;
  kind: string;
  event_id: string | null;
  journey: string | null;
  dependency: string | null;
  title: string;
  runbook_url: string | null;
  dashboard_url: string | null;
  explore_url: string | null;
  folded_under: string | null;
  starts_at: Date | string;
  ends_at: Date | string | null;
}

const toRecord = (r: Row): AlertRecord => ({
  alertId: r.alert_id,
  severity: r.severity as OpsAlertSeverity,
  kind: r.kind,
  title: r.title,
  startsAtMs: new Date(r.starts_at).getTime(),
  ...(r.event_id !== null ? { eventId: r.event_id } : {}),
  ...(r.journey !== null ? { journey: r.journey } : {}),
  ...(r.dependency !== null ? { dependency: r.dependency } : {}),
  ...(r.runbook_url !== null ? { runbookUrl: r.runbook_url } : {}),
  ...(r.dashboard_url !== null ? { dashboardUrl: r.dashboard_url } : {}),
  ...(r.explore_url !== null ? { exploreUrl: r.explore_url } : {}),
  ...(r.folded_under !== null ? { foldedUnder: r.folded_under } : {}),
  ...(r.ends_at !== null ? { endsAtMs: new Date(r.ends_at).getTime() } : {}),
});

@Injectable()
export class DrizzleAlertRecordStore implements AlertRecordStore, AlertRecordList, AlertRecordHistory {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async upsertFiring(i: AlertRecordInput & { receivedAtMs: number }): Promise<{ inserted: boolean }> {
    return this.database.transaction(async (tx) => {
      // 같은 지문의 upsert를 트랜잭션 잠금으로 차례 세운다(계획 FIX-ci-int-2026-12-09 §4.1). 부분 유일 색인
      // ops_alert_record_one_firing은 on conflict (alert_id, starts_at)이 잡지 못하는 충돌이라, 두 트랜잭션이 함께
      // 닫기 UPDATE를 지나 INSERT하면 나중 것이 23505로 터진다. 잠금이 트랜잭션 첫 문장이면 뒤 트랜잭션의 UPDATE가
      // 앞 트랜잭션이 커밋한 FIRING 행을 보고(같은 startsAt이면 그대로, 다르면 닫고) 순차 실행과 같은 결과가 된다.
      // 잠금 키는 지문의 64비트 해시라 다른 지문이 충돌해도 결과는 틀리지 않고 그 둘만 직렬화된다. 풀기는 커밋·롤백 몫이다.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${i.alertId}, 0))`);
      // 같은 지문의 다른 FIRING 행을 새 startsAt으로 닫는다(부분 유일 색인이 둘을 막는다)
      await tx.execute(sql`
        update ops_alert_record
        set status = 'RESOLVED', ends_at = ${new Date(i.startsAtMs)}::timestamptz
        where alert_id = ${i.alertId} and status = 'FIRING' and starts_at <> ${new Date(i.startsAtMs)}::timestamptz`);
      const inserted = await tx.execute(sql`
        insert into ops_alert_record (id, alert_id, status, severity, kind, event_id, journey, dependency, title, runbook_url, dashboard_url, explore_url, starts_at, received_at)
        values (
          ${randomUUID()}::uuid, ${i.alertId}, 'FIRING', ${i.severity}, ${i.kind},
          ${i.eventId ?? null}::uuid, ${i.journey ?? null}, ${i.dependency ?? null}, ${i.title},
          ${i.runbookUrl ?? null}, ${i.dashboardUrl ?? null}, ${i.exploreUrl ?? null},
          ${new Date(i.startsAtMs)}::timestamptz, ${new Date(i.receivedAtMs)}::timestamptz
        )
        on conflict (alert_id, starts_at) do nothing
        returning id`);
      if (inserted.rows.length > 0) return { inserted: true };
      // 같은 (지문, startsAt)이 풀려 있었으면 다시 연다(새로 넣은 것은 아니다)
      await tx.execute(sql`
        update ops_alert_record
        set status = 'FIRING', ends_at = null, received_at = ${new Date(i.receivedAtMs)}::timestamptz
        where alert_id = ${i.alertId} and starts_at = ${new Date(i.startsAtMs)}::timestamptz and status <> 'FIRING'`);
      return { inserted: false };
    });
  }

  async resolve(i: { alertId: string; startsAtMs?: number; endsAtMs: number }): Promise<boolean> {
    // timestamptz 파라미터는 Date로 넘긴다(숫자를 그대로 ::timestamptz에 캐스팅하면 PG18이 22008 date/time field value out of range로 거절한다)
    const startsAt = i.startsAtMs === undefined ? null : new Date(i.startsAtMs);
    const rows = (
      await this.database.db.execute(sql`
        update ops_alert_record
        set status = 'RESOLVED', ends_at = ${new Date(i.endsAtMs)}::timestamptz
        where alert_id = ${i.alertId} and status = 'FIRING'
          and (${startsAt}::timestamptz is null or starts_at = ${startsAt}::timestamptz)
        returning id`)
    ).rows;
    return rows.length > 0;
  }

  async setFold(i: { alertId: string; foldedUnder: string | null }): Promise<boolean> {
    const rows = (
      await this.database.db.execute(sql`
        update ops_alert_record
        set folded_under = ${i.foldedUnder}
        where alert_id = ${i.alertId} and status = 'FIRING' and folded_under is distinct from ${i.foldedUnder}
        returning id`)
    ).rows;
    return rows.length > 0;
  }

  async listFiring(): Promise<readonly { alertId: string; foldedUnder?: string }[]> {
    const rows = (
      await this.database.db.execute(sql`select alert_id, folded_under from ops_alert_record where status = 'FIRING' order by starts_at`)
    ).rows as unknown as { alert_id: string; folded_under: string | null }[];
    return rows.map((r) => ({ alertId: r.alert_id, ...(r.folded_under !== null ? { foldedUnder: r.folded_under } : {}) }));
  }

  async list(q: { eventKey?: string; resolvedSinceMs: number; limit: number }): Promise<readonly AlertRecord[]> {
    const rows = (
      await this.database.db.execute(sql`
        select alert_id, severity, kind, event_id, journey, dependency, title, runbook_url, dashboard_url, explore_url, folded_under, starts_at, ends_at
        from ops_alert_record
        where (${q.eventKey ?? null}::text is null or event_id::text = ${q.eventKey ?? null}::text)
          and (ends_at is null or ends_at >= ${new Date(q.resolvedSinceMs)}::timestamptz)
        order by (status = 'FIRING') desc, coalesce(ends_at, starts_at) desc, starts_at desc
        limit ${Math.max(0, Math.floor(q.limit))}`)
    ).rows as unknown as Row[];
    return rows.map(toRecord);
  }

  // FIRING 행은 ends_at이 비어 있다. 상태로 갈라 적어 두 갈래 모두 ops_alert_record_status_idx(status, ends_at, …)를 쓸 수 있게 한다
  async overlapping(q: Parameters<AlertRecordHistory['overlapping']>[0]): Promise<readonly AlertRecord[]> {
    const ofEvent = q.eventKey === undefined ? sql`` : sql`and (event_id is null or event_id = ${q.eventKey}::uuid)`;
    const rows = (
      await this.database.db.execute(sql`
        select alert_id, severity, kind, event_id, journey, dependency, title, runbook_url, dashboard_url, explore_url, folded_under, starts_at, ends_at
        from ops_alert_record
        where starts_at < ${new Date(q.toMs)}::timestamptz
          and (status = 'FIRING' or (status = 'RESOLVED' and ends_at > ${new Date(q.fromMs)}::timestamptz)) ${ofEvent}
        order by starts_at, alert_id
        limit ${q.limit}`)
    ).rows as unknown as Row[];
    return rows.map(toRecord);
  }
}
