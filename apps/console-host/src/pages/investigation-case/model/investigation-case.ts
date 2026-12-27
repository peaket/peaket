// F-04-15 SCR-071 사건 작업대의 순수 모델(동결 로컬, LCH-310).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/design/d3-screens.md SCR-071.
// 서버 응답(모르는 모양일 수 있다)을 화면 값으로 바꾸고(map*), 요청 본문을 만들고(body*), 보내기 전 화면 검사를 한다(validate*·*Issue).
// 화면은 여기서 돌려준 오류 글을 그대로 보이고, 실제 판정은 서버가 한다. 실행 때 가져오는 것이 없어 시험(investigation-case.test.mjs)이 그대로 읽는다.
export type CaseStatus = 'INVESTIGATING' | 'APPEAL_PENDING' | 'DECISION_PENDING' | 'ACTIONED' | 'OBJECTED' | 'CLEARED' | 'REVERSED';

export interface CaseMember {
  accountId: string;
  label: string;
  ticketCount: number;
  signals: readonly string[];
  appealResult: string;
  objectionResult: string;
  /** 이 계정의 소명 기한(ISO). 계정마다 다를 수 있다 */
  appealDueAt?: string | null;
  /** 소명 요청이 고객에게 전달됐는가(ADR-0558). 옛 응답에는 없다 */
  appealNotice?: { status: string; deliveredAt: string | null };
  addedBy: string;
  removed: boolean;
  lockExpiresAt: string | null;
}

export interface CaseDetail {
  caseId: string;
  eventId: string;
  clusterId: string;
  status: CaseStatus;
  reasonCategory: string;
  assigneeId: string;
  accountCount: number;
  ticketCount: number;
  appealDueAt: string | null;
  cancelDeadlineAt: string;
  transferLocked: boolean;
  approvalId: string | null;
  outcomeLabel: string | null;
  version: number;
  createdAt: string;
  closedAt: string | null;
  members: readonly CaseMember[];
  snapshot: { version: number; frozenAt: string; invHash: string } | null;
  appealOutcome: string;
  investigatorOpinion: string | null;
  evidenceBundleIds: readonly string[];
  events: readonly { seq: number; kind: string; actorId: string | null; note: string | null; detail: Record<string, unknown> | null; occurredAt: string }[];
}

/** 사건에 이어진 소명·이의·받은 사람의 진술(ADR-0625) */
export interface CaseAppeal {
  appealId: string;
  accountId: string;
  type: 'APPEAL' | 'OBJECTION' | 'HOLDER_STATEMENT';
  submittedAt: string;
  body: string | null;
  bodyUnavailable: boolean;
}

export const CASE_APPEAL_LABELS: Readonly<Record<CaseAppeal['type'], string>> = { APPEAL: '소명', OBJECTION: '이의', HOLDER_STATEMENT: '받은 분 진술' };
const OBJECTION_TEXTS: Readonly<Record<string, string>> = { SUBMITTED: '판단 기다림', ACCEPTED: '인정', REJECTED: '기각' };
export const objectionResultText = (value: string): string => OBJECTION_TEXTS[value] ?? '없음';

export interface GraphNode {
  nodeId: string;
  kind: 'ACCOUNT' | 'DEVICE' | 'PAYMENT_METHOD' | 'CONTACT' | 'IP' | 'ASN';
  label: string;
  inCluster: boolean;
}

export interface GraphView {
  nodes: readonly GraphNode[];
  edges: readonly { from: string; to: string; kind: string; firstSeenAt: string; lastSeenAt: string; count: number }[];
  truncated: boolean;
}

export interface AppealRequestInput {
  accountIds: readonly string[];
  reasonCategories: readonly string[];
  dueAt: string;
}

export interface ActionRequestInput {
  fraudAction: 'CANCEL_TICKETS' | 'RESTRICT' | 'LIFT_RESTRICTION';
  accountIds: readonly string[];
  ticketIds?: readonly string[];
  restrictionEndsAt?: string | null;
  reason: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const obj = (v: unknown): Record<string, any> | null => (typeof v === 'object' && v !== null ? (v as Record<string, any>) : null);
const iso = (ms: number) => new Date(ms).toISOString();
const len = (s: string) => Array.from(s).length;

/**
 * 상세 응답을 화면 값으로. 계정 이름은 응답에 없어 목록 순서로 '계정 1'처럼 붙인다.
 * 계정 수가 없으면 제외되지 않은 구성원에서, 표 수가 없으면 구성원 전체 합에서 센다.
 */
export function mapCaseDetail(raw: Record<string, unknown>): CaseDetail {
  const members = Array.isArray(raw.members) ? raw.members.map((m, i) => {
    const o = m as Record<string, any>;
    return {
      accountId: str(o.accountId),
      label: `계정 ${i + 1}`,
      ticketCount: num(o.ticketCount),
      signals: arr(o.signals),
      appealResult: str(o.appealResult, 'NOT_REQUESTED'),
      objectionResult: str(o.objectionResult, 'NONE'),
      appealDueAt: typeof o.appealDueAt === 'string' ? o.appealDueAt : null,
      appealNotice: { status: str(obj(o.appealNotice)?.status, 'PENDING'), deliveredAt: typeof obj(o.appealNotice)?.deliveredAt === 'string' ? (obj(o.appealNotice)!.deliveredAt as string) : null },
      addedBy: str(o.addedBy, 'SYSTEM'),
      removed: o.removed === true,
      lockExpiresAt: typeof o.lockExpiresAt === 'string' ? o.lockExpiresAt : null,
    };
  }) : [];
  const snap = obj(raw.snapshot);
  return {
    caseId: str(raw.caseId),
    eventId: str(raw.eventId),
    clusterId: str(raw.clusterId),
    status: (raw.status === 'APPEAL_PENDING' || raw.status === 'DECISION_PENDING' || raw.status === 'ACTIONED' || raw.status === 'OBJECTED' || raw.status === 'CLEARED' || raw.status === 'REVERSED' ? raw.status : 'INVESTIGATING') as CaseStatus,
    reasonCategory: str(raw.reasonCategory),
    assigneeId: str(raw.assigneeId),
    accountCount: num(raw.accountCount, members.filter((m) => !m.removed).length),
    ticketCount: num(raw.ticketCount, members.reduce((n, m) => n + m.ticketCount, 0)),
    appealDueAt: typeof raw.appealDueAt === 'string' ? raw.appealDueAt : null,
    cancelDeadlineAt: str(raw.cancelDeadlineAt),
    transferLocked: raw.transferLocked === true,
    approvalId: typeof raw.approvalId === 'string' ? raw.approvalId : null,
    outcomeLabel: typeof raw.outcomeLabel === 'string' ? raw.outcomeLabel : null,
    version: num(raw.version, 1),
    createdAt: str(raw.createdAt),
    closedAt: typeof raw.closedAt === 'string' ? raw.closedAt : null,
    members,
    snapshot: snap ? { version: num(snap.version), frozenAt: str(snap.frozenAt), invHash: str(snap.invHash) } : null,
    appealOutcome: str(raw.appealOutcome, 'NOT_REQUESTED'),
    investigatorOpinion: typeof raw.investigatorOpinion === 'string' ? raw.investigatorOpinion : null,
    evidenceBundleIds: arr(raw.evidenceBundleIds),
    events: Array.isArray(raw.events) ? raw.events.map((e) => {
      const o = e as Record<string, any>;
      return { seq: num(o.seq), kind: str(o.kind), actorId: typeof o.actorId === 'string' ? o.actorId : null, note: typeof o.note === 'string' ? o.note : null, detail: obj(o.detail), occurredAt: str(o.occurredAt) };
    }) : [],
  };
}

/** 그래프 응답을 화면 값으로. 모르는 점 종류는 계정으로 본다(그림에 종류 없는 점을 남기지 않으려는 것) */
export function mapGraph(raw: Record<string, unknown>): GraphView {
  return {
    nodes: Array.isArray(raw.nodes) ? raw.nodes.map((n) => {
      const o = n as Record<string, any>;
      const kind = o.kind === 'DEVICE' || o.kind === 'PAYMENT_METHOD' || o.kind === 'CONTACT' || o.kind === 'IP' || o.kind === 'ASN' ? o.kind : 'ACCOUNT';
      return { nodeId: str(o.nodeId), kind, label: str(o.label), inCluster: o.inCluster === true };
    }) : [],
    edges: Array.isArray(raw.edges) ? raw.edges.map((e) => {
      const o = e as Record<string, any>;
      return { from: str(o.from), to: str(o.to), kind: str(o.kind), firstSeenAt: str(o.firstSeenAt), lastSeenAt: str(o.lastSeenAt), count: num(o.count, 1) };
    }) : [],
    truncated: raw.truncated === true,
  };
}

export function nodeText(n: GraphNode): string {
  return n.label;
}

/** IP 원문을 열 수 있는 점만 고른다. 기기·결제 수단 같은 다른 점은 원문을 주지 않는다(authz-matrix §4.3 5) */
export function revealableNodeIds(g: GraphView): readonly string[] {
  return g.nodes.filter((n) => n.kind === 'IP').map((n) => n.nodeId);
}

/** IP 원문 열기 전 화면 검사: 한 번에 1~50개, 사유 5~500자 */
export function validateIpReveal(i: { nodeIds: readonly string[]; reason: string }): string | undefined {
  if (i.nodeIds.length === 0) return 'IP 점을 하나 이상 골라 주세요';
  if (i.nodeIds.length > 50) return '한 번에 50개까지 열 수 있습니다';
  const n = len(i.reason.trim());
  if (n < 5) return '사유를 5자 이상 적어 주세요';
  if (n > 500) return '사유는 500자까지 쓸 수 있습니다';
  return undefined;
}

export function statusText(status: string): string {
  return { INVESTIGATING: '조사 중', APPEAL_PENDING: '소명 대기', DECISION_PENDING: '결정 대기', ACTIONED: '조치됨', OBJECTED: '이의 접수', CLEARED: '정상 종료', REVERSED: '이의 인정' }[status] ?? '조사 중';
}

export function appealResultText(result: string): string {
  return { NOT_REQUESTED: '요청 전', PENDING: '기다림', SUBMITTED: '제출됨', ACCEPTED: '인정', REJECTED: '불인정', EXPIRED: '기한 경과' }[result] ?? '요청 전';
}

/** 소명 요청의 전달 상태 글. 전달을 모르거나 실패했으면 조치가 막힌 까닭을 함께 적는다(ADR-0558) */
export function appealNoticeText(m: Pick<CaseMember, 'appealNotice' | 'appealResult'>): string {
  const status = m.appealNotice?.status ?? 'PENDING';
  if (status === 'NOT_REQUESTED' || (m.appealResult === 'NOT_REQUESTED' && status === 'PENDING')) return '소명 요청 전';
  if (status === 'ANSWERED') return '소명 요청에 답함';
  if (status === 'DELIVERED') {
    const at = m.appealNotice?.deliveredAt ? new Date(m.appealNotice.deliveredAt) : null;
    return at && Number.isFinite(at.getTime()) ? `소명 요청 전달됨(${at.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })})` : '소명 요청 전달됨';
  }
  const blocked = '전달되기 전에는 표 취소와 이용 제한을 할 수 없고, 소명 기한은 자동으로 미뤄집니다';
  return status === 'FAILED' ? `소명 요청 전달 실패(이메일이 반송되었거나 보내지 못함). ${blocked}` : `소명 요청이 전달됐는지 아직 모름. ${blocked}`;
}

/** 표 취소·이용 제한을 할 수 있는 소명 상태: 불인정이거나, 요청이 전달되고 기한이 지나도록 내지 않음 */
const actionable = (m: CaseMember, nowMs: number): boolean => {
  if (m.appealResult === 'REJECTED') return true;
  const noticed = m.appealNotice === undefined || m.appealNotice.status === 'DELIVERED' || m.appealNotice.status === 'ANSWERED';
  if (m.appealResult === 'EXPIRED') return noticed;
  return m.appealResult === 'PENDING' && noticed && !!m.appealDueAt && Date.parse(m.appealDueAt) <= nowMs;
};

/**
 * 양도 잠금 안내. 꺼졌으면 '잠금 풀림', 끝 시각이 없으면 '잠금'만 적는다.
 * 글의 '14일'은 rules.ts의 LOCK_MAX_DAYS와 같은 값이라 둘을 함께 바꾼다(문자열이라 셈으로 맞추지 못한다).
 */
export function lockText(lockExpiresAt: string | null, lockActive: boolean): string {
  if (!lockActive) return '잠금 풀림';
  if (!lockExpiresAt) return '잠금';
  const d = new Date(lockExpiresAt);
  return `늦어도 ${d.getMonth() + 1}월 ${d.getDate()}일까지(14일) 풀립니다`;
}

/**
 * 소명 요청의 처음 값. 기한은 '지금+1일 이상'·'지금+3일 이하'·'표 취소 마감 6시간 전 이하'를 함께 만족하는 가장 늦은 때다.
 * 취소 마감 6시간 전이 이미 지났으면 24시간 하한을 지키고, cancelUnavailable로 표 취소를 고를 수 없다고 알린다.
 * 양도 잠금은 요청한 때부터 14일이다(같은 계정에 다시 요청해도 늘지 않는다).
 */
export function appealDefaults(c: CaseDetail, o: { nowMs: number; entryOpensAtMs: number | null; cancelDeadlineAtMs?: number }): { accountIds: string[]; reasonCategories: string[]; dueAt: string; lockExpiresAt: string; cancelUnavailable: boolean } {
  const cancel = o.cancelDeadlineAtMs ?? Date.parse(c.cancelDeadlineAt);
  const three = o.nowMs + 3 * DAY;
  const floor = o.nowMs + DAY;
  const byCancel = cancel - 6 * HOUR;
  const due = Math.max(floor, Math.min(three, byCancel));
  return {
    accountIds: c.members.filter((m) => !m.removed).map((m) => m.accountId),
    // 처음 값은 사건을 만들 때 고른 사유다. 팬에게 알리는 값이라 사건과 다른 사유를 넣지 않는다
    reasonCategories: [c.reasonCategory || 'MACRO_BOT'],
    dueAt: iso(due),
    lockExpiresAt: iso(o.nowMs + 14 * DAY),
    cancelUnavailable: due > byCancel,
  };
}

/**
 * 소명 요청 전 화면 검사. 상태·계정·사유 범주·기한 차례로 본다.
 * 기한은 24시간 이상이면서 입장 시작 전, 표 취소 마감 6시간 전을 넘지 않아야 한다.
 * 서버는 24시간 하한과 입장 시작 전만 다시 보고, 표 취소 마감 6시간 전은 화면만 막는다.
 */
export function validateAppealRequest(c: CaseDetail, i: AppealRequestInput, o: { nowMs: number; entryOpensAtMs: number | null; cancelDeadlineMs: number }): string | undefined {
  if (c.status !== 'INVESTIGATING' && c.status !== 'APPEAL_PENDING') return '지금 상태에서는 소명을 요청할 수 없습니다';
  const active = new Set(c.members.filter((m) => !m.removed).map((m) => m.accountId));
  if (i.accountIds.length === 0 || i.accountIds.some((a) => !active.has(a))) return '사건 계정만 소명을 요청할 수 있습니다';
  if (i.reasonCategories.length === 0) return '사유 범주를 하나 이상 골라 주세요';
  if (i.reasonCategories.length > 5) return '사유 범주는 5개까지 고를 수 있습니다';
  const due = Date.parse(i.dueAt);
  if (!Number.isFinite(due)) return '기한이 올바르지 않습니다';
  if (due < o.nowMs + DAY) return '기한은 지금부터 24시간 이상이어야 합니다';
  if (o.entryOpensAtMs !== null && due > o.entryOpensAtMs) return '기한은 입장 시작 전이어야 합니다';
  if (due > o.cancelDeadlineMs - 6 * HOUR) return '기한이 취소 마감 6시간 전을 넘습니다. 표 취소를 고를 수 없습니다';
  return undefined;
}

/** 조치 요청의 처음 값: 표 취소, 남은 계정 전부, 이용 제한 끝은 1년 뒤 */
export function actionDefaults(c: CaseDetail, o: { nowMs: number }): ActionRequestInput {
  return { fraudAction: 'CANCEL_TICKETS', accountIds: c.members.filter((m) => !m.removed).map((m) => m.accountId), reason: '', restrictionEndsAt: iso(o.nowMs + 365 * DAY) };
}

/**
 * 조치 요청 전 화면 검사. 열린 승인 업무가 있으면 새 요청을 막는다.
 * 이용 제한 해제는 이의 접수 상태에서만, 표 취소는 소명 불인정·기한 경과 계정만, 이용 제한은 1년을 넘지 않게 본다.
 */
export function validateActionRequest(c: CaseDetail, i: ActionRequestInput, o: { nowMs: number; cancelDeadlineMs: number; openApproval?: boolean }): string | undefined {
  if (i.reason.trim() === '') return '사유를 적어 주세요';
  if (len(i.reason) > 2_000) return '사유는 2,000자까지 쓸 수 있습니다';
  if (o.openApproval) return '열린 승인 업무가 있어 새 조치를 요청할 수 없습니다';
  if (i.fraudAction === 'LIFT_RESTRICTION') {
    if (c.status !== 'OBJECTED') return '이의 접수 상태에서만 이용 제한을 풀 수 있습니다';
    return undefined;
  }
  const byId = new Map(c.members.map((m) => [m.accountId, m]));
  if (i.fraudAction === 'CANCEL_TICKETS') {
    if (o.nowMs >= o.cancelDeadlineMs) return '취소 마감이 지나 표 취소를 요청할 수 없습니다';
    for (const accountId of i.accountIds) {
      const m = byId.get(accountId);
      if (m && ['PENDING', 'FAILED'].includes(m.appealNotice?.status ?? '') && m.appealResult !== 'REJECTED') return '소명 요청이 고객에게 전달됐다는 기록이 없어 조치할 수 없습니다';
      if (!m || !actionable(m, o.nowMs)) return '소명 불인정·기한 경과 계정만 표 취소 대상입니다';
    }
  }
  if (i.fraudAction === 'RESTRICT' && i.restrictionEndsAt) {
    const end = Date.parse(i.restrictionEndsAt);
    if (!Number.isFinite(end) || end > o.nowMs + 365 * DAY) return '이용 제한은 1년을 넘을 수 없습니다';
  }
  return undefined;
}

/** 서버 요청 본문. 표 ID와 이용 제한 끝은 있을 때만 싣는다(계약이 선택 칸이다) */
export function actionRequestBody(i: ActionRequestInput): Record<string, unknown> {
  return { fraudAction: i.fraudAction, accountIds: [...i.accountIds], ...(i.ticketIds ? { ticketIds: [...i.ticketIds] } : {}), ...(i.restrictionEndsAt !== undefined && i.restrictionEndsAt !== null ? { restrictionEndsAt: i.restrictionEndsAt } : {}), reason: i.reason };
}

/** 조치를 요청할 수 있는 계정: 표 취소·이용 제한은 소명 불인정·기한 경과만, 제한 풀기는 남은 계정 모두 */
export function actionTargets(c: CaseDetail, action: ActionRequestInput['fraudAction'], nowMs: number = Date.now()): string[] {
  return c.members.filter((m) => !m.removed && (action === 'LIFT_RESTRICTION' || actionable(m, nowMs))).map((m) => m.accountId);
}

/** 소명 요청 확인 글(d5 §7.19 '소명 요청 확인 대화상자') */
export function appealConfirmText(c: CaseDetail, i: { accountIds: readonly string[]; lockExpiresAt: string }): string {
  const tickets = c.members.filter((m) => i.accountIds.includes(m.accountId)).reduce((n, m) => n + m.ticketCount, 0);
  const until = new Date(i.lockExpiresAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' });
  return `계정 ${i.accountIds.length}개에 소명을 요청합니다. 표 ${tickets}장의 양도가 바로 잠기고 늦어도 ${until}에 풀립니다. 진행 중인 양도 요청은 시스템이 철회하고, 표를 받아 가진 분에게도 알립니다.`;
}

/** 사유 범주 다섯(POL-046 ①). 글은 entities/fraud-case REASON_LABEL과 같다(시험이 맞춘다) */
export const REASON_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'MACRO_BOT', label: '자동화 프로그램(매크로·봇)' },
  { value: 'QUEUE_BYPASS', label: '대기열 우회 링크' },
  { value: 'CAPTCHA_BYPASS', label: '보안문자 우회' },
  { value: 'ACCOUNT_LENDING', label: '명의 대여·사들인 계정' },
  { value: 'LIMIT_EVASION', label: '1인 매수 제한 회피' },
];
export const reasonText = (v: string): string => REASON_OPTIONS.find((o) => o.value === v)?.label ?? v;

/** ISO ↔ datetime-local(이 기기 시각) */
export function toLocalInput(isoText: string): string {
  const d = new Date(isoText);
  if (!Number.isFinite(d.getTime())) return '';
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
export function fromLocalInput(local: string): string {
  const t = Date.parse(local);
  return local !== '' && Number.isFinite(t) ? new Date(t).toISOString() : '';
}

/** 정상 종료 전 화면 검사: 사유 1~2,000자 */
export function validateClearance(i: { reason: string; outcomeLabel: 'HUMAN' | 'NONE' }): string | undefined {
  if (i.reason.trim() === '') return '사유를 적어 주세요';
  if (len(i.reason) > 2_000) return '사유는 2,000자까지 쓸 수 있습니다';
  return undefined;
}

/** 정상 종료 본문. 사유 앞뒤 빈칸은 지우고 보낸다 */
export function clearanceBody(i: { reason: string; outcomeLabel: 'HUMAN' | 'NONE' }): Record<string, unknown> {
  return { reason: i.reason.trim(), outcomeLabel: i.outcomeLabel };
}

/**
 * 증거 묶음의 보존 이유 변경 검사. 파기된 묶음은 안 되고, 이의(OBJECTION) 보존을 분쟁·수사로 한 번만 바꾼다.
 * 근거는 5~500자다.
 */
export function holdChangeIssue(bundle: { holdReason: string; status: string }, holdReason: string, basis: string): string | undefined {
  if (bundle.status === 'DISPOSED') return '파기된 묶음은 보존 이유를 바꿀 수 없습니다';
  if (bundle.holdReason !== 'OBJECTION') return '보존 이유는 이의 기간에서 한 번만 바꿀 수 있습니다';
  if (holdReason !== 'DISPUTE' && holdReason !== 'INVESTIGATION') return '보존 이유는 분쟁·수사만 고를 수 있습니다';
  const n = len(basis.trim());
  if (n < 5) return '근거를 5자 이상 적어 주세요';
  if (n > 500) return '근거는 500자까지 쓸 수 있습니다';
  return undefined;
}

export function holdChangeBody(holdReason: 'DISPUTE' | 'INVESTIGATION', basis: string): Record<string, unknown> {
  return { holdReason, basis: basis.trim() };
}

/** 보존 끝 요청 검사: 분쟁·수사 보존만, 확인을 기다리는 요청이 없을 때만, 근거 5~500자 */
export function holdEndIssue(bundle: { holdReason: string; status: string; holdEndRequest: unknown | null }, basis: string): string | undefined {
  if (bundle.status === 'DISPOSED') return '파기된 묶음은 보존 끝을 요청할 수 없습니다';
  if (bundle.holdReason !== 'DISPUTE' && bundle.holdReason !== 'INVESTIGATION') return '분쟁·수사 보존만 끝을 요청할 수 있습니다';
  if (bundle.holdEndRequest !== null) return '이미 확인을 기다리는 요청이 있습니다';
  const n = len(basis.trim());
  if (n < 5) return '근거를 5자 이상 적어 주세요';
  if (n > 500) return '근거는 500자까지 쓸 수 있습니다';
  return undefined;
}

export function holdEndRequestBody(basis: string): Record<string, unknown> {
  return { basis: basis.trim() };
}

/** 내보내기 전 화면 검사. 기관 제출(AUTHORITY)은 자료 요청 번호가 있어야 하고, 사유는 1~1,000자다 */
export function exportIssue(kind: 'AUTHORITY' | 'PROMOTER' | 'COMPLAINT', reason: string, dataRequestId?: string): string | undefined {
  if (kind === 'AUTHORITY' && !dataRequestId) return '자료 요청 번호가 필요합니다';
  if (reason.trim() === '') return '사유를 적어 주세요';
  if (len(reason) > 1_000) return '사유는 1,000자까지 쓸 수 있습니다';
  return undefined;
}

export function exportBody(kind: 'AUTHORITY' | 'PROMOTER' | 'COMPLAINT', reason: string, dataRequestId?: string): Record<string, unknown> {
  return { kind, reason: reason.trim(), ...(kind === 'AUTHORITY' && dataRequestId ? { dataRequestId } : {}) };
}

const filenameOf = (headers?: Record<string, string | string[] | undefined>): string | undefined => {
  const raw = headers?.['content-disposition'];
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (!v) return undefined;
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(v);
  return m?.[1];
};

/**
 * 내려받을 파일 이름. 서버가 Content-Disposition으로 준 이름을 먼저 쓰고(퍼센트 인코딩을 푼다),
 * 없으면 종류별 이름을 만든다. 이 값은 내려받기 이름일 뿐 경로로 쓰지 않는다.
 */
export function exportFilename(kind: string, headers?: Record<string, string | string[] | undefined>, caseId?: string, documentId?: string): string {
  const fromHeader = filenameOf(headers);
  if (fromHeader) return decodeURIComponent(fromHeader);
  if (kind === 'COMPLAINT') return `complaint-${caseId ?? 'unknown'}.json`;
  if (kind === 'PROMOTER') return `promoter-report-${caseId ?? 'unknown'}.csv`;
  return `authority-${documentId ?? 'unknown'}.json`;
}

/** 내려받기 내용 종류: 기획사 보고는 CSV, 나머지는 JSON */
export function exportContentType(kind: string): string {
  if (kind === 'PROMOTER') return 'text/csv; charset=utf-8';
  return 'application/json';
}

/** 사건 고치기·소명·조치·보존·종료의 문제 응답을 우리 글로(내보내기는 investigationsProblem) */
export function workbenchProblem(e: unknown): string {
  const o = obj(e) ?? {};
  const status = typeof o.status === 'number' ? o.status : 0;
  const type = typeof o.type === 'string' ? (o.type.split('/').pop() ?? '') : '';
  if (status === 403) return '이 작업을 할 권한이 없습니다(부정 거래 조사관 지정 필요)';
  if (status === 404) return '사건을 찾을 수 없습니다';
  if (status === 410) return '이 회차의 조사 원천이 만료되었습니다';
  if (status === 412) return '다른 조사관이 먼저 고쳤습니다. 화면을 새로 고친 뒤 다시 해 주세요';
  if (status === 409 && type === 'appeal-notice-not-delivered') return '소명 요청이 고객에게 전달됐다는 기록이 없어 조치할 수 없습니다. 계정마다의 전달 상태를 확인해 주세요';
  if (status === 409 && type === 'fraud-case-state') return '지금 사건 상태에서는 할 수 없습니다. 화면을 새로 고쳐 확인해 주세요';
  if (status === 409) return '이미 처리되었거나 지금 상태와 맞지 않습니다. 화면을 새로 고쳐 확인해 주세요';
  if (status === 422 && type === 'restriction-too-long') return '부정 예매 이용 제한은 요청한 날부터 1년까지만 정할 수 있습니다';
  if (status === 422 || status === 400) return '입력한 값을 다시 확인해 주세요';
  if (status === 429) return '오늘 할 수 있는 한도를 넘었습니다';
  if (status === 503) return '지금은 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  return '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}

/** 사건 작업대의 문제 응답을 우리 글로. 내보내기 한도(429)·파기(410)·봉인 전·자료 요청(409·422)을 구분한다 */
export function investigationsProblem(e: unknown): { kind: 'forbidden' | 'expired' | 'conflict' | 'rate' | 'error'; message: string; reload: boolean; code?: string } {
  const o = obj(e) ?? {};
  const status = typeof o.status === 'number' ? o.status : 0;
  const code = typeof o.code === 'string' ? o.code : typeof o.type === 'string' ? o.type : undefined;
  if (status === 429) return { kind: 'rate', message: '오늘 내보낼 수 있는 한도를 넘었습니다', reload: false, ...(code ? { code } : {}) };
  if (status === 409 && code === 'evidence-not-sealed') return { kind: 'conflict', message: '아직 봉인되지 않은 묶음은 내보낼 수 없습니다', reload: true, code };
  if (status === 410 || code === 'evidence-disposed') return { kind: 'expired', message: '파기된 증거 묶음입니다', reload: false, ...(code ? { code } : {}) };
  if (status === 422 || code === 'data-request-required') return { kind: 'conflict', message: '승인된 자료 요청 번호가 필요합니다', reload: false, ...(code ? { code } : {}) };
  if (status === 409 && code === 'data-request-not-approved') return { kind: 'conflict', message: '자료 요청이 승인되지 않았거나 다른 회차입니다', reload: true, code };
  return { kind: 'error', message: '내보내지 못했습니다', reload: true, ...(code ? { code } : {}) };
}
