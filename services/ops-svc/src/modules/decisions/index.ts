// 결정 기록 모듈 공개 면(F-04-21-close). AppModule이 저장소·조립 모듈과 리포트 연결 어댑터를 가져간다.
export { DecisionsModule, type DecisionsModuleDeps } from './decisions.module.js';
export { DecisionRecords, DECISION_CREATED, DECISION_PAGE_DEFAULT, DECISION_UPDATED, type DecisionActor, type DecisionPage } from './application/decision-records.js';
export { PartnerRecommendations, type PartnerAnswer, type PartnerRecommendationView } from './application/partner-recommendations.js';
export { MemoryDecisionStore } from './adapters/memory-decision-store.js';
export { DrizzleDecisionStore } from './adapters/db/drizzle-decision-store.js';
export { ReportTriggerSource, reportDecisionLookup } from './adapters/report-links.js';
export * from './domain/decision.js';
export * from './domain/ports.js';
