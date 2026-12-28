// SCR-045 현장 확인 건(FLAGGED, 부정 의심·판단 불가)의 대조 자료와 남용 표시로 넘기기(GAT-310, R-T56 ②⑨, ADR-0532), 예외 통과의 사후 검토 건(O-T34).
// 정본: docs/design/d5-screen-blueprint.md §7.6 '현장 확인 결과 부정 의심·판단 불가'·'예외 통과 사후 검토' 행, docs/features/transfer-refund.md §7.1, openapi CsCaseDetail.
// 서버가 준 정본 칸만 옮기고 글은 여기서 만든다. 화면은 글자 노드로만 그린다.
// node --test가 이 파일만 읽으므로 런타임 의존을 두지 않는다(CaseView는 타입만 가져온다).
import type { CaseView } from './live';

const RESULT_LABELS: Readonly<Record<string, string>> = { OPEN: '확인 전', OK: '정상 확인', SUSPECT: '부정 의심', UNDETERMINED: '판단 불가' };
const FLAG_KIND_LABELS: Readonly<Record<string, string>> = {
  DUPLICATE: '중복 입장',
  NO_EXIT: '퇴장 기록 없음',
  AFTER_CANCEL: '취소 뒤 입장',
  OUT_OF_SESSION: '세션 밖 기록',
  AFTER_CLOSE: '마감 뒤 도착',
  TIME_UNCERTAIN: '시각 불확실',
  OVERRIDE_REVIEW: '예외 통과 사후 검토',
  STALE_VERSION: '낡은 목록으로 판정',
};
const METHOD_LABELS: Readonly<Record<string, string>> = { QR: 'QR', OVERRIDE: '예외 통과', VERIFY: '확인 스캔' };
const SCAN_RESULT_LABELS: Readonly<Record<string, string>> = { PASS: '통과', REJECT: '거부', CHECK: '확인' };
const SCAN_REASON_LABELS: Readonly<Record<string, string>> = {
  INVALID_QR: '잘못된 QR',
  UNSUPPORTED_VERSION: '지원하지 않는 QR',
  UNKNOWN_TICKET: '모르는 표',
  TICKET_CANCELLED: '취소된 표',
  KEY_REVOKED: '폐기된 키',
  KEY_UNKNOWN: '모르는 키',
  BAD_SIGNATURE: '서명 틀림',
  QR_EXPIRED: '지난 QR',
  WRONG_ZONE: '다른 구역',
  ALREADY_IN: '이미 입장',
  NO_EXIT_RECORD: '퇴장 기록 없음',
  NO_ENTRY_RECORD: '입장 기록 없음',
  VERIFY_ONLY: '기록하지 않는 확인',
  OVERRIDE_CAMERA: '카메라 고장',
  OVERRIDE_PHONE_DEAD: '휴대폰 꺼짐',
  OVERRIDE_KEY_UNKNOWN: '키 확인 불가',
  OVERRIDE_BOOTH_OFFLINE: '부스 연결 끊김',
  OVERRIDE_OTHER: '그 밖',
};
const KEY_REASON_LABELS: Readonly<Record<string, string>> = { ISSUE: '처음 등록', REISSUE: '재발급', TRANSFER: '양도받아 등록', BOOTH: '부스 재발급' };
const TRANSFER_LABELS: Readonly<Record<string, string>> = { OFFERED: '수락 대기', ACCEPTED: '수락', REJECTED: '거절', WITHDRAWN: '철회', EXPIRED: '기한 지남', RECLAIMED: '회수' };

const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const timeText = (v: unknown): string => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? KST.format(new Date(t)).replace(/\s+/g, ' ') : '—';
};
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const rowsOf = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const labelOf = (labels: Readonly<Record<string, string>>, v: unknown): string => (typeof v === 'string' && labels[v]) || '—';
const textOf = (v: unknown): string => (typeof v === 'string' && v.trim() !== '' ? v : '—');

export const HANDOVER_REASON_MAX = 1000;

/** 현장 확인 건인가(취소 뒤 입장 같은 다른 이상 표시 건은 아니다) */
export const isEntryReviewCase = (c: Pick<CaseView, 'kind' | 'category'>): boolean => c.kind === 'FLAGGED' && (c.category === 'SUSPECT' || c.category === 'UNDETERMINED');

/** 예외 통과의 사후 검토 건인가 */
export const isOverrideReviewCase = (c: Pick<CaseView, 'kind' | 'category'>): boolean => c.kind === 'FLAGGED' && c.category === 'OVERRIDE_REVIEW';

/** 상세 '세부' 칸의 글. 현장 확인·사후 검토 건이 아니면 null */
export function entryReviewCategoryLabel(c: Pick<CaseView, 'kind' | 'category'>): string | null {
  if (isOverrideReviewCase(c)) return FLAG_KIND_LABELS.OVERRIDE_REVIEW ?? null;
  return isEntryReviewCase(c) ? labelOf(RESULT_LABELS, c.category) : null;
}

export type OverrideReviewResult = 'OK' | 'SUSPECT';
export const OVERRIDE_REVIEW_LABELS: Readonly<Record<OverrideReviewResult, string>> = { OK: '정상', SUSPECT: '부적정' };
/** 결과 메모 앞에 서버가 붙이는 '부적정: '의 글자 수 */
export const OVERRIDE_REVIEW_NOTE_RESERVED = 5;
const TICKET_STATUS_LABELS: Readonly<Record<string, string>> = {
  ISSUED: '발권',
  ACTIVE: '유효',
  TRANSFER_PENDING: '양도 중',
  FLAGGED: '이상 표시',
  CANCEL_REQUESTED: '취소 접수',
  REFUNDED: '환불',
  VOIDED: '무효',
};

export interface EntryReviewEvidence {
  facts: { label: string; value: string }[];
  /** 건을 연 뒤 현장 결과가 바뀌었으면 그 안내 */
  changedNotice: string | null;
  scans: { at: string; zone: string; how: string; result: string; key: string; inFlag: boolean }[];
  keys: { name: string; reason: string; registeredAt: string; revokedAt: string; owner: string }[];
  transfers: { status: string; createdAt: string; decidedAt: string }[];
  accountId: string | null;
}

export interface EntryReviewView {
  /** 대조 자료. 읽지 못했으면 null이고 까닭이 notice에 있다 */
  evidence: EntryReviewEvidence | null;
  notice: string | null;
  handover: { caseId: string; closed: boolean } | null;
  /** 사후 검토 건에서 고를 수 있는 결과. 이미 적힌 결과가 있으면 그것뿐이고, 자료를 읽지 못했으면 비었다. 현장 확인 건이면 null */
  overrideResults: readonly OverrideReviewResult[] | null;
}

const seatFactOf = (r: Record<string, unknown>): { label: string; value: string } => ({ label: '좌석', value: `${textOf(r.seatLabel)} · ${textOf(r.gateZone)}` });

function entryFactsOf(r: Record<string, unknown>, category: string): Pick<EntryReviewEvidence, 'facts' | 'changedNotice'> {
  const now = labelOf(RESULT_LABELS, r.flagStatus);
  return {
    facts: [
      { label: '이상 종류', value: labelOf(FLAG_KIND_LABELS, r.flagKind) },
      { label: '현장 결과', value: `${now} · ${timeText(r.resolvedAt)}` },
      { label: '책임자 메모', value: textOf(r.note) },
      seatFactOf(r),
    ],
    changedNotice: typeof r.flagStatus === 'string' && r.flagStatus !== category ? `이 건이 열린 뒤 현장 책임자가 결과를 '${now}'(으)로 고쳤습니다.` : null,
  };
}

function overrideFactsOf(r: Record<string, unknown>): Pick<EntryReviewEvidence, 'facts' | 'changedNotice'> {
  const pass = isRecord(r.override) ? r.override : {};
  const recorded = recordedResultOf(r);
  return {
    facts: [
      { label: '통과시킨 까닭', value: typeof pass.reason === 'string' ? (SCAN_REASON_LABELS[pass.reason] ?? '그 밖') : '—' },
      { label: '책임자 메모', value: textOf(pass.note) },
      { label: '현장 책임자', value: leadTextOf(pass) },
      seatFactOf(r),
      { label: '표의 지금 상태', value: labelOf(TICKET_STATUS_LABELS, r.ticketStatus) },
      { label: '검토 결과', value: recorded ? `${OVERRIDE_REVIEW_LABELS[recorded]} · ${timeText(r.resolvedAt)}` : '검토 전' },
    ],
    changedNotice: null,
  };
}

/** 책임자의 계정은 서버가 주지 않는다. 그 회차 안의 차례로만 가른다 */
function leadTextOf(pass: Record<string, unknown>): string {
  if (typeof pass.leadNumber !== 'number') return '알 수 없음';
  return `책임자 ${pass.leadNumber}번 · 이 회차에서 예외 통과 ${Number(pass.leadPasses)}건(같은 까닭 ${Number(pass.leadSameReasonPasses)}건)`;
}

const recordedResultOf = (r: Record<string, unknown>): OverrideReviewResult | null => (r.flagStatus === 'OK' || r.flagStatus === 'SUSPECT' ? r.flagStatus : null);

function evidenceOf(r: Record<string, unknown>, c: Pick<CaseView, 'kind' | 'category'>): EntryReviewEvidence {
  return {
    ...(isOverrideReviewCase(c) ? overrideFactsOf(r) : entryFactsOf(r, c.category)),
    scans: rowsOf(r.scans).map((s) => ({
      at: timeText(s.scannedAt),
      zone: textOf(s.gateZone),
      how: `${s.direction === 'OUT' ? '퇴장' : '입장'} · ${labelOf(METHOD_LABELS, s.method)}`,
      result: typeof s.reason === 'string' ? `${labelOf(SCAN_RESULT_LABELS, s.result)}(${SCAN_REASON_LABELS[s.reason] ?? '그 밖'})` : labelOf(SCAN_RESULT_LABELS, s.result),
      key: typeof s.keyNumber === 'number' ? `키 ${s.keyNumber}` : '—',
      inFlag: s.inFlag === true,
    })),
    keys: rowsOf(r.keys).map((k) => ({
      name: `키 ${typeof k.number === 'number' ? k.number : '—'}`,
      reason: labelOf(KEY_REASON_LABELS, k.reason),
      registeredAt: timeText(k.registeredAt),
      revokedAt: k.revokedAt ? timeText(k.revokedAt) : '사용 중',
      owner: k.byAccount === true ? '대상 계정' : '다른 계정',
    })),
    transfers: rowsOf(r.transfers).map((t) => ({ status: labelOf(TRANSFER_LABELS, t.status), createdAt: timeText(t.createdAt), decidedAt: timeText(t.decidedAt) })),
    accountId: typeof r.accountId === 'string' && r.accountId !== '' ? r.accountId : null,
  };
}

function overrideResultsOf(review: Record<string, unknown>): readonly OverrideReviewResult[] {
  if (review.state !== 'AVAILABLE' && review.state !== 'NOT_FOUND') return [];
  const recorded = recordedResultOf(review);
  return recorded ? [recorded] : ['OK', 'SUSPECT'];
}

/** 상세 응답의 현장 확인·사후 검토 칸. 그 밖의 건이면 null */
export function entryReviewOf(raw: unknown, c: Pick<CaseView, 'kind' | 'category'>): EntryReviewView | null {
  const isOverride = isOverrideReviewCase(c);
  if ((!isOverride && !isEntryReviewCase(c)) || !isRecord(raw)) return null;
  const review = isRecord(raw.entryReview) ? raw.entryReview : {};
  const link = isRecord(raw.abuseHandover) && typeof raw.abuseHandover.caseId === 'string' ? { caseId: raw.abuseHandover.caseId, closed: raw.abuseHandover.status === 'RESOLVED' } : null;
  const overrideResults = isOverride ? overrideResultsOf(review) : null;
  if (review.state === 'AVAILABLE') return { evidence: evidenceOf(review, c), notice: null, handover: link, overrideResults };
  if (review.state !== 'NOT_FOUND') return { evidence: null, notice: '입장·키 기록을 불러오지 못했습니다. 잠시 뒤 다시 불러와 주세요.', handover: link, overrideResults };
  const next = isOverride ? '결과를 골라 닫으면 이 건에만 남습니다.' : '넘길 수 없으니 확인한 내용을 결과 메모에 적고 닫아 주세요.';
  return { evidence: null, notice: `이상 표시 기록을 찾지 못했습니다. ${next}`, handover: link, overrideResults };
}

export interface HandoverOffer {
  can: boolean;
  /** 넘길 수 없는 까닭이나 넘기기 전에 알 것 */
  note: string | null;
}

/** 넘기기 단추를 그릴지. 넘긴 건·닫힌 건·CS 담당자가 아닌 역할에는 그리지 않는다(null) */
export function handoverOfferOf(v: EntryReviewView, c: Pick<CaseView, 'status'>, role: string): HandoverOffer | null {
  if (v.handover || c.status === 'RESOLVED' || (role !== 'cs_agent' && role !== 'cs_lead')) return null;
  if (!v.evidence) return { can: false, note: null };
  if (v.evidence.accountId === null) return { can: false, note: '이 표의 계정을 찾지 못해 남용 표시로 넘길 수 없습니다.' };
  return { can: true, note: role === 'cs_lead' ? '넘긴 사람은 그 표시를 확인할 수 없습니다. 다른 CS 책임자가 확인합니다.' : null };
}

/** 넘기는 까닭 검사. 보낼 수 있으면 null */
export function handoverReasonIssue(reason: string): string | null {
  const n = [...reason.trim()].length;
  if (n === 0) return '넘기는 까닭을 적어 주세요';
  return n > HANDOVER_REASON_MAX ? '넘기는 까닭은 1,000자까지입니다' : null;
}

const typeOf = (v: unknown): string => (typeof v === 'string' ? (v.split('/').pop() ?? '') : '');

/** 넘기기 실패의 글. reload면 다른 곳에서 먼저 고친 건이라 다시 불러오기를 권한다 */
export function handoverErrorOf(e: unknown): { text: string; reload: boolean } {
  const status = isRecord(e) && typeof e.status === 'number' ? e.status : 0;
  const type = typeOf(isRecord(e) ? e.type : undefined);
  if (status === 412 || status === 428) return { text: '다른 곳에서 이 건을 먼저 고쳤습니다. 다시 불러온 뒤 넘겨 주세요.', reload: true };
  if (status === 409 && type === 'case-already-resolved') return { text: '이미 해결한 건이라 넘길 수 없습니다.', reload: true };
  if (status === 409) return { text: '이 건은 남용 표시로 넘길 수 없습니다. 표의 계정을 찾지 못했거나 현장 확인 건이 아닙니다.', reload: false };
  if (status === 403) return { text: '남용 표시로 넘기기는 CS 담당자가 합니다.', reload: false };
  if (status === 400) return { text: '넘기는 까닭을 1~1,000자로 적어 주세요.', reload: false };
  return { text: '넘기지 못했습니다. 바뀐 것은 없습니다. 잠시 뒤 다시 눌러 주세요.', reload: false };
}

/** 남용 표시 건으로 넘어온 현장 확인 건 목록 */
export function handedOverFromOf(raw: unknown): { caseId: string; label: string; note: string; at: string }[] {
  return rowsOf(isRecord(raw) ? raw.handedOverFrom : undefined).flatMap((f) =>
    typeof f.caseId === 'string' ? [{ caseId: f.caseId, label: `현장 확인 ${labelOf(RESULT_LABELS, f.category)}`, note: textOf(f.resultNote), at: timeText(f.resolvedAt) }] : [],
  );
}
