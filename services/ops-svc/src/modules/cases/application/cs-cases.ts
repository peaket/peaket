// CS 처리함 목록·상세·갱신 쓰임새(openapi listOpsCases·getOpsCase·updateOpsCase, F-06-2 GAT-280, ADR-0364 결정 5, R-T49).
// 역할: CS 담당자(cs_agent·cs_lead)의 목록에는 지급·대사·KYC 건과 운영 쪽 승인 업무 실행 실패 건(PAYOUT_BATCH·COMMANDER_ROLE_CHANGE·CONTRACT_TERMS_CHANGE)이 없고
// 상세·갱신은 없는 건과 같은 404다(open-items 72번, 리뷰 RV-01·RV-04). operator·commander는 모두 보고 그 건만 갱신한다(관리 역할 변경·계약 변경 실패 건은 commander만,
// 그 밖 403 case-update-not-allowed). viewer는 경로 역할에 없어 403이다.
// 배정: cs_agent(와 operator·commander)는 아무도 맡지 않은 건을 자기에게 맡거나 자기 배정을 풀 때만이고, 맡은 사람이 있는 건을 바꾸는 것은 cs_lead다(어기면 403).
// 풀기는 assignee: null이고 빈 글은 받는 층이 400 invalid-body로 막는다(리뷰 RV-02). cs_lead는 활성 CS 담당자 누구에게나 맡긴다(아니면 422 case-assignee-invalid).
// 상태 차례 밖은 422 case-status-transition-invalid, 2,000자를 넘는 메모는 400 invalid-body다(R-T49 ⑨).
// 상태: OPEN → IN_PROGRESS → RESOLVED, OPEN → RESOLVED. 해결은 끝이고(다시 고치면 409), 해결에는 결과 메모(1~2,000자)가 같은 요청에 있어야 한다.
// 갱신은 If-Match 판(없으면 428, 다르면 412)이고 판이 1 오르며, 감사 체인에 행위자·이전·다음 상태·배정을 한 줄 남긴다(메모 본문은 남기지 않는다).
// 추가 검증 이의(VERIFICATION_APPEAL) 건은 이 갱신으로 해결하지 못한다(409 case-action-not-applicable, F-06-7 ADR-0364 결정 9). 배정·진행 중은 받는다.
// 인정·기각은 verification-appeal-decision.ts가 이 파일의 보기·판 읽기·감사 모양을 함께 쓴다.
import { ProblemError } from '@peaket/platform';
import type { AuditRecord } from '../../audit/index.js';
import { addBusinessDays, weekendOnlyCalendar, type BusinessCalendar } from '../domain/business-calendar.js';
import { dueStateOf, type CsDueState } from '../domain/case-deadlines.js';
import {
  CS_CASE_KINDS,
  CS_CASE_STATUSES,
  RESULT_NOTE_MAX,
  OPS_APPROVAL_FAILURE_CATEGORIES,
  SETTLEMENT_OPS_KINDS,
  detailFor,
  isCommanderOnlyCase,
  isOpsSideCase,
  nextDueOf,
  type CsActor,
  type CsAssigneeDirectory,
  type CsCase,
  type CsCaseAlertRelease,
  type CsCaseDetailReader,
  type CsCaseKind,
  type CsCaseStatus,
  type CsCaseStore,
} from '../domain/cs-case.js';
import { isInquiryCase, isMerchReturnCase, type MerchReturnsPort } from '../domain/merch-return.js';
import { OVERRIDE_REVIEW_LABELS, isOverrideReviewCase, type OverrideReviewResult, type OverrideReviews } from '../domain/override-review.js';
import { SupportCaseCallError, type SupportInquiryLifecyclePort } from '../domain/support-case.js';

export interface CsCaseView {
  readonly caseId: string;
  readonly kind: CsCaseKind;
  readonly targetRef: string;
  readonly progressDueAt?: string;
  readonly resultDueAt?: string;
  readonly status: CsCaseStatus;
  readonly category: string;
  readonly assignee: string | null;
  readonly version: number;
  readonly dueState: CsDueState;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly resultNote: string | null;
}

export interface CsCasesDeps {
  readonly store: CsCaseStore;
  readonly clock: { now(): number };
  readonly calendar?: BusinessCalendar;
  readonly assignees?: CsAssigneeDirectory;
  readonly alerts?: CsCaseAlertRelease;
  readonly detailReaders?: ReadonlyMap<CsCaseKind, CsCaseDetailReader>;
  /** 문의가 이어진 건을 해결하면 core의 문의도 닫는다. 없으면(주소 없는 local·ci) 닫지 않는다 */
  readonly inquiries?: Pick<SupportInquiryLifecyclePort, 'closeInquiry'>;
  /** 굿즈 반품 건을 닫기 전에 판단이 끝났는지 묻는다(ADR-0628). 없으면(주소 없는 local·ci) 닫지 못한다 */
  readonly merchReturns?: Pick<MerchReturnsPort, 'find'>;
  /** 예외 통과의 사후 검토 결과를 ticket-svc에 적는다. 없으면(주소 없는 local·ci) 그 건을 닫지 못한다 */
  readonly overrideReviews?: OverrideReviews;
  readonly log?: { warn(obj: object, msg: string): void };
}

export interface CsCaseUpdateBody {
  /** 빈 글이나 null은 배정 풀기 */
  readonly assignee?: string | null | undefined;
  readonly status?: CsCaseStatus | undefined;
  readonly resultNote?: string | undefined;
  /** 해결할 때만: 계약·청약철회·분쟁과 관계없는 문의라고 확인했다(1년 보관, ADR-0551) */
  readonly inquiryGeneral?: boolean | undefined;
  /** 예외 통과의 사후 검토 건을 해결할 때만, 그때는 반드시: 정상인가 부적정인가 */
  readonly overrideReview?: OverrideReviewResult | undefined;
}

const CS_ROLES: ReadonlySet<string> = new Set(['cs_agent', 'cs_lead']);
const OPS_ROLES: ReadonlySet<string> = new Set(['operator', 'commander']);
const LIST_ROLES: ReadonlySet<string> = new Set([...CS_ROLES, ...OPS_ROLES]);
const OPEN_STATUSES: readonly CsCaseStatus[] = ['OPEN', 'IN_PROGRESS'];
const NEXT_STATUSES: Readonly<Record<CsCaseStatus, readonly CsCaseStatus[]>> = { OPEN: ['IN_PROGRESS', 'RESOLVED'], IN_PROGRESS: ['RESOLVED'], RESOLVED: [] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 목록 기본 개수·최대 개수와 dueWithinDays 상한(30영업일). openapi listOpsCases의 질의 상한과 같다 */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_DUE_WITHIN_DAYS = 30;

const problem = (type: string, status: number, title: string): ProblemError => new ProblemError({ type, status, title });
const badQuery = (title: string): ProblemError => problem('invalid-query', 400, title);
const notFound = (): ProblemError => problem('not-found', 404, '없는 건입니다');
const notAllowed = (title = '이 건을 고칠 수 있는 역할이 아닙니다'): ProblemError => problem('case-update-not-allowed', 403, title);
const codePoints = (s: string): number => [...s].length;
const iso = (ms: number): string => new Date(ms).toISOString();

export const isCsRole = (role: string): boolean => CS_ROLES.has(role);
/** 소명 FRAUD_CASE 건은 그 사건의 조사관(assignee)에게만 보인다(R-T32 ④). assignee가 없으면 commander만 본다 */
const isFraudCaseAppeal = (c: Pick<CsCase, 'kind' | 'category'>): boolean => c.kind === 'APPEAL' && c.category === 'FRAUD_CASE';
/** 그 역할이 이 건을 볼 수 있는가(CS 담당자에게 지급·대사·KYC 건은 없다) */
const canSee = (actor: CsActor, c: Pick<CsCase, 'kind' | 'category' | 'assignee'>): boolean => {
  if (!LIST_ROLES.has(actor.role)) return false;
  if (isFraudCaseAppeal(c)) return c.assignee !== null ? actor.accountId.toLowerCase() === c.assignee.toLowerCase() : actor.role === 'commander';
  return !(isCsRole(actor.role) && isOpsSideCase(c));
};
/** 그 역할이 이 건을 고칠 수 있는가 */
const canUpdate = (actor: CsActor, c: Pick<CsCase, 'kind' | 'category'>): boolean => {
  // 부정 예매 이의 보상은 cs_lead만 처리한다(transfer-refund §7.1)
  if (c.kind === 'FRAUD_OBJECTION_COMPENSATION') return actor.role === 'cs_lead';
  if (isCsRole(actor.role)) return !isOpsSideCase(c);
  if (!OPS_ROLES.has(actor.role) || !isOpsSideCase(c)) return false;
  return actor.role === 'commander' || !isCommanderOnlyCase(c);
};

/** If-Match 판 읽기(admin-accounts parseIfMatch와 같은 꼴: "7" 또는 W/"7") */
export function parseIfMatch(raw: string | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const m = /^(?:W\/)?"(\d{1,15})"$/.exec(raw.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** 불투명 커서: 이른 기한(없으면 null)과 건 ID */
function encodeCursor(c: CsCase): string {
  return Buffer.from(JSON.stringify({ d: nextDueOf(c), i: c.caseId }), 'utf8').toString('base64url');
}
function decodeCursor(raw: string): { nextDueMs: number | null; caseId: string } {
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { d?: unknown; i?: unknown };
    const d = v.d;
    if ((d !== null && (typeof d !== 'number' || !Number.isSafeInteger(d))) || typeof v.i !== 'string' || !UUID.test(v.i)) throw new Error('bad');
    return { nextDueMs: d, caseId: v.i.toLowerCase() };
  } catch {
    throw badQuery('cursor가 올바르지 않습니다');
  }
}

interface CsCaseListQuery {
  kind?: string | undefined;
  status?: string | undefined;
  dueWithinDays?: string | number | undefined;
  cursor?: string | undefined;
  limit?: string | number | undefined;
}

/** 목록 조건을 차례대로 확인해 읽는다(앞선 조건의 오류가 먼저 나간다). dueWithinDays·limit·cursor의 빈 글은 주지 않은 것으로 본다 */
function parseListQuery(q: CsCaseListQuery): { kind: CsCaseKind | undefined; status: CsCaseStatus | undefined; within: number | undefined; limit: number; after: ReturnType<typeof decodeCursor> | undefined } {
  if (q.kind !== undefined && !(CS_CASE_KINDS as readonly string[]).includes(q.kind)) throw badQuery('모르는 건 종류입니다');
  if (q.status !== undefined && !(CS_CASE_STATUSES as readonly string[]).includes(q.status)) throw badQuery('모르는 상태입니다');
  const within = q.dueWithinDays === undefined || q.dueWithinDays === '' ? undefined : Number(q.dueWithinDays);
  if (within !== undefined && (!Number.isSafeInteger(within) || within < 0 || within > MAX_DUE_WITHIN_DAYS)) throw badQuery('dueWithinDays는 0~30입니다');
  const limit = q.limit === undefined || q.limit === '' ? DEFAULT_LIMIT : Number(q.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw badQuery('limit은 1~100입니다');
  const after = q.cursor ? decodeCursor(q.cursor) : undefined;
  return { kind: q.kind as CsCaseKind | undefined, status: q.status as CsCaseStatus | undefined, within, limit, after };
}

/** 보낸 판이 지금 판이고 아직 해결하지 않은 건인가. @throws 428·412·409 */
export function assertUpdatable(c: Pick<CsCase, 'version' | 'status'>, ifMatch: string | undefined): void {
  const version = parseIfMatch(ifMatch);
  if (version === null) throw problem('precondition-required', 428, '고칠 판(If-Match)을 보내 주세요');
  if (version !== c.version) throw problem('precondition-failed', 412, '다른 곳에서 이 건을 먼저 고쳤습니다');
  if (c.status === 'RESOLVED') throw problem('case-already-resolved', 409, '이미 해결한 건입니다');
}

/** 이 판을 이 본문으로 고칠 수 있는지 차례대로 확인한다(판 → 해결 여부 → 상태 차례 → 메모). 받아들인 상태와 빈 글을 뺀 메모를 돌려준다 */
function acceptedUpdateOf(c: CsCase, ifMatch: string | undefined, body: CsCaseUpdateBody): { status: CsCaseStatus; note: string | undefined } {
  assertUpdatable(c, ifMatch);
  if (body.assignee === undefined && body.status === undefined && body.resultNote === undefined) throw problem('invalid-body', 400, '고칠 칸이 없습니다');
  const status = body.status ?? c.status;
  if (status !== c.status && !NEXT_STATUSES[c.status].includes(status)) throw problem('case-status-transition-invalid', 422, '지금 상태에서 바꿀 수 없는 상태입니다');
  if (body.resultNote !== undefined && codePoints(body.resultNote) > RESULT_NOTE_MAX) throw problem('invalid-body', 400, '결과 메모는 2,000자까지입니다');
  const note = body.resultNote !== undefined && body.resultNote.trim() !== '' ? body.resultNote : undefined;
  if (status === 'RESOLVED' && note === undefined) throw problem('case-result-note-required', 422, '결과 메모를 적어 주세요');
  if (body.inquiryGeneral === true && !(status === 'RESOLVED' && c.kind === 'INQUIRY')) throw problem('invalid-body', 400, '일반 문의 확인은 문의 건을 해결할 때만 보냅니다');
  const isReviewed = status === 'RESOLVED' && isOverrideReviewCase(c);
  if (body.overrideReview !== undefined && !isReviewed) throw problem('invalid-body', 400, '사후 검토 결과는 예외 통과 사후 검토 건을 해결할 때만 보냅니다');
  if (!isReviewed) return { status, note };
  if (body.overrideReview === undefined) throw problem('case-action-not-applicable', 409, '예외 통과가 정상인지 부적정인지 골라 주세요');
  // 감사 체인은 해시만 저장하므로(ADR-0341) 이 DB에서 결과를 다시 읽을 곳은 메모뿐이다
  const labelled = `${OVERRIDE_REVIEW_LABELS[body.overrideReview]}: ${note}`;
  if (codePoints(labelled) > RESULT_NOTE_MAX) throw problem('invalid-body', 400, '결과 메모가 너무 깁니다');
  return { status, note: labelled };
}

export class CsCases {
  readonly #calendar: BusinessCalendar;

  constructor(private readonly d: CsCasesDeps) {
    this.#calendar = d.calendar ?? weekendOnlyCalendar;
  }

  view(c: CsCase, nowMs: number): CsCaseView {
    return {
      caseId: c.caseId,
      kind: c.kind,
      targetRef: c.targetRef,
      ...(c.progressDueAtMs !== null ? { progressDueAt: iso(c.progressDueAtMs) } : {}),
      ...(c.resultDueAtMs !== null ? { resultDueAt: iso(c.resultDueAtMs) } : {}),
      status: c.status,
      category: c.category,
      assignee: c.assignee,
      version: c.version,
      dueState: dueStateOf(c, nowMs, this.#calendar),
      createdAt: iso(c.createdAtMs),
      resolvedAt: c.resolvedAtMs !== null ? iso(c.resolvedAtMs) : null,
      resultNote: c.resultNote,
    };
  }

  async list(actor: CsActor, q: CsCaseListQuery): Promise<{ items: CsCaseView[]; nextCursor: string | null }> {
    // 경로 역할(RolesGuard)이 먼저 막는다. 여기는 다른 조립에서 부를 때의 두 번째 확인이다
    if (!LIST_ROLES.has(actor.role)) throw notAllowed('CS 처리함을 쓸 수 있는 역할이 아닙니다');
    const { kind, status, within, limit, after } = parseListQuery(q);
    // CS 담당자가 지급·대사·KYC 종류로 걸러도 0건이다(오류가 아니다, openapi listOpsCases)
    if (kind && isCsRole(actor.role) && SETTLEMENT_OPS_KINDS.has(kind)) return { items: [], nextCursor: null };
    const nowMs = this.d.clock.now();
    const dueAtOrBeforeMs = within === undefined ? undefined : within === 0 ? nowMs : addBusinessDays(this.#calendar, nowMs, within);
    const rows = await this.d.store.list({
      statuses: status ? [status] : OPEN_STATUSES,
      ...(kind ? { kinds: [kind] } : {}),
      ...(isCsRole(actor.role) ? { excludeKinds: [...SETTLEMENT_OPS_KINDS], excludeCategories: { kind: 'APPROVAL_EXECUTION_FAILED' as const, categories: [...OPS_APPROVAL_FAILURE_CATEGORIES] } } : {}),
      ...(dueAtOrBeforeMs !== undefined ? { dueAtOrBeforeMs } : {}),
      ...(after ? { after } : {}),
      limit: limit + 1,
    });
    // 다음 쪽은 읽은 행을 기준으로 잇는다. 볼 수 있는 건으로 이으면 쪽 전체가 가려졌을 때 이을 건이 없다
    const read = rows.slice(0, limit);
    return { items: read.filter((c) => canSee(actor, c)).map((c) => this.view(c, nowMs)), nextCursor: rows.length > limit ? encodeCursor(read.at(-1)!) : null };
  }

  /** 그 역할이 볼 수 있는 건(없거나 볼 수 없으면 404) */
  async visible(actor: CsActor, caseId: string): Promise<CsCase> {
    const c = UUID.test(caseId) ? await this.d.store.find(caseId.toLowerCase()) : undefined;
    if (!c || !canSee(actor, c)) throw notFound();
    return c;
  }

  async get(actor: CsActor, caseId: string): Promise<{ view: CsCaseView & Record<string, unknown>; version: number }> {
    const c = await this.visible(actor, caseId);
    const reader = this.d.detailReaders?.get(c.kind);
    const extra = reader ? await reader.read(c, actor) : {};
    // 처리 안내는 상세에만 싣는다. 건을 볼 수 있는지는 visible이, 글을 볼 수 있는지는 detailFor가 요청마다 지금 역할로 정한다
    return { view: { ...extra, ...this.view(c, this.d.clock.now()), ...detailFor(c, actor.role) }, version: c.version };
  }

  async update(actor: CsActor, caseId: string, ifMatch: string | undefined, body: CsCaseUpdateBody): Promise<{ view: CsCaseView; version: number }> {
    const c = await this.visible(actor, caseId);
    if (!canUpdate(actor, c)) throw notAllowed();
    // 이의 건을 호출 없이 닫으면 대기표·라벨·병합 막기가 남는다(인정·기각은 결정 경로, bot-defense §12 '결정')
    if (c.kind === 'VERIFICATION_APPEAL' && body.status === 'RESOLVED') throw problem('case-action-not-applicable', 409, '이 건 종류에는 이 처리가 없습니다');
    const { status, note } = acceptedUpdateOf(c, ifMatch, body);
    const assignee = body.assignee === undefined ? c.assignee : await this.#assigneeOf(actor, c, body.assignee);
    if (status === 'RESOLVED' && isMerchReturnCase(c)) await this.#assertReturnDecided(c);
    if (status === 'RESOLVED') await this.#closeInquiry(actor, c, body.inquiryGeneral === true);
    if (body.overrideReview !== undefined) await this.#recordOverrideReview(actor, c, body.overrideReview);
    const nowMs = this.d.clock.now();
    const next: CsCase = {
      ...c,
      status,
      assignee,
      resultNote: note ?? c.resultNote,
      resolvedAtMs: status === 'RESOLVED' ? nowMs : null,
      version: c.version + 1,
      updatedAtMs: nowMs,
    };
    if (!(await this.d.store.update(next, c.version, caseUpdateAudit(c, next, actor, nowMs, { ...(body.inquiryGeneral === true ? { inquiryGeneral: 'true' } : {}), ...(body.overrideReview !== undefined ? { overrideReview: body.overrideReview } : {}) })))) throw problem('precondition-failed', 412, '다른 곳에서 이 건을 먼저 고쳤습니다');
    if (next.status === 'RESOLVED') await this.releaseAlerts(next, nowMs);
    return { view: this.view(next, nowMs), version: next.version };
  }

  /**
   * 시스템이 건을 해결로 닫는다(실패한 승인 업무의 다시 실행 성공, ADR-0364 결정 6. F-06-7 이의 결정·건 처리 행동도 쓴다).
   * 해결 시각을 주지 않으면 주입한 시계의 지금이다(건 처리 행동, PRF-175-FIX 시험 이의 7).
   * 이미 해결됐거나 없으면 undefined. 판이 겨루면 한 번 다시 읽어 시도한다
   */
  async resolveAsSystem(caseId: string, resultNote: string, nowMs: number = this.d.clock.now(), actorRef = 'system'): Promise<CsCase | undefined> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const c = await this.d.store.find(caseId);
      if (!c || c.status === 'RESOLVED') return undefined;
      const next: CsCase = { ...c, status: 'RESOLVED', resultNote, resolvedAtMs: nowMs, version: c.version + 1, updatedAtMs: nowMs };
      if (await this.d.store.update(next, c.version, caseUpdateAudit(c, next, { accountId: actorRef, role: 'system' }, nowMs))) {
        await this.releaseAlerts(next, nowMs);
        return next;
      }
    }
    return undefined;
  }

  /**
   * 문의를 먼저 닫고 건을 해결한다. 거꾸로 하면 닫기만 실패했을 때 다시 닫을 길이 없어 문의가 영영 열려 있다.
   * 이미 닫힌 문의면 core가 그대로 둔다. 문의가 없으면(문의로 접수하지 않은 분쟁, 지운 문의) 건만 해결한다.
   */
  async #closeInquiry(actor: CsActor, c: CsCase, generalConfirmed: boolean): Promise<void> {
    if (!this.d.inquiries || !isInquiryCase(c)) return;
    try {
      await this.d.inquiries.closeInquiry({ requestId: `case-resolve:${c.caseId}`, inquiryId: c.targetRef, actedBy: actor.accountId, generalConfirmed });
    } catch (err) {
      const code = err instanceof SupportCaseCallError ? err.code : 'INTERNAL';
      if (code === 'NOT_FOUND' || code === 'INVALID_ARGUMENT') return;
      this.d.log?.warn({ event: 'cs-case-inquiry-close-failed', caseId: c.caseId, code }, '문의를 닫지 못해 건을 해결하지 않았다');
      throw problem('support-unavailable', 503, '문의 연결을 사용할 수 없습니다');
    }
  }

  /** 판단이 남은 반품의 건을 그냥 닫으면 반품이 끝나지 않는다. 판매자가 그사이 도착을 확인했으면 닫을 수 있다 */
  async #assertReturnDecided(c: CsCase): Promise<void> {
    let fact: Awaited<ReturnType<MerchReturnsPort['find']>>;
    try {
      if (!this.d.merchReturns) throw new Error('core-svc 주소가 없다');
      fact = await this.d.merchReturns.find(c.targetRef);
    } catch {
      throw problem('dependency-unavailable', 503, '반품 정보를 확인하지 못했습니다');
    }
    if (fact && fact.decisions.length > 0) throw problem('case-action-not-applicable', 409, '반품을 인정하거나 거절을 확정해 주세요');
  }

  /**
   * 결과를 ticket-svc에 먼저 적고 건을 해결한다. 거꾸로 하면 적기만 실패했을 때 이상 표시가 영영 미처리로 남는다.
   * 건 해결만 실패했으면 같은 결과로 다시 누른다. 표시가 없으면(지운 기록) 건만 해결한다
   */
  async #recordOverrideReview(actor: CsActor, c: CsCase, result: OverrideReviewResult): Promise<void> {
    let outcome: Awaited<ReturnType<OverrideReviews['record']>>;
    try {
      if (!this.d.overrideReviews) throw new Error('ticket-svc 주소가 없다');
      outcome = await this.d.overrideReviews.record({ flagId: c.targetRef, result, reviewedBy: actor.accountId });
    } catch (err) {
      this.d.log?.warn({ event: 'cs-case-override-review-failed', caseId: c.caseId, err: err instanceof Error ? err.name : 'unknown' }, '사후 검토 결과를 ticket-svc에 적지 못해 건을 해결하지 않았다');
      throw problem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다');
    }
    if (outcome === 'CONFLICT') throw problem('case-action-not-applicable', 409, '이미 다른 결과로 기록한 예외 통과입니다');
  }

  async #assigneeOf(actor: CsActor, c: CsCase, raw: string | null): Promise<string | null> {
    // 빈 글은 받는 층이 400으로 막는다. 여기 오는 빈 글(다른 조립)도 풀기로 읽지 않는다
    if (raw === '') throw problem('invalid-body', 400, '배정 풀기는 assignee: null로 보내 주세요');
    const target = raw === null ? null : raw.toLowerCase();
    if (target === c.assignee) return target;
    if (target !== null && !UUID.test(target)) throw problem('case-assignee-invalid', 422, '맡길 수 없는 계정입니다');
    const self = actor.accountId.toLowerCase();
    if (actor.role === 'cs_lead') {
      if (target === null || target === self) return target;
      let active: boolean;
      try {
        if (!this.d.assignees) throw new Error('배정 대상 확인기가 없다');
        active = await this.d.assignees.isActiveCsAgent(target);
      } catch {
        throw problem('authz-unavailable', 503, '맡길 계정을 확인하지 못했습니다');
      }
      if (!active) throw problem('case-assignee-invalid', 422, '맡길 수 없는 계정입니다');
      return target;
    }
    // cs_agent·operator·commander: 아무도 맡지 않은 건을 자기에게 맡거나 자기 배정을 풀 때만. 맡은 사람이 있는 건을 바꾸는 것은 cs_lead다
    const current = c.assignee?.toLowerCase() ?? null;
    if (target === self && current === null) return target;
    if (target === null && current === self) return null;
    throw notAllowed(current !== null && current !== self ? '맡은 사람이 있는 건은 CS 책임자(cs_lead)가 바꿉니다' : '자기에게 맡기거나 자기 배정을 풀 때만 고칠 수 있습니다');
  }

  /** 해결한 건의 기한 경보를 푼다(실패해도 갱신은 그대로이고 배경 작업이 다시 푼다) */
  async releaseAlerts(c: CsCase, nowMs: number): Promise<void> {
    if (!this.d.alerts || (c.dueSoonAlertedForMs === null && c.overdueAlertedForMs === null)) return;
    try {
      await this.d.alerts.release(c, nowMs);
    } catch (err) {
      this.d.log?.warn({ event: 'cs-case-alert-release-failed', caseId: c.caseId, err: err instanceof Error ? err.name : 'unknown' }, '해결한 건의 기한 경보를 풀지 못했다(배경 작업이 다시 푼다)');
    }
  }
}

/**
 * 갱신 감사 한 줄(CS_CASE_UPDATED). 메모 본문은 남기지 않고 바뀌었는지만 적는다(ADR-0364 결정 5).
 * extra는 이의 결정의 appealOutcome처럼 종류별 값이다(메모·이의 글·pid는 넣지 않는다, ADR-0364 결정 9)
 */
export function caseUpdateAudit(prev: CsCase, next: CsCase, actor: CsActor, nowMs: number, extra: Readonly<Record<string, string>> = {}): AuditRecord {
  return {
    recordType: 'CS_CASE_UPDATED',
    recordId: next.caseId,
    payload: {
      caseId: next.caseId,
      kind: next.kind,
      actorAdminAccountId: actor.accountId,
      actorRole: actor.role,
      fromStatus: prev.status,
      toStatus: next.status,
      fromAssignee: prev.assignee,
      toAssignee: next.assignee,
      version: next.version,
      resultNoteChanged: prev.resultNote !== next.resultNote,
      ...extra,
    },
    nowMs,
  };
}
