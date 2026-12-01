// 메모리 공지 템플릿 저장소(F-03-5 OPS-410). 단위 시험과 local 메모리 조립이 쓴다.
import type { NoticeTemplateApprovalRecord, NoticeTemplateRecord } from '../domain/notice-template.js';
import { NoticeTemplateExistsError, type NoticeTemplateListQuery, type NoticeTemplateStore } from '../domain/ports.js';

const copy = (r: NoticeTemplateRecord): NoticeTemplateRecord => ({ ...r, texts: { ...r.texts } });

export class MemoryNoticeTemplateStore implements NoticeTemplateStore {
  readonly templates = new Map<string, NoticeTemplateRecord>();
  readonly approvals: NoticeTemplateApprovalRecord[] = [];

  async insert(record: NoticeTemplateRecord): Promise<void> {
    for (const r of this.templates.values()) if (r.templateId === record.templateId) throw new NoticeTemplateExistsError(record.templateId);
    this.templates.set(record.id, copy(record));
  }

  async find(templateId: string): Promise<NoticeTemplateRecord | undefined> {
    for (const r of this.templates.values()) if (r.templateId === templateId) return copy(r);
    return undefined;
  }

  async findByIdempotency(createdBy: string, idempotencyKey: string): Promise<NoticeTemplateRecord | undefined> {
    for (const r of this.templates.values()) if (r.createdBy === createdBy && r.idempotencyKey === idempotencyKey) return copy(r);
    return undefined;
  }

  async list(query: NoticeTemplateListQuery): Promise<readonly NoticeTemplateRecord[]> {
    let rows = [...this.templates.values()];
    if (query.status) rows = rows.filter((r) => r.status === query.status);
    rows.sort((a, b) => (b.createdAtMs === a.createdAtMs ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : b.createdAtMs - a.createdAtMs));
    if (query.after) {
      const { createdAtMs, id } = query.after;
      rows = rows.filter((r) => r.createdAtMs < createdAtMs || (r.createdAtMs === createdAtMs && r.id < id));
    }
    return rows.slice(0, query.limit).map(copy);
  }

  async save(next: NoticeTemplateRecord, expectedVersion: number, approval?: NoticeTemplateApprovalRecord): Promise<boolean> {
    const current = this.templates.get(next.id);
    if (!current || current.version !== expectedVersion) return false;
    this.templates.set(next.id, copy(next));
    if (approval) this.approvals.push({ ...approval });
    return true;
  }

  async approvalsOf(templateId: string): Promise<readonly NoticeTemplateApprovalRecord[]> {
    return this.approvals.filter((a) => a.templateId === templateId).map((a) => ({ ...a }));
  }
}
