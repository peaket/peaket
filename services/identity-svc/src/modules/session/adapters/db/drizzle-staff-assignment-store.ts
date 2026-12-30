// PostgreSQL 저장소(Drizzle): staff_assignment·scanner_session(identity §6.1, docs/data.md).
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock, CONTROL_TOPICS, DATABASE, type Database, writeOutbox } from '@peaket/platform';
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import {
  type AcceptInvitationResult,
  type CreateStaffInvitationsResult,
  type EndOwnScannerSessionResult,
  type NewStaffInvitationRow,
  type ReissueInvitationResult,
  type RevokeAssignmentResult,
  ScannerSessionConflict,
  type ScannerSessionRecord,
  type ScannerSessionSelfRecord,
  StaffAccountInactive,
  type StaffAssignmentPartnerRow,
  type StaffAssignmentRecord,
  type StaffAssignmentSelfView,
  type StaffAssignmentStatus,
  type StaffAssignmentStore,
  type StaffRole,
} from '../../domain/staff.js';
import { account, reauthTokenUse, scannerSession, staffAssignment } from './schema.js';

type StaffAssignmentRow = typeof staffAssignment.$inferSelect;

const recordOf = (r: StaffAssignmentRow): StaffAssignmentRecord => ({
  assignmentId: r.id,
  accountId: r.accountId,
  eventId: r.eventId,
  role: r.role as StaffRole,
  ...(r.promoterId !== null ? { promoterId: r.promoterId } : {}),
  ...(r.inviteEmail !== null ? { inviteEmail: r.inviteEmail } : {}),
  ...(r.inviteTokenHash !== null ? { inviteTokenHash: Buffer.from(r.inviteTokenHash).toString('hex') } : {}),
  inviteExpiresAtMs: r.inviteExpiresAt.getTime(),
  invitedBy: r.invitedBy,
  validFromMs: r.validFrom.getTime(),
  validUntilMs: r.validUntil.getTime(),
  status: r.status as StaffAssignmentStatus,
  ...(r.acceptedAt !== null ? { acceptedAtMs: r.acceptedAt.getTime() } : {}),
  ...(r.consentVersion !== null ? { consentVersion: r.consentVersion } : {}),
});

/** 읽을 때의 상태: 역할 유효 끝이 지난 ASSIGNED는 정비 전이라도 ENDED로 보인다(C2-11) */
const statusAt = (status: string, validUntil: Date, nowMs: number): StaffAssignmentStatus => (status === 'ASSIGNED' && validUntil.getTime() < nowMs ? 'ENDED' : (status as StaffAssignmentStatus));

const cursorOf = (validFromMs: number, assignmentId: string): string => Buffer.from(JSON.stringify([validFromMs, assignmentId]), 'utf8').toString('base64url');
const parseCursor = (raw: string): { validFromMs: number; assignmentId: string } | undefined => {
  try {
    const v: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'number' || typeof v[1] !== 'string') return undefined;
    return { validFromMs: v[0], assignmentId: v[1] };
  } catch {
    return undefined;
  }
};

const logoutMessage = (accountId: string, sessionId: string, at: Date) => ({
  topic: CONTROL_TOPICS.sessionsTerminated,
  key: accountId,
  payload: Buffer.from(JSON.stringify({ accountId, sessionId, reason: 'LOGOUT', terminatedAt: at.toISOString() })),
});

@Injectable()
export class DrizzleStaffAssignmentStore implements StaffAssignmentStore {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async hasAssigned(accountId: string, nowMs: number): Promise<boolean> {
    const at = new Date(nowMs);
    const [row] = await this.database.db
      .select({ id: staffAssignment.id })
      .from(staffAssignment)
      .where(
        and(
          eq(staffAssignment.accountId, accountId),
          eq(staffAssignment.status, 'ASSIGNED'),
          lte(staffAssignment.validFrom, at),
          gte(staffAssignment.validUntil, at),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<StaffAssignmentRecord | null> {
    const [row] = await this.database.db.select().from(staffAssignment).where(eq(staffAssignment.inviteTokenHash, Buffer.from(tokenHash, 'hex'))).limit(1);
    return row ? recordOf(row) : null;
  }

  async findInvitedEmails(eventId: string, emails: readonly string[]): Promise<string[]> {
    if (emails.length === 0) return [];
    const wanted = emails.map((e) => e.toLowerCase());
    const rows = await this.database.db
      .select({ email: staffAssignment.inviteEmail })
      .from(staffAssignment)
      .where(and(eq(staffAssignment.eventId, eventId), eq(staffAssignment.status, 'INVITED'), inArray(sql`lower(${staffAssignment.inviteEmail})`, wanted)));
    return rows.flatMap((r) => (r.email === null ? [] : [r.email.toLowerCase()]));
  }

  async createInvitations(rows: readonly NewStaffInvitationRow[]): Promise<CreateStaffInvitationsResult> {
    if (rows.length === 0) return { result: 'OK', created: [] };
    const eventId = rows[0]!.eventId;
    const emails = rows.map((r) => r.email.toLowerCase());
    try {
      return await this.database.transaction(async (tx) => {
        const existing = await tx
          .select({ email: staffAssignment.inviteEmail })
          .from(staffAssignment)
          .where(and(eq(staffAssignment.eventId, eventId), eq(staffAssignment.status, 'INVITED'), inArray(sql`lower(${staffAssignment.inviteEmail})`, emails)))
          .for('update');
        if (existing.length > 0) return { result: 'DUPLICATE_EMAIL', emails: existing.flatMap((r) => (r.email === null ? [] : [r.email.toLowerCase()])) };
        const inserted = await tx
          .insert(staffAssignment)
          .values(
            rows.map((r) => ({
              id: r.assignmentId,
              accountId: null,
              eventId: r.eventId,
              promoterId: r.promoterId,
              role: r.role,
              inviteEmail: r.email,
              inviteTokenHash: Buffer.from(r.tokenHash, 'hex'),
              inviteExpiresAt: new Date(r.expiresAtMs),
              invitedBy: r.invitedBy,
              validFrom: new Date(r.validFromMs),
              validUntil: new Date(r.validUntilMs),
              status: 'INVITED',
            })),
          )
          .returning();
        return { result: 'OK', created: inserted.map(recordOf) };
      });
    } catch (e) {
      // 부분 유일 인덱스(staff_assignment_event_invite_email_key)와 겹쳤다(경합). 422로 닫는다
      const cause = (e as { cause?: { code?: string; constraint?: string } }).cause;
      if (cause?.code === '23505' && cause.constraint === 'staff_assignment_event_invite_email_key') return { result: 'DUPLICATE_EMAIL', emails };
      throw e;
    }
  }

  async findAssignmentById(assignmentId: string): Promise<StaffAssignmentRecord | null> {
    const [row] = await this.database.db.select().from(staffAssignment).where(eq(staffAssignment.id, assignmentId)).limit(1);
    return row ? recordOf(row) : null;
  }

  async listByEvent(i: { eventId: string; cursor?: string; limit: number; nowMs: number }): Promise<{ items: StaffAssignmentPartnerRow[]; nextCursor?: string }> {
    const cursor = i.cursor ? parseCursor(i.cursor) : undefined;
    const where = cursor
      ? and(
          eq(staffAssignment.eventId, i.eventId),
          or(
            lt(staffAssignment.validFrom, new Date(cursor.validFromMs)),
            and(eq(staffAssignment.validFrom, new Date(cursor.validFromMs)), lt(staffAssignment.id, cursor.assignmentId)),
          ),
        )
      : eq(staffAssignment.eventId, i.eventId);
    const rows = await this.database.db
      .select({ assignment: staffAssignment, nickname: account.nickname })
      .from(staffAssignment)
      .leftJoin(account, eq(staffAssignment.accountId, account.id))
      .where(where)
      .orderBy(desc(staffAssignment.validFrom), desc(staffAssignment.id))
      .limit(i.limit + 1);
    const page = rows.slice(0, i.limit);
    const last = page.at(-1)?.assignment;
    return {
      items: page.map(({ assignment, nickname }) => ({
        assignmentId: assignment.id,
        accountId: assignment.accountId,
        eventId: assignment.eventId,
        ...(nickname !== null ? { nickname } : {}),
        role: assignment.role as StaffRole,
        status: statusAt(assignment.status, assignment.validUntil, i.nowMs),
        inviteExpiresAt: assignment.inviteExpiresAt.toISOString(),
        validFrom: assignment.validFrom.toISOString(),
        validUntil: assignment.validUntil.toISOString(),
      })),
      ...(rows.length > i.limit && last ? { nextCursor: cursorOf(last.validFrom.getTime(), last.id) } : {}),
    };
  }

  async revokeAssignment(i: { assignmentId: string; nowMs: number }): Promise<RevokeAssignmentResult> {
    return this.database.transaction(async (tx) => {
      const [row] = await tx.select().from(staffAssignment).where(eq(staffAssignment.id, i.assignmentId)).limit(1).for('update');
      if (!row) return { found: false, changed: false, sessions: 0 };
      if (row.status !== 'INVITED' && row.status !== 'ASSIGNED') return { found: true, changed: false, sessions: 0 };
      const at = new Date(i.nowMs);
      await tx
        .update(staffAssignment)
        .set({ status: 'REVOKED', inviteEmail: null, inviteTokenHash: null })
        .where(eq(staffAssignment.id, i.assignmentId));
      const sessions = await tx
        .select({ id: scannerSession.id })
        .from(scannerSession)
        .where(and(eq(scannerSession.staffAssignmentId, i.assignmentId), isNull(scannerSession.terminatedAt)))
        .for('update');
      if (sessions.length > 0) {
        await tx
          .update(scannerSession)
          .set({ terminatedAt: at })
          .where(inArray(scannerSession.id, sessions.map((s) => s.id)));
        if (row.accountId !== null) {
          await writeOutbox(
            tx,
            this.clock,
            sessions
              .map((s) => ({
                topic: CONTROL_TOPICS.sessionsTerminated,
                key: row.accountId!,
                payload: Buffer.from(JSON.stringify({ accountId: row.accountId, sessionId: s.id, reason: 'STAFF_REVOKED', terminatedAt: at.toISOString() })),
              }))
              .sort((a, b) => (a.payload.toString() < b.payload.toString() ? -1 : 1)),
          );
        }
      }
      return { found: true, changed: true, sessions: sessions.length };
    });
  }

  async reissueInvitation(i: { assignmentId: string; tokenHash: string; expiresAtMs: number }): Promise<ReissueInvitationResult> {
    return this.database.transaction(async (tx) => {
      const [row] = await tx.select().from(staffAssignment).where(eq(staffAssignment.id, i.assignmentId)).limit(1).for('update');
      if (!row) return { result: 'NOT_FOUND' };
      if (row.status !== 'INVITED' || row.inviteEmail === null) return { result: 'ALREADY_ACCEPTED' };
      const [updated] = await tx
        .update(staffAssignment)
        .set({ inviteTokenHash: Buffer.from(i.tokenHash, 'hex'), inviteExpiresAt: new Date(i.expiresAtMs) })
        .where(eq(staffAssignment.id, i.assignmentId))
        .returning();
      return updated ? { result: 'OK', assignment: recordOf(updated) } : { result: 'ALREADY_ACCEPTED' };
    });
  }

  async accountEmailOf(accountId: string): Promise<{ email?: string; verified: boolean }> {
    const [row] = await this.database.db.select({ email: account.email, verified: account.emailVerified }).from(account).where(eq(account.id, accountId)).limit(1);
    return row ? { ...(row.email ? { email: row.email } : {}), verified: row.verified } : { verified: false };
  }

  async accountStatusOf(accountId: string): Promise<'ACTIVE' | 'WITHDRAWAL_PENDING' | 'MERGED' | 'DELETED' | null> {
    // status 칸이 없거나 NULL이면 ACTIVE로 보지 않는다(없음·NULL은 비ACTIVE로 닫는다).
    const r = await this.database.db.execute(sql`select to_jsonb(a)->>'status' as status from account a where a.id = ${accountId} limit 1`);
    const status = (r.rows as { status?: string | null }[])[0]?.status;
    return status === 'ACTIVE' || status === 'WITHDRAWAL_PENDING' || status === 'MERGED' || status === 'DELETED' ? status : null;
  }

  async acceptInvitation(i: { tokenHash: string; accountId: string; email: string; consentVersion: string; nowMs: number }): Promise<AcceptInvitationResult> {
    return this.database.transaction(async (tx) => {
      const [row] = await tx.select().from(staffAssignment).where(eq(staffAssignment.inviteTokenHash, Buffer.from(i.tokenHash, 'hex'))).limit(1).for('update');
      if (!row || row.status !== 'INVITED' || row.inviteExpiresAt.getTime() <= i.nowMs || row.validUntil.getTime() < i.nowMs) return { result: 'INVITATION_INVALID' };
      if (row.inviteEmail === null || row.inviteEmail.toLowerCase() !== i.email.toLowerCase()) return { result: 'EMAIL_MISMATCH' };
      try {
        const [updated] = await tx
          .update(staffAssignment)
          .set({ accountId: i.accountId, status: 'ASSIGNED', acceptedAt: new Date(i.nowMs), consentVersion: i.consentVersion, inviteEmail: null, inviteTokenHash: null })
          .where(eq(staffAssignment.id, row.id))
          .returning();
        return updated ? { result: 'OK', assignment: recordOf(updated) } : { result: 'INVITATION_INVALID' };
      } catch (e) {
        if ((e as { cause?: { code?: string } }).cause?.code === '23505') return { result: 'ASSIGNMENT_EXISTS' };
        throw e;
      }
    });
  }

  async rejectInvitation(i: { tokenHash: string; nowMs: number }): Promise<void> {
    await this.database.db
      .update(staffAssignment)
      .set({ status: 'EXPIRED', inviteEmail: null, inviteTokenHash: null })
      .where(and(eq(staffAssignment.inviteTokenHash, Buffer.from(i.tokenHash, 'hex')), eq(staffAssignment.status, 'INVITED')));
  }

  async listSelf(i: { accountId: string; cursor?: string; limit: number; nowMs: number }): Promise<{ items: StaffAssignmentSelfView[]; nextCursor?: string }> {
    const cursor = i.cursor ? parseCursor(i.cursor) : undefined;
    const statuses = ['ASSIGNED', 'ENDED', 'REVOKED'] as const;
    const where = cursor
      ? and(
          eq(staffAssignment.accountId, i.accountId),
          inArray(staffAssignment.status, statuses),
          or(
            lt(staffAssignment.validFrom, new Date(cursor.validFromMs)),
            and(eq(staffAssignment.validFrom, new Date(cursor.validFromMs)), lt(staffAssignment.id, cursor.assignmentId)),
          ),
        )
      : and(eq(staffAssignment.accountId, i.accountId), inArray(staffAssignment.status, statuses));
    const rows = await this.database.db.select().from(staffAssignment).where(where).orderBy(desc(staffAssignment.validFrom), desc(staffAssignment.id)).limit(i.limit + 1);
    const page = rows.slice(0, i.limit);
    const last = page.at(-1);
    // 그 쪽 배정들의 살아 있는(끝나지 않았고 expires_at > now) 스캐너 세션 기기 이름(ADR-0362 결정 6). 본인이 로그인한 살아 있는 세션은 계정당 하나뿐이고, 대리로 켠 기기는 넣지 않는다
    const live =
      page.length === 0
        ? []
        : await this.database.db
            .select({ assignmentId: scannerSession.staffAssignmentId, deviceName: scannerSession.deviceName })
            .from(scannerSession)
            .where(
              and(
                inArray(scannerSession.staffAssignmentId, page.map((r) => r.id)),
                eq(scannerSession.proxy, false),
                isNull(scannerSession.terminatedAt),
                gt(scannerSession.expiresAt, new Date(i.nowMs)),
              ),
            );
    const deviceNameOf = new Map(live.map((l) => [l.assignmentId, l.deviceName]));
    return {
      items: page.map((r) => ({
        assignmentId: r.id,
        eventId: r.eventId,
        role: r.role as StaffRole,
        status: statusAt(r.status, r.validUntil, i.nowMs) as 'ASSIGNED' | 'REVOKED' | 'ENDED',
        validFrom: r.validFrom.toISOString(),
        validUntil: r.validUntil.toISOString(),
        activeScannerDeviceName: deviceNameOf.get(r.id) ?? null,
      })),
      ...(rows.length > i.limit && last ? { nextCursor: cursorOf(last.validFrom.getTime(), last.id) } : {}),
    };
  }

  async findScannerSession(scannerSessionId: string): Promise<ScannerSessionRecord | null> {
    const [row] = await this.database.db
      .select({
        scannerSessionId: scannerSession.id,
        assignmentId: scannerSession.staffAssignmentId,
        accountId: staffAssignment.accountId,
        deviceId: scannerSession.scannerDeviceId,
        role: scannerSession.role,
        proxy: scannerSession.proxy,
        expiresAt: scannerSession.expiresAt,
        lastSeenAt: scannerSession.lastSeenAt,
        terminatedAt: scannerSession.terminatedAt,
        assignmentStatus: staffAssignment.status,
        validFrom: staffAssignment.validFrom,
        validUntil: staffAssignment.validUntil,
        eventId: staffAssignment.eventId,
      })
      .from(scannerSession)
      .innerJoin(staffAssignment, eq(scannerSession.staffAssignmentId, staffAssignment.id))
      .where(eq(scannerSession.id, scannerSessionId))
      .limit(1);
    if (!row || row.accountId === null) return null;
    return {
      scannerSessionId: row.scannerSessionId,
      assignmentId: row.assignmentId,
      accountId: row.accountId,
      deviceId: row.deviceId,
      ...(row.accountId !== null ? { accountId: row.accountId } : {}),
      role: row.role as StaffRole,
      proxy: row.proxy,
      expiresAt: row.expiresAt.getTime(),
      ...(row.lastSeenAt !== null ? { lastSeenAtMs: row.lastSeenAt.getTime() } : {}),
      terminatedAt: row.terminatedAt === null ? null : row.terminatedAt.getTime(),
      assignmentStatus: row.assignmentStatus as StaffAssignmentStatus,
      validFrom: row.validFrom.getTime(),
      validUntil: row.validUntil.getTime(),
      eventId: row.eventId,
    };
  }

  async listAssignedByAccount(i: { accountId: string; nowMs: number }): Promise<StaffAssignmentRecord[]> {
    void i.nowMs;
    const rows = await this.database.db
      .select()
      .from(staffAssignment)
      .where(and(eq(staffAssignment.accountId, i.accountId), eq(staffAssignment.status, 'ASSIGNED')))
      .orderBy(desc(staffAssignment.validFrom));
    return rows.map(recordOf);
  }

  async countPendingInvitations(i: { promoterId: string; nowMs: number }): Promise<number> {
    const at = new Date(i.nowMs);
    const [row] = await this.database.db
      .select({ n: sql<number>`count(*)::int` })
      .from(staffAssignment)
      .where(and(eq(staffAssignment.promoterId, i.promoterId), eq(staffAssignment.status, 'INVITED'), gt(staffAssignment.inviteExpiresAt, at), gt(staffAssignment.validUntil, at)));
    return Number(row?.n ?? 0);
  }

  async eventsWithLiveAssignments(i: { afterEventId?: string; limit: number }): Promise<string[]> {
    const rows = await this.database.db
      .selectDistinct({ eventId: staffAssignment.eventId })
      .from(staffAssignment)
      .where(and(inArray(staffAssignment.status, ['INVITED', 'ASSIGNED']), i.afterEventId === undefined ? undefined : gt(staffAssignment.eventId, i.afterEventId)))
      .orderBy(staffAssignment.eventId)
      .limit(i.limit);
    return rows.map((r) => r.eventId);
  }

  async moveStaffHours(i: { eventId: string; validFromMs: number; validUntilMs: number }): Promise<number> {
    const hours = { validFrom: new Date(i.validFromMs), validUntil: new Date(i.validUntilMs) };
    const moved = await this.database.db
      .update(staffAssignment)
      .set(hours)
      .where(
        and(
          eq(staffAssignment.eventId, i.eventId),
          inArray(staffAssignment.status, ['INVITED', 'ASSIGNED']),
          or(ne(staffAssignment.validFrom, hours.validFrom), ne(staffAssignment.validUntil, hours.validUntil)),
        ),
      )
      .returning({ id: staffAssignment.id });
    return moved.length;
  }

  async expireDueAssignments(nowMs: number): Promise<{ invitations: number; assignments: number }> {
    const at = new Date(nowMs);
    return this.database.transaction(async (tx) => {
      // 24시간이 지난 초대와 역할 유효 끝이 지난 초대는 끝내며 이메일·토큰을 파기한다(docs/data.md, C2-11)
      const invitations = await tx
        .update(staffAssignment)
        .set({ status: 'EXPIRED', inviteEmail: null, inviteTokenHash: null })
        .where(and(eq(staffAssignment.status, 'INVITED'), or(lte(staffAssignment.inviteExpiresAt, at), lt(staffAssignment.validUntil, at))))
        .returning({ id: staffAssignment.id });
      // 역할 유효 끝이 지난 배정은 ENDED로 끝낸다. 남은 이메일·토큰도 함께 지운다(옛 데이터 백스톱)
      const assignments = await tx
        .update(staffAssignment)
        .set({ status: 'ENDED', inviteEmail: null, inviteTokenHash: null })
        .where(and(eq(staffAssignment.status, 'ASSIGNED'), lt(staffAssignment.validUntil, at)))
        .returning({ id: staffAssignment.id });
      // 이미 끝난 행에 옛 경로·시드가 남긴 초대 이메일·토큰도 지운다(RV-01, data-classification 88). 건수에는 세지 않는다.
      await tx
        .update(staffAssignment)
        .set({ inviteEmail: null, inviteTokenHash: null })
        .where(
          and(
            inArray(staffAssignment.status, ['REVOKED', 'ENDED', 'EXPIRED']),
            or(isNotNull(staffAssignment.inviteEmail), isNotNull(staffAssignment.inviteTokenHash)),
          ),
        );
      return { invitations: invitations.length, assignments: assignments.length };
    });
  }

  async closeLegacyAssignments(): Promise<{ invitations: number; assignments: number }> {
    return this.database.transaction(async (tx) => {
      // identity는 회차 판매자를 갖지 않아(ADR-0007) promoter_id를 백필할 수 없다. 살아 있는 NULL 행은 끝낸다(C2-10)
      const invitations = await tx
        .update(staffAssignment)
        .set({ status: 'EXPIRED', inviteEmail: null, inviteTokenHash: null })
        .where(and(eq(staffAssignment.status, 'INVITED'), isNull(staffAssignment.promoterId)))
        .returning({ id: staffAssignment.id });
      const assignments = await tx
        .update(staffAssignment)
        .set({ status: 'ENDED', inviteEmail: null, inviteTokenHash: null })
        .where(and(eq(staffAssignment.status, 'ASSIGNED'), isNull(staffAssignment.promoterId)))
        .returning({ id: staffAssignment.id });
      return { invitations: invitations.length, assignments: assignments.length };
    });
  }

  async createScannerSession(i: {
    scannerSessionId: string;
    assignmentId: string;
    deviceId: string;
    accountId: string;
    approvedBySession: string;
    role: StaffRole;
    proxy: boolean;
    approvedAtMs: number;
    expiresAtMs: number;
    deviceName?: string | null;
  }): Promise<void> {
    try {
      await this.database.transaction(async (tx) => {
        // 계정 행을 잠가 같은 계정의 동시 승인을 한 번에 하나만 처리한다(부분 유일 인덱스의 백스톱, C2-05).
        // 탈퇴·병합 트랜잭션이 먼저 계정을 바꿨다면 여기서 기다렸다가 ACTIVE가 아닌 것을 보고 세션을 만들지 않는다(C2V-06).
        const [acc] = await tx.select({ id: account.id, status: account.status }).from(account).where(eq(account.id, i.accountId)).limit(1).for('update');
        if (!acc) throw new StaffAccountInactive();
        if (acc.status !== 'ACTIVE') throw new StaffAccountInactive();
        const [assignment] = await tx.select({ id: staffAssignment.id }).from(staffAssignment).where(eq(staffAssignment.id, i.assignmentId)).limit(1).for('update');
        if (!assignment) throw new Error('배정을 찾을 수 없다');
        // 책임자가 남의 기기를 대리로 켠 세션은 그 책임자 본인의 세션과 따로 센다(ADR-0686 결정 3)
        const ownEarlier = i.proxy ? undefined : and(eq(scannerSession.staffAccountId, i.accountId), eq(scannerSession.proxy, false));
        await tx
          .update(scannerSession)
          .set({ terminatedAt: new Date(i.approvedAtMs) })
          .where(
            and(
              isNull(scannerSession.terminatedAt),
              or(eq(scannerSession.scannerDeviceId, i.deviceId), ownEarlier),
            ),
          );
        await tx.insert(scannerSession).values({
          id: i.scannerSessionId,
          staffAssignmentId: i.assignmentId,
          staffAccountId: i.accountId,
          scannerDeviceId: i.deviceId,
          approvedBySession: i.approvedBySession,
          role: i.role,
          proxy: i.proxy,
          approvedAt: new Date(i.approvedAtMs),
          expiresAt: new Date(i.expiresAtMs),
          deviceName: i.deviceName ?? null,
        });
      });
    } catch (e) {
      // 두 활성 세션 유일 인덱스 위반만 동시 승인 경합이다(C2-05). 다른 23505(기본키 등)는 서버 오류로 남긴다.
      const cause = (e as { cause?: { code?: string; constraint?: string } }).cause;
      if (
        cause?.code === '23505' &&
        (cause.constraint === 'scanner_session_device_active_key' || cause.constraint === 'scanner_session_account_own_active_key')
      ) {
        throw new ScannerSessionConflict();
      }
      throw e;
    }
  }

  async listLiveScannerSessions(i: { accountId: string; nowMs: number }): Promise<ScannerSessionSelfRecord[]> {
    const rows = await this.database.db
      .select({
        id: scannerSession.id,
        deviceName: scannerSession.deviceName,
        eventId: staffAssignment.eventId,
        role: scannerSession.role,
        proxy: scannerSession.proxy,
        approvedAt: scannerSession.approvedAt,
        expiresAt: scannerSession.expiresAt,
        lastSeenAt: scannerSession.lastSeenAt,
      })
      .from(scannerSession)
      .innerJoin(staffAssignment, eq(scannerSession.staffAssignmentId, staffAssignment.id))
      .where(and(eq(scannerSession.staffAccountId, i.accountId), isNull(scannerSession.terminatedAt), gt(scannerSession.expiresAt, new Date(i.nowMs))))
      .orderBy(desc(scannerSession.approvedAt));
    return rows.map((r) => ({
      scannerSessionId: r.id,
      deviceName: r.deviceName,
      eventId: r.eventId,
      role: r.role as StaffRole,
      proxy: r.proxy,
      approvedAtMs: r.approvedAt.getTime(),
      expiresAtMs: r.expiresAt.getTime(),
      lastSeenAtMs: r.lastSeenAt === null ? null : r.lastSeenAt.getTime(),
    }));
  }

  async endOwnScannerSession(i: { accountId: string; scannerSessionId: string; nowMs: number; reauth: { jti: string; expiresAtMs: number } }): Promise<EndOwnScannerSessionResult> {
    const at = new Date(i.nowMs);
    return this.database.transaction(async (tx) => {
      // 그 계정의 살아 있는 세션만 잠근다(남의 세션 행을 잠그지 않는다). 없으면 토큰을 쓰지 않고 NOT_FOUND
      const [row] = await tx
        .select({ id: scannerSession.id })
        .from(scannerSession)
        .where(
          and(
            eq(scannerSession.id, i.scannerSessionId),
            eq(scannerSession.staffAccountId, i.accountId),
            isNull(scannerSession.terminatedAt),
            gt(scannerSession.expiresAt, at),
          ),
        )
        .limit(1)
        .for('update');
      if (!row) return 'NOT_FOUND';
      // 재인증 토큰 한 번 쓰기(다른 기기 로그아웃과 같은 reauth_token_use). 이미 썼으면 아무것도 쓰지 않고 끝낸다
      const used = await tx
        .insert(reauthTokenUse)
        .values({ jti: i.reauth.jti, accountId: i.accountId, usedAt: at, expiresAt: new Date(i.reauth.expiresAtMs) })
        .onConflictDoNothing({ target: reauthTokenUse.jti })
        .returning({ jti: reauthTokenUse.jti });
      if (used.length === 0) return 'REAUTH_USED';
      await tx.update(scannerSession).set({ terminatedAt: at }).where(eq(scannerSession.id, row.id));
      // 같은 트랜잭션의 마지막 쓰기로 세션 종료 사건을 적는다(사유 LOGOUT, 키 계정 ID, ADR-0362 결정 6)
      await writeOutbox(tx, this.clock, [logoutMessage(i.accountId, row.id, at)]);
      return 'ENDED';
    });
  }

  async signOutScannerSession(i: { deviceId: string; scannerSessionId: string; nowMs: number }): Promise<boolean> {
    const at = new Date(i.nowMs);
    return this.database.transaction(async (tx) => {
      const [row] = await tx
        .update(scannerSession)
        .set({ terminatedAt: at })
        .where(
          and(
            eq(scannerSession.id, i.scannerSessionId),
            eq(scannerSession.scannerDeviceId, i.deviceId),
            isNull(scannerSession.terminatedAt),
            gt(scannerSession.expiresAt, at),
          ),
        )
        .returning({ id: scannerSession.id, accountId: scannerSession.staffAccountId });
      if (!row) return false;
      if (row.accountId !== null) await writeOutbox(tx, this.clock, [logoutMessage(row.accountId, row.id, at)]);
      return true;
    });
  }

  async touchScannerSession(scannerSessionId: string, atMs: number): Promise<void> {
    await this.database.db
      .update(scannerSession)
      .set({ lastSeenAt: new Date(atMs) })
      .where(and(eq(scannerSession.id, scannerSessionId), isNull(scannerSession.terminatedAt)));
  }

  async endScannerSession(scannerSessionId: string, atMs: number): Promise<void> {
    await this.database.db
      .update(scannerSession)
      .set({ terminatedAt: new Date(atMs) })
      .where(and(eq(scannerSession.id, scannerSessionId), isNull(scannerSession.terminatedAt)));
  }

  async signedInDevices(i: { deviceIds: readonly string[]; nowMs: number }): Promise<{ deviceId: string; nickname: string }[]> {
    if (i.deviceIds.length === 0) return [];
    const rows = await this.database.db
      .select({ deviceId: scannerSession.scannerDeviceId, nickname: account.nickname })
      .from(scannerSession)
      .leftJoin(account, eq(account.id, scannerSession.staffAccountId))
      .where(and(inArray(scannerSession.scannerDeviceId, [...i.deviceIds]), isNull(scannerSession.terminatedAt), gt(scannerSession.expiresAt, new Date(i.nowMs))));
    return rows.map((r) => ({ deviceId: r.deviceId, nickname: r.nickname ?? '' }));
  }

  async terminateScannerSessionsByDevice(i: { deviceId: string; reason: 'DEVICE_REVOKED'; nowMs: number }): Promise<number> {
    return this.database.transaction(async (tx) => {
      const sessions = await tx
        .select({ id: scannerSession.id, assignmentId: scannerSession.staffAssignmentId })
        .from(scannerSession)
        .where(and(eq(scannerSession.scannerDeviceId, i.deviceId), isNull(scannerSession.terminatedAt)))
        .for('update');
      if (sessions.length === 0) return 0;
      const at = new Date(i.nowMs);
      await tx
        .update(scannerSession)
        .set({ terminatedAt: at })
        .where(and(eq(scannerSession.scannerDeviceId, i.deviceId), isNull(scannerSession.terminatedAt)));
      const assignmentIds = [...new Set(sessions.map((s) => s.assignmentId))];
      const owners = await tx
        .select({ id: staffAssignment.id, accountId: staffAssignment.accountId })
        .from(staffAssignment)
        .where(inArray(staffAssignment.id, assignmentIds));
      const accountOf = new Map(owners.map((o) => [o.id, o.accountId]));
      const terminatedAt = at.toISOString();
      const messages = sessions
        .flatMap((s) => {
          const accountId = accountOf.get(s.assignmentId);
          return accountId === null || accountId === undefined
            ? []
            : [
                {
                  topic: CONTROL_TOPICS.sessionsTerminated,
                  key: accountId,
                  payload: Buffer.from(JSON.stringify({ accountId, sessionId: s.id, reason: i.reason, terminatedAt })),
                },
              ];
        })
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      if (messages.length > 0) await writeOutbox(tx, this.clock, messages);
      return sessions.length;
    });
  }

  async terminateByAccount(i: { accountId: string; reason: 'STAFF_REVOKED'; nowMs: number }): Promise<{ assignments: number; sessions: number }> {
    return this.database.transaction(async (tx) => {
      // 잠금 순서를 createScannerSession(계정 → 배정 → 세션)과 맞춘다: 배정을 먼저 잠그고 세션을 잠근다.
      const lockedAssignments = await tx
        .select({ id: staffAssignment.id })
        .from(staffAssignment)
        .where(eq(staffAssignment.accountId, i.accountId))
        .for('update');
      const sessions = await tx
        .select({ id: scannerSession.id })
        .from(scannerSession)
        .where(and(eq(scannerSession.staffAccountId, i.accountId), isNull(scannerSession.terminatedAt)))
        .for('update');
      const at = new Date(i.nowMs);
      if (sessions.length > 0) {
        await tx
          .update(scannerSession)
          .set({ terminatedAt: at })
          .where(inArray(scannerSession.id, sessions.map((s) => s.id)));
      }
      const endedAssignments = lockedAssignments.length === 0
        ? []
        : await tx
            .update(staffAssignment)
            .set({ status: 'REVOKED' })
            .where(and(inArray(staffAssignment.id, lockedAssignments.map((a) => a.id)), inArray(staffAssignment.status, ['ASSIGNED', 'INVITED'])))
            .returning({ id: staffAssignment.id });
      const terminatedAt = at.toISOString();
      const messages = sessions.map((s) => ({
        topic: CONTROL_TOPICS.sessionsTerminated,
        key: i.accountId,
        payload: Buffer.from(JSON.stringify({ accountId: i.accountId, sessionId: s.id, reason: i.reason, terminatedAt })),
      }));
      if (messages.length > 0) await writeOutbox(tx, this.clock, messages);
      return { assignments: endedAssignments.length, sessions: sessions.length };
    });
  }

  async inactiveAccountIdsWithStaff(limit: number): Promise<string[]> {
    const r = await this.database.db.execute(sql`
      select distinct account_id from (
        select sa.account_id as account_id
        from staff_assignment sa join account a on a.id = sa.account_id
        where a.status in ('DELETED', 'MERGED') and sa.status in ('ASSIGNED', 'INVITED')
        union
        select ss.staff_account_id as account_id
        from scanner_session ss join account a on a.id = ss.staff_account_id
        where a.status in ('DELETED', 'MERGED') and ss.terminated_at is null
      ) pending
      limit ${limit}
    `);
    return (r.rows as { account_id: string }[]).map((x) => x.account_id);
  }
}
