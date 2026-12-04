// SCR-045 문의 건 상세의 문의 기록 화면 모델(F-06-5 K4, d5 §7.6 '[우·문의] 문의 기록(시간 순)').
// 원천은 getOpsCase 응답의 messages 칸(openapi CsCaseDetail.messages·InquiryMessage)이다. 새 호출은 없다.
// 칸이 없으면 서버가 core 기록을 읽지 못한 것(못 읽음)이고, 빈 배열은 기록이 없는 것이다.
// 작성자는 계약의 authorDisplay를 그대로 쓴다(담당자 이름·계정 ID는 서버가 싣지 않는다). 본문의 계좌번호 꼴은 서버가 이미 가렸다.
import { kstText } from './live';

/** 문의가 이어진 건(문의와 문의로 접수한 분쟁 접수·미성년자 계약 취소, d5 §7.6 '문의 답변' 상태 행) */
const INQUIRY_LINKED_KINDS: ReadonlySet<string> = new Set(['INQUIRY', 'DISPUTE', 'MINOR_CONTRACT_CANCEL']);

/** openapi InquiryMessage.kind: MESSAGE 문의·추가 문의, PROGRESS 진행 경과, ANSWER 답변 */
const KIND_LABEL: Readonly<Record<string, string>> = { MESSAGE: '문의', PROGRESS: '진행 경과', ANSWER: '답변' };

export interface InquiryRecordLine {
  readonly id: string;
  readonly author: string;
  readonly kindLabel: string;
  readonly body: string;
  /** KST 시각 글(이 화면의 kstText) */
  readonly at: string;
}

export type InquiryRecord = { state: 'none' } | { state: 'unavailable' } | { state: 'ready'; messages: readonly InquiryRecordLine[] };

/** 기록 한 줄. 객체가 아니거나 messageId가 없거나 본문이 글자가 아니면 버린다 */
function lineOf(raw: unknown): InquiryRecordLine | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.messageId !== 'string' || v.messageId === '' || typeof v.body !== 'string') return null;
  return {
    id: v.messageId,
    author: typeof v.authorDisplay === 'string' && v.authorDisplay !== '' ? v.authorDisplay : '—',
    kindLabel: (typeof v.kind === 'string' ? KIND_LABEL[v.kind] : undefined) ?? '기록',
    body: v.body,
    at: kstText(typeof v.createdAt === 'string' ? v.createdAt : null),
  };
}

/** raw: getOpsCase 응답 본문, kind: 그 건의 종류 */
export function inquiryRecordOf(raw: unknown, kind: string): InquiryRecord {
  if (!INQUIRY_LINKED_KINDS.has(kind)) return { state: 'none' };
  if (typeof raw !== 'object' || raw === null) return { state: 'unavailable' };
  const list = (raw as Record<string, unknown>).messages;
  if (!Array.isArray(list)) return { state: 'unavailable' };
  const messages: InquiryRecordLine[] = [];
  for (const item of list) {
    const line = lineOf(item);
    if (line) messages.push(line);
  }
  return { state: 'ready', messages };
}
