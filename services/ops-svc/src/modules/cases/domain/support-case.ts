// ops-svc CS 문의 연결 포트(F-06-5). core.proto SupportCaseService.AddInquiryReply가 주는 기록의 모양.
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
  readonly result: 'RECORDED' | 'INQUIRY_CLOSED';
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
  }): Promise<SupportCaseReplyAnswer>;
}

/** 받는 쪽 호출의 실패. code는 gRPC 상태 이름(UNAVAILABLE 등)이고, 주소 설정이 없으면 NOT_CONFIGURED다 */
export class SupportCaseCallError extends Error {
  constructor(readonly code: string) {
    super(`core 문의 연결 실패: ${code}`);
    this.name = 'SupportCaseCallError';
  }
}
