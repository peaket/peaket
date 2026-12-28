# F-03-4 실제 서버 화면 시험(console-commands)

T13~T16: 관제 콘솔이 **실제 ops-svc·identity-svc·받는 쪽 넷**에 붙어 명령 1·3·6을 보내고, 재인증(비밀번호·TOTP·패스키)·2인 승인·ack·되돌리기를 브라우저에서 끝까지 본다.
계획은 `docs/review/plans/F-03-4.md` §8, 정본은 `docs/features/control-tower.md` §3·§4·§6·§12와 `docs/design/d5-screen-blueprint.md` §7.3이다.

## 무대(`stage.mjs`)

한 프로세스에 받는 쪽 넷을 띄운다(`services/bundle`의 `startBundle`: payment-svc·purchase-svc·admission-ctrl·queue-svc). 그 밖은 실제 프로세스다.

- PostgreSQL 18·Valkey 8.1 컨테이너(이름 `gate-f034-*`, 실행마다 `docker rm -f -v`)
- identity-svc(`dist/main.js`)와 관리 계정 둘(commander·operator, 비밀번호·TOTP·패스키). 계정 시드는 `scripts/seed-demo.mjs --apply`
- ops-svc(`dist/main.js`)와 콘솔 미리보기 서버(`apps/console-host/scripts/preview-server.mjs`, 운영 빌드)
- `/v1/ops`는 ops-svc로, `/v1/ops/auth/*`는 identity-svc로 넘긴다(`apps/console-host/scripts/ops-proxy.mjs`의 identity 갈래)
- T16은 `POST /stage/ops/restart`로 ops-svc의 받는 곳 목록에 닿지 않는 주소를 더했다 뺀다

**Docker 자리**: 갈래 공용 잠금으로 잡은 자리를 쓴다. 먼저 `bash D:/ticketpass-locks/lock.sh take docker <태그>`로 잡고, 무대에는 환경 값 둘로 알린다(F-03-5-close §4.5).

| 환경 값 | 기본 | 뜻 |
| --- | --- | --- |
| `PEAKET_STAGE_DOCKER_SLOT` | `docker` | 잡은 자리 이름(`lock.sh`가 `잡음: docker (<태그>) <자리>`로 알린 자리, `docker`·`docker-2`) |
| `PEAKET_STAGE_DOCKER_OWNER` | 없음(필수) | 잡은 잠금 태그. `D:/ticketpass-locks/<자리>/owner.txt` 첫 줄이 이 값으로 시작해야 무대가 선다 |

자리를 잡지 않았거나 주인이 다르면 컨테이너를 띄우기 전에 멈춘다. 시험이 끝나면 무대가 컨테이너·볼륨을 지우고, 잠금은 잡은 사람이 `lock.sh drop docker <태그>`로 놓는다.

## 실행

먼저 운영 빌드를 만든다(콘솔은 관제 API 주소를 빌드에 넣는다).

```bash
# 저장소 뿌리
pnpm build
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks (잡은 잠금 태그를 알린다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-commands
```

`playwright.console-commands.config.mjs`의 `webServer`가 무대를 띄운다. 로컬에서 무대를 손으로 띄워 두고 반복할 때는 그 무대를 재사용한다(`CI`가 있으면 늘 새로 띄운다).
무대가 서지 않으면 표준 오류에 어느 단계에서 멈췄는지 남는다(비밀번호·TOTP 시드·패스키 개인키는 로그에 싣지 않는다).

## 데이터 있는 `/audit`·`/compliance`(F-03-7 T2)

```bash
# tools/web-checks
pnpm run console-audit
```

`audit-compliance.spec.mjs`가 같은 무대에 실제 REST(commander의 명령 1·체크포인트, operator의 통보·자료 요청·보안 사고)와
무대 PostgreSQL의 `access_review`·`access_finding`(생성 REST 없음, `psql`로 마이그레이션 스키마대로) 픽스처를 넣고,
Chromium·Firefox에서 목록·상세·판단·접속기록 종결을 누른다. 무대 계정에 viewer를 더해 역할 막힘도 본다.
마지막 시험(T2-14)은 실제 게시 작업(`services/ops-svc/dist/jobs/audit-anchor.js`)으로 체크포인트에 서명한 뒤, 고른 감사 기록마다 내려받은 검증 묶음이 그 기록의 것인지 무대 DB와 견준다(C-T39, ADR-0612).
`stage.mjs`의 `/stage/status`가 이 시험 도구에만 postgres 컨테이너 ID를 알려 준다(호스트 DB URL은 싣지 않는다).

## core 켜기와 공지·홈 구성 실제 서버 확인(F-03-5-close T17)

`PEAKET_CONSOLE_STAGE_CORE=1`이면 무대가 core-svc도 띄운다. 켜지 않으면 core-svc 없이 뜬다(`console-commands`). 회차 이름(`GET /v1/ops/events`)은 core-svc가 답하므로, 회차가 보이는 화면에서 콘솔 오류 0을 보는 설정(`console-audit`·`console-webkit`·`console-fraud`)도 core를 켠다.

- 같은 PostgreSQL에 `core` DB를 만들고 core 마이그레이션 뒤 역할 로그인 다섯(`core_app`·`core_partner`·`core_ops`·`core_search`·`core_notify`)을 만든다. core-svc는 슈퍼유저 연결로는 시작하지 않는다(ADR-0241 결정 7).
- core-svc(`services/core-svc/dist/main.js`)는 identity gRPC를 쓰고, 이미지·좌석맵 작업자는 닿지 않는 주소다(이 무대는 배너 올리기·좌석맵을 부르지 않는다).
- ops-svc에 `PEAKET_CORE_GRPC_URL`·`PEAKET_CORE_HTTP_URL`과 무대 내부 토큰(`PEAKET_INTERNAL_TOKEN`, core-svc와 같은 값)을 준다. 홈 구성 저장이 core 게시(`PublishHomeLayout`)까지 간다.
- 미리보기 서버에 `PEAKET_CORE_PROXY_TARGET`을 주어 gw-ops가 core-svc로 보내는 관제 경로(판매 승인 목록 등)를 core-svc로 넘긴다(`apps/console-host/scripts/ops-proxy.mjs`의 `isCoreOpsPath`).
- core-svc의 웹 홈 캐시 무효화(`POST /internal/v1/home-cache`)는 무대 기록기가 받는다. 실제 웹 처리기처럼 토큰이 맞으면 204, 다르면 401이고 요청을 기록한다(토큰 값은 남기지 않는다). 실제 Next 캐시 재검증은 `apps/web`의 HOT-305 시험이 본다.

core를 켰을 때만 여는 무대 끝점(끄면 404):

| 끝점 | 돌려주는 것 |
| --- | --- |
| `GET /stage/status`의 `core` | `{ enabled, ready }`(끄면 `{ enabled: false, ready: false }`) |
| `POST /stage/core/seed` | `{ approvedProductionId, unapprovedProductionId, imageId }`. 판매 승인된 공연(오픈 전 회차·검색 문서 포함)·승인 전 공연·홈 배너 이미지 작업(HOME_BANNER·DONE·ACCEPTED)을 core DB에 SQL로 넣는다. 두 번 불러도 같은 값 |
| `GET /stage/home` | core-svc `GET /v1/home` 그대로 `{ status, cacheControl, body }` |
| `GET /stage/web-cache`, `POST /stage/web-cache/reset` | 기록기가 받은 요청 `{ calls: [{ atMs, method, path, tokenOk }] }`, reset은 기록을 비운다 |

```bash
# 저장소 뿌리
pnpm build
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks (설정이 PEAKET_CONSOLE_STAGE_CORE=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-notices-actual
```

- 포트(4280·4281)는 `console-commands`와 같다. core 없는 무대가 떠 있으면 시험이 `status.core`에서 멈추므로 그 무대를 내리고 다시 띄운다.
- Firefox가 뜨지 않는 PC는 `PEAKET_FIREFOX=system`을 더한다(`lib/firefox.mjs`).
- 한계: 공연·이미지 작업 픽스처는 판매 승인·이미지 검사 흐름을 거치지 않고 SQL로 넣는다. 실제 CDN·Next ISR 무효화와 운영 배포는 이 무대 밖이다(미실행 T4).

## 법정 조치 쓰기·명령 7 모의·한 글자 단축키(F-03-7-close)

`playwright.console-close.config.mjs`가 같은 무대를 core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)로 띄우고 세 파일을 Chromium·Firefox로 돌린다. 계획은 `docs/review/plans/F-03-7-close.md`, 결과는 `docs/review/browser-check/F-03-7/actual-server-close.md`다.

| 파일 | 보는 것 | 엔진 |
| --- | --- | --- |
| `compliance-actions.spec.mjs` | T2-8·T2-9 통보 노출 차단 → 철회 복원(ops-svc가 core-svc 내부 경로를 부르고, core DB의 후기 `status`·`takedown_action`까지), T2-10·T2-11 자료 추출 요청 → 요청자가 아닌 commander 승인(재인증 act `AUTHORITY_DATA`, 패스키), T2-12 요청자 본인의 승인 단추 막힘과 직접 보낸 승인 403, T2-13 운영 설정의 본인 이상 건 종결 막힘 | 차단·철회·본인 이상 건은 둘 다, 추출·승인은 Chromium만 |
| `command7.spec.mjs` | T2-14 승인된 공지 템플릿으로 명령 7 dry-run(템플릿 승인에 패스키 재인증) | Chromium만 |
| `keyboard.spec.mjs` | FE-T18 2.1.4 ①~⑦ 한 글자 단축키(`?`)와 감사 리플레이 Space | 둘 다(WebKit은 아래 HTTPS 무대) |

- 통보 차단·철회는 ops-svc가 core-svc에 `x-peaket-internal-token`을 실어 부른다. 무대는 core를 켜면 ops-svc와 core-svc에 같은 `PEAKET_INTERNAL_TOKEN`을 주고(`POST /stage/ops/restart`로 다시 띄울 때도 같은 값), ops-svc에 `PEAKET_CORE_HTTP_URL`을 준다. core를 끈 무대에서는 차단·철회가 503 `compliance-core-unavailable`이다.
- core 후기와 접속기록 이상 건은 생성 REST가 없어 시험이 무대 PostgreSQL에 `psql`로 넣는다(`/stage/status`의 `postgres.containerId`, DB `core`·`ops`).
- 패스키 가상 인증기(CDP WebAuthn)는 Chromium만 있어 Firefox에서는 추출·승인·명령 7을 까닭과 함께 건너뛴다.
- 자료 추출 원천이 아직 없어 승인 뒤 상태는 '승인됨'에 머문다(T2-11은 제출 파일과 제출 기록 칸이 아직 없는 것까지만 본다).

```bash
# 저장소 뿌리
pnpm build
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks (설정이 PEAKET_CONSOLE_STAGE_CORE=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-close
```

- 실행 차례: `console-close`(HTTP, core 켬) → 무대를 내림 → `PEAKET_OPS_API_ORIGIN=https://localhost:4280`으로 다시 빌드 → `console-webkit`(아래 'HTTPS 무대', `webkit-https`와 `keyboard`) → 무대를 내림 → HTTP로 다시 빌드한 뒤 `console-audit`(core 켬) → 무대를 내림 → `console-commands`(core 끔). 앞 무대가 떠 있으면 `reuseExistingServer`로 그 무대를 다시 쓰므로, core 켬·끔이나 HTTP·HTTPS가 바뀔 때마다 무대 프로세스를 내린다.
- Firefox가 뜨지 않는 PC는 `PEAKET_FIREFOX=system`을 더한다.
- 콘솔 데모 빌드(`PEAKET_CONSOLE_DEMO=1`)는 이 무대에서 쓰지 않는다. 무대는 운영 빌드라 T2-13이 '자기 점검(시연)'이 없는 것을 본다.

## 적용 확인 무대(F-02-5-close, F025-STAGE ①~④)

설정형 명령 5(봇 판정 강도)·8(로그 레벨)·9(후기 끄기)·12(결제사 지정)는 Kafka(서비스 사이에 사건을 나르는 우편함)의 압축 토픽 `control.settings`로 퍼지고,
ops-svc가 Prometheus(지표 저장소)에 "받는 파드가 모두 그 판을 적용했나"를 물어 명령 카드에 다섯 상태(보냄 · 전파 대기, 적용 확인 중, 적용 확인됨, 적용 확인 안 됨, 확인할 수 없음)를 보인다.
`PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`이면 무대가 그 길을 가짜 없이 잇는다(`stage-apply.mjs`). 켜지 않으면 지금 무대와 같다(아래 경로는 404, 상태 칸은 없다). 계획은 `docs/review/plans/F-02-5-close.md`, 결과는 `docs/review/browser-check/F-02-5/actual-server-apply-status.md`다.

- **실제 Kafka**: `apache/kafka:3.9.2` 한 대(KRaft, 자동 토픽 만들기 끔, 브로커 힙 512MiB). 토픽은 `tools/local/v1-objects.mjs`의 `kafkaTopicArgs`가 만드는 명령을 컨테이너 안 `kafka-topics.sh`로 그대로 돌려 만든다(v1 무대 토픽 + 데모 무대만 더 만드는 토픽, `control.settings`는 정본 압축 설정 셋을 함께). 컨테이너 안 도구는 `localhost:9092`, 호스트 프로세스는 `127.0.0.1:<빈 포트>`로 붙는다.
- **실제 ops Outbox 릴레이**: ops-svc 빌드의 `dist/relay-app.js` `startOpsRelay`를 무대 프로세스 안에서 부른다. 파드 밖이라 Lease는 `memoryLeaseApi`다(통합 시험 `f025-apply-check`와 같은 조립). 무대는 SQL로 `sent_at`을 고치지 않는다.
- **받는 쪽이 설정을 읽는다**: bundle 넷의 환경 파일에 `kafkaBrokers`, core-svc에 `PEAKET_KAFKA_BROKERS`, trust-svc 둘(`services/trust-svc/dist/main.js`, Valkey·합성 규칙 `DEMO_TRUST_RULES`, 판정 텔레메트리 Kafka는 끔).
- **늦는 파드**: 두 번째 trust-svc(`gate-f025-trust-lag`)는 아무도 듣지 않는 포트를 브로커로 받아 설정을 받지 못한다. 관리 포트 `/metrics`는 답하므로 긁히면 `up` 1이고, 내리면 `up` 0이다. 처음부터 Prometheus 대상에 있다.
- **실제 Prometheus**: `deploy/local/observability.yaml`의 이미지(태그·다이제스트 그대로)와 `pods` 작업의 `relabel_configs`를 YAML로 읽어 그대로 쓴다. 쿠버네티스 파드 탐색 대신 정적 대상 `host.docker.internal:<관리 포트>`(`--add-host=host.docker.internal:host-gateway`)에 파드 탐색이 주는 메타 라벨(`__meta_kubernetes_pod_*`·`__meta_kubernetes_namespace`)을 붙인다. 그래서 `up`은 운영처럼 `namespace`·`pod`·`app`·`component`만 갖고 `service`는 갖지 않는다. 긁기 간격은 1초 [가정, 무대 값. 운영 5·15초]다.
- **파드 이름**(이름공간 `gate-f025`): bundle은 서비스마다 관리 포트가 따로라 서비스마다 파드 하나로 본다. `gate-f025-purchase-svc-0`·`gate-f025-payment-svc-0`·`gate-f025-queue-svc-0`·`gate-f025-admission-ctrl-0`, `gate-f025-core-svc-0`(core를 켰을 때), `gate-f025-trust-svc-0`, `gate-f025-trust-lag`.
- ops-svc에는 `PEAKET_PROMETHEUS_URL`(무대 Prometheus)을 준다. 무대 계정에 `commander2`(역할 commander)를 더한다. 명령 5의 두 번째 승인은 이 계정이 한다(감독 결정 D-4).
- 컨테이너 이름은 `gate-f034-kafka-*`·`gate-f034-prom-*`다. 무대가 끝날 때와 다음 시작 때 `docker rm -f -v`로 지운다(멈춘 컨테이너는 먼저 푼다).

덧붙임을 켰을 때만 여는 무대 끝점(끄면 404):

| 끝점 | 하는 일 |
| --- | --- |
| `GET /stage/status`의 `applyCheck` | `{ enabled: true, prometheusUrl, coreUrl(core를 켰을 때, 아니면 null), kafkaPaused, prometheusPaused, trustLagRunning, pods }`와 `accounts.commander2` |
| `POST /stage/apply/kafka` `{ "paused": boolean }` | 무대 Kafka 컨테이너만 `docker pause`·`unpause`하고 `docker inspect`로 바뀐 것을 본 뒤 `{ paused }` |
| `POST /stage/apply/prometheus` `{ "paused": boolean }` | 무대 Prometheus 컨테이너만, 같은 꼴 |
| `POST /stage/apply/trust-lag` `{ "running": boolean }` | 늦는 trust-svc를 띄우면 관리 포트 `/metrics`가 200일 때까지, 내리면 끝날 때까지 기다린 뒤 `{ running, pod: "gate-f025-trust-lag" }` |
| `GET /stage/apply/control-settings` | `{ configs, partitions, keys }`: `control.settings`의 동적 설정(`kafka-configs.sh --describe`), 파티션 수, 처음부터 읽은 레코드 키(중복 없이). Kafka가 멈춰 있으면 503 |

| 상태 | 무대에서 만드는 법 | 시험 |
| --- | --- | --- |
| 적용 확인 중 | 늦는 파드를 띄운 채 명령 5를 내면 나간 뒤 30초 동안 파드 1/2 | F025-STAGE ② |
| 적용 확인 안 됨 | 같은 명령이 나간 지 30초에 늦는 파드가 판에 못 미침(SEV3 하나) | F025-STAGE ② |
| 적용 확인됨 | 받는 파드가 모두 판 이상(명령 5는 늦는 파드를 내린 뒤 1분 다시 보기에서) | F025-STAGE ①~④ |
| 확인할 수 없음 | Prometheus 컨테이너를 멈춤(질의 2초 시간 초과) | F025-STAGE ③ |
| 보냄 · 전파 대기 | Kafka 컨테이너를 멈춤(릴레이가 보내지 못하고 쓴 지 5초가 지남) | F025-STAGE ④ |

```bash
# 저장소 뿌리(trust-svc·core-svc·ops-svc dist 포함)
pnpm build
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks (설정이 PEAKET_CONSOLE_STAGE_CORE=1·PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-apply
```

- 걸리는 시간: 무대 시작 2~8분, 시험 넷 약 10분(재인증 TOTP 30초 칸, 30초 창·1분 다시 보기를 실제 시간으로 지난다). Docker 잠금을 한 번에 15~20분 쥔다.
- 메모리: 기존 무대에 Kafka 브로커(힙 512MiB)·Prometheus·trust-svc 둘이 더해진다. 컨테이너 안 Kafka 도구는 힙 96MiB로 돌리고 토픽 만들기는 넷씩 나눠 돈다.
- 포트(4280·4281)는 `console-commands`와 같다. 설정이 `reuseExistingServer: false`라 덧붙임 없는 무대가 떠 있으면 포트 충돌로 시작하지 못한다. 그 무대를 먼저 내린다.
- Playwright가 무대 프로세스를 강제로 끝내면(Windows) 끝날 때의 정리가 돌지 못한다. 다음 무대 시작이 `gate-f034-*`를 지우거나, 손으로 `docker rm -f -v $(docker ps -aq --filter name=gate-f034-)`.
- 한계: 무대 파드 모양(bundle 넷을 관리 포트마다 파드 하나로 봄)과 1초 긁기는 운영과 다르다. 운영의 실제 지연(5·15초 긁기)은 재지 않는다(미실행 T4). 실제 Prometheus가 호스트 포트를 긁지 못하면(방화벽 등) 무대는 가짜로 바꾸지 않고 시작에서 멈춘다(감독 결정 D-2: 그때 감독에게 알린다).

## 데모 무대(데모 모드 ops-svc, F-03-7-demo)

접속기록 점검에서 commander가 한 명뿐인 데모 환경만 본인 이상 건을 '자기 점검(시연)'으로 닫을 수 있다(ADR-0162 결정 2). 서버는 설정값 `PEAKET_ENV=demo` 하나로 데모 환경인지 정한다.
`PEAKET_CONSOLE_STAGE_DEMO=1`이면 무대가 ops-svc 하나만 그 값으로 띄운다(`stage-demo.mjs`). identity-svc·core-svc·받는 쪽 넷은 `local` 그대로다. 켜지 않으면 지금 무대와 같다. 계획은 `docs/review/plans/F-03-7-demo.md`, 결과는 `docs/review/browser-check/F-03-7/actual-server-demo.md`다.

- **플래그 조합**: core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)와 함께만 쓴다(데모 ops-svc는 core 주소가 필수다). 적용 확인 덧붙임(`PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`)과 함께면 컨테이너를 띄우기 전에 멈춘다(Kafka가 둘이 되고 `commander2`가 'commander 한 명' 전제를 깬다).
- **무대 Kafka**: `apache/kafka:3.9.2` 한 대(KRaft, 자동 토픽 만들기 끔, 브로커 힙 512MiB). ops-svc가 읽는 토픽 다섯을 미리 만든다: 제어 토픽 둘(`control.settings`·`control.sessions-terminated`, 둘 다 끝까지 읽어야 ops-svc `/ready`가 200)은 `kafkaTopicArgs`의 명령 그대로, 소비자 토픽 셋은 ops-svc 빌드(`dist/consumers/index.js`)에서 이름을 읽어 파티션 1 [가정]로 만든다. 인증은 명시 평문 `PEAKET_KAFKA_AUTH=plaintext`다(local·ci·demo에서만 받는다, ADR-0425).
- **데모 전용 Valkey**: 재인증 jti·테넌트 한도 Redis(demo에서 필수)는 받는 쪽 넷의 Valkey를 나눠 쓰지 않고 컨테이너 하나를 따로 둔다(나눠 쓰면 재인증 확인이 흔들린 일이 있다).
- **파트너 DB 로그인**: ops 마이그레이션 뒤 ops DB에 로그인 사용자 `ops_partner_login`을 만들어 그룹 역할 `ops_partner`에 넣고 `PEAKET_PARTNER_DATABASE_URL`로 준다. ops-svc가 시작할 때 그 사용자가 특권·표 소유자가 아닌지 본다.
- **ops-svc에 더하는 값**: `PEAKET_ENV=demo`, `NODE_ENV=development`, `PEAKET_KAFKA_BROKERS`, `PEAKET_KAFKA_AUTH=plaintext`, `PEAKET_REAUTH_REDIS_URL`·`PEAKET_TENANT_REDIS_URL`(데모 Valkey), `PEAKET_PARTNER_DATABASE_URL`, `PEAKET_POD`, 그리고 수사기관 자료 추출 흉내 값 여섯(`PEAKET_PURCHASE_GRPC_ADDR`·`PEAKET_ACCESS_LOG_CLICKHOUSE_URL`·`PEAKET_COMPLIANCE_S3_ENDPOINT`는 아무도 듣지 않는 루프백 `127.0.0.1:1`, `PEAKET_AL_AUTHORITY_READER_PASSWORD`는 실행마다 만드는 값(상태·로그에 싣지 않음), `PEAKET_COMPLIANCE_BUCKET`·`PEAKET_COMPLIANCE_KMS_KEY_ID`는 [가정] 이름). demo는 `local`·`ci`가 아니라 ops-svc가 추출 설정 없이는 시작을 멈추지만(F-03-8-ops), 이 흐름은 추출을 부르지 않는다(`docs/review/plans/F-03-7-demo-fix.md`). 내부 토큰·core 주소(추출 원천 identity·payment·core 주소 포함)는 무대와 core 켜기가 준다. `POST /stage/ops/restart`로 다시 띄워도 같다.
- **상태 칸**: `GET /stage/status`의 `demo: { enabled, ready, opsEnv }`는 꺼져도 늘 있다(`{ enabled: false, ready: false, opsEnv: 'local' }`). `ready`는 Kafka·토픽과 데모 값으로 띄운 ops-svc `/ready`가 모두 끝났을 때 참이고, `opsEnv`는 무대가 ops-svc에 준 `PEAKET_ENV`다. Kafka 주소·로그인 비밀번호는 싣지 않는다.
- **컨테이너**: `gate-f034-kafka-demo-<pid>`·`gate-f034-redis-demo-<pid>`(받는 쪽 넷의 `gate-f034-pg-<pid>`·`gate-f034-redis-<pid>`와 함께 넷). 무대 프로세스가 신호를 받아 스스로 끝나면 끝날 때 `docker rm -f -v`로 지운다. **Windows에서 Playwright가 무대를 내리면 프로세스를 강제로 끝내 이 정리가 돌지 못하고 넷이 남는다**(시험 담당이 두 번 봄, 2026-12-05). 남은 것은 다음 무대 시작이 같은 접두사(`gate-f034-`)로 모두 지운다. 그 전에 Docker 잠금을 놓을 때는 손으로 지운다: `docker rm -f -v $(docker ps -aq --filter name=gate-f034-)`.

```bash
# 저장소 뿌리: 서비스 빌드와 **데모 콘솔** 빌드
pnpm exec turbo run build --filter=@peaket/core-svc --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle
PEAKET_CONSOLE_DEMO=1 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks (설정이 PEAKET_CONSOLE_STAGE_CORE=1·PEAKET_CONSOLE_STAGE_DEMO=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-demo

# 끝나면 저장소 뿌리에서 운영 빌드로 되돌린다
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build
```

- 무대는 `apps/console-host/dist` 하나를 낸다. 데모 빌드가 남은 채 `console-close`를 돌리면 T2-13이 '자기 점검(시연)' 0개 단언에서 실패하므로 꼭 운영 빌드로 되돌린다.
- 설정이 `reuseExistingServer: false`라 데모를 켜지 않은 무대가 떠 있으면 포트 충돌로 시작하지 못한다. 그 무대를 먼저 내린다.
- 엔진은 Chromium·Firefox다(이 흐름에는 재인증·패스키가 없다). Firefox가 뜨지 않는 PC는 `PEAKET_FIREFOX=system`을 더한다.
- 한계: 데모 모드는 ops-svc 하나뿐이라 다른 서비스 감사 기록의 데모 표시는 보지 않는다. 로컬 kind 데모 오버레이는 ops-svc를 `local`로 띄워(BAT-087) 이 흐름을 보일 수 없다.

## 추출 무대(수사기관 자료 추출, F-03-8-stage)

자료 주인 서비스 넷(identity·purchase·payment·core)의 실제 시작 파일이 자료 추출 원천(`AuthorityDataService` gRPC)을 싣고, ops-svc가 그것과 접속기록 DB·제출 파일 저장소를 실제로 불러 SCR-032 승인 → 제출 파일 → 내려받기 → 제출 기록이 도는지 본다.
`PEAKET_CONSOLE_STAGE_EXTRACT=1`이면 무대가 `stage-extract.mjs`를 싣는다. 켜지 않으면 지금 무대와 같다. 계획은 `docs/review/plans/F-03-8-stage.md`, 결과는 `docs/review/browser-check/F-03-8/actual-server-extract.md`다.

- **플래그 조합**: core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)와 함께만 쓴다(관련 게시물 원천과 다시 뽑기에서 멈출 원천이 core다). 적용 확인 덧붙임과 함께면 컨테이너를 띄우기 전에 멈춘다. 데모 켜기와 함께 쓰는 것은 막지 않고 추출 값이 데모의 흉내 값을 덮지만, 이 묶음은 그렇게 돌리지 않는다.
- **접속기록 DB**: ClickHouse(`clickhouse/clickhouse-server:24.12`, ops 통합 시험과 같은 판, `127.0.0.1`에만 연 포트, `TZ=UTC`). `data/clickhouse/access-log/001_access_log.sql`을 단일 노드(`MergeTree()`)로 바꿔 적용하고 TTL을 뗀다(지난 날짜 픽스처가 지워지지 않게). `002_users.sql`은 비밀번호 자리 다섯을 모두 실행마다 만든 값으로 바꿔 적용하고, 남은 자리가 있으면 멈춘다. ops-svc는 정본 자격 `al_authority_reader`(네 칸만 읽기, ADR-0430)로만 읽는다. **다른 점**: 시험이 픽스처를 `docker exec … clickhouse-client`로 넣도록 컨테이너 안 기본 사용자는 비밀번호 없이 두었다(무대 전용, 운영 자격 규칙과 다르다).
- **S3·KMS 흉내**: moto(`motoserver/moto:5.2.5`)에 버킷 `gate-extract-compliance` [가정]와 KMS 키 하나를 만든다. 준비 신호가 없어 버킷 만들기가 될 때까지 조건 대기한다. AWS SDK는 `services/ops-svc`의 의존에서 읽는다(새 패키지 없음). SSE-KMS는 흉내만이라 버킷 정책·객체 잠금·키 정책은 보지 않는다(실제 S3·KMS는 미실행 T4).
- **합본 purchase-svc**: 업무 gRPC 포트(`PEAKET_GRPC_HOST=127.0.0.1`·빈 포트)를 환경 파일에 더한다(`tools/local/v1-stage.mjs`는 고치지 않고 무대가 받은 결과에 얹는다). 합본이 준비된 뒤 그 포트가 열렸는지 접속으로 본다.
- **ops-svc에 더하는 값**(이름만): `PEAKET_PURCHASE_GRPC_ADDR`, `PEAKET_ACCESS_LOG_CLICKHOUSE_URL`, `PEAKET_AL_AUTHORITY_READER_PASSWORD`, `PEAKET_COMPLIANCE_BUCKET`, `PEAKET_COMPLIANCE_KMS_KEY_ID`, `PEAKET_COMPLIANCE_S3_ENDPOINT`, `AWS_ACCESS_KEY_ID`·`AWS_SECRET_ACCESS_KEY`(흉내 값)·`AWS_REGION`. identity·payment·core 주소와 내부 토큰은 무대·core 켜기가 준다. ops-svc는 `PEAKET_ENV=local` 그대로다(비-local의 '설정 빠짐 → 시작 실패'는 이 무대가 거치지 않는다). `POST /stage/ops/restart`로 다시 띄워도 같다.
- **상태 칸**: `GET /stage/status`의 `extract: { enabled, ready, opsMissing, purchaseGrpc, clickhouse: { containerId } | null, s3: { port, bucket } | null, core: 'up' | 'down' }`는 꺼져도 늘 있다. `opsMissing`은 ops-svc 시작 로그의 추출 경고 줄 `missing` 칸(줄이 없으면 `[]`, ops-svc가 안 떴으면 `null`)이고, `ready`는 두 컨테이너·표/사용자·버킷/키·purchase gRPC·ops-svc `/ready`가 끝나고 `opsMissing`이 빈 목록일 때 참이다. 비밀번호·토큰·흉내 자격은 싣지 않는다.
- **끝점**(켜지 않으면 404): `POST /stage/extract/probe` 본문 `{ service: 'identity'|'purchase'|'payment'|'core', token: 'stage'|'wrong', deadlineMs? }` → `{ code, details, elapsedMs }`(gRPC 상태 이름). 원천 하나에 `CountAuthorityRows`를 한 번 부른다(호출자 머리 `ops-svc`, `stage`는 무대 내부 토큰·core는 내부 http 토큰, `wrong`은 실행마다 만든 다른 값, 클라이언트 마감 기본 15초). `POST /stage/extract/core/stop`·`/start` → `{ core: 'down' }`·`{ core: 'up' }`(같은 포트·같은 로그인으로 다시 띄우고 `/ready` 200 뒤에 답한다).
- **컨테이너**: `gate-f034-ch-extract-<pid>`·`gate-f034-moto-extract-<pid>`(PostgreSQL·Valkey와 함께 넷). 데모 무대와 같이, Windows에서 Playwright가 무대를 내리면 끝날 때의 정리가 돌지 못해 남는다. 다음 무대 시작이 같은 접두사로 지우고, Docker 잠금을 놓기 전에는 손으로 `docker rm -f -v $(docker ps -aq --filter name=gate-f034-)`.

```bash
# 저장소 뿌리: 서비스 빌드(purchase·payment는 bundle 의존으로 함께)와 운영 콘솔 빌드
pnpm exec turbo run build --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/core-svc --filter=@peaket/bundle
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks (설정이 PEAKET_CONSOLE_STAGE_CORE=1·PEAKET_CONSOLE_STAGE_EXTRACT=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-extract
```

- 걸리는 시간: 무대 시작 약 1분, 시험 전체 15~20분 [가정]. 다시 뽑기 시험(T2-4)은 ops-svc 정비 작업의 실제 주기(5분, 선점 창 2분)를 조건 대기로 기다려 최악 약 7분이다.
- 메모리: 기존 core 무대에 ClickHouse(빈 표, 0.4~0.8GiB [가정])·moto(0.1~0.2GiB)가 더해진다. 여유 메모리가 4GB 밑이면 기다린다.
- 엔진: 추출 요청·승인을 화면으로 하는 시험은 패스키 가상 인증기가 있는 Chromium만, 서버 탐침은 Chromium 한 엔진만, Firefox는 요청·승인을 REST와 시험 도우미 서명 재인증으로 하고 화면에서는 보기·내려받기·제출 기록만 누른다.
- 설정이 `reuseExistingServer: false`라 추출을 켜지 않은 무대가 떠 있으면 포트 충돌로 시작하지 못한다. 그 무대를 먼저 내린다.

## 부정 예매 승인 무대(SCR-046, F-04-15-stage)

합성 `FRAUD_ACTION` 승인 업무를 실제 ops·identity·PostgreSQL에 넣고, 관제 콘솔에서 첫 열람(사람별) → KST → 409 다시 불러오기 → 재인증(비밀번호·TOTP·패스키) → 승인 실행까지 누른다. 계획은 `docs/review/plans/F-04-15-stage.md` §3.3·§4.3이다.

`PEAKET_CONSOLE_STAGE_FRAUD=1`이면 무대가 `stage-fraud.mjs`를 싣는다. 켜지 않으면 지금 무대와 같다(`/stage/fraud/seed`는 404, `/stage/status`의 `fraud` 칸은 거짓·빈 목록).

- **플래그 조합**: 적용 확인(`PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`)·데모(`PEAKET_CONSOLE_STAGE_DEMO=1`)·추출(`PEAKET_CONSOLE_STAGE_EXTRACT=1`)과 함께면 컨테이너를 띄우기 전에 멈춘다. core 켜기는 필요 없다.
- **무대 계정**: `investigator`(cs_lead, 승인 요청자)와 `commander2`(commander, 다른 사람이 연 요약)를 더한다. 기존 `commander`가 승인한다(계획 S-7).
- **더하는 것**: 합본 purchase-svc의 업무 gRPC 포트(`BookingRestrictionService`, 추출과 같은 방식)와 ops-svc의 `PEAKET_QUEUE_GRPC_URL`·`PEAKET_PURCHASE_GRPC_ADDR`(queue 업무 포트는 무대가 늘 연다). 두 주소가 없으면 이용 제한 걸기(RESTRICT)가 조립되지 않는다(`services/ops-svc/src/main.ts`). `POST /stage/ops/restart`로 다시 띄워도 같다.
- **상태 칸**: `GET /stage/status`의 `fraud: { enabled, ready, purchaseGrpc, queueGrpc, accounts: ['investigator','commander2'] }`(꺼져도 늘 있다). `ready`는 ops-svc `/ready` 200과 두 업무 gRPC가 열렸을 때 참이다. DB 주소·비밀은 싣지 않는다.
- **시드 끝점**: `POST /stage/fraud/seed` 본문 `{ tag, variants?: ['restrict'|'cancel'|'own'], eventId? }` → 무대가 `node tools/local/fraud-approval-seed.mjs --apply …`를 자식 프로세스로 불러 만든 결과 JSON(`created`·`skipped`·`approvals`·`verificationAccounts`·`identityRows`)을 그대로 돌려준다. `requester`는 `investigator`, `owner`는 `commander`, 이벤트는 무대 `eventId` 또는 본문 값이다. 실패면 500과 시드 exit 코드다.
- **identity 행**: 시드가 승인 대상 팬 계정마다 identity `account`(ACTIVE)와 `identity_verification` 행을 넣는다. 없으면 RESTRICT 실행이 `NO_VERIFICATION`으로 끝난다(계획 '감독에게' 4, M12).
- **패스키 서명 횟수**: 시험마다 새 브라우저 맥락이 가상 인증기를 새로 붙이므로, 시드 때 무대 관리 계정의 `admin_passkey.sign_count`를 0으로 맞춘다(무대 전용). 인증 절차(비밀번호·TOTP·패스키)는 그대로다.
- **시험**: `fraud-approval-actual.spec.mjs`(Chromium, 시간대 UTC). `page.route` 가로채기·서비스 시험 분기 없이 실제 무대를 쓴다. 일부러 낸 승인 POST 409 하나만 콘솔 오류로 허용한다.
- **컨테이너**: PostgreSQL·Valkey는 무대 공용이다(`gate-f034-pg-*`·`gate-f034-redis-*`). Windows에서 Playwright가 무대를 내리면 정리가 돌지 못해 남을 수 있다. 잠금을 놓기 전에 `docker rm -f -v $(docker ps -aq --filter name=gate-f034-)`로 지운다.

```bash
# 저장소 뿌리: 서비스(ops·identity·bundle)와 운영 콘솔 빌드
pnpm exec turbo run build --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks (설정이 PEAKET_CONSOLE_STAGE_FRAUD=1과 PEAKET_CONSOLE_STAGE_CORE=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-fraud
```

- 걸리는 시간: 무대 시작 약 1~2분, 시험 6개 8~10분(재인증 TOTP 30초 칸을 기다린다).
- 엔진: 재인증 패스키가 Chromium 가상 인증기(CDP WebAuthn)만 답하므로 Chromium 하나다.
- 포트(4280·4281)는 `console-commands`와 같고 `reuseExistingServer: false`다. 부정 예매 덧붙임을 켜지 않은 무대가 떠 있으면 먼저 내린다.

## 연구 내보내기 무대(SCR-069 연구 원천, LCH-330)

가명정보 취급자가 관제 메뉴 '연구 리플레이'에서 내보내기를 만들고, 새 탭의 포렌식 화면이 그 파일을 여는 길을 실제 서버로 누른다. 정본은 `docs/features/forensic-replay.md` §6.1~§6.8과 ADR-0526이다.

`PEAKET_CONSOLE_STAGE_RESEARCH=1`이면 무대가 `stage-research.mjs`를 싣는다. core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)와 함께만 쓰고, 다른 덧붙임과 함께면 컨테이너를 띄우기 전에 멈춘다.

- **ClickHouse**(`clickhouse/clickhouse-server:24.12`, 받아 둔 이미지만): 저장소의 브론즈 DDL·사용자 SQL·dbt 모델 SQL로 실버를 만든다. 만드는 코드는 ops 통합 시험의 `services/ops-svc/test-int/silver-models.ts` 그대로다. ops-svc는 `an_forensic_reader`로만 읽는다.
- **회차 하나**: 판매 일정은 core DB에, 1,200석 좌석맵 판은 임시 폴더에 둔다. 사건은 60명 몫의 합성 기록이다.
- **계정**: `handler`(commander, 가명정보 취급자)·`inspector`(commander, 부정 거래 조사관). 지정 없는 `commander`와 `operator`는 기존 계정이다.
- **결과서 승인(법률 확인 31번)**: 꺼진 채 시작한다. `POST /stage/research/review` 본문 `{ "approved": true }`가 ops-svc만 다시 띄워 켠다. 이 무대의 시험 값이고, 운영의 적정성 검토가 끝났다는 뜻이 아니다.
- **상태 칸**: `GET /stage/status`의 `research`. `privateValues`는 파일과 화면에 나오면 안 되는 값(회차 가명·좌석 ID)이고, 비밀번호는 싣지 않는다.
- **보지 않는 것**: dbt 실행과 적재 작업자, 운영의 배포 나눔(`ops-research`)과 게이트웨이, S3, 관제 콘솔과 관제 API의 주소가 다른 운영 배치(이 무대는 같은 출처다).

```bash
# 저장소 뿌리: 서비스, 운영 콘솔, 포렌식 운영 빌드
pnpm exec turbo run build --concurrency=2 --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle --filter=@peaket/core-svc
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build
PEAKET_FORENSICS_MODE=operating VITE_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/forensics build

# tools/web-checks
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<태그> pnpm run console-research
```

Docker 없이는 `node --test console-commands/stage-research.test.mjs`가 무대의 SQL·사건·환경 값을 본다.

## HTTPS 무대(WebKit 확인, F-03-7 T4)

HTTP 무대에서는 콘솔 로그인 쿠키(`__Host-peaket_ops_at`·`__Host-peaket_ops_rt`, Secure)를 WebKit이 저장하지 못해 `/stage/login` 뒤 `/login`으로 돌아간다.
`PEAKET_CONSOLE_COMMANDS_HTTPS=1`이면 미리보기(4280)와 무대 제어(4281)를 **같은 localhost PFX**로 HTTPS로 띄우고, `/stage/status`의 `previewUrl`·`/stage/login`의 redirect·cookie도 HTTPS 출처를 쓴다. 기본은 지금처럼 HTTP다.

### 인증서 만들기(Windows, 이 PC에 openssl 없음)

```powershell
# tools/web-checks/console-commands
powershell -NoProfile -ExecutionPolicy Bypass -File .\make-local-pfx.ps1
```

- 안에서 `New-SelfSignedCertificate -DnsName localhost`로 `Cert:\CurrentUser\My`에 만들고 `Export-PfxCertificate`로 `.cache/peaket-tools/peaket-localhost.pfx`에 내보낸 뒤 인증서를 지운다(관리자 권한 불필요).
- PFX 옆에 공개 인증서 `.cache/peaket-tools/peaket-localhost.crt`(PEM, 개인키 없음)도 남긴다. 무대의 node 요청(`stage.mjs`의 준비 확인, `stage-client.mjs`의 제어 요청)은 인증서 검증을 끄지 않고 이 인증서만 믿는다. 다른 자리에 두면 `PEAKET_PREVIEW_TLS_CA`로 알린다. 파일이 없으면 만드는 법을 알리며 멈춘다(검증을 끄는 대체 길은 없다).
- 기본 암호는 `peaket-local`이다. 로컬 시험용 공개 값이라 비밀로 다루지 않는다. 다른 암호를 쓰려면 `-Passphrase`로 넘긴다.
- `.cache/`는 `.gitignore`에 있어 PFX는 커밋되지 않는다. PFX를 저장소나 대화에 싣지 않는다.

Linux/CI(openssl):

```bash
mkdir -p .cache/peaket-tools
openssl req -x509 -newkey rsa:2048 -nodes -days 825 \
  -keyout .cache/peaket-tools/peaket-localhost.key \
  -out .cache/peaket-tools/peaket-localhost.crt \
  -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"
openssl pkcs12 -export \
  -out .cache/peaket-tools/peaket-localhost.pfx \
  -inkey .cache/peaket-tools/peaket-localhost.key \
  -in .cache/peaket-tools/peaket-localhost.crt \
  -passout pass:peaket-local
```

- `peaket-localhost.crt`(첫 명령의 `-out`)는 지우지 않는다. 무대의 node 요청이 믿는 공개 인증서다. `.key`는 PFX를 만든 뒤 지워도 된다.

### 실행

콘솔 빌드에 넣는 관제 API 주소도 HTTPS 출처여야 한다(무대가 빌드에 박힌 주소를 검증한다).

```powershell
# 저장소 뿌리
$env:PEAKET_OPS_API_ORIGIN='https://localhost:4280'; corepack pnpm --filter @peaket/console-host build

# tools/web-checks
$env:PEAKET_CONSOLE_COMMANDS_HTTPS='1'
$env:PEAKET_PREVIEW_TLS_PFX='D:\ticketpass\.cache\peaket-tools\peaket-localhost.pfx'
$env:PEAKET_PREVIEW_TLS_PFX_PASSPHRASE='peaket-local'
$env:PEAKET_PREVIEW_TLS_CA='D:\ticketpass\.cache\peaket-tools\peaket-localhost.crt'
corepack pnpm run console-webkit      # WebKit, 무대를 HTTPS로 새로 띄운다(1.5~7분). webkit-https 둘과 keyboard(FE-T18 2.1.4) 일곱
```

- `playwright.console-webkit.config.mjs`가 WebKit·`ignoreHTTPSErrors: true`·`workers: 1`로 무대를 띄운다. `webServer`에도 `ignoreHTTPSErrors: true`가 필요하다(준비 확인이 별도 설정이다).
- PFX 경로·암호·공개 인증서 경로를 생략하면 위 기본 경로와 `peaket-local`을 쓴다.
- 시험은 무대 자동 로그인(`/stage/login?account=commander&next=/audit`)으로 들어가 `__Host-` 쿠키의 Secure·Path=/·Domain 없음·HttpOnly를 확인하고, 실제 REST로 만든 명령 원장·체크포인트와 통보·자료 요청이 `/audit`·`/compliance?tab=requests`에 그려지는지 본다. WebKit의 cookie 조회는 SameSite를 늘 `None`으로 보고해 SameSite는 이 대본에서 읽지 않는다(서버는 Strict를 보낸다). 결과는 `docs/review/browser-check/F-03-7/actual-server-webkit.md`.
- HTTP 무대로 돌아갈 때는 네 환경 변수를 지우고 `PEAKET_OPS_API_ORIGIN=http://localhost:4280`으로 다시 빌드한다. 기존 `console-commands`·`console-audit` 설정은 HTTP 그대로다.

## 브라우저 확인(계획 §9, OPS-390)

```bash
# tools/web-checks
pnpm run console-browser-check
```

`browser-check.spec.mjs`가 시스템 Chrome(Playwright, 새 시험 프로필)으로 역할·실제 API·Tab 초점·대화상자 상태·명령 3·6·1·320/768을 본다. 패스키는 CDP 가상 인증기가 답한다. 결과는 `docs/review/browser-check/OPS-390.md`에 적었다.

연결된 Chrome에서 사람이 눌러 보는 확인은 무대의 자동 로그인 길을 쓴다(비밀번호·TOTP를 대화에 옮기지 않는다).
`http://localhost:4281/stage/login?account=commander|operator&next=/commands?event=<회차>`가 identity-svc에 실제 로그인하고 쿠키를 브라우저에 넘긴 뒤 콘솔로 보낸다.
같은 Chrome 프로필에서 계정을 바꾸면 이전 계정의 토큰 갱신과 `admin-login-busy`(30초)가 겹칠 수 있으므로, 두 계정이 동시에 필요한 확인은 Playwright 문맥 둘로 한다.

## 알려진 무대 한계

- identity-svc의 로그인 셈·패스키 챌린지와 ops-svc의 재인증 jti는 이 프로세스 메모리에 둔다(`PEAKET_ENV=local`). 받는 쪽 넷이 쓰는 Valkey의 100ms 마감과 같은 Redis를 나눠 쓰면 로그인·재인증이 503으로 흔들린다(무대 확인 2026-11-24).
- ops-svc의 dry-run 센 값 원천(BAT-365)은 아직 서버에 연결되지 않았다. 명령 1의 dry-run은 `predicted` 없이 `unavailable`만 오고, 화면은 그 응답 그대로 '세지 못함'을 그린다. T15 ②는 화면이 서버 응답과 같은지를 본다.
- Chromium 가상 인증기의 서명 횟수는 identity DB의 `admin_passkey.sign_count`에서 시작한다. 0에서 시작하면 서명 횟수 퇴행으로 422 `passkey-assertion-invalid`가 난다.
