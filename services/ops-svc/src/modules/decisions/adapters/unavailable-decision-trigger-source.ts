// 실제 계기 원천이 연결되기 전의 기본값(F-04-21, 계획 §3.5·§8 열린 질문 1).
// '규칙 없음(422)'으로 속이지 않고 '원천 없음(503 dependency-unavailable)'으로 닫힌다.
import type { DecisionTriggerSource } from '../domain/ports.js';

export class UnavailableDecisionTriggerSource implements DecisionTriggerSource {
  async verdictOf(): Promise<never> {
    throw new Error('계기 규칙 원천이 아직 연결되지 않았습니다');
  }
}
