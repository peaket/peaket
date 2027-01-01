// SCR-031 '모든 기록' 탭: 감사 원장의 한 줄을 사람이 읽는 글로 바꾸고, 고른 날짜를 서버가 받는 기간으로 바꾼다(ADR-0679).
import { roleLabel } from '@/entities/command';
import type { OpsAuditRecordPageItemsItem } from '@peaket/api-client/model';
import { RECORD_LABELS } from './audit';

export const CATEGORIES = [
  { key: 'COMMAND', label: '운영 명령' },
  { key: 'APPROVAL', label: '승인·취소·지급' },
  { key: 'ACCOUNT', label: '관리 계정' },
  { key: 'ACCESS', label: '열람·내려받기' },
  { key: 'LEGAL', label: '법정 조치·보존' },
  { key: 'INVESTIGATION', label: '부정 거래 조사' },
  { key: 'CONTENT', label: '공지·알림·상담' },
  { key: 'INTEGRITY', label: '원장 확인·추첨 공개' },
  { key: 'OTHER', label: '그 밖' },
] as const;
export type LedgerCategory = (typeof CATEGORIES)[number]['key'];

/** 명령 밖 기록의 이름. 명령의 기록은 RECORD_LABELS가 안다 */
const LEDGER_LABELS: Record<string, string> = {
  POST_REVIEW_SUBMITTED: '사후 검토 제출',
  POST_REVIEW_CONFIRMED: '사후 검토 확인',
  GO_NO_GO_JUDGED: '판매 시작 전 점검 판정',
  scanner_device_command: '스캐너 기기 관리',
  APPROVAL_REQUESTED: '승인 요청',
  APPROVAL_APPROVED: '승인',
  APPROVAL_REJECTED: '반려',
  APPROVAL_WITHDRAWN: '승인 요청 거두기',
  APPROVAL_EXPIRED: '승인 기한 지남',
  APPROVAL_ESCALATED: '승인 지연 알림',
  CONTRACT_CHANGE_REQUESTED: '계약 변경 요청',
  CONTRACT_CHANGE_APPROVED: '계약 변경 승인',
  CONTRACT_CHANGE_REJECTED: '계약 변경 반려',
  CONTRACT_CHANGE_WITHDRAWN: '계약 변경 거두기',
  PAYMENT_OPS_REQUESTED: '결제 조치 요청',
  PAYMENT_OPS_APPROVED: '결제 조치 승인',
  PAYMENT_OPS_REJECTED: '결제 조치 반려',
  PAYMENT_TOOL_LOOKUP_VIEWED: '결제 내역 조회',
  SETTLEMENT_ADJUSTMENT_REQUESTED: '정산 조정 요청',
  SETTLEMENT_ADJUSTMENT_APPROVED: '정산 조정 승인',
  SETTLEMENT_ADJUSTMENT_REJECTED: '정산 조정 반려',
  EVENT_CANCELLATION_REQUESTED: '회차 취소·연기 요청',
  EVENT_CANCELLATION_APPROVED: '회차 취소·연기 승인',
  EVENT_CANCELLATION_REJECTED: '회차 취소·연기 반려',
  EVENT_CANCELLATION_FINALLY_REJECTED: '회차 취소·연기 최종 반려',
  EVENT_CANCELLATION_JUDGED: '회차 취소 사유 판정',
  EVENT_CANCELLATION_STARTED: '회차 취소 환불 시작',
  EVENT_CANCELLATION_REFUND_STATE_CHANGED: '회차 취소 환불 진행',
  PAYOUT_APPROVAL_REQUESTED: '지급 승인 요청',
  PAYOUT_APPROVAL_REJECTED: '지급 반려',
  PAYOUT_APPROVAL_EXPIRED: '지급 승인 기한 지남',
  PAYOUT_ACCOUNT_CHANGED: '정산 계좌 변경',
  SELLER_PROFILE_CHANGE_DECIDED: '판매자 정보 변경 결정',
  EVENT_OPEN_DELAYED: '오픈 미루기',
  EVENT_SCALE_CHANGED: '회차 규모 올리기',
  EVENT_EXTRA_OPEN_CHANGED: '추가 오픈 등록·취소',
  OPS_INCIDENT_DECLARED: '인시던트 선언',
  PRIORITY_GRANT_ISSUED: '우선 입장권 발급',
  PRIORITY_GRANT_WITHDRAWN: '우선 입장권 회수',
  ADMIN_ACCOUNT_INVITED: '관리 계정 초대',
  ADMIN_ACCOUNT_REINVITED: '관리 계정 다시 초대',
  ADMIN_ACCOUNT_ROLE_CHANGED: '역할 변경',
  ADMIN_ACCOUNT_DESIGNATED: '담당 지정',
  ADMIN_ACCOUNT_DESIGNATION_REVOKED: '담당 지정 거두기',
  ADMIN_ACCOUNT_REMOVED: '관리 계정 삭제',
  ADMIN_ACCOUNT_SESSIONS_TERMINATED: '강제 로그아웃',
  ADMIN_ACCOUNT_IDEMPOTENT: '관리 계정 요청 처리',
  ADMIN_DATA_ACCESS: '화면 열람',
  ADMIN_DATA_ACCESS_RECORDED: '개인정보 열람·내려받기',
  ADMIN_DATA_ACCESS_PURGED: '접속기록 보존 끝 파기',
  RESTRICTION_APPEAL_VIEWED: '예매 제한 소명 열람',
  RECLAIM_APPEAL_VIEWED: '표 회수 소명 열람',
  ANALYSIS_QUESTION_ASKED: '분석 도우미에 질문',
  ANALYSIS_ANSWER_EXPORTED: '분석 도우미의 답 내려받기',
  ANALYSIS_REVIEW_OPENED: '분석 도우미의 답 확인하려고 열람',
  ANALYSIS_EXPECTED_ANSWER_SET: '분석 도우미 확인용 정답 적기',
  ANALYSIS_VERDICT_SET: '분석 도우미의 답 확인 결과',
  ANALYSIS_SQL_STOPPED: '틀린 답이 많아 분석 도우미의 계산 쓰기 멈춤',
  ANALYSIS_SETTINGS_CHANGED: '분석 도우미 설정 바꾸기',
  DATA_REQUEST_CREATED: '자료 요청 등록',
  DATA_REQUEST_VIEWED: '자료 요청 열람',
  DATA_REQUEST_APPROVED: '자료 제공 승인',
  DATA_REQUEST_REJECTED: '자료 제공 반려',
  DATA_REQUEST_EXPIRED: '자료 요청 기한 지남',
  DATA_REQUEST_EXTRACTION_REQUESTED: '자료 추출 요청',
  DATA_REQUEST_EXTRACTED: '자료 추출',
  NOTICE_CREATED: '신고 통보 등록',
  NOTICE_VIEWED: '신고 통보 열람',
  NOTICE_WITHDRAWN: '신고 통보 거두기',
  TAKEDOWN_REPORT_CREATED: '삭제 신고 등록',
  SECURITY_INCIDENT_CREATED: '보안 사고 등록',
  SECURITY_INCIDENT_VIEWED: '보안 사고 열람',
  SECURITY_INCIDENT_FILING_RECORDED: '보안 사고 신고 기록',
  SECURITY_INCIDENT_CLOSED: '보안 사고 종료',
  RETENTION_HOLD_SET: '보전 표시',
  RETENTION_HOLD_RELEASE_REQUESTED: '보전 풀기 요청',
  RETENTION_HOLD_RELEASE_CONFIRMED: '보전 풀기 확인',
  RETENTION_HOLD_PURGED: '보전 기록 파기',
  REQUEST_SUBJECT_ERASED: '요청 대상자 정보 파기',
  SUBMISSION_FILE_PURGED: '제출 파일 파기',
  AGENCY_ORIGINAL_PURGED: '기관 원본 파기',
  PROVISION_LEDGER_PURGED: '제공 대장 파기',
  FRAUD_ACTION_APPROVED: '부정 예매 조치 승인',
  FRAUD_ACTION_REJECTED: '부정 예매 조치 반려',
  FRAUD_ACTION_WITHDRAWN: '부정 예매 조치 거두기',
  FRAUD_ACTION_EXPIRED: '부정 예매 조치 기한 지남',
  EVIDENCE_CREATED: '증거 묶음 만들기',
  EVIDENCE_VIEWED: '증거 묶음 열람',
  EVIDENCE_SEALED: '증거 묶음 봉인',
  EVIDENCE_EXPORTED: '증거 묶음 내보내기',
  EVIDENCE_HOLD_CHANGED: '증거 보전 변경',
  EVIDENCE_HOLD_END_REQUESTED: '증거 보전 끝내기 요청',
  EVIDENCE_HOLD_ENDED: '증거 보전 끝',
  NOTICE_TEMPLATE_CREATED: '공지 문구 등록',
  NOTICE_TEMPLATE_UPDATED: '공지 문구 수정',
  NOTICE_TEMPLATE_APPROVED: '공지 문구 승인',
  NOTIFICATION_TEMPLATE_REGISTERED: '알림톡 문구 등록',
  NOTIFICATION_TEMPLATE_REVIEWED: '알림톡 문구 검토',
  NOTIFICATION_RESEND_REQUESTED: '알림 다시 보내기',
  HOME_LAYOUT_PUBLISHED: '홈 구성 게시',
  PARTNER_NOTICE_SENT: '파트너 공지 발송',
  CS_CASE_UPDATED: '상담 건 처리',
  CS_CASE_REPLIED: '상담 답변',
  CS_INQUIRY_HOLD_SET: '상담 보존',
  DECISION_RECORD_CREATED: '결정 기록',
  DECISION_RECORD_UPDATED: '결정 기록 수정',
  AUDIT_CHECKPOINT_CREATED: '원장 확인 지점',
  AUDIT_BUNDLE_EXPORTED: '검증 묶음 내보내기',
  AUDIT_CHAIN_MISMATCH: '원장 어긋남 발견',
  SHUFFLE_COMMIT_DISCLOSED: '순번 추첨 약속 공개',
};

const categoryLabel = (category: string): string => CATEGORIES.find((c) => c.key === category)?.label ?? '그 밖';

export interface LedgerRow {
  seq: number;
  recordedAt: string;
  label: string;
  categoryLabel: string;
  recordId: string;
  /** 시스템이 남긴 기록이면 null */
  actorId: string | null;
  roleLabel: string;
  reason: string;
}

/** 이름을 모르는 새 기록은 안쪽 이름 대신 종류로 적는다 */
export const ledgerRowsOf = (items: readonly OpsAuditRecordPageItemsItem[]): LedgerRow[] =>
  items.map((r) => ({
    seq: r.seq,
    recordedAt: r.recordedAt,
    label: LEDGER_LABELS[r.recordType] ?? RECORD_LABELS[r.recordType] ?? `${categoryLabel(r.category)} 기록`,
    categoryLabel: categoryLabel(r.category),
    recordId: r.recordId,
    actorId: r.actorId,
    roleLabel: r.actorId === null ? '시스템' : roleLabel(r.actorRole ?? ''),
    reason: r.reason ?? '',
  }));

export interface LedgerFilter {
  /** 한국 날짜 YYYY-MM-DD. 끝 날짜도 넣어 센다 */
  fromDate: string;
  toDate: string;
  category: LedgerCategory | 'ALL';
  actorKind: 'PERSON' | 'SYSTEM' | 'ALL';
  /** 이 사람의 기록만 */
  actorId: string | null;
}

const DAY_MS = 24 * 60 * 60_000;
/** 서버가 한 번에 주는 기간(openapi listOpsAuditRecords) */
const MAX_DAYS = 31;
const KST_OFFSET_MS = 9 * 60 * 60_000;
const kstDayOf = (ms: number): string => new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
const startMsOf = (date: string): number => Date.parse(`${date}T00:00:00+09:00`);

/** 처음은 오늘까지 이레 */
export const initialLedgerFilter = (nowMs: number): LedgerFilter => ({ fromDate: kstDayOf(nowMs - 6 * DAY_MS), toDate: kstDayOf(nowMs), category: 'ALL', actorKind: 'ALL', actorId: null });

/** 이 기간으로 물을 수 없는 까닭. 물을 수 있으면 null */
export function periodProblemOf({ fromDate, toDate }: Pick<LedgerFilter, 'fromDate' | 'toDate'>): string | null {
  const days = (startMsOf(toDate) - startMsOf(fromDate)) / DAY_MS + 1;
  if (Number.isNaN(days)) return '시작 날짜와 끝 날짜를 모두 골라 주세요';
  if (days < 1) return '끝 날짜가 시작 날짜보다 앞입니다';
  return days > MAX_DAYS ? `한 번에 ${MAX_DAYS}일까지 볼 수 있습니다. 기간을 나눠 주세요` : null;
}

const isoOf = (ms: number): string => (Number.isNaN(ms) ? '' : new Date(ms).toISOString());

/** 서버에 보내는 조건. 날짜를 비웠으면 기간이 빈 글이다. 그때는 periodProblemOf가 묻는 것을 막는다 */
export const ledgerConditionsOf = (f: LedgerFilter) => ({
  from: isoOf(startMsOf(f.fromDate)),
  to: isoOf(startMsOf(f.toDate) + DAY_MS),
  ...(f.category === 'ALL' ? {} : { category: f.category }),
  ...(f.actorKind === 'ALL' ? {} : { actorKind: f.actorKind }),
  ...(f.actorId === null ? {} : { actorId: f.actorId }),
});
