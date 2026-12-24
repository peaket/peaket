# FIX-msk-connect — 운영 Kafka에 연결할 권한과 이름, 텔레메트리 주소의 배포 검사(2026-12-25)

운영의 Kafka(AWS MSK)는 배포 단위마다 할 수 있는 일을 권한으로 적는다. 앞 묶음(FIX-kafka-wiring)이 배포 전에 꼭 고쳐야 한다고 적은 것 셋을 고쳤다. 실제 AWS에는 아무것도 적용하지 않았다.

## 1. 연결 권한

AWS 공식 문서 두 곳에서 동작마다 줄 수 있는 자원을 확인했다(2026-12-25).

- [MSK 개발자 안내서, 동작과 자원의 뜻](https://docs.aws.amazon.com/msk/latest/developerguide/kafka-actions.html)
- [서비스 권한 참조, MSK용 Apache Kafka API](https://docs.aws.amazon.com/service-authorization/latest/reference/list_apachekafkaapisforamazonmskclusters.html)

| 자원 | 줄 수 있는 동작(우리가 쓰는 것) |
| --- | --- |
| 클러스터 | 연결 `Connect`, 멱등 쓰기 `WriteDataIdempotently`(다시 보내도 한 번만 적는 쓰기) |
| 토픽 | `DescribeTopic`, `ReadData`, `WriteData` |
| 그룹 | `DescribeGroup`, `AlterGroup` |

만든 정책은 연결과 멱등 쓰기를 토픽과 그룹에 주고 있어 효력이 없었다. 새 검사를 옛 정책에 돌리니 105건이 나왔고, 그 가운데 40건이 클러스터 자원에 없는 연결과 멱등 쓰기였다. 이제 배포 단위가 실제로 붙는 클러스터에만 준다. 읽기만 하는 클러스터에는 연결만 준다. 원천 `deploy/data/peaket-data.yaml`에는 클러스터가 이미 적혀 있어 고치지 않았다. queue-svc가 읽지 않는 텔레메트리 클러스터에 있던 소비자 그룹 권한은 뺐다. Schema Registry는 우리 코드가 아니라 자원 종류만 본다.

ARN(자원 주소)에 남은 별표는 클러스터의 고유 번호 자리 하나다. 이름은 정해져 있으므로 다른 클러스터에 닿지 않는다.

## 2. 클러스터 이름

정책은 `trade-control`, 스테이징이 만드는 이름은 `peaket-staging-trading`이었다. 스테이징은 `local.msk_cluster_names` 한 곳의 이름으로 클러스터를 만들고, 모듈은 같은 값을 `cluster_names`로 받는다. 기본값이 없고 별표나 자리 표시자는 거부한다. 스택이 이름을 따로 적거나 모듈에 다른 값을 넘기면 검사가 실패한다(D-T30 ⑪). 모듈을 부르는 스택은 아직 없다.

## 3. 텔레메트리 주소

- trust-svc·purchase-svc·queue-svc의 배포 값에 `PEAKET_TELEMETRY_KAFKA_BROKERS` 자리를 넣었다. purchase-svc와 queue-svc에는 거래·제어 주소와 인증 값도 없어 함께 넣었다. 없으면 운영에서 시작하지 못한다.
- core-svc와 ops-svc의 거래·제어 주소도 배포 값에 없다. 환경마다 넣을 값으로 `deploy/workloads/start-env.yaml`에 적었다. 환경 값 파일이 생기면 시험이 빠짐을 본다.
- 스테이징·운영 승격 검사(`gitops-check`, D-T32 ⑥)를 더했다. 붙는 클러스터마다 주소가 `호스트:포트` 목록인지, 인증과 역할이 맞는지 환경 값 파일에서 본다. ADR-0249가 함께 요구하는 최초 방문 쿠키 키는 비밀이라 값은 못 보고, `externalSecret.data`에 이름이 있는지 본다.
- 배포 뒤에 끊기면 드러나게 경보 `telemetry_records_dropped`(SEV3)를 더했다. 기준은 docs/features/bot-defense.md 운영 확인 표에 이미 있었고 규칙만 없었다.
- 로컬 데모의 trust-svc는 지금처럼 텔레메트리를 끈다.

## 4. 소유자 결정을 기다리는 둘의 규모

1. **제어 토픽 그룹의 별표.** 작다. 권한 생성기가 `<pod>` 자리만 별표로 내게 하고, 시험은 `<서비스>-*.control.settings`와 `<서비스>-*.control.sessions-terminated` 두 꼴만 허용한다. 고칠 파일은 `tools/ci/kafka-acl.mjs`와 그 시험, 다시 만드는 `main.tf`, `docs/devops.md`다. 서비스 코드와 배포 방식은 그대로다. 정하면 `terraform plan`을 막는 멈춤도 풀린다.
2. **admission-ctrl이 `ops.command-events`를 쓰는 것.** 중간이다. 목표를 줄인 순간의 `AUTO_ACTION`과 적용 뒤의 `COMMAND_RESULT`를 내는 어댑터, 같은 감축을 두 번 적지 않는 키(리더 세대와 회차), 보내지 못해도 감축은 이어지는 처리, 버린 수의 지표가 필요하다. admission-ctrl의 새 Kafka 생산자 하나, 권한 원천의 쓰기 하나를 더하고 ops-svc 릴레이의 쓰기 하나를 뺀다. 받는 쪽 코드와 계약, DB는 그대로다. 단위 시험과 실제 Kafka로 ops-svc까지 가는 통합 시험 하나를 새로 쓴다.

## 5. 시험

- 통과: 배포·권한·경보에 닿는 정적 시험 파일 108개의 시험 1,683개, 바꾼 파일의 린트, `terraform fmt`, `alert-check`.
- 통과: 임시 폴더의 `terraform plan`. `cluster_names`가 없거나 별표면 멈추고, purchase-svc 정책에 실제 이름이 들어간다. 모듈 전체의 계획과 스테이징 `validate`는 AWS 공급자가 필요해 돌리지 않았다.
- 통과: promtool로 경보 규칙 파일 27개의 문법과 합성 시계열 시험 전체(`telemetry-drop` 포함).
- 실패(이 묶음이 아님): 통합 가지 위로 옮긴 뒤 `start-env.test.mjs`의 ops-svc 하나. 파기 다시 적용 작업(`erasure-reapply`)의 환경 값 여섯이 `start-env.yaml`에 없다.
- 실제 MSK에 연결되는지는 확인하지 못했다. 배포한 뒤 docs/devops.md D-T30에서 확인한다.
- 문서 점검은 오류 11건이다. 모두 통합 가지에서 온 것이고(`owner-decisions-2026-12-24.md` 8건, `openapi.yaml` 3건) 이 묶음의 문서에는 없다.
