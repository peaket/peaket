// 문의 보전 표시(openapi putOpsCaseInquiryHold, ADR-0551): 분쟁이나 수사가 끝날 때까지 보관 기간이 지나도 문의를 지우지 않게 한다.
// CS 담당자가 문의가 이어진 건에서만 한다. 해결한 건도 받는다(닫은 뒤 몇 해가 지나 소송이나 수사가 시작될 수 있다).
// core가 표시를 가진다. 성공한 뒤 감사(CS_INQUIRY_HOLD_SET)에 누가 무엇으로 바꿨는지 남긴다. 표시를 풀면 다음 정비 때 지워질 수 있다.
import { ProblemError } from '@peaket/platform';
import type { AuditChain, AuditRecord } from '../../audit/index.js';
import type { CsActor, CsCaseStore } from '../domain/cs-case.js';
import { isInquiryCase } from '../domain/merch-return.js';
import { SupportCaseCallError, type InquiryRetentionHold, type SupportInquiryLifecyclePort } from '../domain/support-case.js';
import { isCsRole, parseIfMatch, type CsCases } from './cs-cases.js';

const problem = (type: string, status: number, title: string): ProblemError => new ProblemError({ type, status, title });

const stale = () => problem('precondition-failed', 412, '다른 곳에서 이 건을 먼저 고쳤습니다');

export interface InquiryHoldDeps {
  readonly cases: Pick<CsCases, 'visible'>;
  readonly store: Pick<CsCaseStore, 'update'>;
  /** 없으면 503 support-unavailable이다 */
  readonly inquiries?: SupportInquiryLifecyclePort;
  readonly audit: Pick<AuditChain, 'append'>;
  readonly clock: { now(): number };
}

export class InquiryHold {
  constructor(private readonly d: InquiryHoldDeps) {}

  async set(actor: CsActor, caseId: string, ifMatch: string | undefined, hold: InquiryRetentionHold | null): Promise<{ view: { hold: InquiryRetentionHold | null; purgeAt: string | null }; version: number }> {
    const c = await this.d.cases.visible(actor, caseId);
    if (!isCsRole(actor.role)) throw problem('case-update-not-allowed', 403, '보전 표시는 CS 담당자가 합니다');
    if (!isInquiryCase(c)) throw problem('case-not-inquiry', 409, '문의가 이어진 건이 아닙니다');
    const version = parseIfMatch(ifMatch);
    if (version === null) throw problem('precondition-required', 428, '고칠 판(If-Match)을 보내 주세요');
    if (version !== c.version) throw stale();
    if (!this.d.inquiries) throw problem('support-unavailable', 503, '문의 연결을 사용할 수 없습니다');
    let out: Awaited<ReturnType<SupportInquiryLifecyclePort['setRetentionHold']>>;
    try {
      out = await this.d.inquiries.setRetentionHold({ inquiryId: c.targetRef, hold, actedBy: actor.accountId });
    } catch (err) {
      if (err instanceof SupportCaseCallError && (err.code === 'NOT_FOUND' || err.code === 'INVALID_ARGUMENT')) throw problem('not-found', 404, '문의를 찾을 수 없습니다. 이미 지웠을 수 있습니다');
      if (err instanceof SupportCaseCallError) throw problem('support-unavailable', 503, '문의 연결을 사용할 수 없습니다');
      throw err;
    }
    const nowMs = this.d.clock.now();
    const audit: AuditRecord = {
      recordType: 'CS_INQUIRY_HOLD_SET',
      recordId: c.caseId,
      payload: { caseId: c.caseId, inquiryId: c.targetRef, hold, actorAdminAccountId: actor.accountId, actorRole: actor.role },
      nowMs,
    };
    // 건의 판을 올려, 이 표시를 못 본 사람의 갱신을 412로 막는다. 그 사이 판이 바뀌었어도 표시는 이미 바뀌었으니 감사는 남긴다
    const next = { ...c, version: c.version + 1, updatedAtMs: nowMs };
    if (!(await this.d.store.update(next, c.version, audit))) {
      await this.d.audit.append(audit);
      throw stale();
    }
    return { view: { hold: out.hold, purgeAt: out.purgeAtMs === null ? null : new Date(out.purgeAtMs).toISOString() }, version: next.version };
  }
}
