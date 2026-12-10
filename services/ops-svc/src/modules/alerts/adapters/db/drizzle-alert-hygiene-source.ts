// 경보 위생 집계의 PostgreSQL 읽기 구현(F-01-11-close 계획 §3.2). 쓰기는 없다(읽기 전용 경로).
// - 그달(KST) 행: starts_at이 [from, to)인 ops_alert_record. 상태·등급·종류·회차·제목·시작 시각만 읽는다
// - 연결 사건: 같은 회차의 운영 명령(created_at)과 보안 사고 인지(security_incident.aware_at). 발생 + 24시간까지 볼 수 있게
//   to + 24시간까지의 행만 읽는다(행마다 짝은 buildAlertHygieneReport가 가른다)
// - ops_command.created_at·security_incident.aware_at에 인덱스가 없어도 한 달 창과 24시간 여유라 읽는 행이 작다.
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { AlertHygieneAlert, AlertHygieneCommand, AlertHygieneIncident, AlertHygieneSource, AlertHygieneSourceRows } from '../../domain/alert-hygiene.js';

interface AlertRow {
  alert_id: string;
  status: string;
  severity: string;
  kind: string;
  event_id: string | null;
  title: string;
  starts_at: Date | string;
  ends_at: Date | string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class DrizzleAlertHygieneSource implements AlertHygieneSource {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async read(q: { fromMs: number; toMs: number }): Promise<AlertHygieneSourceRows> {
    const from = new Date(q.fromMs);
    const to = new Date(q.toMs);
    const toPlus = new Date(q.toMs + DAY_MS);
    const rows = (
      await this.database.db.execute(sql`
        select alert_id, status, severity, kind, event_id::text as event_id, title, starts_at, ends_at
        from ops_alert_record
        where starts_at >= ${from}::timestamptz and starts_at < ${to}::timestamptz
        order by starts_at, alert_id`)
    ).rows as unknown as AlertRow[];
    const commands = (
      await this.database.db.execute(sql`
        select event_id::text as event_id, created_at
        from ops_command
        where event_id is not null and created_at >= ${from}::timestamptz and created_at < ${toPlus}::timestamptz`)
    ).rows as unknown as { event_id: string; created_at: Date | string }[];
    const incidents = (
      await this.database.db.execute(sql`
        select aware_at
        from security_incident
        where aware_at is not null and aware_at >= ${from}::timestamptz and aware_at < ${toPlus}::timestamptz`)
    ).rows as unknown as { aware_at: Date | string }[];

    const alerts: AlertHygieneAlert[] = rows.map((r) => ({
      alertId: r.alert_id,
      status: r.status === 'FIRING' ? 'FIRING' : 'RESOLVED',
      severity: r.severity,
      kind: r.kind,
      title: r.title,
      startsAtMs: new Date(r.starts_at).getTime(),
      ...(r.event_id !== null ? { eventId: r.event_id } : {}),
      ...(r.ends_at !== null ? { endsAtMs: new Date(r.ends_at).getTime() } : {}),
    }));
    const outCommands: AlertHygieneCommand[] = commands.map((c) => ({ eventId: c.event_id, createdAtMs: new Date(c.created_at).getTime() }));
    const outIncidents: AlertHygieneIncident[] = incidents.map((i) => ({ awareAtMs: new Date(i.aware_at).getTime() }));
    return { rows: alerts, commands: outCommands, incidents: outIncidents };
  }
}
