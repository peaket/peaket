# 묶음 계획: F-06-9-load (F-06-9 — N-T32 예매 확정 2.5만 건 알림 부하)

- **무엇**: 기능 F-06-9(단계 줄 GAT-252)의 목표 안 남은 T2 몫인 N-T32 '예매 확정 2.5만 건을 15분에 보내는 부하'를 어디서 어떻게 돌릴지 정하고, 코드 읽기로 찾은 처리량 결함(파드 하나가 초당 4 작업까지만 보냄)을 시험 먼저 차례로 고친다. GAT-252-cs가 작성만 하고 돌리지 못했던 PostgreSQL 통합 2파일이 실제로 돌았는지도 이 계획에서 확인해 적는다(§1.1). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: B(기능 행 F-06-9). `Batch-Grade`를 달지 않고 구현 리뷰 없이 **시험 리뷰만** 둔다. 차례는 계획 → 시험 → 시험 리뷰(새 세션, 고정) → 구현 → 측정(측정 갈래) → 기록이다.
- **정본**: [notify.md](../../features/notify.md) §4.1(낱건 워커)·§4.4(SES 운영 쿼터 [추정])·§4.10.4(부하 시험)·§10(재시도)·§11('예매 확정 알림이 5분 안에 나간다' 줄)·§14 N-T32, [ADR-0389](../../adr/0389-notification-operations-cs-resend-sender-kakao-observability-cost.md) 결정 6, [ADR-0109](../../adr/0109-delivery-jobs-in-postgres-drop-bullmq-cache-redis-key-classes-noeviction.md), [05-portfolio-scope](../../planning/05-portfolio-scope.md) §6 끝 줄('N-T32 2.5만 건은 흉내 서비스로 도는 T2')·§7 F-06-9 행(T1+T2), [ADR-0418](../../adr/0418-step-lines-close-at-target-grade.md).
- **하지 않는 것**: 실제 SES·Solapi 발송과 운영 쿼터·values 값 바꾸기(T4, OPEN[58]), kind·k6 무대, CS 대기열 화면·지표(다른 묶음 `docs/review/plans/F-06-9-queue.md`), GAT-252-cs 열린 질문 Q1·Q2, 대량 발송(§4.2) 경로, 계약(openapi·proto·Avro)과 생성물.

## 1. 지금 상태

### 1.1 GAT-252-cs의 PostgreSQL 통합 2파일은 CI에서 이미 통과했다

- GAT-252-cs(R-930)는 `services/core-svc/test-int/notify-cs-case-queue.int.test.ts`(새, N-T29 ⑭·⑳-c·⑳-d)와 `test-int/sale-eligibility.int.test.ts`(정비 일 목록 고침)를 작성만 하고 이 PC의 Docker 창에서 돌리지 않았다.
- CI `ci-node`는 develop 푸시마다 `pnpm --filter @peaket/core-svc test:integration`으로 `test-int/**`를 모두 돈다(`.github/workflows/ci-node.yml` core-svc 통합 단계, `--affected`와 무관).
- 확인(2026-12-08, `gh run view`): develop `c0e2baea9`의 CI 실행 47914074349, `node` 잡 **성공**. 그 잡의 core-svc 통합 실행에서 `test-int/notify-cs-case-queue.int.test.ts` **3/3 통과**(2026-12-07T21:47:43Z), `test-int/sale-eligibility.int.test.ts` **23/23 통과**, core-svc 통합 전체 **85파일 통과·1파일 건너뜀**(`local-partner-stack.int.test.ts`, 이 묶음과 무관)·**683 통과·1 건너뜀**이다. 0078의 `core_app` 회수 고침 `5cca2b13e`는 이 실행 커밋의 조상이다.
- PR #106의 `node` 잡은 실패했지만 그 PR은 닫혔고, 같은 커밋들이 develop에 들어간 뒤의 위 실행이 통과했다.
- **남은 증명: 없다.** 이 PC Docker에서 다시 돌릴 필요도 없다. 남은 일은 기록뿐이다: BUILD_ORDER F-06-9 행 비고와 GAT-252 단계 줄 꼬리의 'PostgreSQL 통합 2파일(Docker 창)'을 위 실행 번호로 닫는다(감독 기록 몫, `## 기록과 다음`).

### 1.2 N-T32 부하가 요구하는 것(위치만)

- 부하의 꼴(2.5만 건·15분·초당 약 28건·이메일·알림톡·30% 문자 대체, 재는 것 목록, 돌리는 주기): notify §4.10.4 '부하 시험'과 ADR-0389 결정 6.
- 판정: notify §14 N-T32 통과 기준의 '부하에서' 문장(초당 약 28건 받기, SES 429·Solapi 한도·IP 거절 흡수, p99 목표 안, DEAD·백로그·비용 집계 정합, 라벨에 계정·주문·전화번호 없음)과 시험 종류 칸('부하·관측 시험(k6·흉내 서비스·시계 고정)').
- 'p99 목표'는 §11 '예매 확정 알림이 5분 안에 나간다' 줄의 SLI(확정 사건을 받은 뒤 5분 [가정] 안에 보낸 비율 99% [가정])다. 지연은 `notification_dedup.created_at`부터 `notification_delivery.sent_at`까지다.

### 1.3 코드 읽기로 본 위험(기준 트리에서 실패할 곳)

| 번호 | 지금 코드 | 부하에서 생기는 일 |
| --- | --- | --- |
| R1 | `services/core-svc/src/main.ts`가 `fanNotifyWorker?.start()`(기본 5초)를 부르고, `FanNotificationWorker.start`는 바퀴마다 `processDue(now)` 한 번(기본 `limit = 20`)을 부른다. 바퀴 안 보내기는 직렬이다(`fan-notification-worker.ts` `start`·`processDue`) | 파드 하나가 **초당 최대 4 작업**이다. 예매 하나가 이메일·알림톡 작업 둘(구독이 있으면 웹 푸시 하나 더)을 만들므로(`notification-intake.ts` 예매 확정 입구) 초당 28 예매는 **초당 56 작업 이상**이다. 정본 §4.1은 '50개씩'인데 코드는 20개다. 15분 동안 밀린 작업은 약 4.6만 건이고 다 보내는 데 3시간이 넘는다. 5분 SLI를 크게 넘는다 |
| R2 | 우리 쪽 대행사 초당 한도(`adapters/rate-limit.ts` 토큰 버킷)가 비면 전송기가 `MailTransportError('RETRYABLE', 'rate-limited', 429)`를 던지고(`ses-mail-transport.ts` 89행대), 워커는 시도를 하나 세고 `max(정본 재시도 간격, retryAfterMs)`로 미룬다(§10 F-06-6 글). 첫 간격이 1분, 둘째가 5분이다(`domain/fan-notify.ts` `RETRY_DELAYS_MS`) | 바퀴를 키워도 한도를 넘는 몫은 1분·5분 뒤로 밀려 5분 SLI를 넘고, 대행사를 부르지도 않은 거절이 시도 수를 써 DEAD에 가까워진다 |
| R3 | 운영 values `deploy/workloads/core-notify-sender/values.yaml`의 `PEAKET_NOTIFY_MAIL_RATE_PER_SEC: "1"`(SES 샌드박스 값), `replicas: 1` | 부하 무대는 §4.4의 운영 쿼터 [추정](초당 56통)을 환경 값으로 넣는다. 운영 values를 바꾸는 것은 production access 뒤(T4)라 이 묶음 밖이다 |
| R4 | SES 전송기는 AWS SDK 클라이언트를 쓰고 주소 바꾸기가 없다(`SesClientLike` 주입만 있다) | SES 흉내는 HTTP 서버가 아니라 `SesClientLike` 구현으로 둔다(§3) |
| R5 | 정본 §4.10.4가 '1만 건은 매 PR이 아니라 배포 전·월 1회'라고 적었다 | ADR-0389 결정 6은 2.5만 부하 전체를 그 주기로 돌린다. 이 계획 커밋에서 '이 부하는'으로 바로잡았다(값 변경 아님) |

## 2. 측정인가, 기능 시험인가

N-T32 '부하에서' 판정은 두 종류가 섞여 있다. 나눠서 맡긴다.

| 층 | 무엇을 증명하나 | 시계 | 무대 | Docker | 누가 |
| --- | --- | --- | --- | --- | --- |
| **L0 단위** | 워커 한 바퀴의 이어 집기·동시 수·자기 한도 거절 미루기(R1·R2 고침의 규칙) | 가짜 시계 | 메모리 저장소, Vitest | 없음 | lane-cs(시험·구현) |
| **L1 흐름 정합** | 같은 도착률(초당 28 예매)을 가상 90초 동안 넣고 운영 조립(실제 PostgreSQL·`DrizzleFanNotifyStore`·실제 전송기 클래스·Solapi 흉내 HTTP·SES 흉내 클라이언트)으로 돌렸을 때 잃음 0·중복 0·흡수(429·한도·IP 거절)·DEAD·비용·예산·라벨이 맞고, **운영 바퀴 규칙으로** 가상 시간 지연 99%가 5분 안이다 | 가짜 시계(시계 고정) | `test-int`, 실제 PostgreSQL 18 컨테이너 | 짧게(컨테이너 하나, 2~4분) | lane-cs(시험·구현). CI `ci-node`가 푸시마다 돈다 |
| **L2 실측** | 실제 시간 15분에 2.5만 예매를 열린 도착(초당 28건)으로 넣었을 때 실제 처리 시간까지 포함한 p99·백로그 최대·재시도·DEAD·비용 | 실제 시계 | `test-sim`(측정 전용 Vitest 설정, CI에서 안 돔), 실제 PostgreSQL 18 컨테이너 + 같은 흉내 둘 | 독점 약 25분(준비 3분 + 부하 15분 + 비우기·대조 5분) | **측정 갈래**(이 PC Docker 독점 창) |

- **판단**: L1은 '흐름이 맞는가'와 '바퀴 규칙이 그 도착률을 감당하도록 짜였는가'를 시계 고정으로 본다. 실제 처리 시간을 빼므로 가볍고 반복 가능해 기능 시험으로 lane-cs가 맡는다(Docker 잠금으로 몇 분). L2의 p99는 실제 시간과 PC 부하에 따라 바뀌는 **측정**이라, 다른 측정과 겹치면 서로의 값을 망친다(측정 중 시험 금지). 그래서 측정 갈래의 직렬 Docker 창에 넘긴다.
- L1을 2.5만 건 전체가 아니라 도착률이 같은 90초(2,520 예매)로 두는 까닭: CI 통합 단계가 푸시마다 돌고, §4.10.4가 2.5만 부하는 '매 PR이 아니라 배포 전·월 1회'라고 정했다. 도착률이 같으면 R1·R2 같은 바퀴 결함은 90초에서도 드러난다(90초 뒤 밀린 작업이 약 4,700건이고 초당 4 작업으로는 비우는 데 약 20분).
- **k6를 쓰지 않는 까닭**: 예매 확정 알림의 입구는 HTTP가 아니라 Kafka `trade.orders` 소비자와 내부 입구다(notify §4.8). 이 부하가 재는 것은 발송 워커·전송기·원장이므로 발생기는 같은 프로세스 안에서 `NotificationIntake`의 예매 확정 입구를 정해진 시각에 부르는 Node 발생기로 둔다. Kafka 소비 처리량은 이 부하의 대상이 아니다. 정본 §4.10.4에 이 무대 결정을 적었다(이 계획 커밋, 추천 적용 2026-12-08).
- **kind·docker compose를 쓰지 않는 까닭**: kind(lane4-demo)는 Docker를 훨씬 오래·많이 쓰고 Kafka·게이트웨이까지 띄운다. 알림톡→문자 대체의 kind 확인은 R-870이 이미 했다. 이 부하에 필요한 바깥 부품은 PostgreSQL 하나뿐이다.

## 3. 무대와 흉내

- **PostgreSQL**: `services/core-svc/test-int/postgres.ts` `startPostgres`·`scripts/migrate.mjs` `migrateCore`·`test-int/roles.ts`(core_notify 로그인)를 그대로 쓴다. `notification_delivery` 월 파티션은 가짜 시계의 달로 만든다(`ensureMonthlyPartitions`, F-06-3-s1b의 날짜 폭탄 교훈).
- **운영 클래스 그대로**: `FanNotificationWorker`·`NotificationIntake`·`DrizzleFanNotifyStore`·`SesMailTransport`·`SolapiSmsTransport`·`ProviderEvents`(Solapi 결과 보고 서명 검증 포함)·`NotifyBudgetGuard`·`DrizzleNotifyUsageLedger`·`PromNotifySignals`. 바꾸는 것은 바깥 경계뿐이다: SES SDK 클라이언트, purchase notice-view(`BookingNoticeReader`), catalog, identity 받는 사람 조회, ops CS 건 sink. 업무 로직(워커·입구·원장)을 가짜로 바꾸지 않는다(`.claude/skills/peaket-test-antipatterns/SKILL.md`).
- **SES 흉내**(`SesClientLike`, 시험 도움 파일): 계정 송신 속도 토큰 버킷(기본 초당 56 [추정, notify §4.4])을 넘으면 AWS SDK 모양의 스로틀 오류(HTTP 429)를 던지고, 정해 둔 주소 몫(예 0.2%)은 영구 거절(`MessageRejected`) 하며, 정해 둔 시간 창에는 모든 요청을 429로 답한다. `MessageId`를 세어 원장과 대조한다. 실제 응답 오류 이름·모양은 전송기 분류기(`ses-mail-transport.ts`)가 읽는 모양에 맞춘다.
- **Solapi 흉내**: `tools/local/e2e/solapi-sim.mjs`의 `startSolapiSim`(HMAC 인증·결과 보고 서명)을 넓힌다. 지금은 모드가 서버 하나에 하나뿐이라, (가) 받는 번호 끝자리로 고르는 대체 비율(30%가 `fallback-sms`, 나머지 `alimtalk-ok`), (나) 시간 창 동안 일일 한도 초과·허용 IP 거절 응답을 내는 주입 손잡이를 더한다. 실제 응답 코드 값은 지금 분류기가 읽는 값과 맞추고, 실제 Solapi 코드 표는 T4다(F-06-9-t1 Q4). 자기 시험은 `tools/local/solapi-sim.test.mjs`.
- **결과 보고**: Solapi 흉내가 보내는 `SINGLE-REPORT`는 시험 안 작은 HTTP 받개가 받아 운영 `ProviderEvents` 경로(서명 검증 포함)로 넘긴다. 그래야 실제 채널(SMS·LMS)이 원장에 붙고 비용이 맞는다(notify §10 첫 글).
- **상대 경로 가져오기 주의**: core-svc 시험이 `tools/local/e2e/solapi-sim.mjs`를 상대 경로로 가져오면 저장소 뿌리 `CLAUDE.md`의 '의존 선언 밖 상대 경로 가져오기' 목록에 한 줄이 늘어야 한다(감독 몫). 가져오기가 린트에 막히면 시험 담당은 흉내 핵심을 `test-int`/`test-sim` 도움 파일로 옮기지 말고 시험 이의로 멈춘다(흉내가 둘이 되면 짝이 깨진다).

## 4. 바꿀 것(구현 몫)과 공개 인터페이스

정본 문장은 notify §4.1 새 줄 '부하를 받는 워커 바퀴'(이 계획 커밋, 추천 적용 2026-12-08)다. 값은 그 줄을 가리킨다.

- **워커 한 바퀴** `FanNotificationWorker.processRound(now: Date): Promise<WorkerResult>`(새 공개 메서드):
  - 바퀴 앞에서 CS 건 대기열을 지금처럼 한 번 비운다(GAT-252-cs 동작 그대로).
  - 보낼 때가 된 행을 50개씩 집고, 한 묶음은 동시에 몇 개까지 보내며, 집은 행이 50개 미만이거나 바퀴 시간 예산을 다 쓰면 멈춘다. 시간은 주입한 `clock`으로 잰다(시험이 기다리지 않게).
  - 상수는 도메인에서 내보낸다: `NOTIFY_ROUND_INTERVAL_MS`·`NOTIFY_LEASE_BATCH`·`NOTIFY_ROUND_BUDGET_MS`·`NOTIFY_SEND_CONCURRENCY`(값은 정본 §4.1 새 줄). `start()`는 `NOTIFY_ROUND_INTERVAL_MS`마다 `processRound`를 부른다. 기존 `processDue(now, limit)`는 지우지 않는다(기존 시험이 쓴다). 그 기본 `limit`은 정본의 50으로 맞춘다.
  - 같은 바퀴 안에서 같은 작업을 두 번 집지 않는다(임대가 막는다). 동시 보내기에서 결과 쓰기는 작업마다 따로 짧은 트랜잭션이다(§4.1 그대로).
- **우리 쪽 한도 거절 미루기**: 전송기의 토큰 버킷 거절을 대행사 429와 구분하는 표시를 단다(예 `MailTransportError`·`SmsTransportError`의 분류 `LOCAL_RATE_LIMITED`). 워커는 그 작업의 `attempts`를 올리지 않고 `next_attempt_at`을 1초 [가정] 뒤로 두며, 그 바퀴에서 그 채널 작업을 더 보내지 않는다(남은 작업은 임대만 풀고 같은 1초 뒤로). 대행사가 실제로 준 429·5xx는 지금 §10대로(시도를 세고 지수 간격·`Retry-After`) 둔다. 이름은 구현이 정하되 시험이 보는 것은 '시도 수 그대로·다음 시각 1초 안·그 바퀴 그 채널 추가 호출 0'이다.
- **측정 설정**: `services/core-svc/vitest.sim.config.mjs`(새, `test-sim/**/*.sim.test.ts`, CI 밖, 파일 병렬 끔, 시간 넉넉히 — `services/queue-svc/vitest.sim.config.mjs`와 같은 꼴)와 `services/core-svc/package.json` 스크립트 `"sim"`. 시험 파일이 아니므로 구현 몫이다.
- **바꾸지 않는 것**: 운영 values(`replicas`·`PEAKET_NOTIFY_MAIL_RATE_PER_SEC`), 마이그레이션, 계약·생성물, 경보 규칙. 부하가 파드 하나로 모자라 파드 수를 늘려야 한다는 결론이 L2에서 나오면 그때 values를 바꾸는 별도 몫으로 넘긴다.

### 4.1 손댈 파일(예정)

| 역할 | 파일 |
| --- | --- |
| 시험 | `services/core-svc/test/notify-worker-round.test.ts`(새, L0), `services/core-svc/test-int/notify-nt32-flow.int.test.ts`(새, L1), `services/core-svc/test-int/nt32-harness.ts`(새, L1·L2 공용 무대: SES 흉내·발생기·대조 함수. 이름은 시험 담당이 정한다), `services/core-svc/test-sim/nt32-load.sim.test.ts`(새, L2), `services/core-svc/test-sim/record.ts`(새, queue-svc 것과 같은 꼴), `tools/local/e2e/solapi-sim.mjs`(넓힘), `tools/local/solapi-sim.test.mjs`(넓힌 손잡이 자기 시험) |
| 구현 | `services/core-svc/src/modules/notify/application/fan-notification-worker.ts`, `domain/fan-notify.ts`(상수), `domain/fan-notify-ports.ts`(전송 오류 분류), `adapters/ses-mail-transport.ts`·`adapters/solapi-sms-transport.ts`(한도 거절 분류), `src/main.ts`(바퀴 시작이 바뀌면), `src/modules/notify/index.ts`(공개 이름), `vitest.sim.config.mjs`, `package.json` |
| 문서(구현 담당) | `docs/security/asvs/notify.md` 구현 상태 한 줄(라벨·로그에 주소·전화번호가 없다는 것을 L1이 본다는 사실) |

## 5. 시험 목록

시험 이름에 ID와 세부 번호를 단다. 이 묶음은 N-T32 ⑯~㉑을 쓴다(⑫~⑮는 `docs/review/plans/F-06-9-queue.md`가 쓴다).

| 파일 | 이름(정본 ID·세부) | 보는 것 | 기준 트리에서 실패하는 까닭 |
| --- | --- | --- | --- |
| `test/notify-worker-round.test.ts`(L0) | `N-T32 ⑰-a 한 바퀴는 보낼 때가 된 행이 50개 미만이 될 때까지 50개씩 이어 집는다` | 메모리 저장소에 due 120개 → 한 `processRound`에 120개 모두 시도, 임대 호출 3회(50·50·20). due 0이면 임대 1회·보내기 0 | `processRound`가 없다 |
| 같은 파일 | `N-T32 ⑰-b 바퀴 시간 예산을 다 쓰면 남은 행을 다음 바퀴로 넘긴다` | 가짜 전송기가 보낼 때마다 가짜 시계를 앞당겨 예산을 넘기면 그 바퀴는 멈추고, 남은 행은 임대 없이 due로 남아 다음 바퀴에 집힌다 | 같다 |
| 같은 파일 | `N-T32 ⑰-c 한 묶음의 동시 보내기는 정한 수를 넘지 않는다` | 가짜 전송기가 동시에 걸린 호출 수의 최댓값을 세어 `NOTIFY_SEND_CONCURRENCY` 이하이고 1보다 크다 | 직렬이라 최댓값 1, 상수가 없다 |
| 같은 파일 | `N-T32 ⑱ 우리 쪽 초당 한도에 막힌 작업은 시도로 세지 않고 1초 안으로 미루며 그 바퀴에 그 채널을 더 부르지 않는다` | 실제 `SesMailTransport`(주입 SDK 대역, 초당 한도 2)로 due 5개 → 대행사 호출 2, 나머지 3은 `attempts` 그대로·`nextAttemptAt` ≤ now+1초, 같은 바퀴 추가 호출 0. 대행사 흉내가 진짜 429를 주면 지금처럼 시도 1·1분 뒤(대조군) | 한도 거절이 시도 1·1분 뒤다 |
| `test-int/notify-nt32-flow.int.test.ts`(L1) | `N-T32 ⑯ 초당 28 예매를 가상 90초 넣으면 운영 조립이 잃음·중복 없이 모두 끝내고 SES 429·Solapi 한도·IP 거절을 재시도·대체로 흡수한다` | 2,520 예매. 끝에 작업 0, 원장 행 수 = 예상 작업 수(이메일 2,520·알림톡 2,520, 대체 문자는 원장 채널로), `notification_dedup` 유일, SES 흉내 `MessageId` 수 = 이메일 `SENT` 수(두 번 보냄 0), 주입한 SES 429 창·Solapi 한도·IP 거절 창 뒤 그 작업들이 `SENT`이거나 문자로 대체됨, 영구 거절 주소 몫만 `DEAD`이고 그 수만큼 CS 건 대기열 행. 워커 둘(연결 둘)이 함께 돈다 | 흉내 손잡이가 없다(Solapi 대체 비율·창). 흐름 자체는 기준 트리에서도 끝날 수 있으나 ⑰과 한 실행이라 함께 실패한다 |
| 같은 파일 | `N-T32 ⑰ 운영 바퀴 규칙으로 돌리면 가상 시간 지연 99%가 5분 안이고 백로그가 마지막 도착 뒤 5분 안에 0이 된다` | 가상 시계를 `NOTIFY_ROUND_INTERVAL_MS`씩 넘기며 `processRound`를 부른다(워커 둘). 예매 확정 작업의 `created_at`→`sent_at`(가상) 99번째 값 ≤ 5분, `delivery_job_due_backlog{kind="BOOKING_CONFIRMED"}` 마지막 값 0 | 바퀴당 20개·직렬이라 지연이 5분을 크게 넘는다(R1) |
| 같은 파일 | `N-T32 ⑲ 비용 집계가 원장과 맞고 예산 100%에서는 문자 대체만 멈추고 이메일은 계속 간다` | 끝에 `DrizzleNotifyUsageLedger` 이번 달 비용 = 원장 `SENT` 채널별 건수 × 단가(정본 §4.10.4), `notify_cost_krw_total` 합과 같다. 실행 중간에 예산을 100%로 만드는 시각 뒤로 새 문자 대체 0·이메일 `SENT` 계속·`notify_budget_ratio` ≥ 1 | 실행이 ⑰과 같다 |
| 같은 파일 | `N-T32 ⑳ 지표 라벨과 로그에 주입한 이메일·전화번호·주문 ID·계정 ID가 없다` | `registry.metrics()` 글과 모은 로그 줄에 시험이 만든 값이 하나도 없다 | 실행이 ⑰과 같다 |
| `test-sim/nt32-load.sim.test.ts`(L2, 측정) | `N-T32 ㉑ 실제 시간 15분 2.5만 예매 부하의 p99·백로그·재시도·DEAD·비용(측정)` | 열린 도착 초당 28건 × 900초 = 25,200 예매, 워커 둘(파드 둘 흉내, 연결 둘). 기록: 지연 p50·p95·p99·최대, 백로그 최대와 0이 된 시각, 재시도 수(대행사 429·한도 거절 따로), DEAD 수, 원장 비용과 지표 비용, 발생기 지연(예정 시각보다 늦게 넣은 수). 판정: p99 ≤ 5분, DEAD = 주입 몫, 비용 일치, 라벨 PII 0. 발생기가 1% 넘게 늦으면 그 실행은 **무효** | 측정이다. 실패 확인 대상이 아니다(구현 뒤 측정 갈래가 돈다) |

- **흉내 자기 시험**: `tools/local/solapi-sim.test.mjs`에 `N-T29 ② …` 기존 이름은 두고, 새 손잡이(번호 끝자리 대체 비율, 한도·IP 거절 창)는 `N-T32 ⑯-s …` 이름으로 더한다.
- **이름이 기준 트리에서 통과하는 것**: 없음을 기대한다. ⑯이 통과하면 `## 실패 확인`에 그렇게 적는다(흐름 회귀로 남는다).

## 6. Docker·측정 창

| 층 | Docker | 시간 | 언제 |
| --- | --- | --- | --- |
| L0 | 없음 | 수 초 | 시험·구현 담당이 언제든 |
| L1 | PostgreSQL 컨테이너 하나 | 2~4분 [어림] | 시험 담당의 실패 확인과 구현 담당의 통과 확인에 각 한 번, `bash D:/ticketpass-locks/lock.sh take docker lane-cs-F-06-9-load`로 잡고 끝나면 drop. 잠금이 20분 안에 안 나면 '미실행(잠금)'으로 적고 CI `ci-node`(푸시마다 core 통합 전체)에 맡긴다 |
| L2 | PostgreSQL 컨테이너 하나, PC 독점 | 약 25분 | **측정 갈래**의 직렬 창. 다른 측정·통합 시험과 겹치지 않는다 |

## 7. 게이트 명령

- `corepack pnpm exec turbo run build --filter=@peaket/core-svc^...`
- `corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-worker-round.test.ts test/notify-cs-case-queue.test.ts test/notify-provider-retry.test.ts test/notify-budget.test.ts`(L0와 가까운 회귀. 파일 이름이 없으면 `test/notify-*.test.ts` 전체)
- `corepack pnpm --filter @peaket/core-svc test`(core 단위 전체)
- `corepack pnpm --filter @peaket/core-svc test:integration test-int/notify-nt32-flow.int.test.ts test-int/notify-cs-case-queue.int.test.ts test-int/fan-notify.int.test.ts`(Docker, §6)
- `node --test tools/local/solapi-sim.test.mjs`
- `corepack pnpm --filter @peaket/core-svc exec tsc --noEmit -p tsconfig.json`, `pnpm lint`, `python -X utf8 tools/doc-check/check_all.py`, `node tools/ci/roles-check.mjs`(감독이 묶음 범위로)
- 측정(측정 갈래, 구현 뒤): `corepack pnpm --filter @peaket/core-svc sim nt32-load`

## 실패 확인

시험 담당 `claude-lanecs-f069l-test`(2026-12-08). 기준 트리는 계획 커밋 `0b2fbcf44` 위(제품 코드 손대지 않음). 이 PC는 다른 갈래 시험이 많이 돌아 Vitest 한 파일이 몇 분씩 걸렸다(수는 그대로다).

| 층 | 파일 | 시험 | 기준 트리 결과 | 첫 실패 까닭 |
| --- | --- | --- | --- | --- |
| L0 | `services/core-svc/test/notify-worker-round.test.ts` | ⑰-a·⑰-b·⑰-c·⑰-d·⑱·⑱-b (6) | **6 실패** | ⑰-a·⑰-b·⑰-c·⑱: `processRound is not a function`(R1, 바퀴 없음). ⑰-d: 공개 면에 `NOTIFY_ROUND_INTERVAL_MS`·`NOTIFY_LEASE_BATCH`·`NOTIFY_ROUND_BUDGET_MS`·`NOTIFY_SEND_CONCURRENCY`가 없다. ⑱-b(지금 있는 `processDue` 경로): 대조군(대행사 429 = 시도 1·1분 뒤)은 통과한 뒤 '우리 쪽 한도 거절이 시도 수를 썼다(R2): expected 1 to be 0'으로 실패 |
| L1 | `services/core-svc/test-int/notify-nt32-flow.int.test.ts` | ⑯·⑰·⑲·⑳ (4) | **파일 실패(4 건너뜀)**: `beforeAll`이 실패해 Vitest가 파일을 실패로, 네 시험을 건너뜀으로 센다(종료 코드 1, 0개 실행 통과 아님) | `beforeAll`의 `roundIntervalMs()`가 'NOTIFY_ROUND_INTERVAL_MS가 notify 공개 면에 없다'로 멈춘다(컨테이너를 띄우기 전). ⑯도 같은 실행이라 함께 실패한다(계획 §5) |
| 흉내 | `tools/local/solapi-sim.test.mjs` | ⑯-s①·⑯-s②·⑯-s③ (새 3) + 기존 5 | 새 흉내로 **8 통과**. 흉내만 HEAD 판으로 되돌려 돌리면 **새 3 실패·기존 5 통과**(by-last-digit 모드·고장 창·manualReports가 없다) | — |
| L2 | `services/core-svc/test-sim/nt32-load.sim.test.ts` | ㉑ | 돌리지 않음(측정 갈래 몫, 계획 §2) | — |

**틀린 구현 표본(L1, 커밋하지 않은 임시 파일로 바퀴만 바꿔 끼움)**: **미실행(잠금)** — 기준 트리 바퀴(`processDue` 20개 직렬, M0)와 '50개씩 이어 집기만'(M1)을 L1 무대에 끼워 R1·R2로 ⑰이 깨지는 것을 보려 했으나 `lock.sh take docker lane-cs-F-06-9-load`가 줄 8~10번째에서 움직이지 않았다(앞 자리 `lane-obs-F-01-11-s4`가 11:25부터 잡음, 한 자리 모드). L1 기준 트리 실패는 컨테이너 전에 나므로 위 수는 Docker 없이 얻었다. L1이 실제 PostgreSQL에서 끝까지 도는지는 구현 담당의 통과 확인 또는 CI `ci-node` core 통합 단계가 처음 본다

**시험 담당 메모(구현·시험 리뷰가 볼 것)**

- **L1 시계 모형**: 바퀴 안에서는 가짜 시계가 멈춘다(정본 §4.10.4 ① '시계 고정'). 그래서 SES 흉내의 계정 버킷 용량은 초당 56통 [추정, §4.4] × 바퀴 간격으로 준다(실제 시계면 바퀴 동안 다시 찬다). 우리 쪽 토큰 버킷(운영 `RefillingRateLimiter`, 용량 = 1초 몫)은 그대로라 바퀴마다 파드당 채널별 56통까지만 나가고, 파드 둘이면 바퀴당 112통 < 도착 140통이다. 그래서 L1은 도착 동안 백로그가 바퀴마다 28통씩 쌓였다가 도착이 끝난 뒤 비는 모양이고, 한도 거절이 시도를 쓰면(R2) 1분·5분 재시도를 타 ⑰이 깨진다. Solapi 우리 쪽 한도는 정본 값이 없어 SES와 같은 56을 쓴다 [시험 무대 가정].
- **처리량 걱정(L-Q1에 보탬)**: 버킷 용량이 1초 몫이고 바퀴가 5초 간격이며 한도에 막히면 그 바퀴에 그 채널을 멈추므로, 실제 시계에서도 파드 하나가 한 채널로 낼 수 있는 양은 대략 '바퀴마다 버킷 하나 + 그 바퀴 동안 다시 찬 몫'이다. 초당 56통 한도여도 바퀴 간격 5초면 초당 약 11~17통이라 파드 하나로는 §4.10.4의 초당 약 28 예매를 못 받을 수 있다. L1(90초)은 도착이 끝나면 비므로 통과할 수 있지만, 15분 L2에서 백로그가 계속 쌓이면 p99가 5분을 넘는다. 그때는 L-Q1대로 값(버킷 용량·바퀴 간격)이나 파드 수를 별도 몫으로 연다.
- **⑱-b는 `processDue` 경로도 본다**: 한도 거절 미루기는 작업 하나의 오류 처리에 두어야 기존 `processDue`(기존 시험이 씀)와 `processRound` 둘 다 맞는다. '그 바퀴에 그 채널을 더 부르지 않는다'는 `processRound`만 본다(⑱).
- **⑰ 백로그 게이지**: `delivery_job_due_backlog{kind="BOOKING_CONFIRMED"}`는 지금 집은 몫이 있을 때만 값을 낸다. ⑰은 비었을 때 마지막 값이 0이기를 본다(정본 §11 '정상이면 0에 가깝다').
- **⑳ 로그 범위는 정본대로 좁혔다**: 계획 §5는 로그에 '주문 ID·계정 ID'도 없기를 적었지만 정본 §12 '로그'는 이메일·구독 주소·수신 거부 토큰만 막고 계정 ID는 남는다고 한다. 워커의 `notify-retry`·`notify-dead` 로그는 중복 키(주문 ID·계정 ID가 든다)를 싣는다. 그래서 ⑳은 지표(라벨 포함 글 전체)에 이메일·전화번호·주문 ID·계정 ID가 없고, 로그에 이메일·전화번호가 없기를 본다.
- **Solapi 흉내 넓히기**: `tools/local/e2e/solapi-sim.mjs`에 by-last-digit 모드(끝자리 0·1·2 = 30% 대체)·고장 창(`ip-denied` 403은 인증 앞, `daily-limit` 429는 인증 뒤, 오류 본문의 errorCode는 [가정], 상태 값은 운영 분류기와 같다)·manualReports(`flushReports()`)를 더했다. core 시험이 이 파일을 가져오면 `checkJs`가 JS 본문을 검사하므로 타입 선언 `tools/local/e2e/solapi-sim.d.mts`를 두었다(본문을 바꾸면 함께 고친다). 두 파일과 `tools/local/solapi-sim.test.mjs`는 roles-check에서 시험 파일이다(폴더 마디 `e2e`, 이름 `*.test.*`, `tools/ci/roles-check.mjs` `TEST_DIRS`·`TEST_NAME`). 상대 경로 가져오기(core-svc 시험 → `tools/local/e2e/solapi-sim.mjs`)는 `services/bundle/test-int`에 앞선 예가 있고 린트에 막히지 않았다. 뿌리 `CLAUDE.md` 목록 한 줄은 감독 몫(L-Q3).
- **구현 몫에 넘김**: `services/core-svc/tsconfig.json` `include`에 `test-sim`이 없어 `pnpm typecheck`가 L2 파일을 보지 않는다. 시험 담당은 임시 설정으로 `src·test·test-int·test-sim`을 함께 타입 검사해 이 묶음 파일의 오류 0을 봤다(같은 폴더의 다른 묶음 미완 파일 `notify-cs-case-*` 오류만 남음). `vitest.sim.config.mjs`·`"sim"` 스크립트와 함께 `include`에 `test-sim`을 더하는 것을 구현 담당이 정한다.
- **L2 실행 명령(측정 갈래)**: 구현 뒤 `corepack pnpm exec turbo run build --filter=@peaket/core-svc^...` → `bash D:/ticketpass-locks/lock.sh take docker-all <태그>` → `corepack pnpm --filter @peaket/core-svc sim nt32-load`(약 2분 준비 + 15분 부하 + 비우기, 결과는 `.cache/peaket-poc/out/<날짜>-nt32-load-rN.json`과 `plan.jsonl`). 짧은 스모크: `SIM_SECONDS=60 corepack pnpm --filter @peaket/core-svc sim nt32-load`(판정 숫자는 15분 실행만 유효). 무대를 세우는 데 2분(`SIM_LEAD_MS`)보다 오래 걸리면 첫 도착이 늦어 그 실행은 무효로 기록된다.

**시험 리뷰 반영(RV-01~RV-04, 2026-12-08 시험 담당)**

| RV | 고친 곳 | 기준 트리 다시 보기 |
| --- | --- | --- |
| RV-01 | L1 ⑯: 막힘 창에서 429를 받은 주소를 영구 거절 주소(`index % 500 == 0`)와 보통 주소로 가른다. 보통 주소는 `SENT`(그런 주소가 하나 이상), 영구 거절 주소는 `DEAD`이고 `SENT`가 아니기를 따로 단언한다 | L1은 여전히 `beforeAll`의 `NOTIFY_ROUND_INTERVAL_MS가 notify 공개 면에 없다`에서 컨테이너 전에 멈춘다(바꾼 단언은 그 뒤라 결과가 같다, 파일 실패·4 건너뜀) |
| RV-02 | 무대 `runVirtual`: 작업·열린 CS 건이 다 빈 뒤 빈 바퀴를 한 번 더 돌리고 멈춘다(`runReal`도 비운 뒤 운영 바퀴 간격 하나를 더 기다린다). ⑰은 마지막 바퀴가 비운 바퀴보다 뒤이고 작업 0인지 본 뒤 게이지 `[0]`을 본다. 값을 매기는 시점은 구현 몫으로 둔다 | 위와 같다 |
| RV-03 | L0 ⑰-e 새 시험: 가짜 타이머(`setInterval`·`clearInterval`만)로 `start()`(인자 없음)를 돌려 간격 전 임대 0, 정본 간격 5초 한 틱에 임대 50·50·20과 120개 발송, `stop()` 뒤 세 간격이 지나도 임대 없음을 조건(`expect.poll`)으로 본다 | `vitest run test/notify-worker-round.test.ts` 한 파일: **7 실패**(⑰-a~⑰-d·⑱·⑱-b는 앞과 같은 까닭). ⑰-e는 'expected [ { limit: 20, got: 20 } ] to deeply equal [ { limit: 50, got: 50 }, …(2) ]' — 지금 `start()`는 틱마다 `processDue` 20개 직렬(R1) |
| RV-04 | L2: 파드별 우리 쪽 한도를 SES 계정 쿼터 ÷ 파드 수(56 ÷ 2 = 초당 28통)로 두고, 까닭(1초 버킷에서 파드 둘이 쿼터 두 배를 불러 무대가 SES 속도 429를 만들지 않게, 정본에 나누는 규칙은 없음 [시험 무대 가정])을 주석과 `scenarioArgs`에 적었다. Solapi도 같은 값 | 측정 파일이라 돌리지 않는다 |

- 타입 검사(`src·test·test-int·test-sim` 임시 설정): 이 묶음 파일 오류 0(남은 것은 같은 폴더 다른 묶음 `notify-cs-case-*`뿐).
- RV-04로 파드별 한도가 28이 되어 위 '처리량 걱정' 메모의 파드당 처리량 어림이 더 낮아진다. L2가 미달이면 L-Q1로 연다.

## 리뷰

### 계획 자체 점검

| 항목 | 판정 | 근거 |
| --- | --- | --- |
| 정본 값을 옮겨 적지 않았는가 | 통과 | 부하의 꼴·판정·SLI·바퀴 값은 notify §4.1·§4.10.4·§11·§14 위치만 가리킨다. 이 계획의 수(90초·2,520·25분)는 무대 크기 어림이다 |
| 측정과 기능 시험을 섞지 않았는가 | 통과 | §2. 실제 시간 p99는 L2 측정으로만 판정하고, L1의 가상 시간 지연은 바퀴 규칙 확인이라고 이름에 '가상 시간'을 적는다 |
| 흉내가 업무 로직을 대신하지 않는가 | 통과(계획) | §3. 바꾸는 것은 SES SDK·purchase·catalog·identity·ops sink 경계뿐이고 워커·입구·원장·전송기 클래스는 운영 것이다 |
| R1·R2 고침이 정본 밖 동작을 만들지 않는가 | 통과 | notify §4.1 새 줄(추천 적용 2026-12-08)에 바퀴·동시 수·한도 거절 미루기를 먼저 적었다. 대행사 429는 §10 그대로다 |
| 운영 값을 몰래 바꾸지 않는가 | 통과 | §4 '바꾸지 않는 것'. values·쿼터는 T4·별도 몫 |
| B등급 역할 | 통과(계획) | 계획·시험·시험 리뷰·구현을 다른 세션으로, 구현 리뷰 없음. 이 커밋은 계획과 정본 빈칸만 바꾼다 |
| Docker를 측정 갈래와 다투지 않는가 | 통과 | §6. lane-cs는 잠금으로 몇 분만, 15분 실측은 측정 갈래 |
| 통합 2파일 증명 | 통과 | §1.1. CI 실행 번호·잡·수를 적었다 |

### 시험 리뷰

시험 리뷰 담당 `claude-lanecs-f069l-test-review`(2026-12-08). 본 것: 시험 커밋 `20e733586`의 `services`·`tools` 바뀐 부분, 이 계획 §1~§5(‘실패 확인’은 사실 확인용), 정본 notify §4.1('부하를 받는 워커 바퀴')·§4.10.4('부하 시험'·'부하 시험 무대')·§10·§11·§12('로그')·§14 N-T32, ADR-0389 결정 6, 시험 안티패턴 스킬과 mock-policy. 시험 담당의 설명은 받지 않았다.

**판정: 고정 보류.** 지적 4건(RV-01 높음, RV-02·RV-03 중간, RV-04 낮음). 시험 담당이 고치고(`Fix-By: test`) 리뷰 담당이 고친 곳만 다시 본 뒤 고정한다. **L1(`test-int/notify-nt32-flow.int.test.ts`)은 이 리뷰에서 돌리지 않고 읽기로만 봤다. L1은 구현 게이트(또는 CI `ci-node` core 통합 단계)에서 처음 돌고, L2(`test-sim/nt32-load.sim.test.ts`)는 측정 갈래가 돈다.** 그래서 아래 '확인했으나 문제 없음'의 L1 항목은 코드 읽기 판단이다.

| RV | 위치 | 문제 | 기대 | 고칠 곳 |
| --- | --- | --- | --- | --- |
| RV-01 (높음) | `test-int/notify-nt32-flow.int.test.ts` ⑯ "막힘 창의 429를 실제로 받았고, 그 주소들은 다시 보내 SENT로 끝났다" 반복문 | `SesSim.send`는 막힘 창 검사를 영구 거절 검사보다 먼저 한다. 그래서 영구 거절 주소(`index % 500 === 0`)의 첫 시도가 창(가상 20~30초) 안 바퀴에 걸리면 `throttled`에 `reason: 'window'`로 남고, 다시 보낸 뒤에는 400으로 `DEAD`가 된다. 반복문은 창에서 429를 받은 모든 주소가 `SENT`이기를 요구하므로, 맞는 구현에서도 실패할 수 있다. 실제로 index 500은 17.9초에 도착하고, 백로그 때문에 25초 바퀴에 처음 시도될 수 있다. 통과 여부가 임대 차례에 달린다 | 창에서 429를 받은 주소 가운데 영구 거절 주소가 아닌 것만 `SENT`를 요구하고, 영구 거절 주소는 `DEAD`이기를 따로 단언한다(예: `rejectSet`으로 가른 뒤 단언) | 시험 |
| RV-02 (중간) | ⑰ 백로그 게이지 단언(`delivery_job_due_backlog{kind="BOOKING_CONFIRMED"}`가 파드마다 `[0]`)과 `nt32-harness.ts` `runVirtual`의 멈춤 조건 | `runVirtual`은 마지막 작업을 보낸 바로 그 바퀴에서 멈춘다(`jobsLeft === 0 && csOpen === 0`이면 `break`). 정본의 이 게이지는 '보낼 때가 지난 행 수'다(docs/observability.md §3, ADR-0109). 바퀴 앞, 곧 집을 때 값을 매기는 구현이면 마지막 바퀴의 값이 0보다 크다. 그래서 이 단언은 '비면 0을 낸다'가 아니라 '바퀴가 끝난 뒤의 나머지로 값을 매긴다'는, 계획 §4에 없는 측정 시점까지 구현에 강제한다 | 작업이 빈 뒤 빈 바퀴를 한 번 더 돌린 다음 게이지가 `[0]`인지 본다. 그러면 지금 코드처럼 집은 것이 없을 때 값을 두지 않는 결함은 그대로 잡고, 값을 언제 매길지는 구현에 맡긴다. 측정 시점을 바퀴 끝으로 정하려면 계획 §4에 먼저 적어야 한다 | 시험(무대) |
| RV-03 (중간) | `test/notify-worker-round.test.ts`(⑰ 묶음 전체) | 운영 경로 `src/main.ts`는 `fanNotifyWorker?.start()`를 부르고, 지금 `start(intervalMs = 5_000)`는 바퀴마다 `processDue`(20개, 직렬)를 부른다. 계획 §4는 `start()`가 `NOTIFY_ROUND_INTERVAL_MS`마다 `processRound`를 부르기를 요구한다. 그런데 L0·L1은 `processRound`를 직접 부르고, `start()`를 거치는 것은 CI 밖의 L2뿐이다. 구현이 `processRound`만 더하고 `start()`를 그대로 두면 L0·L1은 통과하지만 운영 파드는 R1 결함(파드당 초당 4 작업) 그대로다 | L0에 `start()`(인자 없음)를 가짜 타이머(`vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })` + `afterEach(vi.useRealTimers)`)로 돌리는 시험을 더한다. 예: 보낼 때가 된 행 120개 → 정본 간격(5초)만큼 `advanceTimersByTimeAsync`한 뒤 한 틱에 임대가 50·50·20이고 120개를 모두 보냈다, 간격 전에는 임대 0, `stop()` 뒤에는 더 돌지 않는다. 고정 대기 없이 조건으로 본다 | 시험 |
| RV-04 (낮음) | `test-sim/nt32-load.sim.test.ts` 설정 `mailRatePerSec: NT32_SES_RATE_PER_SEC`, `pods: 2`, `sesBurst: NT32_SES_RATE_PER_SEC` | L2는 실제 시계라 SES 흉내의 계정 버킷이 초당 56통(1초 몫)인데, 파드 둘이 저마다 우리 쪽 한도 56통을 가져 합이 계정 쿼터의 두 배다. 백로그를 비울 때(막힘 창 뒤 1분 재시도 몰림) 파드 둘이 한 초에 112통까지 불러 SES 속도 429(`reason: 'rate'`)를 스스로 만들고, 그것이 시도 수와 지연을 키운다. L1은 계정 버킷을 바퀴 몫(280)으로 줘서 이 일이 없다. 측정이 미달이면 코드 탓인지 무대 설정 탓인지 가르기 어렵다(정본에는 파드별 한도를 나누는 규칙이 없다) | 파드별 우리 쪽 한도를 쿼터 ÷ 파드 수로 두거나, 지금 값이 일부러 고른 무대 가정이면 그 까닭을 주석과 `scenarioArgs`에 적는다. 결과 기록의 `ses_429_rate`가 이미 따로 세므로 측정 갈래가 읽을 수 있게만 하면 된다 | 시험(측정 무대) |

**확인했으나 문제 없음**

- **판정 기준과 단언 대조(N-T32 ⑯~㉑)**: ⑯ '잃음·중복 0'은 남은 작업 0, 중복 키 2n, 같은 키 원장 두 줄 0, SES 흉내가 받은 `MessageId` 집합 = 원장 이메일 `SENT`의 집합, Solapi 흉내 접수 메시지 집합 = 원장 알림톡 집합으로 본다(두 번 보내면 흉내 쪽 ID가 하나 더 생겨 깨진다). '흡수'는 SES 창 429·Solapi 일일 한도 429·허용 IP 403을 실제로 받았는지와 그 뒤 결과로 본다(RV-01 빼고 맞다). DEAD는 영구 거절 몫과 계정 단위로 같고, 그 수만큼 CS 건 대기열 행·ops sink 열기·`notify_dead_total`이 맞는다. ⑲ 원장 비용 = 정본 단가로 시험이 따로 센 값 = 파드 지표 합이고, 예산 100%를 두 파드가 모두 본 시각 뒤로 대체 허락 요청 0·대체 원장 0·이메일 `SENT`는 계속이다(정본 §4.10.4·§14). ㉑ L2는 p99 ≤ 5분, 남은 작업 0, DEAD = 주입 몫, 비용 셋 일치, 라벨 개인정보 0을 판정한다.
- **⑳을 계획과 다르게 좁힌 것은 타당하다**: 정본 §12 '로그'는 구독 주소·이메일 주소·수신 거부 토큰만 막고 계정 ID는 남는다고 하며, §14 N-T32의 '계정·주문·전화번호 없음'은 라벨 문장이다. 워커 로그(`notify-retry`·`notify-dead`)는 주문 ID·계정 ID가 든 중복 키를 싣는다. 그래서 지표 글 전체에서 이메일·전화번호·주문 ID·계정 ID 0, 로그에서 이메일·전화번호 0을 보는 지금 단언이 정본과 맞다. 로그는 주입한 `log`로 모은 줄만 본다(워커·전송기·예산 가드·결과 보고 경로가 모두 그 `log`를 쓴다). 계획 §5 ⑳ 줄의 '로그에 주문 ID·계정 ID 없음'은 이 판단으로 대신한다(기록 때 감독이 §5를 고칠지 정한다).
- **가상 시계 흐름 정합(L1)이 실패할 수 있는가**: 무대 상수로 읽으면 파드당 채널별 우리 쪽 한도는 바퀴마다 56통이고 도착은 바퀴마다 채널별 140통이다. ① 바퀴당 20개 직렬(기준 트리, R1)이면 파드 둘이 바퀴마다 40 작업이라 백로그가 5분을 훨씬 넘는다. ② 우리 쪽 한도 거절이 시도를 세고 1분 뒤로 미루면(R2), 다시 집힐 때 그 시각에 막 도착한 행들 뒤로 밀려 또 막히고 5분 뒤로 간다. 그래서 30초 전에 처음 막힌 몫(수백 건, `SENT`의 1%를 넘음)이 5분을 넘어 p99와 '비움 5분'이 깨진다. ③ 바퀴 간격은 운영 상수 `NOTIFY_ROUND_INTERVAL_MS`를 읽고 시험이 따로 박지 않는다. 바퀴 안에서 시계가 멈추므로 바퀴 예산·동시 수는 L1이 아니라 L0 ⑰-b·⑰-c가 본다. 나눈 방식이 맞다. ⑰의 '바퀴 사이 간격 = 운영 간격' 단언은 무대 반복문이 그대로 만든 값이라 거의 늘 참이지만 해는 없다.
- **무대가 운영 클래스를 그대로 쓰는가**: `NotificationIntake`·`FanNotificationWorker`·`DrizzleFanNotifyStore`·`DrizzleNotificationIntakeWriter`·`SesMailTransport`·`SolapiSmsTransport`(토큰 버킷 포함)·`ProviderEvents`(서명 검증)·`NotifyBudgetGuard`·`DrizzleNotifyUsageLedger`·`PromNotifySignals`는 src 것이다. 대역은 SES SDK 클라이언트(`SesClientLike` 구현, 허용 목록의 클라우드 SDK), purchase notice-view·catalog·ops CS 건 sink(모두 포트 `implements`), identity 받는 사람(src `MemoryRecipientDirectory`)뿐이다. `TalliedMail`·`TalliedSms`는 진짜 전송기를 그대로 부르는 통과 감시다. 응답 모양은 운영 분류기와 맞다: SES 흉내는 `$metadata.httpStatusCode` 429·400과 `name`을 싣고 `sesFailure`가 이를 RETRYABLE·PERMANENT로 읽는다. Solapi 403·429는 `solapiFailure`가 RETRYABLE로 읽고, 403은 `'ip'`로 표시돼 `notify_solapi_ip_denied_total`로 간다. 원장 시각(`notification_dedup.created_at`·`sent_at`)은 둘 다 주입 시계에서 온다(`enqueueNotificationJob`의 `now`, 워커 `#finish`의 `now`). `as RoundWorker`는 아직 없는 메서드를 좁혀 보는 단언이고 `as unknown as`가 아니다.
- **Solapi 흉내 넓히기와 자기 시험**: by-last-digit(끝자리 0·1·2 = 30%, 대체를 막은 요청은 ATA·5000), 고장 창(ip-denied는 인증 앞 403, daily-limit은 인증 뒤 429, 둘 다 기록·보고 없음, 창 `[from, until)`), manualReports(`flushReports`가 접수 차례대로 그때 시각으로 서명)를 ⑯-s①~③이 경계(창 시작 포함·끝 제외, 인증 앞뒤 차례, 잘못된 설정 거절)까지 본다. `node --test tools/local/solapi-sim.test.mjs`: **8 통과**(2026-12-08 이 리뷰에서 돌림). 타입 선언 `.d.mts`는 본문과 같은 모양이다. 흉내가 하나뿐이라(kind 무대와 같은 파일) 짝이 깨지지 않는다.
- **L2 무효 규칙**: 예정보다 1초 [시험 가정] 넘게 늦게 넣은 도착이 1%를 넘으면 무효이고, 무효면 `pass` 없이 메모에 '무효'를 적고 시험이 실패한다(정본 §4.10.4 '부하 시험 무대' ②). 무대 세우기가 `SIM_LEAD_MS`(2분)를 넘으면 첫 도착들이 늦어 무효로 잡힌다. 도착은 앞 호출을 기다리지 않는 열린 도착이다.
- **구현에 넘긴 요구가 부당하게 묶이는가**: `processRound(now)`·상수 넷의 이름·값·`processDue` 기본 50은 계획 §4와 정본 §4.1 새 줄이 정했다. 한도 거절 미루기를 `processDue` 경로에서도 보는 것(⑱-b)은 정본이 워커 동작으로 적었으므로 맞다(작업 하나의 오류 처리에 두면 둘 다 된다). '그 바퀴 그 채널 멈춤'은 `processRound`만 본다(⑱). ⑰-c의 최대 동시 수 = 8은 정본 상수가 실제로 쓰이는지 보는 값이라 맞다. 다른 채널(문자)은 같은 바퀴에 그대로 간다는 단언(⑱)이 '채널별 멈춤'을 '바퀴 전체 멈춤'과 가른다. 대행사 429 대조군의 정확한 1분(⑱-b)은 지금 코드와 정본 §4.6 첫 간격 그대로다. 백로그 게이지만 RV-02다.
- **고정 대기·내부 모킹**: L0는 가짜 시계만 쓴다. `GatedMail`의 `setImmediate`는 시간 대기가 아니라 겹치게 하려는 양보 한 번이다. 저장소는 src 메모리 어댑터를 상속해 임대 호출만 세는 통과 감시이고, 업무 로직(domain·application)은 바꾸지 않았다. L2의 `setTimeout`은 실제 시간 측정의 도착 일정과 조건 확인 주기(5초, 끝 시각 있음)라 측정 파일에서 허용된다. `skip`·`only`·타입 탈출(`as unknown as`·`as any`)은 없다.
- **조용한 통과 막기**: L1은 `beforeAll`이 실패하면 파일이 실패로 끝나고 0개 통과가 아니다. L1은 `test-int/**/*.int.test.ts`라 CI `ci-node` core 통합 단계가 돈다(TA-V15). L2 설정(`vitest.sim.config.mjs`, `passWithNoTests: false`)과 `tsconfig.json` `include`의 `test-sim`은 구현 몫이다(계획 §4·'실패 확인' 메모).
- **기준 트리 실패 다시 보기**: `corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-worker-round.test.ts`(이 폴더, 제품 코드는 기준 그대로, 2026-12-08 13:19): **6 실패**. ⑰-a·⑰-b·⑰-c·⑱은 `processRound is not a function`, ⑰-d는 상수 넷이 `undefined`, ⑱-b는 대조군 단언을 지난 뒤 '우리 쪽 한도 거절이 시도 수를 썼다(R2): expected 1 to be 0'이다. '실패 확인' 절의 수와 까닭이 맞다.

#### 다시 보기(리뷰 반영 `9c7fb8043`)

같은 리뷰 담당이 리뷰 반영 커밋 `9c7fb8043`의 `services` 바뀐 부분만 다시 봤다(2026-12-08).

**판정: 시험 고정(고정 커밋 `9c7fb8043`).** RV-01~RV-04 모두 닫힘. L1은 이번에도 돌리지 않고 읽기로 봤다. **L1은 구현 게이트(또는 CI `ci-node` core 통합 단계)에서 처음 돌고, L2는 측정 갈래가 돈다.**

| RV | 판정 | 근거 |
| --- | --- | --- |
| RV-01 | 닫힘 | ⑯이 창에서 429를 받은 주소를 둘로 나눈다. 영구 거절 주소(`index % 500 === 0`)가 아닌 주소는 `SENT`를 요구하고, 그런 주소가 하나 이상인지도 본다. 영구 거절 주소는 `DEAD`이고 `SENT`가 아닌지를 따로 단언한다. 이제 임대 차례와 상관없이 맞는 구현이면 통과한다 |
| RV-02 | 닫힘 | `runVirtual`은 작업과 열린 CS 건이 다 빈 뒤 빈 바퀴를 한 번 더 돌리고 멈춘다. ⑰은 마지막 바퀴가 비운 시각보다 뒤인지, 그 바퀴에 남은 작업이 0인지 본 다음 게이지 `[0]`을 본다. 그래서 값을 언제 매기는지는 구현이 정하고, 집은 것이 없을 때 값을 두지 않는 지금 결함(`if (bookingDue > 0)`)은 그대로 잡힌다. `runReal`은 비운 뒤 운영 바퀴 간격 + 확인 주기만큼 한 번 기다린다. 실제 시계 측정 파일이라 허용된다 |
| RV-03 | 닫힘 | L0에 새 시험 ⑰-e가 생겼다. `setInterval`·`clearInterval`만 가짜로 바꾸고 `afterEach(vi.useRealTimers)`로 되돌린다. `start()`를 인자 없이 부르면 정본 간격 1ms 전까지는 집기 0이고, 한 틱 뒤에는 50·50·20을 집어 120개를 모두 보내며, `stop()` 뒤에는 간격이 세 번 지나도 더 집지 않는다. 기다림은 조건 확인(`expect.poll`, 상한 3초)이고 고정 대기가 아니다. 기준 트리 실패를 다시 돌려 봤다: `corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-worker-round.test.ts` **7 실패**. ⑰-e는 `expected [ { limit: 20, got: 20 } ] to deeply equal [ { limit: 50, got: 50 }, …(2) ]`로 실패한다(지금 `start()`가 틱마다 `processDue` 20개를 부른다). 나머지 여섯은 앞과 같은 까닭이다. 참고(지적 아님): 이 시험은 바퀴 타이머가 `setInterval`이라고 가정한다. 지금 `start()`도 `setInterval`이므로 구현이 타이머 방식을 그대로 두면 된다. 재귀 `setTimeout`으로 바꾸려면 먼저 시험 이의로 올린다 |
| RV-04 | 닫힘 | L2의 파드별 우리 쪽 한도를 쿼터 ÷ 파드 수(`Math.floor(56 / 2) = 28`)로 두고, 까닭과 [시험 무대 가정]을 주석과 `scenarioArgs`에 적었다. 파드 둘을 합해 초당 56통이라 계정 버킷(1초 몫 56)과 맞는다. 도착(이메일 초당 28통)보다 크므로 평상시 처리량이 막히지 않는다 |

## 시험 결과

구현 담당 `claude-lanecs-f069l-impl`(2026-12-08). 고정 시험(`9c7fb8043`)과 흉내 파일은 고치지 않았다. **시험 이의: 없음.**

**구현(§4)**

- 워커: `FanNotificationWorker.processRound(now)`를 더했다. 바퀴 앞에서 CS 건 대기열을 한 번 비우고, `NOTIFY_LEASE_BATCH`개씩 이어 집어 묶음마다 `NOTIFY_SEND_CONCURRENCY`개 줄로 함께 보낸다. 집은 행이 한 묶음보다 적거나, 주입한 시계로 잰 바퀴 시간(`NOTIFY_ROUND_BUDGET_MS`)을 다 썼거나, 한 묶음을 통째로 막힌 전송기 몫이라 미뤘으면 멈춘다(마지막 조건은 막힌 바퀴가 밀린 행 전체를 집었다 미루는 쓰기를 막는다). 바퀴 시간을 다 써 손대지 않은 행은 임대만 풀어 시도 수·다음 시각을 그대로 둔다. `start()`는 `setInterval`로 `NOTIFY_ROUND_INTERVAL_MS`마다 `processRound`를 부른다(⑰-e). `processDue`는 남기고 기본 집기를 `NOTIFY_LEASE_BATCH`로 맞췄다(차례로 보내기는 그대로).
- 상수 넷은 `domain/fan-notify.ts`에 두고 notify 공개 면(`index.ts`)으로 내보낸다. 미룸 1초는 같은 파일의 `NOTIFY_LOCAL_LIMIT_DEFER_MS`(공개 면 밖). 값은 정본 §4.1 '부하를 받는 워커 바퀴'를 따른다.
- 우리 쪽 한도 거절: 전송기 토큰 버킷 거절을 `MailLocalRateLimited`·`SmsLocalRateLimited`(각각 `MailTransportError`·`SmsTransportError`의 하위 클래스, 분류는 지금처럼 `RETRYABLE`·429라 기존 `GAT-250 B3` 단언 그대로)로 던지고, 워커는 작업 하나의 오류 처리에서 `isLocalRateLimited`로 갈라 시도 수·상태를 두고 1초 뒤로 미룬다(⑱-b, `processDue`에도 맞다). 이메일 실패 지표·알림톡 응답 지표도 세지 않는다(대행사를 부르지 않았다). `processRound`는 그 바퀴에서 그 전송기(이메일 / 문자·알림톡은 같은 문자 대행 한도)를 더 부르지 않고 남은 몫을 임대만 풀어 1초 뒤로 둔다(⑱). 대행사가 실제로 준 429·5xx는 §10 그대로다.
- 백로그 게이지: `processRound`는 바퀴마다 그 바퀴에 집은 예매 확정 행 수를 `delivery_job_due_backlog{kind="BOOKING_CONFIRMED"}`로 내고, 집은 것이 없으면 0을 낸다(⑰). `processDue`도 0을 낸다.
- 측정 설정: `services/core-svc/vitest.sim.config.mjs`(새, `test-sim/**/*.sim.test.ts`, 파일 병렬 끔, CI 밖)와 `package.json` `"sim"`. `tsconfig.json` `include`에 `test-sim`을 더했다(queue-svc와 같다). 그래서 `pnpm typecheck`가 L2 파일도 본다.
- 문서: `docs/security/asvs/notify.md` 구현 상태 한 줄(F-06-9-load).

**게이트(이 PC가 바빠 단일 파일·패키지 단위로 돌림, 2026-12-08)**

| 명령 | 결과 |
| --- | --- |
| `corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-worker-round.test.ts` | **7/7 통과**(⑰-a~⑰-e·⑱·⑱-b) |
| `corepack pnpm --filter @peaket/core-svc exec vitest run test/booking-confirmed- test/internal-notify-ticket.http.test.ts test/notification-sender.test.ts test/notify- test/webhook-dispatcher.test.ts` | 43파일 중 41 통과, **244/246**. 실패 둘: ① `internal-notify-ticket.http.test.ts` O-T48 ①이 5초 시간 초과(PC 부하) → 그 파일만 다시 돌려 **5/5 통과**. ② `notify-provider-sms-fallback.test.ts` N-T29 ⑥-f가 `Solapi 흉내 설정 webhookKeyHex가 없다`로 실패: 흉내(`tools/local/e2e/solapi-sim.mjs`)가 `9fa6eef26`(CIFIX-ql-2026-12-08)에서 설정 이름을 `webhookKeyHex`로 바꿨는데 이 시험은 아직 `webhookSecret`을 넘긴다. 흉내 설정 검사에서 나는 실패라 이 구현과 무관하고(기존 결함), 시험 파일이라 고치지 않았다(감독에게 넘김) |
| `node --test tools/local/solapi-sim.test.mjs` | **8/8 통과** |
| `corepack pnpm --filter @peaket/core-svc exec tsc --noEmit -p tsconfig.json`(`test-sim` 포함) | 오류 0 |
| `pnpm lint` | 통과(종료 0) |
| `python -X utf8 tools/doc-check/check_all.py` | 통과(오류 0, 경고 15 — 모두 이 묶음 밖이거나 예정 문서 경고) |

- **돌리지 않음**: L1 `test-int/notify-nt32-flow.int.test.ts`(감독이 Docker 줄에서 따로 돌린다), L2 `test-sim/nt32-load.sim.test.ts`(측정 갈래 몫, `SIM_SECONDS=60` 스모크도 Docker라 하지 않음).
- **측정 갈래에 넘길 명령**: `corepack pnpm exec turbo run build --filter=@peaket/core-svc^...` → `bash D:/ticketpass-locks/lock.sh take docker-all <태그>` → `corepack pnpm --filter @peaket/core-svc sim nt32-load`(짧은 확인 `SIM_SECONDS=60 …`, 판정은 15분 실행만) → 끝나면 drop. 결과는 `.cache/peaket-poc/out/<날짜>-nt32-load-rN.json`·`plan.jsonl`.
- **측정 전에 알아 둘 것(L-Q1)**: 정본 바퀴 규칙대로 막히면 그 바퀴에 그 전송기를 멈추므로, 실제 시계에서 파드 하나·전송기 하나가 바퀴(5초)마다 내는 양은 대략 '버킷 용량(1초 몫) + 그 바퀴 동안 다시 찬 몫'이다. L2 무대의 파드별 한도는 초당 28통이라 파드 둘이 합쳐 이메일 초당 약 11~17통에 그칠 수 있고, 도착(이메일 초당 28통)보다 적어 15분 동안 백로그가 쌓일 수 있다. 미달이면 코드 결함이 아니라 L-Q1(바퀴 간격·버킷 용량·파드 수 값)로 연다.
- **후속 제안(범위 밖)**: 미룬 작업·임대 풀기는 작업마다 `saveJob` 한 번이다(막힌 바퀴에 파드당 최대 한 묶음 남짓). `DrizzleFanNotifyStore.leaseDueJobs`도 집은 행마다 UPDATE를 한다. 부하 측정에서 DB가 병목으로 보이면 묶음 UPDATE 하나로 바꾸는 몫을 연다. 백로그 게이지는 '이 바퀴에 집은 수'라 바퀴가 일찍 멈추면 실제 밀린 행보다 작다. 정본 뜻(보낼 때가 지난 행 수)대로 세려면 저장소 세기 질의가 필요하다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-lanecs-f069-plan | claude-opus-5-5 | 2026-12-08T09:55:00+09:00 | 2026-12-08T10:30:00+09:00 |
| test | claude-lanecs-f069l-test | claude-opus-5-5 | 2026-12-08T11:30:00+09:00 | 2026-12-08T12:45:00+09:00 |
| review | claude-lanecs-f069l-test-review | claude-opus-5-5 | 2026-12-08T13:00:00+09:00 | 2026-12-08T13:30:00+09:00 |
| test | claude-lanecs-f069l-test (review-fix RV-01~04) | claude-opus-5-5 | 2026-12-08T13:15:00+09:00 | 2026-12-08T13:35:00+09:00 |
| review | claude-lanecs-f069l-test-review (다시 보기, 시험 고정) | claude-opus-5-5 | 2026-12-08T13:36:00+09:00 | 2026-12-08T13:45:00+09:00 |
| impl | claude-lanecs-f069l-impl | claude-opus-5-5 | 2026-12-08T14:15:00+09:00 | 2026-12-08T14:45:00+09:00 |

## 열린 질문·막는 것

- **L-Q1 바퀴 값 [가정]**: notify §4.1 새 줄의 바퀴 5초·한 번 50개·바퀴 예산 4초·동시 8개·한도 거절 1초 미룸은 [가정]이다. L2가 p99를 못 맞추면 값을 바꾸거나 파드 수(values)를 늘리는 별도 몫을 연다. 소유자가 다른 값을 원하면 구현 전에 정본 줄을 고친다.
- **L-Q2 L2 판정이 미달일 때**: ADR-0418·05-portfolio-scope §7은 '유효한 미달 판정도 끝으로 볼지'를 소유자 결정 대기로 둔다. 미달이면 GAT-252 줄은 체크하지 않고 꼬리에 수치를 적는다.
- **L-Q3 상대 경로 가져오기**: §3 끝. `CLAUDE.md` 목록 한 줄은 감독이 더한다.
- 막는 것 없음. 실제 SES·Solapi(T4, OPEN[58])는 이 묶음 밖이다.

## 기록과 다음

- **감독 기록(지금 할 수 있음)**: §1.1의 CI 실행 47914074349(develop `c0e2baea9`, node 잡 성공, `notify-cs-case-queue.int` 3/3·`sale-eligibility.int` 23/23)로 BUILD_ORDER F-06-9 행 비고와 GAT-252 단계 줄 꼬리의 'PostgreSQL 통합 2파일(Docker 창)'을 닫는다.
- **다음**: 시험 담당(L0·L1·흉내 넓히기·L2 파일 작성) → 시험 리뷰(고정) → 구현(§4) → L1 통과 확인 → 측정 갈래에 L2 넘김(명령 §7, 결과는 예정 문서 `docs/review/measurements/F-06-9-nt32.md`와 성능 장부 실행 기록) → 유효 통과면 GAT-252 꼬리에서 'N-T32 2.5만 건 부하(T2)'를 닫는다.
- 이 계획 커밋이 바꾼 정본: notify §4.1 새 줄 '부하를 받는 워커 바퀴', §4.10.4 '부하 시험' 글의 '1만 건' 바로잡기와 새 줄 '부하 시험 무대'.

- 기록(감독 `claude-lane-cs-supervisor`, 2026-12-08T14:52~15:10+09:00): R-965. 감독 Docker 통합 L1 `test-int/notify-nt32-flow.int.test.ts` 4/4(306초, 실제 PostgreSQL). L2 15분 실측은 측정 갈래에 넘긴다.
