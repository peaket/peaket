// 운영 공지 템플릿 저장소(F-03-5 OPS-410, ops 0044). 목록은 (created_at, id) 키셋으로 읽고, 저장은 판(version) 조건부다.
// 승인 기록은 상태 저장과 같은 트랜잭션에 넣는다.
import type { Database } from '@peaket/platform';
import { and, desc, eq, lt, or, type SQL } from 'drizzle-orm';
import type { NoticeTemplateApprovalRecord, NoticeTemplateRecord, NoticeTemplateStatus } from '../../domain/notice-template.js';
import { NoticeTemplateExistsError, NoticeTemplateInsertConflictError, type NoticeTemplateListQuery, type NoticeTemplateStore } from '../../domain/ports.js';
import { noticeTemplate, noticeTemplateApproval } from './schema.js';

type TemplateRow = typeof noticeTemplate.$inferSelect;
type ApprovalRow = typeof noticeTemplateApproval.$inferSelect;

const pgCode = (e: unknown): string | undefined => {
  const any = e as { code?: unknown; cause?: { code?: unknown } } | undefined;
  const code = any?.code ?? any?.cause?.code;
  return typeof code === 'string' ? code : undefined;
};
const constraintOf = (e: unknown): string | undefined => {
  const any = e as { constraint?: unknown; cause?: { constraint?: unknown } } | undefined;
  const c = any?.constraint ?? any?.cause?.constraint;
  return typeof c === 'string' ? c : undefined;
};

const recordOf = (r: TemplateRow): NoticeTemplateRecord => ({
  id: r.id,
  templateId: r.templateId,
  title: r.title,
  texts: { ...r.texts },
  status: r.status as NoticeTemplateStatus,
  approvedBy: r.approvedBy,
  approvedRole: r.approvedRole,
  approvedAtMs: r.approvedAt ? r.approvedAt.getTime() : null,
  lastUsedAtMs: r.lastUsedAt ? r.lastUsedAt.getTime() : null,
  version: r.version,
  createdBy: r.createdBy,
  createdByRole: r.createdByRole,
  idempotencyKey: r.idempotencyKey,
  requestHash: r.requestHash,
  createdAtMs: r.createdAt.getTime(),
  updatedAtMs: r.updatedAt.getTime(),
});

const approvalOf = (r: ApprovalRow): NoticeTemplateApprovalRecord => ({
  approvalId: r.id,
  templateId: r.templateId,
  reviewedVersion: r.reviewedVersion,
  approvedVersion: r.approvedVersion,
  approvedBy: r.approvedBy,
  approvedRole: r.approvedRole,
  approvedAtMs: r.approvedAt.getTime(),
});

export class DrizzleNoticeTemplateStore implements NoticeTemplateStore {
  constructor(private readonly database: Database) {}

  async insert(record: NoticeTemplateRecord): Promise<void> {
    try {
      await this.database.db.insert(noticeTemplate).values({
        id: record.id,
        templateId: record.templateId,
        title: record.title,
        texts: { ...record.texts },
        status: record.status,
        approvedBy: record.approvedBy,
        approvedRole: record.approvedRole,
        approvedAt: record.approvedAtMs === null ? null : new Date(record.approvedAtMs),
        lastUsedAt: record.lastUsedAtMs === null ? null : new Date(record.lastUsedAtMs),
        version: record.version,
        createdBy: record.createdBy,
        createdByRole: record.createdByRole,
        idempotencyKey: record.idempotencyKey,
        requestHash: record.requestHash,
        createdAt: new Date(record.createdAtMs),
        updatedAt: new Date(record.updatedAtMs),
      });
    } catch (e) {
      if (pgCode(e) === '23505') {
        if (constraintOf(e) === 'notice_template_created_idempotency_uq') throw new NoticeTemplateInsertConflictError(e);
        throw new NoticeTemplateExistsError(record.templateId);
      }
      throw e;
    }
  }

  async find(templateId: string): Promise<NoticeTemplateRecord | undefined> {
    const rows = await this.database.db.select().from(noticeTemplate).where(eq(noticeTemplate.templateId, templateId)).limit(1);
    return rows[0] ? recordOf(rows[0]) : undefined;
  }

  async findByIdempotency(createdBy: string, idempotencyKey: string): Promise<NoticeTemplateRecord | undefined> {
    const rows = await this.database.db
      .select()
      .from(noticeTemplate)
      .where(and(eq(noticeTemplate.createdBy, createdBy), eq(noticeTemplate.idempotencyKey, idempotencyKey)))
      .limit(1);
    return rows[0] ? recordOf(rows[0]) : undefined;
  }

  async list(query: NoticeTemplateListQuery): Promise<readonly NoticeTemplateRecord[]> {
    const conditions: SQL[] = [];
    if (query.status) conditions.push(eq(noticeTemplate.status, query.status));
    if (query.after) {
      const after = query.after;
      const older = or(
        lt(noticeTemplate.createdAt, new Date(after.createdAtMs)),
        and(eq(noticeTemplate.createdAt, new Date(after.createdAtMs)), lt(noticeTemplate.id, after.id)),
      );
      if (older) conditions.push(older);
    }
    const rows = await this.database.db
      .select()
      .from(noticeTemplate)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(noticeTemplate.createdAt), desc(noticeTemplate.id))
      .limit(query.limit);
    return rows.map(recordOf);
  }

  async save(next: NoticeTemplateRecord, expectedVersion: number, approval?: NoticeTemplateApprovalRecord): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const updated = await tx
        .update(noticeTemplate)
        .set({
          title: next.title,
          texts: { ...next.texts },
          status: next.status,
          approvedBy: next.approvedBy,
          approvedRole: next.approvedRole,
          approvedAt: next.approvedAtMs === null ? null : new Date(next.approvedAtMs),
          lastUsedAt: next.lastUsedAtMs === null ? null : new Date(next.lastUsedAtMs),
          version: next.version,
          updatedAt: new Date(next.updatedAtMs),
        })
        .where(and(eq(noticeTemplate.id, next.id), eq(noticeTemplate.version, expectedVersion)))
        .returning({ id: noticeTemplate.id });
      if (updated.length === 0) return false;
      if (approval) {
        await tx.insert(noticeTemplateApproval).values({
          id: approval.approvalId,
          templateId: approval.templateId,
          reviewedVersion: approval.reviewedVersion,
          approvedVersion: approval.approvedVersion,
          approvedBy: approval.approvedBy,
          approvedRole: approval.approvedRole,
          approvedAt: new Date(approval.approvedAtMs),
        });
      }
      return true;
    });
  }

  async approvalsOf(templateId: string): Promise<readonly NoticeTemplateApprovalRecord[]> {
    const rows = await this.database.db
      .select()
      .from(noticeTemplateApproval)
      .where(eq(noticeTemplateApproval.templateId, templateId))
      .orderBy(desc(noticeTemplateApproval.approvedAt));
    return rows.map(approvalOf);
  }
}
