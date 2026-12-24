# GAMEDAY-prep: 장애 훈련 33종과 복원 연습을 실제로 돌릴 준비 (2026-12-24)

- **무엇**: OPS-460·470·480·490과 MSR-060의 훈련(Game Day, 일부러 장애를 내고 경보와 복구를 확인하는 연습)을 이 PC에서 돌릴 수 있게 주입기·무대·관측·판정·되돌리기를 만든다. 훈련 자체는 돌리지 않는다. 시점 복원 연습만 예외다.
- **정본**: 기대 알림과 기대 대응은 `docs/observability.md` §12, 실행 방식과 증거 수준은 `docs/verification.md` §5.2·§5.3, 절차서는 `docs/runbooks/`다. 이 문서는 검토 기록이고 정본이 아니다.
- **앞선 도구**: `loadtest/runner/gameday.mjs`(33종), `gameday-local.mjs`(14종), `gameday-recovery.mjs`(6종과 복원 3종)는 사람이 적은 기록을 검사할 뿐 장애를 내지 않는다. 그대로 두고, 실제로 돌리는 도구를 따로 만든다.

## 1. 만든 것

| 파일 | 하는 일 |
| --- | --- |
| `loadtest/gameday-drill.mjs` | 명령: `list`·`check`·`run`·`restore`·`stage-up`·`stage-down` |
| `loadtest/runner/gameday-drills.mjs` | 돌릴 수 있는 훈련 17개(정본 시나리오 14종)의 장애·관측·판정 |
| `loadtest/runner/gameday-engine.mjs` | 한 훈련의 차례, 되돌리기 일지, 판정 |
| `loadtest/runner/gameday-kube.mjs` | 대상 확인, 장애 종류 11가지와 걸림 확인, 되돌리기, 표본 수집 |
| `loadtest/runner/gameday-stage.mjs` | v1 합본을 역할별 배포로 나누고 정본 경보 규칙을 싣는다 |
| `loadtest/gameday-pitr.mjs`, `runner/gameday-pitr.mjs` | PostgreSQL 컨테이너만으로 도는 시점 복원 연습(R-PITR, V-T32) |
| `PEAKET_LOCAL_KAFKA_NODES=3`(`tools/local/cluster.mjs up`·`v1`) | 브로커 셋, 복제 3·최소 동기 복제 2(G-10) |

한 훈련의 차례는 대상 확인 → 준비 확인 → 평소 30초 관측 → 주입 → 걸림 확인 → 장애 중 관측 → 되돌리기 → 복구 확인 → 20초 관측 → 판정이다.

- **판정**: 모든 것을 확인했을 때만 `통과`다. 주입이 걸렸는지 모름, 표본·부하 없음, 경보 규칙 없음, 복구 확인 없음, 정본의 일부만 봄은 `판정 못 함`이다. 확인했는데 틀리면 `미달`, 호스트 CPU 85% 이상이면 `무효`다. 오버셀·이중 결제·차례 전 입장은 `무효`보다 먼저 `미달`로 적는다.
- **되돌리기**: 바꾸기 전에 되돌리는 법을 일지(`.cache/peaket-tools/gameday-drill-<클러스터>.json`)에 적는다. 도구가 죽어도 `restore`로 되돌리고, 일지가 남아 있으면 새 훈련이 시작되지 않는다.
- **대상 확인**: 클러스터는 `peaket`과 `lane4-demo` 둘만 받는다. 접속 설정의 이름·주소·포트와 실행 중인 kind 노드의 꼬리표·포트가 같은 하나를 가리켜야 하고, 그 전에는 다른 명령을 보내지 않는다. 네임스페이스도 정해 둔 것만 받는다.
- **무대를 나눈 까닭**: 합본 파드의 이름표는 `bundle`이다. 정본의 번 레이트 규칙은 `up{app="purchase-svc"}` 같은 대상이 있을 때만 값을 내므로, 합본 무대에서는 장애가 나도 경보가 울리지 않는다.

## 2. 훈련마다 (33종)

'지금 결과의 상한'은 훈련이 모두 잘 됐을 때 받을 수 있는 가장 좋은 판정이다. 시간은 도구의 대기 시간과 부하 예열을 더한 어림값이고, 재지 않았다. 이미지는 2026-12-24에 `docker images`로 봤다.

### 2.1 돌릴 수 있는 것

| 시나리오 | 도구의 훈련 | 무대 | 주입과 걸림 확인 | 아직 못 보는 것 | 지금 결과의 상한 | 시간 | PC 부담 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G-01 대기열 Redis CPU | `G-01` | v1 나눔 | 같은 컨테이너에서 `valkey-benchmark`, Redis가 쓴 CPU가 75% 초과 | — | 통과 | 14분 | 중간 |
| G-02 좌석 Redis 장애 조치 | `G-02` | v1 나눔 | 복제본을 붙여 맞춘 뒤 주 노드 강제 종료·승격, 역할과 주소 확인 | 회차 목표 50% 감축(§4의 1) | 판정 못 함(부분) | 15분 | 중간 |
| G-05 결제 승인 지연 | `G-05` | v1 나눔 | 시뮬레이터 지연 6초, payment-svc가 잰 승인 시간 | 새 결제 완충, 결제사 전환 추천·2인 승인 | 판정 못 함(부분) | 16분 | 중간 |
| G-08 ops-svc 전면 종료 | `G-08` | 데모 | 파드 0개 | 경보 규칙 없음(§4의 2), 비상 런북 명령 전파 | 판정 못 함(부분) | 6분 | 작음 |
| G-09 입장 제어 리더 종료 | `G-09` | v1 나눔 | 리더 프로세스 SIGKILL, 컨테이너가 죽었는지 | 경보 규칙 없음(§4의 2) | 판정 못 함(부분) | 12분 | 중간 |
| G-10 브로커 1대 | `G-10` | v1 나눔·브로커 셋 | Strimzi 운영자를 멈춘 뒤 브로커 하나의 프로세스 정지(T 상태) | 경보 규칙이 CloudWatch 지표만 읽음 | 판정 못 함(부분) | 15분 | 큼(+4GiB) |
| G-11 관측 전체 정지 | `G-11` | v1 나눔 | Prometheus·Grafana 파드 0개 | 바깥 데드맨 호출(외부 계정) | 판정 못 함(부분) | 10분 | 작음 |
| G-14 purchase 전면 장애 | `G-14` | v1 나눔 | 파드 0개 | 전면 중단 경보(§4의 3), 관제 콘솔 | 판정 못 함(부분) | 12분 | 중간 |
| G-15 결제 5초 지연·차단기 | `G-15` | v1 나눔 | G-05와 같고 5초 | — | 통과 | 16분 | 중간 |
| G-16 게이트웨이 절반 종료 | `G-16` | 데모(gw-fan 둘) | 지운 파드의 UID가 없어짐 | 경보 규칙 없음, 503 덜어 내기, 노드 확장 | 판정 못 함(부분) | 6분 | 작음 |
| G-21 제어 입력 끊김 | `G-21` | v1 나눔 | purchase-svc 긁기 대상 0개 | 콘솔 경보, 명령 1·2, KEDA. Prometheus를 멈추는 쪽은 `G-11`이 함께 본다 | 판정 못 함(부분) | 13분 | 중간 |
| G-23 공유 의존성 장애 | `G-23-redis`·`G-23-db` | v1 나눔 | 좌석 Redis 프로세스 정지 / purchase DB 새 연결 거절과 있던 연결 끊기 | 명령마다 100ms 안 실패, 말없이 끊긴 연결 | 판정 못 함(부분) | 13분씩 | 중간 |
| G-24 느린 쿼리 | `G-24-lock` | v1 나눔 | `purchase_quota`의 표 잠금을 쥔 세션(행 잠금보다 넓다) | 힙 누수와 진단 증거 | 판정 못 함(부분) | 14분 | 중간 |
| G-29 세션 Redis | `G-29-failover`·`G-29-memory` | 데모 | G-02와 같음 / 메모리 90%와 `noeviction` | 메모리 경보 규칙 없음, 로그인·발송 부하 | 판정 못 함(부분) | 8분·6분 | 작음 |
| G-31 Kafka 전체 정지 5분 | `G-31` | v1 나눔 | Strimzi 운영자를 멈춘 뒤 모든 브로커의 프로세스 정지 300초 | 브로커 경보, 정지 중 명령 6 | 판정 못 함(부분) | 20분 | 중간 |

### 2.2 이 PC에서 할 수 있지만 준비가 남은 것

| 시나리오 | 남은 준비 | 까닭 |
| --- | --- | --- |
| G-03 CDN 상태 파일 오류 | 캐시 앞 오류 주입, 흉내 S3 사본, 화면 클라이언트 | 폴링 2배와 S3 우회는 브라우저 쪽 동작이라 k6만으로 볼 수 없다 |
| G-04 공연 상세 원본 오류 | 공연 상세를 캐시하는 nginx 무대 | 지금 nginx 캐시는 대기 상태 파일만 다룬다 |
| G-06 소켓 송신 큐 포화 | 느리게 읽는 소켓 수천 개를 여는 발생기 | 경보 규칙은 있다(`realtime-gw.yaml`) |
| G-07 스트림 작업자 밀림 | `ops-rt` 이미지 빌드와 배포 | ClickHouse 이미지는 있다. 경보 `rt_degraded`도 로컬 규칙에 있다 |
| G-12 자동·수동 명령 충돌, G-13 잘못된 명령 되돌리기 | 두 운영자의 로그인·승인·명령을 하는 무대 실행기 | 장애 주입이 아니라 명령 시나리오다. 데모 합본은 제어 gRPC를 열지 않는다 |
| G-25 조용한 실패 | Playwright 세션과 결제창 SDK 경로 차단 | 이 갈래는 브라우저를 띄우지 않는다 |
| G-27 KMS 정지 중 명령 | 흉내 KMS를 쓰는 ops-svc·identity-svc 설정과 명령 실행기 | 로컬 데모는 KMS 대신 설정값 키를 쓴다 |

### 2.3 이미지가 없어 못 하는 것

받을 것의 크기는 레지스트리에서 압축된 amd64 크기를 조회한 값이다. 내려받지 않았다.

| 시나리오 | 받을 것 |
| --- | --- |
| G-18 나쁜 배포와 되돌리기 단계 측정, OPS-440 | `quay.io/argoproj/argo-rollouts:v1.10.0` 51MiB, 차트 `argo-rollouts` 2.43.0(`argoproj.github.io/argo-helm`) |
| G-19 변경 동결 | Argo CD 이미지와 설치 파일(저장소에 고정한 판이 없어 먼저 정해야 한다), `freeze-calendar` 이미지 빌드 |
| G-20 입장 정책 장애 중 확장 | Kyverno v1.20.0 이미지 다섯(판과 다이제스트는 `tools/local/cluster.mjs` `PINNED.kyvernoImages`, `kyverno` 39MiB·`kyvernopre` 31MiB), 차트 3.10.0 |
| G-22 KEDA와 자동 제어 | `ghcr.io/kedacore/keda` 97MiB·`keda-metrics-apiserver` 71MiB·`keda-admission-webhooks` 31MiB(모두 2.21.1), 차트 2.21.1, 지연용 `ghcr.io/shopify/toxiproxy:2.13.0` 9MiB |
| G-30 Schema Registry | 레지스트리 이미지(저장소에 정한 이미지가 없다) |
| G-26 관측 AZ 하나 | Mimir 이미지, 마이크로서비스 모드 Loki·Tempo. 돌려도 정본의 증거 수준은 `설계만`이다 |

### 2.4 탁상으로만 하는 것

G-17·G-28·G-32·G-33은 정본이 모의 진행(탁상 훈련)으로 정했다. 양식과 검사는 `gameday-recovery.mjs`의 `validateTabletopRecord`와 `docs/runbooks/RB-20`·`RB-37`·`RB-13`·`RB-40`에 있다. 역할 넷(IC·OL·CL·SO)이 서로 달라야 해 사람이나 세션 넷이 필요하다. 증거 수준은 `설계만`이다.

### 2.5 복원 연습(OPS-490)

| 연습 | 상태 |
| --- | --- |
| R-PITR 시점 복원 | 도구를 만들었다. 결과는 §5 |
| R-PG-FAILOVER 복제본 승격 | 남음. 정본이 보려는 것은 승격 시간이 아니라 앱의 재시도·멱등·Outbox라, PostgreSQL 복제본을 v1 무대에 붙이고 부하를 걸어야 한다 |
| R-CROSS-REGION | 탁상. 복구 Terraform 계획과 RB-18을 대조한다 |
| G-18 되돌리기 단계 측정 | §2.3의 Argo Rollouts가 있어야 한다 |

## 3. 돌리는 차례

`<잠금>`은 `lock.sh take docker <잠금>`에 쓴 이름이다. `kubectl`과 접속 설정은 `PEAKET_TOOLS_DIR`(예 `D:/ticketpass/.cache/peaket-tools`)에 있는 것을 쓴다.

1. **복원 연습**(1분 안팎, 부담 작음): `node loadtest/gameday-pitr.mjs`
2. **데모 무대**(약 30분). `lane4-demo`가 켜져 있고 Prometheus가 있어야 한다(`PEAKET_CLUSTER=lane4-demo node tools/local/cluster.mjs observability`).
   - `node loadtest/gameday-drill.mjs check --drill G-08 --lock <잠금>`으로 준비를 보고, 이어 `run`으로 바꿔 돌린다. 같은 꼴로 `G-29-memory`, `G-29-failover`, `G-16`을 돌린다.
   - `G-16`은 gw-fan 프록시가 둘 이상일 때만 된다. 데모는 하나라서 EnvoyProxy `peaket-proxy`의 `spec.provider.kubernetes.envoyDeployment.replicas`를 2로 두고, 끝나면 되돌린다(도구가 하지 않는다).
3. **v1 무대 만들기**(어림 30분). 메모리를 비우려고 데모 클러스터를 먼저 멈춘다. `cluster.mjs v1`은 합본 이미지를 다시 굽는다. 기본 Node 이미지가 빌드 캐시에 없으면 내려받으므로 먼저 소유자에게 확인한다.
   - `node tools/local/cluster.mjs up` → `observability` → `v1 --redis-tls off` → `node loadtest/gameday-drill.mjs stage-up --lock <잠금>`
4. **v1 훈련**(약 2시간 40분). 다른 창에서 부하를 켜고 훈련을 돌린다. 부하 명령은 `list`가 보여 준다. 차례는 가벼운 것부터다: `G-11` → `G-21` → `G-09` → `G-14` → `G-23-redis` → `G-23-db` → `G-02` → `G-24-lock` → `G-15` → `G-05` → `G-01` → `G-31`. 앞의 결과가 `되돌리지 못함`(끝 코드 3)이면 멈추고 `restore`부터 한다.
5. `stage-down`으로 무대를 되돌린다.
6. **G-10**은 클러스터를 새로 만들어 따로 돌린다: `PEAKET_LOCAL_KAFKA_NODES=3`을 3번의 `up`과 `v1`에 함께 준다.

## 4. 준비하면서 찾은 결함

1. **`seat_store_unavailable` 지표를 내는 서비스가 없다.** admission-ctrl은 이 지표로 좌석 Redis가 멈춘 회차의 입장 목표를 줄이고(`prometheus-control-inputs.ts`), 정본 G-02와 RB-06도 이 값을 본다. purchase-svc는 `seat_hold_deferred_total`만 낸다. 그래서 지금은 좌석 Redis가 멈춰도 목표가 줄지 않는다.
2. **관제 자체 경보 규칙이 없다.** `docs/observability.md` §5가 정한 ops-svc 준비 파드 0개(SEV1), admission-ctrl 리더 부재(SEV2)와 G-16의 가용 파드 급감, Redis 메모리 85%를 내는 규칙이 `deploy/platform/observability/`에 없다. K8의 G-08·G-09는 이 규칙이 생기기 전에는 통과할 수 없다.
3. **purchase-svc가 모두 죽으면 홀드 번 레이트 경보가 울리지 않는다.** 규칙이 `max(up{app="purchase-svc"}) == 1`일 때만 값을 낸다. 정본 G-14는 이때 SEV1을 바란다.
4. **V-T32 ③의 '파기 기록 다시 적용 잡'이 코드에 없다.** 복원 연습은 도구가 같은 일을 하는 SQL로 대신했다. 절차가 맞는지만 보이고 제품 잡을 검증하지는 않는다.

K8 판정에는 Alertmanager 알림 시각(T1)이 필요한데 로컬에는 Alertmanager가 없다. 이 도구의 탐지 시간은 경보가 `firing`이 된 때(T1p)까지이고 K8 판정에 쓰지 않는다.

## 5. 결과

- **시점 복원 연습(2026-12-24 15:58, 실행 `first-1224`)**: `통과`. 증거 수준은 정본대로 `리허설`이다.
  - 기본 백업 때 주문은 2,000건, 복원 시점의 주문은 2,500건이다. 그 뒤 계정 셋을 파기하고 주문을 모두 지웠다(남은 주문 0건).
  - 새 볼륨에 복원하니 주문 2,500건과 내용 지문이 기준과 같았다. 백업 뒤 500건이 돌아왔으므로 WAL을 다시 돌린 것이다.
  - 복원 직후 파기했던 개인정보 3건이 다시 보였고, 파기를 다시 적용해 기록 3건과 같은 3건이 지워졌다. 거래 기록은 2,500건 그대로다.
  - 백업 복사부터 쓰기를 받기까지 3.3초, 전체 약 19초다. 자료가 아주 작아 운영의 복원 시간을 말해 주지 않는다.
  - 도구가 만든 컨테이너와 볼륨은 남지 않았다.
- **주입 명령만 따로 확인**: 클러스터 없이 시험용 컨테이너에서 Redis CPU 부하·메모리 채우기·복제본 맞춤 상태 읽기, DB 연결 막기와 표 잠금, 나누기용 nginx 설정, 합본 이미지의 역할별 시작 파일을 확인했다. 메모리 채우기는 처음에 상한을 넘겨 채워서 고쳤다.
- **돌리지 않은 것**: 클러스터에서 도는 훈련 17개와 `stage-up`·`stage-down`은 실제로 돌려 보지 않았다. 가짜 클러스터로 시험만 했으므로 처음 돌릴 때 고칠 것이 나올 수 있다.
