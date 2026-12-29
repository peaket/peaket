// 알림 템플릿 유스케이스(SCR-073, openapi /v1/ops/notification-templates*, ADR-0391, notify §4.12).
// 판은 코드(catalog)가 정본이고 장부에는 해시·스냅숏·상태·사건만 남긴다. 상태 전이는 기대 상태 조건부 저장으로 막는다.
// 2인 규칙: 등록자와 검토자, 제출자와 활성자는 같을 수 없다(§4.12.2·§4.12.4).
import { ProblemError, uuidv7 } from '@peaket/platform';
import {
  contentSha256Of,
  definitionMatches,
  EMERGENCY_RETIRE_REASON,
  isValidKind,
  normalizeKind,
  normalizeTemplateText,
  notificationTemplateDetailView,
  notificationTemplateView,
  rejectReasonFromComments,
  RETIRED_TEMPLATE_GRACE_MS,
  REVIEW_CHECK_IDS,
  statusForProvider,
  templateCodeOf,
  type NotificationTemplateActor,
  type NotificationTemplateDetailView,
  type NotificationTemplateEventRecord,
  type NotificationTemplateMappingView,
  type NotificationTemplateRecord,
  type NotificationTemplateSummaryView,
  type NotificationEvent,
  type NotificationLocale,
  type NotificationStatus,
  type ProviderStatus,
} from '../domain/notification-template.js';
import {
  NotificationTemplateExistsError,
  NotificationTemplateProviderUnavailableError,
  type NotificationTemplateDeps,
  type NotificationTemplateIdempotencyRecord,
  type NotificationTemplateProviderRefresh,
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
const activationForbidden = (): ProblemError => new ProblemError({ type: 'notification-template-activation-forbidden', status: 403, title: '제출자와 다른 사람이 활성해야 합니다' });
const reviewSelfForbidden = (): ProblemError => new ProblemError({ type: 'notification-template-review-self-forbidden', status: 403, title: '등록자와 같은 사람은 검토할 수 없습니다' });
const reasonRequired = (detail: string): ProblemError => new ProblemError({ type: 'notification-template-reason-required', status: 422, title: '사유를 적어 주세요', detail });
const codeMissing = (): ProblemError => new ProblemError({ type: 'notification-template-code-missing', status: 422, title: '코드에 있는 판이 아니거나 해시를 만들 수 없습니다' });
const providerUnavailable = (cause?: unknown): ProblemError =>
  new ProblemError({ type: 'notify-sender-unavailable', status: 503, title: '알림 발송기를 쓸 수 없습니다', retryAfterSeconds: 5, cause });

/** 정합 한 바퀴가 읽는 판 상한. 판은 종류×언어×판 수라 이보다 훨씬 적다 */
export const NOTIFICATION_TEMPLATE_RECONCILE_SCAN_LIMIT = 1_000;

export interface NotificationTemplateReconcileResult {
  readonly checked: number;
  readonly changed: number;
  /** 장부와 제공자가 달라 바로잡았거나 살핀 수 */
  readonly mismatched: number;
  readonly suspended: number;
  readonly rejected: number;
  /** 제공자에 닿지 못해 이번 바퀴에 확인하지 못한 수 */
  readonly failed: number;
}

/** 정합이 판 하나를 보고 돌려주는 결과. alerts·지표는 바깥 한 바퀴가 이 값으로 모은다 */
interface ReconcileOutcome {
  readonly failed: boolean;
  readonly mismatch: boolean;
  readonly changed: boolean;
  readonly suspended: boolean;
  readonly suspendedFromActive: boolean;
  readonly rejectedReason: string | null;
  readonly providerStatus?: ProviderStatus;
}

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

/** 제공자가 결정을 낸 장부 상태인가(결정 시각 providerDecidedAtMs를 적는 상태) */
const isProviderDecision = (status: NotificationStatus | undefined): boolean => status === 'APPROVED' || status === 'REJECTED' || status === 'SUSPENDED';

/** 제공자에서 읽은 상태를 판에 옮긴다(결정·내려온 시각은 부르는 쪽 규칙이 다르다) */
function withReported(current: NotificationTemplateRecord, target: NotificationStatus, reported: NotificationTemplateProviderRefresh): NotificationTemplateRecord {
  // 제출 결과를 몰라 ID가 비었던 판은 상태 새로 고침이 제공자 목록에서 찾아 입양한 ID를 적는다
  const reportedId = typeof reported.providerTemplateId === 'string' ? reported.providerTemplateId.trim() : '';
  return {
    ...current,
    status: target,
    providerStatus: reported.providerStatus,
    providerTemplateId: reportedId !== '' ? reportedId : current.providerTemplateId,
    rejectReasonCode: target === 'REJECTED' ? (reported.rejectReasonCode ?? rejectReasonFromComments(reported.comments)) : current.rejectReasonCode,
  };
}

const providerStateChanged = (current: NotificationTemplateRecord, next: NotificationTemplateRecord): boolean =>
  next.status !== current.status || next.providerStatus !== current.providerStatus || next.providerTemplateId !== current.providerTemplateId;

/** 정합이 판을 어디로 옮길지와 장부·제공자가 다른지(notify §4.12.4) */
function reconcileTargetOf(status: NotificationStatus, providerStatus: ProviderStatus): { target: NotificationStatus; differs: boolean } {
  const mapped = statusForProvider(providerStatus);
  if (status === 'ACTIVE') {
    if (mapped === 'SUSPENDED') return { target: 'SUSPENDED', differs: true };
    // 장부는 ACTIVE인데 제공자는 승인 전·반려다. 지금 판을 내리지는 않고 불일치로만 센다
    return { target: status, differs: mapped === 'SUBMITTED' || mapped === 'REJECTED' };
  }
  return mapped !== undefined && isProviderDecision(mapped) ? { target: mapped, differs: true } : { target: status, differs: false };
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
      if (definitionMatches(current, def) !== 'ok') throw this.hashMismatch();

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
      if (!def || definitionMatches(current, def) !== 'ok') throw this.hashMismatch();

      let submitted;
      try {
        submitted = await this.d.provider.submit(current, def);
      } catch (e) {
        this.d.signals?.submitted('error');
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
        providerDecidedAtMs: isProviderDecision(target) ? now : current.providerDecidedAtMs,
      };
      const writes: NotificationTemplateEventRecord[] = [this.event(current, 'SUBMITTED', actor.accountId, null, null, now)];
      if (target === 'REJECTED') writes.push(this.event(current, 'PROVIDER_REJECTED', null, next.rejectReasonCode, null, now));
      if (target === 'SUSPENDED') writes.push(this.event(current, 'SUSPENDED', null, submitted.providerStatus, null, now));
      if (!(await this.d.store.save(next, current.status, writes))) throw invalidState();
      this.d.signals?.submitted(submitResultOf(submitted.providerStatus));
      if (target === 'REJECTED') this.d.signals?.rejected(next.rejectReasonCode ?? 'OTHER');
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
    const next: NotificationTemplateRecord = {
      ...withReported(current, target, reported),
      providerDecidedAtMs: isProviderDecision(mapped) ? now : current.providerDecidedAtMs,
    };
    const writes = this.#providerEvents(current, next, reported.providerStatus, now);
    if ((writes.length > 0 || providerStateChanged(current, next)) && !(await this.d.store.save(next, current.status, writes))) throw invalidState();
    if (target === 'REJECTED') this.d.signals?.rejected(next.rejectReasonCode ?? 'OTHER');
    await this.d.audit.record({ action: 'NOTIFICATION_TEMPLATE_PROVIDER_REFRESHED', templateId: next.id, slug: next.templateCode, actorId: actor.accountId, role: actor.role, version: next.version, atMs: now });
    return notificationTemplateView(next);
  }

  /** 발송기가 쓸 템플릿 번호(ADR-0394 결정 2). 사용 중인 판과, 진행 중 작업이 쓸 내려온 지 24시간 안의 판이다 */
  async mappings(): Promise<{ items: NotificationTemplateMappingView[]; managed: { kind: string; locale: NotificationLocale }[] }> {
    const { templates, managed } = await this.d.store.sendable(this.d.clock.now() - RETIRED_TEMPLATE_GRACE_MS);
    return {
      items: templates.flatMap((t) =>
        t.providerTemplateId === null || (t.status !== 'ACTIVE' && t.status !== 'RETIRED')
          ? []
          : [{ kind: t.kind, locale: t.locale, version: t.version, providerTemplateId: t.providerTemplateId, status: t.status, retiredAt: t.retiredAtMs === null ? null : new Date(t.retiredAtMs).toISOString() }],
      ),
      managed: [...managed],
    };
  }

  /**
   * 15분 [가정] 정합(ADR-0391 결정 7, notify §4.12.4). ACTIVE·SUBMITTED 판의 제공자 상태를 읽어
   * 밖에서 승인·반려된 것은 반영하고, ACTIVE가 정지·삭제됐으면 SUSPENDED와 SEV2를 남긴다.
   * 제공자에 닿지 못한 판은 장부를 바꾸지 않고 failed로 센다(다음 바퀴에 다시 본다).
   */
  async reconcile(): Promise<NotificationTemplateReconcileResult> {
    const now = this.d.clock.now();
    const rows = await this.d.store.list({ limit: NOTIFICATION_TEMPLATE_RECONCILE_SCAN_LIMIT });
    this.#publishInventory(rows, now);
    const summary = { checked: 0, changed: 0, mismatched: 0, suspended: 0, rejected: 0, failed: 0 };

    for (const row of rows) {
      if (row.status !== 'ACTIVE' && row.status !== 'SUBMITTED') continue;
      summary.checked++;
      const out = await this.#reconcileOne(row, now);
      if (out.failed) {
        summary.failed++;
        continue;
      }
      if (out.mismatch) {
        summary.mismatched++;
        this.d.signals?.reconcileMismatch();
      }
      if (!out.changed) continue;
      summary.changed++;
      if (out.rejectedReason !== null) {
        summary.rejected++;
        this.d.signals?.rejected(out.rejectedReason);
      }
      if (out.suspended) summary.suspended++;
      if (out.suspendedFromActive && this.d.alerts) {
        await this.d.alerts.raise({
          eventKey: `notify-template:${row.id}`,
          kind: 'NOTIFICATION_TEMPLATE_SUSPENDED',
          severity: 'SEV2',
          source: 'ops-svc',
          reason: '알림톡 템플릿 판이 제공자에서 정지·삭제되었습니다',
          detail: { templateId: row.id, kind: row.kind, locale: row.locale, version: row.version, providerStatus: out.providerStatus },
          atMs: now,
        });
      }
    }
    return summary;
  }

  /** 판 하나의 제공자 상태를 읽어 장부에 반영한다. 저장은 기대 상태 조건부라 사람의 동시 조작을 덮지 않는다 */
  async #reconcileOne(row: NotificationTemplateRecord, now: number): Promise<ReconcileOutcome> {
    let reported;
    try {
      reported = await this.d.provider.refresh(row);
    } catch {
      // 설정 없음·인증 실패·시간 초과. 장부는 그대로 두고 다음 바퀴에 다시 본다
      return { failed: true, mismatch: false, changed: false, suspended: false, suspendedFromActive: false, rejectedReason: null };
    }
    const { target, differs } = reconcileTargetOf(row.status, reported.providerStatus);
    const suspendedFromActive = target === 'SUSPENDED' && row.status === 'ACTIVE';
    const next: NotificationTemplateRecord = {
      ...withReported(row, target, reported),
      providerDecidedAtMs: target !== row.status && isProviderDecision(target) ? now : row.providerDecidedAtMs,
      // ACTIVE가 제공자에서 정지·삭제되면 활성 자리에서 내려온다(부분 유일 인덱스도 비운다)
      retiredAtMs: suspendedFromActive ? now : row.retiredAtMs,
    };
    const writes = this.#providerEvents(row, next, reported.providerStatus, now);
    const needsSave = writes.length > 0 || providerStateChanged(row, next);
    // 그사이 사람이 먼저 상태를 바꿨으면 이번 바퀴는 건너뛴다(다음 바퀴에 다시 본다)
    if (!needsSave || !(await this.d.store.save(next, row.status, writes))) {
      return { failed: false, mismatch: differs, changed: false, suspended: false, suspendedFromActive: false, rejectedReason: null, providerStatus: reported.providerStatus };
    }
    return {
      failed: false,
      mismatch: differs,
      changed: true,
      suspended: target === 'SUSPENDED',
      suspendedFromActive,
      rejectedReason: target === 'REJECTED' ? (next.rejectReasonCode ?? 'OTHER') : null,
      providerStatus: reported.providerStatus,
    };
  }

  /** 제공자 상태를 반영할 때 남기는 사건. 새로 고침과 정합이 같은 규칙을 쓴다 */
  #providerEvents(current: NotificationTemplateRecord, next: NotificationTemplateRecord, providerStatus: ProviderStatus, now: number): NotificationTemplateEventRecord[] {
    const writes: NotificationTemplateEventRecord[] = [];
    if (providerStatus === 'APPROVED' && current.status === 'SUBMITTED') writes.push(this.event(current, 'PROVIDER_APPROVED', null, null, null, now));
    if (next.status === 'REJECTED') writes.push(this.event(current, 'PROVIDER_REJECTED', null, next.rejectReasonCode, null, now));
    if (next.status === 'SUSPENDED') writes.push(this.event(current, 'SUSPENDED', null, providerStatus, null, now));
    return writes;
  }

  /** 정합 한 바퀴가 지금 장부를 세어 상태·심사 나이 게이지를 낸다 */
  #publishInventory(rows: readonly NotificationTemplateRecord[], now: number): void {
    const counts = new Map<string, number>();
    let internalAgeMs = 0;
    let providerAgeMs = 0;
    for (const row of rows) {
      const key = `${row.kind}|${row.locale}|${row.status}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (row.status === 'DRAFT' || row.status === 'IN_REVIEW') internalAgeMs = Math.max(internalAgeMs, now - row.createdAtMs);
      if (row.status === 'SUBMITTED' && row.submittedAtMs !== null) providerAgeMs = Math.max(providerAgeMs, now - row.submittedAtMs);
    }
    this.d.signals?.statusCounts(counts);
    this.d.signals?.reviewAgeHours({ internal: internalAgeMs / 3_600_000, provider: providerAgeMs / 3_600_000 });
  }

  /** 검토 뒤 코드 문안이 바뀌었다. 지표를 세고 409로 막는다 */
  private hashMismatch(): ProblemError {
    this.d.signals?.hashMismatch();
    return new ProblemError({ type: 'notification-template-hash-mismatch', status: 409, title: '검토한 문안과 지금 코드가 다릅니다' });
  }

  async activate(id: string, note: string | undefined, actor: NotificationTemplateActor, idem: NotificationTemplateIdempotencyInput): Promise<NotificationTemplateSummaryView> {
    return this.idempotent(actor.accountId, 'ACTIVATE_OPS_NOTIFICATION_TEMPLATE', idem, async () => {
      const current = await this.d.store.findById(id);
      if (!current) throw notFound();
      if (current.status !== 'APPROVED') throw invalidState();
      const def = this.d.catalog.get(current.kind, current.locale, current.version);
      if (definitionMatches(current, def) !== 'ok') throw this.hashMismatch();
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
      const event = this.event(current, 'RETIRED', actor.accountId, input.emergency ? EMERGENCY_RETIRE_REASON : 'SCHEDULED', reason, now);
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

/** 제출 응답의 제공자 상태를 지표 결과 라벨로 옮긴다 */
function submitResultOf(status: ProviderStatus): 'submitted' | 'approved' | 'rejected' | 'suspended' | 'unknown' {
  switch (status) {
    case 'APPROVED':
      return 'approved';
    case 'REJECTED':
      return 'rejected';
    case 'SUSPENDED':
    case 'DELETED':
      return 'suspended';
    case 'UNKNOWN':
      return 'unknown';
    case 'PENDING':
    case 'INSPECTING':
      return 'submitted';
  }
}
