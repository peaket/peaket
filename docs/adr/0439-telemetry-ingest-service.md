# ADR-0439: 화면 텔레메트리 `/_t/*` 입구는 `services/telemetry-ingest`가 받고, OTel Collector는 추적·로그를 맡는다

- **상태**: 채택(2026-12-05, 감독 결정. 계획 [docs/review/plans/F-01-12-local.md](../review/plans/F-01-12-local.md) §5 A안, 시험 ID V-T56 ①~⑤). [ADR-0076](0076-observability-reference-alignment-collector-tiers.md)의 '게이트웨이 수집기' 문구를 이 서비스가 대신한다.
- **관련**: [docs/observability.md](../observability.md) §8·§11·§13, [docs/infra.md](../infra.md) §4.1, [docs/api/guidelines.md](../api/guidelines.md) §9, [docs/verification.md](../verification.md) V-T56, [docs/architecture.md](../architecture.md) §3.1, ADR-0145 결정 6, ADR-0271 결정 20
- **관련 ID**: F-01-12, OPS-070, V-T56 ①~⑤

## 맥락

- 정본은 화면 호스트 넷의 같은 출처 경로 `/_t/rum`·`/_t/csp`·`/_t/err`를 게이트웨이 수집기로 보내고, `RumSample` 판 2를 지표로 바꾸며, 사용자 식별값을 싣지 않는다고 정했다(docs/api/guidelines.md §9, docs/observability.md §6·§11, ADR-0145 결정 6).
- 지금은 브라우저 클라이언트와 계약만 있고, `/_t/*` 게이트웨이 라우트·수집기·`rum_*` 지표가 없다. OTel 게이트웨이 수집기는 trace/log 파이프라인만 있고 `RumSample` JSON 파서가 없다.
- OTel Collector 기성 구성으로는 계약 검사·히스토그램·앱/경로 카디널리티 상한·64KiB/405/413을 한 곳에서 시험하기 어렵다. core-svc 모듈에 두면 공개 익명 입력이 업무 서비스에 닿는다.

## 결정

1. **새 보조 서비스 `services/telemetry-ingest`가 `/_t/*`를 받는다.** 세 경로 POST, 미디어 타입별 파서, `RumSample` 계약 검사, 64KiB 상한, 앱·경로 검사, 프로세스 안 중복 제거, Prometheus `/metrics`를 맡는다. DB·Kafka·Sentry 저장소는 두지 않는다. OTel Collector는 추적·로그 파이프라인으로 남고, 이 서비스가 그것을 대체하지 않는다.
2. **응답은 204, 본문 없음.** 형식·계약 불일치는 204로 버리고 `result=invalid`를 센다. 다른 미디어 타입은 415, 64KiB 초과는 413, 세 경로의 비POST는 405(`Allow: POST`)다. 원본 확인이 틀리면 게이트웨이가 204로 버린다.
3. **게이트웨이는 `gw-fan`에 세 경로만 둔다.** `deploy/gateways/routes/gw-fan.yaml`의 `gw-fan-telemetry`가 수집기 Service로 보내고, `Cookie`·`Authorization`·원본 확인 머리를 지운다. `requestBuffer.limit: 64Ki`와 405 Lua를 둔다.
4. **앱 머리는 `x-peaket-origin-app`으로 보존·승격한다.** CloudFront가 `X-Peaket-App`을 덮어쓰므로, 게이트웨이 `mutations`가 ① `x-peaket-origin-app`을 지우고 ② `x-peaket-app` 값을 옮긴 뒤 ③ `x-peaket-app`을 지운다. Lua는 원본 확인이 맞을 때만 열거 값(`web`·`partner`·`console`·`scanner`)을 `x-peaket-app`으로 승격하고, 아니면 204로 버린다. 이 이름·차례는 docs/infra.md §4.1에 적는다.
5. **본문은 `RumSample` 하나 또는 배열을 받는다.** 배열은 `@peaket/telemetry` lite가 보내는 꼴, 하나는 검색 품질·원격 실패가 보내는 꼴이다. 빈 배열은 지표 없이 204다. `docs/api/guidelines.md` §9에 이 사실을 더한다.
6. **지표·라벨은 계획 §6을 정본으로 한다.** `rum_*`·`csp_violation_total`·`telemetry_ingest_*`를 내고, 앱·경로·기기 등급 라벨만 쓴다. 주소·쿼리·사용자 식별값·`attribution`은 라벨·로그에 쓰지 않는다. 앱마다 경로 라벨 200개 [가정] 상한을 두고 넘으면 `_other`로 모은다(docs/observability.md §8).
7. **`sampleRate`는 계약 검사만 하고 지표 값을 곱하지 않는다.** 검색 품질·원격 실패는 표본 없이 수를 싣는다. `/_t/err`는 봉투 수신·검사·수 세기까지이고, 실제 Sentry 전달은 SDK를 맡을 기능이 생길 때 정한다.
8. **T1은 Docker·kind 없이 단위·정적 시험까지다.** kind에서 브라우저 사건이 Prometheus 지표로 보이는 확인은 T2(`V-T56 ⑤`)다. CloudFront 화면 배포 넷·WAF 속도 제한은 F-09-4/INF-020(T3/T4)이다.

## 검토한 대안

| 대안 | 낫다 | 걸린다 | 판단 |
| --- | --- | --- | --- |
| core-svc `telemetry` 모듈 | 새 배포가 없어 가장 짧다 | 공개 익명 입력이 업무 서비스에 닿고 DB·Kafka·확장 수명에 묶인다 | 쓰지 않는다 |
| OTel Collector에 RUM 파서·지표 파이프라인 추가 | 정본 문구와 가장 가깝다 | 계약 검사·카디널리티 상한·64KiB/405를 Collector 설정만으로 시험하기 어렵고 로컬 kind 확인이 더 어렵다 | 쓰지 않는다 |
| 게이트웨이 Lua에서 직접 지표를 낸다 | 새 서비스가 없다 | Envoy Lua에 계약·히스토그램·중복 제거를 넣기 어렵고 게이트웨이 지연에 붙는다 | 쓰지 않는다 |
| `/_t/*`를 openapi에 넣는다 | 계약 검사가 쉽다 | ADR-0145 결정 6이 금지한다 | 쓰지 않는다 |

## 결과와 트레이드오프

- 공개 입력이 업무 서비스와 분리되고, `RumSample` 계약·상한·카디널리티를 단위 시험으로 고정할 수 있다. 기존 Prometheus 긁기를 그대로 쓴다.
- 남는 한계:
  - 프로세스 안 LRU 중복 제거만 있어 복제 사이 중복은 남는다.
  - `sampleRate` 보정이 없어 표본을 보낸 화면의 비율을 지표 값에 곱하지 않는다.
  - 실제 CloudFront 화면 배포 넷·WAF 속도 제한·Sentry 전달은 이 슬라이스 밖이다.
  - kind T2 전에는 BUILD_ORDER 판정(로컬 kind에서 사건이 지표로 보인다)을 통과하지 못하므로 F-01-12는 `일부 완료(T1)`다.

## 되돌릴 조건과 확인

- 확인: `services/telemetry-ingest/test/*`(V-T56 ①~④), `tools/ci/gateway-routes.test.mjs`·`deploy/gateways/test/*`(V-T56 ①), `node tools/ci/gateway-routes.mjs --check`, `python tools/doc-check/check_all.py`.
- 되돌릴 조건: kind T2에서 수집기 복제 사이 중복이 문제가 되면 공유 중복 저장소(Redis)나 게이트웨이 샘플링을 더한다. CloudFront가 `X-Peaket-App`을 더 이상 덮어쓰지 않으면 결정 4를 단순화한다. OTel Collector가 RUM 파서를 제공하면 결정 1을 다시 본다.
