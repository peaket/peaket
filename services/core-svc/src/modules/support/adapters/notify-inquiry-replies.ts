// support 답변·진행 경과를 notify 모듈의 알림 입구로 넘긴다(docs/features/notify.md §4.14).
// 접수 번호와 문의 상세 링크만 싣고 제목·본문 원문·계정 표시는 싣지 않는다.
import type { NotificationIntake } from '../../notify/index.js';
import type { InquiryReplyNotice, InquiryReplyNotifier } from '../domain/ports.js';

export class IntakeInquiryReplyNotifier implements InquiryReplyNotifier {
  constructor(private readonly intake: Pick<NotificationIntake, 'inquiryReplied'>) {}

  async notify(i: InquiryReplyNotice): Promise<void> {
    await this.intake.inquiryReplied(i);
  }
}
