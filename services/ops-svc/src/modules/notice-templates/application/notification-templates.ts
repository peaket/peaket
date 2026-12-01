// 알림 템플릿 유스케이스(SCR-073, openapi /v1/ops/notification-templates*, ADR-0391, notify §4.12).
// 판은 코드(catalog)가 정본이고 장부에는 해시·스냅숏·상태·사건만 남긴다. 상태 전이는 기대 상태 조건부 저장으로 막는다.
// 2인 규칙: 등록자와 검토자, 제출자와 활성자는 같을 수 없다(§4.12.2·§4.12.4).
import { ProblemError, uuidv7 } from '@peaket/platform';
import {
  contentSha256Of,
  definitionMatches,
  isValidKind,
  normalizeKind,
  normalizeTemplateText,
  notificationTemplateDetailView,
  notificationTemplateView,
  rejectReasonFromComments,
  REVIEW_CHECK_IDS,
  statusForProvider,
  templateCodeOf,
  type NotificationTemplateActor,
  type NotificationTemplateDetailView,
  type NotificationTemplateEventRecord,
  type NotificationTemplateRecord,
  type NotificationTemplateSummaryView,
  type NotificationEvent,
  type NotificationStatus,
  type NotificationLocale,
} from '../domain/notification-template.js';
import {
  NotificationTemplateExistsError,
  NotificationTemplateProviderUnavailableError,
  type NotificationTemplateDeps,
  type NotificationTemplateIdempotencyRecord,
} from '../domain/notification-template-ports.js';

export interface NotificationTemplateIdempotencyInput {
  readonly key: string;
  /** 요청 지문 SHA-256(hex). 같은 키의 다른 본문은 422다 */
  readonly requestHash: string;
}

export interface NotificationTemplateCreateInput {
  readonly kind: string;
  readonly locale: NotificationLocale;
  readonly version: number;
}

export interface NotificationTemplateReviewInput {
  readonly decision: 'APPROVED' | 'REJECTED';
  readonly checklistVersion: string;
  readonly checks: readonly string[];
  readonly note?: string;
}

export interface NotificationTemplateRetireInput {
  readonly reason: string;
  readonly emergency: boolean;
}

export interface NotificationTemplatePageView {
  readonly items: NotificationTemplateSummaryView[];
  readonly nextCursor: string | null;
}

const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const invalidBody = (): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
const invalidQuery = (): ProblemError => new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
const reusedKey = (): ProblemError => new ProblemError({ type: 'idempotency-key-reused', status: 422, title: '같은 멱등 키를 다른 요청에 썼습니다' });
const versionExists = (): ProblemError => new ProblemError({ type: 'notification-template-version-exists', status: 409, title: '이미 있는 템플릿 판입니다' });
const invalidState = (): ProblemError => new ProblemError({ type: 'notification-template-invalid-state', status: 409, title: '지금 상태에서는 할 수 없습니다' });
const reviewRequired = (): ProblemError => new ProblemError({ type: 'notification-template-review-required', status: 409, title: '내부 검토를 마쳐야 합니다' });
const hashMismatch = (): ProblemError => new ProblemError({ type: 'notification-template-hash-mismatch', status: 409, title: '검토한 문안과 지금 코드가 다릅니다' });
const activationForbidden = (): ProblemError => new ProblemError({ type: 'notification-template-activation-forbidden', status: 403, title: '제출자와 다른 사람이 활성해야 합니다' });
const reviewSelfForbidden = (): ProblemError => new ProblemError({ type: 'notification-template-review-self-forbidden', status: 403, title: '등록자와 같은 사람은 검토할 수 없습니다' });
const reasonRequired = (detail: string): ProblemError => new ProblemError({ type: 'notification-template-reason-required', status: 422, title: '사유를 적어 주세요', detail });
const codeMissing = (): ProblemError => new ProblemError({ type: 'notification-template-code-missing', status: 422, title: '코드에 있는 판이 아니거나 해시를 만들 수 없습니다' });
const providerUnavailable = (cause?: unknown): ProblemError =>
  new ProblemError({ type: 'notify-sender-unavailable', status: 503, title: '알림 발송기를 쓸 수 없습니다', retryAfterSeconds: 5, cause });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encodeCursor(record: NotificationTemplateRecord): string {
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

/** 사람이 적는 사유. 비면 null, 너무 길면 422 */
function noteOf(raw: string | undefined, max: number, message: string): string | null {
  if (raw === undefined) return null;
  const text = normalizeTemplateText(raw);
  if (text === '') return null;
  if (text.length > max) throw reasonRequired(message);
  return text;
}

export class NotificationTemplates {
  constructor(private readonly d: NotificationTemplateDeps) {}

  async list(query: { kind?: string; locale?: NotificationLocale; status?: NotificationStatus; cursor?: string; limit: number }): Promise<NotificationTemplatePageView> {
    const after = query.cursor ? decodeCursor(query.cursor) : undefined;
    const rawKind = query.kind?.trim();
    const kind = rawKind ? normalizeKind(rawKind) : undefined;
    // 종류가 글자·숫자·밑줄이 아닌 값이면 아무 판도 맞지 않는다(전체 목록으로 넓히지 않는다)
    if (rawKind && !kind) return { items: [], nextCursor: null };
    const rows = await this.d.store.list({
      ...(kind ? { kind } : {}),
      ...(query.locale ? { locale: query.locale } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(after ? { after } : {}),
      limit: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return { items: page.map(notificationTemplateView), nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!) : null };
  }

  async detail(id: string): Promise<NotificationTemplateDetailView> {
    const current = await this.d.store.findById(id);
    if (!current) throw notFound();
    const [previous, events] = await Promise.all([this.d.store.previousOf(current), this.d.store.eventsOf(current.id)]);
    return notificationTemplateDetailView(current, previous, events);
  }

  async create(input: NotificationTemplateCreateInput, actor: NotificationTemplateActor, idem: NotificationTemplateIdempotencyInput): Promise<NotificationTemplateSummaryView> {
    return this.idempotent(actor.accountId, 'CREATE_OPS_NOTIFICATION_TEMPLATE', idem, async () => {
      const kind = normalizeKind(input.kind);
      if (!isValidKind(kind) || !['ko', 'en', 'ja', 'zh'].includes(input.locale) || !Number.isInteger(input.version) || input.version < 1) throw invalidBody();
      const def = this.d.catalog.get(kind, input.locale, input.version);
      if (!def) throw codeMissing();
      const code = templateCodeOf(kind, input.locale, input.version);
      if (await this.d.store.findByVersion(kind, input.locale, input.version)) throw versionExists();

      const now = this.d.clock.now();
      const record: NotificationTemplateRecord = {
        id: uuidv7(this.d.clock),
        kind,
        locale: input.locale,
        version: input.version,
        status: 'DRAFT',
        templateCode: code,
        channelId: def.channelId,
        categoryCode: def.categoryCode,
        messageType: def.messageType,
        emphasizeType: def.emphasizeType,
        buttons: def.buttons,
        securityFlag: false,
        contentSha256: contentSha256Of(def),
        gitSha: def.gitSha,
        bodySnapshot: normalizeTemplateText(def.body),
        fallbackBodySnapshot: normalizeTemplateText(def.fallbackBody),
        provider: null,
        providerTemplateId: null,
        providerStatus: null,
        rejectReasonCode: null,
        reviewChecklistVersion: null,
        reviewedBy: null,
        submittedBy: null,
        activatedBy: null,
        createdAtMs: now,
        reviewedAtMs: null,
        submittedAtMs: null,
        providerDecidedAtMs: null,
        activatedAtMs: null,
        retiredAtMs: null,
      };
      const event = this.event(record, 'REGISTERED', actor.accountId, null, null, now);
      try {
        await this.d.store.insert(record, event);
      } catch (e) {
        if (e instanceof NotificationTemplateExistsError) throw versionExists();
        throw e;
      }
      await this.d.audit.record({ action: 'NOTIFICATION_TEMPLATE_REGISTERED', templateId: record.id, slug: record.templateCode, actorId: actor.accountId, role: actor.role, version: record.version, atMs: now });
      return notificationTemplateView(record);
    });
  }

  async review(id: string, input: NotificationTemplateReviewInput, actor: NotificationTemplateActor, idem: NotificationTemplateIdempotencyInput): Promise<NotificationTemplateSummaryView> {
    return this.idempotent(actor.accountId, 'REVIEW_OPS_NOTIFICATION_TEMPLATE', idem, async () => {
      const current = await this.d.store.findById(id);
      if (!current) throw notFound();
      if (current.status !== 'DRAFT' && current.status !== 'IN_REVIEW') throw invalidState();

      const events = await this.d.store.eventsOf(current.id);
      const registered = events.find((e) => e.event === 'REGISTERED');
      if (registered?.actorId === actor.accountId) throw reviewSelfForbidden();

      const def = this.d.catalog.get(current.kind, current.locale, current.version);
      if (definitionMatches(current, def) !== 'ok') throw hashMismatch();

      const decision = input.decision;
      const note = noteOf(input.note, 1_000, '반려 사유를 1~1,000자로 적어 주세요');
      if (decision === 'REJECTED' && note === null) throw reasonRequired('반려 사유를 1~1,000자로 적어 주세요');

      if (decision === 'APPROVED') {
        const given = new Set(input.checks);
        if (REVIEW_CHECK_IDS.some((check) => !given.has(check))) throw reviewRequired();
      }

      const now = this.d.clock.now();
      const next: NotificationTemplateRecord = {
        ...current,
        status: decision === 'APPROVED' ? 'READY' : 'DRAFT',
        reviewChecklistVersion: decision === 'APPROVED' ? input.checklistVersion : null,
        reviewedBy: actor.accountId,
        reviewedAtMs: now,
      };
      const writes: NotificationTemplateEventRecord[] = [];
      if (current.status === 'DRAFT') writes.push(this.event(current, 'REVIEW_REQUESTED', actor.accountId, null, null, now));
      writes.push(this.event(current, decision === 'APPROVED' ? 'REVIEW_APPROVED' : 'REVIEW_REJECTED', actor.accountId, null, note, now));
      if (!(await this.d.store.save(next, current.status, writes))) throw invalidState();
      await this.d.audit.record({ action: 'NOTIFICATION_TEMPLATE_REVIEWED', templateId: next.id, slug: next.templateCode, actorId: actor.accountId, role: actor.role, version: next.version, atMs: now });
      return notificationTemplateView(next);
    });
  }

  async submit(id: string, actor: NotificationTemplateActor, idem: NotificationTemplateIdempotencyInput): Promise<NotificationTemplateSummaryView> {
    return this.idempotent(actor.accountId, 'SUBMIT_OPS_NOTIFICATION_TEMPLATE', idem, async () => {
      const current = await this.d.store.findById(id);
      if (!current) throw notFound();
      if (current.status !== 'READY') throw invalidState();
      const def = this.d.catalog.get(current.kind, current.locale, current.version);
      if (!def || definitionMatches(current, def) !== 'ok') throw hashMismatch();

      let submitted;
      try {
        submitted = await this.d.provider.submit(current, def);
      } catch (e) {
        if (e instanceof NotificationTemplateProviderUnavailableError) throw providerUnavailable(e);
        throw e;
      }
      const now = this.d.clock.now();
      const target = statusForProvider(submitted.providerStatus) ?? 'SUBMITTED';
      const next: NotificationTemplateRecord = {
        ...current,
        status: target,
        provider: submitted.provider,
        providerTemplateId: submitted.providerTemplateId,
        providerStatus: submitted.providerStatus,
        rejectReasonCode: target === 'REJECTED' ? (submitted.rejectReasonCode ?? 'OTHER') : current.rejectReasonCode,
        submittedBy: actor.accountId,
        submittedAtMs: now,
        providerDecidedAtMs: target === 'APPROVED' || target === 'REJECTED' || target === 'SUSPENDED' ? now : current.providerDecidedAtMs,
      };
      const writes: NotificationTemplateEventRecord[] = [this.event(current, 'SUBMITTED', actor.accountId, null, null, now)];
      if (target === 'REJECTED') writes.push(this.event(current, 'PROVIDER_REJECTED', null, next.rejectReasonCode, null, now));
      if (target === 'SUSPENDED') writes.push(this.event(current, 'SUSPENDED', null, submitted.providerStatus, null, now));
      if (!(await this.d.store.save(next, current.status, writes))) throw invalidState();
      await this.d.audit.record({ action: 'NOTIFICATION_TEMPLATE_SUBMITTED', templateId: next.id, slug: next.templateCode, actorId: actor.accountId, role: actor.role, version: next.version, atMs: now });
      return notificationTemplateView(next);
    });
  }

  async refresh(id: string, actor: NotificationTemplateActor): Promise<NotificationTemplateSummaryView> {
    const current = await this.d.store.findById(id);
    if (!current) throw notFound();
    if (current.status !== 'SUBMITTED' && current.status !== 'ACTIVE') throw invalidState();

    let reported;
    try {
      reported = await this.d.provider.refresh(current);
    } catch (e) {
      if (e instanceof NotificationTemplateProviderUnavailableError) throw providerUnavailable(e);
      throw e;
    }
    const now = this.d.clock.now();
    const mapped = statusForProvider(reported.providerStatus);
    // 지금 ACTIVE인 판을 제공자가 PENDING·INSPECTING·APPROVED로 답해도 상태는 ACTIVE 그대로다(내려간 판만 승인으로 올린다)
    const target = current.status === 'ACTIVE' && (mapped === 'SUBMITTED' || mapped === 'APPROVED') ? 'ACTIVE' : (mapped ?? current.status);
    const rejected = target === 'REJECTED';
    const suspended = target === 'SUSPENDED';
    // 제출 결과를 몰라 ID가 비었던 판은 상태 새로 고침이 제공자 목록에서 찾아 입양한 ID를 적는다
    const reportedId = typeof reported.providerTemplateId === 'string' ? reported.providerTemplateId.trim() : '';
    const providerTemplateId = reportedId !== '' ? reportedId : current.providerTemplateId;
    const next: NotificationTemplateRecord = {
      ...current,
      status: target,
      providerStatus: reported.providerStatus,
      providerTemplateId,
      rejectReasonCode: rejected ? (reported.rejectReasonCode ?? rejectReasonFromComments(reported.comments)) : current.rejectReasonCode,
      providerDecidedAtMs: mapped === 'APPROVED' || mapped === 'REJECTED' || mapped === 'SUSPENDED' ? now : current.providerDecidedAtMs,
    };
    const writes: NotificationTemplateEventRecord[] = [];
    if (mapped === 'APPROVED' && current.status === 'SUBMITTED') writes.push(this.event(current, 'PROVIDER_APPROVED', null, null, null, now));
    if (rejected) writes.push(this.event(current, 'PROVIDER_REJECTED', null, next.rejectReasonCode, null, now));
    if (suspended) writes.push(this.event(current, 'SUSPENDED', null, reported.providerStatus, null, now));
    const changed = target !== current.status || reported.providerStatus !== current.providerStatus || providerTemplateId !== current.providerTemplateId;
    if ((writes.length > 0 || changed) && !(await this.d.store.save(next, current.status, writes))) throw invalidState();
    await this.d.audit.record({ action: 'NOTIFICATION_TEMPLATE_PROVIDER_REFRESHED', templateId: next.id, slug: next.templateCode, actorId: actor.accountId, role: actor.role, version: next.version, atMs: now });
    return notificationTemplateView(next);
  }

  async activate(id: string, note: string | undefined, actor: NotificationTemplateActor, idem: NotificationTemplateIdempotencyInput): Promise<NotificationTemplateSummaryView> {
    return this.idempotent(actor.accountId, 'ACTIVATE_OPS_NOTIFICATION_TEMPLATE', idem, async () => {
      const current = await this.d.store.findById(id);
      if (!current) throw notFound();
      if (current.status !== 'APPROVED') throw invalidState();
      const def = this.d.catalog.get(current.kind, current.locale, current.version);
      if (definitionMatches(current, def) !== 'ok') throw hashMismatch();
      if (current.submittedBy !== null && current.submittedBy === actor.accountId) throw activationForbidden();

      const memo = noteOf(note, 1_000, '활성 사유·메모는 1,000자까지입니다');
      const old = await this.d.store.activeOf(current.kind, current.locale);
      const now = this.d.clock.now();
      const next: NotificationTemplateRecord = {
        ...current,
        status: 'ACTIVE',
        activatedBy: actor.accountId,
        activatedAtMs: now,
      };
      const writes: NotificationTemplateEventRecord[] = [this.event(current, 'ACTIVATED', actor.accountId, null, memo, now)];
      let retire;
      if (old && old.id !== current.id) {
        const retired: NotificationTemplateRecord = { ...old, status: 'RETIRED', retiredAtMs: now };
        retire = { record: retired, expectedStatus: 'ACTIVE' as const, event: this.event(old, 'RETIRED', actor.accountId, 'ACTIVATED', memo ?? '새 판 활성', now) };
      }
      if (!(await this.d.store.save(next, current.status, writes, retire))) throw invalidState();
      await this.d.audit.record({
        action: 'NOTIFICATION_TEMPLATE_ACTIVATED',
        templateId: next.id,
        slug: next.templateCode,
        actorId: actor.accountId,
        role: actor.role,
        version: next.version,
        ...(old ? { previousTemplateId: old.id } : {}),
        atMs: now,
      });
      return notificationTemplateView(next);
    });
  }

  async retire(id: string, input: NotificationTemplateRetireInput, actor: NotificationTemplateActor, idem: NotificationTemplateIdempotencyInput): Promise<NotificationTemplateSummaryView> {
    return this.idempotent(actor.accountId, 'RETIRE_OPS_NOTIFICATION_TEMPLATE', idem, async () => {
      const current = await this.d.store.findById(id);
      if (!current) throw notFound();
      if (current.status !== 'ACTIVE') throw invalidState();
      const reason = noteOf(input.reason, 200, '폐기 사유를 1~200자로 적어 주세요');
      if (reason === null) throw reasonRequired('폐기 사유를 1~200자로 적어 주세요');

      const now = this.d.clock.now();
      const next: NotificationTemplateRecord = { ...current, status: 'RETIRED', retiredAtMs: now };
      const event = this.event(current, 'RETIRED', actor.accountId, input.emergency ? 'EMERGENCY' : 'SCHEDULED', reason, now);
      if (!(await this.d.store.save(next, current.status, [event]))) throw invalidState();
      await this.d.audit.record({
        action: 'NOTIFICATION_TEMPLATE_RETIRED',
        templateId: next.id,
        slug: next.templateCode,
        actorId: actor.accountId,
        role: actor.role,
        version: next.version,
        reason,
        emergency: input.emergency,
        atMs: now,
      });
      return notificationTemplateView(next);
    });
  }

  private event(
    record: NotificationTemplateRecord,
    event: NotificationEvent,
    actorId: string | null,
    reasonCode: string | null,
    note: string | null,
    atMs: number,
  ): NotificationTemplateEventRecord {
    return {
      eventId: uuidv7(this.d.clock),
      event,
      actorId,
      reasonCode,
      note,
      contentSha256: record.contentSha256,
      createdAtMs: atMs,
    };
  }

  private async idempotent<T>(
    accountRef: string,
    operation: string,
    idem: NotificationTemplateIdempotencyInput,
    run: () => Promise<T>,
  ): Promise<T> {
    const now = this.d.clock.now();
    const found: NotificationTemplateIdempotencyRecord | undefined = await this.d.idempotency.find(accountRef, operation, idem.key, now);
    if (found) {
      if (found.requestHash !== idem.requestHash) throw reusedKey();
      return JSON.parse(found.result) as T;
    }
    const value = await run();
    await this.d.idempotency.remember(accountRef, operation, idem.key, idem.requestHash, JSON.stringify(value), now);
    return value;
  }
}
