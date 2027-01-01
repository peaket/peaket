# Alertmanager 설정 원천

경보를 받는 곳 여섯으로 나눠 보내는 설정이다. 정본은 [docs/observability.md](../../../../docs/observability.md) §5 '경보 보내는 길'·§5 심각도별 채널 표이고, 이 글은 파일과 비밀을 어떻게 두는지만 적는다. 실제 배포(Alertmanager, 비밀 파일, 받는 곳 주소)는 INF-020·INF-040이 맡는다(ADR-0331 결정 9).

## 파일

| 자리 | 무엇 | 검사 |
| --- | --- | --- |
| `alertmanager.yaml` | 받는 곳 여섯·경로·묶음 값·문구 틀 자리 | `tools/ci/alertmanager-config.test.mjs`(V-T53 ③), `packages/platform/test-int/alertmanager-routes.int.test.ts`(V-T53 ①⑤) |
| `templates/peaket.tmpl` | Slack 제목·본문(정한 라벨·주석만 싣는다) | `tools/ci/alertmanager-config.test.mjs`(V-T53 ⑤), 통합 시험 |
| `values.yaml`·`application.yaml` | 운영 무대 Helm 값과 Argo CD Application(차트 2.5.3) | `tools/ci/f01-10-t3.test.mjs` |
| `receivers-externalsecret.yaml` | 받는 곳 비밀 파일 아홉을 채우는 ExternalSecret(Secret `peaket-alertmanager-receivers`, ClusterSecretStore `peaket-secrets`, 경로만) | `tools/ci/inf020-evidence.test.mjs` |

## 받는 곳과 비밀

주소·토큰은 설정 파일에 적지 않는다. Alertmanager가 컨테이너 안 `/etc/alertmanager/secrets/` 아래 파일을 읽는다(`url_file`·`api_url_file`·`http_config.authorization.credentials_file`).

| 받는 곳 | 비밀 파일 |
| --- | --- |
| `irm-oncall` | `irm-oncall-url` |
| `slack-ops` | `slack-ops-url` |
| `github-issues` | `alert-issue-relay-url`·`alert-issue-relay-token` |
| `deadman` | `healthchecks-ping-url` |
| `evidence-collector` | `evidence-collector-url`·`evidence-collector-token` |
| `ops-svc` | `ops-svc-webhook-url`·`ops-svc-webhook-token` |

`alert-issue-relay-url`은 `services/alert-issue-relay`의 Alertmanager 웹훅 받는 경로를 가리키고, 토큰은 그 서비스의 `PEAKET_ALERT_RELAY_TOKEN`과 같다. `ops-svc-webhook-url`은 ops-svc 경보 웹훅 포트(8081)의 `/internal/v1/alertmanager/webhook`을 가리키고, 토큰은 ops-svc의 `PEAKET_ALERT_WEBHOOK_TOKEN`과 같다(ADR-0447 결정 1·3). `evidence-collector-url`은 증거 수집기의 `POST /internal/v1/alerts`를 가리키고, `evidence-collector-token`은 증거 수집기의 `PEAKET_EVIDENCE_WEBHOOK_TOKEN`과 같은 Secrets Manager 경로 `peaket/<환경>/evidence/webhook-token`을 읽는다. IRM·Slack·Healthchecks 계정과 GitHub 앱은 소유자 몫이다.

`receivers-externalsecret.yaml`은 이 Secret을 채우는 ExternalSecret이다. `data`는 위 아홉 파일과 1:1이고 `remoteRef.key` 경로만 둔다(값 없음): 나머지 여덟은 `peaket/<환경>/alertmanager/<파일>`, `evidence-collector-token`은 `peaket/<환경>/evidence/webhook-token`이다. `<환경>` 자리는 적용할 때 환경 이름(staging·prod·demo 등)으로 채운다. Alertmanager의 Application(`application.yaml`)은 Helm 차트 하나와 값 저장소만 읽으므로 이 손 매니페스트를 스스로 싣지 않는다. T4에서는 환경 이름을 채운 사본을 `kubectl apply -f`로 적용하거나 환경 오버레이(`deploy/envs/<환경>/`)에 넣는다. 값(실제 주소·토큰)은 저장소에 두지 않는다.

## 묶기·억제·승인 대기

- 경로마다 `group_by`를 둔다: SEV1·SEV2의 회차 경보는 `[event_id, journey, severity]`, 의존성 원인은 `[dependency, severity]`, 그 밖은 `[kind, severity]`. 경보 이름은 묶기 기준에 넣지 않는다(같은 회차·여정의 다른 경보를 한 알림으로 모은다).
- 온콜만 부르는 이름 경로 둘이 더 있다(ADR-0721): 오픈 중의 결제·입장 SEV2 `OnsaleSev2Page`, 풀리지 않은 입장 멈춤 `AdmissionPauseHeld`(10분마다 다시). 규칙은 `alerts/paging.yaml`이다.
- `inhibit_rules` 둘. 첫째: 예산 SEV1(`kind="slo"`, `event_id`·`journey`가 비어 있지 않음)이 같은 회차·여정의 SEV2를 누른다. 누르는 쪽의 `event_id`·`journey` 조건이 없으면 라벨 없는 SEV1이 라벨 없는 SEV2를 누르는 함정이 생긴다.
- `OpsApprovalPending`은 `Watchdog` 바로 뒤에서 IRM으로만 간다(2인 승인 대기 알림). `Watchdog`은 데드맨으로만 간다.
- 심각도 sev1·sev2·sev3 경보는 `ops-svc` 받는 곳으로도 간다(Watchdog 바로 뒤, 경보 하나씩, 이어 감). ops-svc 콘솔 경보 기록이 이 웹훅과 목록 동기화로 접힌 줄(`foldedUnder`)을 채운다. 억제된 경보는 어느 받는 곳에도 오지 않으므로 목록 API를 30초마다 읽는다.
- Slack 문구 틀은 `runbook_url`이 빈 경보에 '런북 없음'을 적고 알림은 그대로 보낸다.


## 시험에 쓰는 이미지

플랫폼 통합 시험(`packages/platform/test-int/alertmanager-routes.int.test.ts`·`alertmanager-deadman.int.test.ts`, V-T53 ①②⑤)이 아래 판을 Docker로 띄운다. 값의 원본은 도우미 `packages/platform/test-int/alertmanager.ts`의 `ALERTMANAGER_IMAGE`이고, 판을 올리면 그 상수와 이 줄을 함께 고친다.

- Alertmanager: `prom/alertmanager:v0.35.0@sha256:e638797febd034838eca8b98cdbd46f951e9bf7f178777aa8669167406a9946c`

## 바꾸는 법

1. `alertmanager.yaml`을 고친다. 받는 곳을 더하면 위 표와 `tools/ci/alertmanager-config.test.mjs`의 받는 곳·비밀 목록도 함께 고친다. 운영 무대 Helm 값 `values.yaml`의 `config`·`templates`도 같은 내용으로 고친다(문구 틀 자리만 `/etc/alertmanager/*.tmpl`, `node --test tools/ci/f01-10-t3.test.mjs`가 견준다, ADR-0403). 이미지 판을 올리면 `values.yaml`의 `image.tag`도 함께 고친다.
2. `node --test tools/ci/alertmanager-config.test.mjs`로 설정 키를 확인한다.
3. Docker 잠금을 잡고 `pnpm --filter @peaket/platform test:integration test-int/alertmanager-routes.int.test.ts test-int/alertmanager-deadman.int.test.ts`를 돌린다(실제 Alertmanager·Prometheus).
4. 배포는 INF-020·INF-040에 넘긴다. 비밀 파일 아홉과 문구 틀 싣기는 그쪽 몫이다.
