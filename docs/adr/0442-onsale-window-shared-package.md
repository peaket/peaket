# ADR-0442: 온세일 미루기 규칙을 공용 패키지 `@peaket/onsale-window`로 모은다 (2026-12-05)

- **상태**: 채택(추천 적용, 2026-12-05, F-07-16 남긴 몫 G-4, 계획 `docs/review/plans/F-07-16-g34.md`). 동작·계약·화면·운영 값이 바뀌지 않는 내부 이동이라 소유자 결정이 아니라 감독이 맡은 기술 결정이다. 패키지 이름과 경계는 이 ADR이 정한다.
- **관련**: [ADR-0069](0069-ops-control-principles-audit-self-safety-alert-hygiene-wide-events.md) 결정 10, [ADR-0404](0404-event-refund-onsale-window-deferral-source.md), [ADR-0433](0433-kopis-daily-report-first-implementation.md) 결정 7, [docs/features/transfer-refund.md](../features/transfer-refund.md) §5 '온세일 윈도우 미루기'·§11 R-T53·R-T16, [docs/devops.md](../devops.md) §8.2 '배경 작업 미루기', [docs/architecture.md](../architecture.md) §3.1, [docs/planning/03-policies-glossary.md](../planning/03-policies-glossary.md) POL-028.
- **관련 ID**: FR-054, FR-055, R-T16, R-T53, POL-028.

## 맥락

- 일괄 환불의 새 묶음과 공연예술통합전산망 재전송은 같은 온세일 윈도우 규칙을 쓴다. 대형·중형 회차의 POL-028 온세일 창에는 새 묶음을 시작하지 않고, 겹치거나 맞닿은 창은 하나로 잇고, 첫 미룸부터 POL-028이 정한 상한 뒤에는 보낸다(ADR-0069 결정 10, POL-028).
- 이 규칙이 purchase-svc `src/modules/refund/domain/onsale-deferral.ts`(ADR-0404)와 core-svc `src/modules/kopis/domain/onsale-deferral.ts`(ADR-0433 결정 7)에 두 벌 있다. 값과 판정이 같고, purchase에만 취소한 그 회차 자신의 오픈을 빼는 `exceptEventId`가 있다.
- ops-svc `src/modules/commands/domain/onsale-window.ts`에도 같은 이름의 상수와 `inOnsaleWindow`가 있지만, 이는 회차 하나의 오픈 시각만 보는 명령 12 검증 규칙이다. 규모·겹친 창 잇기·미룸 상한을 다루지 않으므로 이 ADR의 대상이 아니다.
- 두 서비스는 서로의 모듈 내부를 가져올 수 없다(architecture §3.1, ESLint `restrict-private-import`). 공용 규칙은 작업 공간 패키지로만 함께 쓴다. `packages/shuffle`·`packages/search-normalize`가 같은 선례다.
- 두 벌이면 한쪽만 고쳐도 두 시험 모두 초록일 수 있다. F-07-16 계획 §6이 이 몫을 G-4로 남기며 "공용 패키지로 옮길지"를 감독 판단으로 올렸다.
## 결정

1. **패키지**: `packages/onsale-window`, 이름 `@peaket/onsale-window`를 만든다. 순수 TypeScript이고 런타임 의존성이 없다. 게시하지 않고 `workspace:*`로만 잇는다(ADR-0165).
2. **공개 인터페이스**: 중립 이름 `ONSALE_WINDOW_BEFORE_MS`·`ONSALE_WINDOW_AFTER_MS`·`ONSALE_DEFERRAL_MAX_MS`, `OnsaleScale`·`OnsaleOpen`·`OnsaleWindow`·`OnsaleDeferral`·`OnsaleDeferralDecision`, `onsaleWindowAt(opens, nowMs, exceptEventId?)`·`onsaleDeferralOf(prev, window, nowMs)`를 둔다. 값은 POL-028·ADR-0069 결정 10이 정본이고 패키지는 그 값을 한 번만 구현한다.
3. **두 서비스**: 각 서비스의 도메인 파일은 패키지에서 재수출하는 얇은 파일로 바꾼다. purchase는 기존 이름을 그대로, core는 `KOPIS_*`·`kopis*` 별칭을 유지한다. 두 모듈의 `index.ts`와 호출자는 바꾸지 않는다.
4. **시험**: 규칙의 전수 시험(경계·잇기·상한·새 창·`exceptEventId`)은 패키지가 가진다. 두 서비스에는 패키지를 실제로 읽는지 보는 짧은 시험과, 규칙 정의가 패키지 밖에 다시 생기면 빨개지는 정적 가드를 둔다. 기존 R-T53 ①~③·R-T16 ⑦ 시험은 이름과 단언을 그대로 두고 회귀를 확인한다.
5. **경계**: 동작·계약·DB·환경 값·경보를 바꾸지 않는다. 마이그레이션·계약 생성·게이트웨이 경로가 없다. 새 패키지는 빌드가 서비스보다 먼저 돌도록 turbo의 `^build` 순서를 그대로 쓴다.

## 결과

- 온세일 미루기 규칙이 한 곳에만 있어, POL-028이나 그 상한이 바뀔 때 두 서비스가 갈라지지 않는다.
- 새 작업 공간 패키지 하나와 잠금 파일 갱신, 패키지 빌드 순서가 늘어난다. 두 서비스의 의존성 선언이 하나씩 늘어난다.
- 패키지 이름이 공개 경계가 된다. 다른 배경 작업(일괄 환불·파트너 웹훅·광고 알림)이 같은 규칙을 쓰더라도 서비스 내부를 가져오지 않고 이 패키지를 쓴다.

## 다른 선택지

| 대안 | 고르지 않은 이유 |
| --- | --- |
| 두 벌을 그대로 둔다 | 이번 G-4가 없애려는 문제다. 한쪽만 고친 결함을 다른 쪽 시험이 가릴 수 있다 |
| purchase-svc가 core-svc 모듈을 가져온다 | 서비스끼리 내부를 가져오는 역방향 의존이고 ESLint가 막는다. 한 서비스의 배포·장애가 다른 서비스 컴파일에 닿는다 |
| `@peaket/validation`의 새 하위 경로로 넣는다 | 이 패키지는 요청·응답 Zod 스키마와 검사 규칙의 자리다. 운영 창 판정은 검사 규칙이 아니다 |
| `@peaket/platform`에 넣는다 | 플랫폼은 서버 공용 뼈대(계측·오류·제어·정비)이고 업무 규칙을 두지 않는다. 모든 서비스가 업무 규칙을 싣게 된다 |
| 새 패키지 없이 함수 하나를 복사해 두고 시험으로 같은 값을 본다 | 시험은 같은 값을 보지만 구현이 둘이라 한쪽만 고치는 결함을 막지 못한다 |

## 되돌릴 조건

- 두 작업이 같은 이름의 창 규칙을 쓰지만 서로 다른 값을 가져야 한다면(예: 재전송과 다른 작업의 상한이 다름), 공용 함수에 서비스별 분기를 넣지 않고 입력 파라미터나 별도 함수로 나눈다. 그래도 한 패키지에 둘 수 없으면 새 ADR로 패키지를 나눈다.
- 패키지 수가 부담이 되면 업무 규칙 패키지를 더 넓은 하나로 합치는 새 ADR을 쓴다. 이 ADR을 조용히 넓히지 않는다.
