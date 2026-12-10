# 기능 계획: F-01-12-local — 화면 텔레메트리 입구·수집기 로컬 몫

- **무엇**: `F-01-12`(OPS-070의 남은 몫) 가운데 Docker·kind 없이 지금 할 수 있는 **T1 몫**만 계획한다. 화면 호스트 넷의 같은 출처 `/_t/rum`·`/_t/csp`·`/_t/err`가 게이트웨이를 지나 수집기에 닿고, 수집기가 계약을 검사해 Prometheus 지표로 내놓는 데까지다. **T2 판정(로컬 kind에서 브라우저 사건이 지표로 보인다)은 이 계획에 넣지 않는다**.
- **바탕**: `D:/ticketpass-opencode-F-01-12`, 가지 `feature/lane1-F-01-12`, 기준 `origin/develop` `34f83b34c`(2026-12-05). 이 계획 커밋은 문서 한 파일만 바꾼다.
- **한 줄 결론**: 지금은 `/_t/*` 라우트도, 그 경로를 받는 수집기도, `rum_*`·`csp_violation_total` 지표도 없다. 로컬-나우는 ① 게이트웨이 원천·생성기·Lua, ② 작은 수집기 모듈(계약 검사·64KiB·지표), ③ 단위·정적 시험까지다. **이 몫만으로는 BUILD_ORDER 판정을 통과할 수 없다.** kind 몫을 따로 남기고 F-01-12를 완료로 바꾸지 않는다.

## 1. 정본 자리

| 자리 | 이 계획이 쓰는 부분 |
| --- | --- |
| `docs/api/guidelines.md` §9 '브라우저 텔레메트리 입구'(257~261행) | 세 경로, POST 전용, CloudFront의 `X-Peaket-App`, 게이트웨이의 쿠키·`Authorization` 제거, 64KiB, 형식 불일치 폐기, openapi 제외 |
| `docs/observability.md` §11(713~742행), §1(103~105행), §5(464행) | 수집 경로·표본·보관, 게이트웨이 수집기의 역할, CSP 위반 지표 |
| `docs/frontend.md` §5.16(1563~1605행) | `RumSample` 판 2, 보내기(`keepalive`·`credentials: omit`·`referrerPolicy: no-referrer`), Prometheus 이름과 라벨, CSP·오류 터널 |
| `docs/infra.md` §4.1(358·382~384행) | CloudFront 화면 배포의 `/_t/*` 캐시 동작, 원본 확인 머리, 들어올 때 지우고 넣는 머리, 405·413 |
| `docs/api/asyncapi.yaml` `RumSample`(679~700행) | 본문 계약(판 2, 필수 칸, `counters` 열거) |
| `docs/security/asvs/frontend.md` 3.4.7·14.2.3·16.2.3·16.2.5·16.3.4 | CSP 보고 위치, 식별값 미전송, 세 경로만, 쿠키·인증 머리 제거, 오류 기록 |
| ADR-0145 결정 6 | `/_t/*` 계약을 guidelines §9에 두고 openapi에 넣지 않는다 |
| ADR-0076 결정 1·2·5 | 수집기 셋, 지표는 Prometheus가 긁는다, 브라우저 경로·표본·64KiB |
| ADR-0079 결정 13·15 | 화면 넷 모두 gw-fan 텔레메트리 입구, `RumSample` 판 2·Sentry 터널 |
| ADR-0271 결정 20 | 검색 품질 수는 `RumSample.counters`로, 검색어는 싣지 않는다 |
| ADR-0361 결정 5 | `remote_load_failed_total{remote,reason}`도 같은 `counters`로 |
| ADR-0414 결정 7 | 검색 품질 사건을 지표로 바꾸는 수집기는 OPS-070 몫 |
| `docs/BUILD_ORDER.md` F-01-12 행·OPS-070 단계 줄 | 판정은 '로컬 kind에서 지표로 보인다'. 단계 줄은 이 행이 끝날 때 체크 |

## 2. 지금 있는 것 / 없는 것

| 정본 요구 | 지금 | 자리 |
| --- | --- | --- |
| `/_t/rum` 보내기 | 있다. `@peaket/telemetry` lite는 `RumSample` 배열을, 검색 품질·원격 실패는 표본 하나를 보낸다 | `packages/telemetry/src/lite.ts`, `apps/web/src/widgets/app-shell/model/search-quality.ts`, `apps/console-host/src/shared/lib/remotes/remote-failures.ts` |
| 본문 계약 | 있다. asyncapi `RumSample` 판 2와 생성 Zod(`.strict()`) | `docs/api/asyncapi.yaml`, `packages/contracts/src/gen/asyncapi/model/rumSample.zod.ts` |
| CSP 보고 위치 | 헤더는 있다(`Reporting-Endpoints: csp="/_t/csp"`). 관제 미리보기 서버는 POST를 204로 받고 버린다(지표 없음) | `packages/config/headers/security-headers.mjs`, `apps/console-host/scripts/preview-server.mjs` |
| `/_t/err` | 보내는 SDK도 받는 곳도 없다. F-01-2가 '맡을 기능 없음'으로 남겼고 V-T39 ②도 다른 단계다 | `docs/review/plans/F-01-2.md`, `docs/review/ledger/verification.md` |
| 게이트웨이 `/_t/*` | 없다. 원천·생성 파일 어디에도 `/_t/`가 없고, 생성기는 openapi 작업과 원천 라우트만 읽는다(고정 목록 미구현) | `tools/ci/gateway-routes.mjs`, `deploy/gateways/` |
| CloudFront 화면 배포 | 없다. 저장소의 CloudFront는 스테이징 팬 배포 하나뿐이고, 화면 넷의 동작·원본 확인 헤더·앱 값은 F-09-4/INF-020 몫이다 | `infra/stacks/staging/edge.tf`, `docs/infra.md` §4.1 |
| 원본 확인·앱 머리 | 원본 확인 Lua는 있으나, `ClientTrafficPolicy`가 `x-peaket-app`을 먼저 지워 CloudFront 값을 쓸 수 없다. 보존·승격 규칙이 없다 | `deploy/gateways/00-common.yaml`, `deploy/gateways/gw-fan.yaml` 66~95행 |
| 수집기 | 없다. OTel 게이트웨이 수집기는 trace/log 파이프라인만 있고, `RumSample` 파서·지표 파이프라인이 없다. 로컬 kind에는 OTel 수집기 자체도 없다 | `deploy/platform/observability/collector/gateway.yaml` 8행, `deploy/local/observability.yaml` |
| `rum_*`·`csp_violation_total`·검색 지표 | 코드에 없다. 문서에 이름만 있다 | `docs/frontend.md` §5.16, `docs/observability.md` §5·§11, `docs/features/search.md` §11 |
| 상한·405·413 | `/_t/*` 라우트가 없어 없다. 웹훅 경로에만 `requestBuffer` 64Ki·413 선례가 있다 | `deploy/gateways/gw-partner.yaml` 717~756행, `deploy/gateways/test/limits-errors.test.mjs` |
| 로컬 Prometheus 긁기 | 있다. 공용 차트의 관리 포트 9464·`prometheus.io/scrape` 주석을 로컬 Prometheus가 5초마다 긁는다 | `deploy/charts/peaket-service`, `deploy/local/observability.yaml` |

## 3. 선택한 로컬-나우 몫과 비목표

### 3.1 하는 것(T1)

1. **수집기 모듈(가칭 `services/telemetry-ingest`)**: `POST /_t/rum`·`/_t/csp`·`/_t/err` 처리, 미디어 타입별 파서, `RumSample` 계약 검사, 64KiB 상한, 앱·경로 검사, 중복 제거, Prometheus 지표 등록. DB·Kafka·Sentry 저장소는 두지 않는다. `package.json`·`tsconfig`·`vitest.config.mjs`·`Dockerfile`은 구현 담당이 F-01-1 꼴로 만든다(시험 담당은 시험 파일만 쓴다).
2. **게이트웨이 원천·생성기**: `gw-fan` 원천에 세 경로 POST 라우트를 더하고, `tools/ci/gateway-routes.mjs`가 openapi에 없는 고정 경로 목록을 생성하도록 한다. 라우트는 수집기 Service로 보내고 `Cookie`·`Authorization`을 지운다.
3. **게이트웨이 정책·Lua**: 64KiB `requestBuffer`, `/_t/*` 비POST 405, 원본 확인이 맞을 때만 `X-Peaket-App`을 `x-peaket-app`으로 승격, 원본 확인이 틀리면 전달하지 않고 204로 버린다.
4. **단위·정적 시험**: 수집기 파서·지표, 게이트웨이 라우트·정책·Lua 설정, 생성기 고정 목록. Docker·kind 없이 돈다.
5. **문서 빈칸 정리**: §14의 열린 질문 가운데 구현 전에 정해야 하는 작은 세부는 추천안으로 정하고, 방향을 바꾸는 것은 감독에게 묻는다.

### 3.2 하지 않는 것(비목표)

| 하지 않는 것 | 까닭·갈 곳 |
| --- | --- |
| kind 수집기 배포·생성 라우트 적용·브라우저→Prometheus 확인 | Docker·kind가 없다. T2(§12) |
| CloudFront 화면 배포 넷의 캐시 동작·원본 확인 헤더·앱 값 | 저장소에 화면 배포 원천이 없다. F-09-4/INF-020(T3/T4) |
| WAF IP당 속도 제한 | CloudFront 웹 ACL·AWS 계정 몫(T3/T4) |
| Sentry 브라우저 SDK와 `/_t/err` 실제 전달 | F-01-2가 '맡을 기능 없음'으로 남겼다. 이 몫은 봉투 수신·검사까지 |
| `sampleRate` 보정·원본 사건 저장 | 정본에 계산 규칙이 없다. 들어온 수를 그대로 센다(§14 Q6) |
| 수집기 복제 사이의 분산 중복 제거 | 프로세스 안 LRU만 둔다. 남는 한계로 적는다 |
| 경보 규칙·대시보드 | F-01-10/F-01-5 몫. 지표 이름·라벨까지만 |
| openapi에 `/_t/*` 추가 | ADR-0145 결정 6이 금지한다 |

## 4. 끝점·머리·한도(정본 값)

| 경로 | 메서드 | `Content-Type` | 본문 | 성공 | 실패 |
| --- | --- | --- | --- | --- | --- |
| `/_t/rum` | POST | `application/json` | `RumSample` **하나 또는 배열**(빈 배열은 지표 없이 204). 배열은 `@peaket/telemetry`가 보내는 꼴, 하나는 검색 품질·원격 실패가 보내는 꼴 | 204, 본문 없음 | 형식·계약 불일치: 204로 버리고 `result=invalid`; 415 다른 타입; 413 64KiB 초과; 405 다른 메서드 |
| `/_t/csp` | POST | `application/reports+json`(Reporting API 배열) 또는 `application/csp-report`(옛 Safari·Chrome 꼴 객체) | CSP 보고. 배열 원소의 `type`은 `csp-violation`, `body.effectiveDirective`/`violatedDirective`를 쓴다 | 204, 본문 없음 | 위와 같다. 주소·문서 주소는 라벨에 쓰지 않는다(로그를 남길 때도 쿼리·조각을 지운다) |
| `/_t/err` | POST | `application/x-sentry-envelope`(Sentry 봉투) 또는 `text/plain`(sendBeacon 대체) | Sentry envelope: 첫 줄 머리 JSON, 이어 붙는 항목 머리·길이·본문 | 204, 본문 없음 | 봉투 꼴이 아니면 204로 버리고 `result=invalid`; 415 다른 타입; 413; 405 |

- **공통 상한**: 65,536바이트(64KiB). 게이트웨이는 `requestBuffer.limit: 64Ki`(기본 `BufferAndLimit`)로 413 고정 Problem을 내고, 수집기도 `@BodyLimit(65_536)`으로 같은 값을 지킨다. Fetch의 keepalive 요청 합계 상한과 같은 값이다.
- **공통 머리**: CloudFront가 `x-peaket-origin-verify`와 `x-peaket-app`(web·partner·console·scanner)을 붙인다. 게이트웨이는 원본 확인이 맞을 때만 앱 값을 믿고, `Cookie`·`Authorization`·원본 확인 머리·보존용 앱 머리를 지운 뒤 넘긴다.
- **앱 머리 보존(추천)**: `x-peaket-app`은 `earlyRequestHeaders`가 먼저 지운다. gw-fan의 차례 있는 `mutations`에서 ① `x-peaket-origin-app`을 지우고 ② `x-peaket-app` 값을 `x-peaket-origin-app`으로 옮긴 뒤 ③ `x-peaket-app`을 지운다. Lua는 `verified`일 때만 `x-peaket-origin-app`이 열거 값인지 보고 `x-peaket-app`으로 승격하며, 아니면 204로 버린다. 이 이름·차례는 `docs/infra.md` §4.1에 더해야 한다(§14 Q3).
- **메서드**: 세 경로만 POST다. 같은 경로의 다른 메서드는 공통 Lua가 405 고정 Problem(`Allow: POST`)으로 답한다. 허니팟 GET은 걸리지 않도록 경로 셋을 **정확히** 비교한다.
- **캐시·CORS**: 캐시하지 않는다. 수집기 응답은 `Cache-Control: no-store`, 본문 없음. 같은 출처라 CORS·사전 요청이 없고, 이 라우트에 CORS·CSRF 정책을 걸지 않는다.
- **원본 확인 실패**: 403이 아니라 204로 버린다. 공개 경로에서 값의 맞고 틀림을 알려 줄 이유가 없다. 버린 수는 게이트웨이 접근 로그(204)로만 본다.
- **식별값**: 본문에 사용자 식별값을 싣지 않는다. 수집기는 본문을 로그에 남기지 않고 지표 라벨만 만든다. `attribution`은 계약 검사만 하고 지표·로그에 쓰지 않는다.

## 5. 수집기 자리: 선택지와 추천

정본은 '게이트웨이 수집기'를 OTel Collector로 부르지만(`docs/planning/03` 용어), 저장소에는 `RumSample` JSON을 읽어 Prometheus 지표로 바꾸는 수신기·처리기가 없다. OTel Collector 기성 구성으로는 계약 검사·히스토그램·카디널리티 상한을 만들 수 없어, 자리를 새로 정해야 한다.

| 안 | 무엇 | 장점 | 한계 |
| --- | --- | --- | --- |
| **A. 작은 보조 서비스 `services/telemetry-ingest`(추천)** | 서비스 뼈대로 세 경로를 받고 관리 포트 `/metrics`를 낸다. 관측 네임스페이스 Deployment 3복제 또는 게이트웨이 수집기 사이드카 | 공개 입력을 업무 서비스와 격리한다. 계약 검사·상한·카디널리티를 단위 시험으로 고정한다. 기존 Prometheus 긁기를 그대로 쓴다. DB·Kafka가 없다 | 서비스·배포·이미지·NetworkPolicy가 는다(§12). 정본의 'OTel Collector' 문구와 다르다 |
| B. `core-svc` 모듈 | core-svc에 `telemetry` 모듈을 더한다 | 새 배포가 없어 kind까지 가장 짧다 | 공개 익명 입력이 업무 서비스에 닿고 DB·Kafka·확장 수명에 묶인다. 바운디드 컨텍스트 밖이라 새 ADR이 필요하다 |
| C. OTel 게이트웨이 수집기 확장 | 커스텀 수신기(Go)나 `transform`+`count` | 문구와 가장 가깝다 | 저장소에 Go 구성 요소가 없고, 히스토그램·계약 검사를 기성 처리기로 만들 수 없다 |
| D. Envoy Lua/WASM이 직접 지표 | 게이트웨이가 JSON을 읽어 stats를 만든다 | 새 프로세스가 없다 | Envoy stats는 동적 라벨·히스토그램에 맞지 않고 Lua 파서는 시험·유지보수가 어렵다 |
| E. `evidence-collector` 확장 | 이미 있는 관측 보조 서비스에 모듈을 더한다 | 새 서비스가 없다 | 이름·책임이 다르고 진단 증거 수집과 섞인다 |

**추천: A.** 공개 입력을 업무 서비스에서 떼고, 계약 검사·상한·카디널리티를 단위 시험으로 고정하며, 기존 Prometheus 긁기를 그대로 쓰고, 나중에 OTLP 내보내기로 OTel 수집기에 넘길 수 있기 때문이다.

- **로컬-나우 위치**: `services/telemetry-ingest`(가칭)에 모듈·시험만 만든다. 배포는 §12.
- **정본과의 차이**: '게이트웨이 수집기의 OTLP/HTTP 수신기'를 ① 이 서비스가 `/metrics`를 낸다로 고치거나, ② OTLP 지표를 게이트웨이 수집기로 보내 수집기가 Prometheus로 노출한다로 고쳐야 한다. `docs/observability.md` §11·`docs/planning/03`과 ADR-0076 결정 1·2를 맞춘다(§14 Q2). 구현 전에 감독이 정한다.
- **B를 고를 때**: 새 ADR과 서비스 지도 수정이 필요하다. 이 계획은 B를 권하지 않는다.

## 6. 지표

수집기는 `@prometheus-io/client`(플랫폼 지표 묶음)로 관리 포트 `/metrics`에 낸다. 라벨 값은 아래 열거·상한 안에서만 쓴다.

| 지표 | 종류 | 라벨 | 원천 |
| --- | --- | --- | --- |
| `rum_lcp_seconds`·`rum_inp_seconds`·`rum_fcp_seconds`·`rum_ttfb_seconds` | 히스토그램 | `app`·`route`·`device_class` | `metrics.*`(초) |
| `rum_cls` | 히스토그램 | 같음 | `metrics.cls`(무단위, 칸 0·0.1·0.25·0.5·1) |
| `rum_long_task_total` | 카운터 | `app`·`route` | `longTasks.count`만큼 더한다 |
| `rum_js_error_total` | 카운터 | `app`·`route` | `errors.count`만큼 |
| `rum_api_fail_total` | 카운터 | `app`·`route`·`class`(network·http4xx·http5xx·timeout) | `apiFail` |
| `queue_reflect_seconds`·`seat_delta_e2e_seconds`·`seatmap_ready_seconds`·`payment_confirm_seconds`·`scanner_judge_seconds` | 히스토그램 | `app`·`route` | `marks.*_ms` ÷ 1000 |
| `ws_reconnect_total` | 카운터 | `app`·`route` | `marks.ws_reconnects` |
| `remote_load_failed_total` | 카운터 | `app`·`route`·`remote`(queue·purchase)·`reason`(list·contract·policy·integrity·network·timeout·container) | `counters`의 같은 이름 |
| `csp_violation_total` | 카운터 | `app`·`directive`(아는 지시어, 모르면 `other`) | `/_t/csp` 보고 |
| `search_results_shown_total` | 카운터 | `app`·`route`·`zero`(true·false) | `counters` |
| `search_suggest_shown_total` | 카운터 | `app`·`route` | `counters` |
| `search_suggest_selected_total` | 카운터 | `app`·`route`·`kind`(PRODUCTION·ARTIST·PLACE)·`position`(1~8) | `counters` |
| `search_result_click_total` | 카운터 | `app`·`route`·`position_bucket`(1-3·4-10·11-20) | `counters` |
| `search_requery_total` | 카운터 | `app`·`route` | `counters` |
| `telemetry_ingest_requests_total` | 카운터 | `path`(rum·csp·err)·`result`(accepted·invalid·app_rejected·route_rejected·duplicate·unsupported) | 수집기 자신 |
| `telemetry_ingest_dropped_samples_total` | 카운터 | `path`·`reason`(invalid·app·route·duplicate) | 수집기 자신 |
| `telemetry_ingest_body_bytes` | 히스토그램 | `path` | 본문 바이트(64KiB 상한 확인) |

- **앱 라벨**: `x-peaket-app`이 정본이다. 본문 `app`이 `queue-room`이면 `web`으로 정규화한다. 헤더와 본문 앱이 다르면(예: 헤더 web, 본문 partner) 그 요청을 버리고 `app_rejected`를 센다. 헤더가 없거나 열거 밖이면 `app_rejected`다.
- **경로 라벨**: `route`는 본문의 경로 템플릿만 쓴다. `?`·`#`·실제 ID가 있는 값은 받지 않고 `_other`로 바꾼다. 앱마다 서로 다른 경로 라벨 상한(200 [가정])을 두고, 넘으면 `_other`로 모으며 `telemetry_ingest_dropped_samples_total{reason="route"}`를 센다. 상한 값은 구현 전에 `docs/observability.md` §8 카디널리티 규칙에 더한다.
- **중복**: `RumSample.eventKey`를 프로세스 안 LRU(10,000개 [가정], 10분 [가정])에 기억해 같은 키를 다시 받으면 지표를 더하지 않고 `duplicate`로 센다. 복제 사이 중복은 남는 한계다.
- **표본**: `sampleRate`는 계약 검사만 하고 지표 값을 늘리거나 줄이지 않는다. 검색 품질·원격 실패는 표본 없이 수를 싣고, web-vitals 표본 보정은 정본 규칙이 생길 때 별도로 정한다(§14 Q6).
- **CSP 지시어**: `default-src`·`script-src` 등 아는 값만 라벨로 쓰고, 주소·문서 주소·사용자 입력은 라벨에 쓰지 않는다. 모르는 값은 `other`다.

## 7. 게이트웨이·CloudFront·WAF 설계

### 7.1 게이트웨이(로컬-나우)

- **원천 라우트**: `deploy/gateways/routes/gw-fan.yaml`에 `gw-fan-telemetry`를 더한다. 호스트 `api.peaket.example`, 세 경로의 `POST` 맞춤, 백엔드 `telemetry-ingest` Service(관측 네임스페이스, 8080 [가정]), 필터는 `Cookie`·`Authorization` 제거다. `x-peaket-app`은 라우트가 고정값으로 넣지 않는다.
- **생성기**: `tools/ci/gateway-routes.mjs`에 `TELEMETRY_PATHS = ['/_t/rum','/_t/csp','/_t/err']`를 더한다. openapi 작업이 아니므로 인증 종류 대조·'맡는 계약 작업이 없다' 검사·OPTIONS 자동 추가를 하지 않고, TRACE 경로 목록에는 넣는다. 생성 파일은 `gw-fan`에만 만든다.
- **본문 상한·405**: `gw-fan.yaml`에 `BackendTrafficPolicy gw-fan-telemetry-limits`(`requestBuffer.limit: 64Ki`)를 더한다. 공통 Lua의 `telemetryIngress` 문맥이 참이고 경로가 셋 중 하나이며 POST가 아니면 405 고정 Problem과 `Allow: POST`로 답한다. 허니팟 경로는 건드리지 않는다.
- **앱 머리·쿠키**: §4의 `x-peaket-origin-app` 보존·승격을 `ClientTrafficPolicy`와 Lua에 넣는다. `verified`가 아니거나 앱 값이 열거 밖이면 204로 버린다. 쿠키·`Authorization`은 라우트 필터와 Lua 둘 다에서 지운다(한 곳만 빠져도 시험이 잡게).
- **정책 겹침**: 라우트 수준 `EnvoyExtensionPolicy`는 게이트웨이 수준 정책을 통째로 덮는다(BAT-045 W-01 선례). 필요한 공통 설정(원본 확인·Lua 차례)을 빠뜨리지 않는다.

### 7.2 CloudFront(로컬-나우 아님)

화면 배포 넷(`www`·`partner`·`console`·`scanner`)에 `/_t/*` 캐시 동작을 더한다. 허용 메서드는 전체 묶음(CloudFront가 POST만 고를 수 없다), 캐시는 no-store, 원본 요청 정책은 allViewer로 두고 원본 사용자 정의 헤더로 `X-Peaket-App`·`X-Peaket-Origin-Verify`를 붙인다. 메서드 제한은 게이트웨이 405가 맡는다. 실제 값·연결은 F-09-4/INF-020이고, 이 몫은 kind 시험 클라이언트가 CloudFront 머리를 대신 붙이는 데까지만 한다.

### 7.3 WAF(로컬-나우 아님)

`/_t/*`에 IP당 속도 제한을 건다. `infra/modules/cloudfront-waf/main.tf`의 `api` ACL처럼 `COUNT`로 시작해 실제 요청을 보고 `BLOCK`으로 올린다. 값은 [가정]이고 CloudFront·AWS 계정이 필요하다. kind에는 WAF가 없어 T4다.

## 8. 시험 계획

### 8.1 새 시험 ID

`origin/develop` `34f83b34c`의 `docs/review/ledger/verification.md`는 V-T55까지 있고 V-T56은 비어 있다. 이 계획은 새 시나리오를 **V-T56**으로 제안한다. 시험 담당이 `docs/verification.md` §9 표에 V-T56 행(시나리오·판정·시험 이름)을 더하고, 장부는 생성기로 다시 쓴다. 합칠 때 다른 갈래가 먼저 V-T56을 쓰면 `docs/lanes/coord.md` 규칙대로 뒤에 합치는 쪽이 다시 매긴다.

| ID | 시험 이름(초안) | 파일 | 지금 | kind |
| --- | --- | --- | --- | --- |
| `V-T56 ①` | 텔레메트리 입구는 세 경로 POST만 받고 64KiB·쿠키 제거·앱 머리 승격을 지킨다 | `deploy/gateways/test/telemetry-ingress.test.mjs`, `tools/ci/gateway-routes.test.mjs` | 자동(정적) | 불필요 |
| `V-T56 ②` | 수집기는 `RumSample` 하나 또는 배열을 받아 `rum_*`·검색 품질 지표로 바꾼다 | `services/telemetry-ingest/test/rum-ingest.test.ts` | 자동(단위) | 불필요 |
| `V-T56 ③` | 수집기는 잘못된 본문·앱·경로·중복을 버리고 수를 세며 64KiB를 넘기지 않는다 | `services/telemetry-ingest/test/ingest-reject.test.ts` | 자동(단위) | 불필요 |
| `V-T56 ④` | 수집기는 CSP 보고와 오류 봉투를 받아 204로 끝내고 `csp_violation_total`·수집기 수를 센다 | `services/telemetry-ingest/test/csp-error-ingest.test.ts` | 자동(단위) | 불필요 |
| `V-T56 ⑤` | 로컬 kind에서 검색 품질 사건이 gw-fan→수집기→Prometheus 지표로 보인다 | `tools/local/e2e/telemetry-ingress.e2e.mjs`, 브라우저 검사 | **미실행** | 필요 |

### 8.2 기존 ID 재사용(새 몫으로 세지 않는다)

- `FE-T22`: `RumSample` 판 2·64KiB·묶음 계약. 수집기 시험이 이 계약 Zod를 그대로 쓴다.
- `FE-T16`: `/_t/*`에 PUT·DELETE·TRACE를 보낸 응답 스냅샷(405, 2xx 0). 이 몫은 `V-T56 ①`에서 같은 단언을 게이트웨이 정적 시험으로 보강한다.
- `V-T31 ①`: 게이트웨이가 바깥에서 온 `traceparent`·`x-peaket-app`을 지우는지. 이 몫은 `x-peaket-origin-app` 보존·승격까지 확장한다.
- `V-T39 ②`: `/_t/err` 개인정보. 보내는 SDK가 없어 이 몫은 주장하지 않는다. 수집기는 봉투를 저장·로그하지 않는다는 단위 시험만 둔다.

### 8.3 시험 목록

1. **수집기 계약**: `RumSample` 하나·배열·빈 배열, 필수 칸 누락, `schemaVersion: 1`, 열거 밖 `app`, 64개 초과 `counters`, 64KiB 경계(65,535·65,536·65,537), `queue-room`→`web`, 헤더·본문 앱 불일치.
2. **지표 변환**: 웹 바이탈 5, 긴 작업·오류·API 실패, 흐름 표시값 5, `remote_load_failed_total`, 검색 품질 5. 같은 `eventKey`를 두 번 보내면 한 번만 세는지.
3. **거절·상한**: 잘못된 JSON·미디어 타입, 모르는 경로, `route`에 `?`·`#`·UUID, 경로 상한 초과, 65,537바이트.
4. **CSP·오류**: `application/reports+json` 배열, 옛 `application/csp-report`, 정상·깨진 Sentry 봉투, `text/plain` 대체. `csp_violation_total`·`telemetry_ingest_requests_total`.
5. **게이트웨이 정적**: 세 경로 POST 맞춤, 다른 메서드 405, 64KiB `requestBuffer`, 쿠키·인증 제거, `x-peaket-origin-app` 보존·승격, 원본 확인 실패 204, 허니팟 불변.
6. **생성기**: 고정 목록이 openapi 없이 `gw-fan` 라우트·TRACE에 들어가고 다른 게이트웨이·OPTIONS에는 안 생긴다. 임시 폴더 `--write`/`--check`가 같다.
7. **kind(T2, 미실행)**: 수집기 배포·Prometheus 긁기, 생성 라우트 적용, `/search`에서 결과 표시·숨김 뒤 `POST /_t/rum`, Prometheus에서 `search_results_shown_total{app="web",route="/search",zero="false"}` 확인. 파트너·관제·스캐너 앱 라벨, CSP 보고, 오류 봉투도 같은 무대에서 본다.

### 8.4 판정

- **T1 통과**: 1~6이 모두 통과하고 `pnpm typecheck`·`pnpm lint`·`node tools/ci/gateway-routes.mjs --check`(PR #85 반영 뒤)·`node tools/ci/trace-check.mjs --ids "V-T56 ①,V-T56 ②,V-T56 ③,V-T56 ④" --report <보고서>`가 통과한다. Docker·kind는 쓰지 않는다.
- **F-01-12 완료**: T2(`V-T56 ⑤`)까지 통과해야 한다. T1만으로는 완료가 아니다.

### 8.5 시험 담당이 정한 것(2026-12-05)

- **수집기 시험 인터페이스**: `services/telemetry-ingest/src/ingest-app.js`가 `buildTelemetryIngest({ env, logDestination })`를 내보내고 `{ service }`를 돌려준다. `service.http`는 Fastify `inject`를, `service.management`는 `/metrics`를 가진다(F-01-1·F-01-6과 같은 꼴). 시험은 이 인터페이스를 부르고, `package.json`·`vitest.config.mjs`는 구현 담당이 만든다.
- **요청 수**: `telemetry_ingest_requests_total`은 표본 수가 아니라 HTTP 요청 수로 센다. 한 요청의 배열 원소가 여럿이어도 `accepted`는 1이다.
- **경로 거절**: `?`·`#`·UUID가 든 경로와 앱별 200개 상한을 넘은 경로는 `result=route_rejected`, `telemetry_ingest_dropped_samples_total{reason="route"}`, 경로 라벨 `_other`로 정한다.
- **415**: `result=unsupported`로 센다. **413·405**는 계획 §6의 `result` 열거에 맞는 값이 없어 시험은 상태 코드(413·405, `Allow: POST`)만 단언하고 `result` 라벨은 단언하지 않는다. 구현은 413을 `invalid`, 405를 `unsupported`로 세도 된다.
- **앱 거절**: `x-peaket-app` 헤더가 없거나 열거 밖이거나 본문 `app`과 다르면 `app_rejected`다. 본문 `queue-room`과 헤더 `web`은 같은 앱으로 본다.
- **requestBuffer 정책**: `gw-fan-telemetry`를 겨누는 `BackendTrafficPolicy`는 `mergeType: StrategicMerge`로 두어 게이트웨이 정책의 413 Problem 응답 고치기를 유지한다(계획 §4·§7.1).
- **Sentry 봉투**: 항목 머리의 `length`가 본문 바이트와 다르거나 머리 줄이 JSON이 아니면 `result=invalid`로 버린다. `text/plain` 대체 본문은 봉투 검사 없이 `accepted`로 센다.

## 실패 확인

- 시험 담당이 기준 트리(`34f83b34c` + 계획 커밋 `aee0e6532`)에서 2026-12-05에 돌린 결과다. 새 시험은 서비스·라우트·고정 목록이 없어 실패했고, 문법 오류로 실패한 파일은 없다.
- **수집기(V-T56 ②③④)**: `node_modules/.pnpm/node_modules/.bin/vitest.cmd run --root services/telemetry-ingest test/rum-ingest.test.ts test/ingest-reject.test.ts test/csp-error-ingest.test.ts` → 시험 파일 3개, 시험 17개(② 5·③ 7·④ 5), 통과 0, 실패 17. 까닭은 모두 `Cannot find module '/src/ingest-app.js' imported from …/test/support.ts`(서비스 `src/ingest-app.js` 없음)이다. `package.json`은 만들지 않았다.
- **게이트웨이 정적(V-T56 ①)**: `node --test deploy/gateways/test/telemetry-ingress.test.mjs` → 시험 4개, 통과 0, 실패 4. 첫 실패는 `deploy/gateways/routes/gw-fan.yaml에 gw-fan-telemetry 원천 라우트가 없다(계획 §7.1)`, 넷째는 `mutations가 바깥에서 온 x-peaket-origin-app을 먼저 지우지 않는다`다. 라우트·정책·Lua가 아직 없어서 난 실패다.
- **생성기(V-T56 ①)**: `node --test --test-name-pattern "V-T56" tools/ci/gateway-routes.test.mjs` → 시험 2개, 통과 0, 실패 2. ① `생성기가 고정 목록 TELEMETRY_PATHS를 내보내지 않는다`(undefined), ② 임시 폴더 `--write`가 종료 코드 2로 멈춤: `앞부분 /_t/rum(POST)가 맡는 계약 작업이 하나도 없다`·`/_t/csp`·`/_t/err` 3건. 전체 파일 실행은 43개 가운데 40 통과·3 실패였고, 새 시험 둘 밖의 한 실패는 기준 트리에 이미 있던 `D-T42 ①② 저장소의 생성 파일…` 계약 해시 불일치다(PR #85 대기, 이 몫이 만든 실패가 아니다).
- **판정**: 세 갈래 모두 “서비스·라우트·고정 목록이 없다”는 까닭으로 실패해 계획의 예상과 같다. 시험이 아무것도 검증하지 않아 통과한 경우는 없다.

## 리뷰

### 시험 리뷰

`opencode-f0112-test-review`가 시험 커밋 `dfe5d5bfd`를 정본·계획·ADR-0439와 대조했다(2026-12-05). 높음 0, 중간 0, 낮음 0.

- V-T56 ①은 원천 라우트·정책·Lua·생성기를 파일로 읽어 세 경로 POST만, 64KiB `requestBuffer`, 다른 메서드 405, `Cookie`·`Authorization` 제거, `x-peaket-origin-app` 보존·승격, 원본 확인 실패 204, 허니팟 GET 불변을 본다. 생성 파일을 손으로 고치지 않고 생성기 고정 목록을 본다.
- V-T56 ②는 `RumSample` 하나·배열·빈 배열, 웹 바이탈 5·CLS 칸, 긴 작업·오류·API 실패, 검색 품질, `queue-room`→`web`, 중복 `eventKey`를 실제 앱 inject와 `/metrics`로 본다. 요청 수는 HTTP 요청 수, 표본 수는 지표 값으로 가른다(§8.5).
- V-T56 ③은 잘못된 JSON·미디어 타입, 앱 불일치, 경로 거절·200 상한, 65,535/65,536/65,537 경계, 중복을 본다. 413은 `invalid`, 405는 `unsupported`로 구현해도 된다는 시험 담당 결정을 §8.5에 적었다.
- V-T56 ④는 Reporting API 배열·옛 CSP 객체·Sentry 봉투·text 대체를 받아 204와 `csp_violation_total`·`telemetry_ingest_requests_total`을 세고, 본문·주소·사용자 식별값을 로그·라벨에 남기지 않는지 본다.
- 시험 인터페이스 `buildTelemetryIngest({ env, logDestination }) -> { service: { http, management, close, idle? } }`를 §8.5에 고정했다. 구현은 이 모양을 따라야 한다.
- 실패 확인은 게이트웨이 4/4, 생성기 2/2, 수집기 17/17이 모듈·라우트·고정 목록 부재로 실패한 것이다. `gateway-routes.test.mjs`의 기존 D-T42 계약 해시 실패 1건은 PR #85 대기이며 이 몫이 만든 것이 아니다.
- V-T56 ⑤ kind는 Docker·kind가 없어 이 슬라이스에서 쓰지 않는다. 실제 CloudFront·WAF·Sentry 전달도 T4다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-f0112-plan | deepseek-v4.1-flash | 2026-12-05T18:35+09:00 | 2026-12-05T19:10+09:00 |
| test | opencode-f0112-test | deepseek-v4.1-flash | 2026-12-05T19:20+09:00 | 2026-12-05T20:52+09:00 |
| review | opencode-f0112-test-review | deepseek-v4.1-flash | 2026-12-05T20:52+09:00 | 2026-12-05T21:05+09:00 |
| impl | opencode-f0112-impl | deepseek-v4.1-flash | 2026-12-05T21:05+09:00 | 2026-12-06T01:00+09:00 |

- 기록(record) 줄은 이 표에 두지 않는다. 구현 뒤 감독이 기록한다.

## 12. kind로 미루는 것(T2)

1. **수집기 배포**: `telemetry-ingest` 이미지 빌드·kind 적재, 공용 차트 값(관측 네임스페이스, 복제 3 [가정], 관리 포트 9464, `prometheus.io/scrape`), NetworkPolicy(게이트웨이→수집기만), 프로브. OTel 수집기 배포(INF-020)와 순서를 맞춘다.
2. **생성 라우트**: PR #85 뒤 `node tools/ci/gateway-routes.mjs --write`로 `gw-fan.routes.yaml`을 다시 만들고 kind에 적용한다. `x-peaket-origin-app` 보존·Lua 승격·`requestBuffer`도 함께 적용한다.
3. **브라우저→지표**: `www.peaket.example`의 `/search`에서 결과를 보이고 화면을 숨기거나 떠나 `POST /_t/rum`을 보낸 뒤, 로컬 Prometheus에서 `search_results_shown_total{app="web",route="/search"}`가 1 이상인지 본다. 파트너·관제·스캐너 앱 라벨도 본다.
4. **CSP·오류**: 합성 CSP 보고로 `csp_violation_total`을, 합성 Sentry 봉투로 204와 `telemetry_ingest_requests_total{path="err"}`를 본다(실제 Sentry 전달은 별도).
5. **경계**: 65,537바이트 413, PUT·DELETE·OPTIONS·GET 405, 쿠키·인증 제거, 원본 확인 실패 204, 허니팟 GET 불변. 실제 CloudFront·WAF는 kind에도 없어 T4다.

## 13. PR #85와 생성 라우트 충돌

- `bugfix/gateway-routes-2026-12-05`(`ac20b8f79`)는 `deploy/gateways/*.routes.yaml` 다섯 개의 **계약 해시 주석만** 바꾼다. 이 계획 커밋은 생성 파일을 건드리지 않는다.
- **순서**: PR #85가 `develop`에 합쳐진 뒤 그 위에서 `--write`를 돌린다. 생성 파일은 손으로 고치지 않는다. 그전에 만들면 같은 다섯 파일에서 충돌한다.
- **PR #85가 아직 안 합쳐졌을 때**: 수집기를 먼저 구현·시험하고, 생성기 시험은 임시 폴더(`--root`)로만 돌린다. 생성 파일 커밋과 `--check` 통과는 PR #85 뒤로 미룬다. 이 몫을 별도 가지로 먼저 푸시하지 않는다.
- **합칠 때**: `--check` 통과를 확인하고 생성 파일 변경을 게이트웨이 구현 커밋에 함께 넣는다.

## 14. 열린 질문·막힘

1. **장부 범위가 비어 있다(막힘)**: `docs/BUILD_ORDER.md` F-01-12 행의 장부 범위가 `-`다. 이대로는 `ledger.mjs --batch F-01-12 --require`가 무엇을 판정하는지 알 수 없다. 감독이 범위를 `V-T56 ①~⑤`로 정하고, 필요하면 `FE-T16`·`FE-T22`·`V-T31 ①`을 '다른 단계'로 정리해야 한다. 계획 담당은 BUILD_ORDER를 고치지 않았다.
2. **수집기 자리(방향 결정)**: §5의 A(새 보조 서비스)를 추천한다. 정본의 'OTel 게이트웨이 수집기' 문구를 A에 맞게 고칠지, OTLP 지표 내보내기를 더할지 감독이 정한다. B(core-svc 모듈)를 고르면 새 ADR과 서비스 지도 수정이 필요하다.
3. **앱 머리 이름·차례**: `x-peaket-origin-app` 보존·승격을 `docs/infra.md` §4.1에 더해야 한다. CloudFront가 `X-Peaket-App`을 덮어쓴다는 전제(2026-10-21 확인)는 그대로다.
4. **본문 꼴**: 정본은 `RumSample`이라고만 적고 하나/배열을 가르지 않는다. 실제 보내는 쪽이 둘 다라 수집기는 둘 다 받는 것으로 정한다. `docs/api/guidelines.md` §9에 '하나 또는 배열'을 더하는 것이 좋다.
5. **`/_t/err` 전달**: Sentry 브라우저 SDK와 받는 곳이 정해지지 않았다. 로컬-나우는 봉투 수신·검사·수 세기까지다. 실제 전달·V-T39 ②는 SDK를 맡을 기능이 생길 때 정한다.
6. **표본 보정**: `sampleRate`를 지표 값에 곱할지 정본에 없다. 이 몫은 곱하지 않는다. 검색 품질·원격 실패는 표본 없이 수를 싣는다.
7. **카디널리티 상한**: 앱마다 경로 라벨 200개 [가정]은 이 계획의 추천값이다. `docs/observability.md` §8에 더한 뒤 구현한다.
8. **1일 어림·완료 판정**: 새 보조 서비스 + 게이트웨이 + kind를 1일에 넣기는 빠듯하다. 감독이 T1만 먼저 받을지, F-01-12를 둘로 나눌지 정한다. Docker·kind가 없는 동안 F-01-12를 완료로 바꾸지 말고 `일부 완료(T1)`로 두며, T2는 kind가 살아난 뒤 `V-T56 ⑤`로 판정한다.

## 15. 감독 결정(2026-12-05)

- **수집기 자리**: §5 A안, 새 보조 서비스 `services/telemetry-ingest`로 확정한다(ADR-0439). OTel Collector는 추적·로그 파이프라인으로 남고 이 서비스를 대체하지 않는다.
- **장부 ID**: `docs/verification.md`에 `V-T56 ①~⑤`를 더한다. T1은 ①~④, ⑤(kind 브라우저→Prometheus)는 T2다. `docs/BUILD_ORDER.md` F-01-12 장부 범위를 `V-T56 ①~⑤`로 바꾼다.
- **앱 머리**: `x-peaket-origin-app` 보존·승격 이름·차례를 §4 추천대로 확정한다. `docs/infra.md` §4.1에 적는다.
- **본문 꼴**: `RumSample` 하나 또는 배열을 받는다. `docs/api/guidelines.md` §9에 적는다.
- **`/_t/err`**: 봉투 수신·검사·수 세기까지. 실제 Sentry 전달은 SDK를 맡을 기능이 생길 때다.
- **표본 보정**: `sampleRate`를 지표 값에 곱하지 않는다.
- **카디널리티**: 앱마다 경로 라벨 200개 [가정] 상한, 넘으면 `_other`. `docs/observability.md` §8에 적는다.
- **완료 판정**: T1만 끝나면 F-01-12는 `일부 완료(T1)`다. kind T2의 `V-T56 ⑤`가 통과해야 완료다.
- **PR #85**: 합쳐진 뒤 `--write`로 생성 라우트를 만든다. 그전에는 생성기 시험을 임시 폴더로만 돌린다.
