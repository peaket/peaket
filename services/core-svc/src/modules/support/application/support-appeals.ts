// F-04-15 support 응용. 소명 저장·멱등·ops 연결·CS 처리함 건 생산·화면 사본 조회.
import { ProblemError } from '@peaket/platform';
import { reclaimAppealId } from '../domain/reclaim-appeal.js';
import { appealResponse, fraudAppealViewResponse, newAppeal, normalizeFraudAppealView, validateAppealBody, type AppealKind, type AppealRecord, type FraudAppealViewRecord } from '../domain/appeal.js';
import type { AppealTargetResult, AppealTargets, CaseRequests, FraudAppealNoticePort, FraudAppealViews, FraudCaseAppeals, FraudRequestDeliveryView, IdempotentWrite, SupportAppealStore } from '../domain/ports.js';

const problem = (type: string, status: number, title: string) => new ProblemError({ type, status, title });

export interface SupportAppealsDeps {
  readonly store: SupportAppealStore;
  readonly views: FraudAppealViews;
  readonly fraudCases?: FraudCaseAppeals;
  readonly targets?: AppealTargets;
  /** CS 처리함 APPEAL 건 생산자(ops 내부 HTTP). 없으면 건을 만들지 않고 소명만 저장한다 */
  readonly caseRequests?: CaseRequests;
  readonly log?: (line: Record<string, unknown>, msg?: string) => void;
  readonly now: () => number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const alreadySubmitted = () => problem('appeal-state-invalid', 409, '지금 상태에서는 소명을 낼 수 없습니다');
/** 같은 회수에 두 소명이 동시에 저장됐다(기본 키, PostgreSQL 23505) */
const isDuplicate = (e: unknown): boolean => {
  const x = e as { code?: unknown; cause?: { code?: unknown } } | undefined;
  return x?.code === '23505' || x?.cause?.code === '23505';
};

/** 대상 연결이 접수된 결과(EXPIRED·INVALID는 소명을 닫는다) */
const linkedOk = (r: string): boolean => r === 'SUBMITTED' || r === 'ACCEPTED';

export class SupportAppeals {
  #notices: FraudAppealNoticePort | undefined;
  constructor(private readonly d: SupportAppealsDeps) {}

  async submit(actor: { accountId: string }, idem: IdempotentWrite, body: { kind: AppealKind; targetId: string; body: string }): Promise<Record<string, unknown>> {
    const checked = validateAppealBody(body.body);
    if ('status' in checked) throw problem(checked.type, checked.status, checked.title);

    // IR-06: 저장소가 키 선점을 지원하면 업무(ops 호출 포함) 전에 원자적으로 잡는다.
    if (this.d.store.claim && this.d.store.finishClaim) {
      const claim = await this.d.store.claim(idem);
      if (claim.kind === 'reused') throw problem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
      if (claim.kind === 'in_progress') throw problem('idempotency-request-in-progress', 409, '같은 요청을 아직 처리하고 있습니다');
      if (claim.kind === 'replay') return (claim.result ?? {}) as Record<string, unknown>;
      try {
        const made = await this.#create(actor, body, checked.body);
        await this.d.store.finishClaim({ record: made.record, idem, result: made.result });
        return made.result;
      } catch (e) {
        await this.d.store.releaseClaim?.(idem).catch(() => undefined);
        if (body.kind === 'RECLAIM' && isDuplicate(e)) throw alreadySubmitted();
        throw e;
      }
    }

    const found = await this.d.store.findIdempotent(idem);
    if (found.kind === 'reused') throw problem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
    if (found.kind === 'in_progress') throw problem('idempotency-request-in-progress', 409, '같은 요청을 아직 처리하고 있습니다');
    if (found.kind === 'replay') return (found.result ?? {}) as Record<string, unknown>;

    const made = await this.#create(actor, body, checked.body);
    await this.d.store.put(made.record, { idem, result: made.result });
    return made.result;
  }

  async #create(actor: { accountId: string }, body: { kind: AppealKind; targetId: string; body: string }, normalized: string): Promise<{ record: AppealRecord; result: Record<string, unknown> }> {
    const nowMs = this.d.now();
    // 사본은 캐시다. 읽지 못하면 PAYER로 보고, HOLDER 판정은 ops가 다시 한다.
    const party = (await this.d.views.list(actor.accountId).catch(() => [])).find((v) => v.caseId === body.targetId)?.party === 'HOLDER' ? 'HOLDER' : 'PAYER';
    let record: AppealRecord = newAppeal({ accountId: actor.accountId, kind: body.kind, targetId: body.targetId, body: normalized, nowMs, ...(body.kind === 'RECLAIM' ? { id: reclaimAppealId(body.targetId) } : {}) });
    const submittedAt = new Date(nowMs).toISOString();
    let linked: AppealTargetResult | { result: string; caseId?: string; assigneeId?: string } | undefined;

    if (body.kind === 'FRAUD_CASE') {
      if (!this.d.fraudCases) throw problem('investigation-link-unavailable', 503, '조사 사건 연결을 쓸 수 없습니다');
      try {
        linked = await this.d.fraudCases.submit({ caseId: body.targetId, appealId: record.id, accountId: actor.accountId, party, submittedAt });
      } catch (e) {
        const p = e as { type?: string; status?: number };
        if (p && typeof p.status === 'number') throw e;
        throw problem('investigation-link-unavailable', 503, '조사 사건 연결을 쓸 수 없습니다');
      }
      if (linked.caseId) record = { ...record, caseId: linked.caseId };
      if (linked.result === 'INVALID' || linked.result === 'EXPIRED') record = { ...record, status: 'INVALID', decidedAtMs: nowMs };
    } else if (body.kind === 'RECLAIM') {
      // 대상이 이 사람의 표인지와 기한은 원본을 가진 ops-svc가 본다. 잇지 못한 소명은 아무도 읽지 못하므로 저장하지 않는다(ADR-0623)
      if (!UUID.test(body.targetId)) throw problem('not-found', 404, '찾을 수 없습니다');
      if (await this.d.store.get(record.id)) throw alreadySubmitted();
      const t = await this.d.targets?.submit({ appealId: record.id, kind: body.kind, targetId: body.targetId, accountId: actor.accountId, submittedAt });
      if (!t || t.result === 'UNAVAILABLE') throw problem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다');
      if (t.result === 'INVALID' || t.result === 'EXPIRED') record = { ...record, status: 'INVALID', decidedAtMs: nowMs };
    } else if (body.kind === 'RESTRICTION' && this.d.targets) {
      // R-T32 ⑥: 사유 FRAUD 예매 제한 소명은 ops 내부 제한 ID 경로로 그 제한의 사건에 잇는다.
      // 404·409·503은 삼키지 않고 팬 화면에 그대로 전한다(F-04-15의 FRAUD_CASE와 같은 꼴)
      try {
        const t = await this.d.targets.submit({ appealId: record.id, kind: body.kind, targetId: body.targetId, accountId: actor.accountId, submittedAt });
        if (t.result !== 'UNAVAILABLE') linked = t;
      } catch (e) {
        const p = e as { type?: string; status?: number };
        if (p && typeof p.status === 'number') throw e;
        throw problem('investigation-link-unavailable', 503, '조사 사건 연결을 쓸 수 없습니다');
      }
      if (linked?.caseId) record = { ...record, caseId: linked.caseId };
      if (linked?.result === 'INVALID' || linked?.result === 'EXPIRED') record = { ...record, status: 'INVALID', decidedAtMs: nowMs };
    }

    await this.#requestCase(record, body.kind, linked);
    return { record, result: appealResponse(record) };
  }

  /** CS 처리함 APPEAL 건을 만든다(R-T32 ④). 양도 회수의 건은 ops-svc가 소명을 받을 때 연다. 건 생산 실패는 소명 접수를 막지 않는다(로그만 남긴다) */
  async #requestCase(record: AppealRecord, kind: AppealKind, linked: { result: string; caseId?: string; assigneeId?: string } | undefined): Promise<void> {
    if (!this.d.caseRequests || !linked || !linkedOk(linked.result)) return;
    try {
      await this.d.caseRequests.request({
        eventKey: record.id,
        kind: 'APPEAL',
        sourceId: record.id,
        category: kind,
        createdAtMs: record.submittedAtMs,
        // FRAUD_CASE 건은 그 사건의 조사관에게만 보인다(assignee). 계약의 Kafka 본문에 칸이 없어 내부 HTTP로만 싣는다
        ...(kind === 'FRAUD_CASE' && linked.assigneeId ? { assignee: linked.assigneeId } : {}),
      });
    } catch (e) {
      this.d.log?.({ event: 'support-case-request-failed', kind, err: e instanceof Error ? e.name : 'unknown' }, 'CS 처리함 소명 건을 만들지 못했다(소명 접수는 유지)');
    }
  }

  async list(actor: { accountId: string }, q: { cursor?: string; limit: number }): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
    const page = await this.d.store.listByAccount(actor.accountId, q);
    return { items: page.items.map((a) => appealResponse(a)), nextCursor: page.nextCursor };
  }

  async get(actor: { accountId: string }, appealId: string): Promise<Record<string, unknown>> {
    const a = await this.d.store.get(appealId);
    if (!a || a.accountId !== actor.accountId) throw problem('not-found', 404, '소명을 찾을 수 없습니다');
    return appealResponse(a);
  }

  async fraudViews(actor: { accountId: string }): Promise<{ items: Record<string, unknown>[]; nextCursor: null }> {
    const nowMs = this.d.now();
    const all = await this.d.views.list(actor.accountId);
    const items = all
      .filter((v) => v.caseStatus !== 'CLEARED')
      .filter((v) => v.state === 'OPEN' || v.state === 'SUBMITTED' || nowMs - v.updatedAtMs <= 30 * 24 * 60 * 60 * 1000)
      .map((v) => fraudAppealViewResponse(v));
    return { items, nextCursor: null };
  }

  /** 소명 화면을 연 것을 남긴다. 전달됐다는 기록이 된다(ADR-0558). 내 요청이 아니면 404 */
  async confirmFraudViewed(actor: { accountId: string }, caseId: string): Promise<void> {
    const mine = (await this.d.views.list(actor.accountId)).some((v) => v.caseId === caseId && v.caseStatus !== 'CLEARED');
    if (!mine) throw problem('not-found', 404, '소명 요청을 찾을 수 없습니다');
    if (!this.#notices) throw problem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다');
    await this.#notices.viewed(actor.accountId, caseId);
  }

  /** 알림 모듈은 늦게 붙인다(support가 notify를 의존하지 않게) */
  attachFraudNotices(notices: FraudAppealNoticePort): void {
    this.#notices = notices;
  }
}

/** gRPC 처리기와 시험이 같은 정규화를 쓰게 한다. */
export async function applyFraudAppealView(views: FraudAppealViews, request: Record<string, any>, nowMs: number, notices?: FraudAppealNoticePort): Promise<FraudAppealViewRecord & { delivery?: FraudRequestDeliveryView }> {
  const normalized = normalizeFraudAppealView(request, nowMs);
  // 알림을 먼저 적는다. 여기서 멈추면 ops-svc가 같은 판을 다시 보내 Redis만 채우고 알림은 두 번 적히지 않는다(notify §4.5 E13)
  const delivery = await notices?.apply(normalized);
  await views.set({ ...normalized, updatedAtMs: normalized.updatedAtMs ?? nowMs });
  return delivery ? { ...normalized, delivery } : normalized;
}
