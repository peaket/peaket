// SCR-045 CS 처리함의 남용 표시(ABUSE_FLAG)·남용 제한 소명(APPEAL) 패널과 이어진 승인 찾기(F-06-4-console, R-T13 ①⑤, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.6 '남용 표시'·'소명' 행, docs/features/transfer-refund.md §11 R-T13,
// ADR-0422 결정 3·4, docs/api/openapi.yaml CsCase(category·assignee)·ApprovalRequest(BOOKING_RESTRICTION).
// 이 건은 시스템이 확인 결과로 닫으므로 사람이 배정·진행·해결로 고치지 않는다(canManualAct false). 값은 글자 노드로만 그린다.
// node --test가 이 파일만 읽으므로 런타임 의존을 두지 않는다(CaseView는 타입만 가져온다).
import type { CaseView } from './live';

export interface AbusePanel {
  kind: 'ABUSE_FLAG' | 'APPEAL';
  heading: string;
  /** '고객 취소 수'. 소명 패널은 null */
  category: string | null;
  targetRef: string;
  /** 남용 표시 건의 계정 조회 링크. 소명 건은 소명 ID라 계정 링크가 없다 */
  fanHref: string | null;
  guide: string;
  dueText: string;
  approvalLabel: string;
  approvalHref: string;
  roleNote: string | null;
  /** 이 화면에서 배정·진행·해결로 고칠 수 없다(시스템 관리 종류) */
  canManualAct: false;
  /** 소명 패널의 접수·결과 기한·상태. 남용 표시 패널은 undefined */
  fields?: { label: string; value: string }[];
}

const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

function kstText(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  return Number.isFinite(t) ? KST.format(new Date(t)).replace(/\s+/g, ' ') : '—';
}

/** 기한 글은 CS 처리함의 dueText와 같은 꼴(진행·결과 가운데 있는 것만, 둘 다 없으면 '기한 없음') */
function dueTextOf(c: Pick<CaseView, 'progressDueAt' | 'resultDueAt'>): string {
  const parts: string[] = [];
  if (c.progressDueAt) parts.push(`진행 ${kstText(c.progressDueAt)}`);
  if (c.resultDueAt) parts.push(`결과 ${kstText(c.resultDueAt)}`);
  return parts.length > 0 ? parts.join(' · ') : '기한 없음';
}

const STATUS_LABELS: Readonly<Record<string, string>> = { OPEN: '열림', IN_PROGRESS: '진행 중', RESOLVED: '해결' };

const CATEGORY_LABELS: Readonly<Record<string, string>> = { CANCEL_COUNT: '고객 취소 수', ENTRY_SUSPECT: '현장 확인 부정 의심' };

/** 사유 범주 이름. 모르는 값은 원값을 그대로 두지 않고 '—' */
export function abuseCategoryLabel(category: string | null | undefined): string {
  return (category !== null && category !== undefined && CATEGORY_LABELS[category]) || '—';
}

const CS_ROLES: ReadonlySet<string> = new Set(['cs_agent', 'cs_lead', 'operator', 'commander']);

const FLAG_GUIDE = '지난 30일 고객 취소 50장 이상으로 표시된 계정입니다. 시스템은 표시만 하고, CS 책임자가 확인해야 예매 제한이 걸립니다. 확인 전에는 예매할 수 있습니다. 이 건은 확인 결과에 따라 시스템이 닫습니다.';
const ENTRY_GUIDE = 'CS 담당자가 현장 확인 건을 대조해 넘긴 계정입니다. 넘긴 사람이 아닌 CS 책임자가 확인해야 예매 제한이 걸립니다. 확인 전에는 예매할 수 있습니다. 이 건은 확인 결과에 따라 시스템이 닫습니다.';
const APPEAL_GUIDE = '기한 안에 들어온 소명입니다. 인정·반려는 CS 책임자가 승인 업무에서 합니다. 이 건은 결정 뒤 시스템이 닫습니다.';

const approvalHrefOf = (approvalId: string | null | undefined): string => (approvalId ? `/cs/approvals/${approvalId}` : '/cs/approvals');

const roleNoteOf = (role: string, kind: 'ABUSE_FLAG' | 'APPEAL'): string | null => {
  if (role === 'cs_lead') return null;
  if (role === 'cs_agent') return kind === 'ABUSE_FLAG' ? '확인과 제한 걸기는 CS 책임자(cs_lead)가 승인 업무에서 합니다.' : '소명 인정·반려는 CS 책임자(cs_lead)가 승인 업무에서 합니다.';
  return 'CS 책임자가 확인합니다.';
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 남용 표시 건이면 확인 패널. 그 밖 종류·viewer는 null(그리지 않는다) */
export function abuseFlagPanelOf(c: CaseView | null | undefined, role: string, approvalId: string | null): AbusePanel | null {
  if (!c || c.kind !== 'ABUSE_FLAG' || !CS_ROLES.has(role)) return null;
  return {
    kind: 'ABUSE_FLAG',
    heading: '남용 표시 확인',
    category: abuseCategoryLabel(c.category),
    targetRef: c.targetRef,
    fanHref: `/customers/${c.targetRef}`,
    guide: c.category === 'ENTRY_SUSPECT' ? ENTRY_GUIDE : FLAG_GUIDE,
    dueText: dueTextOf(c),
    approvalLabel: '확인 승인 업무 열기',
    approvalHref: approvalHrefOf(approvalId),
    roleNote: roleNoteOf(role, 'ABUSE_FLAG'),
    canManualAct: false,
  };
}

/**
 * 남용 제한 소명(APPEAL·category RESTRICTION·담당 없음)이면 소명 패널. FRAUD_CASE 소명은 category가 다르고
 * 조사관 assignee가 있어 이 패널이 아니다. 일반 배정·진행·해결 단추를 두지 않는다.
 */
export function abuseAppealPanelOf(c: CaseView | null | undefined, role: string, approvalId: string | null): AbusePanel | null {
  if (!c || c.kind !== 'APPEAL' || c.category !== 'RESTRICTION' || c.assignee !== null || !CS_ROLES.has(role)) return null;
  return {
    kind: 'APPEAL',
    heading: '예매 제한 소명',
    category: null,
    targetRef: c.targetRef,
    fanHref: null,
    guide: APPEAL_GUIDE,
    dueText: dueTextOf(c),
    approvalLabel: '소명 확인 승인 업무 열기',
    approvalHref: approvalHrefOf(approvalId),
    roleNote: roleNoteOf(role, 'APPEAL'),
    canManualAct: false,
    fields: [
      { label: '접수', value: kstText(c.createdAt) },
      { label: '결과 기한', value: kstText(c.resultDueAt) },
      { label: '상태', value: STATUS_LABELS[c.status] ?? '—' },
    ],
  };
}

/**
 * 이어진 승인 업무의 targetRef와 견줄 값. 남용 표시 승인 업무의 targetRef는 계정(targetRef)이 아니라
 * 남용 표시 건 ID(caseId)이고, 남용 소명 승인 업무의 targetRef는 소명 ID(targetRef)다(IR-01, ADR-0422 결정 4).
 * 그 밖의 건은 이어진 승인을 찾지 않는다(null).
 */
export function approvalTargetOf(c: CaseView | null | undefined): string | null {
  if (!c) return null;
  if (c.kind === 'ABUSE_FLAG') return c.caseId;
  if (c.kind === 'APPEAL' && c.category === 'RESTRICTION' && c.assignee === null) return c.targetRef;
  return null;
}

/** 이 건이 이어진 승인 업무 링크를 찾을 대상인가(남용 표시·남용 소명만) */
export function needsApprovalLink(c: CaseView | null | undefined): boolean {
  return approvalTargetOf(c) !== null;
}

const OPEN_APPROVAL_STATUSES: ReadonlySet<string> = new Set(['PENDING_APPROVAL', 'EXECUTING', 'FAILED']);

/**
 * 승인 목록에서 targetRef가 같은 열린 BOOKING_RESTRICTION 하나를 찾는다(계획 F-06-4-console §3.2).
 * 목록 API는 kind 질의를 서버가 무시하므로 화면이 직접 거른다. 없거나 호출이 실패하면 null(목록 링크로 되돌린다).
 */
export function relatedApprovalOf(page: unknown, targetRef: string | null | undefined): { approvalId: string; status: string } | null {
  if (targetRef === null || targetRef === undefined) return null;
  const items = isRecord(page) && Array.isArray(page.items) ? page.items : [];
  for (const row of items) {
    if (!isRecord(row)) continue;
    if (row.kind !== 'BOOKING_RESTRICTION' || row.targetRef !== targetRef) continue;
    if (typeof row.approvalId !== 'string' || row.approvalId === '') continue;
    if (typeof row.status !== 'string' || !OPEN_APPROVAL_STATUSES.has(row.status)) continue;
    return { approvalId: row.approvalId, status: row.status };
  }
  return null;
}
