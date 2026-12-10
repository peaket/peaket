// 일괄 환불의 온세일 윈도우 미루기 판정(GAT-120 잔여, ADR-0404, ADR-0069 결정 10, POL-028, docs/devops.md §8.2 '배경 작업 미루기').
// 규칙의 정의는 공용 패키지 @peaket/onsale-window 한 곳에 있다(ADR-0442). 이 파일은 기존 공개 이름을 그대로 잇는 재수출만 한다.
// 대형·중형 온세일 윈도우 [오픈 − 10분, 오픈 + 60분)에는 새 묶음을 시작하지 않는다. 소형·규모 없는 회차는 미루지 않는다(ADR-0334 결정 3과 같은 규칙).
// 겹치거나 맞닿은 창은 하나로 잇고, 미루는 시간은 요청마다 이어서 최대 70분이다(겹친 창이 이어져도 그 뒤에는 보낸다 [가정]).
// 순수 함수만 둔다(시계·원천은 부르는 쪽이 준다).

export {
  ONSALE_DEFERRAL_MAX_MS,
  ONSALE_WINDOW_AFTER_MS,
  ONSALE_WINDOW_BEFORE_MS,
  onsaleDeferralOf,
  onsaleWindowAt,
  type OnsaleDeferral,
  type OnsaleDeferralDecision,
  type OnsaleOpen,
  type OnsaleScale,
  type OnsaleWindow,
} from '@peaket/onsale-window';
