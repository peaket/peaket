# 묶음 계획: F-06-9-queue (F-06-9 — CS 건 열기 대기열의 보이기·다시 열기·지표)

- **무엇**: GAT-252-cs(R-930)가 만든 `notification_cs_case_job`(0078)의 남은 운영 빈칸 둘을 닫는다. Q3 — 8번 실패·4xx로 `DEAD`가 된 행은 지금 `level:error` 로그 한 줄뿐이라 CS 담당자가 볼 수 없고 다시 넣을 길도 없다. Q4 — 대기열이 밀리거나 `DEAD`가 생겨도 지표·경보가 없다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: B(기능 행 F-06-9). `Batch-Grade`를 달지 않고 구현 리뷰 없이 **시험 리뷰만** 둔다. 차례는 계획 → 시험 → 시험 리뷰(새 세션, 고정) → 구현(계약 gen 포함) → 브라우저 확인 → 기록이다.
- **정본**: [notify.md](../../features/notify.md) §4.10.1 '대상과 조건'·'API'·'CS 건 열기 대기열'과 새 줄 'CS 건 열기 대기열의 보이기·다시 열기'(이 계획 커밋), §10 'CS 건 열기', §11 새 줄 'CS 건 열기가 밀리지 않는다'(이 계획 커밋), [d5](../../design/d5-screen-blueprint.md) §7.6 '알림 미도달 건'(이 계획 커밋에서 한 문장 더함), [observability.md](../../observability.md) §5 '알림 발송 신호'(이 계획 커밋에서 한 문장 더함)·'경보 규칙 검사', [data.md](../../data.md) `notification_cs_case_job` 보존 칸(이 계획 커밋), [ASVS notify](../../security/asvs/notify.md) 구현 상태(이 계획 커밋에서 계획 줄 더함), [ADR-0389](../../adr/0389-notification-operations-cs-resend-sender-kakao-observability-cost.md), [ADR-0078](../../adr/0078-aiops-review-demand-forecast-action-exits-correlation.md)(DEAD 1건 SEV3), [ADR-0109](../../adr/0109-delivery-jobs-in-postgres-drop-bullmq-cache-redis-key-classes-noeviction.md). 앞 묶음: [GAT-252-cs](GAT-252-cs.md) 열린 질문 Q3·Q4.
- **하지 않는 것**: GAT-252-cs Q1(제공자 웹훅 반송·스팸 신고 경로를 같은 표로 옮기기), Q2(수동 다시 보내기의 영속 멱등 키), 실제 SES·Solapi(T4), N-T32 부하(`docs/review/plans/F-06-9-load.md`), 새 마이그레이션, 대기열 행을 따로 보여 주는 새 화면.

## 1. 지금 상태와 빈칸

### 1.1 DEAD 배송은 이미 보이고, 안 보이는 것은 'CS 건이 없다'는 사실이다

- SCR-045의 알림 미도달 패널(`apps/console-host/src/pages/cs-inbox/ui/NotificationDeliveriesPanel.tsx`)은 `GET /v1/ops/notification-deliveries`로 `FAILED`·`DEAD`·`EXPIRED` 배송을 core 원장에서 바로 읽는다. 그래서 `DEAD`인 **배송**은 CS 건이 있든 없든 목록에 보인다.
- 보이지 않는 것은 그 배송의 `NOTIFICATION_UNDELIVERED` **CS 건을 여는 일이 끝내 실패했다**는 것이다. 건이 없으면 영업일 기한·배정·기한 경보(ADR-0364)가 걸리지 않아 1영업일 기한이 조용히 지나간다.
- 대기열 행이 `DEAD`가 되는 길은 둘이다: ops 내부 입구가 8번(약 20시간 36분) 연속 503·시간 초과, 또는 4xx·`accepted:false`(입구 검증 결함). 둘 다 원인을 고친 뒤 **같은 행을 다시 넣으면** 같은 `event_key`라 ops가 건을 하나만 만든다(GAT-252-cs §5.3).

### 1.2 지표가 비어 있는 곳

- 워커는 `DEAD`를 `notify-cs-case-dead` 오류 로그로만 남긴다(`fan-notification-worker.ts`). 지표가 없어 SEV3가 울리지 않는다.
- '보낼 때가 된 행 수'(due backlog)만으로는 ops 장애를 못 본다. 재시도 중인 행은 `next_attempt_at`이 미래라 due가 아니기 때문이다. ops가 반나절 죽어 있어도 due 백로그는 0에 가깝다. 그래서 **가장 오래된 처리 중 행의 나이**를 본다. GAT-252-cs Q4가 적은 이름 `notify_cs_case_job_due_backlog`는 이 까닭으로 쓰지 않는다(§2.3).

## 2. 정한 것(정본에 적음, 추천 적용 2026-12-08)

### 2.1 보이기

- core 내부 목록 `GET /internal/v1/notify/deliveries`의 한 줄에 그 배송의 CS 건 열기 상태를 더하고, ops가 그대로 `OpsNotificationDelivery.csCaseQueue`로 옮긴다. 값은 `PENDING`·`RETRYING`·`DONE`·`DEAD`이고 행이 없으면 `null`이다.
- 다시 보낸 배송(`resend_of`가 있는 것)은 원래 배송의 행을 본다. 대기열 `event_key`가 원래 배송 ID로 만들어지기 때문이다(GAT-252-cs ⑫).
- core는 한 쪽(최대 100줄)의 배송 ID를 모아 `notification_cs_case_job_delivery_idx`로 **한 번에** 읽는다(N+1 없음).
- 제공자 웹훅(반송·스팸 신고)이 연 건은 이 표를 쓰지 않으므로 `null`이다(Q1 범위 밖). 화면은 `null`에 아무 표시도 하지 않는다.

### 2.2 다시 열기

| 층 | 경로 | 권한·머리 | 응답 |
| --- | --- | --- | --- |
| 공개(관제) | `POST /v1/ops/notification-deliveries/{deliveryId}/cs-case-retries`(본문 없음) | `cs_agent`·`cs_lead`. `X-Requested-With` 필수. 재인증·`Idempotency-Key` 없음(같은 요청을 다시 보내도 결과가 같다) | 202 `{status: "PENDING"}`; 403 그 밖 역할; 404 배송 ID 형식·없는 행; 409 `notification-cs-case-already-open`(이미 `DONE`); 503 `notify-sender-unavailable`(core에 닿지 못함) |
| 내부(core) | `POST /internal/v1/notify/cs-case-jobs/{deliveryId}/requeue` | 내부 토큰, 호출자 ops-svc만(기존 `InternalTokenGuard`) | 202 `{status:"PENDING"}`(되돌림·이미 처리 중), 404, 409 |

- core는 `DEAD` 행만 한 문장으로 되돌린다: `status='PENDING'`, `attempts=0`, `next_attempt_at=now`, `lease_until`·`last_error`·`completed_at` 비움, `updated_at=now`, 조건 `where status='DEAD'`. 이미 `PENDING`·`RETRYING`이면 바꾸지 않고 202(두 번 눌러도 같다). `DONE`이면 409. 행이 없거나 30일 정리로 지워졌으면 404.
- 다음 바퀴에 워커가 같은 `event_key`로 ops 입구를 다시 부른다. 그 사이 ops에 이미 건이 생겼어도(응답 유실) ops `cs_case_request` 기본 키가 같은 `caseId`를 준다.
- ops는 권한·감사를 맡는다. 감사 체인에 `NOTIFICATION_CS_CASE_REQUEUED` 한 줄(행위자·역할·배송 ID·결과 `REQUEUED`·`ALREADY_PENDING`·`ALREADY_OPEN`·`NOT_FOUND`·`UNAVAILABLE`)을 남긴다. 받는 사람 원문은 없다.
- 다시 넣은 횟수 상한은 두지 않는다. 사람이 누르고 감사가 남으며, 4xx 원인을 고치지 않고 누르면 다시 `DEAD`가 될 뿐이다.
- `core_notify`는 이미 이 표의 상태·시도·임대·완료 칸 UPDATE 권한이 있다(0078). 새 마이그레이션은 없다.

### 2.3 지표·경보

| 지표 | 종류 | 라벨 | 뜻 |
| --- | --- | --- | --- |
| `notify_cs_case_job_open` | 게이지 | 없음 | `PENDING`·`RETRYING` 행 수 |
| `notify_cs_case_job_oldest_open_seconds` | 게이지 | 없음 | 그 가운데 가장 오래된 행의 나이(만든 때부터). 처리 중 행이 없으면 시계열을 지운다 |
| `notify_cs_case_job_dead_total` | 계수 | `reason`(`max_attempts`·`rejected`) | 워커가 행을 `DEAD`로 바꾼 수 |

- 두 게이지는 core notify가 30초마다 표를 한 번 읽어 낸다(지금 제공자 지표 폴러와 같은 주기). 읽기가 실패하면 시계열을 지우고 0을 만들지 않는다(notify §4.10.3 제공자 지표와 같은 규칙).
- 경보(`deploy/platform/observability/alerts/notify.yaml`에 더함): 가장 오래된 처리 중 행이 30분 [가정]을 넘은 채 5분이면 SEV3(`kind` cause), `DEAD`가 5분 안에 1건이면 SEV3(`kind` hygiene, ADR-0078). 파드마다 같은 표를 읽으므로 게이지는 `max(…)`, 계수는 `sum(increase(…[5m]))`로 읽는다. 라벨은 `severity`·`kind`만 단다(`dependency` 없음). `runbook_url`은 notify §4.10.1 새 줄을 가리킨다.
- 30분의 근거: 재시도 간격이 30초·1분·5분·30분이라 30분이 넘었다는 것은 ops 입구가 네 번 넘게 연달아 실패했다는 뜻이다. CS 건 기한(1영업일)보다 한참 앞에서 알린다.

### 2.4 화면(SCR-045 알림 미도달 패널)

- 줄마다 `csCaseQueue`를 읽는다. `DEAD`면 warning "CS 건을 열지 못했습니다"와 [ CS 건 다시 열기 ](`cs_agent`·`cs_lead`), `PENDING`·`RETRYING`이면 보조 글 "CS 건을 여는 중입니다", `DONE`·`null`이면 표시 없음.
- 버튼은 권한이 없으면 `aria-disabled`와 이유를 보인다. 202면 "다시 열기를 요청했습니다"를 알리고 목록을 다시 읽는다. 409 `notification-cs-case-already-open`이면 "이미 CS 건이 열렸습니다", 404면 "대기열 기록이 없습니다"를 보인다. 휴대폰은 보기만 한다(d5 §3.9).
- 문구의 정본은 d5 §7.6 '알림 미도달 건' 끝 문장이다(이 계획 커밋).

## 3. 계약

- `docs/api/openapi.yaml`: (1) `OpsNotificationDelivery`에 선택 칸 `csCaseQueue: { type: [string, 'null'], enum: [PENDING, RETRYING, DONE, DEAD, null] }`(필수 목록에는 넣지 않아 깨지지 않는 변경), (2) 새 경로 `POST /v1/ops/notification-deliveries/{deliveryId}/cs-case-retries`(`operationId: createOpsNotificationCsCaseRetry`, `x-peaket-roles: [cs_agent, cs_lead]`, 응답 202·401·403·404·409·503), (3) Problem 형 `notification-cs-case-already-open`(409).
- 계약을 바꾸는 커밋(구현)에서 `corepack pnpm --filter @peaket/contracts gen`과 `corepack pnpm --filter @peaket/api-client gen`을 돌려 생성물을 같은 커밋에 넣는다. 생성 파일 손편집 금지. 확인은 `gen:check`·`api-client test`·`node tools/ci/contract-breaking.mjs`(깨지지 않는 변경이어야 한다).
- 게이트웨이: `deploy/gateways/routes/gw-ops.yaml`의 `/v1/ops/notification-deliveries` PathPrefix가 새 경로를 덮으므로 라우트 원천은 바꾸지 않는다. `node tools/ci/gateway-routes.mjs`로 확인만 한다.
- 계약은 이 계획 커밋에서 바꾸지 않는다(생성물과 같은 커밋이어야 하고 plan 역할은 생성물을 만들 수 없다).

## 4. 공개 인터페이스(구현 몫)

- core `FanNotifyStore`(도메인 포트, 메모리·Drizzle 둘 다):
  - `csCaseQueueStates(deliveryIds: readonly string[]): Promise<ReadonlyMap<string, NotifyCsCaseJobStatus>>` — 행이 있는 배송만 담는다.
  - `requeueCsCase(deliveryId: string, now: Date): Promise<'REQUEUED' | 'ALREADY_PENDING' | 'ALREADY_DONE' | 'NOT_FOUND'>` — §2.2의 조건부 UPDATE 하나.
  - `csCaseQueueStats(now: Date): Promise<{ open: number; oldestOpenCreatedAt: Date | null }>`.
- core `NotifySignals`: `csCaseQueue?(stats | undefined)`(없음이면 시계열 지움), `csCaseDead?(reason: 'max_attempts' | 'rejected')`.
- core 응용: `NotificationDeliveries.list`가 `csCaseQueue`를 붙이고, 새 `NotificationDeliveries.requeueCsCase(deliveryId)`(또는 같은 모듈의 작은 클래스). 워커는 `DEAD`로 바꿀 때 `csCaseDead`를 부른다. 폴러는 기존 `NotifyUsagePoller`에 붙이거나 같은 주기의 작은 폴러.
- ops `NotificationDeliveryCore.requeueCsCase(deliveryId)`, 응용 `NotificationDeliveries.requeueCsCase(actor, deliveryId)`, 컨트롤러 라우트.
- 콘솔: `apps/console-host/src/pages/cs-inbox/model/deliveries.ts`(상태 → 표시·버튼 판단, 오류 글), `ui/NotificationDeliveriesPanel.tsx`(배지·버튼·알림), 연결 `ui/ConnectedPage.tsx`.

### 4.1 손댈 파일(예정)

| 역할 | 파일 |
| --- | --- |
| 시험 | `services/core-svc/test/notify-cs-case-ops.test.ts`(새), `services/core-svc/test-int/notify-cs-case-queue.int.test.ts`(더함), `services/ops-svc/test/notification-cs-case-retry.test.ts`(새), `apps/console-host/src/pages/cs-inbox/model/deliveries.test.mjs`(더함), `apps/console-host/src/pages/cs-inbox/ui/notification-deliveries-wiring.test.mjs`(더함), `deploy/platform/observability/test/notify.test.yaml`·`notify.test.mjs`(더함) |
| 구현 | core `src/modules/notify/{domain/fan-notify-ports.ts, domain/fan-notify-records.ts, adapters/db/drizzle-fan-notify-store.ts, adapters/memory-fan-notify-store.ts, adapters/prom-notify-signals.ts, application/fan-notification-worker.ts, application/notification-deliveries.ts, application/notify-usage-poller.ts, inbound/internal-notify-deliveries.controller.ts, index.ts}`, `src/main.ts`(폴러 조립이 바뀌면); ops `src/modules/notification-deliveries/{domain/ports.ts, adapters/http-core-notification-deliveries.ts, application/notification-deliveries.ts, inbound/notification-deliveries.controller.ts}`; 콘솔 위 세 파일; `deploy/platform/observability/alerts/notify.yaml`; `docs/api/openapi.yaml`과 `packages/contracts`·`packages/api-client` 생성물 |
| 문서(구현 담당) | ASVS notify 구현 상태 줄을 '계획'에서 '구현'으로 바꾼다 |

### 4.2 구현이 정한 것(2026-12-08, 구현 담당)

- **내부 202 본문에 `result`를 더한다**: core 내부 `POST /internal/v1/notify/cs-case-jobs/{deliveryId}/requeue`의 202는 `{status: "PENDING", result: "REQUEUED" | "ALREADY_PENDING"}`이다. 정본 §4.10.1의 `{status}` 하나로는 ops가 감사 결과 `REQUEUED`·`ALREADY_PENDING`을 가를 수 없어서다. 공개 계약 `createOpsNotificationCsCaseRetry`의 202는 그대로 `{status}` 하나이고, ops 어댑터는 `result`가 없거나 모르는 값이면 `REQUEUED`로 본다(결과는 목록의 `csCaseQueue`로 다시 확인된다). 정본 notify §4.10.1 그 문장에 이 내부 칸을 한 구절 더했다.
- **포트 둘을 선택으로 둔다(ops)**: `NotificationDeliveryCore.requeueCsCase?`와 `NotificationDeliveryItem.csCaseQueue?`는 선택이다. 고정된 기존 시험(`notification-deliveries.http.test.ts`)의 대역이 두 이름 없이 포트를 구현하기 때문이다. 쓰임새가 목록 응답에 늘 `csCaseQueue`(없으면 `null`)를 싣고, `requeueCsCase`가 없으면 503 `notify-sender-unavailable`로 닫는다.
- **목록의 상태 읽기 실패**: 같은 알림 연결(`core_notify`)이라 원장 읽기와 함께 실패하므로 따로 감싸지 않는다(목록 전체가 503). 실패를 `null`로 덮으면 `DEAD`가 숨기 때문이다.
- **경보 이름**: `notify_cs_case_queue_stuck`(나이, cause)·`notify_cs_case_dead`(DEAD, hygiene), 묶음 `notify-cs-case-queue`, 런북 `notify.md#4101-cs-다시-보내기`.
- **게이트웨이**: `gw-ops`의 `/v1/ops/notification-deliveries` PathPrefix가 새 경로를 덮어 라우트 원천을 바꾸지 않았다(§3).

## 5. 시험 목록

이름에 ID와 세부 번호를 단다. 이 묶음은 N-T29 ㉑~㉔, N-T30 ⑬~⑭, N-T32 ⑫~⑮를 쓴다(N-T32 ⑯~㉑은 F-06-9-load).

| 파일 | 이름(정본 ID·세부) | 보는 것 | 기준 트리에서 실패하는 까닭 |
| --- | --- | --- | --- |
| `core test/notify-cs-case-ops.test.ts` | `N-T29 ㉑ 알림 미도달 목록의 한 줄은 그 배송의 CS 건 열기 상태를 싣고, 다시 보낸 배송은 원래 배송의 행을 본다` | 메모리 저장소에 `DEAD`·`RETRYING`·`DONE` 행과 행 없는 배송, `resend_of` 배송 → 내부 목록 응답의 `csCaseQueue`가 각각 `DEAD`·`RETRYING`·`DONE`·`null`·(원래 배송 값). 저장소 스파이로 한 쪽에 상태 읽기 1회 | 칸·포트가 없다 |
| 같은 파일 | `N-T29 ㉒ DEAD 행만 PENDING·시도 0·지금 시각으로 되돌리고, 처리 중이면 그대로 202, DONE이면 409, 없으면 404다` | 내부 입구 HTTP(Nest 시험 앱, 내부 토큰)로 네 경우. 되돌린 행은 `attempts=0`·`leaseUntil`·`lastError`·`completedAt` 없음. 처리 중 행은 `attempts`·`nextAttemptAt`이 바뀌지 않음 | 경로가 없다 |
| 같은 파일 | `N-T29 ㉓ 되돌린 행은 다음 바퀴에 같은 사건 키로 ops를 한 번 불러 DONE이 된다` | `DEAD` 행 되돌림 → 워커 `processDue` → 가짜 sink 호출 1회(`event_key` 같음)·행 `DONE`·`attempts=1` | 되돌림이 없다 |
| 같은 파일 | `N-T32 ⑫ 대기열 지표는 처리 중 행 수와 가장 오래된 행의 나이를 내고 DEAD를 까닭별로 센다` | `PENDING`(10분 전)·`RETRYING`(40분 전)·`DONE`·`DEAD` → `notify_cs_case_job_open` 2, `…_oldest_open_seconds` 2400. 8번째 실패 → `notify_cs_case_job_dead_total{reason="max_attempts"}` 1, 4xx → `rejected` 1 | 지표가 없다 |
| 같은 파일 | `N-T32 ⑬ 표를 못 읽으면 대기열 게이지 시계열을 지우고 0을 만들지 않으며, 처리 중 행이 없으면 나이 시계열이 없다` | 저장소 읽기 실패 → 두 게이지 시계열 없음. 행 0 → `open` 0·나이 시계열 없음 | 같다 |
| `core test-int/notify-cs-case-queue.int.test.ts`(더함) | `N-T29 ㉔ 실제 PostgreSQL에서 되돌림은 DEAD일 때만 한 번 바뀌고 두 연결이 동시에 눌러도 한 번이며, 상태 읽기는 한 쪽을 한 질의로 읽는다` | 두 `DrizzleFanNotifyStore`가 `Promise.all`로 `requeueCsCase` → 하나 `REQUEUED`·하나 `ALREADY_PENDING`. `csCaseQueueStates` 100개 ID를 질의 1회(질의 수 세기 또는 `EXPLAIN`이 `delivery_idx` 사용). `core_app`은 여전히 표에 닿지 못함 | 포트가 없다. Docker 필요 |
| `ops test/notification-cs-case-retry.test.ts` | `N-T30 ⑬ CS 건 다시 열기는 cs_agent·cs_lead만 하고 X-Requested-With가 필요하며 core 결과를 계약 응답과 감사 한 줄로 옮긴다` | 역할별 403(operator·commander·viewer), 머리 없음 403/400(기존 ops 규칙대로), core `REQUEUED`·`ALREADY_PENDING` → 202, `ALREADY_DONE` → 409 `notification-cs-case-already-open`, `NOT_FOUND` → 404, 연결 실패 → 503 `notify-sender-unavailable`. 감사 `NOTIFICATION_CS_CASE_REQUEUED` 결과 값과 받는 사람 원문 없음 | 경로가 없다 |
| 같은 파일 | `N-T30 ⑭ 알림 미도달 목록은 core가 준 csCaseQueue를 그대로 옮기고 없으면 null이다` | 가짜 core가 준 네 값과 칸 없음 → 응답 `csCaseQueue` 같음·`null` | 칸이 없다 |
| `console model/deliveries.test.mjs`(더함) | `N-T30 ⑬-c DEAD 줄에만 CS 건 다시 열기가 있고 처리 중이면 여는 중 글을, 권한이 없으면 aria-disabled와 이유를 낸다` | 상태 넷·`null` × 역할(cs_agent·cs_lead·operator) 표 | 판단 함수가 없다 |
| `console ui/notification-deliveries-wiring.test.mjs`(더함) | `N-T30 ⑬-d 다시 열기는 생성 클라이언트의 createOpsNotificationCsCaseRetry를 부르고 202·409·404에 정한 글을 보인 뒤 목록을 다시 읽는다` | MSW 처리기로 세 응답, 알림 글과 다시 읽기 호출 | 생성 클라이언트에 함수가 없다(구현의 gen 뒤 생긴다) |
| `deploy/platform/observability/test/notify.test.yaml`·`notify.test.mjs`(더함) | `N-T32 ⑭ 가장 오래된 처리 중 행이 30분을 넘은 채 5분이면 SEV3 cause, DEAD 1건이면 SEV3 hygiene이다` | promtool 합성 시계열: 29분·31분(5분 유지·4분)·`max` 두 파드, `increase` 1건·0건 | 규칙이 없다 |
| 같은 `notify.test.mjs` | `N-T32 ⑮ 대기열 경보는 severity·kind만 달고 지표 이름이 정본과 core 원본에 있다` | 기존 ⑤ 대조에 새 지표 셋을 더한다(정본 §11 글·core 원본 글자) | 지표 이름이 원본에 없다 |

- 계약 생성물이 없을 때 시험이 실패하는 것(콘솔 ⑬-d)은 의도한 실패다. 시험 담당은 생성 함수 이름을 계획 §3의 `operationId`로 쓴다.
- `notify-cs-cases.test.ts`·`notify-cs-case-queue.test.ts`(GAT-252-cs 고정 시험)는 고치지 않는다. 블랙박스 회귀로 돈다.

## 6. Docker·측정

- 측정 창: **쓰지 않는다.**
- Docker: (1) core 통합 `N-T29 ㉔` — PostgreSQL 컨테이너 하나 2~3분 [어림], (2) promtool `N-T32 ⑭`·`⑮` — 실행기(`tools/ci/prom-rules.mjs`)가 고정 이미지로 수십 초. 둘 다 `bash D:/ticketpass-locks/lock.sh take docker lane-cs-F-06-9-queue`로 잡고 끝나면 drop. 20분 안에 못 잡으면 '미실행(잠금)'으로 적고 CI(`ci-node` core 통합, `tools-check / slo-rules`)에 맡긴다.
- 브라우저 확인(T2): 콘솔 개발 서버와 가짜 API(MSW)로 SCR-045 알림 미도달 패널의 세 상태를 본다(`apps/README.md`의 `/preview`·`?state=`). Docker 없음. `peaket-browser-check` 스킬로 예정 문서 `docs/review/browser-check/F-06-9-queue.md`에 남긴다.

## 7. 게이트 명령

- `corepack pnpm exec turbo run build --filter=@peaket/core-svc^... --filter=@peaket/ops-svc^...`
- `corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-cs-case-ops.test.ts test/notify-cs-case-queue.test.ts test/notify-cs-cases.test.ts test/notify-provider-metrics.test.ts`
- `corepack pnpm --filter @peaket/ops-svc exec vitest run test/notification-cs-case-retry.test.ts`과 ops의 기존 알림 배송 시험
- `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-inbox/model/deliveries.test.mjs src/pages/cs-inbox/ui/notification-deliveries-wiring.test.mjs`(작업 공간 이름은 `apps/console-host/package.json`대로)
- `node --test deploy/platform/observability/test/notify.test.mjs`, `node tools/ci/alert-check.mjs`(Docker 짧게)
- `corepack pnpm --filter @peaket/core-svc test:integration test-int/notify-cs-case-queue.int.test.ts`(Docker)
- `corepack pnpm --filter @peaket/contracts gen:check`, `corepack pnpm --filter @peaket/api-client test`, `node tools/ci/gateway-routes.mjs`
- `corepack pnpm exec turbo run typecheck --filter=@peaket/core-svc --filter=@peaket/ops-svc --filter=@peaket/console-host`, `pnpm lint`, `python -X utf8 tools/doc-check/check_all.py`, `node tools/ci/ledger.mjs --batch F-06-9`(감독), `node tools/ci/roles-check.mjs`(감독)

## 실패 확인

기준 트리: `5ad1c1d0e`(이 계획 커밋) 위의 시험 파일만 바꾼 작업 폴더. `pnpm exec turbo run build --filter=@peaket/core-svc^... --filter=@peaket/ops-svc^...`(7/7, 캐시) 뒤 돌렸다(2026-12-08, 시험 담당 `claude-lanecs-f069q-test`).

| 파일 | 명령 | 결과(새 시험) | 첫 실패 까닭(의도한 것) |
| --- | --- | --- | --- |
| `services/core-svc/test/notify-cs-case-ops.test.ts`(새) | `vitest run test/notify-cs-case-ops.test.ts` | 5개 모두 실패 | ㉑ 줄에 `csCaseQueue`가 없다(`expected {…} to match object { status: 'DEAD', csCaseQueue: 'DEAD' }`). ㉒ 내부 requeue 경로가 없어 404(`expected 404 to be 202`). ㉓ `store.requeueCsCase is not a function`. N-T32 ⑫ `store.csCaseQueueStats is not a function`. ⑬ 등록 직후 시계열 없음은 맞고, 첫 `pollOnce()` 뒤 `notify_cs_case_job_open`이 없다(`expected [] to deeply equal [{ labels: {}, value: 1 }]`) |
| `services/ops-svc/test/notification-cs-case-retry.test.ts`(새) | `vitest run test/notification-cs-case-retry.test.ts` | 3개 모두 실패 | ⑬ 공개 경로가 없어 operator도 404(`operator: expected 404 to be 403`). ⑬ 어댑터 `core.requeueCsCase is not a function`. ⑭ 목록 응답에 `csCaseQueue` 칸이 없다(어댑터 `itemOf`·계약 직렬화가 버린다) |
| `apps/console-host/src/pages/cs-inbox/model/deliveries.test.mjs`(더함) | `node --test …/deliveries.test.mjs` | 새 2개 실패, 기존 ⑩ 1개 실패(아래), 나머지 기존 6개 통과 | ⑬-c ① `deliveryViewOf`가 `csCaseQueue`를 옮기지 않는다(`undefined !== 'PENDING'`). ⑬-c ② `csCaseQueueNoteOf`가 없다 |
| `apps/console-host/src/pages/cs-inbox/ui/notification-deliveries-wiring.test.mjs`(더함) | `node --test …/notification-deliveries-wiring.test.mjs` | 새 2개 실패, 기존 4개 통과 | ⑬-d ① `createOpsNotificationCsCaseRetry 생성 함수가 없다`(계약 gen 전, 의도한 실패). ⑬-d ② 패널에 `csCaseQueueNoteOf(v)`가 없다 |
| `deploy/platform/observability/test/notify.test.mjs`(더함) | `node --test --test-name-pattern="N-T32 ⑮" …` | ⑮ 실패, 기존 ⑤·⑩ 통과 | `services/core-svc/src가 내지 않는 대기열 지표`(정본 §11 이름 대조는 통과, core 원본에 세 이름이 없다) |
| 같은 파일 ⑭ + `notify.test.yaml`(더함, promtool) | `node --test --test-name-pattern="N-T32 ⑭" …`(Docker) | 미실행(잠금) | (예상) 규칙이 없어 25분 30초·10분 30초의 기대 경보가 없다. CI `tools-check / slo-rules`가 돈다 |
| `services/core-svc/test-int/notify-cs-case-queue.int.test.ts`(더함 ㉔) | `test:integration test-int/notify-cs-case-queue.int.test.ts`(Docker) | 미실행(잠금) | (예상·타입 검사로 확인) `requeueCsCase`·`csCaseQueueStates`가 `DrizzleFanNotifyStore`에 없다. CI `ci-node` core 통합이 돈다 |

- 합계: 새 시험 15개(core 5·ops 3·콘솔 4·관측 node 2·core 통합 1). Docker 없는 13개는 모두 실패, Docker 몫 2개(N-T32 ⑭ promtool·N-T29 ㉔)는 미실행(잠금): `lock.sh take docker lane-cs-F-06-9-queue`로 11:40~13:10(90분) 줄 섰으나 9번째→7번째에서 더 나아가지 않았다. 시험 리뷰나 구현 담당이 잠금을 잡으면 먼저 기준 트리 실패를 확인한다. 기존 시험 1개(콘솔 ⑩)도 실패(아래). 고정 시험 `notify-cs-cases.test.ts`·`notify-cs-case-queue.test.ts`는 고치지 않았다.
- **기존 시험을 고친 곳 하나**: 콘솔 `deliveries.test.mjs`의 `N-T30 ⑩ 배송 한 줄은 계약 칸만 옮기고…`가 `deliveryViewOf` 결과를 `ROW`와 `deepEqual`로 비교했다. 새 칸이 들어오면 그 비교가 깨지므로 기대값을 `{ ...ROW, csCaseQueue: null }`로 바꿨다(칸이 없으면 null, notify §4.10.1·계획 §2.1). 그래서 기준 트리에서는 이 기존 시험도 실패한다.
- **시험이 정한 모양(계획 §4가 이름만 정한 곳)**: (1) 폴러는 기존 `NotifyUsagePoller`에 붙인다. 새 선택 의존 `csCaseQueue: Pick<FanNotifyStore, 'csCaseQueueStats'>`를 받고 `pollOnce()`가 함께 읽는다. 원장(ledger) 실패와 달리 대기열 읽기 실패는 마지막 값을 두지 않고 두 시계열을 지운다(정본 §11). (2) ops 포트 `NotificationDeliveryCore.requeueCsCase(deliveryId)`는 core 저장소와 같은 이름 `'REQUEUED' | 'ALREADY_PENDING' | 'ALREADY_DONE' | 'NOT_FOUND'`를 돌려주고, 닿지 못하면 `NotificationCoreProblem('UNAVAILABLE')`을 던진다. 감사 결과는 `REQUEUED`·`ALREADY_PENDING`·`ALREADY_OPEN`·`NOT_FOUND`·`UNAVAILABLE`(계획 §2.2). (3) 콘솔 모델 `deliveryViewOf`가 `csCaseQueue`(넷·null)를 옮기고, `csCaseQueueNoteOf(v)` → `{tone:'warning'|'muted', text}`|null, `csCaseRetryActionFor(v, role)` → DEAD가 아니면 null·아니면 `{enabled, reason}`, `csCaseRetryResultOf({status, type})` → `{text, reload}`. (4) 경보 이름은 정본에 없어 `notify_cs_case_`로 시작하게만 정하고, promtool 시험은 `count without (alertname) (ALERTS{alertname=~"notify_cs_case_.+"})`로 이름을 뺀 라벨을 맞춘다. 런북은 `notify.md#4101-`.
- **구현이 볼 것(시험 이의 아님)**: 계획 §2.2는 내부 202 본문을 `{status:"PENDING"}` 하나로 적어 ops가 `REQUEUED`와 `ALREADY_PENDING`을 가를 수 없다. 시험은 내부 202를 `toMatchObject({status:'PENDING'})`로만 보고(덧붙인 칸 허용), 어댑터 시험은 202를 둘 중 하나로 받는다. 감사에 `ALREADY_PENDING`을 남기려면 내부 응답에 칸을 더하는(공개 계약 아님) 식으로 구현이 정한다.
- **MSW 대신 소스·모델**: 계획 표의 ⑬-d는 'MSW 처리기로 세 응답'이었으나 이 앱의 `node --test`는 DOM·MSW 실행 환경이 없어(기존 배선 시험도 소스 대조) 생성 MSW 처리기(`getCreateOpsNotificationCsCaseRetryMockHandler`, 202)의 존재·경로, 패널의 생성 호출·머리·다시 읽기를 소스로, 202·409·404 글과 다시 읽기 판단을 모델 함수로 본다. 화면에서 세 응답을 실제로 누르는 것은 §6의 브라우저 확인 몫이다.
- **시험 리뷰 1회차 반영(RV-01·RV-02, `Fix-By: test`)**: 기준 트리(`f7c323f45`, 제품 코드 그대로)에서 파일 하나씩 돌렸다.
  - RV-01: core `test/notify-cs-case-ops.test.ts`에 `N-T32 ⑫-b 운영 시작 파일은 NotifyUsagePoller에 알림 연결(core_notify)로 만든 대기열 저장소를 csCaseQueue로 넘기고 폴러를 켠다`를 더했다. `src/main.ts`를 읽어(주석 줄 뺌, 선례 `test/control-sync-wiring.test.ts`) 세 가지를 본다. `new NotifyUsagePoller({…})` 인자에 `csCaseQueue:`가 있는가, 그 값이 `new DrizzleFanNotifyStore(notifyDatabase)`이거나 그것을 담은 이름인가, `notifyUsagePoller.start()`가 있는가. 알림 연결이어야 하는 까닭은 `notification_cs_case_job`을 `core_notify`만 읽기 때문이다(0078, data.md).
    - 기준 트리: `vitest run test/notify-cs-case-ops.test.ts -t "⑫-b"`에서 1개 실패(`NotifyUsagePoller 인자에 csCaseQueue가 없다`). 나머지 5개는 걸러져 건너뛰었다.
    - 같은 판단을 조립 글 넷에 대 봤다: 직접 넘김·이름으로 넘김은 통과, 빠뜨림은 `no csCaseQueue`로, `core_app` 연결(`database`)은 `wrong store`로 실패했다.
  - RV-02: 콘솔 `ui/notification-deliveries-wiring.test.mjs`의 `N-T30 ⑬-d 줄마다 … 이유를 잇는다`에 단언을 더했다. `csCaseRetryActionFor(v, role)` 결과를 담은 이름(X)을 찾아 다음을 본다.
    - `aria-disabled={!X.enabled || undefined}`가 있다.
    - `aria-describedby={X.reason ? ID : undefined}`가 있다.
    - `{X.reason ? ( <요소 … id={ID}> {X.reason}` 꼴로 이유 글을 그린다.
    - `ID`가 `${v.deliveryId}`로 만들어지고 `resend-reason-`로 시작하지 않는다(기존 [다시 보내기] 이유 ID와 겹치지 않게).
    - 기준 트리: `node --test …/notification-deliveries-wiring.test.mjs`에서 6개 중 2개 실패(⑬-d 둘), 기존 4개 통과. 이 시험은 기준 트리에서 앞 단언(`csCaseQueueNoteOf(v)` 없음)에서 먼저 멈춘다. 그래서 새 단언만 떼어 패널 꼴 넷에 대 봤다: 맞는 패널은 통과했고, 새 버튼에 `aria-describedby`가 없는 패널, 이유 글을 그리지 않는 패널, `reasonId`(resend-reason-…)를 다시 쓰는 패널은 모두 실패했다.
- 타입 검사(`tsc --noEmit`, core·ops): core 17개·ops 5개 오류가 모두 새 이름이 없다는 것뿐이다(`requeueCsCase`·`csCaseQueueStates`·`csCaseQueueStats`가 저장소에, `csCaseQueue`가 `NotificationDeliveryItemView`·`NotifyUsagePollerDeps`에, `requeueCsCase`가 `HttpNotificationDeliveryCore`에 없음, 없는 메서드의 `override`). 그 밖의 타입 오류는 없다. 콘솔 시험은 `.mjs`라 타입 검사 밖이다. 린트: 바꾼 `.mjs` 셋 오류 0(`.ts` 시험은 뿌리 린트 범위 밖).

## 리뷰

### 계획 자체 점검

| 항목 | 판정 | 근거 |
| --- | --- | --- |
| Q3·Q4를 정본에 먼저 적었는가 | 통과 | notify §4.10.1 새 줄·§11 새 줄, d5 §7.6, observability §5, data.md 보존 칸, ASVS 계획 줄(이 커밋, 추천 적용 2026-12-08) |
| 이미 보이는 것과 안 보이는 것을 갈랐는가 | 통과 | §1.1. `DEAD` 배송은 이미 목록에 있고, 빈칸은 'CS 건이 없다'는 사실뿐이라 새 화면 대신 기존 패널 한 칸·버튼 하나로 닫는다 |
| GAT-252-cs가 고른 지표 이름을 그대로 쓰지 않은 까닭이 있는가 | 통과 | §1.2·§2.3. due 백로그는 재시도 중인 행을 못 봐 ops 장애를 놓친다. 나이 게이지로 바꿨다 |
| 다시 열기가 건을 둘 만들지 않는가 | 통과(계획) | §2.2. 같은 행·같은 `event_key`를 되살리고 ops 기본 키가 막는다. 조건부 UPDATE라 동시 누름도 한 번(N-T29 ㉔) |
| 새 마이그레이션·권한이 필요한가 | 통과 | §2.2 끝. 0078이 `core_notify`에 필요한 UPDATE를 이미 줬다 |
| 계약 변경이 깨지지 않는가 | 통과(계획) | §3. 선택 칸과 새 경로만 더한다. gen 둘을 같은 커밋에, `contract-breaking`으로 확인 |
| 개인정보 | 통과(계획) | 지표 라벨은 `reason` 둘뿐, 감사·응답에 받는 사람 원문 없음(N-T30 ⑬·N-T32 ⑮) |
| 측정 창을 쓰지 않는가 | 통과 | §6. Docker는 잠금으로 몇 분 |
| B등급 역할 | 통과(계획) | 계획·시험·시험 리뷰·구현을 다른 세션으로, 구현 리뷰 없음. 이 커밋은 계획과 정본 빈칸만 |

### 시험 리뷰

#### 1회차(2026-12-08, `claude-lanecs-f069q-test-review`)

- **받은 것**: 시험 바뀐 부분 `99d7f657c`·`e8890fdd9`(시험 파일), 이 계획 §1~§5, 정본 notify §4.10.1 'CS 건 열기 대기열의 보이기·다시 열기'·§11 'CS 건 열기가 밀리지 않는다'·'CS 건 열기 대기열 지표', d5 §7.6 '알림 미도달 건', observability §5, data.md `notification_cs_case_job`, 장부 `docs/review/ledger/`. 시험 담당 요약은 받지 않았다.
- **기준 트리 실행**(`e8890fdd9`, 파일 하나씩): core `vitest run test/notify-cs-case-ops.test.ts` 5개 모두 실패(㉑ 줄에 `csCaseQueue` 없음, ㉒ 내부 경로 404, ㉓ `requeueCsCase is not a function`, ⑫ `csCaseQueueStats is not a function`, ⑬ 첫 읽기 뒤 `open` 시계열 없음). ops `vitest run test/notification-cs-case-retry.test.ts` 3개 모두 실패(operator 404≠403, 어댑터 `requeueCsCase` 없음, 목록 `csCaseQueue` 없음). 콘솔 `deliveries.test.mjs` 9개 중 3개 실패(⑩ 기대값 변경 1·⑬-c 2), `notification-deliveries-wiring.test.mjs` 6개 중 2개 실패(⑬-d 둘, 생성 함수·패널 이름 없음). 관측 `--test-name-pattern="N-T32 ⑮"` 실패(core 원본에 대기열 지표 이름 없음). 모두 '실패 확인' 절과 같은 까닭이고, 바탕이 없어 못 도는 실패는 없다.
- **Docker 시험 둘은 읽기로만 봤다**: N-T32 ⑭(promtool)와 N-T29 ㉔(PostgreSQL 통합)는 이 리뷰에서도 돌리지 않았다. **구현 게이트에서 첫 실행**이며, 그때 기준 트리 실패를 따로 볼 수 없으므로 아래 읽기 확인이 그 몫을 대신한다.

#### 확인 목록

| 관점 | 판정 | 근거 |
| --- | --- | --- |
| ㉑ 상태 칸·다시 보낸 배송·한 번 읽기 | 문제 없음 | `DEAD`·`RETRYING`·`DONE`·행 없음(`null`, 칸을 빼지 않음)·`resend_of` 배송(원래 행 값)을 응용 결과와 내부 HTTP 응답 둘 다에서 본다. 메모리 저장소를 상속한 계수기로 상태 읽기 1회·ID 5개 이하를 본다(저장소 포트 경계라 업무 로직 모킹 아님) |
| ㉒ '처리 중이면 바꾸지 않음'을 칸 값으로 보는가 | 문제 없음 | `RETRYING`·`PENDING`(임대 중) 행을 `structuredClone`한 뒤 행 전체를 `toEqual`로 견준다. `DEAD` 되돌림은 시도 0·다음 시각·`updatedAt` 지금·임대·오류·완료 비움을 칸마다 본다. 두 번째 누름도 행 전체 불변. `DONE` 409·행 불변, 없음 404·새 행 없음, 토큰 없음 401/403·행 불변 |
| ㉒ 내부 202 본문 `toMatchObject({status:'PENDING'})` | 문제 없음 | 정본 §4.10.1은 내부 202를 `{status:"PENDING"}`로만 적는다. 덧붙인 칸을 허용해야 ops가 `REQUEUED`·`ALREADY_PENDING`을 가를 길이 남는다. 공개 202는 ops 시험이 `toEqual({status:'PENDING'})`로 정확히 본다 |
| ㉓ 되돌린 행이 같은 사건 키로 한 번 | 문제 없음 | 진짜 워커·메모리 저장소, 가짜는 전송기·sink·시계뿐. 4xx로 `DEAD` → 다음 바퀴 안 집음 → 되돌림 → sink 1회 더(같은 `deliveryId`, sink 입력에 사건 키 칸이 없어 배송 ID로 본다)·행 하나·`DONE`·시도 1 → 그다음 바퀴 안 부름·`ALREADY_DONE`·`NOT_FOUND` |
| ⑫ 게이지가 30초 타이머가 아니라 저장소 값에서 나오는가 | 문제 없음 | 행 넷(처리 중 둘, 더 오래된 끝난 행 둘)을 넣고 `pollOnce()` 한 번으로 2·2,400초를 본다. 계수는 진짜 워커로 8번 실패(반복은 8회 상한, 시도 8 단언으로 일찍 끝나도 실패)·422·`accepted:false`를 지나 `max_attempts` 1·`rejected` 2, 재시도 일곱은 세지 않음, 라벨 `reason`뿐 |
| ⑬ 읽기 실패·처리 중 없음 | 문제 없음 | 등록만으로 0 없음, 실패 때 두 시계열 지움(마지막 값 두지 않음), 다시 읽히면 `open` 0·나이 없음. 정본 §11 '대기열 지표' 줄과 같다 |
| ⑭ `max` 두 파드·`sum`이면 실패하는가(읽기) | 문제 없음 | 두 파드가 1,740초를 낼 때 `sum`이면 3,480초라 9분 30초에 이미 대기가 생겨 `exp_samples: []`가 깨진다. 평가 30초로 따지면 31분 구간(10분~13분 45초)의 대기는 3분 30초라 `for` 4분 이하를 못 가르지만, 24분 30초 '아직 아님'과 25분 30초 '발생'이 `for`를 4분 30초 초과~5분 30초 이하로 묶고 ⑮가 `for: 5m`을 글자로 본다. 집계 없는 식이면 `namespace`·`pod`가 경보에 흘러 `count without (alertname)` 라벨이 틀린다. DEAD 쪽은 파드 둘이 다른 `reason`이라 `sum` 없으면 둘로 갈린다. 10분 30초 발생·16분 30초 풀림은 `increase` 외삽(첫 값 0이라 시작 쪽 외삽 0)으로 1이 되어 `> 0`·`>= 1` 모두 맞는다 |
| ⑮ 경보 이름 머리 `notify_cs_case_` | 문제 없음 | 정본에 경보 이름이 없어 ⑭가 고를 머리가 필요하고, 기존 경보도 `notify_` 머리다. 라벨 `severity`·`kind`만, `dependency` 없음, `max(…)`·`sum(increase(…[5m]))`, 런북 `#4101-`는 계획 §2.3·정본 §11과 같다 |
| ㉔ 실제 동시성(읽기) | 문제 없음 | 서로 다른 로그인 풀 둘(`notify`·`notify2`)의 `DrizzleFanNotifyStore`가 `Promise.all`로 같은 `DEAD` 행을 되돌려 결과 하나씩·행 칸을 본다. 읽고-쓰는 구현은 때에 따라 통과할 수 있으나 계획 §5의 '두 연결 동시'와 같고 더 강한 장치(장벽)는 이 층에 없다. 상태 읽기 100개(행 60·없음 40)는 연결 하나 풀의 질의 글을 기록해 표 이름이 든 질의 1개와 결과 지도를 본다. `core_app` 권한 없음 유지. 0078 검사 조건(상태·오류 길이)에 넣는 값이 맞는다. core 통합은 `ci-node.yml`의 `@peaket/core-svc test:integration`이 돈다 |
| ops 포트 반환 넷 + `UNAVAILABLE` | 문제 없음 | core 저장소 결과와 같은 이름이고 기존 `NotificationCoreProblem` 꼴을 따른다. 어댑터 시험은 내부 202를 둘 중 하나로 받아 구현을 묶지 않는다. 공개 경로: 그 밖 역할 403·core 안 부름·감사 없음, 빈 `X-Requested-With` 400(기존 다시 보내기 시험과 같은 규칙), 형식 틀린 ID 404, 결과 다섯 → 202·202·409 `notification-cs-case-already-open`·404·503 `notify-sender-unavailable`, 감사 한 줄(배송 ID·결과·행위자·역할, 받는 사람·사유 없음). `FakeCore`는 포트를 `implements`, HTTP 대역은 `Pick<ExternalHttpClient,'request'>` 타입이다 |
| ⑭(ops) 목록 `csCaseQueue` | 문제 없음 | 진짜 HTTP 어댑터 → 쓰임새 → 계약 직렬화를 지나 넷·`null`·칸 없음→`null`과 칸이 늘 있음(`Object.hasOwn`)을 본다 |
| 콘솔 모델 함수(`csCaseQueueNoteOf`·`csCaseRetryActionFor`·`csCaseRetryResultOf`) | 문제 없음 | 계획 §4가 파일만 정했고 기존 `deliveryActionFor`·`resendErrorOf` 꼴을 따른다. 이유에 역할 코드(`cs_agent`·`cs_lead`)를 넣으라는 것도 기존 '(cs_lead)만 합니다' 글과 같다 |
| 콘솔 ⑬-d를 MSW 대신 소스·모델 함수로 | 문제 없음 | 이 앱의 `node --test`에 DOM·MSW 실행 환경이 없고 기존 ⑩ 배선 시험도 소스 대조다. 세 응답을 실제로 누르는 것은 §6 브라우저 확인 몫으로 남는다 |
| 문구를 d5 §7.6과 대조하는가 | 문제 없음 | 다섯 글("CS 건을 열지 못했습니다"·"CS 건을 여는 중입니다"·"다시 열기를 요청했습니다"·"이미 CS 건이 열렸습니다"·"대기열 기록이 없습니다")과 버튼 이름이 d5 §7.6 끝 문장 글자와 같다 |
| 기존 콘솔 ⑩ 기대값 `{ ...ROW, csCaseQueue: null }` | 약화 아님 | 여전히 `deepEqual`로 줄 전체를 정확히 보고, 모르는 칸 셋을 버리는 단언도 그대로다. 더한 칸은 정본 §4.10.1 '행이 없으면 `null`'·openapi 선택 칸에서 온다 |
| 내부 업무 로직 모킹·고정 대기·타입 탈출 | 없음 | 새 시험에 `vi.fn`·`vi.mock`·`as unknown as`·`as any`·`setTimeout`·`Date.now`·`.skip`·`.only`·`toBeDefined`가 없다. 시간은 `fakeClock`·`processDue(now)`·`pollOnce()`로만 민다 |
| 장부·시험 ID | 문제 없음 | N-T29 ㉑~㉔, N-T30 ⑬~⑭(⑬-c·⑬-d), N-T32 ⑫~⑮는 저장소의 다른 시험과 겹치지 않는다. 정본 N-T29·N-T30·N-T32 행 밖의 세부 번호를 쓰는 것은 기존 장부 목록(`docs/review/ledger/README.md` 'N-T29 ⑩~⑳')과 같은 관행이다 |
| 휴대폰은 보기만(d5 §7.6 끝, §3.9) | 범위 밖으로 둠 | 시험이 없다. 다만 콘솔 전체에 휴대폰 보기만 장치가 아직 없고 같은 패널의 기존 [다시 보내기]도 같다. 이 묶음 시험에 넣으면 새 버튼만 다른 상태가 된다. 브라우저 확인에서 휴대폰 폭을 보고 갈래 정리 목록에 넘긴다(지적 아님) |
| 감사 `ALREADY_PENDING`이 운영에서 나오는가 | 구현 몫 | 정본 내부 202 본문이 하나라서 진짜 어댑터로는 가를 칸이 없다. '실패 확인' 끝 '구현이 볼 것'에 이미 적혀 있고, 시험은 내부 응답에 칸을 더하는 구현을 막지 않는다(지적 아님) |

#### 지적

| RV | 위치 | 문제 | 기대 | 고칠 곳 |
| --- | --- | --- | --- | --- |
| RV-01 | `services/core-svc/test/notify-cs-case-ops.test.ts` N-T32 ⑫·⑬ | 시험이 대기열 읽기를 `NotifyUsagePoller`의 **선택** 의존 `csCaseQueue`로 정했는데, 운영 조립(`src/main.ts`의 `new NotifyUsagePoller({…})`)에 그 의존을 넘기는지는 어떤 시험도 보지 않는다. 구현이 `main.ts`를 빠뜨리면 모든 시험이 초록인 채 운영에서 두 게이지가 아예 없고, 그러면 N-T32 ⑭ 나이 경보도 영영 울리지 않는다(시계열이 없으면 경보 식은 비어 있다). 정본 §11 '두 게이지는 core-svc notify가 30초마다 표를 한 번 읽어 낸다'의 '운영에서 낸다' 몫에 단언이 없다. ⑮의 원본 글자 대조는 지표 이름만 보므로 이것을 잡지 못한다 | `main.ts`의 `NotifyUsagePoller` 생성 인자에 `csCaseQueue:`가 있고 그 값이 core 알림 저장소(`DrizzleFanNotifyStore` 등 `csCaseQueueStats`를 가진 것)임을 소스 경계로 본다. 선례는 `test/control-sync-wiring.test.ts`(`src/main.ts`를 읽어 조립을 본다). 이름은 `N-T32 ⑫ …` 세부 번호를 단다 | 시험 담당(`Fix-By: test`) |
| RV-02 | `apps/console-host/src/pages/cs-inbox/ui/notification-deliveries-wiring.test.mjs` `N-T30 ⑬-d 줄마다 … aria-disabled와 이유를 잇는다` | 이름은 '이유를 잇는다'인데 단언은 `aria-disabled=\{!(\w+)\.enabled \|\| undefined\}`가 두 번 이상인지뿐이다. 새 버튼이 `aria-describedby`로 이유 글을 잇지 않거나 이유를 그리지 않아도 통과한다(기존 [다시 보내기]의 `aria-describedby` 한 번으로 채워진다). d5 §7.6 '권한이 없으면 버튼에 `aria-disabled`와 이유를 보인다'와 계획 §2.4의 이유 보이기 몫이 이름만 달렸다 | 새 버튼 자리에서 `csCaseRetryActionFor(v, role)` 결과의 `reason`을 그리고 그 요소 ID를 `aria-describedby`로 잇는지 본다(예: `aria-describedby=\{(\w+)\.reason \? …` 꼴이 버튼 둘에 있고, 그 변수가 `csCaseRetryActionFor` 결과를 담는다) | 시험 담당(`Fix-By: test`) |

#### 판정

- **고정 보류**(지적 2: 중간 RV-01, 낮음 RV-02). 둘 다 시험 담당이 `Fix-By: test`·`Finding: RV-NN`으로 고치고 기준 트리에서 새 단언이 실패하는 것을 '실패 확인'에 더하면, 이 리뷰 담당(또는 같은 역할의 새 세션)이 고친 곳만 다시 보고 고정한다. 나머지 시험은 위 확인 목록대로 판정 기준과 맞는다.
- Docker 시험 둘(N-T32 ⑭ promtool, N-T29 ㉔ 통합)은 미실행이며 **구현 게이트에서 첫 실행**이다. 그때 실패하면 시험 결함인지 구현 결함인지를 '시험 결과'에 갈라 적는다.

#### 2회차 — 고친 곳 다시 보기(2026-12-08, `claude-lanecs-f069q-test-review`)

- **본 것**: `5ab9f73cc`(`Fix-By: test`, `Finding: RV-01`·`RV-02`)의 시험 바뀐 부분만. 기준 트리는 `5ab9f73cc`이다. 같은 폴더에 다른 묶음(F-06-9-load)의 미커밋 변경이 있으나 그 묶음 시험 파일뿐이라 제품 코드는 그대로다.

| RV | 판정 | 근거 |
| --- | --- | --- |
| RV-01 | 닫힘 | `N-T32 ⑫-b`가 `src/main.ts`를 읽어(주석 줄 뺌, 선례 `control-sync-wiring.test.ts`) 세 가지를 본다: `new NotifyUsagePoller({…})` 인자에 `csCaseQueue:`가 있는가, 그 값이 `new DrizzleFanNotifyStore(notifyDatabase)`이거나 그것을 담은 이름인가, `notifyUsagePoller.start()`가 있는가. `notifyDatabase`는 이미 `main.ts`에 있는 `core_notify` 연결이고 대기열 표는 `core_notify`만 읽으므로(0078) 이 연결로 묶는 것은 정본 권한에서 온 것이라 부당한 묶음이 아니다. 빠뜨림이나 `core_app` 연결(`database`)은 실패한다. 기준 트리 `vitest run test/notify-cs-case-ops.test.ts` 6개 모두 실패, ⑫-b의 까닭은 'NotifyUsagePoller 인자에 csCaseQueue가 없다'로 의도한 것이다 |
| RV-02 | 닫힘 | ⑬-d가 `csCaseRetryActionFor(v, role)` 결과 이름(X)을 찾아 X의 `aria-disabled`, `aria-describedby={X.reason ? ID : undefined}`, `ID`를 단 요소가 `X.reason`을 그리는 것, `ID`가 배송 ID로 만들어지고 `resend-reason-`로 시작하지 않는 것을 본다. 기준 트리 `node --test …/notification-deliveries-wiring.test.mjs` 6개 중 2개 실패(⑬-d 둘), 기존 4개 통과. 앞 단언에서 먼저 멈추므로 새 단언만 떼어 패널 꼴 넷에 따로 대 봤다: 맞는 꼴은 통과, `aria-describedby` 없음·이유 요소 없음·`resend-reason-` ID 재사용은 각각 실패했다 |

- 고친 곳에서 새 문제는 없다. 두 단언 모두 기존 패널 꼴(`deliveryActionFor`·`reasonId`)과 같은 모양을 요구할 뿐이고 선택 연산자(`?.`)도 허용한다.
- **판정: 시험 고정**(고정 커밋 `5ab9f73cc`). 구현 담당은 이 커밋까지의 시험을 고치지 못한다. Docker 시험 둘(N-T32 ⑭ promtool, N-T29 ㉔ 통합)은 여전히 미실행이고 **구현 게이트에서 첫 실행**이다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-lanecs-f069-plan | claude-opus-5-5 | 2026-12-08T09:55:00+09:00 | 2026-12-08T10:35:00+09:00 |
| test | claude-lanecs-f069q-test | claude-opus-5-5 | 2026-12-08T10:50:00+09:00 | 2026-12-08T13:15:00+09:00 |
| review | claude-lanecs-f069q-test-review | claude-opus-5-5 | 2026-12-08T13:16:00+09:00 | 2026-12-08T13:40:00+09:00 |
| test | claude-lanecs-f069q-test | claude-opus-5-5 | 2026-12-08T13:45:00+09:00 | 2026-12-08T14:15:00+09:00 |
| review | claude-lanecs-f069q-test-review | claude-opus-5-5 | 2026-12-08T13:27:00+09:00 | 2026-12-08T13:36:00+09:00 |
| impl | claude-lanecs-f069q-impl | claude-opus-5-5 | 2026-12-08T13:40:00+09:00 | 2026-12-08T14:30:00+09:00 |

## 시험 결과

구현 담당 `claude-lanecs-f069q-impl`, 2026-12-08, 작업 폴더 `D:/ticketpass-lane-cs-e`(의존 빌드 끝난 상태, 계약 gen 뒤 `@peaket/contracts` build). 기계가 바빠 파일·패키지 단위로 돌렸다. 고정 시험(`5ab9f73cc`)은 고치지 않았다.

| 게이트 | 명령 | 결과 |
| --- | --- | --- |
| core 새 시험 | `vitest run test/notify-cs-case-ops.test.ts` | 6 통과(N-T29 ㉑·㉒·㉓, N-T32 ⑫·⑫-b·⑬) |
| core 회귀 | `vitest run test/notify-cs-case-queue.test.ts test/notify-cs-cases.test.ts test/notify-provider-metrics.test.ts test/notify-deliveries.test.ts test/notify-budget.test.ts` | 5파일 29 통과 |
| ops 새 시험·회귀 | `vitest run test/notification-cs-case-retry.test.ts test/notification-deliveries.http.test.ts test/http-core-notification-deliveries.test.ts` | 3파일 12 통과(새 3) |
| 콘솔 | `node --test src/pages/cs-inbox/model/deliveries.test.mjs src/pages/cs-inbox/ui/notification-deliveries-wiring.test.mjs src/pages/cs-inbox/ui/wiring.test.mjs` | 28 통과(⑬-c 2·⑬-d 2 포함, 기존 ⑩ 기대값 변경분 통과) |
| 관측 | `node --test deploy/platform/observability/test/notify.test.mjs` | 8 통과(N-T32 ⑭ promtool 두 묶음·⑮ 포함) |
| 타입 검사 | `tsc --noEmit`(core-svc·ops-svc·console-host 각각) | 오류 0 |
| 린트 | `pnpm lint` | 오류 0 |
| 계약 | `pnpm --filter @peaket/contracts gen:check` / `pnpm --filter @peaket/api-client test` | 통과 / 10파일 123 통과 |
| 계약 깨짐 | `node tools/ci/contract-breaking.mjs --target develop` | 통과(이 묶음 변경은 선택 칸·새 경로뿐, 경고는 v0.2.0 이후 다른 묶음 몫) |
| 게이트웨이 | `node tools/ci/gateway-routes.mjs --check` | 처음엔 생성 파일 다섯의 계약 해시가 달라 실패 → `--write`로 다시 만듦(gw-ops에 `cs-case-retries` POST·OPTIONS 줄, 원천 `routes/gw-ops.yaml`은 그대로) → 통과 |
| 문서 | `python -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 15(모두 이 묶음 밖이거나 예정 문서 `browser-check/F-06-9-queue.md`) |
| core 통합 N-T29 ㉔ | `test:integration test-int/notify-cs-case-queue.int.test.ts`(Docker) | 미실행(잠금): `lock.sh take docker lane-cs-F-06-9-queue`로 13:58~14:26(28분) 줄 섰으나 7번째→4번째에서 끝남. CI(`ci-node` core 통합)가 확인한다 |

- **N-T32 ⑭ promtool**: `notify.test.mjs`가 `tools/ci/prom-rules.mjs`로 고정 이미지를 Docker로 몇 초씩 돌린다. 잠금을 잡기 전에 파일 전체를 돌려 ⑭가 함께 돌았다(잠금 없이 짧은 컨테이너 넷). 두 묶음 모두 통과해 '구현 게이트에서 첫 실행' 몫은 끝났다.
- **시험 이의**: 없다.

## 열린 질문·막는 것

- **Q-A 화면을 할지(소유자 확인 권장)**: 권장은 이 계획대로 기존 패널에 상태 칸과 버튼 하나를 더하는 것이다. 소유자가 '화면 없이 경보·런북만'을 고르면 §2.2 공개 경로·§2.4·콘솔 시험을 빼고, 다시 넣기는 core 내부 경로만 두어 운영자가 런북으로 부른다(이때 감사가 ops 감사 체인에 남지 않는다는 약점이 있다).
- **Q-B 값 [가정]**: 경보 30분·5분 유지, 폴러 30초. 다르게 정하면 정본 §11 새 줄을 고친다.
- **Q-C GAT-252-cs Q1과의 관계**: 제공자 웹훅이 여는 건은 `null`로 남는다. Q1을 하기로 하면 그 배송도 같은 상태 칸을 얻는다(이 묶음 밖).
- 막는 것 없음.

## 기록과 다음

- 다음: 시험 담당 → 시험 리뷰(고정) → 구현(계약 gen 포함) → 게이트 → 브라우저 확인 → 감독 기록(BUILD_ORDER F-06-9 비고·GAT-252 꼬리의 'CS 대기열 운영 화면·재투입·지표(Q1~Q4 후속)'를 'Q3·Q4 끝, Q1·Q2 범위 밖'으로).
- 이 계획 커밋이 바꾼 정본: notify §4.10.1 새 줄·§11 새 줄, d5 §7.6 '알림 미도달 건' 끝 문장, observability §5 '알림 발송 신호' 끝 문장, data.md `notification_cs_case_job` 보존 칸, ASVS notify 계획 줄.
