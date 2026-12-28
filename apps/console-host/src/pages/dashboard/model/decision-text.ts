// 결정 기록(openapi DecisionRecord, analytics §10.2·§10.3)의 코드와 화면 글.
import type { DecisionRecord } from '@peaket/api-client/model';
import { conditionText, metricLabel } from './report-text';

export type DecisionKind = NonNullable<DecisionRecord['kind']>;
export type EvidenceStrength = NonNullable<DecisionRecord['evidenceStrength']>;
export type DecisionStatus = NonNullable<DecisionRecord['status']>;
export type CheckResult = NonNullable<DecisionRecord['checkResult']>;
export type PartnerResponse = NonNullable<DecisionRecord['partnerResponse']>;

export const KIND_TEXT: Record<DecisionKind, string> = {
  OPERATING_DEFAULT: '운영 기본값',
  PRODUCT: '제품 개선',
  SALES_POLICY: '판매 정책',
  BOT_POLICY: '봇 정책',
  PARTNER_RECOMMENDATION: '파트너 권고',
  TARGET: '목표 수치',
};
export const EVIDENCE_TEXT: Record<EvidenceStrength, string> = { WEAK: '약함(한 회차)', MEDIUM: '중간', STRONG: '강함' };
export const STATUS_TEXT: Record<DecisionStatus, string> = { AWAITING_CHECK: '확인 대기', CHECKED: '확인함', WITHDRAWN: '철회' };
export const STATUS_BADGE: Record<DecisionStatus, string> = { AWAITING_CHECK: 'badge badge-primary', CHECKED: 'badge badge-success', WITHDRAWN: 'badge' };
export const RESULT_TEXT: Record<CheckResult, string> = { MET: '달성', NOT_MET: '미달', INCONCLUSIVE: '판단 불가' };
export const RESULT_CLASS: Record<CheckResult, string> = { MET: 'slo slo-ok', NOT_MET: 'slo slo-breached', INCONCLUSIVE: 'slo slo-stale' };
export const RESPONSE_TEXT: Record<PartnerResponse, string> = { ACCEPTED: '받아들임', DECLINED: '받아들이지 않음', NONE: '답 없음' };

export const keysOf = <K extends string>(texts: Record<K, string>): K[] => Object.keys(texts) as K[];

/** '홀드 경합 패배율 50% 이하(다음 2회차 뒤 확인)' */
export function effectText(effect: DecisionRecord['expectedEffect']): string {
  if (!effect?.metric) return '—';
  // 목표 글을 읽지 못하면(다른 화면이나 도구가 남긴 기록) 적힌 그대로 보인다
  const goal = conditionText(effect.metric, effect.target) ?? effect.target ?? '';
  const when = effect.checkAfterEvents ? `(다음 ${effect.checkAfterEvents}회차 뒤 확인)` : '';
  return `${metricLabel(effect.metric)} ${goal}${when}`;
}

/** 거절 까닭(openapi /v1/ops/decisions의 Problem) */
export function decisionProblemText({ status, type }: { status: number; type?: string }): string {
  switch (type) {
    case 'trigger-deferred':
      return '데이터 품질이 판정 보류인 지표로는 결정을 기록할 수 없습니다';
    case 'decision-input-invalid':
      return '이 판에서 걸린 규칙이 아닙니다. 리포트를 다시 읽고 계기를 골라 주세요';
    case 'invalid-body':
      return '빠졌거나 너무 긴 칸이 있습니다. 필수 칸을 확인해 주세요';
    case 'decision-state-conflict':
      return '이미 확인했거나 철회한 결정입니다';
    case 'precondition-failed':
    case 'precondition-required':
      return '다른 사람이 먼저 고쳤습니다. 바뀐 내용을 확인한 뒤 다시 해 주세요';
    default:
  }
  if (status === 403) return '결정 기록은 commander만 남기고 고칠 수 있습니다';
  if (status === 404) return '이 결정을 찾을 수 없습니다. 목록을 다시 읽어 주세요';
  if (status === 503) return '리포트를 잠시 읽을 수 없어 기록하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  return '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}
