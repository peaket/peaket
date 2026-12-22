// SCR-045 문의 답변·진행 경과의 화면 모델(d5 §7.6 '문의 답변', openapi createOpsCaseReply, FR-069).
// 답변은 CS 담당자(cs_agent)만 한다(docs/planning/03 §3 '고객 문의' 행). 휴대폰은 보기만 한다(d5 §3.9).
// 글자 수는 서버(ops-svc case-replies.ts)와 같이 눈에 보이는 글자(grapheme)로 센다. 서버가 같은 규칙을 다시 본다.

export type InquiryReplyKind = 'ANSWER' | 'PROGRESS';
export const REPLY_MAX = 2_000;

/** 문의가 이어진 건(서버 INQUIRY_LINKED_KINDS와 같다) */
const LINKED: ReadonlySet<string> = new Set(['INQUIRY', 'DISPUTE', 'MINOR_CONTRACT_CANCEL']);

export function replyLength(body: string): number {
  let n = 0;
  for (const _ of new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(body.trim())) n += 1;
  return n;
}

export type ReplyAvailability = { state: 'none' } | { state: 'blocked'; reason: string } | { state: 'open' };

/** 답변 칸을 그릴지. 문의가 이어진 건이 아니면 자리도 두지 않고, 막히면 까닭을 보인다 */
export function replyAvailability(i: { kind: string; status: string; role: string; phone: boolean }): ReplyAvailability {
  if (!LINKED.has(i.kind)) return { state: 'none' };
  if (i.status === 'RESOLVED') return { state: 'blocked', reason: '해결로 닫은 건에는 답변을 더 보낼 수 없습니다.' };
  if (i.role !== 'cs_agent') return { state: 'blocked', reason: '답변과 진행 경과는 CS 담당자(cs_agent)가 보냅니다.' };
  if (i.phone) return { state: 'blocked', reason: '답변은 태블릿이나 데스크톱에서 보냅니다.' };
  return { state: 'open' };
}

export function replyIssue(body: string): string | null {
  const n = replyLength(body);
  if (n < 1) return '팬에게 보낼 글을 적어 주세요';
  return n > REPLY_MAX ? '2,000자까지 보낼 수 있습니다' : null;
}

/** 실패 → 우리 글과, 건을 다시 읽어야 하는지(서버 원문은 싣지 않는다) */
export function replyProblem(e: unknown): { text: string; reload: boolean } {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  const status = typeof p.status === 'number' ? p.status : 0;
  const type = typeof p.type === 'string' ? (p.type.split('/').pop() ?? '') : '';
  if (status === 403) return { text: '답변과 진행 경과는 CS 담당자(cs_agent)가 보냅니다', reload: false };
  if (status === 404) return { text: '이 문의를 찾을 수 없습니다. 목록에서 다시 골라 주세요', reload: true };
  if (status === 409 && type === 'inquiry-closed') return { text: '팬이나 시스템이 이미 닫은 문의라 답변을 보내지 못했습니다', reload: true };
  if (status === 409 && type === 'case-already-resolved') return { text: '이미 해결로 닫은 건이라 답변을 보내지 못했습니다', reload: true };
  if (status === 409) return { text: '지금 상태에서는 답변을 보낼 수 없습니다. 건을 다시 불러옵니다', reload: true };
  if (status === 422 || status === 400) return { text: '답변은 1~2,000자로 적어 주세요', reload: false };
  if (status === 503) return { text: '문의 서비스에 닿지 못해 보내지 못했습니다. 쓰던 글은 그대로 있으니 잠시 뒤 다시 보내 주세요', reload: false };
  return { text: '보내지 못했습니다. 쓰던 글은 그대로 있으니 잠시 뒤 다시 보내 주세요', reload: false };
}
