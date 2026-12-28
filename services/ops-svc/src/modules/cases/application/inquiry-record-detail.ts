// 문의 건 상세의 messages·inquiryRetention(보전 표시와 지우는 날, ADR-0551) 칸(F-06-5 K4, SCR-045 '[우·문의] 문의 기록(시간 순)', openapi getOpsCase·CsCaseDetail.messages·InquiryMessage).
// 문의가 이어진 세 종류(INQUIRY·DISPUTE·MINOR_CONTRACT_CANCEL)의 상세를 열 때마다 core-svc GetInquiryRecord(inquiry_id = 건의 target_ref,
// acted_by = 조회한 관리 계정)를 읽어 core가 준 차례 그대로 싣는다.
// - 본문의 계좌번호 꼴은 응답 전에 '(계좌번호 가림)'으로 바꾼다(d5 §5.30, docs/security/asvs/support.md '§7②6호'). 저장값은 그대로다.
// - 작성자 표시는 계약(InquiryMessage.authorDisplay)대로 AGENT '피켓 고객센터'·FAN '팬'·SYSTEM '피켓'이고 담당자 이름·계정 ID는 싣지 않는다.
// - core를 못 읽으면 상세는 200이고 messages 칸이 없다('못 읽음'. 빈 배열은 '기록 없음'). 경고 한 줄에 건 ID와 gRPC 상태 이름만 남긴다.
// - 계약 열거로 옮기지 못한 줄은 내보내지 않고 읽기 한 번에 경고 한 줄(건 ID·까닭)을 남긴다(시험 이의 2 감독 결정 ①).
// 로그에는 본문·팬 계정 ID·관리 계정 ID·문의 ID를 싣지 않는다(docs/security/data-classification.md '고객 문의' 행).
import type { CsActor, CsCase, CsCaseDetailReader } from '../domain/cs-case.js';
import { isInquiryCase } from '../domain/merch-return.js';
import { maskAccountNumbers } from '../domain/inquiry-masking.js';
import { SupportCaseCallError, type SupportCaseMessage, type SupportCaseMessageAuthor, type SupportInquiryRecordPort } from '../domain/support-case.js';

const AUTHOR_DISPLAY: Readonly<Record<SupportCaseMessageAuthor, string>> = {
  FAN: '팬',
  AGENT: '피켓 고객센터',
  SYSTEM: '피켓',
};

export interface InquiryRecordDetailDeps {
  readonly records: SupportInquiryRecordPort;
  readonly log?: { warn(obj: object, msg: string): void };
}

/** openapi InquiryMessage 한 줄(칸 여섯) */
const messageView = (m: SupportCaseMessage) => ({
  messageId: m.messageId,
  authorKind: m.authorKind,
  authorDisplay: AUTHOR_DISPLAY[m.authorKind],
  kind: m.kind,
  body: maskAccountNumbers(m.body),
  createdAt: new Date(m.createdAtMs).toISOString(),
});

export class InquiryRecordDetail implements CsCaseDetailReader {
  constructor(private readonly d: InquiryRecordDetailDeps) {}

  async read(c: CsCase, actor: CsActor): Promise<Record<string, unknown>> {
    if (!isInquiryCase(c)) return {};
    let record: Awaited<ReturnType<SupportInquiryRecordPort['record']>>;
    try {
      record = await this.d.records.record({ inquiryId: c.targetRef, actedBy: actor.accountId });
    } catch (e) {
      const reason = e instanceof SupportCaseCallError ? e.code : 'INTERNAL';
      this.d.log?.warn({ event: 'cs-case-inquiry-record-unavailable', caseId: c.caseId, reason }, '문의 기록을 읽지 못해 상세에 싣지 않았다');
      return {};
    }
    if (record.dropped.length > 0) {
      this.d.log?.warn({ event: 'cs-case-inquiry-record-rows-dropped', caseId: c.caseId, reason: [...new Set(record.dropped)].sort().join(',') }, '계약 열거로 나타낼 수 없는 문의 기록 줄을 뺐다');
    }
    return {
      messages: record.messages.map(messageView),
      inquiryRetention: { hold: record.retentionHold, purgeAt: record.purgeAtMs === null ? null : new Date(record.purgeAtMs).toISOString() },
    };
  }
}
