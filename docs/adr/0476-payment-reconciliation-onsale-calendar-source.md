# ADR-0476: 운영 일일 대사의 온세일 창은 core-svc 온세일 오픈 일정에서 읽는다

- **상태**: 채택(추천 적용 2026-12-18, 소유자 결정 D18-1, FIX-daily-reconciliation-prod-2026-12-18 계획). [ADR-0404](0404-event-refund-onsale-window-deferral-source.md)가 일괄 환불 미루기에 고른 core-svc 내부 원천을 payment-svc 일일 대사도 쓴다.
- **관련**: [계획](../review/plans/FIX-daily-reconciliation-prod-2026-12-18.md), [ADR-0404](0404-event-refund-onsale-window-deferral-source.md), [ADR-0442](0442-onsale-window-shared-package.md), [ADR-0069](0069-ops-control-principles-audit-self-safety-alert-hygiene-wide-events.md) 결정 10, [ADR-0089](0089-leftover-values-senior-engineer-decisions.md), [ADR-0285](0285-mesh-port-allow-source-generated-policies.md) 결정 9, [docs/features/payment.md](../features/payment.md) §8·§11 P-T32, [docs/devops.md](../devops.md) §8.2, [docs/planning/03-policies-glossary.md](../planning/03-policies-glossary.md) POL-028, `docs/lanes/owner-decisions-2026-12-18.md` D18-1
- **관련 ID**: FR-047, POL-028, P-T32

## 맥락

- 일일 대사(`payment-reconciliation` 정비 일)는 매일 00:10~04시대(KST)에 결제사 거래와 내부 결제 원장을 맞춰 본다. 대형·중형 온세일 창([오픈 − 10분, 오픈 + 60분), T-10분~T+60분)에는 대사를 시작하지 않고 10분 [가정] 뒤 다시 깨며, 04시대에는 창 안이어도 시작한다(docs/features/payment.md §8, ADR-0089, POL-028).
- 그런데 그 창을 판정할 온세일 일정을 읽는 부품이 payment-svc에 없었다. 그래서 직접 `OnSaleCalendar`를 넘기지 않은 릴레이 조립은 운영(`PEAKET_ENV=prod`)에서 `payment-reconciliation` 정비 일을 아예 등록하지 않고 시작 때 경고 한 줄만 남겼다(`calendarMissingInProd`, 추천 적용 2026-11-09, BUILD_ORDER HOT-153). 운영에서 일일 대사가 꺼져 있다는 것은 ADR-0474 결과의 남은 점이기도 하다.
- 정본 docs/devops.md §8.2가 말하는 일정 파일(`ops-calendar/upcoming-onsales.json`)을 쓰는 쪽(ops-svc)은 아직 없다. 같은 내용(승인된 회차의 오픈 시각과 규모 등급)을 core-svc 내부 경로 `GET /internal/v1/events/onsale-opens?from&to`가 이미 낸다(취소 제외, `[from,to)`, 최대 200행, 내부 토큰 `InternalToken401Guard`, 응답 `{ items: [{ eventId, opensAt(ISO), scale(LARGE·MEDIUM·SMALL·null) }] }`).
- ADR-0404가 purchase-svc 일괄 환불 미루기에 같은 core-svc 내부 경로를 골랐고, 창 규칙은 공용 패키지 `@peaket/onsale-window`의 `onsaleWindowAt`으로 core-svc 공연예술통합전산망 재전송과 함께 쓴다(ADR-0442). payment-svc는 이미 core-svc 내부 HTTP를 `PEAKET_CORE_HTTP_URL`·`PEAKET_INTERNAL_TOKEN`으로 정산 원천·판매 중지 회차 읽기에 쓰고, 메시 `port-allow.yaml`의 core-svc REST 호출자에 payment-svc가 이미 있다(ADR-0285 결정 9의 payment-svc→core-svc 쌍).
- 소유자 결정 D18-1(2026-12-18): 운영 일일 대사를 출시 전에 연결해 켠다. 운영(`prod`) 릴레이에 온세일 일정 어댑터(`OnSaleCalendar`)를 붙이고, 일정 원천은 core-svc 내부 경로 `GET /internal/v1/events/onsale-opens`를 쓴다(ADR-0404 선례, 일정 파일 쓰는 쪽이 생기면 어댑터만 바꾼다).

## 결정

1. **원천과 어댑터**: payment-svc는 포트 `OnSaleCalendar`(`domain/ports.ts`)의 어댑터 `HttpCoreOnsaleCalendar`(`modules/payment/adapters/http-core-onsale-calendar.ts`)로 core-svc `GET /internal/v1/events/onsale-opens`를 읽는다. 공용 `createExternalHttpClient({ provider: 'core-svc', timeoutCapMs: 2_000 [가정], clock })`을 쓰고, `PEAKET_INTERNAL_TOKEN`이 있으면 머리 `x-peaket-internal-token`에 싣는다. 응답은 2xx이고 `items` 배열이며 각 항목의 `eventId`가 빈 값 아닌 문자열, `opensAt`이 ISO 순간 문자열(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$`, `Date.parse` 유한), `scale`이 `LARGE`·`MEDIUM`·`SMALL`·`null` 가운데 하나여야 한다. 아니면 던진다(비 2xx 오류 `onsale-opens-http-<status>`, JSON·모양 오류 `onsale-opens-response`, 연결 실패·시간 초과는 그 예외).
2. **창 판정**: 창은 공용 `@peaket/onsale-window`의 `onsaleWindowAt(opens, nowMs)`로 판정하고 대형·중형의 [오픈 − 10분, 오픈 + 60분)만 창으로 본다. 소형·규모 없음(null)은 창이 아니다. payment-svc는 `exceptEventId`를 쓰지 않는다(대사는 취소한 회차 자신을 빼는 대상이 아니다). `@peaket/onsale-window`를 payment-svc의 workspace 의존(`workspace:*`)에 더한다.
3. **읽기 주기와 범위**: 지금 시각 기준 앞뒤 2시간 [가정] 범위를 1분 [가정]마다 다시 읽고, 성공한 일정만 `nowMs`와 함께 프로세스 메모리에 둔다. 1분 안의 다음 `active(nowMs)`는 원천을 다시 부르지 않고 캐시한 일정으로 새 `nowMs`를 판정한다. 1분이 지났거나 시계가 뒤로 가면 다시 읽는다. 어댑터는 만들 때 요청하지 않고 처음 `active(nowMs)`가 불릴 때 읽는다.
4. **읽기 실패**: 원천을 읽지 못하거나 응답 꼴이 틀리면 어댑터는 삼키지 않고 던진다. 대사 실행기의 `#onSale`이 그 예외를 받아 `calendarUnavailable` 경고(`kind` `payment-reconciliation-calendar`, `code`) 한 줄을 남기고 일정 없음으로 본다(docs/features/payment.md §8, 기존 동작). 다시 읽기를 시작할 때 캐시를 비우고 실패는 기억하지 않으므로, 실패 뒤에는 마지막으로 성공한 일정으로 대신 판정하지 않고 다음 `active()`가 바로 다시 읽는다. ADR-0404가 purchase-svc에 정한 '마지막 일정으로 판정 + SEV3'와 다르다: payment §8은 일정을 읽지 못해도 대사를 막지 않고 경고만 남기므로, 낡은 일정으로 창을 대신 판정하면 오히려 지금 창을 잘못 넘길 수 있다.
5. **조립과 운영 켜기**: `relay-app.ts`의 `startPaymentRelay`는 `o.env ?? process.env`에서 `PEAKET_ENV`·`PEAKET_CORE_HTTP_URL`·`PEAKET_INTERNAL_TOKEN`을 읽는다. 명시 `onSaleCalendar` 옵션이 있으면 그것을 우선 쓰고, 없으면 `PEAKET_CORE_HTTP_URL`이 있을 때 `HttpCoreOnsaleCalendar`를 만들어 쓴다. 직접 일정을 넘기지 않았고 주소도 없는 운영(`PEAKET_ENV=prod`)은 지금처럼 `payment-reconciliation` 정비 일을 등록하지 않고 경고 한 줄을 남긴다. 그 밖의 환경(local·ci·demo)은 주소가 없으면 일정 없음으로 돌고 경고 한 줄을 남긴다. `PEAKET_CORE_HTTP_URL`은 `deploy/workloads/payment-svc/values.yaml` 최상위 `env`에 `http://core-svc:8080`으로 둔다. 공용 차트의 `peaket.commonEnv`가 이 최상위 `env`를 서비스 파드와 릴레이 파드에 함께 주고, `secretEnvFrom: payment-svc-secrets`도 릴레이에 함께 붙어 `PEAKET_INTERNAL_TOKEN`이 온다. 서비스 파드의 `start.ts`도 이미 이 이름을 정산 원천·판매 중지·정산 예정 작업 코어 클라이언트에 쓴다. 메시는 payment-svc를 core-svc REST 호출자로 이미 두어 새 규칙이 없다.
6. **환경 값 파일의 남은 몫**: 저장소의 `deploy/envs/prod`는 아직 비어 있다(README만). 승격 PR이 새 환경 값 파일을 만들 때 배치 값만 배포 단위 기본 값에서 이어받으므로(`tools/ci/promote-plan.mjs`, docs/devops.md §5.3), 운영 격리 값 파일(`deploy/envs/prod/payment-svc.yaml`)을 출시 때 쓸 때는 `env.PEAKET_CORE_HTTP_URL`(또는 `outboxRelay.env.PEAKET_CORE_HTTP_URL`)에 같은 주소를 넣고 릴레이(`outboxRelay.enabled`)를 켠다. 이 환경 값이 없으면 운영 릴레이는 여전히 주소 없음으로 대사를 켜지 않는다.

## 결과

- 좋은 점: 운영 payment 릴레이가 `PEAKET_ENV=prod`와 `PEAKET_CORE_HTTP_URL`을 받으면 `payment-reconciliation` 정비 일을 등록하고, 대형·중형 온세일 창([오픈 − 10분, 오픈 + 60분))에는 시작하지 않고 04시대에는 시작한다. 창 규칙은 일괄 환불·공연예술통합전산망 재전송과 같은 공용 `@peaket/onsale-window` 코드다.
- 좋은 점: 일정을 읽지 못하면 경고 한 줄(`payment-reconciliation-calendar`)과 함께 일정 없음으로 돌아 대사 자체를 막지 않는다. 어댑터 실패는 다음 부름에서 바로 다시 읽는다.
- 나쁜 점: payment-svc가 core-svc 내부 HTTP와 `@peaket/onsale-window` workspace 의존에 하나 더 기댄다. core-svc가 응답하지 않거나 200건 상한을 넘겨 400을 주면 대사는 창을 모른 채 시작할 수 있다(경고만 남는다). 오래된 일정으로 대신 판정하지 않는 것은 이 정본의 선택이다.
- 나쁜 점: 저장소의 운영 환경 값 파일이 아직 없어, 출시할 때 `PEAKET_CORE_HTTP_URL`을 운영 값에 넣고 릴레이를 켜는 몫이 남는다(결정 6). 배포 단위 기본 값에 더한 주소만으로는 승격 환경 파일이 이 값을 물려받지 않는다.
- 되돌리기: 스키마·마이그레이션·계약 변경이 없다. 운영 값에서 주소를 빼거나 코드를 되돌리면 prod 릴레이는 대사를 켜지 않는 예전 동작으로 돌아간다.
- 일정 파일(`ops-calendar/upcoming-onsales.json`)을 쓰는 쪽과 S3 연결이 생기면 같은 포트 `OnSaleCalendar`의 어댑터만 바꾸고 이 결정을 다시 본다.

## 다른 선택지

- **정본대로 일정 파일을 읽는다**: 파일을 쓰는 쪽(ops-svc)과 S3 연결이 없어 지금은 대사를 켤 수 없다. 포트를 두어 나중에 같은 포트의 어댑터만 바꾼다.
- **ADR-0404처럼 마지막으로 읽은 일정을 쓰고 SEV3를 낸다**: payment §8은 일정을 읽지 못하면 대사를 막지 않고 경고 한 줄만 남기므로, 낡은 일정으로 지금 창을 판정하면 창 안인데 대사를 시작하거나 창 밖인데 미루게 될 수 있다. 기존 `PaymentReconciliation.#onSale`이 던짐을 일정 없음으로 처리하는 계약을 그대로 쓴다.
- **ops-svc `control.settings`의 온세일 구간 신호를 빌려 쓴다**: 뜻이 로그 표본 비율이고 사람이 바꿀 수도 있어 다른 뜻에 묶으면 조용히 깨진다(ADR-0404와 같은 까닭).
- **주소가 없어도 운영에서 일정 없음으로 대사를 켠다**: 온세일과 겹치는 대사를 막으려는 기존 안전 규칙(코드 리뷰 M10)을 깨고 설정 누락을 조용히 지나간다.
- **core-svc에 대사 전용 경로나 gRPC를 새로 만든다**: 같은 원천과 같은 창 규칙을 이미 내는 경로가 있고 purchase-svc가 쓴다. 계약과 경로를 하나 더 둘 까닭이 없다.

## 확인

- P-T32 시험: `services/payment-svc/test/http-core-onsale-calendar.test.ts`(어댑터 요청·꼴·창 경계·캐시·실패)와 `services/payment-svc/test/relay-app.test.ts`(운영 주소 있음 대사 켜짐, 주소 없음 꺼짐, local·ci·demo 윈도우 없음), 회귀 `services/payment-svc/test/payment-reconciliation.test.ts`.
- 배포 값 시험은 `node --test "deploy/workloads/test/*.test.mjs"`(최상위 `env`와 `service.env` 이름 중복 금지·차트 렌더)로 본다.
