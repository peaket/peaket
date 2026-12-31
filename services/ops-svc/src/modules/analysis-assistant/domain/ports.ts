// 분석 도우미의 포트(docs/features/analytics.md §8.6). 어댑터는 이것만 안다.
import type { Evaluation, ReviewTally, ReviewVerdict, SqlMode } from './pilot.js';
import type { Feedback, Outcome, Pin, Question, QuestionStep, RunNotes } from './question.js';
import type { MonthSpend, TokenUse } from './spend.js';

// ── 분석 저장소 ──
export interface StoreRows {
  readonly columns: readonly { readonly name: string; readonly type: string }[];
  readonly rows: readonly (readonly unknown[])[];
}
export interface QueryOptions {
  /** 이 회차들의 줄만 보인다 */
  readonly eventIds: readonly string[];
  readonly params?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}
/** code는 저장소의 오류 번호다. 오류 글은 어댑터가 서버 기록에만 남긴다 */
export class AssistantStoreError extends Error {
  constructor(readonly code: number | null) {
    super(`분석 저장소 오류 ${code ?? '없음'}`);
    this.name = 'AssistantStoreError';
  }
}
export interface AnalyticsReader {
  query(sql: string, o: QueryOptions): Promise<StoreRows>;
  /** 저장소가 회차를 거르고 있는지. 거르지 않으면 모든 회차가 보이므로 도우미를 열지 않는다 */
  isGuarded(): Promise<boolean>;
}

// ── AI ──
/** AI에 보내는 것의 전부다. 여기 없는 것은 보내지 않는다 */
export interface AiRequest {
  /** 부를 때마다 같은 앞부분. 앞부분이 같아야 값이 준다 */
  readonly rules: string;
  readonly message: string;
  /** 고를 수 있는 답의 모양. 이름마다 JSON 스키마 하나 */
  readonly formats: readonly AiFormat[];
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
}
export interface AiFormat {
  readonly name: string;
  readonly description: string;
  readonly schema: Readonly<Record<string, unknown>>;
}
/**
 * BUSY 붐빔·서버 오류, TIMEOUT 시간 초과, UNUSABLE 빈 답·잘린 답·형식을 어긴 답, REFUSED 내용 심사, ACCOUNT 키·잔액·사용 한도.
 * ACCOUNT만 사람이 고쳐야 하는 일이라 다시 부르지 않고 알린다
 */
export type AiFailure = 'BUSY' | 'TIMEOUT' | 'UNUSABLE' | 'REFUSED' | 'ACCOUNT' | 'CANCELLED';
export type AiReply = { readonly ok: true; readonly format: string; readonly value: unknown; readonly tokens: TokenUse } | { readonly ok: false; readonly failure: AiFailure; readonly tokens: TokenUse };
export interface AiClient {
  readonly model: string;
  ask(request: AiRequest): Promise<AiReply>;
}

// ── 회차 이름 ──
export interface EventFacts {
  readonly eventId: string;
  readonly label: string;
  readonly productionName: string;
  readonly openAt: string;
  readonly startsAt: string;
  readonly closeStage: string;
  readonly asOf: string;
  readonly tiers: readonly string[];
  readonly sections: readonly string[];
}
export interface EventDirectory {
  /** 마감한 판이 없는 회차면 undefined다 */
  facts(eventIds: readonly string[], signal?: AbortSignal): Promise<readonly EventFacts[]>;
  /** 같은 공연의 바로 앞 회차 */
  previousOf(eventId: string): Promise<string | undefined>;
  /** 공연명이나 날짜에 이 말이 든 회차. 가까운 때부터 다섯까지 */
  find(words: string, except: string): Promise<readonly { readonly eventId: string; readonly label: string }[]>;
}

// ── 운영 DB ──
export class QuestionInProgressError extends Error {}
export interface AssistantAudit {
  readonly recordType: string;
  readonly recordId: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly nowMs: number;
}
export interface ConversationSummary {
  readonly conversationId: string;
  readonly firstQuestion: string;
  readonly lastAskedAtMs: number;
  readonly questions: number;
}
export interface QuestionStore {
  /** 대화가 없으면 만든다. 계정에 도는 질문이 있으면 QuestionInProgressError */
  create(q: Question, audit: AssistantAudit): Promise<void>;
  get(questionId: string): Promise<Question | undefined>;
  setStep(questionId: string, step: QuestionStep): Promise<void>;
  /** 도는 중일 때만 쓴다. 이미 멈췄으면 false고 아무것도 저장하지 않는다 */
  finish(questionId: string, outcome: Outcome, notes: RunNotes, nowMs: number): Promise<boolean>;
  /** 부를 때마다 쓴 돈을 더한다. 멈춘 질문의 돈도 센다 */
  addCost(questionId: string, spent: MonthSpend): Promise<void>;
  cancel(questionId: string, nowMs: number): Promise<boolean>;
  isRunning(questionId: string): Promise<boolean>;
  failStale(askedBeforeMs: number, nowMs: number): Promise<void>;
  /** 같은 대화에서 답을 낸 앞 질문들. 새것부터 */
  recent(conversationId: string, before: string, limit: number): Promise<readonly Question[]>;
  setFeedback(questionId: string, feedback: Feedback): Promise<void>;
  countSince(askedBy: string, sinceMs: number): Promise<number>;
  spentSince(sinceMs: number): Promise<MonthSpend>;
  conversationOwner(conversationId: string): Promise<string | undefined>;
  conversations(askedBy: string, limit: number): Promise<readonly ConversationSummary[]>;
  questionsOf(conversationId: string, limit: number): Promise<readonly Question[]>;
  purge(askedBeforeMs: number, limit: number): Promise<number>;
}

export interface ReviewStore {
  /** AI가 SQL을 써서 낸 답만. 확인하지 않은 것부터 */
  listSqlAnswers(limit: number): Promise<readonly Question[]>;
  setExpected(questionId: string, o: { expected: string; by: string; nowMs: number }, audit: AssistantAudit): Promise<boolean>;
  setVerdict(questionId: string, o: { verdict: ReviewVerdict; by: string; nowMs: number }, audit: AssistantAudit): Promise<boolean>;
  /** 이 판의 지시문과 모델로 낸 답만 센다. 고치면 처음부터 다시 센다 */
  tally(aiVersion: string): Promise<ReviewTally>;
}

export interface PinStore {
  create(pin: Pin): Promise<void>;
  list(ownerId: string): Promise<readonly Pin[]>;
  get(pinId: string): Promise<Pin | undefined>;
  delete(pinId: string, ownerId: string): Promise<boolean>;
}

export interface AssistantSettings {
  readonly version: number;
  readonly enabled: boolean;
  readonly sqlMode: SqlMode;
  /** 저절로 꺼졌으면 그 까닭 */
  readonly stoppedReason: string | null;
  /** 총괄 책임자 밖에서 시범에 더한 사람 */
  readonly pilotMembers: readonly string[];
  readonly reviewers: readonly string[];
  readonly evaluation: Evaluation | null;
  readonly changedAtMs: number | null;
}
export interface SettingsStore {
  get(): Promise<AssistantSettings>;
  /** version이 읽은 때와 같을 때만 쓴다 */
  save(next: AssistantSettings, audit: AssistantAudit): Promise<boolean>;
}

/** 내려받기처럼 저장소를 바꾸지 않는 일의 감사 */
export interface AssistantAuditLog {
  append(audit: AssistantAudit): Promise<void>;
}

/** 운영 사건(§16 '분석 도우미가 답하고 경계를 지킨다') */
export interface AssistantSignals {
  answered(event: Readonly<Record<string, string | number | boolean | null>>): void;
  /** 접속 키나 잔액처럼 사람이 고쳐야 하는 일 */
  accountProblem(provider: 'ROUTER' | 'SQL'): void;
  storeError(code: number | null): void;
}
