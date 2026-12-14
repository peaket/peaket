# 작업 계획: F-11-2-bot-sample-metrics — 봇 표본 적재 작업자가 지표를 내고, 경보가 정본의 '계속 늘어남'을 본다

- **묶음**: F-11-2-bot-sample-metrics(기능 행 F-11-2, BOT-080, FR-049, INT-02). B등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현 → 기록, ADR-0372). `Batch-Grade`는 달지 않는다.
- **바탕**: 통합 가지 `integrate/2026-12-14-r2`의 `beef6711f`, 작업 가지 `feature/F-11-2-bot-sample-metrics`.
- **정본**: `docs/observability.md` §5 '스트림 작업자 신호'·§4 간격 규칙·§8 허용 라벨, `docs/streaming.md` §2.3·§2.7·§9·§14, `docs/features/bot-defense.md` §15, ADR-0406, ADR-0450. 이 계획 커밋이 §5의 빈칸(늘어남과 지표 없음을 어떻게 판정하나)과 bot-defense §15 운영 확인 줄을 먼저 채웠다. 정본 문장의 뜻은 그대로라 새 ADR은 쓰지 않는다.
- **말 풀이**: '작업자'는 Kafka에서 사건을 읽어 저장소에 넣는 프로그램, '소비 밀림'은 아직 읽지 않은 사건 수, '긁기'는 Prometheus가 `/metrics`를 읽어 가는 일, 'PodMonitor'는 어느 파드를 긁을지 적는 쿠버네티스 객체다.

## 지금 모습

- `services/ops-svc/src/bot-sample-ingest.ts`는 `runBatchWorker`에 `registry`를 넘기지 않고 HTTP를 열지 않는다. 그래서 `bot_sample_ingest_lag_high`가 읽을 `stream_consumer_lag_records`가 없다.
- 경보 식은 `max(밀림) > 0`이 10분이다. 밀림이 있어도 따라잡는 중이면 울리고, 파티션을 합쳐 봐서 서로 다른 파티션의 짧은 밀림도 이어 붙인다. 정본은 '10분 동안 계속 늘어남'이다.
- 다른 스트림 작업자 넷(ops-rt·analytics-ingest·inv-ingest·trust-reassess)은 `Registry`를 넘기고 관리 포트(`PEAKET_ADMIN_PORT`, 기본 9464)에 Fastify로 `/ready`·`/metrics`를 연다. 공용 차트의 작업자 모드(`worker.enabled`)는 관리 포트 하나와, 관측 네임스페이스만 그 포트에 들이는 네트워크 정책을 늘 만든다. 같은 차트의 생존·시작 프로브는 `/livez`를 부르는데 작업자 넷에는 그 경로가 없다(아래 '남은 위험').
- 저장소에는 스트림 작업자용 PodMonitor도, 이 작업자의 배포 단위 값도 없다.

## 목표와 비목표

1. 작업자가 다른 작업자와 같은 꼴로 `/ready`·`/livez`·`/metrics`를 내고 밀림 지표가 거기 있다.
2. 차트 값·네트워크 정책·PodMonitor가 같은 이름표와 포트로 이어진다.
3. 경보가 '계속 늘어남'만 잡고, 작업자가 긁히지 않거나 준비되지 않은 것은 다른 경보가 잡는다.

비목표: 실제 배포(Argo CD 앱·환경 값·이미지 다이제스트), MSK 읽기 권한, 실제 ClickHouse Service·비밀(모두 ADR-0406의 T4), 다른 작업자 넷의 경보·`/livez`·PodMonitor, 새 지표 이름, 표본 적재·판정 동작.

## 설계

### 작업자

```ts
// services/ops-svc/src/bot-sample-worker.ts (새 파일. Kafka 네이티브 모듈을 값으로 싣지 않아 단위 시험이 바로 읽는다)
export const BOT_SAMPLE_WORKER = 'ops-svc-bot-sample';
export const botSampleGroupId = (env: string): string;
/** runBatchWorker에 넘길 값 전부. registry는 필수다(빠뜨리면 타입 검사에서 막힌다) */
export function botSampleWorkerOptions(o: {
  env: string; pod: string; brokers: string[];
  decode: BatchWorkerOptions<DecodedBotSampleEvent>['decode'];
  sink: BatchSink<DecodedBotSampleEvent>;
  registry: Registry; auth?: KafkaAuth; logger?: { warn(o: object, msg?: string): void };
}): BatchWorkerOptions<DecodedBotSampleEvent>;
/** 관리 HTTP. 경로는 셋뿐이다 */
export function createBotSampleAdminApp(o: { registry: Registry; isReady(): boolean }): FastifyInstance;
```

- `/ready`는 구독을 마친 뒤 200, 그 전과 종료 중에는 503이다. `/livez`는 늘 200이다. `/metrics`는 `registry.contentType`과 본문이다. 다른 경로는 404다(관리 API 없음, streaming §2.3).
- `bot-sample-ingest.ts`: `loadBotSampleIngestConfig`에 `port: Number(env.PEAKET_ADMIN_PORT || 9464)`를 더하고, `main`은 `Registry` → 관리 HTTP 열기 → `run.started` → 준비 켜기 차례다. 종료는 준비 끄기 → `run.stop()` → HTTP 닫기다. 기존 이름(`BOT_SAMPLE_WORKER`·`botSampleGroupId`)은 다시 내보낸다.
- `services/ops-svc/package.json`에 `@prometheus-io/client` `^0.16.1`(작업자 넷과 같은 판)을 더하고 잠금 파일을 `corepack pnpm install --lockfile-only`로 고친다. 잠금 파일 변경은 ops-svc 가져오기 줄뿐이어야 한다.

### 배포 값·네트워크 정책·긁기

- `deploy/workloads/ops-svc-bot-sample/values.yaml`(새): 선례 `core-notify-sender`처럼 같은 ops-svc 이미지를 작업자 모드로 띄우는 값이다. `name: ops-svc-bot-sample`, `worker.enabled: true`, `managementPort: 9464`, 복제 2 [가정](`docs/infra.md` §4 '스트림 작업자' 행), 시작 명령 `node --import @peaket/platform/telemetry/register dist/bot-sample-ingest.js`, 관제 풀 배치(ops-svc와 같다), `PEAKET_ANALYTICS_CLICKHOUSE_URL`·`PEAKET_BOT_SAMPLE_CLICKHOUSE_USER`, `secretEnvFrom: ops-svc-secrets`(secrets-and-keys의 정본 자리). 환경 값이 더할 것과 T4에 남는 것을 머리 주석에 적는다. 환경 값 파일이 없어 어디에도 배포되지 않는다.
- 네트워크 정책은 차트 작업자 모드가 만든다(관측 네임스페이스 → 9464 하나). 새 정책 파일을 만들지 않는다. 작업자는 업무 gRPC를 부르지 않아 메시 허용 목록도 바뀌지 않는다.
- `deploy/platform/observability/prometheus/scrape-stream-workers.yaml`(새): PodMonitor `stream-workers`. 이름표 `app.kubernetes.io/name` In `[ops-svc-bot-sample]`, 포트 이름 `management`, `/metrics`, 15초(§4 '그 밖의 긁기 작업'), 이름표를 `app`으로 옮긴다. `honorLabels`는 켜지 않는다. 다른 작업자는 배포할 때 목록에 더한다.

### 경보(`deploy/platform/observability/alerts/bot-review.yaml`)

```yaml
- alert: bot_sample_ingest_lag_high
  expr: deriv(max by (topic, partition) (stream_consumer_lag_records{worker="ops-svc-bot-sample"})[3m:30s]) > 0
  for: 10m        # severity: sev3, kind: hygiene
- alert: bot_sample_ingest_metrics_missing
  expr: |
    max(kube_deployment_spec_replicas{deployment="ops-svc-bot-sample"})
      > (sum(up{app="ops-svc-bot-sample"}) or vector(0))
    or
    max(kube_deployment_spec_replicas{deployment="ops-svc-bot-sample"})
      > (max(kube_deployment_status_replicas_available{deployment="ops-svc-bot-sample"}) or vector(0))
  for: 10m        # severity: sev3, kind: hygiene
```

- 허용 라벨: 식은 `topic`·`partition`만 남긴다(§8 허용, ADR-0450). `worker`를 `by`나 주석의 `$labels`에 쓰면 `alert-check`가 막는다(이 계획에서 사본으로 확인: 위 두 식은 끝 코드 0, `by (worker, …)`는 1). §8은 고치지 않는다.
- 간격: 3분 창은 15초 긁기의 4배 이상, 해상도 30초는 묶음 평가 간격과 같다.
- **지표 없음의 판단 근거(2026-12-14 고침)**: 처음 계획은 밀림 계열이 있는지를 봤다. 그런데 플랫폼은 파티션의 첫 레코드를 받은 뒤에야 그 계열을 만들어, 새 사건이 없는 건강한 작업자에게 울린다(시험 담당의 '계획 확인 필요 2'). 그래서 첫 레코드와 상관없이 늘 있는 두 지표를 본다.
  - `up{app="ops-svc-bot-sample"}`: Prometheus가 긁는 대상마다 남기는 성공(1)·실패(0)다. '긁히지 않음'을 바로 말하고, `app` 이름표는 PodMonitor가 붙인다. 저장소의 기록 규칙도 같은 꼴(`up{app="<서비스>"}`)을 쓴다. 작업자가 내는 프로세스 지표를 새로 더하는 길은 고르지 않았다. 작업자 넷은 `Registry`에 프로세스 지표를 넣지 않고, 더해도 `up`보다 알려 주는 것이 없다.
  - `kube_deployment_status_replicas_available`: 준비된 파드 수다. Kafka 구독을 마치지 못한 작업자는 긁히기는 하므로(`up` 1) `/ready` 503으로만 드러난다. 차트의 준비 프로브가 이 값을 만든다.
  - 파드마다 맡은 파티션이 달라 하나만 빠져도 그 파티션들의 밀림을 잃는다. 그래서 0개인지가 아니라 복제 수보다 적은지를 본다. `or vector(0)`은 대상이 하나도 없을 때(계열 없음)도 0으로 견주게 한다.
  - 모르는 밀림을 0으로 내는 길은 '밀리지 않음'이라는 거짓이 되므로 고르지 않는다. `absent()`는 배포 전에 늘 울려 쓰지 않는다(ADR-0450 결정 5와 같은 까닭). Deployment 계열이 없거나 복제가 0이면 견줄 값이 없거나 0이라 울리지 않는다.
- 주석(`runbook_url` RB-34, `dashboard_url`)과 머리 주석을 새 판정으로 고친다.

## 손댈 파일(구현)

`services/ops-svc/src/bot-sample-worker.ts`(새), `services/ops-svc/src/bot-sample-ingest.ts`, `services/ops-svc/package.json`, `pnpm-lock.yaml`, `deploy/workloads/ops-svc-bot-sample/values.yaml`(새), `deploy/platform/observability/prometheus/scrape-stream-workers.yaml`(새), `deploy/platform/observability/alerts/bot-review.yaml`.

## 시험

| 시험 | 파일 | 단언 |
| --- | --- | --- |
| `F112M ①` 지표를 넘긴다 | `services/ops-svc/test/bot-sample-worker.test.ts`(새) | `botSampleWorkerOptions`가 받은 그 `Registry`를 그대로 넘기고, `worker` `ops-svc-bot-sample`, 그룹 `peaket.ops-svc-bot-sample.<환경>`, 토픽 둘, 묶음 5,000건·1초, `startAt: earliest`가 그대로다 |
| `F112M ②` 관리 HTTP | 같은 파일(Fastify `inject`) | 시작 전 `/ready` 503·`/livez` 200, 준비 뒤 200, 종료 중 다시 503. `/metrics`가 200이고 플랫폼의 `BatchWorkerMetrics`로 넣은 `stream_consumer_lag_records{worker="ops-svc-bot-sample",topic=…,partition="3"} 42`가 본문에 있다. `/`·`/admin`과 `POST /metrics`는 404 |
| `F112M ③` 긁기·정책·차트가 이어진다 | `deploy/platform/observability/test/scrape-stream-workers.test.mjs`(새, helm 렌더) | 값 파일을 렌더한 Deployment의 파드 이름표를 PodMonitor 고르개가 고르고, 포트 이름 `management`가 컨테이너 포트 9464이며, NetworkPolicy 들어옴은 관측 네임스페이스 → 9464 하나다. Service 0개. 간격 15초, `honorLabels` 없음. 다른 PodMonitor는 이 파드를 고르지 않는다. 시작 명령의 파일이 ops-svc 원본에 있고, 비밀 같은 이름이 `env`에 없다 |
| `F112M ④` 규칙 모양 | `tools/ci/bot-review-alert.test.mjs`(고침) | 경보가 위 둘이고 식·`for: 10m`·sev3·hygiene·RB-34·대시보드가 정확하다. 식과 주석에 `by (worker`·`$labels.worker`·`absent(`가 없다. '지표 없음' 식은 `stream_consumer_lag_records`를 읽지 않는다. 규칙의 `worker` 값이 `bot-sample-worker.ts`의 상수와 같고, `deployment`와 `app` 값이 배포 값의 `name`과 같다. 앞의 이름 겹침·자격 증명 검사는 남긴다 |
| `F112M ⑤` 늘어남의 경계 | `deploy/platform/observability/test/bot-review.test.yaml`(새)과 실행기 `bot-review.test.mjs`(새, 선례 `reassess.test.mjs`) | 입력 15초·평가 30초. 아래 표 |
| `F112M ⑥` 지표 없음의 경계 | 같은 파일 | 아래 표 |
| `F112M ⑦` 실제 작업자 | `services/ops-svc/test-int/bot-sample-e2e.int.test.ts`(고침, Docker) | 빌드한 작업자를 `PEAKET_ADMIN_PORT`로 띄워 `/ready` 200 뒤 `/metrics`에 두 토픽 네 파티션의 밀림이 있고 다 읽은 뒤 모두 0이다. ClickHouse 비밀번호를 틀리게 준 동안 사건을 더 보내면 그 파티션 값이 커진다 |
| `F0410P ③` | `tools/ci/alert-check.test.mjs`(고침) | 규칙 파일 21·묶음 41·경보 142·규칙 시험 파일 15(정확한 수) |

`F112M ⑤`(한 파티션 기준. 값은 이 계획에서 같은 식을 손으로 흉내 내 확인했고, 시험 담당이 promtool로 다시 본다):

| 입력 | 기대 |
| --- | --- |
| 5분부터 쉬지 않고 늘어남 | 15분 00초 대기(pending), 15분 30초 발생 |
| 5분부터 6분 늘고 그 값에 머묾 | 40분까지 발생 없음 |
| 처음부터 500에 머묾(옛 식은 울린다) | 발생 없음 |
| 5,000에서 계속 줄어듦 | 발생 없음 |
| 4분 늘고 4분 줄기를 되풀이, 1분 톱니 | 발생 없음 |
| 파티션마다 6분 늘고 4분에 비워지기를 되풀이하고, 파티션 1은 0보다 5분 늦음(`max(deriv(…))`로 합치면 울린다) | 발생 없음 |
| 파티션 0은 늘고 1은 줄어듦 | `topic`·`partition="0"` 하나만 발생 |
| 늘어나는 중에 맡은 파드가 a에서 b로 바뀜 | 끊기지 않고 발생 |
| 2분에 한 건씩 늘어남 | 발생 |
| 다른 작업자(`worker="ops-rt"`)만 늘어남 | 발생 없음 |

`F112M ⑥`(2026-12-14 고침, 원하는 복제 수 2. 따로 적지 않으면 준비된 파드 2, 묶음 8개):

| 입력 | 기대 |
| --- | --- |
| 이 작업자의 `up` 계열이 없음(`up{app="ops-svc"}` 1은 있음) | 9분 30초 대기, 10분 발생 |
| `up`이 둘 다 0 | 10분 발생 |
| `up`이 하나는 1, 하나는 0 | 10분 발생 |
| `up`이 둘 다 1, 준비된 파드 0(Kafka 구독을 마치지 못함) | 10분 발생 |
| `up`이 둘 다 1, 준비된 파드 2, **밀림 계열 없음**(첫 레코드 전의 건강한 작업자) | 20분까지 대기·발생 모두 없음 |
| 이 작업자의 Deployment 계열이 없음(배포 전, `ops-svc`만 있음) | 없음 |
| 원하는 복제 0, `up`·준비된 파드 0 | 없음 |
| 10분에 두 파드의 `up`이 사라지고(stale) 25분에 다시 1 | 9분 30초까지 없음, 19분 30초 대기, 20분 발생, 25분 30초 꺼짐 |

### 틀린 구현(시험이 잡아야 하는 것)

1. `registry`를 넘기지 않는다(①·⑦). 2. 전역 기본 레지스트리의 지표를 낸다(②). 3. `/livez`가 없다(②). 4. 구독 전에 준비를 켠다(②). 5. PodMonitor가 이름을 `ops-svc`로 고른다(③). 6. 파티션별 기울기를 `max`로 합쳐 본다(⑤의 번갈아 늘어남). 7. `delta(…[10m]) > 0`으로 처음과 끝만 본다(⑤의 6분 늘고 머묾). 8. `absent()`만 쓴다(⑥ 배포 전). 9. 밀림 계열이 있는지로 '지표 없음'을 판단한다(⑥ 첫 레코드 전의 건강한 작업자). 10. `or vector(0)`을 빠뜨려 긁는 대상이 하나도 없을 때 울리지 않는다(⑥ 첫 줄).

처음에 9로 적었던 '`unless`에서 `on()`을 빠뜨리면 늘 울린다'는 사실이 아니었다. `max(…)`와 `count(…)`는 둘 다 라벨이 없어 `on()`이 있으나 없으나 결과가 같다. 그 식은 이제 쓰지 않는다.

- 기준 트리에서 실패해야 할 것: ①~④·⑥은 파일이나 식이 없어, ⑤는 옛 식이 머묾·줄어듦에서 울려, `F0410P ③`은 숫자가 달라 실패한다.
- `F112M ⑤·⑥`은 promtool(`PEAKET_PROMTOOL`이나 Docker 이미지)이, ⑦은 Docker가 필요하다. 못 돌리면 통과로 적지 않는다.

## 구현 뒤 확인

`pnpm --filter @peaket/ops-svc test`와 타입 검사, `node --test tools/ci/bot-review-alert.test.mjs tools/ci/alert-check.test.mjs`, `node --test "deploy/platform/observability/test/*.test.mjs" "deploy/workloads/test/*.test.mjs"`, `node tools/ci/alert-check.mjs`, `node tools/ci/release-scope.mjs --check`, `pnpm lint`, 문서 점검. Docker 자리를 얻으면 ⑦과 promtool.

## 되돌리기

- 배포된 것이 없어 이 묶음의 커밋을 되돌리면 끝이다. 저장 자료·계약·마이그레이션은 바뀌지 않는다.
- 배포한 뒤 경보만 시끄러우면 `bot-review.yaml`만 되돌린다. 작업자의 관리 HTTP는 적재 길과 따로라 그대로 두어도 된다.

## 남은 위험

- **실제로 긁히는지는 아직 증명하지 못한다.** PodMonitor 적용은 INF-020, 작업자 배포·MSK 권한·비밀은 T4다. 그때까지 두 경보는 잠복한다.
- 작업자 넷의 관리 HTTP에 `/livez`가 없어, 공용 차트로 띄우면 생존 프로브가 404로 되풀이 실패한다. 이 묶음 밖이므로 정리 목록에 올린다.
- 늘어남 경보는 `rt-pulse`가 돈다는 조건에 기댄다(정본 §5). `rt-pulse`는 코드(`services/rt-pulse`)만 있고 배포 단위가 없다. 작업자보다 먼저 띄우는 일을 정리 목록에 적었다.
- 준비된 뒤에 Kafka와 끊기면 `/ready`는 200 그대로이고 밀림은 마지막 값에 머물 수 있어, 두 경보 모두 놓칠 수 있다.
- 밀린 채 머물면 이 경보는 울리지 않는다. 정본이 늘어남만 보기 때문이다. 삽입 재시도 5분·재시작 3회 신호의 규칙은 아직 이 작업자에 없다.
- `ops-svc-secrets`를 통째로 받으므로 작업자가 쓰지 않는 ops DB 주소도 환경에 든다. 배포 전에(T4) 전용 Secret으로 나눌지 정한다.

## 실패 확인

**시험**(`F112M`): ① 2개·② 3개 `bot-sample-worker.test.ts`, ③ 3개 `scrape-stream-workers.test.mjs`, ④ 2개 `bot-review-alert.test.mjs`, ⑤ 묶음 11개·⑥ 묶음 8개 `bot-review.test.yaml`, ⑦ 2개 `bot-sample-e2e.int.test.ts`, `F0410P ③`의 수 둘(경보 142·시험 파일 15). ⑤에는 계획의 표에 '오르내리면서 늘어남' 한 줄을, ⑦에는 Kafka에 붙지 못한 작업자의 `/ready` 503을 더했다.

**기준 트리**(`d91362bd5`, 시험만 더함)

| 명령 | 결과 | 까닭 |
| --- | --- | --- |
| `node --test tools/ci/bot-review-alert.test.mjs tools/ci/alert-check.test.mjs` | 15개 가운데 3 실패 | 옛 식·경보 하나, 작업자 파일과 배포 값이 없음, 수가 141·14 |
| `… scrape-stream-workers.test.mjs` | 3개 모두 실패 | PodMonitor와 배포 값이 없다 |
| `… bot-review.test.mjs`(promtool, 고정 이미지) | ⑤ 11묶음 가운데 9, ⑥ 실패 | 옛 식은 머묾·줄어듦·번갈아 늘어남에서 울리고 파티션 라벨이 없다. ⑥(새 식의 여덟 묶음)은 경보가 없어 울려야 할 다섯 묶음이 실패한다 |
| `test/bot-sample-worker.test.ts` | 읽지 못함 | `@prometheus-io/client` 의존성과 새 파일이 없다. 실행되지 않으므로 실패로 세지 않고 아래 틀린 구현에서 실패를 봤다 |
| `test-int/bot-sample-e2e.int.test.ts`(실제 Kafka·ClickHouse·PostgreSQL) | 7개 가운데 ⑦ 둘 실패, 앞의 다섯 통과 | 관리 포트에 아무도 듣지 않는다(`ECONNREFUSED`) |

**올바른 임시 구현**(지웠다): 위 시험이 모두 통과했다. 통합 시험 전체 7/7(약 5분), ops-svc 단위 시험 2,186개 통과, ops-svc 자기 파일의 타입 오류 0, 린트 통과, `alert-check`·`release-scope --check`·`deploy/workloads/test` 65개 통과. 잠금 파일은 ops-svc 줄 셋만 늘었다.

**타입 검사**: 기준 트리에서 ops-svc 자기 파일의 오류는 새 단위 시험의 둘뿐이고 모두 구현(의존성·새 파일)이 없어서다. 통합 시험이 가져오는 다른 서비스 원본의 오류는 그 서비스들의 의존성을 이 작업 폴더에 깔지 않아서 난 것이라 세지 않았다.

**경계 값 확인**: 계획의 표는 promtool로 모두 맞았다(15분 00초 대기·15분 30초 발생, 9분 30초 대기·10분 발생, 나머지 발생 여부). 시험을 맞추려고 바꾼 값은 없다.

**'지표 없음'을 긁힌 파드·준비된 파드로 바꾼 뒤(2026-12-14, 계획 커밋 `dd8df827b`)**: 새 식의 임시 규칙에서 ⑤ 11묶음과 ⑥ 8묶음이 promtool로 모두 통과했다. 첫 레코드 전의 건강한 작업자는 20분까지 대기에도 들지 않는다. 계획의 표는 모두 맞았고 시험을 맞추려고 바꾼 값은 없다. `node --test tools/ci/bot-review-alert.test.mjs tools/ci/alert-check.test.mjs`는 기준 트리에서 15개 가운데 3 실패, 임시 규칙에서 15 통과, `alert-check`는 경보 142로 통과했다. 임시 규칙은 지웠다.

**틀린 구현**: 규칙 22개 가운데 21개(promtool)를 잡았다. 계획의 9(밀림 계열 유무로 판단)는 ⑥ '첫 레코드 전의 건강한 작업자'가, 10(`up`의 `or vector(0)` 빠짐)은 ⑥ '긁는 대상이 하나도 없으면'이 잡는다. 그 밖에 둘 중 하나만 봄, 0개일 때만 봄, `absent()`만 씀, 값 대신 계열 수, 이름 거르개 없음도 넣어 봤다. 배포·긁기·규칙 글자 16개, 작업자 조립 12개, 통합 2개(구독 전에 준비를 켬, `registry`를 안 넘김)도 잡았고, 새 식의 글자 변이 3개는 ④가 잡는다. promtool이 놓친 하나는 준비된 파드 쪽의 `or vector(0)`을 빼는 것이다. kube-state-metrics는 복제 수와 준비된 수를 함께 내므로 그 계열만 없는 때가 드물어 묶음을 더하지 않았고, 식의 글자를 보는 ④가 잡는다.

아래 '계획 확인 필요' 둘은 옛 식을 두고 적은 것이고, 답은 다음 절에 있다.

- **계획 확인 필요 1**: 틀린 구현 9('`on()`을 빠뜨리면 늘 울린다')는 사실이 아니다. `max(…)`와 `count(…)`는 둘 다 라벨이 없어 `on()`이 있으나 없으나 결과가 같고 ⑥ 전체가 통과한다. ④가 식의 글자로만 잡는다. 식은 그대로 두어도 된다.
- **계획 확인 필요 2(건강한 작업자에게 거짓으로 울릴 수 있음)**: 플랫폼의 밀림 지표는 그 파티션에서 **첫 레코드를 받은 뒤에야** 생긴다(`packages/platform/src/stream-worker.ts`의 `slotOf`·`setLag`). 실제로 띄워 보니 `/ready` 200 뒤 20초가 지나도 계열이 0개였다. 그래서 다시 시작한 작업자에 10분 동안 새 사건이 없으면 `bot_sample_ingest_metrics_missing`이 울린다. 정본(docs/streaming.md §3의 2)대로 `rt-pulse`가 파티션마다 1초에 하나씩 심장 박동을 넣으면 곧 생기지만, `rt-pulse`의 배포 단위는 아직 저장소에 없다(`deploy/workloads/`). 작업자보다 `rt-pulse`를 먼저 배포한다는 조건을 T4 목록에 적거나, 배정받을 때 0을 내도록 플랫폼을 고치는 일을 따로 정해야 한다. ⑥은 정본대로 '계열이 없으면 울림'을 고정했다.

**한계에 대한 의견**: 정본의 뜻('10분 동안 계속 늘어남')과 맞다.

- 밀린 채 머묾: 들어오는 만큼만 처리하는 상태라 늦을 뿐 잃지 않고, 정본이 늘어남만 SEV3로 정했다. 멈춘 작업자는 `rt-pulse`가 도는 한 이 모양이 되지 않는다. 이 작업자가 읽는 두 토픽(`telemetry.trust-verdicts`·`telemetry.queue`)의 모든 파티션에 1초에 하나씩 들어와 밀림이 분당 60건씩 늘기 때문이다.
- 사건이 2분에 한 건보다 드문 때: 같은 까닭으로 운영에서는 생기지 않는다. `rt-pulse`가 함께 멈추면 신선도 경보가 본다(docs/streaming.md §1).
- 그래서 두 한계는 모두 '`rt-pulse`가 돈다'에 기댄다. observability §5의 '지표 없음이 함께 본다'보다 이 조건을 적는 편이 정확하다(정본 고침은 계획 담당 몫).
- 쓰기가 막혔는데 새 레코드가 없으면 밀림은 0이다(밀림은 '다음에 읽을 오프셋'까지라 받아 놓고 쓰지 못한 묶음을 세지 않는다). 이것은 삽입 재시도 5분 신호의 몫이고, 그 규칙은 아직 이 작업자에 없다('남은 위험' 그대로).

**시험 리뷰 RV-01 반영(2026-12-14)**: `F112M ⑦`의 첫 시험이 이 PC의 바깥쪽 IPv4 주소로도 `/livez`를 부른다. 시험 이름 끝에 '관리 포트는 바깥쪽 주소로도 닿는다'를 더했다.

- **주소를 고르는 법**: 어댑터 하나를 고르지 않고, `os.networkInterfaces()`에서 안쪽(`internal`)과 스스로 붙인 주소(169.254)를 뺀 IPv4 **전부**를 불러 **하나라도** 200이면 된다. VPN·WSL 가상 어댑터는 켜지고 꺼지며 이름도 PC마다 달라서, 하나를 고르면 흔들린다. 하나만 닿아도 되는 까닭은 `localhost`에만 붙은 서버는 어느 바깥 주소로도 답하지 않기 때문이다. 주소가 하나도 없으면 건너뛰지 않고 실패한다.
- **결과**(실제 Kafka·ClickHouse·PostgreSQL, 이더넷과 WSL 주소 둘): 계획대로의 임시 구현에서 ⑦ 둘 다 통과했다. 틀린 구현 `listen({ port })`와 `listen({ host: '127.0.0.1', port })`는 첫 시험이 실패했다. 기준 트리도 실패한다(관리 포트에 아무도 듣지 않는다). 임시 구현은 지웠다.
- **RV-02는 구현 담당 몫으로 둔다.** 종료 차례는 Kafka 네이티브 모듈을 싣는 `bot-sample-ingest.ts`의 `main` 안에 있고 계획에 따로 뗀 함수가 없어, 단위 시험으로 값싸게 볼 수 없다. 구현 담당이 준비 끄기 → `run.stop()` → HTTP 닫기 차례를 지킨다.

## 계획 확인 필요에 대한 답(2026-12-14, 계획 담당)

1. 틀린 구현 9는 설명이 틀렸다. 위 '틀린 구현'에서 고쳤다.
2. 건강한 작업자에게 울리는 문제는 맞다. 판단 근거를 `up`과 준비된 파드 수로 바꿨다(위 '경보'). 정본 §5와 bot-defense §15도 고쳤다.
3. 한계가 `rt-pulse`에 기댄다는 의견을 받아 정본 §5에 적고, 배포 단위가 없다는 사실은 `docs/lanes/lane6-cleanup.md`에 적었다.

시험 담당이 ④·⑥을 고치고 새 식으로 다시 확인했다(위 '실패 확인').

**시험 담당이 고칠 것**

| 파일 | 고칠 것 |
| --- | --- |
| `tools/ci/bot-review-alert.test.mjs` | `BOT080-T1 ① F112M ④`의 둘째 식을 위 '경보'의 식으로(한 줄로 편 글자), 시험 이름의 '10분 지표 없음'은 '10분 긁히지 않거나 준비되지 않음'으로. `F112M ④ 규칙이 읽는 …`에 `app` 값 = 배포 값 `name`, 둘째 식에 `stream_consumer_lag_records`가 없음을 더한다. 머리 주석의 '밀림 지표가 10분 없음'도 고친다 |
| `deploy/platform/observability/test/bot-review.test.yaml` | `F112M ⑥` 묶음 다섯을 위 표의 여덟으로. 옛 '밀림이 0이어도 지표가 있으면'은 '첫 레코드 전의 건강한 작업자'로 바뀐다 |
| `deploy/platform/observability/test/bot-review.test.mjs` | `F112M ⑥` 이름을 '작업자가 복제 수만큼 긁히지 않거나 준비되지 않은 채 10분이면 울리고, 밀림 지표가 없는 것만으로는 울리지 않는다'로, 묶음 수 5 → 8 |

`F112M ①·②·③·⑤·⑦`과 `F0410P ③`(경보 142·시험 파일 15)은 그대로다. `up{app=…}`이 기대는 `app` 이름표 옮기기는 `F112M ③`이 이미 본다.

## 시험 이의

없다.

## 시험 결과

2026-12-14 18:41~19:16, 시험 고정 커밋 `35a9f3303` 위에서 구현했다. 시험은 바꾸지 않았다.

| 명령 | 결과 |
| --- | --- |
| `pnpm --filter @peaket/ops-svc test`(전체, ①·② 포함) | 파일 269개, 2,186개 모두 통과 |
| `… test:integration test-int/bot-sample-e2e.int.test.ts`(⑦, 실제 Kafka·ClickHouse·PostgreSQL) | 7개 모두 통과(약 5분 44초) |
| `node --test "deploy/platform/observability/test/*.test.mjs"`(③, promtool로 ⑤·⑥) | 91개 모두 통과 |
| `node --test tools/ci/bot-review-alert.test.mjs tools/ci/alert-check.test.mjs tools/ci/alert-rules.test.mjs`(④, `F0410P ③`) | 36개 모두 통과 |
| `node --test "deploy/workloads/test/*.test.mjs"` | 65개 모두 통과 |
| `node tools/ci/alert-check.mjs` | 규칙 파일 21·묶음 41·경보 142·규칙 시험 파일 15 통과 |
| `node tools/ci/release-scope.mjs --check` | 통과 |
| `pnpm exec turbo run typecheck build --filter=@peaket/ops-svc`, `pnpm lint` | 통과 |
| `node tools/ci/ledger.mjs --batch F-11-2 --require` | 통과 |
| `python tools/doc-check/check_all.py` | 오류 0 |

- **단위 시험 첫 실행은 실패했다**: 같은 PC에서 여러 작업이 함께 돌아 준비 훅 열셋이 10초를 넘겼고, `packages/api-client`의 의존 패키지가 이 작업 폴더에 깔려 있지 않았다. 깔고 `--maxWorkers=3`으로 다시 돌려 위 결과를 얻었다. 코드와 시험은 그 사이에 바꾸지 않았다.
- **RV-02(종료 차례)**: 준비 끄기 → `run.stop()` → HTTP 닫기다. `run.stop()`이 실패해도 HTTP는 닫는다. 실제 Kafka에 붙은 작업자에서 프로세스 안에 `SIGTERM` 사건을 일으켜(윈도에는 그 신호가 없다) 0.5초 안에 종료 코드 0으로 스스로 끝나는 것을 봤다. 짧은 종료 동안 `/ready`가 503인 것은 잡지 못했다. 그 값은 ②가 본다. 리눅스 컨테이너의 실제 신호로는 보지 않았다.
- **잠금 파일**: ops-svc의 `@prometheus-io/client` 세 줄만 늘었다.
- 손댈 파일 목록에 없던 것 하나: `deploy/platform/observability/README.md`의 파일 표에 새 PodMonitor 한 줄을 더했다.

## 리뷰

### 시험 리뷰

시험 커밋 `fac120054`·`8cf3e0a41`을 정본(observability §5, bot-defense §15)·차트·플랫폼 실행기·지금 작업자 코드와 견줘 읽고 판정했다(2026-12-14). 시험은 돌리지 않았다. 지적은 중간 1건, 낮음 1건이다.

**지적**

- **RV-01 (중간) 관리 HTTP가 파드 안에서만 들리는 구현이 모든 시험을 통과한다.**
  - 자리: `services/ops-svc/test-int/bot-sample-e2e.int.test.ts`의 `launchIngest`(`http://127.0.0.1:${port}`로만 부른다). ①·②는 포트를 열지 않고, ③은 차트와 PodMonitor의 글만 본다.
  - 까닭: Fastify의 `listen({ port })`는 주소를 주지 않으면 `localhost`에만 붙는다. 프로브(kubelet)와 Prometheus는 파드 IP로 부르므로 둘 다 닿지 못한다. 이름표·포트·네트워크 정책이 모두 맞아도 긁기가 이어지지 않고, 시작 프로브가 실패해 파드가 되풀이해 다시 뜬다. 목표 2('같은 이름표와 포트로 이어진다')가 깨진 것을 배포하기 전에는 알 수 없다.
  - 통과하는 틀린 구현: `bot-sample-ingest.ts`에서 `await app.listen({ port: c.port })`. 다른 작업자는 `host: '0.0.0.0'`을 준다(`services/inv-ingest/src/main.ts`).
  - 고치는 법: ⑦의 첫 시험('Kafka에 붙기 전')에서 이 PC의 바깥쪽 IPv4 주소(`os.networkInterfaces()`에서 `internal`이 아닌 것)로도 `/livez`를 불러 200인지 본다. 그런 주소가 없으면 건너뛰지 말고 실패하게 한다.
- **RV-02 (낮음) 종료할 때 HTTP를 닫지 않거나 준비를 끄지 않아도 통과한다.**
  - 자리: 같은 파일. ⑦은 작업자를 강제로 끝내기만(`SIGKILL`) 한다. ②의 '종료 중 503'은 시험이 준비 값을 직접 바꾼 것이다.
  - 통과하는 틀린 구현: `onSigterm`에서 `run.stop()`만 부른다. 열린 HTTP 서버가 프로세스를 붙잡아, 배포 때마다 파드가 종료 유예 시간을 다 쓴 뒤 강제로 끝난다. 커밋은 `run.stop()`이 마쳤으므로 자료는 잃지 않는다.
  - 고치는 법: 구현 담당이 차례(준비 끄기 → `run.stop()` → HTTP 닫기)를 지킨다. 시험을 고칠 때 할 수 있으면 리눅스에서 `SIGTERM` 뒤 스스로 끝나는지(종료 코드 0)를 더한다. 윈도는 `SIGTERM`이 강제 종료라 볼 수 없다. 고정하는 데 걸리지 않는다.

**문제없다고 확인한 것**

- `Registry` 없이 뜨는 구현: ①이 받은 객체 그대로인지, ⑦이 실제 실행 파일의 `/metrics`에 네 파티션 값이 나오는지 본다.
- `/ready`·`/metrics`의 거짓 답: 구독 전 503, 전역 저장소의 지표가 섞이지 않음, 막힌 파티션만 3 → 7로 커지고 나머지는 0인 것을 본다.
- 긁기·정책: 차트를 실제로 렌더해 이름표·포트 이름·`app` 옮기기·들어옴 규칙을 잇고, 다른 긁기가 같은 파드를 고르지 않는지 본다.
- 늘어남 경보: 한 번 늘고 머묾, 톱니, 파티션이 번갈아 늘어남, 줄어듦에서 울리지 않는다. 파드가 바뀌어도 이어진다. 다시 시작한 뒤 밀린 것이 한꺼번에 보이는 것은 '늘고 머묾'·'줄어듦'과 같은 모양이라 10분에 닿지 않는다.
- '지표 없음': 배포 전과 복제 0에서 울리지 않고, 첫 레코드 전의 건강한 작업자에게도 울리지 않는다. 배포 중에는 옛 파드와 새 파드를 함께 세고 10분을 기다린다.
- 준비된 파드 쪽 `or vector(0)`을 promtool이 가르지 못하는 것: 받아들인다. kube-state-metrics가 두 계열을 함께 내고, ④가 글자를 고정한다.
- 실제 작업자 시험의 흔들림: 고정 대기가 없고, 빈 포트를 골라 쓰고, 세션 만료(45초)보다 긴 100초를 기다린다. 쓰기가 막힌 파티션은 플랫폼이 가져오기를 멈추므로 3과 7은 정해진 값이다.
- 약해진 기존 시험은 없다. 옛 식의 단언은 정본이 바뀐 뒤의 식으로 바뀌었고, 이름 겹침·자격 증명 검사는 남아 있다.

판정: 중간 1건(RV-01)으로 **고침 필요**. 시험은 아직 고정하지 않는다. 시험 담당이 고치면 고친 곳만 다시 본다.

**다시 본 결과(2026-12-14, 시험 커밋 `aa5f8ed75`, 고친 곳만 읽음)**

- **RV-01 닫힘.** ⑦의 첫 시험이 이 PC의 바깥쪽 IPv4 주소를 모두 불러 하나라도 200인지 본다. `listen({ port })`나 `127.0.0.1`에만 붙은 구현은 어느 바깥쪽 주소로도 답하지 못해 실패한다. 주소가 없으면 건너뛰지 않고 실패한다. `127.0.0.1`로 부르는 확인도 그대로라, 바깥쪽 주소 하나에만 붙은 구현도 실패한다.
- 하나만 닿아도 되게 한 것은 받아들인다. 모두 닿기를 요구하면 가상 어댑터에 흔들리고, 놓치는 틀린 구현은 없다. 고정 대기는 없고 호출마다 시한이 5초다.
- RV-02(낮음)는 구현 담당 몫으로 둔다.

판정: 높음·중간이 없다. **시험을 고정한다.**

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | f11-2-bot-sample-metrics-plan | claude-opus-5-5 | 2026-12-14T14:33+09:00 | 2026-12-14T14:42+09:00 |
| test | f11-2-bot-sample-metrics-test | claude-opus-5-5 | 2026-12-14T15:20+09:00 | 2026-12-14T16:12+09:00 |
| plan | f11-2-bot-sample-metrics-plan | claude-opus-5-5 | 2026-12-14T16:14+09:00 | 2026-12-14T16:24+09:00 |
| test | f11-2-bot-sample-metrics-test | claude-opus-5-5 | 2026-12-14T16:25+09:00 | 2026-12-14T17:47+09:00 |
| review | f11-2-bot-sample-metrics-review | claude-opus-5-5 | 2026-12-14T17:54+09:00 | 2026-12-14T17:57+09:00 |
| test | f11-2-bot-sample-metrics-testfix | claude-opus-5-5 | 2026-12-14T18:01+09:00 | 2026-12-14T18:30+09:00 |
| review | f11-2-bot-sample-metrics-review | claude-opus-5-5 | 2026-12-14T18:38+09:00 | 2026-12-14T18:38+09:00 |
| impl | unknown-fields-impl | claude-opus-5-5 | 2026-12-14T18:41+09:00 | 2026-12-14T19:16+09:00 |
