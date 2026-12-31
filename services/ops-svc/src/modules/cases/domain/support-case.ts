// ops-svc CS 문의 연결 포트(F-06-5). core.proto SupportCaseService.AddInquiryReply·GetInquiryRecord가 주는 기록의 모양.
// ops-svc는 권한·본문 길이·감사를 맡고, 문의 기록(AGENT)·문의 상태·팬 알림은 core-svc support 모듈이 맡는다.
// 담당자 이름·계정 ID는 응답·감사에 싣지 않는다. acted_by는 core 호출에만 싣는다.
export type SupportCaseMessageAuthor = 'FAN' | 'AGENT' | 'SYSTEM';
export type SupportCaseMessageKind = 'MESSAGE' | 'PROGRESS' | 'ANSWER';
export type InquiryReplyKind = 'ANSWER' | 'PROGRESS';

/** core가 돌려준 문의 기록 한 줄(openapi InquiryMessage의 원천) */
export interface SupportCaseMessage {
  readonly messageId: string;
  readonly authorKind: SupportCaseMessageAuthor;
  readonly kind: SupportCaseMessageKind;
  readonly body: string;
  readonly createdAtMs: number;
}

/** AddInquiryReply의 업무 결과 */
export interface SupportCaseReplyAnswer {
  readonly result: 'RECORDED' | 'INQUIRY_CLOSED' | 'INQUIRY_ANSWERED';
  readonly status: string;
  readonly message?: SupportCaseMessage;
}

/** core SupportCaseService.AddInquiryReply 포트. requestId는 멱등 키다(같은 키에 다른 내용이면 ALREADY_EXISTS) */
export interface SupportCaseReplyPort {
  reply(i: {
    readonly requestId: string;
    readonly inquiryId: string;
    readonly kind: InquiryReplyKind;
    readonly body: string;
    readonly actedBy: string;
    /** true면 아직 답하지 않은 문의에만 남긴다(ADR-0709) */
    readonly onlyIfUnanswered?: boolean;
  }): Promise<SupportCaseReplyAnswer>;
}

/** 답을 기다리는 문의 한 건. 문의한 계정은 받지 않는다 */
export interface UnansweredInquiry {
  readonly inquiryId: string;
  readonly number: string;
  readonly category: string;
  readonly title: string;
  readonly createdAtMs: number;
  /** 한 번 답한 뒤 팬이 다시 물었다 */
  readonly isFollowUp: boolean;
}

/** core SupportCaseService.ListUnansweredInquiries 포트. 오래된 차례다. 실패는 SupportCaseCallError다 */
export interface UnansweredInquiriesPort {
  unanswered(q: { readonly category?: string; readonly eventId?: string; readonly limit: number }): Promise<{ readonly items: readonly UnansweredInquiry[]; readonly hasMore: boolean }>;
}

/**
 * core 기록 줄을 계약 열거(openapi InquiryMessage)로 옮기지 못한 까닭. 줄 내용은 싣지 않는다.
 * 그런 줄은 원천의 계약 위반이라 내보내지 않는다(F-06-5 시험 이의 2 감독 결정 ①). 기본값으로 바꾸면 팬 글이 담당자 글로 보인다
 */
export type InquiryRecordRowProblem = 'message-id-missing' | 'author-kind-unknown' | 'kind-unknown' | 'created-at-missing';

/** GetInquiryRecord가 돌려준 문의 기록(시간 순, core가 준 차례 그대로) */
export interface SupportInquiryRecord {
  readonly inquiryId: string;
  /** 계약 열거로 옮긴 줄만 */
  readonly messages: readonly SupportCaseMessage[];
  /** 뺀 줄마다 까닭 하나 */
  readonly dropped: readonly InquiryRecordRowProblem[];
  readonly retentionHold: InquiryRetentionHold | null;
  /** 보관 기간이 끝나는 시각. 닫힌 문의만 있다 */
  readonly purgeAtMs: number | null;
}

/** 보관 기간이 지나도 문의를 지우지 않는 까닭(core.proto InquiryRetentionHold, ADR-0551) */
export const INQUIRY_RETENTION_HOLDS = ['DISPUTE', 'INVESTIGATION'] as const;
export type InquiryRetentionHold = (typeof INQUIRY_RETENTION_HOLDS)[number];

/** core SupportCaseService의 CloseInquiry와 SetInquiryRetentionHold. 실패는 SupportCaseCallError다 */
export interface SupportInquiryLifecyclePort {
  closeInquiry(i: { readonly requestId: string; readonly inquiryId: string; readonly actedBy: string; readonly generalConfirmed: boolean }): Promise<void>;
  setRetentionHold(i: { readonly inquiryId: string; readonly hold: InquiryRetentionHold | null; readonly actedBy: string }): Promise<{ readonly hold: InquiryRetentionHold | null; readonly purgeAtMs: number | null }>;
}

/** core SupportCaseService.GetInquiryRecord 포트(SCR-045 문의 기록). actedBy는 core 호출에만 싣는다. 실패는 SupportCaseCallError다 */
export interface SupportInquiryRecordPort {
  record(i: { readonly inquiryId: string; readonly actedBy: string }): Promise<SupportInquiryRecord>;
}

/** 받는 쪽 호출의 실패. code는 gRPC 상태 이름(UNAVAILABLE 등)이고, 주소 설정이 없으면 NOT_CONFIGURED다 */
export class SupportCaseCallError extends Error {
  constructor(readonly code: string) {
    super(`core 문의 연결 실패: ${code}`);
    this.name = 'SupportCaseCallError';
  }
}
