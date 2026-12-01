// 대기실 공지 템플릿 만들기·목록·고치기·승인 유스케이스(F-03-5 OPS-410, openapi /v1/ops/notice-templates*).
// 만들기·고치기는 Idempotency-Key와 If-Match(없으면 428, 다르면 412)를 지킨다(guidelines §4·§12).
// 승인은 commander의 재인증(act APPROVAL, 패스키 포함) 뒤에만 하고, 네 언어가 모두 있어야 한다(없으면 422).
// 승인한 템플릿을 고치면 다시 IN_REVIEW가 되고 승인 칸을 비운다(openapi updateOpsNoticeTemplate).
import { ProblemError, uuidv7 } from '@peaket/platform';
import {
  missingNoticeLanguages,
  normalizeTexts,
  normalizeTitle,
  NOTICE_TEMPLATE_ID,
  noticeTemplateView,
  parseIfMatch,
  type NoticeTemplateActor,
  type NoticeTemplateRecord,
  type NoticeTemplateView,
  type NoticeTexts,
} from '../domain/notice-template.js';
import { NoticeTemplateExistsError, NoticeTemplateInsertConflictError, type NoticeTemplateDeps } from '../domain/ports.js';

export interface NoticeTemplateCreateInput {
  readonly templateId: string;
  readonly title: string;
  readonly texts: Partial<Record<string, string>>;
}

export interface NoticeTemplateUpdateInput {
  readonly title?: string;
  readonly texts?: Partial<Record<string, string>>;
}

export interface NoticeTemplateIdempotency {
  readonly key: string;
  /** 요청 지문 SHA-256(hex). 같은 키의 다른 본문은 422다 */
  readonly requestHash: string;
}

export interface NoticeTemplatePageView {
  readonly items: NoticeTemplateView[];
  readonly nextCursor: string | null;
}

const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const invalidBody = (): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
const invalidQuery = (): ProblemError => new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
const reusedKey = (): ProblemError => new ProblemError({ type: 'idempotency-key-reused', status: 422, title: '같은 멱등 키를 다른 요청에 썼습니다' });
const keyInProgress = (): ProblemError => new ProblemError({ type: 'idempotency-request-in-progress', status: 409, title: '같은 요청을 아직 처리하고 있습니다', retryAfterSeconds: 1, normalBranch: true });
const versionConflict = (): ProblemError => new ProblemError({ type: 'version-conflict', status: 409, title: '다른 요청이 먼저 처리되었습니다' });
const inUse = (): ProblemError => new ProblemError({ type: 'notification-template-invalid-state', status: 409, title: '지금 템플릿 상태에서는 할 수 없습니다' });
const preconditionRequired = (): ProblemError => new ProblemError({ type: 'precondition-required', status: 428, title: '고칠 판(If-Match)을 보내 주세요' });
const preconditionFailed = (): ProblemError => new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
const reauthRequired = (): ProblemError => new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
const languagesMissing = (): ProblemError => new ProblemError({ type: 'invalid-command', status: 422, title: '명령 값이 올바르지 않습니다' });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 불투명 커서: 이 템플릿의 만든 시각(ms)과 내부 ID */
function encodeCursor(record: NoticeTemplateRecord): string {
  return Buffer.from(JSON.stringify({ c: record.createdAtMs, i: record.id }), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): { createdAtMs: number; id: string } {
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { c?: unknown; i?: unknown };
    if (typeof v.c !== 'number' || !Number.isSafeInteger(v.c) || typeof v.i !== 'string' || !UUID.test(v.i)) throw new Error('bad');
    return { createdAtMs: v.c, id: v.i.toLowerCase() };
  } catch {
    throw invalidQuery();
  }
}

export class NoticeTemplates {
  constructor(private readonly d: NoticeTemplateDeps) {}

  async create(input: NoticeTemplateCreateInput, actor: NoticeTemplateActor, idem: NoticeTemplateIdempotency): Promise<NoticeTemplateView> {
    if (!NOTICE_TEMPLATE_ID.test(input.templateId)) throw invalidBody();
    let title: string;
    let texts: NoticeTexts;
    try {
      title = normalizeTitle(input.title);
      texts = normalizeTexts(input.texts);
    } catch {
      throw invalidBody();
    }

    const existing = await this.d.store.findByIdempotency(actor.accountId, idem.key);
    if (existing) {
      if (existing.requestHash !== idem.requestHash) throw reusedKey();
      return noticeTemplateView(existing);
    }
    if (await this.d.store.find(input.templateId)) throw versionConflict();

    const now = this.d.clock.now();
    const record: NoticeTemplateRecord = {
      id: uuidv7(this.d.clock),
      templateId: input.templateId,
      title,
      texts,
      status: 'IN_REVIEW',
      approvedBy: null,
      approvedRole: null,
      approvedAtMs: null,
      lastUsedAtMs: null,
      version: 1,
      createdBy: actor.accountId,
      createdByRole: actor.role,
      idempotencyKey: idem.key,
      requestHash: idem.requestHash,
      createdAtMs: now,
      updatedAtMs: now,
    };
    try {
      await this.d.store.insert(record);
    } catch (e) {
      if (e instanceof NoticeTemplateInsertConflictError) throw keyInProgress();
      if (e instanceof NoticeTemplateExistsError) throw versionConflict();
      throw e;
    }
    await this.d.audit.record({ action: 'NOTICE_TEMPLATE_CREATED', templateId: record.id, slug: record.templateId, actorId: actor.accountId, role: actor.role, version: record.version, atMs: now });
    return noticeTemplateView(record);
  }

  async list(query: { status?: 'IN_REVIEW' | 'APPROVED'; cursor?: string; limit: number }): Promise<NoticeTemplatePageView> {
    const after = query.cursor ? decodeCursor(query.cursor) : undefined;
    const rows = await this.d.store.list({ ...(query.status ? { status: query.status } : {}), ...(after ? { after } : {}), limit: query.limit + 1 });
    const page = rows.slice(0, query.limit);
    return { items: page.map(noticeTemplateView), nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!) : null };
  }

  async update(templateId: string, input: NoticeTemplateUpdateInput, rawIfMatch: string | undefined, actor: NoticeTemplateActor): Promise<NoticeTemplateView> {
    const current = await this.d.store.find(templateId);
    if (!current) throw notFound();
    const version = parseIfMatch(rawIfMatch);
    if (version === null) throw preconditionRequired();
    if (version !== current.version) throw preconditionFailed();
    if (this.d.usage && (await this.d.usage.inUse(templateId))) throw inUse();
    if (input.title === undefined && input.texts === undefined) throw invalidBody();

    let title = current.title;
    let texts = current.texts;
    try {
      if (input.title !== undefined) title = normalizeTitle(input.title);
      if (input.texts !== undefined) texts = normalizeTexts(input.texts);
    } catch {
      throw invalidBody();
    }
    const now = this.d.clock.now();
    const next: NoticeTemplateRecord = {
      ...current,
      title,
      texts,
      // 승인한 문장만 나가게 한다: 문구를 고치면 승인을 다시 받는다
      status: 'IN_REVIEW',
      approvedBy: null,
      approvedRole: null,
      approvedAtMs: null,
      version: current.version + 1,
      updatedAtMs: now,
    };
    if (!(await this.d.store.save(next, current.version))) throw preconditionFailed();
    await this.d.audit.record({ action: 'NOTICE_TEMPLATE_UPDATED', templateId: next.id, slug: next.templateId, actorId: actor.accountId, role: actor.role, version: next.version, atMs: now });
    return noticeTemplateView(next);
  }

  /**
   * commander 승인. 이미 승인한 판을 같은 If-Match로 다시 승인하면 같은 200이다(openapi 설명, guidelines §4).
   * 작성자 본인의 승인은 정본이 막지 않으므로 막지 않는다(openapi createOpsNoticeTemplateApproval 설명).
   */
  async approve(templateId: string, rawIfMatch: string | undefined, actor: NoticeTemplateActor, reauthToken: string | undefined): Promise<NoticeTemplateView> {
    let verified: { accountId: string; factors: readonly string[] };
    try {
      verified = await this.d.reauth.verify(reauthToken, { sessionId: actor.sessionId, act: 'APPROVAL' });
    } catch (e) {
      if (e instanceof ProblemError) throw e;
      throw reauthRequired();
    }
    if (verified.accountId !== actor.accountId || !verified.factors.includes('passkey')) throw reauthRequired();

    const current = await this.d.store.find(templateId);
    if (!current) throw notFound();
    const version = parseIfMatch(rawIfMatch);
    if (version === null) throw preconditionRequired();
    if (version !== current.version) throw preconditionFailed();
    if (current.status === 'APPROVED') return noticeTemplateView(current);
    if (missingNoticeLanguages(current.texts).length > 0) throw languagesMissing();

    const now = this.d.clock.now();
    const next: NoticeTemplateRecord = {
      ...current,
      status: 'APPROVED',
      approvedBy: actor.accountId,
      approvedRole: actor.role,
      approvedAtMs: now,
      version: current.version + 1,
      updatedAtMs: now,
    };
    const approval = {
      approvalId: uuidv7(this.d.clock),
      templateId: current.id,
      reviewedVersion: current.version,
      approvedVersion: next.version,
      approvedBy: actor.accountId,
      approvedRole: actor.role,
      approvedAtMs: now,
    };
    if (!(await this.d.store.save(next, current.version, approval))) throw preconditionFailed();
    await this.d.audit.record({
      action: 'NOTICE_TEMPLATE_APPROVED',
      templateId: next.id,
      slug: next.templateId,
      actorId: actor.accountId,
      role: actor.role,
      version: next.version,
      reviewedVersion: current.version,
      atMs: now,
    });
    return noticeTemplateView(next);
  }
}

