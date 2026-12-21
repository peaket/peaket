# ADR-0483: 좌석 선택 화면에 예매 세션 남은 시간과 홀드 남은 시간을 함께 보인다

- **상태**: 채택(2026-12-18, 로컬 데모 수동 검수).
- **관련**: [docs/frontend.md](../frontend.md) §5.2, [docs/design/d5-screen-blueprint.md](../design/d5-screen-blueprint.md) §5.10, [docs/review/three-clocks-time-budget-design.md](../review/three-clocks-time-budget-design.md) §6.1, `apps/web/src/_pages/seats/ui/SeatsLive.tsx`·`LiveSummary.tsx`, `apps/web/src/_pages/seats/model/live.ts`, `apps/web/src/shared/lib/hold-clock.ts`, ADR-0408, ADR-0482.
- **관련 ID**: FR-009, SCR-010, CMP-014, CMP-025, FE-T32.

## 맥락

- 입장 확정 응답은 구매 세션 만료 시각(`purchaseSessionExpiresAt`)을 싣고, 계약 설명도 화면이 남은 구매 시간 표시에만 쓰도록 정하고 있다. 세 시계 설계 문서는 좌석 화면에서 세션 남은 시간과 홀드 남은 시간을 분리해 보이라고 정했다.
- 실제 좌석 화면은 홀드 성공 뒤에야 머리의 홀드 타이머를 보여 주었고, 그마저도 고정되지 않은 머리에 있어 스크롤하면 사라졌다. 홀드 전에는 남은 시간이 전혀 보이지 않았다.
- 로컬 데모에서 좌석 홀드가 실패하면 홀드 타이머도 뜨지 않아 사용자는 남은 시간 표시 자체가 없는 것으로 보았다.

## 결정

1. **예매 세션 남은 시간을 요약 띠에 항상 보인다.** `SeatsLive`는 `peaket.admission.{eventId}`의 `purchaseSessionExpiresAt`을 읽어 1초마다 `browserClock().now()`(서버 시각 보정 시계) 기준 남은 시간을 계산하고, `purchaseClock`으로 `예매 M:SS`(낭독 이름 `남은 예매 시간 M분 S초`)를 만든다. 응답 값이 없거나 틀리면 입장 토큰의 `exp`, 그것도 없으면 받은 때 + 45분 [가정]으로 맞춘다. 만료 여부의 최종 판단은 기존처럼 서버의 401·4401이 정한다.
2. **홀드 성공 뒤에는 홀드 남은 시간을 같은 요약 띠에 함께 보인다.** 기존 머리 타이머는 유지하고, `LiveSummary`에도 `holdClock`의 `홀드 M:SS`를 함께 둔다. 두 값은 하나의 타이머로 합치지 않고 각각 `role="timer"`와 이름표로 구분한다.
3. **남은 시간이 1분 이하이면 두 타이머 모두 warning 색을 쓴다.** 홀드 1분 전 안내 문구와 낭독은 기존 규칙을 유지한다.
4. **요약 띠는 고정된다.** 이미 `sticky bottom-0`인 하단 띠에 타이머를 두어 스크롤 위치와 관계없이 남은 시간이 보이게 한다.

## 버린 선택

- **머리 타이머 하나에 세션·홀드 시간을 번갈아 표시한다**: 두 제한은 의미와 끝나는 때가 달라 사용자가 어느 시간이 줄어드는지 헷갈린다.
- **기기 시계(`Date.now()`)만 쓴다**: 기기 시계가 틀리면 남은 시간이 어긋난다. 대기실이 저장하는 서버 보정값을 쓰는 `browserClock`을 쓴다.
- **25분을 화면에 표시한다**: ADR-0408대로 25분은 서버 지표에만 두고, 화면에는 남은 예매 시간과 최대 체류 기준 20분 경고 문구만 쓴다.

## 결과

- 좌석 선택 화면을 열자마자 예매 세션 남은 시간이 보이고, 홀드 뒤에는 예매 시간과 홀드 시간이 나란히 보인다. 스크롤해도 요약 띠에서 두 시간을 볼 수 있다.
- 시험은 `hold-clock.test.mjs`(두 타이머 문구·경고 색), `live.test.mjs`(만료 시각 선택 우선순위)가 본다.
- 문서: `docs/frontend.md` §5.2, `docs/design/d5-screen-blueprint.md` §5.10.
