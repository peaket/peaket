// 결정 기록 모듈의 공개 파일(F-04-21, OPS-250, 계획 §3.1).
// 도메인·포트·메모리 어댑터·리포트용 순수 함수만 공개한다. 조립(DecisionsModule)은 AppModule이 decisions.module.ts를 직접 읽는다.
// DrizzleDecisionStore는 얇은 앞단이라 무거운 drizzle-orm·플랫폼을 첫 호출까지 읽지 않는다.
export {
  DECISION_STAGES,
  createDecision,
  decisionEtag,
  decisionProblem,
  decisionViewOf,
  decodeDecisionCursor,
  encodeDecisionCursor,
  parseIfMatch,
  patchedDecision,
  triggerProblemOf,
  validateNewDecision,
  DECISION_UUID,
  type CheckResult,
  type DecisionExpectedEffect,
  type DecisionKind,
  type DecisionPatch,
  type DecisionRecord,
  type DecisionStage,
  type DecisionStatus,
  type DecisionView,
  type EvidenceStrength,
  type NewDecision,
  type PartnerResponse,
  type TriggerVerdict,
} from './domain/decision.js';
export {
  DECISION_STORE,
  DECISION_TRIGGER_SOURCE,
  DecisionProblem,
  type DecisionClock,
  type DecisionIdempotency,
  type DecisionListFilter,
  type DecisionProblemType,
  type DecisionStore,
  type DecisionTriggerSource,
} from './domain/ports.js';
export { MemoryDecisionStore } from './adapters/memory-decision-store.js';
export { MemoryDecisionTriggerSource } from './adapters/memory-decision-trigger-source.js';
export { UnavailableDecisionTriggerSource } from './adapters/unavailable-decision-trigger-source.js';
export { DrizzleDecisionStore } from './adapters/db/drizzle-decision-store.js';
export { decisionChecksOf, withDecisionIds, type DecisionCheckView } from './application/decision-report-view.js';
