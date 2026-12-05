# 작업 계획: F-02-5-close — 설정형 명령 5·8·9·12의 적용 확인 다섯 상태를 실서버 콘솔 무대에서 보고, kind에서 압축 토픽을 확인한다

- **묶음**: `F-02-5-close`. 기능 F-02-5(단계 OPS-300 `wbs 4.4.2 ①`)의 '목표 안 남은 것(ADR-0418)' 가운데 이 갈래(wave-console) 몫 둘만 끝낸다. 기준 커밋 `886d14415`(develop).
- **등급**: A — 계획 커밋에 `Batch-Grade: A`.
- **차례(A등급, ADR-0372·ADR-0381)**: 계획 → 시험(기준 트리에서 실패 확인) → 시험 리뷰 → 시험 고정 → 구현 → 구현 리뷰 → 지적 반영 → 게이트 → 브라우저 확인. 같은 갈래의 `F-03-5-close`·`F-03-7-close`가 develop에 합쳐진 트리 위에서 시작한다(감독에게 [확인]).
- **정본 우선**: 이 파일은 작업 목록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본: `docs/features/control-tower.md` §5 '설정형 명령의 적용 확인'(198행)·§14 C-T54(545행), ADR-0365 결정 10·14·15·20, ADR-0143 결정 2~4, `docs/observability.md` 497행, `docs/design/d5-screen-blueprint.md` §7.3 CMP-036 상태 표.
- **쉬운 말**: 봇 판정 강도(명령 5)·로그 레벨(명령 8)·후기 끄기(명령 9)·결제사 지정(명령 12)은 Kafka(서비스 사이에 사건을 나르는 우편함)의 '설정 게시판' `control.settings`로 퍼진다. 이 게시판은 압축 토픽(키마다 마지막 글만 남기는 게시판)이다. 받았다는 답(ack)이 없어서, 관제 서버(ops-svc)가 Prometheus(서비스들이 내는 숫자 지표를 모아 두는 저장소)에 "받는 파드가 모두 그 판을 적용했나"를 물어 카드에 다섯 상태(보냄·전파 대기, 적용 확인 중, 적용 확인됨, 적용 확인 안 됨, 확인할 수 없음)를 보인다. 서버 로직과 카드 그리기는 이미 단위·통합 시험으로 끝났고(F-02-5 T1, 잔여 2026-12-03), 남은 것은 **진짜 서버·진짜 Kafka·진짜 Prometheus를 이은 무대에서 브라우저로 그 다섯 상태를 실제로 만들어 보는 일**과 **로컬 kind 클러스터(내 PC 안의 작은 쿠버네티스)에서 그 게시판이 정말 압축 토픽으로 만들어지는지 보는 일**이다.
- **한 줄 결론**: 무대에 Kafka·Outbox 릴레이·실제 Prometheus 컨테이너·trust-svc 둘(하나는 Kafka에 닿지 못하게)을 더하면 다섯 상태를 가짜 없이 만들 수 있다. 다만 코드를 읽어 보니 **적용 확인 질의 `up{service="…"}`는 실제 Prometheus에서 늘 빈 결과**다(우리 긁기 설정은 `up`에 `service` 라벨을 붙이지 않고 `app`을 붙인다). 그래서 지금 코드로는 운영과 같은 Prometheus에서 늘 '확인할 수 없음'이다. 감독 결정(D-1)대로 이 묶음에서 `up{app=…}`로 고친다.

## 감독에게

- **[확인] 시작 조건**: `F-03-5-close`·`F-03-7-close`가 develop에 합쳐진 뒤에 시험 담당을 띄운다. 그 전에는 무대의 Docker 자리 확인(감독에게 3)과 core-svc 켜기(감독에게 2)가 없어 실패 확인부터 막힌다.

1. **결함: 적용 확인의 파드 목록 질의가 실제 Prometheus에서 비어 있다(높음, 감독 결정 D-1로 이 묶음에서 고침)**
   - 코드: `services/ops-svc/src/modules/commands/adapters/prometheus-settings-probe.ts` 86행 `up{service="${q.service}"} == 1`. 정본 ADR-0365 결정 10(56행)·15(92행)도 같은 질의 글이다.
   - 긁기 규칙: `deploy/local/observability.yaml` 54~84행 `pods` 작업은 대상 라벨로 `namespace`·`pod`·`app`·`component`만 붙이고 "지표 자체의 service 라벨은 덮지 않는다"고 적었다. 운영 PodMonitor(`deploy/platform/observability/prometheus/scrape-slo-fast.yaml` 26~29행)도 `app`만 붙이고, SLO 규칙은 `up{app="<서비스>"}`를 쓴다(`docs/observability.md` 373행). `up`은 Prometheus가 대상마다 만드는 시계열이라 대상 라벨만 갖는다. 그래서 `up{service=…}`는 늘 0건 → 프로브가 파드 0개 → `UNKNOWN`(`no-targets`)이다. 판 지표 `control_settings_applied_version{service,key}`는 지표 자체에 `service` 라벨이 있어 그대로 된다.
   - 지금 시험이 못 잡은 까닭: 단위 시험(`services/ops-svc/test/f025-prometheus-probe.test.ts` 68·232행)과 통합 시험의 가짜 Prometheus(`services/ops-svc/test-int/f025-apply-check.int.test.ts` 117·415행)가 `up{service=…}`를 그대로 받아 주는 가짜였다(진짜와 짝이 없는 가짜).
   - 고침: 질의를 `up{app="<서비스>"} == 1`로 바꾸고, ADR-0365 결정 10·15의 질의 글은 **구현 커밋이 함께** 고친다(새 ADR 없음, 감독 결정 D-1·D-7).
2. **차례와 겹침(F-03-5-close·F-03-7-close)**: 세 묶음 모두 `tools/web-checks/console-commands/stage.mjs`를 고친다. 겹칠 자리는 `buildAccounts`(322~340행, 계정 더하기), `opsEnvOf`(391~412행, ops 환경 값), `startBundleReceivers`의 `v1EnvFiles` 호출(537~548행), `statusView`(693~706행), `startController`의 경로 표(746~792행), `main`(794~841행)이고, `tools/web-checks/package.json` scripts 줄·README도 서로 줄을 더한다. 이 묶음은 덧붙임을 새 파일 `console-commands/stage-apply.mjs` 하나에 모으고, `stage.mjs`에는 플래그가 켜졌을 때 그 파일을 부르는 몇 줄만 더해 겹침을 줄인다. 이 계획은 F-03-7-close 계획(이 작업 폴더에 쓰인 판)이 인용한 F-03-5-close 계획 §4.5의 이름을 따른다: core-svc 켜기 `PEAKET_CONSOLE_STAGE_CORE=1`(core DB·core-svc를 띄우고 ops-svc에 `PEAKET_CORE_HTTP_URL`·`PEAKET_CORE_GRPC_URL`을 준다), `/stage/status`의 `core: { enabled, ready }`, ops-svc와 core-svc가 같은 `PEAKET_INTERNAL_TOKEN`(F-03-7-close가 맞춤). 이 묶음은 그 core-svc를 명령 9(후기 끄기)의 받는 쪽과 명령 12의 온세일 창 읽기에 쓰고, core에 `PEAKET_KAFKA_BROKERS`만 더한다. 합쳐진 코드가 그 이름과 다르면 합쳐진 코드를 따르고, 시험 전에 이 계획의 '공개 인터페이스'를 고치는 계획 커밋을 낸다.
3. **무대 Docker 자리 확인 코드**: 지금 `stage.mjs` 37~38·147~152행 `assertDockerSlot`은 `D:/ticketpass-locks/docker-2/owner.txt` 첫 줄이 `gate-F-03-4`여야 무대를 띄운다. F-03-5-close가 이것을 환경 값 `PEAKET_STAGE_DOCKER_SLOT`·`PEAKET_STAGE_DOCKER_OWNER`(이번 갈래는 `docker`·`wave-console`)로 바꾼다. 이 묶음은 새 이름을 만들지 않고 그 둘을 쓴다.
4. **명령 5의 두 번째 승인(감독 결정 D-4)**: 무대 계정 `commander2`가 승인한다. 정본(control-tower §3 5행) "요청자 아닌 operator 이상 1인 승인"과 코드(`services/ops-svc/src/modules/commands/domain/command.ts` 157행, 승인도 commander만)의 어긋남은 고치지 않고 '남은 위험'에 적어 감독 정리 목록으로 넘긴다.
5. **SEV3 경보의 종류(판단: 이 묶음에서 고치지 않음)**: `docs/observability.md` 497행은 적용 확인 안 됨을 'SEV3(`kind` control)'로 적었는데, 경보 목록은 내부 종류 `settings-apply-unconfirmed`를 계약 열거 밖이라 `kind: hygiene`·`sourceKind: settings-apply-unconfirmed`로 낸다(`services/ops-svc/src/modules/live/domain/alert-body.ts` 28~29행, 마이그레이션 0028 90~91행·0029 48~49행). 고치는 길은 둘인데 둘 다 작지 않다. ① 내부 종류 → 계약 종류 대응표를 두면 REST 본문(`alert-body.ts`)과 흐름 사건을 만드는 트리거 함수(`ops_push_alert_event`)가 같은 규칙이어야 하므로(그 파일 2~3행 주석) **ops-svc 새 마이그레이션**이 필요하다. 이 묶음 범위 밖(ops-svc 마이그레이션은 CS 갈래 몫)이다. ② 경보를 `kind: 'control'`로 열면(`control-watch.ts` 173행 선례) `sourceKind`도 `control`이 되어 내부 이름 `settings-apply-unconfirmed`(ADR-0365 결정 14)를 잃고, 그 이름으로 여닫기·단언하는 기존 시험(F025-APPLY·C-T54 ①)과 ADR까지 바뀐다. 그래서 이 묶음 시험은 `severity: SEV3`·`sourceKind`만 보고 `kind`는 보지 않으며, 어긋남은 '남은 위험'에 적는다.
6. **콘솔의 낡은 글(참고, F-03-7 몫)**: `apps/console-host/src/pages/commands/ui/connected/CommandCatalog.tsx` 95~97행 "그 밖의 명령은 이 콘솔에서는 아직 낼 수 없습니다"는 바로 아래 '그 밖의 명령' 위젯(`MoreCommands.tsx`)과 엇갈린다. `MoreCommands.tsx` 200행의 '계약 확정 전' 표지(명령 8·9)도 서버가 매개변수를 닫은 뒤(F-02-5 B2·B5)라 낡았을 수 있다. 이 묶음은 고치지 않는다.
7. **kind 비용과 범위**: 이 PC에서 `cluster.mjs up`은 약 4분 30초(`docs/review/measurements/F-09-8-kind.md`, 2026-11-26, Strimzi 0.47.0·Kafka 3.9.1), Docker Desktop은 CPU 32·메모리 23.46GiB(`docs/review/measurements/F-08-2-msr020.md`)다. 이 묶음의 kind 확인은 `up` 약 5분 + e2e 1~2분 + `down` 약 1분, **모두 8~10분 동안 `docker` 잠금을 쥔다**(이미지를 처음 받으면 몇 분 더). 메모리는 노드 + Kafka 브로커(한도 1Gi) + PostgreSQL + AWS 흉내 서버로 3~4GiB 어림이다. 이름이 겹치지 않게 전용 이름 `PEAKET_CLUSTER=wave-console-f025`, `PEAKET_GATEWAY_BASE_PORT=18741`을 쓰고 끝나면 지운다. **로컬에서 한 번 돌리고 결과를 결과 문서에 적으며, CI kind 잡에는 더하지 않는다**(감독 결정 D-6: CI kind 잡은 구간 5로 미룸, ADR-0332, 다른 갈래가 CI를 고침). **ops-svc가 낸 진짜 설정 사건이 kind 토픽에 쌓이는지**는 kind에 ops-svc Outbox 릴레이 배포(`ops-svc-outbox-relay`, 구간 5·INF-020)가 있어야 해서 이 묶음 밖이다. 대신 같은 선언으로 만든 토픽에 진짜 릴레이가 진짜 사건을 쌓는 것은 콘솔 무대의 실제 Kafka에서 본다(F025-STAGE ①-2).
8. **콘솔 무대 비용**: 지금 무대 시작 1.5~7분(README)에 Kafka·Prometheus 컨테이너와 trust-svc 둘을 더해 2~8분, 시험 넷 약 10분(명령 5의 재인증 두 번이 TOTP 30초 칸을 기다리고, 30초 창·1분 다시 보기를 실제로 지난다). 한 번에 **약 15~20분 `docker` 잠금**이다. 성능 측정은 하지 않는다.
9. **ADR**: 새 ADR 없음(감독 결정 D-7). ADR-0365 결정 10·15 문장 고침은 구현 커밋 몫이다.
10. **기록 몫(감독)**: 끝나면 단계 줄 OPS-300 꼬리 '목표 안 남은 것'에서 이 묶음의 두 몫(설정형 명령 5·8·9·12 `applyStatus` 다섯 상태 실서버 무대, kind `control.settings` 압축 토픽)을 지운다. 남는 T2는 F-09-8의 kind 리더 교체(Q-T12·G-09)·`/api/v1/rules`라 OPS-300은 체크하지 않는다. F-02-5 행은 남은 것이 미실행 T4(운영 MSK·Prometheus·Alertmanager)뿐이면 ADR-0418 결정대로 `완료`로 바꾸고, 비고에 '적용 확인 파드 목록 질의 고침(up{app})'을 한 구절 더한다. '남은 위험'의 넘길 것 셋(명령 5 승인 역할, 경보 `kind`, kind의 진짜 사건)을 정리 목록에 옮긴다.
11. **새 외부 패키지 없음**. 컨테이너 이미지는 저장소가 이미 쓰는 판이다: Kafka는 통합 시험의 `apache/kafka:3.9.2`, Prometheus는 로컬 관측 무대(`deploy/local/observability.yaml` 148행)와 같은 이미지·태그·다이제스트(`prom/prometheus:v3.14.0@sha256:e906cef9…`, 그 파일 값을 그대로)다. 이미지가 로컬에 없으면 구현 담당이 받아도 된다(감독 결정 D-2). ops-svc DB 마이그레이션 없음.

### 감독 결정(2026-12-04, claude-console-supervisor)

| # | 결정 | 이 계획에 반영한 곳 |
| --- | --- | --- |
| D-1 | 이 묶음에서 질의를 `up{app=…}`로 고친다. ADR-0365 결정 10·15 문장 고침은 **구현 커밋**이 함께 한다(계획 커밋에 넣지 않음) | 감독에게 1, 바뀔 파일 표의 ADR 행(역할 impl), 실패 확인 1·5 |
| D-2 | 무대는 실제 Prometheus 컨테이너를 쓴다. 이미지가 로컬에 없으면 구현 담당이 받아도 되고, 로컬 관측 무대와 같은 이미지·태그를 쓴다. 가짜 HTTP 서버 대체는 실제가 서지 않을 때만이고, 그 경우 구현 담당이 '감독에게'로 보고한다 | 다섯 상태를 만드는 법, 감독에게 11 |
| D-3 | 덧붙임은 플래그로만 켠다(`PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`, 기본 꺼짐) | 다섯 상태를 만드는 법, 공개 인터페이스 |
| D-4 | 명령 5 두 번째 승인은 무대 계정 `commander2`. 역할 결함은 고치지 않고 '남은 위험'에 적어 감독 정리 목록으로 넘긴다 | 감독에게 4, 남은 위험 |
| D-5 | Playwright 설정·스크립트는 시험 담당이 만든다 | 바뀔 파일 표 |
| D-6 | CI kind 잡에 더하지 않는다(구간 5로 미룸, ADR-0332, 다른 갈래가 CI를 고침). kind e2e는 로컬에서 한 번 돌리고 결과 문서에 적는다 | 감독에게 7, 바뀔 파일 표(CI 줄 뺌), 게이트 |
| D-7 | 새 ADR 없음 | 감독에게 9 |
| 참고 5 | 경보 `kind: hygiene` 대 정본 `control`은 계획 담당 판단에 맡김 → **이 묶음에서 고치지 않고 '남은 위험'**(새 마이그레이션이 필요하거나 내부 이름을 잃음, 감독에게 5) | 감독에게 5, 남은 위험 |

## 계획

### 범위·비목표

**하는 것**

- **몫 1 — 실서버 무대의 적용 확인 다섯 상태(T2)**: console-commands 무대(실제 ops-svc·identity-svc·받는 쪽 넷(bundle)·core-svc·콘솔 운영 빌드)에 실제 Kafka·ops Outbox 릴레이·실제 Prometheus·trust-svc 둘을 더하고, 명령 5·8·9·12를 콘솔로 내어 명령 카드가 다섯 상태를 차례로 보이는지 브라우저(Playwright Chromium)로 본다. 명령마다 한 번 이상 '적용 확인됨'에 닿고, 다섯 상태가 각각 한 번 이상 나온다.
- **몫 1의 제품 고침**: 감독에게 1의 결함(`up{service}` → `up{app}`)을 고치고, 실제 Prometheus로 프로브를 보는 서비스 시험을 더한다. ADR-0365 결정 10·15 문장도 같은 구현 커밋에서 고친다.
- **몫 2 — kind `control.settings` 압축 토픽(T2)**: 로컬 kind(Strimzi Kafka)에서 무대가 쓰는 생성 인자(`kafkaTopicArgs`)로 만든 `control.settings`의 토픽 설정이 정본 값(ADR-0365 결정 20)인지, 브로커가 키 없는 레코드를 실제로 거절하는지(압축 정책이 걸렸다는 증거) 로컬에서 한 번 본다.

**하지 않는 것**

- kind 리더 교체(Q-T12·G-09)·`/api/v1/rules`(F-09-8), 운영 MSK·Prometheus·Alertmanager(미실행 T4), ops-svc DB 마이그레이션(CS 갈래), CI kind 잡에 e2e 더하기(D-6).
- kind에서 ops-svc가 낸 진짜 사건이 쌓이는지(감독에게 7, 릴레이 배포는 구간 5).
- 명령 5 승인 역할 결함(D-4), 경보 `kind` 정본 맞추기(감독에게 5), 콘솔 낡은 글(감독에게 6), 명령 5 효과 줄(F-03-7).
- 10분 30초 정지·만료(명령 8 30분)·되돌리기 단계 행: 단위·통합 시험(F025-APPLY·C-T54 ①~④)이 본다. 무대에서는 명령 9 되돌리기 하나만 본다(무대 정리 겸).
- 성능 측정.

### 현재 상태(직접 확인한 파일·줄)

| 무엇 | 지금 | 자리 |
| --- | --- | --- |
| 적용 확인 서버 로직 | 상태 다섯·경계(5초·30초·1분·10분 30초)·경보 열기·닫기가 있다. 처음 행은 `CHECKING`, 나가지 않은 채 5초가 지나면 `OUTBOX_WAITING`, Prometheus 실패는 `UNKNOWN` | `services/ops-svc/src/modules/commands/domain/apply-check.ts` 66~144행, `application/execute-command.ts` 138행, `domain/command-writes.ts` 323행 |
| 프로브 조립 | `PEAKET_PROMETHEUS_URL`이 있으면 실제 질의, local에서 없으면 늘 `prometheus-not-wired`(UNKNOWN) | `adapters/prometheus-settings-probe.ts` 112~131행, `src/main.ts` 412행 |
| 프로브 질의 | `up{service="<s>"} == 1`과 `control_settings_applied_version{service,key}`, 파드는 `pod` 라벨로 잇는다. **첫 질의는 실제 Prometheus에서 늘 빈 결과**(감독에게 1) | `prometheus-settings-probe.ts` 84~88행, ADR-0365 56·92행 |
| 긁기 라벨 규칙 | `up`에 붙는 대상 라벨은 `namespace`·`pod`·`app`·`component`. `service`는 지표 자체 라벨만 | `deploy/local/observability.yaml` 54~84행, `deploy/platform/observability/prometheus/scrape-slo-fast.yaml` 26~29행 |
| 판 지표 | 모든 서비스의 설정 저장이 키마다 `control_settings_applied_version{service,key}`를 판(밀리초)으로 둔다 | `packages/platform/src/control.ts` 124·165행 |
| 받는 쪽 설정 소비 | `PEAKET_KAFKA_BROKERS`가 없으면 local에서 소비를 켜지 않는다(경고만) | `packages/platform/src/stream-worker.ts` 1044~1061행 |
| 받는 서비스 표 | `LOG_LEVEL:<s>`→s, `FEATURE_FLAG:reviews`→core-svc, `BOT_LEVEL`→trust-svc, `<회차>:PG_ASSIGNMENT:`→payment-svc | `domain/setting-commands.ts` 94~104행 |
| 명령 상세의 `delivery` | 설정형 명령(과 명령 12)은 마지막 적용 확인 행으로 `APPLY_CHECK` | `application/get-command.ts` 20~22행 |
| 경보 본문 | 계약 열거 밖 내부 종류는 `kind: hygiene`, 내부 이름은 `sourceKind`. 트리거 함수와 같은 규칙이어야 함 | `services/ops-svc/src/modules/live/domain/alert-body.ts` 1~3·28~29행, 마이그레이션 0029 22·48~49행 |
| Outbox 릴레이 | 별도 프로세스 `dist/relay.js`. 파드 밖에서는 Lease API(`inClusterLeaseApi`)가 던져 못 띄운다. 조립 함수 `startOpsRelay`는 시험처럼 `memoryLeaseApi`로 부를 수 있다 | `services/ops-svc/src/relay.ts` 23행, `packages/platform/src/lease.ts` 326~329행, `src/relay-app.ts` 33~49행, `test-int/f025-apply-check.int.test.ts` 238~254행 |
| 콘솔 카드 | 다섯 상태마다 배지 글·줄·안내, 못 미친 파드 목록(`판 없음(설정을 받지 못함)`), 움직이는 상태면 3초마다 다시 읽음 | `apps/console-host/src/pages/commands/model/card-state.ts` 73·88~121행, `ui/connected/CommandCard.tsx` 51~73·189~195행, `model/command-sync.ts` 18·90행 |
| 콘솔 작성 화면 | '그 밖의 명령' 위젯에서 명령 5·8·9·12(`BOT_LEVEL`·`LOG_LEVEL`·`FEATURE_OFF`·`PG_ASSIGN`)를 고르고 '보내기'. dry-run 결과가 없으면 재인증을 묻는다 | `ui/connected/MoreCommands.tsx` 14·200~262행, `ui/ConnectedPage.tsx` 526~534·576행 |
| 승인 방식 | 명령 5는 2인(commander 요청·commander 승인, 감독에게 4), 명령 8·9·12는 1인(접수 뒤 바로 실행) | `domain/command.ts` 157~164·202~211행 |
| 명령 12 온세일 창 | core 판매 설정이 404(판매 승인 전)면 창 밖이라 받는다. core 주소가 없으면 503 | `adapters/http-core-sale-start.ts` 16~28행, `domain/onsale-window.ts` 12~15행, `src/main.ts` 128·460행 |
| 무대 | Kafka·릴레이·Prometheus 없음, ops 환경 값에 `PEAKET_PROMETHEUS_URL`·`PEAKET_KAFKA_BROKERS` 없음, bundle 환경 파일에 `kafkaBrokers` 없음, trust-svc·core-svc 없음(core-svc 켜기 `PEAKET_CONSOLE_STAGE_CORE=1`은 F-03-5-close가 더함). 그래서 지금 무대에서 설정형 명령은 5초 뒤 '보냄 · 전파 대기'에 머문다 | `tools/web-checks/console-commands/stage.mjs` 391~412·537~548·580·794~826행 |
| 무대 시험 | 명령 1·3·6(ACK 갈래)만. 설정 `testMatch`가 `commands.spec.mjs`로 끝나는 파일만 고른다 | `tools/web-checks/console-commands/commands.spec.mjs`, `tools/web-checks/playwright.console-commands.config.mjs` |
| bundle 환경 파일 | `v1EnvFiles({ kafkaBrokers })`를 주면 넷 모두 `PEAKET_KAFKA_BROKERS`를 받는다 | `tools/local/v1-stage.mjs` 116~177행 |
| 토픽 선언 | `V1_KAFKA_TOPICS`에 `control.settings`, `KAFKA_TOPIC_CONFIGS`에 압축 설정 셋, `kafkaTopicArgs`가 `--config`를 이름 차례로 붙인다. 단위 시험 F025-TOPIC 4/4 | `tools/local/v1-objects.mjs` 31·38~44·426~433행, `tools/local/v1-stage.test.mjs` 185~210행 |
| kind에서 토픽 만들기 | `v1`·`demo` 하위 명령만 만든다(`up`은 Kafka 준비까지만 기다림). kind에서 한 번도 확인하지 않았다(F-02-5 T1 마감 감사 '남은 것') | `tools/local/cluster.mjs` 165·948~950·1443~1444행 |
| trust-svc 합성 규칙 | 무대가 쓸 수 있는 공개 합성 규칙 `DEMO_TRUST_RULES` | `tools/local/demo-objects.mjs` 602행 |
| 실제 Prometheus 시험 선례 | 실제 이미지가 호스트 프로세스를 `host.docker.internal`(+ `--add-host=host.docker.internal:host-gateway`)로 1초마다 긁는다 | `packages/platform/test-int/prometheus-exemplars.int.test.ts` 5·44~46행 |
| 장부 | `node tools/ci/ledger.mjs --batch F-02-5 --require`: 항목 7·자동 시험 7·빈칸 0(이 계획 쓸 때 다시 돌림) | `docs/BUILD_ORDER.md` 62행 |

### 다섯 상태를 만드는 법(무대 설계)

무대 플래그 `PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`이 켜졌을 때만 아래를 더한다(기본 꺼짐, 꺼지면 지금 무대와 같다, D-3). ops-svc 안의 로직은 하나도 바꿔 끼우지 않는다.

- **실제 Kafka**: `apache/kafka:3.9.2` 컨테이너 하나(KRaft, 자동 토픽 만들기 끔, 광고 주소 `127.0.0.1:<빈 포트>`, 힙을 작게). 토픽은 `tools/local/v1-objects.mjs`의 `V1_KAFKA_TOPICS`와 `KAFKA_TOPIC_CONFIGS`를 읽어 컨테이너 안 `kafka-topics.sh --create --if-not-exists … --config <k>=<v>`로 만든다(정본 값을 옮겨 적지 않는다). Kafka를 켠 무대 프로세스(core-svc·trust-svc·bundle)가 읽거나 쓰는 다른 토픽도 미리 만든다(목록은 구현이 시작 로그로 확인해 적는다).
- **실제 Outbox 릴레이**: ops-svc 빌드의 `dist/relay-app.js` `startOpsRelay`를 무대 프로세스 안에서 부른다(플랫폼 `memoryLeaseApi`, `createKafkaProducer`·`kafkaOutboxPublisher`, Outbox·정비 DB는 ops DB 주소). 통합 시험(`f025-apply-check.int.test.ts` 238~254행)과 같은 조립이다. 무대가 SQL로 `sent_at`을 고치지 않는다.
- **받는 쪽이 설정을 소비**: bundle 넷의 환경 파일에 `kafkaBrokers`, core-svc(F-03-5-close의 core 켜기)에 `PEAKET_KAFKA_BROKERS`, 새 trust-svc(`dist/main.js`, Valkey·`DEMO_TRUST_RULES` 규칙 파일·텔레메트리 Kafka 끔)에 `PEAKET_KAFKA_BROKERS`.
- **실제 Prometheus(D-2)**: 로컬 관측 무대와 같은 이미지(`deploy/local/observability.yaml` 148행의 `prom/prometheus:v3.14.0`과 다이제스트) 컨테이너(`--add-host=host.docker.internal:host-gateway`). 긁기 작업 하나(`job_name: pods`, 1초 [가정, 무대 값. 운영 5·15초])에 받는 쪽 파드마다 정적 대상 `host.docker.internal:<관리 포트>`를 두고, 대상 라벨로 쿠버네티스 탐색이 주는 메타 라벨(`__meta_kubernetes_pod_annotation_prometheus_io_scrape: "true"`, `__meta_kubernetes_pod_phase: Running`, `__meta_kubernetes_pod_annotation_prometheus_io_path: /metrics`, `__meta_kubernetes_pod_annotation_prometheus_io_port`, `__meta_kubernetes_namespace: gate-f025`, `__meta_kubernetes_pod_name`, `__meta_kubernetes_pod_label_app_kubernetes_io_name: <서비스>`)을 넣는다. `relabel_configs`는 `deploy/local/observability.yaml`의 `pods` 작업 것을 YAML로 읽어 그대로 쓴다(손으로 옮겨 적지 않는다). 그래서 무대의 `up`도 운영처럼 `app`·`pod`만 갖는다. 정적 대상에 `__meta_*` 라벨을 넣을 수 없으면 [가정], 같은 결과 라벨(`namespace`·`pod`·`app`)을 바로 넣고 그 까닭을 README에 적는다(`service`는 넣지 않는다).
- **가짜로 바꾸는 조건(D-2)**: 컨테이너가 호스트 포트를 긁지 못해(Windows 방화벽 등) 실제 Prometheus가 서지 않을 때만, 무대 안 가짜 HTTP 서버(받는 쪽의 실제 `/metrics`를 읽어 두 질의만 답하고, 대상 라벨은 위 긁기 규칙과 같게 `service` 없이, 다른 질의는 Prometheus 오류 꼴 400)로 바꾼다. 그 경우 구현 담당은 시도한 것·막힌 까닭을 '리뷰' 절의 구현 결과 문단에 적고 감독에게 보고한다.
- **파드 이름**: bundle은 서비스마다 관리 포트가 따로라 서비스마다 파드 하나로 본다: `gate-f025-purchase-svc-0`·`gate-f025-payment-svc-0`·`gate-f025-queue-svc-0`·`gate-f025-admission-ctrl-0`, `gate-f025-core-svc-0`, `gate-f025-trust-svc-0`, 늦는 파드 `gate-f025-trust-lag`(운영은 서비스마다 다른 파드라는 모양을 따른 무대 선택).
- **늦는 파드**: 두 번째 trust-svc 프로세스(`gate-f025-trust-lag`)를 `PEAKET_KAFKA_BROKERS=127.0.0.1:<아무도 듣지 않는 포트>`로 띄운다. 관리 포트 `/metrics`는 답하므로 `up=1`이지만 설정을 받지 못해 판 지표가 없다. 내리면 긁기가 실패해 `up=0`이 되고 `== 1`에서 빠진다. 이 대상은 처음부터 Prometheus 설정에 있고, 프로세스를 띄우고 내리는 것만으로 나타나고 사라진다.

| 상태 | 무대에서 만드는 법(가짜 없음) | 명령 |
| --- | --- | --- |
| 적용 확인 중(`CHECKING`) | 늦는 파드를 띄운 채 명령을 내면 나간 뒤 30초 동안 파드 1/2 | 명령 5 |
| 적용 확인 안 됨(`UNCONFIRMED`) | 같은 명령이 나간 지 30초에 늦는 파드가 판에 못 미침 → SEV3 하나 | 명령 5 |
| 적용 확인됨(`CONFIRMED`) | 받는 파드가 모두 판 이상. 명령 5는 늦는 파드를 내린 뒤 1분 다시 보기에서, 나머지는 바로 | 명령 5·8·9·12 |
| 확인할 수 없음(`UNKNOWN`) | Prometheus 컨테이너를 `docker pause` → 프로브 2초 시간 초과 | 명령 12 |
| 보냄 · 전파 대기(`OUTBOX_WAITING`) | Kafka 컨테이너를 `docker pause` → 릴레이가 보내지 못하고 쓴 지 5초가 지남 | 명령 9 |

### 바뀔 파일(역할 칸)

| 파일 | 역할 | 무엇 |
| --- | --- | --- |
| `services/ops-svc/test/f025-prometheus-probe.test.ts` | test | 질의 글 단언 둘(68·232행)과 머리 주석(6행)을 `up{app=…}`로 |
| `services/ops-svc/test-int/f025-apply-check.int.test.ts` | test | 시험용 가짜 Prometheus가 `up{app="<s>"} == 1`만 받게(117·415행 근처), 모르는 질의는 Prometheus 오류 꼴 400 |
| `services/ops-svc/test-int/f025-prometheus-real.int.test.ts`(새) | test | F025-PROM ⑫⑬: 실제 Prometheus와 실제 프로브의 짝 시험 |
| `tools/web-checks/console-commands/apply-status.spec.mjs`(새) | test | F025-STAGE ①~④ 실서버 무대 시험 |
| `tools/web-checks/playwright.console-apply.config.mjs`(새) | test | 새 spec만 고르는 설정, 무대 플래그를 켜는 `webServer.env`(D-5) |
| `tools/web-checks/package.json` | test | 스크립트 한 줄 `console-apply`(의존성·잠금 파일은 바꾸지 않는다, D-5) |
| `tools/local/e2e/f025-control-settings-topic.e2e.mjs`(새) | test | F025-KIND ①② kind 압축 토픽(로컬 실행만, CI에 더하지 않음) |
| `services/ops-svc/src/modules/commands/adapters/prometheus-settings-probe.ts` | impl | 파드 목록 질의를 `up{app="<s>"} == 1`로(라벨 검사·판 질의는 그대로) |
| `docs/adr/0365-apply-control-dispatch-version-ledger-receiver-fields-settings-apply-check.md` | impl(위 프로브 고침과 같은 구현 커밋, D-1) | 결정 10(56행)·15(92행)의 `up{service="<서비스>"}`를 `up{app="<서비스>"}`로, 까닭 한 구절(긁기 라벨 규칙 `docs/observability.md` 373행·`deploy/local/observability.yaml`) |
| `tools/web-checks/console-commands/stage-apply.mjs`(새) | impl | 무대 덧붙임 전부: Kafka·토픽, 릴레이, Prometheus 설정 만들기·컨테이너, trust-svc 둘, 제어 경로, 상태 칸 |
| `tools/web-checks/console-commands/stage.mjs` | impl | 플래그 읽기, `commander2` 계정, bundle·core·ops 환경 값에 덧붙임, `stage-apply.mjs` 부르기, 끝낼 때 정리(컨테이너 `docker rm -f -v`) |
| `tools/web-checks/console-commands/README.md` | impl | '적용 확인 무대' 절: 실행법·잠금·한계 |
| `docs/review/measurements/F-02-5-close-kind.md`(새) | impl(게이트를 돈 담당) | kind 로컬 실행 기록(시각·판·걸린 시간·결과·실패 확인) |
| `docs/review/browser-check/F-02-5/actual-server-apply-status.md`(새, 예정) | 게이트 뒤 브라우저 확인 담당(감독 지정, 문서만) | 사람 눈 확인 기록과 그림 |

- 시험 파일을 구현 커밋이 바꾸지 않는다(roles-check). Playwright 설정·스크립트는 시험 파일 이름 꼴이 아니지만 시험 담당이 만들고(D-5), 구현은 `testMatch`·시간 한도를 바꿀 일이 있으면 '시험 이의'로 올린다.
- `services/ops-svc`의 다른 파일, `packages/platform`, 콘솔(`apps/console-host`), `tools/local/*.mjs`(시험 밖), `.github/workflows/`는 고치지 않는다. 고쳐야 하면 구현 메모에 까닭을 적는다.

### 공개 인터페이스(시험이 이 이름·꼴을 그대로 쓴다)

**제품(ops-svc)**

- `PrometheusSettingsProbe({ url, fetch?, timeoutMs? }).probe({ service, messageKey, version })`가 보내는 즉시 질의(`GET /api/v1/query`)는 정확히 둘: `up{app="<service>"} == 1`, `control_settings_applied_version{service="<service>",key="<messageKey>"}`. 파드는 결과의 `pod` 라벨로 잇는다. 라벨 검사(`PROM_LABEL_VALUE`, 서비스 목록)·2초 한도·결과 꼴 `ProbeResult`는 지금 그대로다.

**무대(플래그 `PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`일 때만, 꺼지면 아래 경로는 404이고 상태 칸은 없다)**

- `GET /stage/status`에 더해지는 칸:
  - `accounts.commander2`: 다른 계정과 같은 꼴(역할 `commander`).
  - `applyCheck`: `{ enabled: true, prometheusUrl: "http://127.0.0.1:<포트>", coreUrl: "http://127.0.0.1:<core 앱 포트>" 또는 null, kafkaPaused: boolean, prometheusPaused: boolean, trustLagRunning: boolean, pods: { "purchase-svc": "gate-f025-purchase-svc-0", "payment-svc": "gate-f025-payment-svc-0", "core-svc": "gate-f025-core-svc-0", "trust-svc": "gate-f025-trust-svc-0", "trustLag": "gate-f025-trust-lag" } }`. `coreUrl`은 core를 켰을 때만 값이 있고(비밀이 아닌 주소만), 시험이 core 후기 경로를 직접 부를 때 쓴다.
  - core 켜짐 여부는 F-03-5-close의 `core: { enabled, ready }`를 그대로 쓴다(감독에게 2).
- `POST /stage/apply/kafka` 본문 `{ "paused": true }` 또는 `{ "paused": false }` → 200 `{ "paused": <값> }`. 무대 Kafka 컨테이너만 `docker pause`·`unpause`하고 `docker inspect`로 바뀐 것을 본 뒤 답한다.
- `POST /stage/apply/prometheus` 본문 `{ "paused": boolean }` → 200 `{ "paused": <값> }`. 무대 Prometheus 컨테이너만.
- `POST /stage/apply/trust-lag` 본문 `{ "running": boolean }` → 200 `{ "running": <값>, "pod": "gate-f025-trust-lag" }`. 띄울 때는 그 프로세스 관리 포트 `/metrics`가 200일 때까지(준비 상태가 아니라 긁힐 수 있을 때까지) 기다려 답하고, 내릴 때는 프로세스가 끝날 때까지 기다린다.
- `GET /stage/apply/control-settings` → 200 `{ "configs": { "<설정 이름>": "<값>", … }, "partitions": <수>, "keys": ["<메시지 키>", …] }`. 무대 Kafka의 `control.settings` 동적 설정(`kafka-configs.sh --describe`)과 파티션 수, 처음부터 읽은 레코드의 키 목록(중복 없이). Kafka가 멈춰 있으면 503.
- 컨테이너 이름은 기존 접두사 `gate-f034-`를 쓴다(시작할 때 남은 것을 지우는 `removeStaleContainers`가 함께 지운다). 늦는 trust-svc의 관리 포트는 무대 시작 때 정해 Prometheus 설정에 넣는다.

**실행**

- `tools/web-checks`에서 `pnpm run console-apply`(= `playwright test -c playwright.console-apply.config.mjs`). 설정: `testMatch: /apply-status\.spec\.mjs$/`, Chromium, `workers: 1`, 시험 한도 420초 [가정], `webServer`는 `node console-commands/stage.mjs`에 `env: { PEAKET_CONSOLE_STAGE_CORE: '1', PEAKET_CONSOLE_COMMANDS_APPLY_CHECK: '1' }`, 준비 한도 600초, `reuseExistingServer: false`(플래그 없는 무대를 잘못 다시 쓰지 않게), JUnit `reports/console-apply.junit.xml`. 실행은 F-03-5-close의 Docker 자리 값과 함께: `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console pnpm run console-apply`.
- kind e2e(로컬만): `PEAKET_CLUSTER=<이름> node --test --test-timeout=600000 tools/local/e2e/f025-control-settings-topic.e2e.mjs`. `PEAKET_CLUSTER`가 없으면 `cluster.mjs` 기본 이름 `peaket`. `cluster.mjs`의 `kubectl` 도우미를 f026 e2e처럼 환경 값을 먼저 정하고 동적으로 불러 쓴다.

### 판정 항목별 시험

시험 이름에 ID와 세부 번호를 단다. 단언 값(30초·5초·1분, 카드 글, 압축 설정 셋)은 정본(control-tower §14 C-T54, `docs/design/d5-screen-blueprint.md` §7.3, ADR-0365 결정 14·15·20, ADR-0143 결정 4)에서 시험 안에 적고 코드 상수를 가져오지 않는다. 고정 대기(`waitForTimeout`)를 쓰지 않는다. '30초가 지나도 아니다' 같은 시간 조건은 서버 상태를 1초 안쪽 간격으로 다시 읽으며 그 시각까지 매번 단언한다.

| ID·세부 | 무엇을 본다(단언) | 파일 | Docker·kind |
| --- | --- | --- | --- |
| F025-PROM ⑫ C-T54 | `deploy/local/observability.yaml`의 `pods` 긁기 규칙을 그대로 쓴 실제 Prometheus(같은 이미지)가 호스트의 작은 지표 서버 둘(서비스 `purchase-svc`, 파드 A는 그 키 판 지표 있음, 파드 B는 없음)을 긁을 때, 실제 `PrometheusSettingsProbe.probe()`가 `{ ok: true, pods: [A(판), B(판 없음)] }`를 준다(파드 2개). 기준 트리는 파드 0개 | `services/ops-svc/test-int/f025-prometheus-real.int.test.ts` | Docker(Prometheus) |
| F025-PROM ⑬ C-T54 | 파드 B 지표 서버를 닫으면 다음 질의에서 B가 빠지고(`up` 0), A만 남는다 | 같은 파일 | Docker |
| F025-PROM(고침) | 기존 단위 시험이 보는 질의 글을 `up{app="<서비스>"} == 1`로 | `services/ops-svc/test/f025-prometheus-probe.test.ts` | 없음 |
| C-T54 ①~④(고침) | 시험용 가짜 Prometheus가 `up{app=…}`만 받게 바꾼 뒤에도 그대로 통과 | `services/ops-svc/test-int/f025-apply-check.int.test.ts` | Docker(PostgreSQL·Kafka) |
| F025-STAGE ① C-T54 | ①-1 operator가 '그 밖의 명령'에서 명령 8(`purchase-svc`, `DEBUG`)을 보내면 서버 `ACKED` 뒤 20초 [가정: 바퀴 5초 + 카드 3초 + 릴레이·긁기] 안에 카드가 '적용 확인됨 · 적용 판에 닿은 파드 1/1'이고, 서버 `delivery`가 `{ kind: APPLY_CHECK, applyStatus: CONFIRMED, targetCount: 1, ackedCount: 1, unackedTargets: [] }`. ①-2 `GET /stage/apply/control-settings`의 `configs`가 `cleanup.policy=compact`·`min.compaction.lag.ms=86400000`·`delete.retention.ms=604800000`, `keys`에 `PLATFORM:LOG_LEVEL:purchase-svc` | `tools/web-checks/console-commands/apply-status.spec.mjs` | Docker(무대) |
| F025-STAGE ② C-T54 | ②-1 늦는 trust 파드를 띄워 실제 Prometheus에서 `up{pod="gate-f025-trust-lag"}`가 1이 된 뒤, commander가 명령 5(`AGGRESSIVE`)를 재인증해 내고 commander2가 재인증해 승인하면 카드가 '적용 확인 중'이고 '적용 판에 닿은 파드 1/2'를 한 번 이상 보인다. ②-2 카드가 처음 '적용 확인 안 됨'을 보이는 시각이 서버 `ACKED`를 본 시각 + 29초 이상·+ 45초 이하 [가정: 30초 정각 − 시계 차 1초, + 바퀴 5초 + 카드 3초 + 여유], 글 '판에 못 미친 파드 1개'·'적용 판에 닿은 파드 1/2', 목록 `gate-f025-trust-lag · 판 없음(설정을 받지 못함)`, 그 줄이 `role=alert`, 서버 `unackedTargets`가 `["gate-f025-trust-lag:-"]`. ②-3 `GET /v1/ops/alerts`에 시험 시작 뒤 열린 `severity: SEV3`·`sourceKind: settings-apply-unconfirmed`·`status: firing`이 정확히 하나(`kind`는 보지 않는다, 감독에게 5). ②-4 늦는 파드를 내리면 90초 [가정: 다시 보기 1분 + 바퀴 + 카드] 안에 '적용 확인됨 · 1/1', 같은 경보가 `resolved`, 새 firing 없음 | 같은 파일 | Docker(무대) |
| F025-STAGE ③ C-T54 | ③-1 Prometheus를 멈춘 채 operator가 무대 시드 공연의 오픈 전 회차(온세일 창 밖, 시험 리뷰 세 번째 TE-01에 따라 감독이 고침)로 명령 12(기본 결제사 토스)를 내면 카드가 '확인할 수 없음'과 '적용 판 번호 지표를 읽지 못해 적용 여부를 확인할 수 없습니다'. ③-2 서버 `ACKED` + 40초까지 1초 안쪽 간격으로 읽은 `applyStatus`가 매번 `UNKNOWN`이고, 카드에 '적용 확인 안 됨'이 한 번도 없으며, 그동안 열린 `settings-apply-unconfirmed` 경보가 없다. ③-3 Prometheus를 풀면 ADR-0365 결정 14·15에서 끌어낸 73초 안에 (UNKNOWN →) (UNCONFIRMED →) '적용 확인됨 · 1/1'(payment-svc)(처음 글 '20초 [가정]'은 정본 값이 아니라 시험 리뷰 세 번째에 따라 감독이 고침) | 같은 파일 | Docker(무대) |
| F025-STAGE ④ C-T54 | ④-1 Kafka를 멈춘 채 operator가 명령 9(`reviews`)를 내면 카드가 '보냄 · 전파 대기'와 "카프카가 돌아오면 이어 보냅니다. 판매 일시정지와 대체 결제사 전환은 그대로 낼 수 있습니다"를 보이고, 처음 보인 시각이 서버 `ACKED` + 4초 이상 [가정: 5,001ms − 시계 차 1초]. ④-2 Kafka를 멈춘 채 `ACKED` + 35초까지 서버 `applyStatus`가 매번 `OUTBOX_WAITING`(30초를 명령 시각부터 세지 않는다). ④-3 Kafka를 풀면 결정 14의 두 길(창 안 확인, 또는 '적용 확인 안 됨'·SEV3 하나를 거쳐 다시 보기에서 확인·경보 닫힘) 가운데 하나로 116초(정본 값에서 끌어냄) 안에 '적용 확인됨 · 1/1'(core-svc)이고(처음 글 '90초 [가정]'은 정본 값이 아니라 시험 리뷰 세 번째 TE-02에 따라 감독이 고침), core-svc `GET /v1/events/<아무 회차>/reviews`가 503이며 Problem `type`에 `review-feature-off`. ④-4 카드에서 되돌리면 `REVERTED`이고 30초 안에 같은 core 경로가 503이 아니다 | 같은 파일 | Docker(무대) |
| F025-KIND ① | kind Strimzi 브로커에서 `kafkaTopicArgs('control.settings')`로 만든 토픽의 `kafka-configs.sh --describe`에 `cleanup.policy=compact`·`min.compaction.lag.ms=86400000`·`delete.retention.ms=604800000`가 있고, `kafka-topics.sh --describe`의 파티션 수가 3 | `tools/local/e2e/f025-control-settings-topic.e2e.mjs` | kind(로컬) |
| F025-KIND ② | 같은 토픽에 키 있는 레코드(`PLATFORM:F025_KIND_PROBE:`)는 들어가 처음부터 읽으면 보이고, 키 없는 레코드는 브로커가 거절해 읽히지 않는다(생산자 오류 글에 `without key`가 있다 [가정]). 시작 전에 이름공간 `v1`·`core`·`purchase`가 있으면(설정을 읽는 워크로드가 있을 수 있음) 실패로 멈춘다 | 같은 파일 | kind(로컬) |

- 무대 시험 공통: 시험마다 `finally`에서 Kafka·Prometheus를 풀고 늦는 파드를 내려 다음 시험을 더럽히지 않는다. 사유 글은 시험마다 새 UUID를 붙여 목록 검색으로 그 카드만 연다(`ui.mjs`의 `selectCommand`). 콘솔 화면이 보이는 상태와 서버 REST 상태를 함께 단언한다(화면만 맞고 서버가 다르면 실패). CSP·Trusted Types 위반 0(`accounts.mjs`의 `trackSecurity`).
- ①은 무대 제어 경로를 부르지 않게 쓴다(기준 트리에서 동작 단언으로 실패하게, 실패 확인 3).
- ③④는 core가 있어야 한다(명령 12의 온세일 창 읽기, 명령 9의 받는 쪽). 시작에서 `status.core.enabled`·`ready`가 둘 다 참인지 먼저 보고, 아니면 까닭 글('core를 켠 무대가 아니다 — PEAKET_CONSOLE_STAGE_CORE=1')로 실패한다. ②~④는 `status.applyCheck.enabled`도 같은 꼴로 먼저 본다(F-03-7-close 계획 4.1과 같은 꼴).
- ②의 두 번째 승인은 `commander2`의 세 번째 브라우저 문맥이다(D-4). 회차 없는 명령(명령 5·8·9)이 목록에 보이는 화면 길은 시험 담당이 화면에서 확인한다.
- 장부: 새 이름은 모두 C-T54를 달아 장부 상태가 바뀌지 않는다(이미 자동 시험). F025-KIND는 장부 항목이 없는 세부 번호다(ADR-0365 결정 18의 `F025-` 꼴).

**틀린 구현 표본(시험 리뷰가 시험이 잡는지 읽어 본다)**

| # | 결함 | 잡아야 할 시험 |
| --- | --- | --- |
| M1 | 프로브가 `up{service=…}`를 그대로 둔다 | F025-PROM ⑫, F025-STAGE ①②④(늘 '확인할 수 없음') |
| M2 | 무대 Prometheus 설정이 `service` 대상 라벨을 더해 결함을 덮는다 | F025-PROM ⑫(서비스 시험은 긁기 규칙을 저장소 파일에서 읽는다). 시험 리뷰는 무대 설정이 그 파일을 읽는지 본다 |
| M3 | 무대가 릴레이 대신 SQL로 `sent_at`을 고친다 | F025-STAGE ①-2(토픽에 키가 쌓이지 않음), ④-3(core가 받지 못함) |
| M4 | 늦는 파드가 실제로는 브로커에 닿는다 | F025-STAGE ②-2(바로 '적용 확인됨') |
| M5 | 30초를 나간 시각이 아니라 명령 시각부터 센다 | F025-STAGE ④-2 |
| M6 | `UNKNOWN`이 30초 뒤 `UNCONFIRMED`로 간다 | F025-STAGE ③-2 |
| M7 | 카드가 `UNKNOWN`에서 다시 읽기를 멈춘다 | F025-STAGE ③-3 |
| M8 | 무대·kind가 `control.settings`를 `--config` 없이 만든다 | F025-STAGE ①-2, F025-KIND ①② |
| M9 | bundle·core·trust에 Kafka를 주지 않아 받는 쪽이 설정을 읽지 않는다 | F025-STAGE ①-1·②·④-3 |
| M10 | 경보를 `CONFIRMED`에서 닫지 않는다 | F025-STAGE ②-4 |

### 정할 것과 추천

모두 감독이 정했다(위 '감독 결정' 표). 남은 판단은 없다. 구현 중 새로 정할 것이 생기면(예: D-2의 가짜 대체) 구현 담당이 '리뷰' 절의 구현 결과 문단에 적고 감독에게 보고한다.

### 게이트

| 잡 | 명령(저장소 뿌리) |
| --- | --- |
| ops-svc 정적·단위 | `pnpm exec turbo run build --filter=@peaket/ops-svc^...` 뒤 `pnpm --filter @peaket/ops-svc typecheck`, `pnpm --filter @peaket/ops-svc test`, `pnpm exec eslint services/ops-svc/src/modules/commands`. `pnpm-native.exe`가 막히면 `pnpm --filter @peaket/ops-svc exec tsc --noEmit`·`npx vitest run` |
| ops-svc 통합(Docker 잠금) | `pnpm --filter @peaket/ops-svc test:integration test-int/f025-prometheus-real.int.test.ts test-int/f025-apply-check.int.test.ts` → `docker rm -f -v` → 잠금 풀기 |
| 무대 빌드 | `pnpm build`, `PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`(`trust-svc`·`core-svc`·`ops-svc` `dist` 포함) |
| 적용 확인 무대(Docker 잠금) | `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console pnpm run console-apply` → 4/4 |
| 기존 무대 회귀(같은 잠금 안) | 같은 두 값으로 `pnpm run console-commands`(T13~T16, 플래그 없는 무대가 그대로인지)와 F-03-7-close의 `pnpm run console-close`(core를 켠 무대에 이 묶음 덧붙임이 섞이지 않는지) |
| kind(Docker 잠금, 로컬 한 번) | `PEAKET_CLUSTER=wave-console-f025 PEAKET_GATEWAY_BASE_PORT=18741 node tools/local/cluster.mjs up` → `PEAKET_CLUSTER=wave-console-f025 node --test --test-timeout=600000 tools/local/e2e/f025-control-settings-topic.e2e.mjs` → `PEAKET_CLUSTER=wave-console-f025 node tools/local/cluster.mjs down`. 결과는 kind 기록 문서에 적는다(CI에 더하지 않음, D-6) |
| tools | `node --test tools/local/v1-stage.test.mjs`, `node --check tools/web-checks/console-commands/stage.mjs tools/web-checks/console-commands/stage-apply.mjs` |
| 장부·대조 | `node tools/ci/ledger.mjs --batch F-02-5 --require`(항목 7·자동 시험 7·빈칸 0 유지), `node tools/ci/trace-check.mjs --ids "C-T54" --report tools/web-checks/reports/console-apply.junit.xml --report <ops-svc 통합 vitest JSON 보고서>` |
| 문서 | `python -X utf8 tools/doc-check/check_all.py`(오류 0, ADR-0365 고침 포함) |
| 역할 | 합치기 전 `node tools/ci/roles-check.mjs --base origin/develop`(감독) |

- Docker·kind는 `D:/ticketpass-locks/docker` 잠금 안에서 한 번에 한 묶음만 돈다(감독에게 7·8의 시간).
- 게이트 결과(명령·통과 수·걸린 시간)는 이 파일 '리뷰' 절의 구현 결과 문단에, kind 실행은 `docs/review/measurements/F-02-5-close-kind.md`에 적는다.

### 브라우저 확인

게이트 뒤 `peaket-browser-check` 절차로 사람 눈 확인을 한 번 한다(OPS-300, 결과 `docs/review/browser-check/F-02-5/actual-server-apply-status.md` 예정).

- 무대: 플래그를 켠 무대를 손으로 띄우고(`tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker`·`PEAKET_STAGE_DOCKER_OWNER=wave-console`·`PEAKET_CONSOLE_STAGE_CORE=1`·`PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`을 주고 `node console-commands/stage.mjs`), 연결된 Chrome은 `http://127.0.0.1:4281/stage/login?account=operator&next=/commands?event=<회차>`로 들어간다(비밀번호·TOTP를 대화에 옮기지 않는다). 상태 바꾸기는 위 `POST /stage/apply/*`를 PowerShell·node로 부른다.
- 볼 것: 다섯 상태의 배지 글과 줄 글이 서로 다르고 색 없이도 읽힌다, '적용 확인 안 됨'만 알림(`role=alert`)이고 나머지는 상태 알림이다, 못 미친 파드 이름이 768px 폭에서 줄을 넘겨도 잘리지 않는다, 3초 다시 읽기 동안 키보드 초점이 카드에서 튀지 않는다, '보냄 · 전파 대기'의 두 문장이 d5 글 그대로다, 콘솔 오류·CSP 보고가 없다.
- 그림은 상태마다 하나(데스크톱 폭)와 '적용 확인 안 됨' 768px 하나. 비밀·쿠키·토큰이 그림에 없게 한다.

### 남은 위험

| 위험 | 까닭 | 넘길 곳 |
| --- | --- | --- |
| 명령 5 승인 역할이 정본보다 엄격(코드는 commander만, 정본은 요청자 아닌 operator 이상) | 무대는 `commander2`로 피해 간다(D-4). 운영에서 operator가 명령 5를 승인하지 못한다 | 감독 정리 목록(고칠 때 `command-role-policy.test.ts` 단언과 콘솔 막힘 글도 함께) |
| 적용 확인 안 됨 경보가 `kind: hygiene`로 나감(정본 `docs/observability.md` 497행은 `control`) | 대응표를 두면 트리거 함수까지 바꾸는 ops-svc 새 마이그레이션이 필요하고, 경보 종류를 `control`로 바꾸면 내부 이름(ADR-0365 결정 14)을 잃는다(감독에게 5). 화면의 경보 묶음·거르기에서 '제어' 경보로 안 보일 수 있다 | 감독 정리 목록(경보 화면 F-03-3 쪽, 마이그레이션은 CS 갈래와 함께) |
| kind 토픽에 ops-svc의 진짜 사건이 쌓이는지는 못 봄 | kind에 ops-svc Outbox 릴레이 배포가 없다(구간 5·INF-020). 무대 Kafka(같은 선언)에서만 본다 | 구간 5(INF-020) |
| kind 압축 토픽 확인이 CI에 없음 | CI kind 잡은 구간 5로 미룸(D-6, ADR-0332). 로컬 한 번의 기록만 남는다 | 구간 5(F-09-8 CI kind) |
| 무대 파드 모양이 운영과 다름 | bundle의 서비스 넷을 관리 포트마다 파드 하나로 보고, 긁기 간격을 1초로 줄였다. 운영의 실제 지연(5·15초 긁기)은 재지 않는다 | 미실행 T4(운영 Prometheus) |
| 실제 Prometheus가 무대 프로세스를 긁지 못할 수 있음 | 컨테이너 → 호스트 포트 연결이 Windows 방화벽에 막히면 D-2 가짜 대체로 가고 감독에게 보고한다 | 구현 담당 보고 |

## 실패 확인

(시험 담당이 채운다. 아래 절차대로 돌리고 명령·시험 수·실패 수·실패 까닭 한 줄을 적는다. ADR-0331 결정 8)

1. **기준 트리**: 시험 커밋 직전 트리(F-03-5-close·F-03-7-close가 합쳐진 develop)에 시험 파일·Playwright 설정·스크립트 줄만 더한 작업 트리. 제품 코드와 ADR-0365는 그대로다(ADR 고침은 구현 커밋 몫, D-1).
2. **ops-svc 단위**: `pnpm --filter @peaket/ops-svc test test/f025-prometheus-probe.test.ts` → 고친 단언 둘이 `up{app=…}` 질의가 없어서 실패해야 한다.
3. **적용 확인 무대**(Docker 잠금, `pnpm build`·콘솔 빌드 뒤 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console pnpm run console-apply`): F025-STAGE ①-1이 **동작 단언으로** 실패해야 한다(기준 트리 무대에는 릴레이·Prometheus가 없어 카드가 '보냄 · 전파 대기'에 머문다). 실제로 본 카드 글을 적는다. ②~④는 무대 제어 경로가 없어(404) 멈추는데, 이것은 바탕이 없어 못 도는 실패라 그대로는 증명으로 세지 않는다(`docs/architecture.md` §8.6).
4. **ops-svc 통합**(Docker 잠금): `pnpm --filter @peaket/ops-svc test:integration test-int/f025-prometheus-real.int.test.ts test-int/f025-apply-check.int.test.ts` → F025-PROM ⑫가 파드 0개로, C-T54 ①②가 가짜 Prometheus가 모르는 질의라 `UNKNOWN`으로 실패해야 한다.
5. **구현 첫 커밋 뒤 다시 보기(구현 담당이 적는다)**: 구현은 첫 커밋으로 **무대 덧붙임만**(프로브 질의와 ADR-0365는 그대로) 낸다. 그 트리에서 `pnpm run console-apply`를 다시 돌려 F025-STAGE ①②④가 '확인할 수 없음'(`no-targets`) 때문에 **동작 단언으로** 실패하고 ③-1·③-2만 통과하는 것을 적는다. 이것이 ②~④의 실패 증명이다. 그다음 구현 커밋에서 프로브 질의와 ADR-0365 결정 10·15 문장을 함께 고친다. 두 커밋 모두 `Role: impl`이고 시험 파일을 바꾸지 않는다.
6. **kind**(Docker 잠금, 위 '게이트' kind 줄의 `up` 뒤, 로컬 한 번): 시험 담당이 먼저 브로커 파드 안에서 `control.settings`를 `--config` 없이 만든 뒤(`kafka-topics.sh --create --topic control.settings --partitions 3 --replication-factor 1`) e2e를 돌려 F025-KIND ①이 `cleanup.policy`가 `delete`라서 실패하는 것을 본다. 그 토픽을 지우고(`kafka-topics.sh --delete --topic control.settings`) 다시 돌려 ①②가 통과하는 것을 본다. 이 몫은 제품 고침이 없어 기준 트리에서 통과하는 것이 맞고, 틀린 토픽으로 실패를 증명한다. 끝나면 `cluster.mjs down`과 잠금 풀기.

### 시험 담당 결과(2026-12-04, claude-console-F-02-5-test)

기준 트리: 작업 폴더 `claude/wave-console-f45696`(HEAD `1bf3fc3ad`→`2c9c16155`, F-03-5-close 합쳐짐, 그 사이 F-03-7-close 구현 커밋 둘은 콘솔·시험만 고쳤다)에 이 묶음 시험 파일·Playwright 설정·스크립트 줄만 더한 트리. 제품 코드(`prometheus-settings-probe.ts`·무대 `stage.mjs`)와 ADR-0365는 `1bf3fc3ad`와 같다. Docker 몫은 `docker` 잠금(2026-12-04 16:40~16:45) 안에서 한 번씩 돌렸고, 무대가 남긴 컨테이너 둘(`gate-f034-pg-*`·`gate-f034-redis-*`)은 `docker rm -f -v`로 지웠다.

| 시험 | 명령 | 결과 | 까닭(기준 트리에서 본 것) |
| --- | --- | --- | --- |
| F025-PROM(고침) 단위 | `pnpm --filter @peaket/ops-svc exec vitest run test/f025-prometheus-probe.test.ts --maxWorkers=2` | 36개 중 **2 실패**·34 통과 | F025-PROM ①: 보낸 질의가 `up{service="purchase-svc"} == 1`이라 `up{app="purchase-svc"} == 1`과 다르다. [ASVS 1.3.6] ② 200자 키·trust-svc: 질의 목록에 `up{app="trust-svc"} == 1`이 없다. 동작 단언 실패 |
| C-T54 ①~④·F025-APPLY ㉓(고침) 통합 | `pnpm --filter @peaket/ops-svc test:integration test-int/f025-apply-check.int.test.ts --maxWorkers=1` | 10개 중 **5 실패**·5 통과 | 가짜 Prometheus가 `up{service=…}`를 모르는 질의(400 bad_data)로 답해 바퀴마다 `UNKNOWN`: C-T54 ①(명령 8) `sent+30초−1ms`에 CHECKING 기대·UNKNOWN 받음, ①(판 낮은 파드) delivery `UNCONFIRMED·2/1` 기대·`UNKNOWN·targetCount 0` 받음, ② CONFIRMED·2/2 기대·UNKNOWN·0/0, ④ 나간 직후 CHECKING 기대·UNKNOWN, ㉓ 경보 1 기대·0. 통과 다섯(IR-02, ③ Prometheus 연결 거절은 원래 UNKNOWN, 2.3.3 ②③④)은 질의와 무관 |
| F025-PROM ⑫⑬ 실제 Prometheus | `pnpm --filter @peaket/ops-svc test:integration test-int/f025-prometheus-real.int.test.ts` | 2개 중 **2 실패** | 준비(실제 `prom/prometheus:v3.14.0@sha256:e906cef9…`, 저장소 `pods` 긁기 규칙)는 섰다: 대상 셋 up 1, `up`의 대상 라벨에 `app`·`pod`·`namespace`가 있고 `service`가 없음(⑫ 앞 단언 통과). 그 뒤 ⑫ probe가 `{ ok: true, pods: [] }`(파드 0개)라 A(판)·B(판 없음) 기대와 다르고, ⑬도 A 하나 기대·`pods: []`. 동작 단언 실패 |
| F025-STAGE ①~④ 무대 | `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-02-5-test npx playwright test -c playwright.console-apply.config.mjs`(이미 있던 `pnpm build`·콘솔 빌드 산출물, 무대 시작 약 1분, 전체 약 2분 30초) | 4개 중 **4 실패** | ①-1 **동작 단언 실패**: 명령 8은 서버 ACKED였고 카드가 '적용 확인 중'(줄 수 없음)을 거쳐 '보냄 · 전파 대기' + "카프카가 돌아오면 이어 보냅니다. 판매 일시정지와 대체 결제사 전환은 그대로 낼 수 있습니다"에 머물러 20초 안에 '적용 확인됨 · 적용 판에 닿은 파드 1/1'이 되지 않았다(기준 무대에는 릴레이·Kafka·Prometheus가 없다). ②③④는 시작 단언 '적용 확인 덧붙임을 켠 무대가 아니다 — PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1'(`status.applyCheck` 없음)에서 멈춤: 바탕이 없어 못 도는 실패라 증명으로 세지 않는다(위 5번의 구현 첫 커밋 뒤 다시 보기가 증명) |
| F025-KIND ①② kind | 돌리지 않음 | 미실행(의도) | 코드 읽기: 기준 트리 `kafkaTopicArgs('control.settings')`가 이미 `--config cleanup.policy=compact --config delete.retention.ms=604800000 --config min.compaction.lag.ms=86400000`을 붙인다(`node`로 인자를 찍어 확인, 단위 F025-TOPIC 4/4). 이 묶음은 그쪽 제품 고침이 없어 새 클러스터에서는 처음부터 통과할 시험이다. 실패 증명은 위 6번 절차(`--config` 없이 먼저 만든 틀린 토픽: ①은 `cleanup.policy`가 `delete`, ②는 키 없는 레코드가 들어가 'without key' 글이 없고 읽힌다)로 구현 게이트의 kind 한 번(D-6)에서 본다. kind는 8~10분 잠금과 3~4GiB를 쓰므로 시험 단계에서 따로 띄우지 않았다 |

계획과 다른 점

1. 단위 시험의 up 결과 가짜(`upOf`)도 긁기 대상 라벨 꼴(`job`·`instance`·`namespace`·`pod`·`app`·`component`, `service` 없음)로 바꿨다(계획은 질의 글 단언 둘과 머리 주석만). 판정은 그대로다.
2. 통합 시험 가짜 Prometheus: 파드 목록은 라벨이 정확히 `app` 하나일 때만, 판 지표는 정확히 `service`·`key` 둘일 때만 받고 그 밖은 400 bad_data다. 결과 줄에 긁기 대상 라벨을 더했다.
3. F025-PROM ⑫⑬: 지표 서버를 셋으로 했다(계획은 둘). 다른 서비스의 파드 C(`payment-svc`, 같은 키 판 있음)와, 파드 B에 다른 키(`PLATFORM:FEATURE_FLAG:reviews`)의 판을 두어 서비스·키로 고르지 않는 질의도 잡는다. 정적 대상에 파드 탐색 메타 라벨(`__meta_kubernetes_*`)을 넣는 길이 실제로 섰다(계획의 [가정] 대체 길은 쓰지 않음). 이미지는 그 파일의 `image:` 줄을, 긁기 규칙은 ConfigMap `prometheus.yml`의 `pods` 작업 `relabel_configs`를 글 그대로 읽는다.
4. F025-STAGE: 무대 제어 경로(`/stage/apply/*`)·Prometheus 질의 도우미를 `stage-client.mjs`에 더하지 않고 spec 안에 뒀다(`stage-client.mjs`는 F-03-7-close 구현 몫이라 겹치지 않게). 더한 단언: dry-run `approvalMode`(명령 5 `TWO`, 8·9·12 `ONE`, control-tower §3)와 화면 미리보기 글, 명령 5 요청에 재인증을 물었는지, 보낸 본문의 `type`·`reason`, ②~④ 시작에서 `kafkaPaused`·`prometheusPaused`·`trustLagRunning`이 모두 거짓(앞 시험 정리 확인)과 `applyCheck.pods`·`prometheusUrl` 꼴, ④ 시작에서 core 후기 경로가 아직 503이 아님. ③-2·④-2 표본은 0.5초 간격이고 표본 15개 이상·마지막 표본이 끝 시각 − 1초 이상이어야 한다(0개 표본으로 통과하지 않게). 입력 칸은 `getByLabel(/^회차/)`·`/^서비스/`·`/^기능 플래그/`, 선택 칸은 `getByRole('combobox', { name, exact: true })`(command7·notices-actual과 같은 꼴).
5. F025-KIND: 시험 레코드 값을 설정 사건 꼴(asyncapi SettingChanged, 모르는 종류 `F025_KIND_PROBE`, 이미 지난 만료)로 했다. 뒤에 같은 클러스터에서 설정을 읽는 서비스가 떠도 '읽지 못한 레코드'(SEV3)로 세지 않게 하려는 것이다. 브로커 exec 앞머리와 도구 힙 값은 `kafkaTopicArgs`가 만든 인자에서 가져온다. 설정은 `--describe --all`(기본값까지)로 읽어 틀린 토픽에서 `delete`가 보이게 했다.
6. kind는 지시대로 돌리지 않았다(위 표).
7. 시험 리뷰 TR-01 반영(감독 결정, 시험 고정 전): F025-STAGE ②~④의 시작 단언 `requireApplyStage`가 무대 Prometheus에서 `up{pod="<파드>"}`(purchase-svc·payment-svc·trust-svc 파드, core를 켰으면 core-svc 파드)를 읽어 대상 라벨에 `app`(=서비스 이름)·`pod`·`namespace`가 있고 `service`가 없음을 본다(새 도우미 `upSeriesOf`, 틀린 구현 표본 M2). 시험 이름은 그대로이고, 이 몫은 구현 뒤 무대에서 돈다(`node --check`·`--list` 4개만 확인).

## 리뷰

### 시험 리뷰(2026-12-04, claude-console-F-02-5-test-review)

**판정: 통과 → 시험 고정(TR-01은 고정 전에 시험 담당이 반영, 감독 결정).** 고칠 것은 TR-01(중간)·TR-02(낮음, 게이트에서 확인)뿐이고 구현 막힘이 아니다.

- 정본과 맞는다: 질의 글은 `up{app="<서비스>"} == 1`(`docs/observability.md` 373행, `deploy/local/observability.yaml` `pods` 규칙, D-1), 판 지표 질의 `control_settings_applied_version{service,key}`는 그대로다. 시간 값(30초는 나간 시각부터 ADR-0365 결정 14, Outbox 5초 ADR-0143 결정 4, 압축 설정 셋 결정 20)은 정본에서 시험 안에 적었고 코드 상수를 가져오지 않는다.
- 틀린 구현을 잡는다: F025-PROM ⑫⑬은 저장소 `pods` 긁기 규칙을 YAML 글 그대로 읽은 실제 Prometheus와 실제 프로브의 짝이다. 파드 A(그 키의 판)·B(다른 키의 판만)·C(다른 서비스)가 `service`로 고르지 않는 질의와 키로 고르지 않는 질의를 가르고, ⑫ 앞 단언이 `up`에 `service` 라벨이 없음을 직접 본다. 통합 가짜 Prometheus는 `app` 하나로만 파드 목록을, `service`·`key` 둘로만 판 지표를 받고 그 밖은 400 `bad_data`이며, real 시험이 그 짝이다. 무대 시험은 화면 글과 서버 REST(`delivery`, 경보)를 함께 단언하고, 0.5초 간격 표본·최소 15개·마지막 표본 시각 검사로 '표본 0개 통과'를 막는다. 처음부터 통과하는 시험은 없다.
- 안티패턴 없음: 내부 업무 로직 모킹·`page.route` 가로채기·`waitForTimeout`이 없다.
- 검사: `node --check` 세 파일 통과, `pnpm --filter @peaket/ops-svc exec tsc --noEmit` 오류 없음, 단위 시험 36개 중 2개 실패(기준 코드에서 정상), `node tools/ci/ledger.mjs --batch F-02-5 --require` 항목 7개·자동 시험 7·빈칸 0 통과. 통합·무대 결과는 시험 담당 기록을 믿었다(Docker 돌리지 않음).
- 시험 담당이 올린 위험(②-1 '적용 확인 중 · 적용 판에 닿은 파드 1/2')은 시험 잘못이 아니다: 서버 `apply-check.ts` `finish()`가 창 안에서 못 미친 파드가 있으면 `CHECKING`에 `pods`·`targetCount`·`ackedCount`를 싣고 `applyCheckViewOf`가 `delivery`로 낸다(ADR-0365 결정 14, openapi `CommandState.delivery`의 두 칸). 콘솔 `card-state.ts` `applyStatusView`와 `CommandCard.tsx` `ApplyLine`이 `target > 0`이면 숫자를 그린다. 기준 무대에 숫자가 없던 것은 Prometheus가 연결되지 않아 `targetCount`가 0이었기 때문이다. d5 §7.3·control-tower §5 본문은 CHECKING의 파드 수를 직접 요구하지 않으나 결정 14와 구현에서 나오는 값이라 시험 고침은 필요 없다. 첫 5초의 counts 없는 구간은 `toContainText` 다시 읽기로 지난다.

| ID | 심각도 | 자리(파일:줄) | 지적 | Fix-By |
| --- | --- | --- | --- | --- |
| TR-01 | 중간 | `tools/web-checks/console-commands/apply-status.spec.mjs:86-99`(`requireApplyStage`)·`:102-107`(`upOf`) | 무대 Prometheus 설정이 `service` 대상 라벨을 더해 결함을 덮는 틀린 구현(M2)을 무대 시험이 직접 보지 않는다. `requireApplyStage`에서 `up{pod=<파드>}` 결과의 `metric` 키에 `app`·`pod`·`namespace`가 있고 `service`가 없음을 단언한다. 구현 리뷰에서도 `stage-apply.mjs`가 `observability.yaml` `pods` 작업 `relabel_configs`를 읽는지 본다 | test |
| TR-02 | 낮음 | `tools/local/e2e/f025-control-settings-topic.e2e.mjs`(② `/without key/i`), 계획 실패 확인 6 | kind 시험은 기준 트리에서 처음부터 통과할 시험이라 실패를 증명하지 못했다(까닭은 타당). ②의 거절 글은 [가정]이다. 구현 게이트의 kind 실행(D-6)에서 `--config` 없이 만든 틀린 토픽으로 ①②를 실패시켜 증명하고, 올바른 토픽에서 ②가 글 때문에 실패하면 시험 이의로 올린다 | 없음(게이트에서 확인) |
| TR-03 | 참고 | `apply-status.spec.mjs` ②-3·②-4, `settingsAlertsSince` | 경보를 `sourceKind`로 고르고 `kind`를 보지 않는다. 계획 '감독에게' 5와 맞춘 의도적 선택이고, 경보 목록이 풀린 지 60분 안의 경보를 포함해 ②-4 `resolved` 단언이 성립한다 | 없음 |

구현 뒤 다시 볼 것: 실패 확인 5의 순서대로 구현 첫 커밋(무대 덧붙임만) 트리에서 `console-apply`를 돌려 ①②④가 `no-targets`로 실패하고 ③-1·③-2만 통과하는지, 구현 커밋 뒤 F025-PROM ⑫⑬과 C-T54 ①~④가 통과로 바뀌는지, 무대 4/4와 `trace-check`.

시작 2026-12-04T16:48+09:00, 끝 2026-12-04T16:50+09:00.

### 시험 리뷰 다시 보기(TR-01 반영, 2026-12-04, claude-console-F-02-5-test-review)

**판정: 통과 → 시험 고정.** TR-01은 해소됐고 시험을 더 고칠 것은 없다.

- M2를 잡는다: `requireApplyStage`가 purchase·payment·trust 파드마다(core를 켰으면 core-svc도) 무대 Prometheus의 `up{pod=…}` 시계열이 정확히 하나인지, 그 `metric`이 `app=서비스`·`pod`·비어 있지 않은 `namespace`를 갖고 `service` 키가 없는지 `toEqual`로 단언한다. 무대 설정이 `service` 대상 라벨을 더하면 ①~④가 시작 단계에서 실패하고, 실패 글에 M2의 까닭이 있다.
- 약해진 단언·고정 대기·잘못된 기대가 없다: `upOf`는 값 반환을 유지하고 기존 ②의 `up == ['1']` poll은 그대로다. 15초 `expect.poll`뿐이다. core-svc는 `s.core?.enabled`일 때만 보고, 파드 이름은 계획 파드 표의 `PODS`다. 긁기가 실패한 `up=0` 시계열도 하나로 남아 틀리지 않는다.
- `node --check` 통과. 남은 지적 없음(TR-02·TR-03은 앞 리뷰 그대로). 구현 리뷰에서 `stage-apply.mjs`가 `observability.yaml` `pods` 규칙을 읽는지 본다.

시작 2026-12-04T16:52+09:00, 끝 2026-12-04T16:53+09:00.

### 구현 결과(2026-12-04, claude-console-F-02-5-impl)

**판정: 일부 통과 — 무대 덧붙임·프로브 고침은 끝났고 F025-STAGE ①②·F025-PROM ⑫⑬·C-T54 ①~④는 통과, ③④는 시험 이의 둘(TE-01·TE-02)로 실패, kind는 미실행.** 결과 기록은 `docs/review/browser-check/F-02-5/actual-server-apply-status.md`.

- 구현(커밋 둘로 나눔, 실패 확인 5): ① 무대 덧붙임 `tools/web-checks/console-commands/stage-apply.mjs`(새)·`stage.mjs`(플래그 `PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`일 때만 싣고, `commander2`, bundle·core Kafka, ops `PEAKET_PROMETHEUS_URL`, 끝낼 때 `docker rm -f -v`)·README '적용 확인 무대' 절. ② `prometheus-settings-probe.ts` 파드 목록 질의 `up{app="<서비스>"} == 1`, ADR-0365 결정 10·15 질의 글과 까닭 한 구절. 시험 파일은 바꾸지 않았다.
- D-2: 실제 Prometheus가 섰다(이미지·태그·다이제스트와 `pods` 작업 `relabel_configs`를 `deploy/local/observability.yaml`에서 YAML로 읽음, 정적 대상에 파드 탐색 메타 라벨). 가짜 대체는 쓰지 않았다. 무대 `up`에 `service` 라벨이 없음을 손으로 보고 TR-01 단언(②에서)도 통과했다.
- 실패 증명(덧붙임만, 질의 `up{service}`): `console-apply` 4개 중 4 실패. ①②④는 '확인할 수 없음'(`no-targets`)으로 동작 단언 실패, ④-1·④-2는 통과. ③은 계획이 기대한 ③-1·③-2 통과가 아니라 명령 12 `FAILED`(`core-svc pg assignment 404`)에서 먼저 멈췄다(TE-01).
- 구현 뒤: `console-apply` 2 통과(①②)·2 실패(③ TE-01, ④-3 TE-02). `console-commands`(플래그 끔) 5/5 통과(4.1분). ops-svc 통합 `f025-prometheus-real`·`f025-apply-check` 12/12 통과(36.9초). `node --test tools/local/v1-stage.test.mjs` 30/30. ops-svc 단위·typecheck·eslint·문서 점검·장부는 아래 게이트. `trace-check`는 무대가 2/4라 돌리지 않았다(TE-01·TE-02 반영 뒤 감독 게이트).
- 시험 이의 TE-01(③, 높음): 명령 12는 F-07-4부터 core `PUT /internal/v1/events/{eventId}/pg-assignment`가 회차 정본을 고치고 모르는 회차는 404라 `FAILED`다. ③은 무작위 새 회차라 core에 없다. 시험이 core DB에 판매 승인 전 회차를 넣고(`/stage/status`의 `postgres.containerId`) 그 회차로 내야 한다(Fix-By: test). 제품은 정본대로다.
- 시험 이의 TE-02(④-3, 중간): Kafka를 50초 넘게 멈추면 받는 쪽 소비자가 그룹 세션 한도(45초)로 빠졌다 들어와 15~46초 뒤에 받는다. 릴레이가 먼저 보내면 30초 창이 끝나 '적용 확인 안 됨'이 되고 '적용 확인됨'은 1분 다시 보기에서 나와, 풂 뒤 90초 [가정]에 못 닿는다(④만 다시 돌려 core 적용이 풂 뒤 46초임을 봄). 한도를 늘리거나 '적용 확인 안 됨'을 거치는 길을 받게 한다(Fix-By: test). 제품·무대 결함은 아니다.
- kind(D-6): 미실행. 실행 직전 이 PC 여유 메모리 3.73GB(전체 31.71GB), Docker 안 다른 갈래의 kind 클러스터 `lane4-demo`가 7.9GiB를 쓰고 있어 계획 어림 3~4GiB를 더하면 여유가 없다. 억지로 돌리지 않았다. 여유 메모리가 8GB 안팎일 때(또는 `lane4-demo`가 내려간 뒤) '게이트' kind 줄과 실패 확인 6(TR-02)을 돌린다.
- 무대 비용: 시작 약 75초, `console-apply` 7분, Docker 잠금 17:16:34~18:04:49(실패 증명·구현 뒤·회귀·통합·④ 다시·재현).

| 게이트 | 결과 |
| --- | --- |
| `pnpm --filter @peaket/ops-svc typecheck` | 통과 |
| `pnpm --filter @peaket/ops-svc exec vitest run --maxWorkers=2` | 223 파일·1821 시험 통과(11.8분) |
| `pnpm exec eslint`(프로브·`stage.mjs`·`stage-apply.mjs`) | 통과(문제 0) |
| `node --check stage.mjs stage-apply.mjs` | 통과 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 16(이 묶음 밖) |
| `node tools/ci/ledger.mjs --batch F-02-5 --require` | 항목 7·자동 시험 7·빈칸 0 통과 |
| `console-apply`(Docker) | 2/4(TE-01·TE-02) |
| `console-commands` 회귀(Docker, 플래그 끔) | 5/5 |
| ops-svc 통합 F025(Docker) | 12/12 |
| kind F025-KIND | 미실행(메모리) |

### 시험 리뷰 세 번째(시험 이의 TE-01·TE-02·④-4 회귀 시험, 2026-12-04, claude-console-F-02-5-test-review)

**판정: 통과 → 시험 고정.** 시험을 느슨하게 한 곳은 없고, 고칠 것은 낮음 두 건(TR-04·TR-05)뿐이며 구현을 막지 않는다. 본 커밋은 864001dd5(무대 ③·④)·98be343b5(콘솔 단위 ④-4).

- TE-01(③ 명령 12의 회차) — 받아들임 — 정본 값 있음(회차는 core에 있고 온세일 창 밖이어야 한다) — `docs/features/control-tower.md` 93행(명령 12 'core-svc(회차에 저장)'·'온세일 윈도우(T-10분~T+60분) 밖에서만'), 108행(ADR-0349: 창은 core 판매 설정의 판매 시작으로 잰다). 시험은 `POST /stage/core/seed`의 `approvedProductionId`를 `GET /v1/ops/sale-reviews/{id}`(operator 읽기)로 읽어 회차 하나·`openAt - now > 10분`을 먼저 단언한다. 공개 경로만 쓰고 DB 직접 넣기가 없다(`stageCoreSeed`는 `notices-actual.spec.mjs`도 쓰는 무대 끝점). 계획 글 '새 회차(판매 승인 전)'와 다르지만 정본에 맞다.
- TE-02(④-3 '풂 뒤 90초') — 받아들임 — 정본에 '풂 뒤 N초' 값 없음, 90초는 계획의 [가정] — C-T54(`control-tower.md` 545행 'Kafka를 풀면 Outbox가 이어 보내 적용 확인됨')·ADR-0143 결정 3·5에 값이 없다. 상태 전이의 정본은 ADR-0365 결정 14다. 새 단언은 이를 약하게 하지 않는다: (a) 받는 경로를 `(OUTBOX_WAITING→)(CHECKING→)CONFIRMED`와 `(OUTBOX_WAITING→)CHECKING→UNCONFIRMED→CONFIRMED`로 고정해 UNKNOWN을 받지 않는다 (b) CHECKING이 창 + 5초 + 1초를 넘으면 실패(창 끝을 기다리지 않는 구현) (c) UNCONFIRMED가 풂 + 30초(−1초)보다 이르면 실패(명령 시각부터 세는 구현, M5) (d) UNCONFIRMED를 처음 볼 때 카드 알림 줄·`판 없음` 파드·열린 SEV3 정확히 하나·`delivery` (e) 끝에서 그 경보 `resolved`·하나뿐 (f) 고정 대기 없음, 0.5초마다 서버를 읽음. 한도 116초 = 10(`docs/architecture.md` 846행 릴레이 보내기 상한) + 5(다시 시도 [가정]) + 30 + 5 + 60 + 5 + 1, 관측 97.5초에 여유 18초. 소비자 세션 45초(`docs/streaming.md` 152행)는 주석 근거.
- ③-3(풂 뒤 20초) — 받아들임 — 정본 값 없음, 20초는 계획의 [가정] — ADR-0365 결정 15(질의 2초·다음 바퀴 5초)·결정 14(1분 다시 보기). 한도 73초 = 5 + 2 + 60 + 5 + 1. 경로 `^(UNKNOWN → )?(UNCONFIRMED → )?CONFIRMED$`(나간 지 30초가 지나 CHECKING 없음)이고 UNCONFIRMED를 거치면 ④와 같은 경보·파드 단언을 탄다. 최종이 CONFIRMED가 아니거나 UNKNOWN에 머무르는 구현을 잡는다.
- 콘솔 단위 시험(F025-CARD ⑥ C-T54 ④-4 ①·②) — 통과 — openapi `createOpsCommandReversion` 'ACKED인 명령만 되돌린다'(operator·commander), ADR-0365 결정 10·14(적용 확인 다섯 값은 ACKED 위 관측, `delivery.kind: APPLY_CHECK`), d5 §7.3 [ 되돌리기 ]·SCR-030 권한 표(`d5-screen-blueprint.md` 586행, viewer는 되돌리기 못 함). `OUTBOX_WAITING`에서도 단추를 요구하는 것은 정본에 맞다(적용 확인 값으로 되돌리기를 막는 정본 문장이 없다). ②는 `<article aria-label="명령 …">`로 카드가 그려졌는지 먼저 보고 viewer·휴대폰·REVERTED의 단추 0개를 잡아 지나치게 넓힌 고침을 막는다. 지금 HEAD에서 ①은 올바른 까닭으로 실패(40/40 단추 0개, `CommandCard.tsx`는 `case 'acked'`에만 단추)하고 ②·기존 5개는 통과.
- 판정 ID: C-T54 ③·④·④-4와 F025-CARD ⑥이 `node tools/ci/ledger.mjs --batch F-02-5 --require` 통과(7개 항목 모두 자동 시험).

| ID | 심각도 | 위치 | 내용 | Fix-By |
| --- | --- | --- | --- | --- |
| TR-04 | 낮음 | `apply-status.spec.mjs` `expectAlertsOfPath`(`RECHECK_MS + TICK_MS + CLOCK_SLACK_MS`)·④ 한도 116초 | 결정 14는 나간 시각 + 10분 30초까지 1분마다 다시 보는데 시험은 '첫 다시 보기에서 CONFIRMED'를 요구한다(정본보다 엄격). 위반을 놓치지는 않으나 무대가 느려 두 번째 다시 보기까지 가면 거짓 실패한다. 주석이 밝혔고 여유 18초라 지금은 받아들인다. 흔들리면 한도를 두 번째 다시 보기까지 늘린다 | test(흔들릴 때만) |
| TR-05 | 낮음 | `followUntilConfirmed` | UNCONFIRMED를 처음 볼 때 카드·경보 단언(최대 약 25초) 동안 표본이 멎어 UNCONFIRMED→CONFIRMED 시간이 길게 재질 수 있다(거짓 실패 쪽). 여유가 있어 지금은 문제없다 | test(참고) |

- 구현 담당에게: ④-4(무대)와 F025-CARD ⑥ ①은 같은 회귀를 가리킨다. `CommandCard.tsx`의 `outbox-waiting`·`apply-checking`·`apply-confirmed`·`apply-unconfirmed`·`apply-unknown` 갈래에도 `case 'acked'`와 같은 `revert.canRequest` 단추를 그린다. 되돌림 카드·viewer·휴대폰은 단추가 없어야 하고 ②가 지킨다.

시작 2026-12-04T18:53+09:00, 끝 2026-12-04T18:54+09:00.

### 구현 결과 2차(2026-12-04, claude-console-F-02-5-impl)

**판정: 통과 — 고정 시험(`864001dd5`·`98be343b5`, 시험 리뷰 세 번째 `9cf139498`)으로 무대 `console-apply` 4/4, 제품 회귀(④-4 되돌리기 단추) 고침. kind는 다시 미실행(메모리).** 결과 기록은 `docs/review/browser-check/F-02-5/actual-server-apply-status.md` §4·§7~§9.

- 제품 고침(최소): `apps/console-host/src/pages/commands/ui/connected/CommandCard.tsx`에서 `case 'acked'`의 `revert.canRequest` 단추(`revertLabel`)를 한 상수로 두고 적용 확인 다섯 갈래(`outbox-waiting`·`apply-checking`·`apply-confirmed`·`apply-unconfirmed`·`apply-unknown`)도 같은 단추를 그린다. 역할·배치·유형 판정(`revertAvailability`)과 되돌림·자동 만료 갈래는 그대로다. 4a28e9641(R-856)이 갈래를 나누며 뺀 단추를 되살린 것이다. 시험 파일은 바꾸지 않았다.
- `console-apply`(18:57:18~19:06:02) 4/4: ③-3 `UNCONFIRMED@풂+30ms → CONFIRMED@풂+59768ms`, ④-3 `OUTBOX_WAITING → CHECKING@풂+5896ms → UNCONFIRMED@풂+35867ms → CONFIRMED@풂+96119ms`(둘 다 결정 14의 둘째 길, 한도 73·116초 안), ④-4 카드 [ 되돌리기 ]로 `REVERTED`.
- 회귀: 플래그 끈 `console-commands` 5/5, 명령 7 카드의 되돌리기를 누르는 `console-notices-actual` 7/7. `console-browser-check`(명령 6 `acked` 갈래, 시스템 Chrome)는 같은 갈래를 `console-commands`가 보므로 돌리지 않았고, `console-close`는 카드 되돌리기를 보지 않는다.
- `console-notices-actual`이 앞 묶음 그림 여덟 장(`docs/review/browser-check/F-03-5/t17-6-{chromium,firefox}-{360,768,1024,1440}.png`)을 다시 찍어 바꿨다. 이 묶음 몫이 아니라 손대지 않았고 감독이 되돌린다.
- 사람 눈 확인(일부): 손으로 띄운 무대에서 명령 5로 카드 셋을 찍었다(§8). 768px에서 파드 이름 줄은 잘리지 않지만 카드 오른쪽 위 배지가 카드 폭을 넘어 그림에서 잘려 보인다(참고, 화면 전체 확인은 브라우저 확인 담당).
- kind(D-6): 미실행. 19:23 여유 메모리 3.59GB, `lane4-demo` 7.8GiB(건드리지 않음). 계획 어림 3~4GiB를 더할 여유가 없다.
- Docker 잠금 18:55:28~19:22:55(`console-apply`·`console-commands`·`console-notices-actual`·ops 통합·갈무리 무대), 끝나고 `gate-f034-*` 컨테이너를 `docker rm -f -v`로 지우고 풀었다.

| 게이트 | 결과 |
| --- | --- |
| `pnpm --filter @peaket/console-host exec node --test src/pages/commands/ui/connected/apply-status-ui.test.mjs` | 7/7(F025-CARD ⑥ ①② 포함) |
| `pnpm --filter @peaket/console-host test` | 701/701 |
| `pnpm --filter @peaket/console-host typecheck` | 통과 |
| `pnpm exec eslint apps/console-host/src/pages/commands/ui/connected/CommandCard.tsx` | 문제 0 |
| `console-apply`(Docker) | 4/4(8.7분) |
| `console-commands` 회귀(Docker, 플래그 끔) | 5/5(4.3분) |
| `console-notices-actual` 회귀(Docker, core 켬) | 7/7(3.2분) |
| ops-svc 통합 F025(Docker, JSON 보고서) | 12/12(34.2초) |
| `node tools/ci/trace-check.mjs --ids "C-T54" --report tools/web-checks/reports/console-apply.junit.xml --report <ops 통합 JSON>` | 통과(C-T54 13개 통과, 시험 16개를 봄) |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 14(이 묶음 밖·kind 예정 문서) |
| kind F025-KIND | 미실행(메모리) |

### 구현 리뷰(2026-12-04, claude-console-F-02-5-impl-review)

**판정: 통과** — 고칠 결함 없음, 참고·낮음 지적 셋. 리뷰 대상은 구현 커밋 78dc51467(무대 덧붙임)·1d25c6b4b(질의 `up{app}`·ADR-0365 결정 10·15·결과 기록). Docker를 쓰는 시험은 돌리지 않은 정적 검토다.

- RV-01(참고): TE-02는 제품 결함이 아니다. Kafka를 45초 넘게 멈추면 소비자가 세션 한도로 그룹에서 빠졌다 다시 들어오는 것은 소비자 그룹의 정상 동작이고, 30초 창은 '적용 확인 안 됨'으로 끝나도 결정 14의 1분 다시 보기가 '적용 확인됨'으로 바꾼다(값이 틀리지 않고 일시적으로 '안 됨'이 보일 뿐). 처방은 시험 쪽이다. 운영에서 볼 것은 '재가입이 늦어도 1분 다시 보기가 반드시 돈다'뿐이고 `f025-apply-check` 통합 시험(12/12)이 덮는다.
- RV-02(참고): TE-01은 제품이 정본대로 동작한 것이다(명령 12는 F-07-4부터 core가 모르는 회차에 404). 시험이 core에 있는 회차를 써야 한다.
- RV-03(낮음, Fix-By: impl 선택): `stage-apply.mjs` `close()`(514~528행)가 `catch {}`로 오류를 삼킨다. 컨테이너 정리는 끝의 `removeContainersSync`가 하므로 새는 것은 없지만, 릴레이·trust 종료 실패가 로그에 남지 않는다(`log()` 한 줄이면 됨).
- 확인 1(D-2·TR-01): `observability()`(278~293행)가 `deploy/local/observability.yaml`의 ConfigMap `prometheus-config`·Deployment `prometheus`를 YAML로 읽어 `pods` 작업 `relabel_configs`·`kubernetes_sd_configs`(`role: pod`)와 이미지·태그·다이제스트를 그대로 쓴다(사본 없음, 꼴이 다르면 던짐). 정적 대상 라벨은 `__meta_kubernetes_*`뿐이고 `service` 대상 라벨은 없다(296~305행).
- 확인 2(플래그·정리): `APPLY_CHECK_ENABLED`가 거짓이면 `createApplyStage`를 싣지 않고, `stage.mjs`의 바뀐 곳(`commander2`, `opsEnvOf`, `assertBuild`, bundle·core Kafka 주소, 제어 경로, `statusView`, 컨테이너 기동, `shutdown`)은 모두 건너뛴다. 정리는 `shutdown`의 `apply.close()`와 `exit` 처리기의 `removeContainersSync()`가 `docker rm -f -v`로 하고(멈춘 컨테이너는 먼저 unpause), 강제 종료 뒤에는 다음 시작의 `removeStaleContainers`가 접두사로 지운다.
- 확인 3(프로브·ADR): 고침은 한 줄(`up{service}` → `up{app}`)과 주석이고 라벨 검사(`#labelError`, 허용 목록·`PROM_LABEL_VALUE`)는 질의 글 전에 그대로다. `up{app}`은 `deploy/local/observability.yaml` `pods` 작업과 `deploy/platform/observability/prometheus/scrape-slo-fast.yaml`(28행, `app.kubernetes.io/name` → `app`), `docs/observability.md` 374행과 맞는다. 남은 `up{service}` 글은 ADR 까닭 설명·시험 주석·옛 계획 이력뿐이다.
- 확인 4(보안): 비밀 값은 디스크에 쓰지 않고(가명 키는 메모리, 규칙 파일 `0o600`, Prometheus 설정 임시 폴더는 `finally`에서 지움), Kafka·Prometheus는 `127.0.0.1`에만 연다. 셸 조립 없이 `execFile`·`spawn` 배열 인자만 쓰고, 제어 경로는 불리언만 받는다.
- 확인 5(기록): 결과 기록·'구현 결과' 문단은 커밋 내용과 맞고 일부 통과·시험 이의 둘·kind 미실행을 그대로 적었다.
- 확인 6(의존·린트): eslint 세 파일 오류 0, `node --check stage-apply.mjs` 통과, `f025-prometheus-probe.test.ts` 36/36. 무대 도구가 ops-svc·platform `dist`를 읽는 것은 CLAUDE.md의 상대 경로 가져오기 관행 안이다.

시작 2026-12-04T18:21+09:00, 끝 2026-12-04T18:27+09:00.

### 구현 리뷰 2차(2026-12-04, claude-console-F-02-5-impl-review)

**판정: 통과** — 높음·중간 결함 없음, 낮음 하나·참고 둘. 리뷰 대상은 구현 cf30adaaa(되돌리기 단추 회귀 고침)·542419d8e(결과 기록·카드 갈무리·구현 결과 2차). Docker 시험은 돌리지 않았다.

- RV-04(낮음, Fix-By: impl 선택): `revertButton`은 적용 확인 다섯 갈래 전부에 달리고 `revertAvailability`(command-actions.ts 45~54행)는 역할·배치·유형만 본다. 그 갈래는 `detail.state`가 APPROVED·DISPATCHED·ACKED이고 `delivery.kind`가 APPLY_CHECK일 때 골라지므로(card-state.ts 147행) 정본(openapi `createOpsCommandReversion` 'ACKED인 명령만')으로는 APPROVED·DISPATCHED에서 단추가 보일 이론상의 틈이 있다. 서버는 ACKED와 같은 트랜잭션에서 `command_apply_check`를 쓰고(ADR-0365 결정 10) 무대에서도 모두 ACKED 뒤에 보여 실제로 새는 경로는 확인하지 못했다. 막으려면 조건에 `detail.state === 'ACKED'`를 더한다.
- RV-05(참고): 768px 그림 `f025-apply-unconfirmed-768-chromium.png`(카드 요소 222×533px)의 배지는 넘침 결함이 아니다. 머리 줄 `row between`(gap 8)에서 ds Badge는 `white-space: nowrap`이고 제목 `h3`가 줄바꿈으로 줄어든다. '적용 확인 안 됨' 글자가 모두 보이고 테두리가 그림 가장자리에 붙었을 뿐이다. 768px 카드 열 폭 222px이 d5 §7.3 태블릿 배치 의도와 맞는지는 화면 전체 브라우저 확인에서 본다.
- RV-06(참고): 결과 기록·'구현 결과 2차'는 실제 결과(console-apply 4/4 8.7분, 회귀 5/5·7/7, 통합 12/12, trace-check C-T54 13개)와 맞고 과장이 없다. 다시 돌려 본 것은 콘솔 단위 7/7뿐이다. (감독: `console-notices-actual`이 다시 찍은 F-03-5 그림 여덟 장은 커밋 전에 되돌려 이 묶음 커밋에 없다.)
- 확인 1: cf30adaaa는 최소이고 맞다 — 단추를 상수 하나로 빼 `acked`와 적용 확인 다섯 갈래가 같이 쓰고, 승인 대기·되돌림·자동 만료 갈래에는 단추가 새로 생기지 않았다. viewer·휴대폰·REVERTED는 F025-CARD ⑥ ②가 지키고 `apply-status-ui.test.mjs` 7/7. SCR-030 권한(operator·commander, viewer 불가)과 맞는다.
- 확인 2: ③-3(`UNCONFIRMED@풂+30ms → CONFIRMED@풂+59768ms`)·④-3(`UNCONFIRMED@+35.9s → CONFIRMED@+96.1s`)이 결정 14의 두 번째 길로 일관되게 적혀 있고, kind 미실행·사람 눈 확인 일부만임을 숨기지 않았다.
- 확인 3: 1차 RV-01(TE-02는 제품 결함 아님)은 시험 리뷰 세 번째(정본 값 없음 → 시험 고침)와 같다.

시작 2026-12-04T19:28+09:00, 끝 2026-12-04T19:29+09:00.

### kind 결과(2026-12-05, claude-console-F-02-5-kind-run)

**판정: 통과 — F025-KIND ①② 2/2, 실패 확인 6으로 틀린 토픽에서 먼저 2/2 실패를 봤다.** 결과 기록은 `docs/review/measurements/F-02-5-close-kind.md`.

- 여유 메모리 8.58GB에서 전용 클러스터 `wc-f025`(게이트 줄의 `wave-console-f025` 대신 짧은 이름, 포트 18741)를 올렸다. `up` 약 3분 50초, `docker` 잠금 16:34~16:40. `lane4-demo`는 건드리지 않았다.
- 실패 확인 6: `--config` 없이 만든 `control.settings`에서 ①은 `cleanup.policy=delete` 등 브로커 기본값, ②는 키 없는 레코드가 들어가 'without key' 글이 없어 둘 다 올바른 까닭으로 실패했다.
- 지우고 다시 돌리니 2/2 통과(56초). 브로커 값 `cleanup.policy=compact`·`min.compaction.lag.ms=86400000`·`delete.retention.ms=604800000`, 파티션 3(ADR-0365 결정 20). TR-02의 [가정]은 맞았다(`InvalidRecordException: Compacted topic cannot accept message without key`). 시험 이의 없음.
- `down` 끝 코드 0, `wc-f025` 컨테이너·볼륨·레지스트리 남지 않음. 남은 위험(kind의 진짜 사건, CI에 없음)은 그대로다.

시작 2026-12-05T16:34+09:00, 끝 2026-12-05T16:41+09:00.

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-02-5-plan | claude-opus-5-5 | 2026-12-04T07:42+09:00 | 2026-12-04T08:22+09:00 |
| test | claude-console-F-02-5-test | claude-opus-5-5 | 2026-12-04T15:25+09:00 | 2026-12-04T16:48+09:00 |
| review | claude-console-F-02-5-test-review | claude-sonnet-5-5 | 2026-12-04T16:48+09:00 | 2026-12-04T16:53+09:00 |
| impl | claude-console-F-02-5-impl | claude-opus-5-5 | 2026-12-04T17:04+09:00 | 2026-12-04T18:20+09:00 |
| test | claude-console-F-02-5-test | claude-opus-5-5 | 2026-12-04T18:21+09:00 | 2026-12-04T18:53+09:00 |
| review | claude-console-F-02-5-test-review | claude-sonnet-5-5 | 2026-12-04T18:53+09:00 | 2026-12-04T18:54+09:00 |
| impl | claude-console-F-02-5-impl | claude-opus-5-5 | 2026-12-04T18:55+09:00 | 2026-12-04T19:27+09:00 |
| review | claude-console-F-02-5-impl-review | claude-sonnet-5-5 | 2026-12-04T18:21+09:00 | 2026-12-04T18:27+09:00 |
| review | claude-console-F-02-5-impl-review | claude-sonnet-5-5 | 2026-12-04T19:28+09:00 | 2026-12-04T19:29+09:00 |
