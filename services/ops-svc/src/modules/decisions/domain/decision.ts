// 결정 기록 한 건의 순수 규칙(docs/features/analytics.md §10.3, docs/data.md decision_record, openapi DecisionRecord, POL-040).
// 상태: 확인 대기(AWAITING_CHECK) → 확인 완료(CHECKED, 확인 결과와 함께) 또는 철회(WITHDRAWN). 끝난 기록은 고치지 않는다.
// 판(version)은 저장할 때마다 1씩 오르고 응답의 강한 ETag("n")와 고치기의 If-Match가 된다(guidelines §12).
// 분석 요약·결정·되돌릴 조건 원문은 감사·로그에 싣지 않는다(바뀐 칸 이름과 판만).
export const DECISION_STAGES = ['R0', 'R1', 'R2', 'R3'] as const;
export const DECISION_KINDS = ['OPERATING_DEFAULT', 'PRODUCT', 'SALES_POLICY', 'BOT_POLICY', 'PARTNER_RECOMMENDATION', 'TARGET'] as const;
export const EVIDENCE_STRENGTHS = ['WEAK', 'MEDIUM', 'STRONG'] as const;
export const DECISION_STATUSES = ['AWAITING_CHECK', 'CHECKED', 'WITHDRAWN'] as const;
export const CHECK_RESULTS = ['MET', 'NOT_MET', 'INCONCLUSIVE'] as const;
export const PARTNER_RESPONSES = ['ACCEPTED', 'DECLINED', 'NONE'] as const;

export type DecisionStage = (typeof DECISION_STAGES)[number];
/** 리포트 단계가 아니라 규칙 돌려 보기를 계기로 쓴 결정(ADR-0701). 응답에는 단계로 싣지 않는다 */
export const TRIAL_TRIGGER = 'TRIAL';
export const TRIAL_TRIGGER_RULE = 'fraud-rule-trial';
export type DecisionTrigger = DecisionStage | typeof TRIAL_TRIGGER;
export type DecisionKind = (typeof DECISION_KINDS)[number];
export type EvidenceStrength = (typeof EVIDENCE_STRENGTHS)[number];
export type DecisionStatus = (typeof DECISION_STATUSES)[number];
export type CheckResult = (typeof CHECK_RESULTS)[number];
export type PartnerResponse = (typeof PARTNER_RESPONSES)[number];

export interface ExpectedEffect {
  readonly metric: string;
  readonly target: string;
  readonly checkAfterEvents?: number;
}

export interface DecisionRecord {
  readonly decisionId: string;
  readonly eventId: string;
  readonly triggerRule: string;
  readonly triggerStage: DecisionTrigger;
  /** triggerStage가 TRIAL일 때만 있다 */
  readonly fraudRuleTrialId?: string;
  readonly kind: DecisionKind;
  readonly summary: string;
  readonly decision: string;
  readonly evidenceStrength: EvidenceStrength;
  readonly expectedEffect: ExpectedEffect;
  readonly revertCondition?: string;
  readonly ref?: string;
  readonly partnerResponse?: PartnerResponse;
  /** 파트너에게 보일 글(파트너 권고만). 없으면 파트너에게 보이지 않는다(ADR-0705) */
  readonly partnerNote?: string;
  readonly partnerRespondedAtMs?: number;
  readonly status: DecisionStatus;
  readonly checkResult?: CheckResult;
  readonly decidedBy: string;
  readonly decidedAtMs: number;
  readonly version: number;
}

/** 작성 요청 가운데 서버가 요구하는 칸을 채운 값(계약 DecisionRecordInput은 required가 없다, analytics §10.3·계획 §3.1 [가정]) */
export interface DecisionDraft {
  readonly eventId: string;
  readonly triggerRule: string;
  readonly triggerStage: DecisionTrigger;
  readonly fraudRuleTrialId?: string;
  readonly kind: DecisionKind;
  readonly summary: string;
  readonly decision: string;
  readonly evidenceStrength: EvidenceStrength;
  readonly expectedEffect: ExpectedEffect;
  readonly revertCondition?: string;
  readonly ref?: string;
  readonly partnerNote?: string;
}

/** 고치기 한 번의 뜻. 계약 본문(checkResult·partnerResponse·status WITHDRAWN)을 옮긴 값 */
export interface DecisionPatch {
  readonly checkResult?: CheckResult;
  readonly partnerResponse?: PartnerResponse;
  readonly withdraw?: true;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (v: string): boolean => UUID.test(v);

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** 결정 기록 글 한 칸의 상한 4,000자 [가정](docs/security/asvs/analytics.md 1.3.3) */
export const DECISION_TEXT_MAX = 4_000;
/** 파트너에게 보일 글의 상한 500자 [가정](docs/features/analytics.md §8.4 '권고') */
export const PARTNER_NOTE_MAX = 500;
/** 줄바꿈과 탭은 남기고 다른 제어 문자와 글 방향을 바꾸는 문자를 지운다 */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
/** 저장할 글. 지운 뒤 비었거나 상한을 넘으면 undefined */
const textOf = (v: unknown, max: number = DECISION_TEXT_MAX): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const clean = v.replace(/\r\n/g, '\n').replace(CONTROL, '');
  return clean.trim().length > 0 && clean.length <= max ? clean : undefined;
};

type DraftTrigger = Pick<DecisionDraft, 'triggerRule' | 'triggerStage' | 'fraudRuleTrialId'>;

/** 결정의 계기. 리포트의 규칙과 단계, 아니면 규칙 돌려 보기 하나다. 섞이면 undefined */
function triggerOf(input: Readonly<Record<string, unknown>>): DraftTrigger | undefined {
  const { fraudRuleTrialId, triggerStage } = input;
  if (fraudRuleTrialId === undefined) {
    const triggerRule = textOf(input.triggerRule);
    return triggerRule !== undefined && oneOf(DECISION_STAGES, triggerStage) ? { triggerRule, triggerStage } : undefined;
  }
  if (typeof fraudRuleTrialId !== 'string' || !isUuid(fraudRuleTrialId)) return undefined;
  if (input.triggerRule !== undefined || triggerStage !== undefined || input.kind !== 'BOT_POLICY') return undefined;
  return { triggerRule: TRIAL_TRIGGER_RULE, triggerStage: TRIAL_TRIGGER, fraudRuleTrialId: fraudRuleTrialId.toLowerCase() };
}

/** 작성 입력(계약 검사를 지난 값)에서 서버가 요구하는 칸을 확인한다. 빠졌거나 글이 상한을 넘거나 회차가 UUID가 아니면 undefined(400) */
export function draftOf(input: Readonly<Record<string, unknown>>): DecisionDraft | undefined {
  const effect = input.expectedEffect as Record<string, unknown> | undefined;
  if (!nonEmpty(input.eventId) || !isUuid(input.eventId)) return undefined;
  const trigger = triggerOf(input);
  const [summary, decision, metric, target] = [input.summary, input.decision, effect?.metric, effect?.target].map((v) => textOf(v));
  if (trigger === undefined || summary === undefined || decision === undefined || metric === undefined || target === undefined) return undefined;
  // 선택 칸은 비어 있어도 되지만, 글이 있으면 같은 규칙이다
  const [revertCondition, ref] = [input.revertCondition, input.ref].map((v) => (nonEmpty(v) ? textOf(v) : null));
  if (revertCondition === undefined || ref === undefined) return undefined;
  if (!oneOf(DECISION_KINDS, input.kind) || !oneOf(EVIDENCE_STRENGTHS, input.evidenceStrength)) return undefined;
  const partnerNote = nonEmpty(input.partnerNote) ? textOf(input.partnerNote, PARTNER_NOTE_MAX) : null;
  // 파트너에게 보일 글은 파트너 권고에만 붙는다
  if (partnerNote === undefined || (partnerNote !== null && input.kind !== 'PARTNER_RECOMMENDATION')) return undefined;
  const checkAfterEvents = typeof effect?.checkAfterEvents === 'number' ? effect.checkAfterEvents : undefined;
  return {
    eventId: input.eventId.toLowerCase(),
    ...trigger,
    kind: input.kind,
    summary,
    decision,
    evidenceStrength: input.evidenceStrength,
    expectedEffect: { metric, target, ...(checkAfterEvents !== undefined ? { checkAfterEvents } : {}) },
    ...(revertCondition !== null ? { revertCondition } : {}),
    ...(ref !== null ? { ref } : {}),
    ...(partnerNote !== null ? { partnerNote } : {}),
  };
}

/** 고치기 본문의 뜻. 빈 본문이나 확인 결과와 철회를 함께 보낸 본문은 undefined(422 decision-input-invalid) */
export function patchOf(body: { readonly checkResult?: CheckResult; readonly partnerResponse?: PartnerResponse; readonly status?: 'WITHDRAWN' }): DecisionPatch | undefined {
  const withdraw = body.status === 'WITHDRAWN';
  if (body.checkResult !== undefined && withdraw) return undefined;
  if (body.checkResult === undefined && body.partnerResponse === undefined && !withdraw) return undefined;
  return {
    ...(body.checkResult !== undefined ? { checkResult: body.checkResult } : {}),
    ...(body.partnerResponse !== undefined ? { partnerResponse: body.partnerResponse } : {}),
    ...(withdraw ? { withdraw: true as const } : {}),
  };
}

/** 바뀐 칸 이름(감사 기록에 싣는다. 값의 글 원문은 싣지 않는다) */
export function changedFieldsOf(patch: DecisionPatch): string[] {
  return [...(patch.checkResult !== undefined ? ['checkResult'] : []), ...(patch.partnerResponse !== undefined ? ['partnerResponse'] : []), ...(patch.withdraw ? ['status'] : [])];
}

/**
 * 상태 전이. 확인 대기에서만 간다: checkResult → 확인 완료, 철회 → 철회, partnerResponse만 → 확인 대기 그대로.
 * 끝난 기록(확인 완료·철회)이면 undefined(409 decision-state-conflict). 판은 1 오른다
 */
export function applyPatch(record: DecisionRecord, patch: DecisionPatch, nowMs: number): DecisionRecord | undefined {
  if (record.status !== 'AWAITING_CHECK') return undefined;
  const status: DecisionStatus = patch.checkResult !== undefined ? 'CHECKED' : patch.withdraw ? 'WITHDRAWN' : 'AWAITING_CHECK';
  return {
    ...record,
    status,
    ...(patch.checkResult !== undefined ? { checkResult: patch.checkResult } : {}),
    ...(patch.partnerResponse !== undefined ? { partnerResponse: patch.partnerResponse, partnerRespondedAtMs: nowMs } : {}),
    version: record.version + 1,
  };
}

/** 응답의 강한 ETag(판을 큰따옴표로 감싼 값) */
export const etagOf = (version: number): string => `"${version}"`;

/**
 * If-Match 읽기. 없으면 null(428), 강한 ETag "n"이면 n, 그 밖(약한 W/"n", 깨진 값, 여러 값)은 NaN(412)이다.
 * 약한 비교는 받지 않는다(RFC 9110 §13.1.1 If-Match는 강한 비교)
 */
export function ifMatchVersionOf(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const m = /^"([1-9][0-9]{0,9})"$/.exec(raw.trim());
  return m ? Number(m[1]) : Number.NaN;
}

/** 계약 DecisionRecord 모양(값이 없는 칸은 싣지 않는다) */
export interface DecisionRecordView {
  readonly decisionId: string;
  readonly eventId: string;
  readonly triggerRule: string;
  readonly triggerStage?: DecisionStage;
  readonly fraudRuleTrialId?: string;
  readonly kind: DecisionKind;
  readonly summary: string;
  readonly decision: string;
  readonly evidenceStrength: EvidenceStrength;
  readonly expectedEffect: ExpectedEffect;
  readonly revertCondition?: string;
  readonly ref?: string;
  readonly partnerResponse?: PartnerResponse;
  readonly partnerNote?: string;
  readonly status: DecisionStatus;
  readonly checkResult?: CheckResult;
  readonly decidedBy: string;
  readonly decidedAt: string;
}

export function decisionView(r: DecisionRecord): DecisionRecordView {
  return {
    decisionId: r.decisionId,
    eventId: r.eventId,
    triggerRule: r.triggerRule,
    ...(r.triggerStage === TRIAL_TRIGGER ? {} : { triggerStage: r.triggerStage }),
    ...(r.fraudRuleTrialId !== undefined ? { fraudRuleTrialId: r.fraudRuleTrialId } : {}),
    kind: r.kind,
    summary: r.summary,
    decision: r.decision,
    evidenceStrength: r.evidenceStrength,
    expectedEffect: { ...r.expectedEffect },
    ...(r.revertCondition !== undefined ? { revertCondition: r.revertCondition } : {}),
    ...(r.ref !== undefined ? { ref: r.ref } : {}),
    ...(r.partnerResponse !== undefined ? { partnerResponse: r.partnerResponse } : {}),
    ...(r.partnerNote !== undefined ? { partnerNote: r.partnerNote } : {}),
    status: r.status,
    ...(r.checkResult !== undefined ? { checkResult: r.checkResult } : {}),
    decidedBy: r.decidedBy,
    decidedAt: new Date(r.decidedAtMs).toISOString(),
  };
}

/** 목록 정렬: 결정 시각 내림차순, 같으면 ID 내림차순 */
export function newestFirst(a: DecisionRecord, b: DecisionRecord): number {
  if (a.decidedAtMs !== b.decidedAtMs) return b.decidedAtMs - a.decidedAtMs;
  return a.decisionId < b.decisionId ? 1 : a.decisionId > b.decisionId ? -1 : 0;
}

/** 커서 자리(decided_at, id) 뒤인가 */
export function isAfter(r: DecisionRecord, after: { readonly decidedAtMs: number; readonly id: string }): boolean {
  return r.decidedAtMs < after.decidedAtMs || (r.decidedAtMs === after.decidedAtMs && r.decisionId < after.id);
}
