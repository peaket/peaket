// 운영 부스 재발급 저장소(BUILD_ORDER GAT-190, F-05-12 O-T28). 부스 코드·허용·사용 표시와
// SCR-052 기기 현황·내 예외 통과를 PostgreSQL에서 읽고 쓴다.
// 코드 해시(SHA-256 hex)만 두고, BOOTH 사용 표시는 DrizzleDeviceKeyStore의 키 저장과 같은 트랜잭션에서 적는다.
import type { Database, DbTransaction } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { ENTERABLE_TICKET_STATUSES, ScannerPlacementMissing } from '../../../scanner/index.js';
import type { GateStatusView, OverridePassView, OverrideReviewStatus } from '../../domain/booth.js';
import type { BoothStore } from '../../domain/ports.js';
import { timesOfRow } from './event-entry-time.js';

interface Row {
  id: string;
  ticket_id: string;
  event_id: string;
  status: string;
  expires_at: Date | string | null;
  used_at: Date | string | null;
  seat_label: string | null;
  seat_id: string;
}

const ms = (v: Date | string | null): number | undefined => (v === null ? undefined : v instanceof Date ? v.getTime() : Date.parse(v));
const iso = (v: Date | string): string => (v instanceof Date ? v : new Date(v)).toISOString();

export class DrizzleBoothStore implements BoothStore {
  constructor(private readonly o: { database: Database }) {}

  async ownerOf(ticketId: string): Promise<string | undefined> {
    const rows = (await this.o.database.db.execute(sql`select account_id from ticket where id = ${ticketId} limit 1`)).rows as { account_id: string | null }[];
    // 종이 표는 보유자가 없다. 부스 재발급은 휴대폰 표만 하므로 없는 표로 답한다
    return rows[0]?.account_id ?? undefined;
  }

  async eventOf(ticketId: string): Promise<string | undefined> {
    const rows = (await this.o.database.db.execute(sql`select event_id from ticket where id = ${ticketId} limit 1`)).rows as { event_id: string }[];
    return rows[0]?.event_id;
  }

  async createRequest(i: { ticketId: string; accountId: string; codeHash: string; nowMs: number; dayKey: string; expiresAtMs: number; reverificationId?: string; entryOpensAtMs?: number }) {
    return this.o.database.transaction(async (tx) => {
      const rows = (await tx.execute(sql`select t.id, t.account_id, t.event_id, coalesce(e.starts_at, t.event_starts_at) as event_starts_at, e.entry_opens_at from ticket t left join event_entry_time e on e.event_id = t.event_id where t.id = ${i.ticketId} limit 1 for update of t`)).rows as unknown as { id: string; account_id: string | null; event_id: string; event_starts_at: Date | string | null; entry_opens_at: Date | string | null }[];
      const t = rows[0];
      if (!t || t.account_id !== i.accountId) return { kind: 'not_found' as const };
      // 회차 시각이 먼저다(연기로 옮긴 입장 시작을 안다). 비었으면 core 정책 값, 그것도 없으면 공연 시작으로 물러난다
      const times = timesOfRow(t);
      const entryAt = times.entryOpensAtMs ?? i.entryOpensAtMs ?? times.eventStartsAtMs;
      if (entryAt === undefined || i.nowMs < entryAt) return { kind: 'before_entry' as const };
      // 하루 3회 [가정]. 정본 값은 domain/booth.ts의 BOOTH_REQUESTS_PER_DAY이고, 이 SQL은 같은 수를 직접 쓴다
      const used = (await tx.execute(sql`select count(*)::int n from booth_authorization where ticket_id = ${i.ticketId} and day_key = ${i.dayKey}`)).rows as { n: number }[];
      if ((used[0]?.n ?? 0) >= 3) return { kind: 'limit' as const };
      await tx.execute(sql`update booth_authorization set status = 'EXPIRED' where ticket_id = ${i.ticketId} and status = 'PENDING'`);
      const id = randomUUID();
      await tx.execute(sql`
        insert into booth_authorization (id, ticket_id, event_id, booth_code_hash, reverification_id, status, day_key, requested_at, code_expires_at, expires_at)
        values (${id}, ${i.ticketId}, ${t.event_id}, ${i.codeHash}, ${i.reverificationId ?? null}, 'PENDING', ${i.dayKey}, ${new Date(i.nowMs)}, ${new Date(i.expiresAtMs)}, ${new Date(i.expiresAtMs)})
      `);
      return { kind: 'created' as const, boothRequestId: id, expiresAtMs: i.expiresAtMs };
    });
  }

  async authorize(i: { eventId: string; deviceId: string; staffAccountId: string; codeHash: string; nowMs: number; allowUntilMs: number }) {
    return this.o.database.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        select b.id, b.ticket_id, b.event_id, b.status, b.expires_at, b.used_at, coalesce(t.seat_label, t.seat_id::text) seat_label, t.seat_id
        from booth_authorization b join ticket t on t.id = b.ticket_id
        where b.booth_code_hash = ${i.codeHash} and b.status in ('PENDING','ALLOWED','USED')
        order by case b.status when 'PENDING' then 0 when 'ALLOWED' then 1 else 2 end, b.requested_at desc limit 1 for update of b
      `)).rows as unknown as Row[];
      const r = rows[0];
      if (!r) return { kind: 'not_found' as const };
      // 회차를 먼저 거르면 다른 회차 기기의 코드가 not_found(410)가 된다. 코드로 먼저 찾고 회차 불일치는 event_mismatch(403)다(TR-25)
      if (r.event_id !== i.eventId) return { kind: 'event_mismatch' as const };
      if (r.used_at !== null || r.status === 'USED') return { kind: 'expired' as const };
      const codeExpired = (await tx.execute(sql`select code_expires_at from booth_authorization where id = ${r.id}`)).rows as { code_expires_at: Date | string }[];
      if (ms(codeExpired[0]!.code_expires_at)! <= i.nowMs) return { kind: 'expired' as const };
      if (r.status === 'PENDING') {
        await tx.execute(sql`update booth_authorization set status = 'ALLOWED', allowed_by = ${i.staffAccountId}, allowed_at = ${new Date(i.nowMs)}, expires_at = ${new Date(i.allowUntilMs)} where id = ${r.id}`);
        return { kind: 'authorized' as const, ticketId: r.ticket_id, seatLabel: r.seat_label ?? r.seat_id, allowUntilMs: i.allowUntilMs };
      }
      return { kind: 'authorized' as const, ticketId: r.ticket_id, seatLabel: r.seat_label ?? r.seat_id, allowUntilMs: ms(r.expires_at)! };
    });
  }

  async consumeForRegistration(i: { ticketId: string; boothRequestId: string; nowMs: number }, tx?: unknown): Promise<boolean> {
    const run = async (db: DbTransaction): Promise<boolean> => {
      const rows = (await db.execute(sql`
        update booth_authorization set used_at = ${new Date(i.nowMs)}, status = 'USED'
        where id = ${i.boothRequestId} and ticket_id = ${i.ticketId} and status = 'ALLOWED' and used_at is null and expires_at > ${new Date(i.nowMs)}
        returning id
      `)).rows as { id: string }[];
      return rows.length > 0;
    };
    return tx ? run(tx as DbTransaction) : this.o.database.transaction(run);
  }

  async gateStatus(i: { eventId: string; deviceId: string }): Promise<GateStatusView> {
    // 묻는 기기에 배치가 없어도 답한다. 책임자가 자기 기기부터 배치할 수 있어야 한다. 배치한 기기 뒤에 배치 없는 같은 파트너의 ACTIVE 기기를 더한다(책임자가 배치할 기기를 고르게)
    const devices = (await this.o.database.db.execute(sql`
      select p.scanner_device_id device_id, d.name, p.gate_zone, p.mode, p.version,
             r.package_seq, r.reported_at,
             -- 근무 준비 보고 뒤에 큐 비움 보고가 왔으면 그쪽이 지금 값이다(파트너 현황과 같다)
             case when q.reported_at >= r.reported_at then q.pending_uploads else r.pending_uploads end pending_uploads,
             case when r.reported_at is not null then greatest(r.reported_at, d.last_changes_at) end synced_at, 0 spare
      from scanner_placement p
      join scanner_device d on d.id = p.scanner_device_id
      left join scanner_readiness r on r.event_id = p.event_id and r.scanner_device_id = p.scanner_device_id
      left join scanner_queue_report q on q.event_id = p.event_id and q.scanner_device_id = p.scanner_device_id
      where p.event_id = ${i.eventId}
      union all
      select d.id, d.name, null, null, null, null, null, null, null, 1
      from scanner_device d
      where d.promoter_id = (select me.promoter_id from scanner_device me where me.id = ${i.deviceId})
        and d.status = 'ACTIVE'
        and not exists (select 1 from scanner_placement p where p.event_id = ${i.eventId} and p.scanner_device_id = d.id)
      order by spare, name, device_id
    `)).rows as unknown as { device_id: string; name: string; gate_zone: string | null; mode: 'IN' | 'OUT' | null; version: number | null; package_seq: number | null; pending_uploads: number | null; reported_at: Date | string | null; synced_at: Date | string | null }[];
    const statuses = sql.join(ENTERABLE_TICKET_STATUSES.map((s) => sql`${s}`), sql`, `);
    const tickets = (await this.o.database.db.execute(sql`select gate_zone, count(*)::int n from ticket where event_id = ${i.eventId} and status in (${statuses}) group by gate_zone`)).rows as { gate_zone: string; n: number }[];
    const entries = (await this.o.database.db.execute(sql`select gate_zone, count(distinct ticket_id)::int n from scan_event where event_id = ${i.eventId} and direction = 'IN' and result = 'PASS' and method <> 'VERIFY' group by gate_zone`)).rows as { gate_zone: string; n: number }[];
    const rejects = (await this.o.database.db.execute(sql`select reason, count(*)::int n from scan_event where event_id = ${i.eventId} and result = 'REJECT' and reason is not null group by reason`)).rows as { reason: string; n: number }[];
    const open = (await this.o.database.db.execute(sql`select count(*)::int n from gate_flag where event_id = ${i.eventId} and status = 'OPEN'`)).rows as { n: number }[];
    const booths = (await this.o.database.db.execute(sql`select count(*)::int n from booth_authorization where event_id = ${i.eventId} and status = 'USED'`)).rows as { n: number }[];
    const overrides = (await this.o.database.db.execute(sql`select count(*)::int n from scan_event where event_id = ${i.eventId} and method = 'OVERRIDE'`)).rows as { n: number }[];
    const close = (await this.o.database.db.execute(sql`select closed_at from entry_close where event_id = ${i.eventId} limit 1`)).rows as { closed_at: Date | string }[];
    return {
      devices: devices.map((d) => ({
        deviceId: d.device_id,
        name: d.name,
        ...(d.gate_zone !== null && d.mode !== null && d.version !== null ? { placement: { gateZone: d.gate_zone, mode: d.mode, version: d.version } } : {}),
        ready: d.reported_at !== null,
        ...(d.package_seq !== null ? { packageSeq: d.package_seq } : {}),
        ...(d.synced_at !== null ? { lastSyncAt: iso(d.synced_at) } : {}),
        pendingUploads: d.pending_uploads ?? 0,
      })),
      ticketsByZone: Object.fromEntries(tickets.filter((t) => t.gate_zone !== '').map((t) => [t.gate_zone, t.n])),
      entriesByZone: Object.fromEntries(entries.filter((e) => e.gate_zone !== '').map((e) => [e.gate_zone, e.n])),
      rejectsByReason: Object.fromEntries(rejects.map((r) => [r.reason, r.n])),
      openFlags: open[0]?.n ?? 0,
      boothCount: booths[0]?.n ?? 0,
      overrideCount: overrides[0]?.n ?? 0,
      ...(close[0] ? { entryClosedAt: iso(close[0].closed_at) } : {}),
    };
  }

  async overridePasses(i: { eventId: string; staffAccountId: string; deviceId: string; limit: number }): Promise<OverridePassView[]> {
    const placement = (await this.o.database.db.execute(sql`select 1 from scanner_placement where event_id = ${i.eventId} and scanner_device_id = ${i.deviceId} limit 1`)).rows as unknown[];
    if (placement.length === 0) throw new ScannerPlacementMissing();
    const rows = (await this.o.database.db.execute(sql`
      select se.id scan_id, se.scanned_at_device, se.ticket_id, coalesce(t.seat_label, t.seat_id::text) seat_label,
             coalesce(se.reason, 'OVERRIDE_OTHER') reason, se.override_note note, gf.status flag_status
      from scan_event se
      join ticket t on t.id = se.ticket_id
      left join (
        select gfs.scan_event_id, f.status from gate_flag f join gate_flag_scan gfs on gfs.flag_id = f.id
        where f.event_id = ${i.eventId} and f.kind = 'OVERRIDE_REVIEW'
      ) gf on gf.scan_event_id = se.id
      where se.event_id = ${i.eventId} and se.method = 'OVERRIDE' and se.staff_account_id = ${i.staffAccountId}
      order by se.scanned_at_device desc, se.device_seq desc
      limit ${i.limit}
    `)).rows as unknown as { scan_id: string; scanned_at_device: Date | string; ticket_id: string; seat_label: string; reason: string; note: string | null; flag_status: string | null }[];
    return rows.map((r) => {
      const s: OverrideReviewStatus = r.flag_status === 'OK' ? 'OK' : r.flag_status === 'SUSPECT' ? 'SUSPECT' : r.flag_status === 'UNDETERMINED' ? 'UNDETERMINED' : 'WAITING';
      return { scanId: r.scan_id, at: iso(r.scanned_at_device), ticketId: r.ticket_id, seatLabel: r.seat_label, reason: r.reason, ...(r.note !== null ? { note: r.note } : {}), reviewStatus: s };
    });
  }
}
