# 기능 계획: F-01-9-tempo (OPS-080 목표 안 남은 것 T3 — deprecated Tempo 차트 교체, 정적 검사까지)

- **무엇**: 묶음 `F-01-9-tempo`. F-01-9(계획 `docs/review/plans/F-01-9.md` 215·218줄의 'deprecated 표시')의 T3 꼬리 하나다. 검토 기록이고 규범이 아니다.
- **등급과 차례**: 행 F-01-9가 B라 `Batch-Grade`는 달지 않는다. 차례는 plan → test → review(시험 리뷰) → (반영) → 시험 고정 → impl(`docs/architecture.md` §8.6, 시험 먼저).
- **별도**: T1(Docker 통합 2개 다시 돌리기)은 감독이 verify 담당에게 따로 맡긴다. T2(kind 브라우저)·T4(운영 무대·실제 Helm 릴리스·Argo 동기화)는 이 묶음이 하지 않는다. 손대지 않는 곳: `services/ops-svc`·`core-svc`·`ticket-svc`·identity, `docs/api/proto/`, `apps/partner`.
- **ADR**: 새 ADR 없음. 정말 필요해지면(아래 열린 질문 1) 번호는 0435만 쓴다.

## 지금 값과 교체 근거

- 지금: `deploy/platform/observability/tempo/application.yaml`이 `repoURL https://grafana.github.io/helm-charts`·`chart tempo-distributed`·`targetRevision 1.61.3`을 쓴다. 값은 `tempo/values.yaml`(이미지 태그 3.1.1을 덮어쓰고, 차트가 3.1 `ingest` 부품을 못 그려 distributor가 Kafka를 받는 모양으로 우회)이고, 주석(application.yaml 3줄)이 "deprecated, T4에서 교체 여부 결정"이라 적는다.
- 근거(2026-12-05 확인, 공개 출처): `https://github.com/grafana/helm-charts/tree/main/charts/tempo-distributed` README 'Chart Migration' — "이 차트는 grafana-community/helm-charts로 옮겨지는 중이고, 2026-01-30 뒤 갱신·지원은 새 저장소에서 한다"(deprecated 표시와 같은 뜻).
- 대체: 저장소 `https://grafana-community.github.io/helm-charts`(`helm repo add grafana-community ...`), OCI 판 `oci://ghcr.io/grafana-community/helm-charts/<차트>`도 있다(`https://github.com/grafana-community/helm-charts` README). 차트 이름은 `tempo-distributed`로 보이나, 새 차트가 가진 **정확한 판 번호는 이번 조사로 확인하지 못했다**(index.yaml은 용량이 커서 일부만 읽혔다). 지어내지 않고 impl이 `helm search repo grafana-community/tempo-distributed --versions`(또는 `https://github.com/grafana-community/helm-charts/blob/main/charts/tempo-distributed/Chart.yaml`)로 확인해 적는다.
- 중요한 차이(`https://github.com/grafana-community/helm-charts/tree/main/charts/tempo-distributed` README): 새 차트는 Tempo 3.0 쓰기 경로(distributor → Kafka → block-builder·live-store, `ingest.kafka` 설정)를 그린다. 옛 `ingester` 부품이 없을 수 있고, 업그레이드 절에 '3.0.0: ingester 쓰기 경로 교체·MinIO 하위 차트 제거', '4.0.0: 파드 `runAsNonRoot`·seccomp RuntimeDefault'가 있다. 곧 repoURL·판만 바꾸는 일이 아니라 **값 키(ingester·traces.kafka·overrides 자리)가 바뀔 수 있다**. 1.61.3에서 옮기는 안내는 README에 없었다(`UPGRADE.md`는 읽지 못함).

## 범위와 바꿀 파일

1. `tempo/application.yaml`: `sources[0].repoURL`을 `https://grafana-community.github.io/helm-charts`로, `chart`·`targetRevision`을 확인한 새 판으로 고정. 머리 주석의 'deprecated…T4에서 결정'을 '2026-12 grafana-community로 이전한 차트를 쓴다'로 바꾼다.
2. `tempo/values.yaml`: 새 차트 스키마에 맞게 키를 옮긴다(ingester → live-store·block-builder, Kafka 수신을 차트가 그리는 `ingest` 쪽으로, 이미지 태그 덮어쓰기 주석 정리). 값의 뜻(Kafka 주제·S3 버킷·보존 336h·Mimir `raw` 원격 쓰기·processors·관측 풀 배치·priorityClass)은 `config.yaml` 정본 그대로다. 정본 `config.yaml`은 바꾸지 않는다.
3. `tools/ci/f01-9-t3.test.mjs`: Tempo 시험 단언 갱신(아래 시험). Loki·Grafana 단언은 건드리지 않는다.
4. 문서: `docs/review/plans/F-01-9.md` 215·218줄·`docs/runbooks/RB-09.md`의 Tempo 차트 판 언급이 있으면 새 값으로(impl이 grep, 정본 문서 `docs/observability.md`·ADR은 판을 적지 않으면 그대로). Grafana 차트(`grafana/grafana` 10.5.15)의 deprecated는 이 묶음 밖이다(열린 질문 3).

## 시험(node --test, `tools/ci/f01-9-t3.test.mjs`, 이름 규칙 `OPS-080 T3 …`에 세부 번호)

| 번호 | 이름(안) | 단언 |
|---|---|---|
| T3-⑥① | `OPS-080 T3 ⑥① Tempo Application은 grafana-community 저장소의 tempo-distributed 새 판을 고정한다` | `repoURL === 'https://grafana-community.github.io/helm-charts'`, `chart === 'tempo-distributed'`, `targetRevision`은 `X.Y.Z` 정확한 판(범위·latest 금지)이고 1.x가 아니다(옛 판 1.61.3 아님). 나머지 Application 공통 단언(project·destination·자동 동기화·values ref)은 기존 `application()` 헬퍼를 쓴다 |
| T3-⑥② | `OPS-080 T3 ⑥② 운영 Tempo 파일에 deprecated 저장소·옛 판이 남지 않는다` | `tempo/application.yaml`·`values.yaml` 문자열에 `grafana.github.io/helm-charts`·`1.61.3`·'deprecated' 안내문이 없다. Loki·Grafana Application은 옛 저장소를 그대로 쓰는 것을 허용(범위 밖) |
| T3-⑥③ | `OPS-080 T3 ⑥③ Tempo 값은 새 차트 스키마 키로 정본 config.yaml과 같다` | 기존 Tempo 단언(Kafka 주제·S3·보존 336h·remote_write·processors·compactor 1·priorityClass·관측 풀)을 새 키 자리로 다시 쓴다. 옛 `ingester`·옛 키가 남으면 실패. 새 차트 `values.yaml`을 정적으로 읽을 수 있으면(저장소에 차트 사본을 넣지 않으므로 불가) 키 존재 대조는 ⑥④로 미룬다 |
| T3-⑥④ | `OPS-080 T3 ⑥④ helm lint·template이 0이고 새 차트 스키마 검증을 지난다` | 수단은 아래. helm이 없으면 이 시험은 `skip`이 아니라 환경 변수 `PEAKET_HELM_BIN` 없을 때 건너뜀 표시 대신 **실패 대신 정적 ⑥①~③만 필수**로 하고, ⑥④는 impl이 한 번 돌려 '시험 결과'에 인용한다(시험 파일에 외부 내려받기를 넣지 않는다 — 시험은 다운로드 없이 파일만 읽는다는 T3 원칙) |

## 정적 검사 수단

- 로컬에 `helm`이 없다. 2026-12-02에는 `helm lint`/`helm template`을 내려받은 차트에 `values.yaml`로 돌렸다고만 적혀 있고(`F-01-9.md` 214~215줄) **어떤 helm 바이너리·이미지를 썼는지는 기록이 없다**.
- 안: 공식 이미지 `alpine/helm`(또는 helm 공식 릴리스 바이너리)로 `helm repo add grafana-community https://grafana-community.github.io/helm-charts` → `helm pull`/`helm lint`/`helm template -f deploy/platform/observability/tempo/values.yaml`. 새 이미지·바이너리 받기는 **감독 확인 필요**(열린 질문 2). Docker로 돌리면 먼저 `bash D:/ticketpass-locks/lock.sh take docker wave3-small-F-01-9-tempo`, 끝나면 drop. 이 plan 단계는 Docker를 쓰지 않았다.
- 시험(⑥①~③)은 helm 없이 파일만 읽는 정적 검사라 CI에서도 돈다.

## 완료 정의

- ⑥①~③이 새 값에서 통과, 기존 Loki·Grafana 시험(5개 중 나머지)도 그대로 통과(`node --test tools/ci/f01-9-t3.test.mjs`).
- helm lint/template 0을 한 번 돌려 판·명령·결과를 '시험 결과'에 적었거나, 못 돌린 까닭과 감독 결정을 적었다.
- `node tools/ci/ledger.mjs --batch F-01-9 --require` 빈칸 0(V-T50 ⑧⑨ 자동 시험 그대로), `python tools/doc-check/check_all.py` 통과.
- 문서·주석에 'deprecated 차트' 문장이 Tempo에 대해 남지 않는다.

## 실패 확인

시험을 쓴 뒤 구현 전 트리에서 ⑥①(저장소·판이 옛 값), ⑥②(옛 저장소·1.61.3·deprecated 문장 있음), ⑥③(옛 `ingester` 키가 있음)이 **각각 새 단언 때문에** 실패해야 한다. 기존 Loki·Grafana 시험은 통과해야 한다. 다른 이유(문법·파일 없음)로 실패하면 시험이 틀린 것이다.

**결과(test, 2026-12-05, 구현 전 트리 448685655 위)**: `node --test --test-reporter=tap tools/ci/f01-9-t3.test.mjs` → 7개 중 통과 4·실패 3.

- 실패 ⑥①: `application.yaml: 차트 저장소` — 실제 `https://grafana.github.io/helm-charts`, 기대 `https://grafana-community.github.io/helm-charts`.
- 실패 ⑥②: `application.yaml: 옛 저장소 주소가 남았다`.
- 실패 ⑥③: `옛 ingester 키가 남았다(새 차트는 live-store·block-builder)` — 실제 `{ replicas: 3, persistence: … }`.
- 통과: Loki 둘, Grafana, 보존(정본 표) — 넷 다 그대로.
- 옛 Tempo 시험(`Tempo Application은 차트 판을 고정하고 Kafka 큐·S3·보존 336시간을 싣는다`, 1.61.3·`ingester`·`traces.kafka`를 박음)은 ⑥①·⑥③으로 바꿔 지웠다. 공통 헬퍼 `application()`은 `repoURL` 인자(기본 옛 저장소)를 받게 했다. ⑥④는 D-2로 넣지 않았다.

**새 키 자리 근거**: `gh api …/charts/tempo-distributed/values.yaml?ref=tempo-distributed-4.4.0`(scratchpad에만 둠, Chart.yaml `appVersion 3.1.1`). 차트는 `ingest.kafka.address·topic`(기본 `tempo-traces`), `liveStore`·`blockBuilder`·`backendScheduler`·`backendWorker`, `streamOverHTTPEnabled`(기본 false)·`reportingEnabled`(기본 true), `backendScheduler.config.provider.compaction.compaction.block_retention`(기본 48h, worker가 물려받음), `metricsGenerator.config.storage.path`(기본 `/var/tempo/wal`)를 그리고 `tempo.structuredConfig`를 그 위에 덮는다. ⑥③은 'structuredConfig에 있으면 그 값, 없으면 차트 키'를 실제 값으로 보고 정본 `config.yaml`과 견주므로, impl은 어느 쪽에 적어도 되지만 차트 기본값(48h·`tempo-traces`·false·true·`/var/tempo/wal`)이 남으면 실패한다.

**리뷰가 볼 점**: ① 기존 보존 시험은 `tempo.structuredConfig.backend_worker.compaction.block_retention`을 그대로 읽으므로 impl은 그 자리를 남겨야 한다(⑥③의 scheduler 보존과 같은 값이면 겹쳐도 무해). ② Kafka 주소 환경 변수(`PEAKET_OBS_KAFKA_BROKERS`)를 distributor·blockBuilder·liveStore·metricsGenerator가 모두 받아야 한다고 단언했다(설정 파일 하나를 모든 부품이 펼치므로, `global.extraEnv` 하나로도 통과). ③ 새 부품의 복제 수는 정본에 값이 없어 단언하지 않았다(옛 `compactor 1`은 키가 없어졌는지만 본다).

## 감독에게(열린 질문)

1. 새 차트 판이 아직 미확인이다. 새 차트가 Tempo 3 쓰기 경로로 바뀌어 값 키가 크게 다르면(ingester 제거 등), 이 묶음이 값 재작성까지 포함해 크다. 판 선택(3.x냐 4.x냐)·지금 정본 `config.yaml`(distributor Kafka 수신) 유지가 가능한지 impl 전에 확인해야 한다. 정본(`docs/observability.md`)을 바꿔야 하면 ADR-0435를 쓴다.
2. 새 외부 받기(helm 바이너리 또는 `alpine/helm` 이미지, grafana-community 차트)를 허락하는가? 없으면 정적 시험 ⑥①~③까지만 하고 ⑥④는 미실행으로 남긴다.
3. `grafana/grafana` 10.5.15도 같은 이전 대상일 가능성이 높다(이 묶음은 Tempo만). 별도 묶음으로 할지.

## 감독 결정(2026-12-05)

- **D-1 판**: `grafana-community/helm-charts`의 `tempo-distributed` **4.4.0**(GitHub 릴리스 태그 `tempo-distributed-4.4.0`, 2026-12-04 게시, 감독이 `gh release list -R grafana-community/helm-charts`로 2026-12-05 확인). repoURL `https://grafana-community.github.io/helm-charts`. 위 '대체'의 '판 번호 미확인'은 이 결정으로 닫는다. 시험 ⑥①의 `targetRevision`은 `4.4.0`이다. 값 키는 test·impl이 `gh api "repos/grafana-community/helm-charts/contents/charts/tempo-distributed/values.yaml?ref=tempo-distributed-4.4.0" -H "Accept: application/vnd.github.raw"`(읽기만, 저장하지 않거나 scratchpad에만)로 그 판의 values.yaml을 읽어 맞춘다. 새 차트가 정본이 바라는 Tempo 3.1 Kafka 쓰기 경로를 그리면 정본은 바꾸지 않는다(그때 ADR 없음). 정본과 어긋나 정본을 바꿔야 하면 impl은 멈추고 감독에게 알린다(열린 질문 1의 답).
- **D-2 ⑥④ helm lint/template**: 로컬에 helm 바이너리·이미지가 없고 새 외부 받기는 이번 갈래에서 하지 않는다. **미실행**으로 남기고 소유자 몫으로 적는다. 정적 검사는 ⑥①~③(node --test)까지다. 완료 정의의 helm 항목은 '미실행 명시'로 갈음한다(열린 질문 2의 답).
- **D-3**: `grafana/grafana` 10.5.15 차트 이전은 이 묶음 범위 밖이다(감독이 소유자 결정 목록에 올림, 열린 질문 3의 답).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
|---|---|---|---|---|
| plan | claude-wave3-small-ops080-plan | claude-sonnet-5-5 | 2026-12-05T08:02:30+09:00 | 2026-12-05T08:06:58+09:00 |
| test | claude-wave3-small-ops080-test | claude-opus-5-5 | 2026-12-05T08:07:20+09:00 | 2026-12-05T08:14:48+09:00 |
| review | claude-wave3-small-ops080-review | claude-sonnet-5-5 | 2026-12-05T08:10:30+09:00 | 2026-12-05T08:15:20+09:00 |
| impl | claude-wave3-small-ops080-impl | claude-opus-5-5 | 2026-12-05T08:15:40+09:00 | 2026-12-05T08:19:31+09:00 |

## 리뷰

### 시험 리뷰

**판정: 고칠 것 있음**(높음 0, 중간 3, 낮음 3). 시험 ⑥①~③은 완료 정의의 정적 부분을 대체로 올바른 이유로 지킨다. 중간 셋(TR-01~03)을 시험 담당이 반영하면 시험 고정이다. `node --test tools/ci/f01-9-t3.test.mjs` 재실행: 7개 중 통과 4(Loki 둘·Grafana·보존)·실패 3(⑥①~③, 각자 새 단언 때문)으로 담당 기록과 같다. 새 키 자리는 `tempo-distributed-4.4.0` values.yaml과 `_pod.tpl`·`configmap-tempo.yaml`을 읽어 대조했다. `ingest.kafka.address·topic`, `liveStore`·`blockBuilder`·`backendScheduler.config.provider.compaction.compaction.block_retention`, `metricsGenerator.config.storage.path·remote_write`, `streamOverHTTPEnabled`, `reportingEnabled`, `overrides.defaults`는 모두 실제 자리와 맞고, 정본 `config.yaml`의 값(`tempo-ingest`·336h·`/var/tempo/generator/wal`·처리기 둘·`reporting_enabled false`)과 단언이 일치한다. 차트 기본값(`tempo-traces`·48h·`/var/tempo/wal`·false·true)이 남으면 실제로 실패한다.

- **TR-01 (중간) `defaults.*` 자리를 못 받아 올바른 구현이 실패할 수 있다.** 4.4.0 차트는 `defaults.nodeSelector`·`defaults.tolerations`·`defaults.extraEnv`·`defaults.extraArgs`·`defaults.priorityClassName`을 부품 공통값으로 읽는다(`_pod.tpl` 37·115·145·240·245줄, 부품 값 > defaults > global 순). ⑥③은 `values[part].nodeSelector/tolerations`와 `global.extraEnv + 부품 extraEnv`, `global.priorityClassName`, `global.extraArgs`만 본다. 구현이 `defaults`에 한 번만 적으면(깔끔한 길) 거짓 실패한다. 반대로 부품이나 `defaults`가 priorityClass를 덮어 `peaket-addon`이 아니게 돼도 못 잡는다. 어떻게: 부품별 '실제 값'을 `coalesce(부품, defaults, global)` 규칙(env는 `global+defaults+부품` 이음, args는 `global+defaults+부품`, priorityClass는 `부품 > defaults > global`)으로 계산하는 작은 헬퍼로 바꾼다.
- **TR-02 (중간) Kafka 주소를 `tempo.structuredConfig`에만 적어도 통과한다.** 차트는 `ingest:` 설정 블록을 `{{ with .Values.ingest.kafka.address }}`로만 그리고, `liveStore`·`blockBuilder` 주석도 'Requires ingest.kafka.address'다(`values.yaml` 1155·1254, `configmap-tempo.yaml` 2435줄). `effective()`가 structuredConfig 값을 우선하므로 차트 키가 비어도 단언이 통과한다. 어떻게: `ingest.kafka.address`는 차트 키 `values.ingest.kafka.address`를 직접 단언한다(topic은 지금 방식 유지).
- **TR-03 (중간) 복제 수와 파티션 수의 일치를 안 본다.** 차트 주석: `blockBuilder`·`liveStore` 복제 수는 `ingest.kafka.auto_create_topic_default_partitions`(기본 3)와 같아야 한다. 정본에 값이 없어 단언하지 않은 것은 이해하나, 구현이 어느 한쪽만 바꾸면 소비되지 않는 파티션이나 놀고 있는 복제가 생겨도 초록이다. 어떻게: 정본 값 대신 '관계'를 단언한다. 실제 파티션 수(structuredConfig 또는 차트 키, 기본 3)와 두 부품의 실제 `replicas`(기본 3)가 같다.
- **TR-04 (낮음) `deprecated` 전면 금지(⑥②)가 정당한 이력 주석도 막는다.** `/deprecated/i`는 '옛 차트는 deprecated여서 교체했다' 같은 이유 주석도 실패시킨다. 계획 완료 정의('deprecated 차트 문장이 남지 않는다')와는 맞으나 의도를 한 줄로 시험 메시지에 적거나, 막을 것을 '이 차트가 deprecated'라는 문장 꼴로 좁히면 구현이 덜 휘둘린다. 선택.
- **TR-05 (낮음) Kafka 환경 변수 단언 범위.** distributor·blockBuilder·liveStore·metricsGenerator만 본다. 같은 설정 파일을 expand-env로 펼치는 querier·queryFrontend·backendScheduler·backendWorker는 빈 주소로 펼쳐져도 문제가 없다는 근거가 시험에 없다. 작성자 의도(소비·생산 부품만)는 합리적이므로 이유를 주석 한 줄로 남긴다.
- **TR-06 (낮음) 문서 쪽 옛 판 언급은 시험이 지키지 않는다.** `docs/runbooks/RB-09.md` 23줄이 `grafana/tempo-distributed 1.61.3`을 적는다(계획 범위 4). ⑥②가 application·values 두 파일만 본다. 필요하면 RB-09와 `F-01-9.md`를 ⑥② 검사 대상에 넣거나, impl 점검 항목으로 남긴다.

**지운 옛 1.61.3 시험이 지키던 성질**: 잃은 것은 없다. 수신 OTLP 둘·S3 백엔드·버킷·리전·보존 336h·stream_over_http·원격 쓰기·처리기·priorityClass·expand-env·부품별 관측 풀이 모두 새 키로 옮겨졌고 usage_report·메트릭 생성기 경로·부품 toleration·부품 켬 여부가 더해졌다. 옛 `compactor.replicas 1`은 새 구조에 대응이 없다(TR-03). Application 공통 단언(project·destination·자동 동기화·values ref)은 `application()` 헬퍼로 그대로다.

**작성자 '리뷰가 볼 점' 셋**: ① 보존 이중 기재(worker 쪽 structuredConfig와 scheduler 쪽)는 차트가 worker 보존을 scheduler 값에서 만들므로(`configmap-tempo.yaml` 2247줄) 지금 단언(둘 다 336h, worker 미기재면 scheduler 값)이 맞고 허용한다. ② 환경 변수는 global·부품 양쪽 허용이 맞으나 `defaults.extraEnv`가 빠졌다(TR-01), 부품 범위는 TR-05. ③ 복제 수 미단언은 TR-03으로 관계 단언을 권한다.

#### 지적 반영

test 담당(claude-wave3-small-ops080-test)이 2026-12-05에 반영했다. 여섯 가지 모두 받았다. 고친 파일은 `tools/ci/f01-9-t3.test.mjs` 하나이고 구현(`deploy/…`)은 그대로다.

- **TR-01 받음**: `podOf(values, part)` 헬퍼를 만들었다. 4.4.0 `templates/_pod.tpl`(37·115·145·240·245줄)을 다시 읽고 그 규칙을 그대로 옮겼다.
  - nodeSelector·tolerations는 coalesce(부품, defaults)로 고른다.
  - priorityClassName은 coalesce(부품, defaults, global)로 고른다. 빈 맵·빈 목록은 건너뛴다.
  - extraEnv·extraArgs는 global + defaults + 부품을 잇는다.
  - 부품 여덟마다 이 헬퍼로 관측 풀·toleration·우선순위 `peaket-addon`·`-config.expand-env=true`·Kafka 환경 변수를 본다.
- **TR-02 받음**: `values.ingest.kafka.address`가 정본 값과 같은지 차트 키를 직접 단언한다. structuredConfig가 다른 값으로 덮지 않는지는 `effective()`로 따로 본다. topic은 지금 방식을 유지한다.
- **TR-03 받음**: 실제 파티션 수와 `blockBuilder`·`liveStore` 실제 복제 수가 같은지 관계를 단언한다.
  - 실제 파티션 수는 structuredConfig 또는 차트 키 `ingest.kafka.auto_create_topic_default_partitions`에서 읽고, 없으면 차트 기본 3이다.
  - 실제 복제 수는 `replicas`이고, 없으면 기본 3이다.
- **TR-04 받음(좁힘)**: `/deprecated/i` 전면 금지를 두 문장 꼴 금지로 바꿨다.
  - `(이|지금|현재) 차트 … deprecated`(지금 쓰는 차트가 deprecated라는 안내)
  - 'T4에서 교체 여부'(차트 교체를 T4로 미루는 문장)
  - 옛 저장소 주소·`1.61.3` 금지는 그대로다. 이력 주석('옛 grafana 차트는 deprecated여서 바꿨다')은 막지 않음을 확인했다.
- **TR-05 받음**: Kafka 환경 변수 단언에서 querier·queryFrontend·backendScheduler·backendWorker를 뺀 까닭을 주석으로 남겼다.
  - 조회는 live-store와 객체 저장소를, 압축·보존은 객체 저장소만 읽는다.
  - 차트 values.yaml은 Kafka 소비를 live-store·block-builder·metrics-generator(247줄)에만 적는다.
  - 그 부품들에서 주소가 빈 문자열로 펼쳐져도 문제가 없다는 것은 [가정]으로 표시했고, ⑥④와 T4에서 확인한다.
- **TR-06 받음(RB-09만)**: ⑥②에 `docs/runbooks/RB-09.md`의 `peaket-tempo` 줄 검사를 넣었다. 그 줄에 `1.61.3`이 없고 `grafana-community`·`4.4.0`이 있어야 한다. RB-09를 고치는 것은 impl 몫이다.
  - `F-01-9.md`는 넣지 않았다. 지난 묶음의 검토 기록이라 그때 판을 적은 것이 맞고, 지금 감독의 미커밋 변경도 있다. 그 215·218줄 갱신은 계획 범위 4대로 impl 점검 항목에 남긴다.

**다시 돌린 결과**:
- 구현 전 트리에서 `node --test --test-reporter=tap tools/ci/f01-9-t3.test.mjs`를 다시 돌렸다. 7개 중 통과 4(Loki 둘·Grafana·보존)·실패 3이고, 실패는 각각 새 단언 때문이다.
  - ⑥①: 차트 저장소
  - ⑥②: 옛 저장소 주소가 남음
  - ⑥③: 옛 ingester 키가 남음
- 맞는 구현이 통과하는지 scratchpad 사본에서 따로 확인했다. 저장소에는 넣지 않았다.
  - 사본은 새 저장소·4.4.0·RB-09 갱신에, 공통값을 `defaults`에 한 번만 적은 values를 넣었다.
  - 이 사본은 7개 모두 통과했다.
  - 같은 사본에서 셋을 하나씩 바꿔 보았다. liveStore 복제 수 2, 차트 키 주소 지움, querier 우선순위 덮어쓰기다. 각각 TR-03·TR-02·TR-01 단언에서 실패했다.

#### 다시 보기

**판정: 통과 — 시험 고정**(새 지적 없음). `git show 6e386b444`로 TR-01~06 반영을 다시 읽었고 `node --test tools/ci/f01-9-t3.test.mjs`를 돌렸다: 7개 중 통과 4(Loki 둘·Grafana·보존)·실패 3(⑥①~③, 구현 전 트리라 각자 새 단언 때문).

- TR-01 해결: `podOf`가 `_pod.tpl` 규칙(nodeSelector·tolerations는 부품 > defaults, priorityClass는 부품 > defaults > global, env·args는 global+defaults+부품 이음)과 일치한다. 부품 여덟 모두에 적용됐다.
- TR-02 해결: 차트 키 `ingest.kafka.address`를 직접 단언하고 structuredConfig 덮어쓰기도 따로 본다.
- TR-03 해결: 파티션 수(기본 3)와 `blockBuilder`·`liveStore` 복제 수(기본 3)의 관계를 단언한다.
- TR-04 해결: 이력 주석은 허용하고 '지금 차트가 deprecated'·'T4에서 교체 여부' 문장만 막는다. 현재 `application.yaml` 3줄이 정확히 이 문장이라 ⑥②가 계속 실패한다.
- TR-05 해결: 제외 부품의 근거를 주석으로 남겼다([가정]·T4 확인 표시 포함).
- TR-06 해결: ⑥②가 RB-09의 `peaket-tempo` 줄(1.61.3 없음, grafana-community·4.4.0 포함)을 본다.

## 시험 결과

impl(claude-wave3-small-ops080-impl, 2026-12-05). 시험 파일은 고치지 않았다(고정).

- **바꾼 것**: `tempo/application.yaml`(저장소 `https://grafana-community.github.io/helm-charts`, `tempo-distributed` 4.4.0, 머리 주석), `tempo/values.yaml`(4.4.0 키로 다시 씀), `docs/runbooks/RB-09.md` `peaket-tempo` 줄, `deploy/platform/observability/README.md` 표 줄. 정본 `tempo/config.yaml`·`docs/observability.md`는 그대로다(새 차트가 정본의 Tempo 3 Kafka 쓰기 경로를 그려 D-1의 '정본 바꿈'에 해당하지 않음).
- **값 자리**(`tempo-distributed-4.4.0` values.yaml·`_pod.tpl`을 읽어 맞춤, 사본은 scratchpad에만):
  - 배치·인자·환경 변수: `global.priorityClassName peaket-addon`·`global.extraArgs -config.expand-env=true`, `defaults.nodeSelector`·`defaults.tolerations`(관측 풀)·`defaults.extraEnv PEAKET_OBS_KAFKA_BROKERS`(모든 부품).
  - 쓰기 큐: `ingest.kafka.address ${PEAKET_OBS_KAFKA_BROKERS}`·`topic tempo-ingest`·파티션 3, `liveStore`·`blockBuilder` 복제 3. 옛 `kafka`·`traces.kafka`·`ingester`·`compactor` 키와 이미지 태그 덮어쓰기(차트 appVersion이 3.1.1)를 지웠다.
  - 보존 336h: `backendScheduler.config.provider.compaction.compaction.block_retention`과 `tempo.structuredConfig.backend_worker.compaction.block_retention` 둘 다.
  - `streamOverHTTPEnabled true`·`reportingEnabled false`, `metricsGenerator.config.storage.path /var/tempo/generator/wal`·`remote_write`(Mimir `raw`), `overrides.defaults` 처리기 둘, `metaMonitoring.serviceMonitor.enabled true`(옛 `serviceMonitor` 자리).
  - 판단으로 더한 것: `liveStore.persistence` 켬·20Gi(옛 ingester 크기, 다시 켤 때 Kafka 창 전체를 다시 읽지 않게).
- **시험**: `node --test tools/ci/f01-9-t3.test.mjs` → 7개 중 통과 7·실패 0.
- **같은 폴더를 읽는 다른 정적 검사**: `node --test` observability-config·observability-stores·observability-signals·gitops-check·platform-security·kyverno-policies·f0811-runbooks·alert-check·f01-10-t3·prom-rules `.test.mjs` → 118개 통과·실패 0. `--check`: observability-config·observability-stores·gitops-check·kyverno-policies 종료 0, `platform-security.mjs all` 종료 0.
- **문서 점검**: `python -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 14(이 묶음과 무관한 기존 경고).
- **⑥④ helm lint/template: 미실행**(D-2, helm 바이너리·이미지 없음, 새 받기 안 함). 소유자 몫으로 남긴다. 함께 볼 것: 시험 TR-05의 [가정](주소가 빈 문자열로 펼쳐지는 부품, 지금은 `defaults.extraEnv`로 모든 부품이 변수를 받아 해당 없음), memcached 파드 배치(차트 `memcached`는 `defaults`를 읽지 않을 수 있음, 옛 값도 다루지 않음), AppProject `peaket-platform`의 `sourceRepos`·대상 네임스페이스에 차트 저장소·`observability`가 없는 것(이 묶음 전부터, T4).
- **남긴 것**: `docs/BUILD_ORDER.md` F-01-9 줄의 '남은 것: … Tempo 차트 deprecated 교체(T4)'는 진행 기록이라 감독 몫으로 두었다. 지난 기록 `docs/review/plans/F-01-9.md` 215·218줄도 고치지 않았다(지시대로).
