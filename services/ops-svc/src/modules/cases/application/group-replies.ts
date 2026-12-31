// 몰린 문의 묶어 답하기(FR-057, FR-069, ADR-0709). 같은 회차나 같은 유형의 답 없는 문의를 찾아 한 글로 답한다.
// 건마다 CaseReplies가 기록·알림·감사를 따로 남긴다. 받는 사람은 다른 사람에게도 갔는지 알 수 없다.
// 멱등 키는 묶음의 키와 건 ID로 만든다. 같은 요청을 다시 보내면 이미 보낸 건은 처음 결과를 주고 실패한 건만 새로 나간다.
import { ProblemError } from '@peaket/platform';
import { canGroupReply, type CsActor, type CsCaseStore, type GroupReplyCategory } from '../domain/cs-case.js';
import { maskAccountNumbers } from '../domain/inquiry-masking.js';
import type { UnansweredInquiriesPort } from '../domain/support-case.js';
import { assertReplyBody, InquiryAlreadyAnswered, type CaseReplies } from './case-replies.js';
import type { CsCases } from './cs-cases.js';

/** 한 번에 보여 주고 답하는 건수의 상한 [가정]. 틀린 글이 나가도 이만큼이고, 한 요청 안에 끝난다 */
export const GROUP_REPLY_MAX = 50;
/** 함께 보내는 건수 [가정]. 문의 서비스와 감사 기록에 한꺼번에 몰리지 않게 한다 */
const SEND_TOGETHER = 5;

export type GroupReplyOutcome = 'SENT' | 'ALREADY_ANSWERED' | 'CLOSED' | 'NOT_ALLOWED' | 'FAILED';

export interface GroupReplyCandidate {
  readonly caseId: string;
  readonly number: string;
  readonly category: string;
  readonly title: string;
  readonly createdAt: string;
  readonly isFollowUp: boolean;
}

export interface GroupRepliesDeps {
  readonly cases: Pick<CsCases, 'visible'>;
  readonly store: Pick<CsCaseStore, 'openByTargets'>;
  readonly replies: Pick<CaseReplies, 'reply'>;
  /** core 문의 연결. 없으면 두 경로 모두 503이다 */
  readonly inquiries?: UnansweredInquiriesPort;
}

const unavailable = (): ProblemError => new ProblemError({ type: 'support-unavailable', status: 503, title: '문의 연결을 사용할 수 없습니다' });

/** 답하지 못한 까닭 → 그 건의 결과. 모르는 실패는 다시 보낼 수 있게 FAILED로 둔다 */
function outcomeOf(error: unknown): GroupReplyOutcome {
  if (error instanceof InquiryAlreadyAnswered) return 'ALREADY_ANSWERED';
  if (!(error instanceof ProblemError)) return 'FAILED';
  if (error.slug === 'inquiry-closed' || error.slug === 'case-already-resolved') return 'CLOSED';
  return error.slug === 'not-found' ? 'NOT_ALLOWED' : 'FAILED';
}

export class GroupReplies {
  constructor(private readonly d: GroupRepliesDeps) {}

  /** 답을 기다리는 문의를 오래된 차례로 준다. 아직 처리함에 들어오지 않은 문의는 빠진다 */
  async candidates(q: { category?: GroupReplyCategory; eventId?: string }): Promise<{ items: GroupReplyCandidate[]; hasMore: boolean }> {
    if (!this.d.inquiries) throw unavailable();
    const { items, hasMore } = await this.d.inquiries.unanswered({ ...q, limit: GROUP_REPLY_MAX }).catch(() => {
      throw unavailable();
    });
    const open = await this.d.store.openByTargets('INQUIRY', items.map((i) => i.inquiryId));
    const caseOf = new Map(open.filter(canGroupReply).map((c) => [c.targetRef, c.caseId]));
    return {
      items: items.flatMap(({ inquiryId, number, category, title, createdAtMs, isFollowUp }) => {
        const caseId = caseOf.get(inquiryId);
        return caseId ? [{ caseId, number, category, title: maskAccountNumbers(title), createdAt: new Date(createdAtMs).toISOString(), isFollowUp }] : [];
      }),
      hasMore,
    };
  }

  async send(actor: CsActor, groupKey: string, caseIds: readonly string[], body: string): Promise<{ caseId: string; result: GroupReplyOutcome }[]> {
    if (!this.d.inquiries) throw unavailable();
    assertReplyBody(body);
    const results: { caseId: string; result: GroupReplyOutcome }[] = [];
    for (let i = 0; i < caseIds.length; i += SEND_TOGETHER) {
      const together = caseIds.slice(i, i + SEND_TOGETHER);
      results.push(...(await Promise.all(together.map(async (caseId) => ({ caseId, result: await this.#sendOne(actor, groupKey, caseId, body) })))));
    }
    return results;
  }

  async #sendOne(actor: CsActor, groupKey: string, caseId: string, body: string): Promise<GroupReplyOutcome> {
    try {
      if (!canGroupReply(await this.d.cases.visible(actor, caseId))) return 'NOT_ALLOWED';
      await this.d.replies.reply(actor, caseId, `group:${groupKey}:${caseId}`, 'ANSWER', body, { groupKey });
      return 'SENT';
    } catch (e) {
      return outcomeOf(e);
    }
  }
}
