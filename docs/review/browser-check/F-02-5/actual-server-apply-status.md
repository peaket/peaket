# 실제 서버 무대 결과: F-02-5-close 설정형 명령 적용 확인 다섯 상태(F025-STAGE ①~④)

- 날짜: 2026-12-04(KST). 구현 담당 `claude-console-F-02-5-impl`이 1차(17:16~18:05)·2차(18:55~19:23)에 돌린 자동 시험 결과와, 2차에 찍은 카드 갈무리 셋이다. 계획 '브라우저 확인'의 사람 눈 확인 전체(키보드 초점·색 없이 읽기 등)는 아직 하지 않았다.
- **최종 결과(2차)**: `console-apply` **4/4 통과**(F025-STAGE ①~④), 회귀 `console-commands` 5/5·`console-notices-actual` 7/7, ops-svc 통합 F025 12/12, `trace-check` C-T54 통과. 2차에서 고친 제품 결함은 ④-4의 되돌리기 단추 회귀 하나다(§7).
- 계획: `docs/review/plans/F-02-5-close.md` '다섯 상태를 만드는 법'·'공개 인터페이스'·'실패 확인' 5. 시험은 고정된 것을 그대로 돌렸다. 1차는 시험 커밋 `057ef846f`·`150d6628c`(시험 리뷰 다시 보기 `fca671c9e`), 2차는 시험 이의 반영 `864001dd5`·콘솔 단위 `98be343b5`(시험 리뷰 세 번째 `9cf139498`)다.
- 무대: `tools/web-checks/console-commands/stage.mjs`를 core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)와 적용 확인 덧붙임(`PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`, 새 파일 `stage-apply.mjs`)으로 띄웠다. PostgreSQL 18·Valkey 8.1·Kafka(`apache/kafka:3.9.2`)·Prometheus(`prom/prometheus:v3.14.0@sha256:e906cef9…`, `deploy/local/observability.yaml` 값 그대로) 컨테이너(`gate-f034-*`), identity-svc·ops-svc·core-svc·trust-svc 둘 실제 `dist/main.js`, bundle의 queue·admission·purchase·payment, 무대 프로세스 안의 ops Outbox 릴레이(`dist/relay-app.js` `startOpsRelay`). 콘솔은 운영 빌드(`http://localhost:4280`, 무대 제어 `http://127.0.0.1:4281`).
- 빌드: 저장소 뿌리에서 `pnpm exec turbo run build --concurrency=2 --filter=@peaket/ops-svc --filter=@peaket/core-svc --filter=@peaket/identity-svc --filter=@peaket/trust-svc --filter=@peaket/bundle`, 콘솔은 `PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`. 프로브 고침 뒤에는 ops-svc만, 2차의 카드 고침 뒤에는 콘솔만 다시 빌드했다.
- 엔진: Chromium(Playwright 1.64.1 판, `chromium-1248`). 명령 5 재인증의 패스키를 CDP 가상 인증기가 답한다.
- 계정: 무대가 만든 `commander`·`commander2`·`operator`. 비밀번호·TOTP 시드·패스키 개인키는 이 문서에 싣지 않는다.
- Docker 잠금: `docker` 자리, 태그 `wave-console-F-02-5-impl`, 1차 2026-12-04 17:16:34~18:04:49, 2차 18:55:28~19:22:55. 실행마다 무대 컨테이너를 `docker rm -f -v`로 지웠다(Playwright가 Windows에서 무대를 강제로 끝내 무대의 정리가 돌지 않는다).
- 갈무리: 시험은 실패할 때만 찍는다. 이 문서의 그림 셋(§8)은 2차에 손으로 띄운 무대에서 일회용 Playwright 대본(저장소 밖)이 카드만 찍은 것이다.

## 1. 무대가 실제로 선 것(손으로 띄운 무대, 17:17)

- 무대 시작부터 '무대 준비 완료'까지 약 75초. Kafka 토픽 12개(v1 무대 9 + 데모 무대만 더 만드는 3)를 `kafkaTopicArgs`가 만드는 명령 그대로 만들었다.
- `GET /stage/apply/control-settings` → `{"configs":{"cleanup.policy":"compact","delete.retention.ms":"604800000","min.compaction.lag.ms":"86400000"},"partitions":3,"keys":[]}`(명령 전).
- 무대 Prometheus의 `up`(7개 대상): 모든 시계열의 라벨이 `__name__`·`app`·`component`·`instance`·`job`·`namespace`·`pod`이고 `service`가 없다. 늦는 파드 `gate-f025-trust-lag`만 `0`(내린 상태), 나머지는 `1`.
- `POST /stage/apply/trust-lag {running:true}` 5.2초(관리 포트 `/metrics` 200까지) 뒤 `up{pod="gate-f025-trust-lag"}` = 1, `{running:false}` 0.2초. `POST /stage/apply/kafka`·`prometheus`는 `{paused}`를 돌려주고, Kafka가 멈춘 동안 `GET /stage/apply/control-settings`는 503, 본문 없는 POST는 400이다.

## 2. 실패 증명 실행(무대 덧붙임만, 프로브 질의 `up{service=…}` 그대로) — 계획 '실패 확인' 5

`PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-02-5-impl npx playwright test -c playwright.console-apply.config.mjs`(17:19:08~17:26:11, 4개 중 4 실패).

| 시험 | 결과 | 본 것 |
| --- | --- | --- |
| F025-STAGE ① | 실패(동작 단언, 21.2초) | 명령 8이 ACKED, 카드가 '적용 확인 중'(줄 수 없음) 뒤 '확인할 수 없음 · 적용 판 번호 지표를 읽지 못해 적용 여부를 확인할 수 없습니다'에 머묾. 20초 안에 '적용 확인됨 · 적용 판에 닿은 파드 1/1'이 아니다(파드 목록 질의가 늘 비어 `no-targets`) |
| F025-STAGE ② | 실패(동작 단언, 1.5분) | 늦는 파드를 띄우고 commander 요청·commander2 승인으로 명령 5 ACKED. 카드가 '적용 확인 중'에서 '확인할 수 없음'으로 가고 '적용 확인 중 · 적용 판에 닿은 파드 1/2'를 보이지 않음 |
| F025-STAGE ③ | 실패(바탕, 5.1초) | 명령 12가 ACKED가 아니라 `FAILED`, `lastError: "core-svc pg assignment 404"`. ③-1·③-2까지 가지 못했다(아래 §6 시험 이의 TE-01) |
| F025-STAGE ④ | 실패(동작 단언, 2.7분) | ④-1·④-2 통과(Kafka를 멈춘 채 '보냄 · 전파 대기'와 d5 문장, ACKED + 35초까지 매번 `OUTBOX_WAITING`). 풀자 카드가 '확인할 수 없음'으로 가고 90초 안에 '적용 확인됨 · 1/1'이 아님 |

계획이 기대한 '③-1·③-2만 통과'는 ③이 명령 12의 core 쓰기(F-07-4)에서 먼저 멈춰 볼 수 없었다. ①②④는 모두 `no-targets`의 '확인할 수 없음'으로 동작 단언에서 실패해 프로브 질의 결함(M1)을 무대가 잡는다는 것을 보였다.

## 3. 1차 구현 뒤 실행(프로브 질의 `up{app=…}`, ADR-0365 결정 10·15 고침) — 시험 이의 전

`console-apply`(17:30:16~17:37:27): 4개 중 **2 통과·2 실패**.

| 시험 | 결과 | 본 것 |
| --- | --- | --- |
| F025-STAGE ① | 통과(20.2초) | 명령 8 → '적용 확인됨 · 적용 판에 닿은 파드 1/1', `delivery` CONFIRMED 1/1. 무대 Kafka `control.settings`에 압축 설정 셋과 키 `PLATFORM:LOG_LEVEL:purchase-svc` |
| F025-STAGE ② | 통과(2.3분) | '적용 확인 중 · 1/2' → ACKED + 29~45초 안에 '적용 확인 안 됨'(`role=alert`, '판에 못 미친 파드 1개', `gate-f025-trust-lag · 판 없음(설정을 받지 못함)`, `unackedTargets: ["gate-f025-trust-lag:-"]`) → SEV3 `settings-apply-unconfirmed` 하나 → 늦는 파드를 내리자 '적용 확인됨 · 1/1'과 경보 `resolved`. TR-01의 `up` 라벨 단언(app·pod·namespace 있고 service 없음)도 통과 |
| F025-STAGE ③ | 실패(5.0초) | 실패 증명 때와 같다. 명령 12 `FAILED` `core-svc pg assignment 404`(TE-01) |
| F025-STAGE ④ | 실패(2.4분) | ④-1·④-2 통과. Kafka를 풀자 릴레이가 보내 카드가 '적용 확인 중 · 적용 판에 닿은 파드 0/1' → '적용 확인 안 됨 · 판에 못 미친 파드 1개 · 적용 판에 닿은 파드 0/1'(`gate-f025-core-svc-0 · 판 없음(설정을 받지 못함)`)로 가고 90초 안에 '적용 확인됨'이 아님(TE-02) |

④만 다시(18:00~18:04, `--grep "F025-STAGE ④"`, core 지표를 1초마다 따로 읽음): Kafka 멈춤 18:02:03 → 풂 18:02:59(56초), core-svc가 `control_settings_applied_version{key="PLATFORM:FEATURE_FLAG:reviews"}`를 낸 시각 18:03:45(풀고 46초 뒤). 그 전에 나간 시각 + 30초 창이 끝나 '적용 확인 안 됨'이 되었고, 다음 '적용 확인됨'은 1분 다시 보기에서야 나오므로 풀고 90초 안에 닿지 못했다. 시험은 같은 글로 실패했다.

같은 무대를 손으로 띄워 Kafka를 66초 멈췄다 푼 뒤 `control.settings`에 레코드를 직접 넣어 본 재현(17:57~17:59)에서는 core-svc 15초 안, purchase-svc 22초 뒤에 적용했다. 받는 쪽 소비자는 멈춤이 소비자 그룹 세션 한도(45초)를 넘으면 그룹에서 빠졌다 다시 들어오고(로그 'Consumer group session timed out … rejoining group'), 그 사이 연결 시도가 10초씩 시간 초과된다('ApiVersionRequest failed … after 10108ms'). 다시 받기까지 15~46초가 걸렸다.

## 4. 최종 실행(2차: 시험 이의 반영 시험 + 카드 되돌리기 단추 고침)

`PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-02-5-impl npx playwright test -c playwright.console-apply.config.mjs`(18:57:18~19:06:02): **4개 중 4 통과(8.7분)**.

| 시험 | 결과 | 상태 전이(시험이 단 주석, '풂'은 막은 것을 푼 시각) |
| --- | --- | --- |
| F025-STAGE ① | 통과(20.3초) | 명령 8 → 적용 확인됨 1/1, 압축 토픽 설정 셋과 키 |
| F025-STAGE ② | 통과(2.3분) | 적용 확인 중 1/2 → 적용 확인 안 됨(SEV3 하나) → 늦는 파드를 내리자 적용 확인됨 1/1·경보 `resolved` |
| F025-STAGE ③ | 통과(1.8분) | 무대 시드 공연의 오픈 전 회차로 명령 12 ACKED → Prometheus를 멈춘 동안 '확인할 수 없음'(ACKED + 40초까지 매번 `UNKNOWN`) → `UNCONFIRMED@풂+30ms → CONFIRMED@풂+59768ms`(푼 직후 첫 답이 판 없음이라 창이 지난 뒤의 '적용 확인 안 됨'을 거쳐 1분 다시 보기에서 확인됨, 결정 14의 둘째 길) |
| F025-STAGE ④ | 통과(2.5분) | Kafka를 멈춘 채 '보냄 · 전파 대기' → `OUTBOX_WAITING@풂+20ms → CHECKING@풂+5896ms → UNCONFIRMED@풂+35867ms → CONFIRMED@풂+96119ms` → core 후기 경로 503 `review-feature-off` → 카드의 **되돌리기 단추**로 `REVERTED`, 후기 경로가 503이 아님 |

같은 잠금 안의 나머지:

| 실행 | 시각 | 결과 |
| --- | --- | --- |
| `console-commands`(플래그 끔, 카드 `acked` 갈래 회귀) | 19:08:32~19:12:50 | 5/5 통과(4.3분) |
| `console-notices-actual`(core 켬, 명령 7 카드의 '되돌리기'를 누름 — 고친 갈래) | 19:12:52~19:16:05 | 7/7 통과(3.2분) |
| ops-svc 통합 `f025-prometheus-real`·`f025-apply-check`(JSON 보고서) | 19:18 | 12/12 통과(34.2초) |
| `node tools/ci/trace-check.mjs --ids "C-T54" --report tools/web-checks/reports/console-apply.junit.xml --report <ops 통합 JSON>` | 19:18 | `C-T54 통과 13`, 대조 통과(시험 16개를 봄) |
| 갈무리 대본(손으로 띄운 무대, 명령 5) | 19:19~19:22 | 카드 셋을 찍음(§8), 콘솔 CSP 위반 0 |

명령 카드를 그리는 다른 무대 시험 가운데 `console-browser-check`(`browser-check.spec.mjs`, 시스템 Chrome)는 명령 6의 `acked` 갈래 되돌리기만 누르고, 그 갈래는 같은 단추를 그대로 그리며 `console-commands`가 같은 갈래를 보므로 돌리지 않았다. `console-close`(keyboard·compliance-actions·command7)는 카드 되돌리기 단추를 보지 않는다.

## 5. 다섯 상태의 화면 글(카드, 실제 무대)

| 상태 | 배지·줄 | 안내 | 본 시험 |
| --- | --- | --- | --- |
| 적용 확인 중 | '적용 확인 중'(처음 5초는 수 없음), 뒤에 '적용 확인 중 · 적용 판에 닿은 파드 1/2'·'0/1' | 받는 파드가 낸 적용 판 번호를 최대 30초 동안 확인합니다 | ①②④ |
| 적용 확인됨 | '적용 확인됨 · 적용 판에 닿은 파드 1/1'과 operator·commander에게 [ 되돌리기 ] 단추(2차 고침 뒤) | — | ①~④ |
| 적용 확인 안 됨 | '적용 확인 안 됨 · 판에 못 미친 파드 1개 · 적용 판에 닿은 파드 1/2'(알림 `role=alert`), 목록 `gate-f025-trust-lag · 판 없음(설정을 받지 못함)` | 같은 명령을 다시 내지 않습니다. 파드가 설정을 따라잡으면 10분 동안 1분마다 다시 확인합니다 | ②③④ |
| 확인할 수 없음 | '확인할 수 없음' | 적용 판 번호 지표를 읽지 못해 적용 여부를 확인할 수 없습니다 | 2차 ③(Prometheus 멈춤, 질의 시간 초과), 실패 증명 ①②④(`no-targets`) |
| 보냄 · 전파 대기 | '보냄 · 전파 대기' | 카프카가 돌아오면 이어 보냅니다. 판매 일시정지와 대체 결제사 전환은 그대로 낼 수 있습니다 | ④ |

## 6. 1차 시험 이의와 처리(고정 시험은 구현 담당이 고치지 않았다)

두 건 모두 시험 담당이 `864001dd5`로 반영했고 시험 리뷰 세 번째(`9cf139498`)가 받아들였다. ③은 무대 시드 공연(`POST /stage/core/seed`)의 오픈 전 회차를 `GET /v1/ops/sale-reviews/{id}`로 읽어 쓰고, ③-3·④-3은 ADR-0365 결정 14의 두 길(창 안 확인, 또는 적용 확인 안 됨 → 1분 다시 보기 확인)을 정본 값에서 끌어낸 한도(③ 73초, ④ 116초)로 본다. 아래는 1차에 올린 글 그대로다.

- **TE-01(③, 높음)**: 명령 12는 F-07-4부터 집행 때 core-svc `PUT /internal/v1/events/{eventId}/pg-assignment`로 회차 결제사 정본을 고치고, core가 모르는 회차는 404라 명령이 `FAILED`로 남는다(`services/ops-svc/src/modules/commands/application/execute-command.ts` `#pgAssign`, `services/core-svc/src/modules/catalog/inbound/internal-event-pg-assignment.controller.ts`). ③은 무작위 새 회차 UUID를 써서 core에 회차가 없다. 계획 '현재 상태' 표가 본 것은 온세일 창 읽기(판매 설정 404면 창 밖)뿐이었다. 고치는 길: 시험이 core DB에 판매 승인 전 회차를 넣고(무대가 `/stage/status`의 `postgres.containerId`를 준다, `audit-compliance`·`compliance-actions`와 같은 방법) 그 회차로 명령 12를 낸다. 또는 무대 core 시드가 회차 ID를 돌려주게 하는 계획 고침.
- **TE-02(④-3, 중간)**: ④-3의 '[가정] 90초'가 짧다. 무대 Kafka를 50초 넘게 멈추면 받는 쪽 소비자가 그룹 세션 한도(45초)로 빠졌다 다시 들어와 15~46초 뒤에야 설정을 받는다. 그 사이 릴레이가 먼저 보내면 나간 뒤 30초 창이 끝나 '적용 확인 안 됨'이 되고(정본대로), '적용 확인됨'은 1분 다시 보기에서 나온다. 그래서 풂 뒤 최대 '재연결(약 50초) + 30초 창 + 1분 다시 보기 + 바퀴 5초 + 카드 3초' 안쪽을 기다려야 한다. 고치는 길: ④-3 한도를 늘리거나(예 180초 [가정]), '적용 확인 안 됨'을 거쳐 '적용 확인됨'에 닿는 길도 받게 한다. 제품 결함은 아니다(풀린 뒤 core-svc는 실제로 받았다).

## 7. 2차에서 찾아 고친 제품 결함: 적용 확인 카드의 되돌리기 단추(④-4)

- 결함: 4a28e9641(R-856)이 `apps/console-host/src/pages/commands/ui/connected/CommandCard.tsx`의 `acked` 갈래를 적용 확인 다섯 갈래(`outbox-waiting`·`apply-checking`·`apply-confirmed`·`apply-unconfirmed`·`apply-unknown`)로 나누며 되돌리기 단추를 뺐다. 그래서 ACKED 설정형 명령(5·7·8·9·12) 카드에 [ 되돌리기 ]가 없었다. 시험 담당이 무대 ④-4와 콘솔 단위 F025-CARD ⑥ ①(40/40 단추 0개)로 재현했다.
- 정본: openapi `createOpsCommandReversion` 'ACKED인 명령만 되돌린다'(operator·commander), ADR-0365 결정 10·14(적용 확인 다섯 값은 ACKED 위의 관측), d5 §7.3 [ 되돌리기 ]·SCR-030 권한 표(viewer는 되돌리기 못 함). 계획 '## 리뷰'의 '시험 리뷰 세 번째' 문단.
- 고침(최소): 같은 파일에서 `case 'acked'`가 그리던 `revert.canRequest` 단추(`revertLabel`)를 한 상수로 두고 `acked`와 다섯 갈래가 함께 쓴다. 역할·배치·유형은 그대로 `revertAvailability`가 고르므로 viewer·휴대폰·되돌림·자동 만료 카드에는 단추가 없다(viewer·휴대폰·되돌림은 F025-CARD ⑥ ②가 본다. 자동 만료 갈래는 바꾸지 않았다).
- 확인: `apply-status-ui.test.mjs` 7/7(⑥ ①② 포함), console-host `test` 701/701·`typecheck`·eslint 통과, 무대 ④-4 통과, `console-notices-actual`의 명령 7 '되돌리기' 통과.

## 8. 갈무리(Chromium, 카드만)

손으로 띄운 무대(core 켬·덧붙임 켬)에서 늦는 trust 파드를 띄운 채 commander가 명령 5를 내고 commander2가 승인했다(둘 다 재인증·패스키는 가상 인증기). 계정 비밀·쿠키·토큰은 그림에 없다(사유 글·요청자 계정 ID·요청 시각만 보인다).

| 파일 | 본 것 |
| --- | --- |
| `f025-apply-unconfirmed-chromium.png` | 1440×900 창. 배지 '적용 확인 안 됨', 붉은 알림 줄 '적용 확인 안 됨 · 판에 못 미친 파드 1개 · 적용 판에 닿은 파드 1/2', `gate-f025-trust-lag · 판 없음(설정을 받지 못함)`, 다시 보기 안내, [ 되돌리기 ] |
| `f025-apply-unconfirmed-768-chromium.png` | 768×1024 창. 파드 이름 줄이 줄을 넘겨도 잘리지 않는다. 다만 카드 오른쪽 위 배지 '적용 확인 안 됨'이 카드 폭을 넘어 그림 끝에서 잘려 보인다(카드 요소만 찍은 그림이라 화면에서도 넘치는지는 사람 눈 확인에서 본다, 참고) |
| `f025-apply-confirmed-revert-chromium.png` | 늦는 파드를 내린 뒤 1분 다시 보기에서 '적용 확인됨 · 적용 판에 닿은 파드 1/1', 눌리는 [ 되돌리기 ] 단추(글 '되돌리기') |

## 9. kind `control.settings` 압축 토픽(F025-KIND ①②, 감독 결정 D-6)

미실행. 2차 실행 직전(19:23) 이 PC 여유 메모리 3.59GB(전체 31.71GB), Docker 안 다른 갈래 클러스터 `lane4-demo`가 7.8GiB를 쓰고 있어, 계획 어림 3~4GiB를 더하면 여유가 없다(1차 18:05에도 3.73GB). `lane4-demo`는 건드리지 않았다. 여유가 8GB 안팎일 때 계획 '게이트' kind 줄과 '실패 확인' 6(TR-02)을 돌리고 계획 '바뀔 파일' 표의 kind 기록 문서(예정)에 적는다.
