// 재전송의 온세일 윈도우 미루기 판정(ADR-0433 결정 7, ADR-0069 결정 10, POL-028, docs/devops.md §8.2 '배경 작업 미루기').
// 규칙의 정의는 공용 패키지 @peaket/onsale-window 한 곳에 있다(ADR-0442). 이 파일은 기존 KOPIS_*·kopis* 공개 이름을 유지하는 별칭 재수출만 한다.
// 대형·중형 오픈의 창 [오픈 − 10분, 오픈 + 60분)에는 시도한 적 있는 날의 재전송 묶음을 시작하지 않는다. 겹치거나 맞닿은 창은 하나로 잇고,
// 미루는 시간은 날짜마다 첫 미룸 시작부터 이어서 최대 70분이다.

export {
  ONSALE_DEFERRAL_MAX_MS as KOPIS_DEFERRAL_MAX_MS,
  ONSALE_WINDOW_AFTER_MS as KOPIS_ONSALE_AFTER_MS,
  ONSALE_WINDOW_BEFORE_MS as KOPIS_ONSALE_BEFORE_MS,
  onsaleDeferralOf as kopisDeferralOf,
  onsaleWindowAt as kopisOnsaleWindowAt,
  type OnsaleDeferral as KopisDeferral,
  type OnsaleDeferralDecision as KopisDeferralDecision,
  type OnsaleOpen as KopisOnsaleOpen,
  type OnsaleWindow as KopisOnsaleWindow,
} from '@peaket/onsale-window';
