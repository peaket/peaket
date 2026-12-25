// 보전 표시 화면 모델(openapi /v1/ops/retention-holds*, ADR-0586). 서버가 역할과 상태를 다시 본다.
export type HoldTargetKind = 'ORDER' | 'MERCH_ORDER' | 'APPEAL' | 'ENTRY_RECORD' | 'DATA_REQUEST' | 'NOTICE';
export type HoldReason = 'DISPUTE' | 'INVESTIGATION';
export type HoldStatus = 'SETTING' | 'ACTIVE' | 'RELEASE_REQUESTED' | 'RELEASING' | 'RELEASED' | 'REJECTED';

export interface RetentionHoldView {
  readonly holdId: string;
  readonly targetKind: HoldTargetKind;
  readonly targetId: string;
  readonly reason: HoldReason;
  readonly documentRef: string;
  readonly note: string;
  readonly status: HoldStatus;
  readonly createdText: string;
  readonly overdue: boolean;
  readonly releaseRequestedBy: string | null;
  readonly releaseNote: string | null;
}
export interface HoldViewer {
  readonly accountId: string;
  readonly role: string;
  readonly phone: boolean;
}
export interface HoldDraft {
  readonly targetKind: HoldTargetKind;
  readonly targetRef: string;
  readonly reason: HoldReason | '';
  readonly documentRef: string;
  readonly note: string;
}

export const KIND_LABEL: Readonly<Record<HoldTargetKind, string>> = {
  ORDER: '티켓 주문의 예매자 정보',
  MERCH_ORDER: '굿즈 주문의 수령인 정보',
  APPEAL: '소명 본문',
  ENTRY_RECORD: '회차 전체의 입장 기록',
  DATA_REQUEST: '기관 자료 요청의 원본·대상자·제출 파일·제공 대장',
  NOTICE: '게시물 통보의 공문 원본·조치 결과서',
};
/** 한 사람이나 한 주문보다 넓은 대상은 무엇까지 남는지 걸기 전에 알린다 */
export const SCOPE_NOTE: Partial<Readonly<Record<HoldTargetKind, string>>> = { ENTRY_RECORD: '이 회차에 온 모든 관객의 입장 기록을 함께 남깁니다. 주문 하나만 남기려면 티켓 주문을 고르세요.' };
export const REASON_LABEL: Readonly<Record<HoldReason, string>> = { DISPUTE: '소송이나 분쟁 조정이 끝나지 않음', INVESTIGATION: '수사기관이나 법원의 요청이 끝나지 않음' };
export const STATUS_LABEL: Readonly<Record<HoldStatus, string>> = {
  SETTING: '걸고 있음. 아직 걸리지 않았습니다',
  ACTIVE: '보전 중',
  RELEASE_REQUESTED: '풀기 확인을 기다림. 아직 보전 중입니다',
  RELEASING: '풀고 있음',
  RELEASED: '풀림',
  REJECTED: '걸지 못함. 이미 지운 기록입니다',
};
export const REF_LABEL: Readonly<Record<HoldTargetKind, string>> = { ORDER: '예매번호나 주문 ID', MERCH_ORDER: '굿즈 주문번호나 주문 ID', APPEAL: '소명 ID', ENTRY_RECORD: '회차 ID', DATA_REQUEST: '자료 요청 ID', NOTICE: '통보 ID' };

const KST_DATE = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const has = <T extends string>(table: Readonly<Record<T, string>>, v: unknown): v is T => typeof v === 'string' && Object.hasOwn(table, v);

/** 모르는 종류·상태면 null이다. 걸리지 않은 것을 걸린 것처럼 그리지 않는다 */
export function holdOf(raw: unknown): RetentionHoldView | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (!str(v.holdId) || !has(KIND_LABEL, v.targetKind) || !has(REASON_LABEL, v.reason) || !has(STATUS_LABEL, v.status)) return null;
  const created = Date.parse(str(v.createdAt));
  return {
    holdId: str(v.holdId),
    targetKind: v.targetKind,
    targetId: str(v.targetId),
    reason: v.reason,
    documentRef: str(v.documentRef),
    note: str(v.note),
    status: v.status,
    createdText: Number.isFinite(created) ? KST_DATE.format(created) : '—',
    overdue: v.overdue === true,
    releaseRequestedBy: str(v.releaseRequestedBy) || null,
    releaseNote: str(v.releaseNote) || null,
  };
}

/** 한 줄이라도 읽지 못하면 null이다. 줄을 버리면 보전하지 않는 것처럼 보인다 */
export function holdPageOf(raw: unknown): { items: RetentionHoldView[]; nextCursor: string | null } | null {
  const v = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  if (!Array.isArray(v.items)) return null;
  const items = v.items.map(holdOf);
  if (items.some((h) => h === null)) return null;
  return { items: items as RetentionHoldView[], nextCursor: str(v.nextCursor) || null };
}

const WRITERS: ReadonlySet<string> = new Set(['operator', 'commander', 'cs_agent', 'cs_lead']);
export const canSetRetentionHold = (v: HoldViewer): boolean => !v.phone && WRITERS.has(v.role);
export const canRequestRelease = (h: Pick<RetentionHoldView, 'status'>, v: HoldViewer): boolean => canSetRetentionHold(v) && h.status === 'ACTIVE';
/** 풀기를 요청한 사람은 확인하지 못한다 */
export const canConfirmRelease = (h: Pick<RetentionHoldView, 'status' | 'releaseRequestedBy'>, v: HoldViewer): boolean =>
  !v.phone && (v.role === 'commander' || v.role === 'cs_lead') && h.status === 'RELEASE_REQUESTED' && h.releaseRequestedBy !== v.accountId;

export function draftIssue(d: HoldDraft): string | null {
  if (!/^[0-9A-Za-z-]{1,64}$/.test(d.targetRef.trim())) return `${REF_LABEL[d.targetKind]}를 바르게 적어 주세요`;
  if (d.reason === '') return '보전하는 사유를 골라 주세요';
  if (d.documentRef.trim() === '') return '근거 문서 번호를 적어 주세요';
  if (d.note.trim() === '') return '보전하는 까닭을 적어 주세요';
  return null;
}

const PROBLEMS: Readonly<Record<string, string>> = {
  'retention-hold-target-erased': '보관 기한이 지나 이미 지운 기록입니다. 보전할 수 없습니다',
  'retention-hold-exists': '이 기록에는 이미 보전 표시가 있습니다',
  'retention-hold-state-conflict': '다른 사람이 먼저 처리했습니다. 다시 불러온 상태를 확인해 주세요',
  'retention-hold-self-release': '풀기를 요청한 사람은 확인할 수 없습니다. 다른 담당자에게 확인을 부탁해 주세요',
  'reauth-required': '다시 인증하지 못해 풀지 않았습니다. 다시 확인을 눌러 인증해 주세요',
  'reauth-unavailable': '지금 다시 인증할 수 없어 풀지 않았습니다. 잠시 뒤 다시 시도해 주세요',
  'retention-hold-access-log-unavailable': '접속기록을 남기지 못해 처리하지 않았습니다. 잠시 뒤 다시 시도해 주세요',
  'retention-hold-unavailable': '지금 반영하지 못했습니다. 상태가 \'걸고 있음\'이나 \'풀고 있음\'이면 1분마다 다시 보냅니다. 표시가 보이지 않으면 다시 시도해 주세요',
};
export function holdProblemText(e: unknown): string {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  const known = PROBLEMS[str(p.type).split('/').pop() ?? ''];
  if (known) return known;
  if (p.status === 403) return '보전 표시를 다룰 권한이 없습니다';
  if (p.status === 404) return '그런 기록을 찾을 수 없습니다';
  return '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}
