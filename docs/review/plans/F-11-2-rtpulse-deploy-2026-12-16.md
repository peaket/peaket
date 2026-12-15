# 작업 계획: F-11-2-rtpulse-deploy-2026-12-16 — 심장 박동 rt-pulse 배포 단위를 더한다

- **묶음**: `F-11-2-rtpulse-deploy-2026-12-16`(기능 F-11-2, BOT-080, FR-049, OPS-160·F-04-1). 등급 B의 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현 → 기록, `docs/architecture.md` §8.6, ADR-0372). `Batch-Grade`는 달지 않는다.
- **바탕**: `origin/develop` `2077e8be1` 위의 작업 가지 `feature/lane15-F-11-2-rtpulse-deploy-2026-12-16`, 작업 폴더 `D:/ticketpass/.claude/worktrees/lane15-rtpulse-deploy-2026-12-16`. `docs/lanes/lane6-cleanup.md` 190행(F-11-2-bot-sample-metrics, T4 배포 전 조건)이 남긴 몫이다.
- **정본**: `docs/streaming.md` §1(rt-pulse는 복제 1개 [가정]의 작은 Deployment, HTTP 없음)·§3 2(1초마다 텔레메트리 토픽 셋의 모든 파티션에 PipelinePulse), `docs/observability.md` §5 '스트림 작업자 신호'(rt-pulse가 돈다는 조건), `docs/devops.md` §5.2(data 네임스페이스), `docs/api/avro/README.md` §3(생산자 스키마 ID), ADR-0071, `deploy/charts/peaket-service/values.yaml`의 `worker.enabled`·`probes`·`schemaIds`, `services/rt-pulse/src/main.ts`·`package.json`.
- **말 풀이**: '배포 단위 값'은 공용 Helm 차트에 넘기는 워크로드 기본 값(`deploy/workloads/<이름>/values.yaml`)이다. 환경 값 파일(`deploy/envs/<환경>/rt-pulse.yaml`)이 없으면 ApplicationSet이 Application을 만들지 않아 어디에도 배포되지 않는다. '작업자 모드'(`worker.enabled: true`)는 앱 포트와 Service 없이 Deployment·ServiceAccount·NetworkPolicy만 만드는 공용 차트 모드다.
- **손대지 않는 곳**: 기록 문서(`docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`), 다른 워크로드·차트·관측 긁기·경보, `services/rt-pulse` 코드, 실제 환경 값·이미지·Dockerfile·클러스터 배포(T4).

## 지금 모습

- `services/rt-pulse`에는 심장 박동 코드(`src/main.ts`, `src/pulse.ts`)와 단위 시험(`test/pulse.test.ts`)만 있고 `deploy/workloads/rt-pulse/values.yaml`이 없다. `deploy/workloads/`에 없는 이름이라 공용 차트로 띄울 배포 단위가 없다.
- `src/main.ts`는 시작할 때 `PEAKET_ENV`·`PEAKET_TELEMETRY_KAFKA_BROKERS`·`PEAKET_SCHEMA_IDS`가 비면 실패한다. `PEAKET_SCHEMA_IDS`는 주제 `telemetry.queue`·`telemetry.purchase`·`telemetry.trust-verdicts`의 `<토픽>-peaket.telemetry.PipelinePulse` 스키마 ID JSON 글이다. 다른 생산자는 ADR-0357로 ConfigMap `schema-ids` 파일(`PEAKET_SCHEMA_IDS_FILE`)을 읽지만, rt-pulse 코드는 아직 환경 값 글을 읽는다.
- `src/main.ts`는 HTTP 서버를 열지 않는다("HTTP 없음"). 관리 포트 지표·`/ready`·`/livez`가 없어 공용 차트 기본 프로브(`peaket.probes`)를 켜면 파드가 되풀이해 재시작한다. 지표가 없으므로 `scrape-stream-workers.yaml` PodMonitor에 넣을 대상도 아니다.
- `services/rt-pulse/package.json`의 시작 명령은 `node dist/main.js`이고, 공용 차트 기본 시작 명령(`node --import @peaket/platform/telemetry/register template/dist/main.js`)과 다르다. `PEAKET_AVRO_DIR`를 주지 않으면 `dist/main.js` 기준 `../../../docs/api/avro/peaket/telemetry/PipelinePulse.avsc`를 읽는다.
- `deploy/data/peaket-data.yaml`의 `mskIam.workloads`에 `rt-pulse`가 있다: Pod Identity 역할 `peaket-rt-pulse`, MSK 전용 역할 `peaket-msk-rt-pulse`, 세션 이름 `rt-pulse-<env>`, 텔레메트리 세 토픽 쓰기만 있고 읽기·소비자 그룹이 없다.
- `deploy/platform/observability/alerts/bot-review.yaml`의 '계속 늘어남' 경보와 `docs/observability.md` §5는 rt-pulse가 돈다는 조건에 기댄다. 작업자(`ops-svc-bot-sample`)보다 먼저 띄워야 하지만 실제 배포(T4)는 이 환경에서 하지 않는다.

## 목표와 비목표

목표:

1. `deploy/workloads/rt-pulse/values.yaml`(새)을 기존 배포 단위 관례(작업자 모드, 환경 독립 기본 값, 비밀·이미지 없음)대로 더한다. 이름·복제 수(1 [가정])·시작 명령(`node dist/main.js`)·프로브 끔·들어오는 연결 닫힘을 코드와 정본에 맞춘다.
2. 값 파일 머리 주석에 코드가 요구하는 환경 값(`PEAKET_ENV`·`PEAKET_TELEMETRY_KAFKA_BROKERS`·`PEAKET_SCHEMA_IDS`)과 T4 환경 값·이미지·IAM이 더할 것을 적는다. 실제 브로커 주소·스키마 ID·이미지 다이제스트처럼 모르는 값은 지어내지 않는다.
3. `deploy/workloads/test/rt-pulse.test.mjs`(새)가 값 파일의 모양과 운영 꼴 Helm 렌더(Deployment·ServiceAccount·NetworkPolicy만, Service·프로브·HTTP 포트 없음, 제한 파드 보안·토큰 자동 탑재 끔)를 단언하고, 코드의 필수 환경 값 이름·시작 명령·HTTP 없음과 `deploy/data/peaket-data.yaml`의 MSK IAM 항목·`scrape-stream-workers.yaml`의 긁기 제외를 정적으로 대조한다.
4. 실제 코드·차트·정본과 어긋나는 가정(예: `PEAKET_SCHEMA_IDS_FILE`·`schemaIds.enabled: true`, `/ready`·`/livez` 프로브, 관리 포트 지표, PodMonitor 등록)을 시험이 잡는다.

비목표:

- 실제 클러스터 배포, `deploy/envs/<환경>/rt-pulse.yaml` 환경 값, 이미지 다이제스트 승격, Argo CD Application 직접 작성(ApplicationSet이 환경 값 파일에서 만든다).
- `services/rt-pulse` 코드 변경(ADR-0357 파일 읽기로 옮기는 일은 별도 몫), Dockerfile·이미지 빌드·`PEAKET_AVRO_DIR` 배선, MSK IAM 역할·Pod Identity 실제 생성·비밀(T4).
- 스크레이프 규칙·경보·대시보드·PodMonitor 변경, 기록 문서와 정본 문장 고치기.

## 고칠 방향

### `deploy/workloads/rt-pulse/values.yaml`(새)

```yaml
name: rt-pulse
managementPort: 9464
worker:
  enabled: true
probes:
  enabled: false
service:
  networkPolicy:
    managementFromNamespaces: []
  replicas: 1
  command: ["node", "dist/main.js"]
  env: {}
  resources:
    requests: { cpu: 100m, memory: 256Mi }
    limits: { memory: 512Mi }
```

- `worker.enabled: true`: 앱 포트·Service를 만들지 않고 NetworkPolicy를 늘 내며 복제 수를 고정한다(차트 작업자 모드). `replicas: 1`은 `docs/streaming.md` §1의 복제 1개 [가정]이다.
- `probes.enabled: false`: 코드에 HTTP 서버가 없다. 차트 작업자 모드가 컨테이너 포트 `management` 9464와 `PEAKET_MANAGEMENT_PORT`를 선언하지만 아무도 듣지 않는다는 것을 주석에 적는다.
- `service.networkPolicy.managementFromNamespaces: []`: 들어오는 연결이 필요 없어 차트 작업자 모드의 NetworkPolicy를 `ingress: []`로 닫는다.
- `command: ["node", "dist/main.js"]`: `services/rt-pulse/package.json`의 `scripts.start`와 같다. 텔레메트리 사전 적재(`--import @peaket/platform/telemetry/register`)를 쓰지 않는 코드다.
- `image`·`secretEnvFrom`·비밀 같은 이름의 `env`는 두지 않는다. 승격 값이 이미지 다이제스트를 넣고, Kafka 인증은 Pod Identity와 MSK IAM 환경 값이 맡는다.
- `schemaIds.enabled`를 켜지 않는다. 코드가 읽는 이름은 `PEAKET_SCHEMA_IDS`이고 `PEAKET_SCHEMA_IDS_FILE`이 아니다. 그 이름과 값(`<토픽>-peaket.telemetry.PipelinePulse` 세 ID의 JSON)은 환경 값이 준다. 코드·정본을 ADR-0357 파일 방식으로 옮기는 일은 이 묶음 밖 남은 위험에 적는다.
- 머리 주석에 T4 때 환경 값이 더할 것(`PEAKET_ENV`, `PEAKET_TELEMETRY_KAFKA_BROKERS`, `PEAKET_SCHEMA_IDS`, Kafka IAM 세 값 `PEAKET_KAFKA_AUTH`·`PEAKET_KAFKA_MSK_ROLE_ARN`·`AWS_REGION`, `diagnose.bucket`, 이미지 다이제스트), 이미지의 `PEAKET_AVRO_DIR` 또는 `docs/api/avro` 자리, Pod Identity·MSK 역할 이름, rt-pulse를 작업자보다 먼저 띄우는 순서를 적는다.
- 자원 값은 차트 기본값(요청 cpu 100m·memory 256Mi, 한도 memory 512Mi)을 그대로 적는다. 정본에 rt-pulse 전용 자원 값이 없어 새 숫자를 지어내지 않는다.

### 시험(`deploy/workloads/test/rt-pulse.test.mjs`, 새)

- `RTDEP ①` 값 파일·코드 대조: 이름·작업자 모드·복제 1·프로브 끔·관리 포트 9464·시작 명령(패키지 `start`와 같음)·이미지 없음·`secretEnvFrom` 없음·비밀 같은 env 이름 없음·자원 요청/한도. `src/main.ts`가 요구하는 환경 값 셋(`PEAKET_ENV`·`PEAKET_TELEMETRY_KAFKA_BROKERS`·`PEAKET_SCHEMA_IDS`)과 Kafka IAM·`PEAKET_AVRO_DIR` 안내가 머리 주석에 있고, 그 값들을 `env`에 박지 않았음을 본다. `src/main.ts`가 HTTP를 열지 않고(`listen`·Fastify 없음) `PEAKET_SCHEMA_IDS_FILE`을 읽지 않음을 확인해 프로브 끔·`schemaIds` 미사용과 어긋나지 않게 한다.
- `RTDEP ②` 운영 꼴 Helm 렌더(`PEAKET_ENV=prod`, 다이제스트 이미지, `diagnose.bucket`): 객체는 Deployment·ServiceAccount·NetworkPolicy뿐이고 Service·Role·PodMonitor가 없다. 복제 1, 명령 `node dist/main.js`, 컨테이너 포트는 `management` 9464 하나(HTTP 포트 없음), 프로브 셋 없음, 파드·컨테이너 Restricted 보안·읽기 전용 루트, 서비스 계정 토큰 자동 탑재 끔, NetworkPolicy `policyTypes: [Ingress]`·`ingress: []`·나감 규칙 없음을 단언한다.
- `RTDEP ③` 바깥 연결 대조: `deploy/data/peaket-data.yaml`에 `rt-pulse` MSK IAM 항목이 있고 `sessionName`이 `rt-pulse-<env>`, `writeTopics`가 `PULSE_TOPICS` 셋과 같으며 `readTopics`·`consumerGroups`가 비었음을 본다. `deploy/platform/observability/prometheus/scrape-stream-workers.yaml`이 rt-pulse를 고르지 않는다(지표 없음)는 것과 값 파일 머리 주석이 Pod Identity·MSK 역할 이름(`peaket-rt-pulse`·`peaket-msk-rt-pulse`)을 가리키는 것을 본다.

### 틀린 구현(시험이 잡아야 하는 것)

1. 값 파일이 없다 — ①~③의 파일 존재 단언.
2. 공용 차트 기본 명령(`template/dist/main.js`, 텔레메트리 register)을 그대로 쓴다 — ①·②의 `node dist/main.js` 단언.
3. 프로브를 켠다(`/ready`·`/livez`가 없어 파드가 되풀이 재시작) — ①의 `probes.enabled: false`와 ②의 프로브 없음 단언.
4. `worker.enabled`를 빼 Service와 앱 포트 8080이 생긴다 — ②의 객체 종류·포트 단언.
5. 들어오는 연결을 관측 네임스페이스에 연다 — ②의 `ingress: []` 단언.
6. 복제 2로 둔다(정본은 rt-pulse만 1) — ①·②의 `replicas: 1` 단언.
7. 브로커 주소·스키마 ID·이미지 다이제스트를 추측해 values에 박는다 — ①의 `image` 없음·환경 값 목록 비움·주석 안내 단언.
8. `schemaIds.enabled: true`로 `PEAKET_SCHEMA_IDS_FILE`만 붙이고 코드는 `PEAKET_SCHEMA_IDS`를 찾아 시작 실패 — ①의 `schemaIds` 미사용·코드가 파일 이름을 읽지 않음 단언.
9. rt-pulse를 PodMonitor에 넣는다(지표 없음) — ③의 긁기 원천 대조.

## 게이트

모두 작업 폴더 `D:/ticketpass/.claude/worktrees/lane15-rtpulse-deploy-2026-12-16`에서 돌린다. Docker·kind·실제 클러스터는 쓰지 않는다. Helm은 `PEAKET_TOOLS_DIR=D:/ticketpass/.cache/peaket-tools`의 고정 판(`helm-v3.22.1`)을 쓴다.

1. `node --test deploy/workloads/test/rt-pulse.test.mjs`
2. `node --test "deploy/workloads/test/*.test.mjs"`(기존 배포 단위 시험 회귀)
3. `node tools/ci/mesh-policies.mjs --check`
4. `node tools/ci/gitops-check.mjs --check --env prod`
5. `python -X utf8 tools/doc-check/check_all.py`
6. `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`

## 차례

1. **계획**(이 커밋): 이 파일만 쓴다.
2. **시험**(새 세션): `deploy/workloads/test/rt-pulse.test.mjs`를 쓰고 기준 트리에서 실패를 확인해 아래 '실패 확인'에 명령·결과를 적는다. 시험 커밋은 시험 파일과 이 계획 파일만 바꾼다.
3. **시험 리뷰**(새 세션): 시험을 계획·코드·정본에 대조해 '리뷰' 절에 판정을 적는다. 이 커밋은 계획 파일만 바꾼다.
4. **구현**(새 세션): `deploy/workloads/rt-pulse/values.yaml`만 더한다. 시험 파일은 고치지 않는다. 시험을 돌려 '시험 결과'와 담당 표를 채운다.
5. **닫힘 기록**(별도 문서 묶음 `F-11-2-rtpulse-deploy-doc-2026-12-16`): `docs/lanes/lane6-cleanup.md` 190행을 `Role: doc` 커밋 규칙(plan → doc → review)대로 닫는다. 기록 문서는 건드리지 않는다.

## 실패 확인

- 2026-12-16 04:35, 기준 트리 `e7b422fa1`(계획 커밋, 값 파일 없음)에서 `PEAKET_TOOLS_DIR=D:/ticketpass/.cache/peaket-tools node --test deploy/workloads/test/rt-pulse.test.mjs`를 돌렸다. 시험 3개 가운데 3개 실패(끝 코드 1)다.
- 실패 까닭: ①~③ 모두 `AssertionError: 배포 단위 값이 없다: deploy/workloads/rt-pulse/values.yaml`로 시작한다. 값 파일이 없어 Helm 렌더와 코드·MSK IAM·긁기 대조까지 닿지 못한 것이다. 기준 트리에는 `deploy/workloads/rt-pulse/`가 없음을 고정했다.

## 리뷰

- **일시**: 2026-12-16 04:37 (세션 `rtpulse-deploy-20261216-review`, 모델 `deepseek-v4.1-flash`).
- **본 것**: 계획 커밋 `e7b422fa1`와 시험 커밋 `92e0c07a0`의 변경(`deploy/workloads/test/rt-pulse.test.mjs`와 이 계획 파일)을 정본(`docs/streaming.md` §1·§3 2, `docs/observability.md` §5, `docs/devops.md` §5.2, `docs/api/avro/README.md` §3, ADR-0071), `services/rt-pulse/src/main.ts`·`package.json`·`src/pulse.ts`, 공용 차트 `deploy/charts/peaket-service/values.yaml`·`_helpers.tpl`·`deployment.yaml`·`networkpolicy.yaml`, `deploy/data/peaket-data.yaml`의 rt-pulse MSK IAM 항목, `deploy/platform/observability/prometheus/*.yaml`과 대조했다.
- **확인**: `RTDEP ①`은 값 파일의 이름·작업자 모드·복제 1·프로브 끔·관리 포트 9464·시작 명령(`node dist/main.js`, 패키지 `start`와 같음)·이미지/비밀 없음·차트 기본 자원·코드의 필수 환경 값 셋(`PEAKET_ENV`·`PEAKET_TELEMETRY_KAFKA_BROKERS`·`PEAKET_SCHEMA_IDS`)·Kafka IAM/스키마 자리 안내·`schemaIds` 미사용·HTTP 서버 없음을 본다. `RTDEP ②`는 운영 꼴 Helm 렌더에서 Deployment·ServiceAccount·NetworkPolicy만 있고 Service·권한·프로브·HTTP 포트가 없으며 제한 파드 보안과 닫힌 들어옴 규칙을 본다. `RTDEP ③`은 코드의 `PULSE_TOPICS`와 `peaket-data.yaml`의 `rt-pulse` 쓰기 토픽·세션 이름·역할 이름이 같고 어떤 PodMonitor/ServiceMonitor도 rt-pulse를 고르지 않음을 본다. 기준 트리 `e7b422fa1`에서 3/3이 값 파일 부재로 실패한 기록이 계획의 '실패 확인'과 같다. 시험은 파일을 읽지 못해 멈추지 않고 단언으로 실패하며, `skip`·`only`·고정 대기나 업무 로직 모킹은 없다.
- **지적**: 없다. 값 파일이 들어오면 `PEAKET_AVRO_DIR` 안내와 `peaket-rt-pulse`·`peaket-msk-rt-pulse` 이름이 `peaket-data.yaml`의 항목과 같은지 `RTDEP ①`·`③`이 함께 고정한다. 실패가 예상 밖의 자리(차트 렌더·정규식)에서 나면 구현 담당이 값을 고치지 말고 계획에 적어 감독에게 알린다.
- **판정**: 통과. **시험을 고정한다.**

**다시 본 결과(2026-12-16 04:54, 시험 고침 커밋 `86e8973dd`, 고친 곳만 읽음)**

- **RV-01 닫힘.** `RTDEP ②`가 운영 꼴 렌더에 환경 값으로 넣은 `PEAKET_ENV=prod`를 `ENV_OVERLAY_ONLY` loop에서까지 `undefined`로 막던 자기 모순을 고쳤다. `PEAKET_ENV`는 값 `'prod'` 단언 뒤 검사에서 빼고, 나머지 환경 값(`PEAKET_TELEMETRY_KAFKA_BROKERS`·`PEAKET_SCHEMA_IDS`·Kafka IAM 세 값·`PEAKET_AVRO_DIR`)만 값 파일이 만들지 않는다고 본다. 고친 뒤 `PEAKET_TOOLS_DIR=D:/ticketpass/.cache/peaket-tools node --test deploy/workloads/test/rt-pulse.test.mjs`가 3/3 통과했다. 새 단언은 렌더가 환경 값(`: prod`)을 받는 차트 계약 그대로이며, 다른 환경 값 누락을 느슨하게 하지 않는다.
- **판정**: 통과. **시험을 고정한다.**

## 시험 결과

- 2026-12-16 04:56, 시험 고정 커밋 `b745fe678` 위에서 구현했다. 시험 파일은 고치지 않았다.
- 구현: `deploy/workloads/rt-pulse/values.yaml`(새)만 더했다. `name: rt-pulse`, `worker.enabled: true`, `probes.enabled: false`, `managementPort: 9464`, `service.networkPolicy.managementFromNamespaces: []`, `service.replicas: 1`, `service.command: ["node", "dist/main.js"]`, 차트 기본 자원(요청 cpu 100m·memory 256Mi, 한도 memory 512Mi). `env`·`secretEnvFrom`·`image`·`schemaIds`는 두지 않았고, 머리 주석에 코드가 요구하는 환경 값 셋과 T4 환경 값·IAM 역할·이미지/스키마 자리·배포 순서를 적었다.

| 명령 | 결과 |
| --- | --- |
| `PEAKET_TOOLS_DIR=D:/ticketpass/.cache/peaket-tools node --test deploy/workloads/test/rt-pulse.test.mjs` | 시험 3개, 통과 3개(RTDEP ①~③), 실패 0 |
| `PEAKET_TOOLS_DIR=D:/ticketpass/.cache/peaket-tools node --test "deploy/workloads/test/*.test.mjs"` | 시험 69개, 통과 69개, 실패 0 |
| `node tools/ci/mesh-policies.mjs --check` | 끝 코드 0(생성 파일 2개가 원천·라우트·proto와 같다) |
| `PATH=<helm v3.22.1>; node tools/ci/gitops-check.mjs --check --env prod` | 통과 2, 건너뜀 4(승격 값 없음), 실패 0 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 23(기존) 통과 |

- Docker·kind·실제 클러스터 배포·이미지 빌드는 이 환경에서 하지 않았다(T4).
- 게이트 마지막 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 구현 커밋 뒤에 확인한다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | rtpulse-deploy-20261216-plan | deepseek-v4.1-flash | 2026-12-16T04:33+09:00 | 2026-12-16T04:38+09:00 |
| test | rtpulse-deploy-20261216-test | deepseek-v4.1-flash | 2026-12-16T04:39+09:00 | 2026-12-16T04:46+09:00 |
| test | rtpulse-deploy-20261216-testfix | deepseek-v4.1-flash | 2026-12-16T04:51+09:00 | 2026-12-16T04:53+09:00 |
| review | rtpulse-deploy-20261216-review | deepseek-v4.1-flash | 2026-12-16T04:47+09:00 | 2026-12-16T04:54+09:00 |
| impl | rtpulse-deploy-20261216-impl | deepseek-v4.1-flash | 2026-12-16T04:51+09:00 | 2026-12-16T04:58+09:00 |
