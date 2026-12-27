// 정산 유스케이스가 함께 쓰는 오류: 없음·상태 겹침, 도메인 오류(SettlementProblem)를 HTTP 오류로 바꾸기.
import { ProblemError } from '@peaket/platform';
import { SettlementProblem } from '../domain/settlement.js';

export const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
export const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof SettlementProblem) throw new ProblemError({ type: e.type, status: e.status, title: e.title });
    throw e;
  }
};

/** 조건부 전이가 지금 상태와 맞지 않았다(다른 전이가 먼저 썼다, ADR-0368 결정 2) */
export const stateConflict = () => new SettlementProblem('settlement-state-conflict', 409, '정산서 상태가 다른 처리와 겹쳤습니다');
export const errorReason = (e: unknown): string => (e instanceof Error ? `${e.name}:${e.message}`.slice(0, 200) : 'unknown');
