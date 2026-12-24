// Q-T59 ⑦ 예매 제한 계정이 섞인 입장 부하의 계획과 응답 가르기(docs/features/queue-admission.md §6 '예매 제한 확인'·Q-T59).
// k6 시나리오·준비 스크립트(합본 파드)·판정 도구·Node 시험이 같은 파일을 읽는다(node: 모듈을 쓰지 않는다).

/** 정본의 부하: 초당 1,000번호, 제한된 계정 1% */
export const SPEC_RATE = 1000;
export const RESTRICTED_EVERY = 100;

/** 번호 i의 계정이 제한 계정인가. 100명마다 한 명을 고르게 섞는다 */
export const isRestricted = (i) => i % RESTRICTED_EVERY === RESTRICTED_EVERY / 2;
/** 본구간 대기표가 시작하는 번호. 예열이 조금 더 돌아도 겹치지 않게 5초를 비운다(v1-entry.js와 같은 셈) */
export const mainOffset = ({ rate, warmS }) => rate * (warmS + 5);
/** 준비할 대기표 수. 도착률 실행기가 구간 끝에 더 시작할 수 있어 2초를 더 둔다 */
export const ticketNeed = (p) => mainOffset(p) + p.rate * (p.mainS + 2);

export const OUTCOMES = Object.freeze(['admitted', 'restricted', 'waiting', 'error']);

/** 문제 응답의 type은 짧은 이름이거나 그 이름으로 끝나는 주소다 */
export const slugOf = (type) => (typeof type === 'string' ? type.split('/').pop() : '');

/**
 * 응답 하나를 가른다: admitted(입장 토큰을 받음) · restricted(403 booking-restricted, 정상 거절) · waiting(200이지만 자리를 받지 못함) · error(그 밖 전부).
 * 그 답이 그 계정에 맞는지는 판정 도구가 정한다. 여기서는 계정 종류를 보지 않는다.
 */
export function outcomeOf(status, body) {
  if (status === 200 && body?.status === 'ADMITTED' && typeof body.admissionToken === 'string') return 'admitted';
  if (status === 200 && ['SOON', 'NOT_YET', 'VERIFYING'].includes(body?.status)) return 'waiting';
  if (status === 403 && slugOf(body?.type) === 'booking-restricted') return 'restricted';
  return 'error';
}
