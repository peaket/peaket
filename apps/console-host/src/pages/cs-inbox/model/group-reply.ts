// SCR-045 몰린 문의 묶어 답하기의 화면 모델(d5 §7.6, openapi createOpsInquiryGroupReply, ADR-0709).
import type { InquiryGroupReplyResultResultsItem, ListOpsUnansweredInquiriesCategory } from '@peaket/api-client/model';
import { failureOf } from '@/shared/api/ops-read';
import { categoryText } from './case-text';

/** 묶어 답할 수 있는 유형. 분쟁·미성년자 계약 취소·자동화된 결정처럼 한 사람씩 답해야 하는 유형은 뺀다 */
const CATEGORIES: readonly ListOpsUnansweredInquiriesCategory[] = ['BOOKING_PAYMENT', 'CANCEL_REFUND', 'TRANSFER', 'ENTRY', 'ACCOUNT', 'MERCH', 'OTHER'];
export const CATEGORY_CHOICES = CATEGORIES.map((value) => ({ value, label: categoryText({ kind: 'INQUIRY', category: value }) }));

/** 답변의 앞뒤 인사만 있는 틀. 가운데 답은 담당자가 적는다 */
export const REPLY_FRAME = '안녕하세요. 피켓 고객센터입니다.\n\n\n\n더 궁금한 점은 이 문의에 이어서 남겨 주세요.';
export const isOnlyFrame = (body: string): boolean => body.replace(/\s/g, '') === REPLY_FRAME.replace(/\s/g, '');

export interface GroupReplySummary {
  sent: number;
  /** 이미 답했거나 닫혔거나 묶어 답할 수 없어 보내지 않은 건 */
  skipped: number;
  failed: number;
}

export function summaryOf(results: readonly InquiryGroupReplyResultResultsItem[]): GroupReplySummary {
  const sent = results.filter((r) => r.result === 'SENT').length;
  const failed = results.filter((r) => r.result === 'FAILED').length;
  return { sent, failed, skipped: results.length - sent - failed };
}

export function summaryText({ sent, skipped, failed }: GroupReplySummary): string {
  return [
    `${sent}건에 답변을 보냈습니다.`,
    ...(skipped > 0 ? [`${skipped}건은 이미 답했거나 닫힌 문의라 보내지 않았습니다.`] : []),
    ...(failed > 0 ? [`${failed}건은 보내지 못했습니다. 다시 보내면 못 보낸 건에만 갑니다.`] : []),
  ].join(' ');
}

export function groupReplyProblem(e: unknown): string {
  const { status } = failureOf(e);
  if (status === 403) return '묶어 답하기는 CS 담당자가 보냅니다';
  if (status === 400) return '답변은 1~2,000자로 적고 50건까지 골라 주세요';
  return '답을 받지 못했습니다. 그대로 다시 보내도 이미 받은 분께는 또 가지 않습니다';
}
