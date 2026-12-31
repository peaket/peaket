// SCR-071 사건 작업대의 값과 규칙(순수 함수).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/design/d5-screen-blueprint.md §7.19.
// 서버 응답을 화면 값으로 바꾸고(map*), 지금 할 수 있는 일과 못 하는 까닭을 정하고(*Block·*Targets), 요청 본문을 만든다(*Body).
// 화면 검사는 왕복을 줄이는 편의이고 판정은 서버가 한다. 실행 때 가져오는 것이 없어 시험이 그대로 읽는다.
export type CaseStatus = 'INVESTIGATING' | 'APPEAL_PENDING' | 'DECISION_PENDING' | 'ACTIONED' | 'OBJECTED' | 'CLEARED' | 'REVERSED';
export type AppealResult = 'NOT_REQUESTED' | 'PENDING' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';
export type FraudAction = 'CANCEL_TICKETS' | 'RESTRICT' | 'LIFT_RESTRICTION';
export type Verdict = 'ACCEPTED' | 'REJECTED';
export type ExportKind = 'AUTHORITY' | 'PROMOTER' | 'COMPLAINT';

export interface CaseMember {
  accountId: string;
  label: string;
  ticketCount: number;
  signals: readonly string[];
  appealResult: AppealResult;
  objectionResult: string;
  /** 이 계정의 소명 기한(ISO). 계정마다 다를 수 있다 */
  appealDueAt?: string | null;
  /** 이의를 낼 수 있는 마지막 때(ISO). 조치를 알리기 전이면 null */
  objectionDueAt?: string | null;
  /** 소명 요청이 고객에게 전달됐는가(ADR-0558). 옛 응답에는 없다 */
  appealNotice?: { status: string; deliveredAt: string | null };
  addedBy: string;
  removed: boolean;
  transferLocked?: boolean;
  lockExpiresAt: string | null;
  /** 이 사건으로 걸린 이용 제한의 끝(ISO). 지금 제한 중이 아니면 null */
  restrictedUntil?: string | null;
}

export interface CaseEvent {
  seq: number;
  kind: string;
  actorId: string | null;
  note: string | null;
  detail: Record<string, unknown> | null;
  occurredAt: string;
}

export interface CaseDetail {
  caseId: string;
  eventId: string;
  clusterId: string;
  /** 아직 채택하지 않은 규칙으로 찾은 묶음에서 만든 사건이면 그 시험 번호 */
  ruleTrialId: string | null;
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
  events: readonly CaseEvent[];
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
export const ACTION_LABELS: Readonly<Record<FraudAction, string>> = { CANCEL_TICKETS: '표 취소와 환급', RESTRICT: '이용 제한 걸기', LIFT_RESTRICTION: '이용 제한 풀기' };

export interface GraphNode {
  nodeId: string;
  kind: 'ACCOUNT' | 'DEVICE' | 'PAYMENT_METHOD' | 'CONTACT' | 'IP' | 'ASN';
  label: string;
  inCluster: boolean;
  /** IP만 뜻이 있다. 원래 IP가 남아 있어 열 수 있는가 */
  ipAvailable: boolean;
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
  fraudAction: FraudAction;
  accountIds: readonly string[];
  ticketIds?: readonly string[];
  restrictionEndsAt?: string | null;
  reason: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const textOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const obj = (v: unknown): Record<string, any> | null => (typeof v === 'object' && v !== null ? (v as Record<string, any>) : null);
const iso = (ms: number) => new Date(ms).toISOString();
const len = (s: string) => Array.from(s).length;

const STATUSES: readonly CaseStatus[] = ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING', 'ACTIONED', 'OBJECTED', 'CLEARED', 'REVERSED'];
const RESULTS: readonly AppealResult[] = ['NOT_REQUESTED', 'PENDING', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'EXPIRED'];

/**
 * 상세 응답을 화면 값으로. 계정 이름은 응답에 없어 목록 순서로 '계정 1'처럼 붙인다.
 * 계정 수가 없으면 제외되지 않은 구성원에서, 표 수가 없으면 구성원 전체 합에서 센다.
 */
export function mapCaseDetail(raw: Record<string, unknown>): CaseDetail {
  const members: CaseMember[] = Array.isArray(raw.members) ? raw.members.map((m, i) => {
    const o = m as Record<string, any>;
    return {
      accountId: str(o.accountId),
      label: `계정 ${i + 1}`,
      ticketCount: num(o.ticketCount),
      signals: arr(o.signals),
      appealResult: RESULTS.find((r) => r === o.appealResult) ?? 'NOT_REQUESTED',
      objectionResult: str(o.objectionResult, 'NONE'),
      appealDueAt: textOrNull(o.appealDueAt),
      objectionDueAt: textOrNull(o.objectionDueAt),
      appealNotice: { status: str(obj(o.appealNotice)?.status, 'PENDING'), deliveredAt: textOrNull(obj(o.appealNotice)?.deliveredAt) },
      addedBy: str(o.addedBy, 'SYSTEM'),
      removed: o.removed === true,
      transferLocked: o.transferLocked === true,
      lockExpiresAt: textOrNull(o.lockExpiresAt),
      restrictedUntil: textOrNull(o.restrictedUntil),
    };
  }) : [];
  const snap = obj(raw.snapshot);
  return {
    caseId: str(raw.caseId),
    eventId: str(raw.eventId),
    clusterId: str(raw.clusterId),
    ruleTrialId: textOrNull(raw.ruleTrialId),
    status: STATUSES.find((s) => s === raw.status) ?? 'INVESTIGATING',
    reasonCategory: str(raw.reasonCategory),
    assigneeId: str(raw.assigneeId),
    accountCount: num(raw.accountCount, members.filter((m) => !m.removed).length),
    ticketCount: num(raw.ticketCount, members.reduce((n, m) => n + m.ticketCount, 0)),
    appealDueAt: textOrNull(raw.appealDueAt),
    cancelDeadlineAt: str(raw.cancelDeadlineAt),
    transferLocked: raw.transferLocked === true,
    approvalId: textOrNull(raw.approvalId),
    outcomeLabel: textOrNull(raw.outcomeLabel),
    version: num(raw.version, 1),
    createdAt: str(raw.createdAt),
    closedAt: textOrNull(raw.closedAt),
    members,
    snapshot: snap ? { version: num(snap.version), frozenAt: str(snap.frozenAt), invHash: str(snap.invHash) } : null,
    appealOutcome: str(raw.appealOutcome, 'NOT_REQUESTED'),
    investigatorOpinion: textOrNull(raw.investigatorOpinion),
    evidenceBundleIds: arr(raw.evidenceBundleIds),
    events: Array.isArray(raw.events) ? raw.events.map((e) => {
      const o = e as Record<string, any>;
      return { seq: num(o.seq), kind: str(o.kind), actorId: textOrNull(o.actorId), note: textOrNull(o.note), detail: obj(o.detail), occurredAt: str(o.occurredAt) };
    }) : [],
  };
}

/** 그래프 응답을 화면 값으로. 모르는 점 종류는 계정으로 본다(그림에 종류 없는 점을 남기지 않으려는 것) */
export function mapGraph(raw: Record<string, unknown>): GraphView {
  return {
    nodes: Array.isArray(raw.nodes) ? raw.nodes.map((n) => {
      const o = n as Record<string, any>;
      const kind = o.kind === 'DEVICE' || o.kind === 'PAYMENT_METHOD' || o.kind === 'CONTACT' || o.kind === 'IP' || o.kind === 'ASN' ? o.kind : 'ACCOUNT';
      return { nodeId: str(o.nodeId), kind, label: str(o.label), inCluster: o.inCluster === true, ipAvailable: o.ipAvailable !== false };
    }) : [],
    edges: Array.isArray(raw.edges) ? raw.edges.map((e) => {
      const o = e as Record<string, any>;
      return { from: str(o.from), to: str(o.to), kind: str(o.kind), firstSeenAt: str(o.firstSeenAt), lastSeenAt: str(o.lastSeenAt), count: num(o.count, 1) };
    }) : [],
    truncated: raw.truncated === true,
  };
}

/** 계정 ID → 화면 이름. 사건 계정은 '계정 1', 그 밖은 끝자리만 적는다 */
export function accountName(members: readonly CaseMember[], accountId: string): string {
  return members.find((m) => m.accountId === accountId)?.label ?? `묶음 밖 계정 …${accountId.slice(-6)}`;
}

/** 그래프의 계정 점은 표시값이 계정 ID다. 화면에는 이름으로 바꿔 그린다 */
export const namedGraph = (graph: GraphView, members: readonly CaseMember[]): GraphView => ({
  ...graph,
  nodes: graph.nodes.map((n) => (n.kind === 'ACCOUNT' ? { ...n, label: accountName(members, n.label) } : n)),
});

/** IP 원문을 열 수 있는 점만 고른다. 기기·결제 수단 같은 다른 점은 원문을 주지 않는다(authz-matrix §4.3 5) */
export function revealableNodeIds(g: GraphView): readonly string[] {
  return g.nodes.filter((n) => n.kind === 'IP').map((n) => n.nodeId);
}

/** 한 번에 여는 IP 원문의 수(서버 상한과 같다) */
export const IP_REVEAL_MAX = 50;

/** IP 원문 열기 전 화면 검사: 한 번에 1~50개, 사유 5~500자 */
export function validateIpReveal(i: { nodeIds: readonly string[]; reason: string }): string | undefined {
  if (i.nodeIds.length === 0) return 'IP 점을 하나 이상 골라 주세요';
  if (i.nodeIds.length > IP_REVEAL_MAX) return `한 번에 ${IP_REVEAL_MAX}개까지 열 수 있습니다`;
  const n = len(i.reason.trim());
  if (n < 5) return '사유를 5자 이상 적어 주세요';
  if (n > 500) return '사유는 500자까지 쓸 수 있습니다';
  return undefined;
}

export const activeMembers = (c: Pick<CaseDetail, 'members'>): CaseMember[] => c.members.filter((m) => !m.removed);
/** 계정을 더하거나 뺄 수 있는 때(forensic-replay §6.7.4 C14) */
export const canChangeMembers = (c: Pick<CaseDetail, 'status'>): boolean => c.status === 'INVESTIGATING' || c.status === 'APPEAL_PENDING';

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

/** 소명을 요청할 수 있는 계정. 소명 대기 중에는 조사관이 더한 아직 요청하지 않은 계정뿐이다(C14, 그 밖은 서버가 409로 거절한다) */
export function appealTargets(c: Pick<CaseDetail, 'status' | 'members'>): CaseMember[] {
  if (c.status === 'INVESTIGATING') return activeMembers(c);
  if (c.status === 'APPEAL_PENDING') return activeMembers(c).filter((m) => m.addedBy === 'INVESTIGATOR' && m.appealResult === 'NOT_REQUESTED');
  return [];
}

/** 양도 잠금은 그 계정의 첫 소명 요청부터 14일이다(ADR-0173 결정 3, 연장 없음) */
const LOCK_MAX = 14 * DAY;
/** 서버는 받은 때부터 24시간을 요구한다. 대화상자를 열고 확인하는 동안 모자라지 않게 한 시간을 더 준다 */
const APPEAL_FLOOR = DAY + HOUR;
const MINUTE = 60_000;

/**
 * 소명 요청의 처음 값. 기한은 '요청 + 3일'과 '취소 마감 − 6시간' 가운데 이른 쪽이고, 24시간 하한에 여유 한 시간을 더한 때보다 이르지 않다.
 * 기한 칸은 분까지만 담으므로 분을 올린다(내리면 하한보다 짧아진다).
 */
export function appealDefaults(c: Pick<CaseDetail, 'status' | 'members' | 'reasonCategory' | 'cancelDeadlineAt'>, nowMs: number): { accountIds: string[]; reasonCategories: string[]; dueAt: string; lockExpiresAt: string } {
  const cancelAt = Date.parse(c.cancelDeadlineAt);
  const byCancel = Number.isFinite(cancelAt) ? cancelAt - 6 * HOUR : Number.POSITIVE_INFINITY;
  const due = Math.max(nowMs + APPEAL_FLOOR, Math.min(nowMs + 3 * DAY, byCancel));
  return {
    accountIds: appealTargets(c).filter((m) => m.appealResult === 'NOT_REQUESTED').map((m) => m.accountId),
    // 처음 값은 사건을 만들 때 고른 사유다. 팬에게 알리는 값이라 사건과 다른 사유를 넣지 않는다
    reasonCategories: [c.reasonCategory || 'MACRO_BOT'],
    dueAt: iso(Math.ceil(due / MINUTE) * MINUTE),
    lockExpiresAt: iso(nowMs + LOCK_MAX),
  };
}

/**
 * 소명 요청 전 화면 검사: 계정·사유 범주·기한 차례로 본다.
 * 기한이 취소 마감 6시간 전을 넘는 것은 막지 않는다. 화면이 '이용 제한만 남을 수 있다'고 알리고 조사관이 정한다(d5 §7.19).
 */
export function validateAppealRequest(c: Pick<CaseDetail, 'status' | 'members'>, i: AppealRequestInput, nowMs: number): string | undefined {
  if (!canChangeMembers(c)) return '지금 상태에서는 소명을 요청할 수 없습니다';
  const askable = new Set(appealTargets(c).map((m) => m.accountId));
  if (i.accountIds.length === 0) return '소명을 요청할 계정을 하나 이상 골라 주세요';
  if (i.accountIds.some((a) => !askable.has(a))) return '이미 소명을 요청했거나 사건에 없는 계정이 있습니다';
  if (i.reasonCategories.length === 0) return '사유 범주를 하나 이상 골라 주세요';
  if (i.reasonCategories.length > 5) return '사유 범주는 5개까지 고를 수 있습니다';
  const due = Date.parse(i.dueAt);
  if (!Number.isFinite(due)) return '소명 기한을 적어 주세요';
  if (due < nowMs + DAY) return '기한은 지금부터 24시간 이상이어야 합니다';
  return undefined;
}

/** 끝나지 않은 조치 승인 업무. 사건 응답에는 승인 상태가 없어 사건 기록에서 찾는다 */
export interface OpenRequest {
  approvalId: string;
  action: FraudAction;
  accountCount: number;
  ticketCount: number;
  requestedAt: string;
  requestedBy: string | null;
}

const isClosing = (e: CaseEvent): boolean =>
  ['ACTION_EXECUTED', 'ACTION_REJECTED', 'ACTION_EXPIRED', 'ACTIONED', 'REVERSED'].includes(e.kind) || (e.kind === 'ACTION_APPROVED' && e.detail?.approved === true && e.detail.waiting !== true);

export function openRequestOf(c: Pick<CaseDetail, 'events'>): OpenRequest | null {
  const asked = c.events.findLast((e) => e.kind === 'ACTION_REQUESTED');
  const approvalId = asked?.detail?.approvalId;
  if (!asked || typeof approvalId !== 'string') return null;
  if (c.events.some((e) => e.seq > asked.seq && e.detail?.approvalId === approvalId && isClosing(e))) return null;
  const action = asked.detail?.action;
  return {
    approvalId,
    action: action === 'RESTRICT' || action === 'LIFT_RESTRICTION' ? action : 'CANCEL_TICKETS',
    accountCount: arr(asked.detail?.accountIds).length,
    ticketCount: arr(asked.detail?.targets).length,
    requestedAt: asked.occurredAt,
    requestedBy: asked.actorId,
  };
}

/** 조치를 요청할 수 있는 계정. 풀기는 이의가 인정됐고 지금 제한 중인 계정만이다(그 밖은 서버가 409로 거절한다) */
export function actionTargets(c: Pick<CaseDetail, 'members'>, action: FraudAction, nowMs: number = Date.now()): string[] {
  const isTarget = (m: CaseMember) => (action === 'LIFT_RESTRICTION' ? m.objectionResult === 'ACCEPTED' && !!m.restrictedUntil : actionable(m, nowMs) && !(action === 'RESTRICT' && m.restrictedUntil));
  return activeMembers(c).filter(isTarget).map((m) => m.accountId);
}

const ACTIONS_OF: Readonly<Partial<Record<CaseStatus, readonly FraudAction[]>>> = {
  INVESTIGATING: ['CANCEL_TICKETS', 'RESTRICT'],
  APPEAL_PENDING: ['CANCEL_TICKETS', 'RESTRICT'],
  ACTIONED: ['RESTRICT'],
  OBJECTED: ['LIFT_RESTRICTION'],
};

/** 이 상태의 사건에서 요청할 수 있는 조치의 종류(forensic-replay §6.7.4 C5·C6·C9·C16) */
export const actionsOf = (c: Pick<CaseDetail, 'status'>): readonly FraudAction[] => ACTIONS_OF[c.status] ?? [];

/** 지금 조치를 요청할 수 없는 까닭. 요청할 수 있으면 null */
export function actionBlock(c: CaseDetail, action: FraudAction, nowMs: number): string | null {
  if (!actionsOf(c).includes(action)) return '지금 사건 상태에서는 이 조치를 요청할 수 없습니다';
  if (openRequestOf(c)) return '승인 업무에서 다른 승인자가 앞선 요청을 확인하고 있습니다';
  if (action === 'LIFT_RESTRICTION') return actionTargets(c, action, nowMs).length === 0 ? '이의가 인정됐고 지금 이용 제한 중인 계정이 없습니다' : null;
  if (c.status === 'INVESTIGATING' && !c.approvalId) return '소명을 요청하고 기한이 지난 뒤에 요청할 수 있습니다';
  if (c.status === 'APPEAL_PENDING' && (!c.appealDueAt || nowMs < Date.parse(c.appealDueAt))) return '소명 기한이 지난 뒤에 요청할 수 있습니다';
  if (action === 'CANCEL_TICKETS' && nowMs >= Date.parse(c.cancelDeadlineAt)) return '취소 마감이 지나 표 취소는 고를 수 없습니다. 이용 제한만 요청할 수 있습니다';
  if (c.status === 'ACTIONED' && c.members.some((m) => m.objectionResult === 'SUBMITTED')) return '판단하지 않은 이의가 있어 새 조치를 요청할 수 없습니다';
  if (actionTargets(c, action, nowMs).length === 0) return '소명이 불인정됐거나 기한까지 소명을 내지 않은 계정이 없습니다';
  return null;
}

/** 조치 요청 전 화면 검사. 할 수 있는 때인지(actionBlock)와 적은 값을 함께 본다 */
export function validateActionRequest(c: CaseDetail, i: ActionRequestInput, nowMs: number): string | undefined {
  const block = actionBlock(c, i.fraudAction, nowMs);
  if (block) return block;
  const allowed = new Set(actionTargets(c, i.fraudAction, nowMs));
  if (i.accountIds.length === 0) return '대상 계정을 하나 이상 골라 주세요';
  if (i.accountIds.some((a) => !allowed.has(a))) return '이 조치를 할 수 없는 계정이 있습니다. 대상을 다시 골라 주세요';
  if (i.reason.trim() === '') return '근거를 적어 주세요';
  if (len(i.reason) > 2_000) return '근거는 2,000자까지 쓸 수 있습니다';
  return undefined;
}

/** 서버 요청 본문. 표 ID와 이용 제한 끝은 있을 때만 싣는다(계약이 선택 칸이다) */
export function actionRequestBody(i: ActionRequestInput): Record<string, unknown> {
  return { fraudAction: i.fraudAction, accountIds: [...i.accountIds], ...(i.ticketIds ? { ticketIds: [...i.ticketIds] } : {}), ...(i.restrictionEndsAt !== undefined && i.restrictionEndsAt !== null ? { restrictionEndsAt: i.restrictionEndsAt } : {}), reason: i.reason.trim() };
}

/** 정상 종료 전 화면 검사: 사유 1~2,000자 */
export function validateClearance(i: { reason: string }): string | undefined {
  if (i.reason.trim() === '') return '사유를 적어 주세요';
  if (len(i.reason) > 2_000) return '사유는 2,000자까지 쓸 수 있습니다';
  return undefined;
}

/** 정상 종료 본문. 사유 앞뒤 빈칸은 지우고 보낸다 */
export function clearanceBody(i: { reason: string; outcomeLabel: 'HUMAN' | 'NONE' }): Record<string, unknown> {
  return { reason: i.reason.trim(), outcomeLabel: i.outcomeLabel };
}

/** 근거 칸의 검사(보존 이유 바꾸기·보존 끝 요청): 5~500자 */
function basisIssue(basis: string): string | undefined {
  const n = len(basis.trim());
  if (n < 5) return '근거를 5자 이상 적어 주세요';
  if (n > 500) return '근거는 500자까지 쓸 수 있습니다';
  return undefined;
}

/** 증거 묶음의 보존 이유 변경 검사. 파기된 묶음은 안 되고, 이의(OBJECTION) 보존을 분쟁·수사로 한 번만 바꾼다 */
export function holdChangeIssue(bundle: { holdReason: string; status: string }, holdReason: string, basis: string): string | undefined {
  if (bundle.status === 'DISPOSED') return '파기된 묶음은 보존 이유를 바꿀 수 없습니다';
  if (bundle.holdReason !== 'OBJECTION') return '보존 이유는 이의 기간에서 한 번만 바꿀 수 있습니다';
  if (holdReason !== 'DISPUTE' && holdReason !== 'INVESTIGATION') return '보존 이유는 분쟁·수사만 고를 수 있습니다';
  return basisIssue(basis);
}

export function holdChangeBody(holdReason: 'DISPUTE' | 'INVESTIGATION', basis: string): Record<string, unknown> {
  return { holdReason, basis: basis.trim() };
}

/** 보존 끝 요청 검사: 분쟁·수사 보존만, 확인을 기다리는 요청이 없을 때만 */
export function holdEndIssue(bundle: { holdReason: string; status: string; holdEndRequest: unknown | null }, basis: string): string | undefined {
  if (bundle.status === 'DISPOSED') return '파기된 묶음은 보존 끝을 요청할 수 없습니다';
  if (bundle.holdReason !== 'DISPUTE' && bundle.holdReason !== 'INVESTIGATION') return '분쟁·수사 보존만 끝을 요청할 수 있습니다';
  if (bundle.holdEndRequest !== null) return '이미 확인을 기다리는 요청이 있습니다';
  return basisIssue(basis);
}

export function holdEndRequestBody(basis: string): Record<string, unknown> {
  return { basis: basis.trim() };
}

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** 적은 글(번호만이거나 화면 주소)에서 번호를 찾는다. 없으면 undefined */
export const uuidIn = (text: string): string | undefined => UUID_IN_TEXT.exec(text)?.[0].toLowerCase();

/** 내보내기 전 화면 검사. 기관 제출(AUTHORITY)은 자료 요청 번호가 있어야 하고, 사유는 1~1,000자다 */
export function exportIssue(kind: ExportKind, reason: string, dataRequestId?: string): string | undefined {
  if (kind === 'AUTHORITY' && !dataRequestId) return '자료 요청 번호가 필요합니다';
  if (reason.trim() === '') return '사유를 적어 주세요';
  if (len(reason) > 1_000) return '사유는 1,000자까지 쓸 수 있습니다';
  return undefined;
}

export function exportBody(kind: ExportKind, reason: string, dataRequestId?: string): Record<string, unknown> {
  return { kind, reason: reason.trim(), ...(kind === 'AUTHORITY' && dataRequestId ? { dataRequestId } : {}) };
}

const filenameOf = (disposition: string | null | undefined): string | undefined => (disposition ? /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1] : undefined);

/**
 * 내려받을 파일 이름. 서버가 Content-Disposition으로 준 이름을 먼저 쓰고(퍼센트 인코딩을 푼다), 없으면 종류별 이름을 만든다.
 * 기관 제출(AUTHORITY)은 서버가 자료 요청에 붙이므로 내려받을 파일이 없다.
 */
export function exportFilename(kind: Exclude<ExportKind, 'AUTHORITY'>, disposition: string | null | undefined, caseId: string): string {
  const fromHeader = filenameOf(disposition);
  if (fromHeader) return decodeURIComponent(fromHeader);
  return kind === 'COMPLAINT' ? `complaint-${caseId}.json` : `promoter-report-${caseId}.csv`;
}

/** 내려받기 내용 종류: 기획사 보고는 CSV, 고소·고발용 요약은 JSON */
export function exportContentType(kind: Exclude<ExportKind, 'AUTHORITY'>): string {
  return kind === 'PROMOTER' ? 'text/csv; charset=utf-8' : 'application/json';
}

const PROBLEM_TEXTS: Readonly<Record<string, string>> = {
  'investigator-required': '이 작업을 할 권한이 없습니다(부정 거래 조사관 지정 필요)',
  'fraud-approver-ineligible': '요청한 분은 확인할 수 없습니다. 요청하지 않은 총괄 책임자가 확인합니다',
  'reauth-required': '재인증이 만료되었습니다. 다시 인증해 주세요',
  'investigation-source-expired': '이 회차의 조사용 기록은 보존 기간이 지났습니다. 증거 묶음만 볼 수 있습니다',
  'fraud-case-state': '지금 사건 상태에서는 할 수 없습니다. 화면을 새로 고쳐 확인해 주세요',
  'appeal-notice-not-delivered': '소명 요청이 고객에게 전달됐다는 기록이 없어 조치할 수 없습니다. 계정마다의 전달 상태를 확인해 주세요',
  'appeal-due-too-short': '기한은 지금부터 24시간 이상이어야 합니다',
  'appeal-due-after-entry': '기한은 입장 시작 전이어야 합니다',
  'entry-started': '입장이 시작되어 소명을 요청할 수 없습니다',
  'appeal-due-not-passed': '소명 기한이 지난 뒤에 요청할 수 있습니다',
  'appeal-pending': '판단하지 않은 소명이 있습니다. 먼저 인정이나 불인정을 정해 주세요',
  'appeal-target-invalid': '소명을 요청하지 않은 계정이 들어 있습니다. 대상을 다시 골라 주세요',
  'appeal-decision-invalid': '이미 판단했거나 소명을 내지 않은 계정입니다. 화면을 새로 고쳐 확인해 주세요',
  'objection-decision-invalid': '이미 판단했거나 이의를 내지 않은 계정입니다. 화면을 새로 고쳐 확인해 주세요',
  'member-already-present': '이미 사건에 있는 계정입니다',
  'member-not-found': '이미 뺀 계정입니다. 화면을 새로 고쳐 확인해 주세요',
  'approval-already-open': '승인을 기다리는 조치 요청이 있습니다. 그 요청이 끝난 뒤에 다시 해 주세요',
  'cancel-deadline-passed': '취소 마감이 지나 표 취소를 요청할 수 없습니다',
  'action-target-invalid': '취소할 수 있는 표가 없거나 대상이 사건과 맞지 않습니다',
  'restriction-too-long': '부정 예매 이용 제한은 요청한 날부터 1년까지만 정할 수 있습니다. 더 늘리려면 끝나기 전에 새로 요청해 주세요',
  'graph-node-not-ip': '원문을 열 수 없는 점이 들어 있습니다. IP 점만 골라 주세요',
  'ip-reveal-rate-limited': '오늘 열 수 있는 IP 원문 200개를 모두 열었습니다',
  'case-not-actioned': '조치한 사건만 증거 묶음을 만들 수 있습니다',
  'evidence-not-sealed': '아직 봉인되지 않은 묶음은 내보낼 수 없습니다. 봉인된 뒤 다시 해 주세요',
  'evidence-disposed': '파기된 증거 묶음입니다',
  'evidence-integrity-mismatch': '증거 묶음의 해시가 맞지 않아 내보낼 수 없습니다. 보안 담당자에게 알려 주세요',
  'export-rate-limited': '오늘 내보낼 수 있는 한도를 넘었습니다',
  'data-request-required': '승인된 자료 요청 번호가 필요합니다',
  'data-request-not-found': '그 번호의 자료 요청을 찾을 수 없습니다. 번호를 다시 확인해 주세요',
  'data-request-not-approved': '자료 요청이 승인되지 않았습니다. 법정 조치에서 승인된 뒤에 다시 해 주세요',
  'data-request-event-mismatch': '자료 요청의 회차나 대상자가 이 사건과 다릅니다',
  'hold-reason-invalid': '이의 기간은 이의 창이 끝나면 시스템이 끝냅니다',
  'hold-end-pending': '보존 끝 요청의 상태가 바뀌었습니다. 화면을 새로 고쳐 확인해 주세요',
};

const STATUS_TEXTS: Readonly<Record<number, string>> = {
  400: '입력한 값을 다시 확인해 주세요',
  403: '이 작업을 할 권한이 없습니다(부정 거래 조사관 지정 필요)',
  404: '사건을 찾을 수 없습니다',
  409: '이미 처리되었거나 지금 상태와 맞지 않습니다. 화면을 새로 고쳐 확인해 주세요',
  410: '이 회차의 조사용 기록은 보존 기간이 지났습니다. 증거 묶음만 볼 수 있습니다',
  412: '다른 조사관이 먼저 고쳤습니다. 화면을 새로 고친 뒤 다시 해 주세요',
  422: '입력한 값을 다시 확인해 주세요',
  429: '오늘 할 수 있는 한도를 넘었습니다',
  503: '지금은 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요',
};

/** 사건 작업대의 문제 응답을 우리 글로. 서버가 준 까닭(type)을 먼저 보고, 모르면 상태 코드로 적는다 */
export function workbenchProblem(e: unknown): string {
  const { status, type } = (obj(e) ?? {}) as { status?: unknown; type?: unknown };
  const slug = typeof type === 'string' ? (type.split('/').pop() ?? '') : '';
  return PROBLEM_TEXTS[slug] ?? STATUS_TEXTS[num(status)] ?? '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}
