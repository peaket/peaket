// 명령 3·11 사후 검토 보고서의 화면 값·검사·쓰기 가능 여부(F-03-7, FR-030, POL-021 C-4, C-T10 ②·C-T46 ②).
// 정본: docs/features/control-tower.md §6 '사후 검토 보고서의 항목'·'첫 구현',
// openapi POST /v1/ops/commands/{commandId}/post-review·post-review-confirmation·GET …/post-review, CommandPostReview.
// - 제출은 실행한 commander만, 검토는 실행자가 아닌 commander만 한다(1인 기간 자기 검토는 서버가 판정한다).
// - 글은 앞뒤 공백을 지우고 NFC로 한 번 정규화한 뒤 2,000자이며, 줄바꿈·탭 말고 제어 문자와 양방향 제어 문자는 쓸 수 없다.
//   화면 검사는 편의이고 최종 판정은 서버다(ADR-0340 결정 10, ADR-0349 결정 7).
// - 계기는 명령마다 다르고, 명령 11은 '2인 승인을 기다리지 않은 이유'가 필수다. 명령 3은 그 칸을 쓰지 않는다.
// - 값이 없는 ★ 칸은 0으로 그리지 않고 unavailable의 까닭으로만 보인다.

import { journeyLabel } from '@/shared/config/journeys';
import type { ConsoleLayoutKind, ConsoleRole } from './command-form';

export type PostReviewCommandType = 'KILL_SWITCH' | 'AUTOMATION_STOP';
export type PostReviewTrigger =
  | 'METRIC_OR_INPUT_ERROR'
  | 'CONTROL_MALFUNCTION'
  | 'MISHANDLED_EXTERNAL_CAUSE'
  | 'MONEY_OR_SEAT_SUSPICION'
  | 'PRICE_OR_DISPLAY_ERROR'
  | 'SYSTEM_FAILURE'
  | 'PREVENTIVE_STOP'
  | 'OTHER';
export type PostReviewAssessment = 'APPROPRIATE' | 'INAPPROPRIATE' | 'INCONCLUSIVE';

export interface PostReviewFollowUpDraft {
  task: string;
  owner: string;
  dueDate: string;
  issueUrl: string;
}

export interface PostReviewReportDraft {
  trigger: PostReviewTrigger | '';
  triggerDetail: string;
  whyNoSecondApproval: string;
  actionsNote: string;
  impactNote: string;
  followUps: readonly PostReviewFollowUpDraft[];
}

export interface PostReviewFollowUpBody {
  task?: string;
  owner?: string;
  dueDate?: string;
  issueUrl?: string;
}

export interface PostReviewSubmitBody {
  trigger: PostReviewTrigger;
  triggerDetail: string;
  whyNoSecondApproval?: string;
  actionsNote?: string;
  impactNote?: string;
  followUps: PostReviewFollowUpBody[];
}

export interface PostReviewConfirmationDraft {
  assessment: PostReviewAssessment | '';
  comment: string;
}

export interface PostReviewConfirmationBody {
  assessment: PostReviewAssessment;
  comment: string;
}

/** openapi CommandPostReview 가운데 화면이 읽는 칸. 모르는 칸은 싣지 않는다 */
export interface RawPostReview {
  commandId: string;
  type: string;
  state: string;
  reason: string;
  executor: { adminAccountId?: string; displayName: string | null; role: string };
  dueAt: string;
  late: boolean;
  submittedAt: string | null;
  report: {
    trigger: string;
    triggerDetail: string;
    whyNoSecondApproval?: string;
    actionsNote?: string;
    impactNote?: string;
    followUps?: { task?: string; owner?: string; dueDate?: string; issueUrl?: string }[];
  } | null;
  confirmDueAt: string | null;
  confirmedAt: string | null;
  reviewer: { adminAccountId?: string; displayName: string | null; role: string } | null;
  assessment: string | null;
  comment: string | null;
  soloSelfReview: boolean;
  execution: { reauthAt?: string | null; dispatchedAt: string | null; ackedAt: string | null; attempts: number };
  actionsDuringStop: { commandId: string; type: string; state: string; createdAt: string }[];
  impact: {
    stopped: boolean;
    stopDurationSec: number | null;
    completedPayments?: number;
    admissionTargets?: { eventId: string; before: number; after: number }[];
    errorBudget?: { journey: string; allowed: number; usedBefore: number; usedAfter: number }[];
    preTurnAdmissions?: number;
    etaRatioP90?: number;
  };
  resumption: {
    revertRequestedAt: string | null;
    revertedAt: string | null;
    requestedBy: { adminAccountId?: string; displayName: string | null; role: string } | null;
    approvedBy: { adminAccountId?: string; displayName: string | null; role: string } | null;
  };
  unavailable: { key: string; source: string; reason: string }[];
}

export type PostReviewMode = 'closed' | 'view' | 'submit' | 'confirm' | 'done';

export const POST_REVIEW_TEXT_MAX = 2000;

const TRIGGER_LABELS: Record<PostReviewTrigger, string> = {
  METRIC_OR_INPUT_ERROR: '지표·입력 오류',
  CONTROL_MALFUNCTION: '자동 제어 동작 오류',
  MISHANDLED_EXTERNAL_CAUSE: '외부 원인에 대한 잘못된 대응',
  MONEY_OR_SEAT_SUSPICION: '돈·좌석 의심(오버셀·이중 결제·결제-발권 불일치·위조 통과)',
  PRICE_OR_DISPLAY_ERROR: '가격·표시 오류',
  SYSTEM_FAILURE: '시스템 장애 대응',
  PREVENTIVE_STOP: '예방 정지(점검·시험)',
  OTHER: '그 밖',
};

export const KILL_SWITCH_TRIGGERS: readonly PostReviewTrigger[] = ['MONEY_OR_SEAT_SUSPICION', 'PRICE_OR_DISPLAY_ERROR', 'SYSTEM_FAILURE', 'PREVENTIVE_STOP', 'OTHER'];
export const AUTOMATION_STOP_TRIGGERS: readonly PostReviewTrigger[] = ['METRIC_OR_INPUT_ERROR', 'CONTROL_MALFUNCTION', 'MISHANDLED_EXTERNAL_CAUSE', 'PREVENTIVE_STOP', 'OTHER'];

export const ASSESSMENT_LABELS: Record<PostReviewAssessment, string> = {
  APPROPRIATE: '적절했다',
  INAPPROPRIATE: '적절하지 않았다',
  INCONCLUSIVE: '판단 보류',
};

export function isPostReviewType(type: string | undefined): type is PostReviewCommandType {
  return type === 'KILL_SWITCH' || type === 'AUTOMATION_STOP';
}

export function postReviewTypeLabel(type: string | undefined): string {
  return type === 'KILL_SWITCH' ? '판매 일시정지' : type === 'AUTOMATION_STOP' ? '자동화 정지 스위치' : '명령';
}

export function triggersFor(type: PostReviewCommandType): readonly PostReviewTrigger[] {
  return type === 'KILL_SWITCH' ? KILL_SWITCH_TRIGGERS : AUTOMATION_STOP_TRIGGERS;
}

export function triggerLabel(trigger: string): string {
  return TRIGGER_LABELS[trigger as PostReviewTrigger] ?? '그 밖';
}

export function assessmentLabel(assessment: string | null): string {
  return assessment ? (ASSESSMENT_LABELS[assessment as PostReviewAssessment] ?? '판단 보류') : '—';
}

export function emptyPostReviewDraft(): PostReviewReportDraft {
  return { trigger: '', triggerDetail: '', whyNoSecondApproval: '', actionsNote: '', impactNote: '', followUps: [] };
}

export function emptyPostReviewConfirmation(): PostReviewConfirmationDraft {
  return { assessment: '', comment: '' };
}

const CONTROL_EXCEPT_LF_TAB = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 글 하나를 정규화하고 검사한다. 문제가 있으면 화면 글, 없으면 null */
function textProblem(label: string, raw: string, required: boolean): string | null {
  const text = raw.trim().normalize('NFC');
  if (text.length === 0) return required ? `${label}을 적어 주세요` : null;
  if (text.length > POST_REVIEW_TEXT_MAX) return `${label}은 2,000자까지 쓸 수 있습니다`;
  if (CONTROL_EXCEPT_LF_TAB.test(text) || BIDI.test(text)) return `${label}에 쓸 수 없는 문자가 있습니다`;
  return null;
}

function normalized(raw: string): string {
  return raw.trim().normalize('NFC');
}

const isBlankFollowUp = (f: PostReviewFollowUpDraft): boolean =>
  f.task.trim() === '' && f.owner.trim() === '' && f.dueDate.trim() === '' && f.issueUrl.trim() === '';

/** 제출 본문 검사. 문제가 있으면 화면 글, 없으면 null */
export function validatePostReviewReport(type: PostReviewCommandType, d: PostReviewReportDraft): string | null {
  if (d.trigger === '') return '계기를 골라 주세요';
  if (!triggersFor(type).includes(d.trigger)) return '이 명령에 맞지 않는 계기입니다';
  const detail = textProblem('무엇을 보고 멈췄는지', d.triggerDetail, true);
  if (detail) return detail;
  if (type === 'AUTOMATION_STOP') {
    const why = textProblem('2인 승인을 기다리지 않은 이유', d.whyNoSecondApproval, true);
    if (why) return why;
  }
  for (const [label, raw, required] of [
    ['정지 동안의 조치 설명', d.actionsNote, false],
    ['영향 해석', d.impactNote, false],
  ] as const) {
    const p = textProblem(label, raw, required);
    if (p) return p;
  }
  if (d.followUps.length > 50) return '후속 조치는 50개까지 넣을 수 있습니다';
  for (let i = 0; i < d.followUps.length; i += 1) {
    const f = d.followUps[i]!;
    if (isBlankFollowUp(f)) continue;
    for (const [label, raw] of [
      ['후속 조치 할 일', f.task],
      ['후속 조치 담당', f.owner],
    ] as const) {
      const p = textProblem(`${i + 1}번째 ${label}`, raw, false);
      if (p) return p;
    }
    const due = f.dueDate.trim();
    if (due !== '' && (!DATE.test(due) || !Number.isFinite(Date.parse(`${due}T00:00:00Z`)))) return `${i + 1}번째 후속 조치 기한은 YYYY-MM-DD 꼴로 적어 주세요`;
    const url = f.issueUrl.trim();
    if (url !== '') {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return `${i + 1}번째 후속 조치 링크가 올바른 주소가 아닙니다`;
      }
      if (parsed.protocol !== 'https:') return `${i + 1}번째 후속 조치 링크는 https만 쓸 수 있습니다`;
      if (url.length > POST_REVIEW_TEXT_MAX) return `${i + 1}번째 후속 조치 링크가 너무 깁니다`;
    }
  }
  return null;
}

/** 제출 본문. 검사를 통과하지 못하면 null */
export function postReviewReportBodyOf(type: PostReviewCommandType, d: PostReviewReportDraft): PostReviewSubmitBody | null {
  if (validatePostReviewReport(type, d) !== null || d.trigger === '') return null;
  const followUps: PostReviewFollowUpBody[] = [];
  for (const f of d.followUps) {
    if (isBlankFollowUp(f)) continue;
    const task = normalized(f.task);
    const owner = normalized(f.owner);
    const dueDate = normalized(f.dueDate);
    const issueUrl = normalized(f.issueUrl);
    followUps.push({
      ...(task !== '' ? { task } : {}),
      ...(owner !== '' ? { owner } : {}),
      ...(dueDate !== '' ? { dueDate } : {}),
      ...(issueUrl !== '' ? { issueUrl } : {}),
    });
  }
  const why = normalized(d.whyNoSecondApproval);
  const actions = normalized(d.actionsNote);
  const impact = normalized(d.impactNote);
  return {
    trigger: d.trigger,
    triggerDetail: normalized(d.triggerDetail),
    ...(type === 'AUTOMATION_STOP' && why !== '' ? { whyNoSecondApproval: why } : {}),
    ...(actions !== '' ? { actionsNote: actions } : {}),
    ...(impact !== '' ? { impactNote: impact } : {}),
    followUps,
  };
}

/** 검토 본문 검사. 문제가 있으면 화면 글, 없으면 null */
export function validatePostReviewConfirmation(d: PostReviewConfirmationDraft): string | null {
  if (d.assessment === '') return '정지가 적절했는지 골라 주세요';
  if (!(d.assessment in ASSESSMENT_LABELS)) return '고를 수 없는 판단입니다';
  const comment = textProblem('검토 의견', d.comment, true);
  return comment;
}

export function postReviewConfirmationBodyOf(d: PostReviewConfirmationDraft): PostReviewConfirmationBody | null {
  if (validatePostReviewConfirmation(d) !== null || d.assessment === '') return null;
  return { assessment: d.assessment, comment: normalized(d.comment) };
}

export interface PostReviewModeView {
  mode: PostReviewMode;
  reason?: string;
}

/**
 * 지금 계정이 이 보고서로 할 수 있는 일. 서버가 최종 판정하고, 이 값은 화면 장치다.
 * - 휴대폰은 보고서 보기만 한다(d5 §7.3 '명령 11 사후 검토 보고서 폼').
 * - 제출은 실행한 commander, 검토는 실행자가 아닌 commander다.
 * - 내 계정 ID나 실행자 계정 ID를 모르면 commander에게 제출을 열어 두고 서버 판정을 따른다.
 */
export function postReviewMode(o: { role: ConsoleRole; layout: ConsoleLayoutKind; raw: RawPostReview | null; myAccountId?: string | null }): PostReviewModeView {
  if (!o.raw) return { mode: 'closed' };
  if (o.raw.confirmedAt) return { mode: 'done' };
  if (o.layout === 'phone') return { mode: 'view', reason: '보고서 작성과 검토는 태블릿이나 데스크톱에서 합니다' };
  if (o.role !== 'commander') return { mode: 'view', reason: '사후 검토 보고서 작성과 검토는 총괄 책임자만 합니다' };
  const executorId = o.raw.executor.adminAccountId;
  const mine = o.myAccountId ?? null;
  const isExecutor = mine !== null && executorId !== undefined && executorId === mine;
  if (o.raw.submittedAt) {
    if (isExecutor) return { mode: 'view', reason: '실행한 분은 검토할 수 없습니다. 다른 총괄 책임자가 검토합니다' };
    return { mode: 'confirm' };
  }
  if (isExecutor || mine === null || executorId === undefined) return { mode: 'submit' };
  return { mode: 'view', reason: '명령을 실행한 총괄 책임자만 제출할 수 있습니다' };
}

/** 서버가 채우지 못한 칸(ops-svc STOP_IMPACT_KEYS)의 이름 */
const UNAVAILABLE_LABELS: Record<string, string> = {
  'execution.reauthAt': '재인증 시각',
  'impact.blockedHolds': '막은 좌석 선점',
  'impact.blockedPaymentAttempts': '막은 결제 접수',
  'impact.completedPayments': '정지 동안 끝난 결제',
  'impact.waitingDuringStop': '정지 동안 대기 인원',
  'impact.admissionTargets': '동시 예매 인원 변화',
  'impact.errorBudget': '허용한 실패 가운데 쓴 건수',
  'impact.preTurnAdmissions': '차례 전 입장',
  'impact.etaRatioP90': '예상 대기 시간 오차',
};
export const unavailableLabel = (key: string): string => UNAVAILABLE_LABELS[key] ?? '그 밖의 값';

/** unavailable 까닭을 화면 글로 바꾼다(0으로 그리지 않는다) */
export function unavailableReason(reason: string): string {
  if (reason === 'source-not-wired') return '세는 곳이 아직 없음';
  if (reason === 'not-recorded') return '기록 없음';
  if (reason === 'no-sample') return '그 시간의 값이 없음';
  if (reason === 'expired') return '값을 보관하는 기간이 지남';
  if (reason === 'source-unavailable') return '지금 읽지 못함';
  return '확인할 수 없음';
}

const people = (n: number): string => `${Math.round(n).toLocaleString('ko-KR')}명`;
const failures = (n: number): string => `${n.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}건`;

/** 서버가 센 정지 구간의 영향(제목과 글). 세지 못한 칸은 빠지고 unavailable에 까닭이 있다 */
export function impactLinesOf(impact: RawPostReview['impact']): { label: string; texts: string[] }[] {
  const { completedPayments, admissionTargets, errorBudget, preTurnAdmissions, etaRatioP90 } = impact;
  const lines: { label: string; texts: string[] }[] = [];
  if (completedPayments !== undefined) lines.push({ label: '정지 동안 끝난 결제', texts: [`${completedPayments.toLocaleString('ko-KR')}건`] });
  if (admissionTargets) {
    lines.push({ label: '동시 예매 인원 변화', texts: admissionTargets.length === 0 ? ['바뀐 회차 없음'] : admissionTargets.map((t) => `${people(t.before)} → ${people(t.after)}`) });
  }
  if (errorBudget) {
    lines.push({ label: '허용한 실패 가운데 쓴 건수', texts: errorBudget.map((b) => `${journeyLabel(b.journey)} ${failures(b.usedBefore)} → ${failures(b.usedAfter)}(허용 ${failures(b.allowed)})`) });
  }
  if (preTurnAdmissions !== undefined) lines.push({ label: '차례 전 입장', texts: [`${preTurnAdmissions}건`] });
  if (etaRatioP90 !== undefined) lines.push({ label: '예상 대기 시간 오차', texts: [`열에 아홉은 처음 보인 예상의 ${etaRatioP90.toFixed(1)}배 안에 들어감`] });
  return lines;
}
