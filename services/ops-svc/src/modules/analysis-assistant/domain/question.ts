// 질문 하나와 답(docs/features/analytics.md §8.6.1·§8.6.7·§8.6.9). 저장하는 답은 화면이 그대로 그리는 모양이다.
import type { FollowUpName } from './follow-ups.js';
import type { ReviewVerdict } from './pilot.js';
import type { ResultTable } from './result-table.js';
import type { Block } from './templates.js';
import type { TierTotalResult } from './tier-totals.js';
import type { Unit } from './units.js';

export const QUESTION_MAX = 500;
export const DAILY_LIMIT = 50;
/** 맡은 파드가 멈춘 질문을 실패로 보는 때. 저절로 다시 돌리지 않는다 */
export const STALE_MS = 120_000;
export const KEEP_DAYS = 90;
export const RESTATED_MAX = 120;

export type QuestionStatus = 'RUNNING' | 'ANSWERED' | 'ASK_BACK' | 'CANNOT_ANSWER' | 'UNAVAILABLE' | 'FAILED' | 'CANCELLED';
export type QuestionStep = 'UNDERSTANDING' | 'WRITING_SQL' | 'CALCULATING' | 'EXPLAINING';
export type Compare = 'none' | 'previous' | 'same_size' | 'words';
export type CannotReason = 'NO_DATA' | 'PERSON' | 'FORECAST' | 'UNRELATED' | 'NOT_CALCULATED' | 'TOO_BIG';

/** 무엇을 셈했는지. 이어 묻기와 고정한 차트가 이것을 다시 쓴다 */
export type Calculation =
  | { readonly kind: 'METRIC'; readonly metrics: readonly string[]; readonly compare: Compare }
  | { readonly kind: 'SQL'; readonly sql: string; readonly compare: Compare; readonly restated: string; readonly columns: readonly SqlColumn[] };

export interface SqlColumn {
  readonly name: string;
  readonly label: string;
  readonly unit: Unit;
}

export interface NamedMetric {
  readonly name: string;
  readonly label: string;
}

/** 답마다 보이는 것(§8.6.7). 모두 서버가 붙인다 */
export interface Provenance {
  readonly source: 'METRIC' | 'AI_SQL';
  /** 시범 동안 AI가 쓴 계산에 붙는 표지 */
  readonly needsCheck: boolean;
  readonly restated: string;
  readonly period: string;
  readonly closeStage: string;
  readonly asOf: string | null;
  readonly events: readonly string[];
  readonly conditions: readonly string[];
  readonly hasUntranslatedCondition: boolean;
  /** 등급으로 나눈 답에만 있다 */
  readonly tierTotals: TierTotalResult | null;
}

export interface Method {
  readonly metrics: readonly { readonly name: string; readonly label: string; readonly explain: string; readonly period: string; readonly hasSource: boolean }[];
  readonly sql: string | null;
}

export interface Answer {
  readonly provenance: Provenance;
  /** AI의 문장을 쓰지 못했으면 비어 있다 */
  readonly conclusion: string | null;
  readonly explanation: string | null;
  readonly blocks: readonly Block[];
  /** 이 결과로 그릴 수 있는 다른 모양 */
  readonly alternatives: readonly Block[];
  readonly table: ResultTable;
  readonly method: Method;
  readonly followUps: readonly FollowUpName[];
}

export interface AskBack {
  readonly question: string;
  readonly options: readonly string[];
}

export interface CannotAnswer {
  readonly reason: CannotReason;
  readonly missing: string | null;
  readonly instead: readonly NamedMetric[];
}

export type Outcome =
  | { readonly status: 'ANSWERED'; readonly answer: Answer; readonly calculation: Calculation }
  | { readonly status: 'ASK_BACK'; readonly askBack: AskBack }
  | { readonly status: 'CANNOT_ANSWER'; readonly cannot: CannotAnswer }
  | { readonly status: 'UNAVAILABLE' }
  | { readonly status: 'FAILED' };

export type Feedback = 'GOOD' | 'BAD';

/** AI를 부른 기록. 글은 남기지 않는다 */
export interface AiCall {
  readonly purpose: 'CHOOSE' | 'WRITE_SQL' | 'EXPLAIN';
  readonly model: string;
  readonly result: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicros: number;
  readonly tookMs: number;
}

/** 운영자가 고치고 살피는 데 쓰는 것(§16). 화면에는 보이지 않는다 */
export interface RunNotes {
  readonly calls: readonly AiCall[];
  readonly usedSqlWriter: boolean;
  readonly sqlRewrites: number;
  /** 규칙을 어겨 거절하거나 셈하지 못한 SQL과 까닭 */
  readonly refusedSql: string | null;
  readonly refusedReason: string | null;
  readonly pickedByServer: boolean;
}

export interface QuestionReview {
  readonly expected: string | null;
  readonly expectedAtMs: number | null;
  readonly expectedBy: string | null;
  readonly verdict: ReviewVerdict | null;
  readonly verdictAtMs: number | null;
  readonly verdictBy: string | null;
}

export interface Question {
  readonly questionId: string;
  readonly conversationId: string;
  readonly askedBy: string;
  readonly askedAtMs: number;
  readonly eventId: string;
  /** 개인정보를 가린 글 */
  readonly text: string;
  readonly status: QuestionStatus;
  readonly step: QuestionStep | null;
  readonly isPilot: boolean;
  /** 지시문과 모델의 판. 확인한 답은 같은 판끼리만 센다 */
  readonly aiVersion: string;
  readonly answer: Answer | null;
  readonly calculation: Calculation | null;
  readonly askBack: AskBack | null;
  readonly cannot: CannotAnswer | null;
  readonly feedback: Feedback | null;
  readonly review: QuestionReview;
  readonly finishedAtMs: number | null;
}

export interface Pin {
  readonly pinId: string;
  readonly ownerId: string;
  readonly title: string;
  readonly calculation: Calculation;
  readonly block: Block;
  /** 고정할 때 '확인 필요'가 붙어 있었는지. 표지는 고정한 차트에도 따라간다 */
  readonly needsCheck: boolean;
  readonly createdAtMs: number;
}
export const PINS_MAX = 50;
