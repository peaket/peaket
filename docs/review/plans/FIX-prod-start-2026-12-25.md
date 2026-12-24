# FIX-prod-start — 배포 값만으로 서비스가 뜨게 하기(2026-12-25)

소유자 결정 D25-6·D25-7([owner-decisions-2026-12-24.md](../../lanes/owner-decisions-2026-12-24.md))을 구현한 기록이다. 실제 AWS와 클러스터에는 아무것도 적용하지 않았다.

## 1. 바깥 값 셋이 없으면 그 기능만 끈다(D25-6)

| 없는 값 | 꺼지는 기능 | 안 되는 일 |
| --- | --- | --- |
| `PEAKET_IMAGE_GRPC_URL` | `image-processing` | 공연 이미지·후기 사진·홈 배너 올리기 |
| `PEAKET_SEATMAP_GRPC_URL` | `seatmap-import` | 좌석맵 파일 가져오기 |
| `PEAKET_PUBLIC_FILE_DIR` | `seatmap-publish` | 회차가 있는 공연의 좌석맵 저장, 배치본이 있는 공연에 회차 더하기 |

- **드러내기**: 시작 로그 `kind: feature-disabled`, 관리 포트 `/ready`의 `disabledFeatures`, 지표 `service_feature_disabled`, 5분 [가정] 뒤 SEV3 경보(RB-23).
- **막기**: 값이 있는데 꼴이 틀리면 전처럼 시작하지 않는다. DB 주소와 비밀 값도 그대로 막는다.
- **답**: 파일을 저장하거나 작업을 적기 전에 409 `feature-off`다. 5xx로 답하면 게이트웨이와 메시가 멀쩡한 파드를 뺀다(연속 5xx로 이상 파드를 가린다). 그래서 409를 썼고 `Retry-After`를 싣지 않는다.
- **화면**: 파트너의 이미지 올리기·좌석맵 가져오기·저장, 소비자 웹의 후기 사진, 관제의 홈 배너가 '아직 열지 않은 기능'이라고 말하고 다시 시도 단추를 열지 않는다. 다만 눌러 본 뒤에 알게 된다. 누르기 전에 단추를 감추려면 꺼진 기능을 화면에 알리는 API가 따로 필요하다.

**이 상태로는 새 공연을 팔 수 없다.** 판매 승인은 포스터와 상세 이미지가 있어야 하고(`domain/sale-review.ts`), 지정석 판매는 좌석맵 파일이 있어야 한다. core-svc가 뜨는 것과 판매가 되는 것은 다르다. 출시 전에 셋을 모두 만들어야 한다.

## 2. 메시 허용 표(D25-7)

허용 표는 '어느 서비스가 어느 서비스의 어느 포트를 부를 수 있는가'다. 네 쌍을 더했다.

| 부르는 쪽 → 받는 쪽 | 메서드와 경로 |
| --- | --- |
| purchase-svc → identity-svc | `GET /internal/jwks/fan.json` |
| ticket-svc → identity-svc | `GET /internal/jwks/fan.json` |
| identity-svc → purchase-svc | `GET /internal/v1/orders/{orderId}/minor-contract-basis` |
| queue-svc → ops-svc | `POST /internal/v1/ops/audit-records` |

**메서드 단위로 거르지는 못한다.** gRPC는 웨이포인트가 메서드까지 거르지만, REST는 노드 프록시가 포트까지만 거른다(ADR-0285). 그래서 이 넷은 상대의 REST 포트 전체에 닿는다. 메서드와 경로는 새 시험 `tools/ci/mesh-callers.test.mjs`가 못 박고, 받는 쪽은 내부 토큰으로 막는다(공개키 묶음은 공개 정보다).

같은 시험이 코드가 읽는 안쪽 주소를 모두 뽑아 표와 견준다. 여기서 **막힌 호출 11쌍을 더 찾았다.** 허락받은 넷 밖이라 열지 않고 까닭과 함께 목록에 적었다.

- 릴레이 파드(사건을 Kafka로 보내고 정비 일을 도는 파드)의 호출 10쌍. 릴레이는 서비스와 다른 신원으로 뜨는데 표에 없다. core-svc 릴레이 4, payment-svc 릴레이 1, purchase-svc 릴레이 5다.
- core-svc → 소비자 웹(홈 캐시 무효화) 1쌍. 앞서 올린 결정이다.

## 3. 운영에서 뜨지 않는 서비스

**지금 배포 값만으로 운영에서 뜨는 서비스는 telemetry-ingest 하나다.** 빌드한 서비스를 배포 값과 `PEAKET_ENV=prod`로 하나씩 띄워, 없다고 멈춘 값을 차례로 적었다. 값은 지어낸 것으로 채웠고 바깥 주소는 부르지 않았다. DB나 Redis에 붙는 데서 멈춘 서비스는 그 뒤에 요구하는 값을 다 보지 못했다(표의 †).

아래 '새로 찾은 값'은 앞의 시험이 놓친 것이다. 이름을 상수로 돌려 던지거나 공용 뼈대가 읽어서 글자로 찾지 못했다. 모두 `deploy/workloads/start-env.yaml`에 까닭과 함께 적었다.

| 서비스 | 이미 알던 비밀·환경 값 | 새로 찾은 값(없으면 시작하지 않는다) | 다른 까닭 |
| --- | --- | --- | --- |
| 모든 gRPC 서비스 | | `PEAKET_INTERNAL_GRPC_TOKEN`, `PEAKET_LOG_PSEUDONYM_KEY` | |
| admission-ctrl | Redis | `PEAKET_SHUFFLE_SEED_KMS_KEY`, `PEAKET_DRAND_RELAYS`(둘 이상), `PEAKET_RUNBOOK_COMMANDER_KEYS`(둘 이상) | |
| core-svc | DB 다섯, 내부 토큰, 이미지 출처 | Kafka 넷(주소·인증·역할·리전), `PEAKET_SCHEMA_REGISTRY_URL`, 이미지 버킷 | D25-6의 셋은 이제 막지 않는다 |
| evidence-collector | 진단 버킷 | 웹훅 토큰, 증거 PostgreSQL·Redis 주소 | |
| identity-svc | DB, Redis, KMS 키 둘 | `PEAKET_KMS_FAILOVER_REGION` | KMS 키가 여러 리전용(mrk-)이어야 한다 |
| ops-svc † | DB 둘, 공휴일 파일 | `PEAKET_REAUTH_REDIS_URL`, Kafka 넷 | |
| payment-svc † | DB, 토스 키 둘, 파드 수, 웹 출처 | `PEAKET_TENANT_REDIS_URL` | |
| purchase-svc † | DB, 내부 토큰, 좌석 Redis | `PEAKET_PURCHASE_ECDH_KEY`, Kafka 넷 | 재인증 공개키 주소는 이번에 넣었다 |
| queue-svc † | 대기열 Redis | `PEAKET_QUEUE_TOKEN_KEY`, `PEAKET_ADMISSION_TOKEN_KEY`, Kafka 넷 | |
| realtime-gw † | 좌석 Redis, 입장 토큰 공개키 | 없음 | |
| rt-pulse | | `PEAKET_TELEMETRY_KAFKA_BROKERS`, `PEAKET_SCHEMA_IDS` | 스키마를 등록한 뒤에야 번호가 생긴다 |
| telemetry-ingest | | 없음 | 뜬다 |
| ticket-svc | DB, Redis, 양도 비밀 | `PEAKET_SCHEMA_IDS_FILE` | 차트의 `schemaIds.enabled`를 켠 값 파일이 없다 |
| trust-svc † | Redis, 규칙 파일, 사람 확인 비밀 | 없음 | |
| core-notify-sender | | core-svc와 같다 | 값 파일 머리말이 이미 적어 둔 일이다(F-09-2) |
| ops-svc-bot-sample | | `PEAKET_SCHEMA_REGISTRY_URL`은 https여야 한다 | |

소비자 웹과 파트너 콘솔은 띄워 보지 않았다. 코드를 읽기로는 시작을 막는 값은 없지만, 배포 값이 비어 있어 로그인처럼 값이 필요한 기능은 요청 때 실패한다. 켜져 있는 identity-svc 릴레이도 Kafka 주소와 인증 값을 Secret에서 받지 못하면 시작하지 않는다.

외부 계약이 있어야 생기는 값은 토스 키와 사람 확인(Turnstile) 비밀이고, 나머지는 우리 AWS에 인프라를 만들면 채울 수 있다. 그래서 core-svc 말고는 '기능만 끄기'를 넣지 않았다.

## 4. 남은 결정

1. **릴레이 호출 10쌍을 연다.** 추천: 연다. 열지 않으면 회차 취소 환불, 표 취소, 결제 대사처럼 릴레이가 하는 일이 운영에서 멈춘다. 릴레이마다 부르는 곳만 연다.
2. **릴레이 다섯의 배포 값을 만든다.** 지금은 identity-svc만 켜져 있다. 켜지 않으면 주문·결제·발권 사건이 Kafka로 나가지 않아 알림·정산·분석이 받지 못한다. purchase-svc는 `PEAKET_PAYMENT_HTTP_URL`이 서비스 파드만 받는 자리에 있어 켜기만 하면 시작에서 멈춘다.
3. **core-svc → 소비자 웹 1쌍**: `CLEANUP-web-2026-12-24.md` ⑤-6.

## 5. 시험

- 통과: platform 꺼진 기능 3개와 준비 상태 시험, core-svc 이미지·좌석맵·후기·배너 157개, ops-svc 홈·부정 예매 93개, 파트너 264개, 소비자 웹 81개, 관제 공지 52개(고친 뒤 그 파일 10개를 다시 돌림), api-client 160개, 메시 정책 31개, 코드와 허용 표 대조 4개, 시작 값 18개. 파트너와 소비자 웹 타입 검사.
- 실제 DB로 `dist/main.js`를 띄운 시험: 셋이 모두 없을 때 뜨고 `/ready`에 이름이 있음, 꼴이 틀리면 멈춤, 폴더가 있으면 파일을 씀. 통과했다.
- 문서 점검: 오류 8개가 남는다. 모두 아직 합치지 않은 ADR 번호(`docs/lanes/owner-decisions-2026-12-24.md`)다.
- 경보 합성 시험: 새 경보 파일 하나만 promtool로 돌려 통과했다.
- 돌리지 않은 것: 저장소 전체 lint(바꾼 파일만 돌려 오류가 없다), 실제 클러스터에서 메시 허용 확인.
