# FIX-kafka-acl — 서비스 코드와 Kafka 권한 선언의 대조(2026-12-24)

Kafka는 서비스끼리 사건을 주고받는 메시지 시스템이다. 운영(AWS MSK)에서는 배포 단위마다 읽고 쓸 토픽과 소비자 그룹을 권한으로 적어 준다. 적지 않은 토픽을 읽으면 그 소비자가 멈춘다.
실제 AWS에는 아무것도 적용하지 않았다.

## 1. 결과

서비스 15개의 원본에서 실제로 쓰는 토픽과 그룹을 뽑아 선언과 견줬다. 고치기 전에 51건이 빠져 있었고 모두 더했다. 새 시험이 알려진 셋(core-svc의 `identity.login-methods-changed`·`identity.accounts-merged`·`trade.seats`)을 고치기 전에 잡는 것을 확인했다.

| 배포 단위 | 빠져 있던 것 |
| --- | --- |
| core-svc | 읽기: 위 셋과 제어 토픽 둘. 그룹: 예매 확정 알림 그룹, 제어 토픽 그룹 둘 |
| core-svc 릴레이 | 쓰기: `support.cases-requested`(문의·소명 접수). 읽기: `control.settings`와 그 그룹 |
| ops-svc | 읽기: `support.cases-requested`, `ops.command-events`, 제어 토픽 둘. 그룹: 기본 그룹, 제어 토픽 그룹 둘 |
| ops-svc 봇 표본 적재 | 배포 단위 전체가 없었다 |
| purchase-svc | 읽기: `identity.accounts-merged`, 제어 토픽 둘. 쓰기: `telemetry.behavior`, `telemetry.purchase`. 그룹 셋 |
| queue-svc | 읽기: 제어 토픽 둘. 그룹 둘 |
| analytics-ingest | 읽기: `control.settings` |
| inv-ingest | 그룹: `peaket.inv-ingest.<환경>`(옛 이름 `inv-ingest`만 있었다) |
| 소비자 그룹이 있던 배포 단위 모두(18건) | 그룹에 들어가는 동작 `kafka-cluster:AlterGroup` |

`infra/modules/msk-iam`은 배포 단위 10개만 있었고 그룹 이름도 코드와 달랐다. 이제 `deploy/data/peaket-data.yaml` 하나에서 세 파일을 만든다(`node tools/ci/kafka-acl.mjs --write`). 역할 이름 넷이 `peaket-<서비스>-msk`에서 배포 값이 쓰는 `peaket-msk-<서비스>`로 바뀌었다.

권한은 이름마다 하나씩 더했다. 와일드카드로 넓힌 것은 없다. purchase-svc가 바로 보내는 텔레메트리 둘 때문에 "API 파드는 쓰지 않는다"는 검사를 "텔레메트리만 쓴다"로 고쳤다. trust-svc가 이미 그 규칙을 쓴다.

## 2. 다시 어긋나지 않게 하는 시험

`tools/ci/kafka-acl.test.mjs`(D-T30 ⑥). 코드에만 있는 토픽·그룹, 까닭 없이 열린 권한, 목록에 없는 새 Kafka 서비스, 손으로 고친 infra 파일에서 실패한다. 원본을 글자로 읽으므로, 뽑지 못하는 새 방식으로 토픽을 쓰면 "읽는지 쓰는지 모른다"로 실패한다.

## 3. 쓰지 않는데 열린 권한(지우지 않았다)

- analytics-ingest의 `identity.accounts-merged` 읽기, core-svc의 `trade.tickets` 읽기: 읽는 코드가 없다.
- ops-svc 릴레이의 `ops.command-events` 쓰기: 이 토픽에 쓰는 코드가 어느 서비스에도 없다. 소비자만 있다.
- inv-ingest의 옛 그룹 이름 `inv-ingest`: docs/infra.md에 남은 이름이다.
- `deploy/data`에서 읽기와 쓰기를 한 문장에 묶어 함께 열린 것 열: queue-svc 다섯, trust-svc 셋, trust-reassess 둘. 생성한 `main.tf`에서는 토픽마다 필요한 동작만 준다.

## 4. 남은 것과 정할 것

1. **파드마다 다른 그룹 이름(배포 전 필수, 결정 필요).** 제어 토픽은 파드마다 `<서비스>-<파드>.<토픽>` 그룹으로 읽는다. 선언의 `<pod>`는 자리 표시자라 그대로는 어떤 파드와도 맞지 않는다. IAM에는 파드 이름을 미리 적을 수 없다. 추천: 그 자리에만 별표를 허용한다(`core-svc-*.control.settings`). 와일드카드를 넓히지 말라는 지시에 따라 고치지 않았다. `<env>`도 환경 이름으로 바꾸는 단계가 아직 없다.
2. **결제 화면의 행동 신호가 다른 클러스터로 간다.** purchase-svc `start.ts`의 결제 화면 행동 신호 생산자는 거래·제어 클러스터 주소로 `telemetry.behavior`를 보낸다. 이 토픽은 텔레메트리 클러스터에 있고 거래·제어 클러스터는 토픽을 스스로 만들지 않으므로, 운영에서는 버려진다. 좌석 화면 신호는 맞는 클러스터로 간다. 구매 갈래가 고칠 일이라 적기만 한다.
3. 다시 채우기 작업의 그룹(`….backfill-<이름>`)은 늘 열지 않았다. 그 작업을 할 때 잠깐 더한다.
4. Schema Registry는 우리 코드가 아니라 견주지 않았다. 그룹에 들어가는 동작이 필요한지 배포 때 확인한다.
5. 봇 표본 적재(`ops-svc-bot-sample`)의 배포 값에는 Kafka 주소와 역할이 아직 없다.

## 5. 다른 갈래와 겹치는 파일

night4/web이 고친 deploy·infra·tools/ci 파일과 겹치는 것은 없다(이 묶음: `deploy/data/*`, `infra/modules/msk-iam/*`, `tools/ci/data-platform*`, `tools/ci/kafka-acl*`, `docs/devops.md`). 합친 뒤 Kafka 소비자나 생산자가 늘었으면 `node tools/ci/kafka-acl.mjs`가 알려 준다.
