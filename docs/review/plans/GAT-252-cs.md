# 묶음 계획: GAT-252-cs (F-06-9 — 알림 실패 CS 대기열 영속화)

- **등급·차례**: B(기능 행 F-06-9). `Batch-Grade` 꼬리말은 붙이지 않고, 구현 리뷰 없이 **시험 리뷰만** 한다. 차례는 계획 → 시험 → 시험 리뷰 → 구현 → 검증이다.
- **근거**: `docs/BUILD_ORDER.md` GAT-252 단계 줄의 '소유자 몫 — 미룬 CS 건 대기열 영속화를 할지'(759행)와 F-06-9 행 119행, [F-06-9 계획](F-06-9.md) 23·241행, [notify.md](../../features/notify.md) §4.9.3·§4.10.1·§10, [data.md](../../data.md) `notification_delivery`·`notification_job`·`notification_provider_event`, [ADR-0389](../../adr/0389-notification-operations-cs-resend-sender-kakao-observability-cost.md), [ADR-0109](../../adr/0109-delivery-jobs-in-postgres-drop-bullmq-cache-redis-key-classes-noeviction.md)(DB 작업과 `FOR UPDATE SKIP LOCKED` 임대), [ADR-0386](../../adr/0386-release-scope-and-local-frozen-tracks.md)(동결 기간 새 마이그레이션 금지)는 **2026-12-06 소유자 결정으로 이 몫에 한해 풀린다**.
- **하지 않는 것**: 실제 SES·Solapi 호출(T4), N-T32 2.5만 건 부하, S1b 정산, 다른 알림 채널의 큐, 관제 화면(SCR-045) 변경, 새 서비스·새 배포. openapi·proto·Avro 계약과 `packages/contracts`·`packages/api-client` 생성물은 바꾸지 않는다.

## 1. 지금 상태 — 메모리 대기열과 실패 모드

### 1.1 먼저 이름을 바로잡는다

이 몫을 'CS 다시 보내기 큐'라고 부르지만, 실제로 파드 메모리에만 있는 것은 **CS 건 열기 요청**이다. 둘을 구분한다.

| 흐름 | 지금 저장 위치 | 재시작하면 | 이 묶음에서 |
| --- | --- | --- | --- |
| 예매 확정 이메일이 `DEAD`·`EXPIRED`로 끝남 → ops `NOTIFICATION_UNDELIVERED` CS 건 열기 | `FanNotificationWorker.#pendingCsCases`(배열, 최대 100, 넘치면 oldest 버림) | **사라진다** | 새 표 `notification_cs_case_job`으로 영속화한다 |
| CS 담당자가 `POST /v1/ops/notification-deliveries/{deliveryId}/resends`로 다시 보내기 | `notification_job`(DB, `PENDING`/`RETRYING`, `lease_until`) | **살아남는다**(이미 영속) | 바꾸지 않는다. 재시작 뒤 새 워커가 집는 시험만 더한다 |
| 제공자 웹훅의 영구 반송·스팸 신고 → CS 건 열기 | `ProviderEvents`가 그 자리에서 ops 내부 HTTP 호출 | 제공자가 같은 사건을 다시 보내면 다시 시도한다(웹훅 503) | 이번 범위 밖. 5.4에 이유를 적는다 |

- 메모리 대기열의 근거: `services/core-svc/src/modules/notify/application/fan-notification-worker.ts` 105~108행(`#pendingCsCases`, `#csCaseRetryAtMs`), 611~643행(`#enqueueCsCase`, `#flushCsCases`).
- 원장·작업을 먼저 쓰고 CS 건을 나중에 넣는 차례: 같은 파일 599~608행. 지금은 `insertDelivery` → `deleteJob` → `#enqueueCsCase`가 따로라, **원장을 쓴 직후 프로세스가 죽으면 CS 건이 영원히 사라진다**.
- 실제 다시 보내기 작업이 영속이라는 근거: `notification_job`의 `PENDING`/`RETRYING`·`next_attempt_at`·`lease_until`과 워커의 `leaseDueJobs`(`drizzle-fan-notify-store.ts` 203~216행).

### 1.2 실패 모드

| 실패 모드 | 지금 어떻게 되는가 | 이 묶음의 답 |
| --- | --- | --- |
| 재시작·크래시로 미룬 CS 건이 사라짐 | `#pendingCsCases`는 프로세스 메모리다. `insertDelivery` 뒤 `#enqueueCsCase` 전에 죽으면 그 배송은 CS 건 없이 끝난다 | `finishJob` 한 트랜잭션에 원장·작업 삭제·대기열 행을 함께 쓴다. 행은 DB에 남고 새 워커가 집는다 |
| 100건을 넘으면 조용히 버림 | `#enqueueCsCase`가 oldest를 `shift()`하고 `notify-cs-case-queue-full` 로그만 남긴다 | 상한 없는 표. 대신 8번 실패하면 `DEAD`로 끝내고 `level:error` 로그를 남긴다 |
| 두 파드가 같은 CS 건을 엶 | 서로의 메모리를 모른다. ops의 `cs_case_request.event_key`가 중복 건은 막지만 HTTP 호출은 늘어난다 | `event_key` 기본 키 + `lease_until`(120초)로 한 워커만 집는다. 늦은 워커의 중복 호출은 ops가 같은 건으로 받는다 |
| 임대·가시성 시간이 없음 | 한 바퀴에 하나, 실패하면 30초 고정 쉼. 어느 워커가 쥐었는지 모른다 | `lease_until`이 지나야 다른 워커가 집는다. 진행 중인 행은 다시 집히지 않는다 |
| 늦은 워커가 끝난 행을 되돌림 | 해당 없음(메모리 배열) | `saveCsCase`는 `PENDING`·`RETRYING` 행만 고친다. `DONE`·`DEAD`는 되돌아가지 않는다 |
| 죽은 파드가 쥔 행이 영원히 잠김 | 해당 없음 | 임대 만료(120초) 뒤 다른 워커가 다시 집는다 |
| 같은 요청을 두 번 넣음 | `#pendingCsCases.some(deliveryId)`로 이 프로세스 안에서만 막는다 | `event_key` 기본 키 + `INSERT … ON CONFLICT DO NOTHING`으로 표 전체에서 한 행이다 |
| 수동 다시 보내기 요청의 멱등 키가 재시작 뒤 사라짐 | `NotificationResends.#idempotency`는 프로세스 메모리다. ops 감사 기록이 대부분의 재호출을 막지만, core가 작업을 만든 직후 응답 전에 죽고 ops가 503으로 기록한 좁은 창은 남는다 | 이 묶음은 큐 영속화만 한다. 이 창은 Q2로 남긴다(별도 표가 필요) |
| 개인정보가 로그·표에 남음 | 로그에는 deliveryId·까닭만 있다 | 표에는 배송 ID·까닭·제공자 결과 코드·시각·오류 **분류**만 둔다. 주소·전화번호·본문·주문 ID는 넣지 않는다 |

## 2. 이번에 하는 것

1. `notification_cs_case_job` 표 하나를 더한다(마이그레이션 `0078`). 상태·시도·다음 시각·임대·중복 키·완료 시각을 갖는다.
2. `FanNotifyStore`에 `finishJob`·`leaseDueCsCases`·`saveCsCase`를 더한다. `finishJob`은 원장 기록·작업 삭제·CS 대기열 행 넣기를 **한 트랜잭션**으로 끝낸다.
3. `FanNotificationWorker`의 `#pendingCsCases` 배열을 없애고, 매 바퀴 표에서 한 건을 임대해 연다. 성공은 `DONE`, 재시도 가능 실패는 `RETRYING`+30초→1분→5분→30분→2시간→6시간→12시간, 8번째 실패는 `DEAD`다.
4. ops가 4xx로 거절하거나 `accepted:false`면 다시 보내도 같으므로 바로 `DEAD`다.
5. 정비 일 `notification-cs-case-purge`가 끝난 지 30일 [가정] 지난 `DONE`·`DEAD` 행을 지운다.
6. 시험: 메모리 저장소 단위 시험, 마이그레이션 정적 시험, 실제 PostgreSQL 통합 시험(작성만), 기존 CS 건 시험 고침, 수동 다시 보내기 재시작 회귀 시험.

## 3. 영속화 선택 — 새 표 하나

### 3.1 `notification_delivery`를 재사용하지 않는 이유

- `notification_delivery`는 **끝난 결과의 원장**이다. `PENDING`·`SENT`·`FAILED`·`DEAD`·`EXPIRED`만 있고 `next_attempt_at`·`lease_until`·`attempts`가 없다.
- `sent_at` 월 파티션 표라 기본 키가 `(dedup_key, sent_at)`이고, 90일 뒤 파티션째 지운다. 작업 큐 상태를 원장 행에 얹으면 "결과"와 "아직 할 일"이 한 행에 섞이고, 파티션 정리와 임대 갱신이 서로를 방해한다.
- CS 건 열기는 배송 자체가 아니라 **그 배송을 근거로 ops에 건을 여는 일**이다. 배송 상태를 바꾸지 않는다.

### 3.2 `notification_job`을 재사용하지 않는 이유

- `notification_job`은 채널별 발송 작업이다. `channel` 검사가 `EMAIL`·`WEB_PUSH`·`ALIMTALK`·`SMS`뿐이고, 워커가 그 작업을 집어 실제 메일·푸시·문자를 보낸다.
- CS 건 열기는 받는 사람에게 보내는 것이 아니다. 끼워 넣으면 `delivery_job_due_backlog{kind}`·채널 지표·DEAD 경보가 CS 건과 뒤섞인다.
- `notification_job`은 `notification_dedup` 외래 키가 있어, CS 건마다 중복 키 행을 따로 만들어야 한다.

### 3.3 그래서 `notification_cs_case_job` 하나

- 이름은 `notification_cs_resend_job`이 아니라 `notification_cs_case_job`으로 한다. 이 표가 하는 일은 **CS 건 열기**이고, 실제 다시 보내기는 `notification_job`이 맡기 때문이다. 소유자가 다른 이름을 원하면 구현 전에 바꾼다(뜻은 같다).
- 새 서비스·새 워커 배포는 만들지 않는다. 기존 `core-svc`의 `FanNotificationWorker`가 같은 바퀴에 한 건씩 처리한다.

## 4. 표와 마이그레이션

`services/core-svc/migrations/0078_notification_cs_case_job.sql`:

```sql
-- F-06-9 GAT-252-cs: 알림 실패 CS 건 열기 대기열(notify §4.10.1, ADR-0109의 임대 꼴).
-- 발송 워커가 DEAD·EXPIRED 예매 확정 이메일을 끝낼 때 같은 트랜잭션에서 한 행을 넣는다.
-- 배송 ID·까닭·제공자 결과 코드·시각·시도/임대/오류 분류만 있고 주소·전화번호·본문·주문 ID는 없다.
create table "notification_cs_case_job" (
  "event_key" text primary key,
  "delivery_id" uuid not null,
  "reason" text not null,
  "provider" text,
  "result_code" text,
  "occurred_at" timestamptz not null,
  "status" text not null default 'PENDING',
  "attempts" integer not null default 0,
  "next_attempt_at" timestamptz not null,
  "lease_until" timestamptz,
  "last_error" text,
  "created_at" timestamptz not null,
  "updated_at" timestamptz not null,
  "completed_at" timestamptz,
  constraint "notification_cs_case_job_status_check"
    check ("status" in ('PENDING', 'RETRYING', 'DONE', 'DEAD')),
  constraint "notification_cs_case_job_reason_check"
    check ("reason" in ('BOUNCED', 'COMPLAINED', 'DEAD', 'EXPIRED')),
  constraint "notification_cs_case_job_provider_check"
    check ("provider" is null or "provider" in ('ses', 'solapi')),
  constraint "notification_cs_case_job_attempts_check" check ("attempts" >= 0),
  constraint "notification_cs_case_job_event_key_check"
    check (char_length("event_key") between 1 and 200),
  constraint "notification_cs_case_job_error_check"
    check ("last_error" is null or char_length("last_error") <= 64)
);

create index "notification_cs_case_job_due_idx"
  on "notification_cs_case_job" ("next_attempt_at")
  where "status" in ('PENDING', 'RETRYING');
create index "notification_cs_case_job_delivery_idx"
  on "notification_cs_case_job" ("delivery_id");

-- 발송기: 넣고, 집고, 상태·시도·임대·완료 칸만 고친다. 지우기는 정비 역할만 한다.
grant select, insert, update on "notification_cs_case_job" to core_notify;
grant select, delete on "notification_cs_case_job" to core_maintenance;
```

- `event_key`는 기존 `notifyCsCaseEventKey(deliveryId)`인 `notify-undelivered:{deliveryId}`다. ops `cs_case_request.event_key`와 같은 값이라, 같은 배송은 표에서도 ops에서도 한 건이다(`services/ops-svc/migrations/0030_cs_case_deadlines.sql` 27~32행).
- `delivery_id`는 **원래 배송**이다. 다시 보내기 배송이 실패하면 워커가 `job.resendOf ?? deliveryId`로 원래 ID를 쓴다(기존 동작과 같다).
- `reason`은 `BOUNCED`·`COMPLAINED`·`DEAD`·`EXPIRED`를 모두 받되, 이번 구현은 워커 경로의 `DEAD`·`EXPIRED`만 넣는다. 제공자 경로를 나중에 같은 표로 옮길 수 있게 타입을 맞춘다.
- `last_error`는 `http-503`·`timeout`·`rejected`·오류 클래스 이름 같은 **분류만** 64자 안에 넣는다. 응답 본문·주소·전화번호·주문 ID는 넣지 않는다.
- `core_app`에는 권한을 주지 않는다. 팬 경로가 이 표를 읽거나 쓸 이유가 없다.
- `meta/_journal.json`에 `idx: 78`, `when: 1796000000024`, `tag: 0078_notification_cs_case_job`을 더한다(0077 뒤).
- Drizzle 스키마 `services/core-svc/src/modules/notify/adapters/db/schema.ts`에 같은 표를 적는다. 부분 인덱스는 `drizzle-orm`의 `.where()`에 `status in ('PENDING', 'RETRYING')` 조건을 준다.

## 5. 포트와 워커 인터페이스

### 5.1 기록과 포트

`services/core-svc/src/modules/notify/domain/fan-notify-records.ts`:

```ts
export type NotifyCsCaseJobStatus = 'PENDING' | 'RETRYING' | 'DONE' | 'DEAD';

export interface NotifyCsCaseJob {
  /** `notify-undelivered:{deliveryId}`. ops cs_case_request.event_key와 같은 값 */
  eventKey: string;
  /** 원래 배송 ID. 다시 보내기 배송이면 job.resendOf */
  deliveryId: string;
  reason: NotifyCsCaseReason;
  provider: 'ses' | 'solapi' | null;
  resultCode: string | null;
  occurredAt: Date;
  status: NotifyCsCaseJobStatus;
  /** 결과를 적은 횟수. 임대만 하고 죽으면 늘지 않는다(임대 만료 뒤 다시 집는다) */
  attempts: number;
  nextAttemptAt: Date;
  leaseUntil: Date | null;
  /** 분류만(응답 본문·주소·전화번호·주문 ID 없음) */
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
}
```

`services/core-svc/src/modules/notify/domain/fan-notify-ports.ts`의 `FanNotifyStore`에 셋을 더한다. 나머지 메서드는 그대로 둔다.

```ts
export interface FanNotifyStore {
  // …기존 메서드…

  /**
   * 발송 원장 기록·발송 작업 삭제·CS 건 대기열 행 넣기를 한 트랜잭션으로 끝낸다.
   * csCase가 없으면 지금의 insertDelivery+deleteJob과 같다. 대기열 행이 이미 있으면 그 행은 바꾸지 않는다.
   */
  finishJob(record: {
    job: NotificationJob;
    delivery: NotificationDeliveryRecord;
    csCase?: NotifyCsCaseJob;
  }): Promise<void>;

  /** due(PENDING·RETRYING, next_attempt_at <= now, 임대 없음/만료)를 짧은 트랜잭션에서 집어 임대를 건다 */
  leaseDueCsCases(now: Date, limit: number, leaseMs: number): Promise<NotifyCsCaseJob[]>;

  /** 임대를 쥔 PENDING·RETRYING 행만 고친다. DONE·DEAD를 되돌리지 않는다 */
  saveCsCase(record: NotifyCsCaseJob): Promise<void>;
}
```

- `finishJob`은 Drizzle에서 `db.transaction` 안에서 `notification_delivery` insert → `notification_job` delete → `notification_cs_case_job` insert(`onConflictDoNothing`) 순서로 쓴다. 중간에 하나라도 실패하면 전부 롤백되어 작업이 남고 다음 바퀴에 다시 집힌다.
- 메모리 저장소는 `this.insertDelivery`·`this.deleteJob`을 통해 구현해 기존 시험의 하위 클래스 갈고리(`notify-push-sms-fallback.test.ts`의 `insertDelivery` 덮어쓰기)를 깨지 않는다. `csCases` 맵을 공개해 시험이 읽는다.
- `saveCsCase`의 Drizzle 조건은 `where event_key = $1 and status in ('PENDING', 'RETRYING')`이다. 임대 소유자 칸은 두지 않는다. `lease_until`과 상태 조건이 `notification_job`·`webhook_delivery`와 같은 보호를 하고, 소유자 ID를 더해도 새로 막는 것이 없다(ADR-0109의 꼴).

### 5.2 워커

`FanNotificationWorker`에서 바뀌는 것:

- `#pendingCsCases`·`#csCaseRetryAtMs`를 지운다. 대신 `#csCaseUnavailableUntilMs`(재시도 가능한 실패 뒤 30초 동안 다른 행을 집지 않는 전역 쉼) 하나만 둔다.
- `processDue`는 지금처럼 CS 건을 먼저 한 건 처리하고, 그다음 발송 작업을 집는다. CS 건이 새로 생기는 것은 발송 작업을 끝낸 뒤라, 같은 바퀴에 바로 열지 않고 다음 바퀴에 연다(기존 `N-T29/T2`의 'CS 건은 다음 바퀴' 뜻을 지킨다).
- `#flushCsCases`는 `leaseDueCsCases(now, 1, NOTIFY_LEASE_MS)`로 한 건만 집는다. 발송 작업을 오래 붙잡지 않으려는 값이다.

```ts
const [job] = await this.d.store.leaseDueCsCases(now, 1, NOTIFY_LEASE_MS);
if (!job) return;
const attempt = job.attempts + 1;
try {
  await this.d.csCases.open({
    deliveryId: job.deliveryId,
    reason: job.reason,
    provider: job.provider,
    resultCode: job.resultCode,
    occurredAt: job.occurredAt,
  });
  await this.d.store.saveCsCase({
    ...job, status: 'DONE', attempts: attempt, leaseUntil: null,
    lastError: null, updatedAt: now, completedAt: now,
  });
  this.#csCaseUnavailableUntilMs = 0;
} catch (e) {
  const retryable = !(e instanceof NotifyCsCaseUnavailable) || e.retryable;
  const error = csCaseErrorClassOf(e); // 'http-503'·'timeout'·'rejected'·오류 클래스. 메시지는 쓰지 않는다
  if (!retryable || attempt >= CS_CASE_MAX_ATTEMPTS) {
    await this.d.store.saveCsCase({
      ...job, status: 'DEAD', attempts: attempt, leaseUntil: null,
      lastError: error, updatedAt: now, completedAt: now,
    });
    this.#csCaseUnavailableUntilMs = 0;
    this.d.log?.({ level: 'error', kind: 'notify-cs-case-dead', deliveryId: job.deliveryId, reason: job.reason, attempts: attempt, error });
    return;
  }
  const next = new Date(now.getTime() + csCaseRetryDelayMs(attempt));
  await this.d.store.saveCsCase({
    ...job, status: 'RETRYING', attempts: attempt, nextAttemptAt: next,
    leaseUntil: null, lastError: error, updatedAt: now,
  });
  this.#csCaseUnavailableUntilMs = now.getTime() + 30_000;
  this.d.log?.({ kind: 'notify-cs-case-retry', deliveryId: job.deliveryId, reason: job.reason, attempt, nextAt: next.toISOString(), error });
}
```

- `#finish`는 `insertDelivery`+`deleteJob` 대신 `finishJob`을 부른다. CS 건은 `status`가 `DEAD`·`EXPIRED`이고, `kind === 'BOOKING_CONFIRMED'`이고, 실제 채널이 `EMAIL`일 때만 만든다(지금 조건 그대로).
- `csCases` 싱크가 없으면(설정 없는 시험) 행을 만들지 않는다. `LogNotifyCsCaseSink`만 있으면 행은 만들어지고 다음 바퀴에 바로 `DONE`이 된다(운영에서 ops 주소가 없을 때의 동작과 같다).
- `NOTIFY_LEASE_MS`(120초)는 재사용한다. 새 상수는 `CS_CASE_MAX_ATTEMPTS = 8`과 `csCaseRetryDelayMs`뿐이다.

```ts
export const CS_CASE_MAX_ATTEMPTS = 8;
const CS_CASE_RETRY_DELAYS_MS = [
  30_000, 60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 43_200_000,
] as const;
export const csCaseRetryDelayMs = (attempt: number): number =>
  CS_CASE_RETRY_DELAYS_MS[Math.max(0, Math.min(CS_CASE_RETRY_DELAYS_MS.length - 1, attempt - 1))]!;
```

### 5.3 차례와 상태

| 단계 | 하는 일 | 상태·칸 |
| --- | --- | --- |
| 1. 넣기 | `finishJob`이 원장 insert·작업 delete·대기열 insert를 한 트랜잭션으로 | `PENDING`, `attempts=0`, `next_attempt_at=now`, `lease_until=null` |
| 2. 집기 | `leaseDueCsCases`가 due 행을 `FOR UPDATE SKIP LOCKED`로 잡고 `lease_until=now+120s` | `PENDING`/`RETRYING` 그대로, 임대만 |
| 3. 열기 | `csCases.open`이 ops 내부 `POST /internal/v1/cs-cases` 호출(같은 `event_key`) | 성공하면 4, 실패하면 5 |
| 4. 끝 | `saveCsCase(status='DONE', attempts+1, completed_at=now, lease_until=null)` | `DONE` |
| 5. 미루기 | 재시도 가능: `RETRYING`, `attempts+1`, `next_attempt_at=now+지연` | 8번째 실패는 `DEAD` |
| 5'. 버리기 | 4xx·`accepted:false`: `DEAD`, `attempts+1`, `completed_at=now` | `DEAD` |
| 6. 다시 집기 | 임대가 끝난 `PENDING`·`RETRYING` 행을 다른 워커가 집는다 | 처음부터 다시 |
| 7. 정리 | `notification-cs-case-purge`가 `DONE`·`DEAD` 30일 [가정] 지난 행을 지운다 | — |

- 같은 `event_key`가 이미 있으면 `finishJob`의 `onConflictDoNothing`이 새 행을 만들지 않는다. 이미 `DONE`인 행은 다시 열지 않는다.
- ops가 같은 `event_key`를 다시 받으면 `cs_case_request` 기본 키가 중복 건을 막고 `accepted:true`와 같은 `caseId`를 준다. 그래서 "열고 응답 전에 죽어 임대 만료 뒤 다시 엶"은 안전하다.
- 임대를 쥔 채 응답하지 못한 워커는 120초 뒤 다른 워커가 집는다. 늦게 깨어난 워커의 `saveCsCase`는 `DONE`·`DEAD`를 되돌리지 못한다.
- **수동 CS 다시 보내기**는 기존 `POST /v1/ops/notification-deliveries/{deliveryId}/resends` 그대로다. core가 `notification_job`을 만들고 202를 주며, 작업은 DB에 있으므로 재시작해도 새 워커가 집는다. 이 묶음은 그 회귀 시험만 더한다.
- **읽기 경로**는 새로 만들지 않는다. CS 담당자는 지금처럼 ops `GET /v1/ops/cases`(SCR-045)에서 건을 본다. 대기열 행은 내부 작업 상태이고 화면에 내보내지 않는다. `DEAD` 행은 화면에 보이지 않으므로 Q3에 남긴다.

### 5.4 제공자 웹훅 경로는 왜 그대로 두는가

- `ProviderEvents`의 `BOUNCED`·`COMPLAINED`는 지금 그 자리에서 ops를 부르고, ops가 503이면 웹훅이 503을 돌려 제공자가 같은 사건을 다시 보내게 한다(`provider-events.ts` 189~205행, `http-notify-cs-cases.ts` 43~87행). 제공자 재전송이 곧 영속 재시도다.
- 이 경로까지 같은 표로 옮기면 `notification_provider_event` 적재·원장 `provider_*` 갱신·대기열 넣기를 또 한 트랜잭션으로 묶어야 한다. 이번 몫은 워커가 만드는 CS 건(재전송해 줄 제공자가 없는 것)을 살리는 데 집중한다. 통합은 Q1로 남긴다.

## 6. 시험 계획

시험 이름은 장부가 읽는 `N-T29`·`N-T30`과 세부 번호를 단다. 아직 쓰지 않은 번호는 `N-T29 ⑫`부터, `N-T30 ⑫`다.

| 파일 | 이름(정본 ID·세부) | 보는 것 | 기준 트리에서 실패하는 까닭 |
| --- | --- | --- | --- |
| `services/core-svc/test/notify-cs-case-queue.test.ts`(새, Vitest) | `N-T29 ⑳-a 0078은 notification_cs_case_job과 상태·이유·시도·다음 시각·임대·완료 칸, 부분 인덱스, core_notify·core_maintenance 권한을 만든다` | SQL에 표·CHECK·부분 인덱스·권한이 있고 `core_app` 권한이 없음, 저널이 0077 뒤 idx 78, `event_key` 기본 키 | 0078 SQL 파일이 없다 |
| 같은 파일 | `N-T29 ⑫ DEAD·EXPIRED 예매 확정 이메일은 원장·작업 삭제와 같은 저장소 호출로 CS 대기열 행을 남기고, 재시작한 워커가 집어 한 번 연다` | 첫 `processDue`는 원장 `DEAD`·작업 삭제·행 `PENDING`(ops 호출 0), 같은 저장소를 쓰는 새 워커의 다음 `processDue`는 ops 1건·행 `DONE`·`attempts=1`·`completedAt`. `EXPIRED`와 `resendOf`→원래 배송도 같다. 저장소 스파이로 워커가 `finishJob`을 한 번만 부르고 `insertDelivery`·`deleteJob`을 따로 부르지 않는지도 본다. 트랜잭션 원자성은 통합 ⑳-c가 본다 | `NotifyCsCaseJob` 타입·`finishJob`·`csCases`가 없다 |
| 같은 파일 | `N-T29 ⑬ 같은 배송의 CS 건 요청을 두 번 넣어도 행 하나이고 ops 요청도 한 번이다` | `finishJob`을 같은 `event_key`로 두 번, 이미 `DONE`인 행도 다시 만들지 않음, ops 1건 | 대기열 표가 없다 |
| 같은 파일 | `N-T29 ⑭ 임대가 살아 있으면 다른 워커가 집지 않고, 임대가 끝나야 다시 집는다` | T에 임대(120초), T+119초 두 번째 워커 0건, T+121초 1건. 두 워커가 같은 행을 동시에 열지 않음 | 임대 개념이 없다 |
| 같은 파일 | `N-T29 ⑮ ops 503이면 30초 뒤로 미루고, 성공하면 DONE이 되며, 늦은 저장은 DONE을 되돌리지 않는다` | 첫 실패 `RETRYING`·`attempts=1`·`next=+30s`·임대 없음. 전역 30초 쉼 동안 due인 두 번째 CS 행은 집지 않고(0건) 같은 시각 due인 발송 작업은 1건 보낸다. 쉼이 끝나면 두 번째 행을 열고 다음 바퀴에 첫 행을 열어 `DONE`·`attempts=2`. 옛 행으로 `saveCsCase(RETRYING)`해도 `DONE` 유지 | 재시도·상태 보호·전역 쉼이 없다 |
| 같은 파일 | `N-T29 ⑯ 8번째 실패는 DEAD이고 그 뒤로는 집지 않으며 오류 로그 한 줄만 남긴다` | 30초→1분→5분→30분→2시간→6시간→12시간 뒤 8번째 실패 `DEAD`·`attempts=8`·`completedAt`, 그 뒤 `leaseDueCsCases` 0건, `notify-cs-case-dead` 로그 한 줄이 `level:'error'`·`deliveryId`·`reason`·`attempts`·`error`를 싣는다 | 최대 시도·DEAD가 없다 |
| 같은 파일 | `N-T29 ⑰ 다시 보내도 같은 4xx·accepted:false는 바로 DEAD이고 재시도하지 않는다` | `NotifyCsCaseUnavailable(422,false)`·2xx `accepted:false` → `DEAD`·`attempts=1`, 다음 바퀴 0건. DEAD 뒤 옛 RETRYING 행을 `saveCsCase`해도 `DEAD`·`attempts` 유지, 다시 집기 0건 | 분류·즉시 DEAD·DEAD 보호가 없다 |
| 같은 파일 | `N-T29 ⑱ 대기열 행과 로그에는 배송 ID·까닭·분류만 있고 이메일·전화번호·주문 ID·응답 본문이 없다` | 오류 메시지에 `fan@example.test`·전화번호를 넣어도 `lastError`는 클래스/상태만, 표 행에 `deliveryId`·`reason`·`occurredAt`·`provider`·`resultCode`·`lastError`가 있고 로그 JSON에 PII 없음. retry 로그에 `deliveryId`·`reason`·`error`가 있음 | 표·로그가 없다 |
| 같은 파일 | `N-T29 ⑲ 예매 확정 이메일이 아닌 끝(문자·웹 푸시·다른 종류)과 싱크가 없을 때는 대기열 행을 만들지 않는다` | SMS `DEAD`·`EVENT_CANCELLATION_CONFIRMED` 이메일 `DEAD`·`csCases` 없음 → `csCases` 0행 | 조건·싱크 분기가 없다 |
| `services/core-svc/test/notify-cs-cases.test.ts`(고치지 않음) | `N-T29/T2 …` 기존 이름 유지(블랙박스 회귀) | 기존 시험을 그대로 둔다. 새 표 단언은 위 새 파일 ⑫~⑲가 맡고, 이 파일은 기존 동작 회귀만 본다. 구현이 바뀌어도 통과해야 한다 | 지금 통과하는 기존 회귀(고치지 않음) |
| `services/core-svc/test/notify-cs-case-queue.test.ts`(새 Vitest) | `N-T30 ⑫ 다시 보내기 작업은 새 워커가 재시작 뒤 임대해 한 번 보내고 원장 resendNo=1이다`(회귀) | `NotificationResends`가 만든 `notification_job`을 같은 저장소의 새 `FanNotificationWorker`가 집어 `FakeMailTransport` 1통·원장 `resendNo=1`·대기열 행 0 | 지금도 통과하는 회귀 시험(작업이 이미 DB에 있음) |
| `services/core-svc/test/notify-cs-case-queue.test.ts`(새 Vitest) | `N-T29 ⑳-b 정비 일 목록에 notification-cs-case-purge가 있고 DONE·DEAD 30일 지난 행만 지운다` | `CORE_MAINTENANCE_TASK_NAMES`·`coreMaintenanceTasks`의 `daily`, SQL이 `status in ('DONE','DEAD')`·`completed_at < now()-30 days` | 정비 일이 없다 |
| `services/core-svc/test-int/notify-cs-case-queue.int.test.ts`(새, **작성만**) | `N-T29 ⑭ 두 연결이 동시에 집어도 한 행은 한 워커만 임대하고, 만료 전에는 다시 집히지 않으며 만료 뒤 다른 워커가 집는다` | 실제 PostgreSQL 18, 두 `DrizzleFanNotifyStore`, `Promise.all` 임대, 임대 시각·재집기 | 어댑터·표가 없다. Docker 필요 |
| 같은 파일 | `N-T29 ⑳-c 0078이 실제 PostgreSQL에 적용되고 core_notify·core_maintenance 권한이 정확하며 finishJob은 한 트랜잭션이다(대기열 CHECK 실패면 원장·작업도 롤백)` | 표 칸·CHECK·부분 인덱스·`has_table_privilege`, **워커 `processDue`가 실제 `finishJob`을 타서** 원장 1행·작업 삭제·대기열 1행과 다음 바퀴 ops 1건, 201자 `eventKey`로 실패시키면 원장 0·작업 남음·대기열 0 | 어댑터·표·워커 배선이 없다. Docker 필요 |
| 같은 파일 | `N-T29 ⑳-d 정비 일은 DONE·DEAD 30일 지난 행만 지우고 PENDING·RETRYING·최근 행은 남긴다` | 31일 전 `DONE`·`DEAD` 삭제, 29일 전 `DONE`·`PENDING` 유지 | 정비 일이 없다. Docker 필요 |
| `services/core-svc/test-int/sale-eligibility.int.test.ts`(고침, **작성만**) | 기존 정비 일 목록 단언 | `notification-cs-case-purge`를 목록에 더한다 | 목록이 다르면 실패. Docker 필요 |

- 단위 시험은 Docker 없이 돈다. 새 표는 메모리 저장소가 같은 규칙(중복 키·임대·상태 보호)을 지키는지 본다.
- 실제 시험 배치는 `services/core-svc/test/notify-cs-case-queue.test.ts`(새 Vitest) 하나에 `⑫`~`⑳-b`와 `N-T30 ⑫`를 모은 것이다. `⑳-a`도 이 파일에서 0078 SQL·저널을 읽는다. 기존 `notify-cs-cases.test.ts`·`notify-resend.test.ts`·`notify-maintenance.test.ts`는 고치지 않고 블랙박스 회귀로 남긴다. 별도 `migration-0078.test.ts`(`node --test`)는 두지 않는다.
- 통합 시험은 Docker가 필요해 이 묶음에서 **작성만** 하고 돌리지 않는다. 구현 확인 창에서 `D:/ticketpass-locks/docker` 잠금을 잡고 돈다.
- `N-T30 ⑫`는 기준 트리에서도 통과하는 회귀 시험이다. 실패 확인 표에 그렇게 적는다.
- 기존 `notify-cs-cases.test.ts`는 고치지 않았고, 그 파일의 30초 재시도 단언이 기존 뜻을 보존한다(§5.2의 일정).
- 시험은 `notification_cs_case_job` 표의 `last_error`에 메시지를 넣지 않는지, `event_key`가 `notify-undelivered:{uuid}`인지, `core_app`이 표에 닿지 못하는지까지 본다.

## 7. 손댈 파일(예정)

- 마이그레이션: `services/core-svc/migrations/0078_notification_cs_case_job.sql`(새), `migrations/meta/_journal.json`.
- 스키마·저장소: `services/core-svc/src/modules/notify/adapters/db/schema.ts`, `adapters/db/drizzle-fan-notify-store.ts`, `adapters/memory-fan-notify-store.ts`.
- 도메인·포트: `domain/fan-notify-records.ts`(`NotifyCsCaseJob`), `domain/fan-notify-ports.ts`(`finishJob`·`leaseDueCsCases`·`saveCsCase`), `domain/fan-notify.ts`(`notifyCsCaseEventKey`, `CS_CASE_MAX_ATTEMPTS`, `csCaseRetryDelayMs`).
- 유스케이스: `application/fan-notification-worker.ts`(메모리 배열 제거·`finishJob`·`#flushCsCases`), `adapters/http-notify-cs-cases.ts`(이벤트 키를 도메인에서 가져오기).
- 조립·정비: `src/maintenance-tasks.ts`(`notification-cs-case-purge`, `CORE_MAINTENANCE_TASK_NAMES`), `src/modules/notify/index.ts`(공개 이름).
- 시험: §6의 새 단위 파일 `notify-cs-case-queue.test.ts` 하나·새 통합 파일 `notify-cs-case-queue.int.test.ts` 하나, 기존 통합 시험 `sale-eligibility.int.test.ts` 고침. 기존 단위 시험 세 개는 고치지 않고 블랙박스 회귀로 둔다.
- 문서: `docs/data.md`(표·보존·권한), `docs/features/notify.md` §4.10.1·§10(큐·실패 차례), `docs/security/asvs/notify.md` 구현 상태 한 줄. §11의 지표·경보 표는 바꾸지 않는다.
- 만들지 않는 것: openapi·proto·Avro 계약, `packages/contracts`·`packages/api-client` 생성물, 새 서비스·배포, 관제 화면, 새 경보 규칙·지표.

## 8. 실패 시나리오

| 상황 | 기대 | 시험이 보는 곳 |
| --- | --- | --- |
| 원장을 쓴 직후 프로세스가 죽음 | 원장·작업 삭제·대기열 행이 한 트랜잭션이라 셋 다 있거나 셋 다 없다. 작업이 남으면 다시 집는다 | `N-T29 ⑫`·⑳-c |
| 두 파드가 같은 행을 집음 | 한 파드만 임대, 다른 파드는 0건. 둘 다 열어도 ops `event_key`가 한 건 | `N-T29 ⑭`(단위·통합) |
| 임대를 쥔 파드가 죽음 | 120초 뒤 다른 파드가 집어 연다. 늦은 저장은 끝난 행을 되돌리지 않는다 | `N-T29 ⑭`·⑱ |
| ops가 503 | 30초 뒤 재시도, 8번째 실패는 `DEAD`·`level:error`. 발송 작업은 계속 간다(전역 30초 쉼) | `N-T29 ⑮`·⑯ |
| ops가 4xx·`accepted:false` | 바로 `DEAD`, 재시도 0 | `N-T29 ⑰` |
| 같은 배송의 CS 건이 두 번 생김 | 표 한 행, ops 한 건 | `N-T29 ⑬` |
| 이메일이 아닌 채널이 DEAD | 대기열 행 0(지금처럼 이메일만 CS 건) | `N-T29 ⑲` |
| 실패 사유에 개인정보가 섞임 | 표·로그에는 분류만 | `N-T29 ⑱` |
| 수동 다시 보내기 뒤 재시작 | `notification_job`이 남아 새 워커가 한 번 보낸다 | `N-T30 ⑫` |
| 30일 지난 끝난 행 | 정비 일이 `DONE`·`DEAD`만 지운다 | `N-T29 ⑳-b`·⑳-d |

## 9. Docker·확인 명령

- 단위(이 PC, Docker 없음):
  - `corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-cs-case-queue.test.ts test/notify-cs-cases.test.ts test/notify-resend.test.ts test/notify-maintenance.test.ts`
    - `⑳-a` 마이그레이션 정적 시험도 이 Vitest 파일에 들어 있다(별도 `node --test test/migration-0078.test.ts`는 없다).
  - `corepack pnpm --filter @peaket/core-svc exec tsc --noEmit -p tsconfig.json`
- 통합(작성만, 이 묶음에서 실행하지 않음):
  - `corepack pnpm exec turbo run build --filter=@peaket/core-svc^...`
  - `corepack pnpm --filter @peaket/core-svc test:integration test-int/notify-cs-case-queue.int.test.ts`
  - `corepack pnpm --filter @peaket/core-svc test:integration test-int/sale-eligibility.int.test.ts`
- 문서·계약:
  - `python tools/doc-check/check_all.py`
  - `node tools/ci/ledger.mjs --batch F-06-9 --require`
  - `pnpm lint`
  - `corepack pnpm --filter @peaket/contracts gen:check`(바뀐 것이 없음을 확인)
  - `corepack pnpm --filter @peaket/api-client test`(바뀐 것이 없음을 확인)
- Docker·kind·k6는 쓰지 않는다. Prometheus 규칙을 바꾸지 않으므로 promtool도 쓰지 않는다.

## 10. 완료의 정의

- §6의 단위 시험이 모두 통과하고, `N-T30 ⑫` 회귀 시험도 통과한다.
- 통합 시험 둘은 작성되어 있고, Docker가 필요한 실행은 감독의 확인 창에 남는다.
- `notification_cs_case_job`이 마이그레이션·Drizzle 스키마·메모리 저장소에 있고, `finishJob`이 한 트랜잭션으로 원장·작업·대기열을 쓴다.
- 워커 재시작 뒤 `PENDING`·`RETRYING` 행이 다시 집히고, `DONE`·`DEAD`는 되돌아가지 않으며, 8번째 실패는 `DEAD`다.
- 표·로그에 이메일·전화번호·주문 ID·본문이 없다.
- `docs/data.md`·`docs/features/notify.md`·ASVS 구현 상태가 코드와 같다.
- 이 묶음이 끝나도 GAT-252 줄은 체크하지 않는다. 남은 것은 N-T32 2.5만 건 부하(T2), 실제 SES/Solapi(T4), Q1~Q4의 후속 판단이다.

## 실패 확인

- 시험 담당 `opencode-gat252-cs-test`가 구현 전 기준 트리(+ 이 커밋의 시험)에서 돌린 결과다. Docker·kind·k6는 쓰지 않았다.
- 시험 파일: `services/core-svc/test/notify-cs-case-queue.test.ts`(새, Vitest). 계획 §6의 `N-T29 ⑫`~`⑳-b`와 `N-T30 ⑫`를 한 파일에 모았다. 마이그레이션 정적 시험(⑳-a)도 같은 파일에서 `0078_notification_cs_case_job.sql`과 `_journal.json`을 읽는다.
- 의존 패키지 dist를 먼저 만든다(이 PC에 없었다): `corepack pnpm exec turbo run build --filter=@peaket/core-svc^...` — 5개 작업 성공.
- `corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-cs-case-queue.test.ts` — **11개 중 10개 실패, 1개 통과**. 시험별 첫 실패:
  - `N-T29 ⑫` — 원장 `DEAD`·작업 삭제까지는 진행했고 저장소 스파이 단언에서 `{ finishJob: 0, insertDelivery: 1, deleteJob: 1 }`(기대 `{ finishJob: 1, insertDelivery: 0, deleteJob: 0 }`)로 실패. 워커가 아직 `finishJob`을 쓰지 않고 원장·작업을 따로 쓴다는 뜻이다.
  - `N-T29 ⑬` — `finishJobOf`에서 `FanNotifyStore.finishJob이 없다`로 실패.
  - `N-T29 ⑭` — `finishJobOf`에서 `FanNotifyStore.finishJob이 없다`로 실패(임대 시험 전).
  - `N-T29 ⑮` — `rowFor`에서 `MemoryFanNotifyStore.csCases 맵이 없다`로 실패(503 재시도 전).
  - `N-T29 ⑯` — `queueExports`에서 `CS_CASE_MAX_ATTEMPTS 내보내기가 없다`로 실패(undefined, 기대 8).
  - `N-T29 ⑰` — `rowFor`에서 `MemoryFanNotifyStore.csCases 맵이 없다`로 실패(즉시 DEAD 전).
  - `N-T29 ⑱` — `rowFor`에서 `MemoryFanNotifyStore.csCases 맵이 없다`로 실패(PII 단언 전).
  - `N-T29 ⑲` — `csCasesOf`에서 `MemoryFanNotifyStore.csCases 맵이 없다`로 실패(0행 단언 전).
  - `N-T29 ⑳-a` — `readFileSync`가 `ENOENT: migrations/0078_notification_cs_case_job.sql`로 실패.
  - `N-T29 ⑳-b` — `CORE_MAINTENANCE_TASK_NAMES`에 `notification-cs-case-purge`가 없어 실패.
  - `N-T30 ⑫` — **통과(회귀)**. 다시 보내기 작업은 이미 `notification_job`에 영속하므로 새 워커가 재시작 뒤 한 번 보내고 원장 `resendNo=1`을 남긴다. 기준 트리에서도 통과한다.
- `corepack pnpm --filter @peaket/core-svc exec tsc --noEmit -p tsconfig.json` — 실패. 오류는 새 이름이 없다는 것뿐이다: `NotifyCsCaseJob` 미export(단위·통합), `DrizzleFanNotifyStore.finishJob`·`leaseDueCsCases` 없음. 문법 오류는 없다.
- 통합 시험 `services/core-svc/test-int/notify-cs-case-queue.int.test.ts`(새)는 작성만 했고 돌리지 않았다(Docker 필요). `N-T29 ⑭`(두 연결 동시 임대)·`⑳-c`(실제 0078·권한·워커 `processDue` 경로의 `finishJob`과 롤백)·`⑳-d`(30일 파기)를 담았다. `test-int/sale-eligibility.int.test.ts`의 정비 일 목록에 `notification-cs-case-purge`(daily)를 더했고, 이 파일도 Docker가 필요해 실행하지 않았다.

## 구현 결과

- 구현 담당 `opencode-gat252-cs-impl`이 2026-12-06에 구현했고, 커밋은 `0b52afb27`이다. 지정 단위 시험 24/24, `tsc --noEmit` 0, `pnpm lint` 0, `doc-check` 오류 0(기존 경고 13), `migration-check check`·`n1`·`roles` 0, `contracts gen:check` 통과다.
- **CI 정정(2026-12-06, PR #106, `opencode-gat252-cs-impl`)**: Squawk 2.74.0 `require-concurrent-index-creation`이 0078의 `notification_cs_case_job_due_idx`·`notification_cs_case_job_delivery_idx`를 지적했다. 로컬에는 Squawk가 없어 `migration-check`가 이 지적을 재현하지 못했다. 0078은 같은 트랜잭션에서 새 빈 표 `notification_cs_case_job`을 만든 뒤 그 표에만 due 부분 색인과 `delivery_id` 색인을 만들고, Drizzle 마이그레이션 트랜잭션 안에서는 `CREATE INDEX CONCURRENTLY`를 쓸 수 없다. 두 색인 모두 새 표에만 있어 기존 행·읽기 트래픽을 잠그지 않으므로 `tools/ci/squawk-exceptions.json`에 위 규칙의 예외(`expiresAt 2027-06-30`)를 더했다. 마이그레이션 SQL·제품 코드·시험은 바꾸지 않았다.
- **CI 실제 PostgreSQL 통합 정정(2026-12-06, PR #106, `opencode-gat252-cs-impl`)**: `test-int/notify-cs-case-queue.int.test.ts` N-T29 ⑳-c가 `core_app`의 `notification_cs_case_job` 접근이 없어야 한다고 보는데, 0004의 `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO core_app` 때문에 새 표에 `app_select: true`가 붙었다. 0033 `promoter_contract`처럼 0078 끝에서 `REVOKE SELECT, INSERT, UPDATE, DELETE ON "notification_cs_case_job" FROM core_app`을 실행해 기본 SELECT를 회수했고, `core_notify` SELECT/INSERT/UPDATE와 `core_maintenance` SELECT/DELETE는 그대로다. 실제 PostgreSQL 통합은 Docker가 있어 CI에서만 확인한다.

## 리뷰

- B등급이라 구현 리뷰는 하지 않고 **시험 리뷰만** 한다. 시험 리뷰 담당이 §6의 시험을 정본(notify §4.10.1·§10, data.md, ADR-0109·0389)과 이 계획에 대조해 지적·판정을 이 아래에 적는다.
- 특히 볼 것:
  - `finishJob`이 정말 한 트랜잭션인지(대기열 CHECK 실패 때 원장·작업이 롤백되는지), `onConflictDoNothing`이 같은 `event_key`를 한 행으로 두는지.
  - 임대 SQL이 `FOR UPDATE SKIP LOCKED`이고, `lease_until`이 살아 있는 행을 다른 워커가 집지 않는지, 만료 뒤에는 집는지.
  - `saveCsCase`가 `DONE`·`DEAD`를 되돌리지 않는지, 늦은 워커가 `RETRYING`으로 부활시키지 않는지.
  - 재시도 일정(30초·1분·5분·30분·2시간·6시간·12시간, 8번째 `DEAD`)과 전역 30초 쉼이 시험에 고정되어 있는지.
  - 표·로그에 이메일·전화번호·주문 ID·응답 본문이 없는지, `last_error`가 분류만인지.
  - 기존 `N-T29/T2` 시험을 약화하지 않고 표 단언으로 바꿨는지, `N-T30 ⑫`가 회귀임을 실패 확인에 적었는지.
  - 계약·생성물·새 지표·새 경보를 만들지 않았는지.

### 시험 리뷰 (2026-12-06, opencode-gat252-cs-review)

- **1차 판정(2026-12-06T15:05+09:00): 고정하지 않음(RV-01~05).** 시험 11개 가운데 10개가 구현 부재로 실패하고 `N-T30 ⑫` 하나가 통과한 것은 `## 실패 확인`과 같다. 실패한 10건의 첫 단언은 모두 `csCases`·`finishJob`·`CS_CASE_MAX_ATTEMPTS`·0078·정비 일 이름이 없어서이며, 시험 문법·기대값 버그는 아니다. 시험이 정의한 `NotifyCsCaseJob`·`finishJob`·`leaseDueCsCases`·`saveCsCase` 계약도 계획 §5와 같고, 0078 정적 SQL·칼럼·인덱스·권한 단언도 계획 §4가 정한 값이라 과잉 고정으로 보지 않는다.
- **확인한 명령과 결과**
  - `corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-cs-case-queue.test.ts test/notify-cs-cases.test.ts test/notify-resend.test.ts test/notify-maintenance.test.ts` — 24개 중 14 통과·10 실패. 실패 10건은 위 구현 부재, `N-T30 ⑫`는 통과(회귀). 기존 세 파일은 모두 통과했다.
  - `corepack pnpm --filter @peaket/core-svc exec tsc --noEmit -p tsconfig.json` — 오류 9건. 모두 `NotifyCsCaseJob` 미export와 `DrizzleFanNotifyStore.finishJob`·`leaseDueCsCases` 없음이다. 문법 오류는 없었다.
  - `python tools/doc-check/check_all.py` — 오류 0, 경고 13(기존 경고).
  - `corepack pnpm lint` — 0.
  - `corepack pnpm --filter @peaket/core-svc exec node --test test/migration-0078.test.ts` — 파일이 없어 실패(RV-05).
  - Docker 통합 시험 `test-int/notify-cs-case-queue.int.test.ts`·`test-int/sale-eligibility.int.test.ts`는 이 묶음에서 실행하지 않았다(계획대로 Docker 보류). 시험 커밋은 시험·계획만 바꿨고 제품 코드·`Batch-Grade`·계약 생성물은 건드리지 않았다.
- **고칠 것**

| 번호 | 정도 | 위치 | 지금 | 고칠 방향 |
| --- | --- | --- | --- | --- |
| RV-01 | 높음 | `services/core-svc/test/notify-cs-case-queue.test.ts:271~337`(N-T29 ⑫), `services/core-svc/test-int/notify-cs-case-queue.int.test.ts:227~248`(⑳-c) | ⑫는 `processDue` 뒤 최종 상태(원장 `DEAD`·작업 삭제·행 `PENDING`)만 본다. 워커가 `FanNotifyStore.finishJob`을 실제로 불렀는지, `insertDelivery`·`deleteJob`을 따로 부르지 않았는지 세지 않는다. 통합 ⑳-c도 `store.finishJob`을 직접 불러 저장소 트랜잭션만 보고 워커 배선은 보지 않는다. 그래서 워커가 `insertDelivery`→`deleteJob`→대기열 행 쓰기를 따로 해도 이 시험들은 통과하고, 계획 §1.2의 '원장을 쓴 직후 죽으면 CS 건이 사라진다'는 원자성이 지켜지지 않는다. | ⑫에서 `MemoryFanNotifyStore`의 `finishJob`을 스파이(또는 하위 클래스)로 감싸 CS 경로가 `finishJob`을 정확히 한 번 부르고 `insertDelivery`·`deleteJob`을 직접 부르지 않는지 단언한다. 통합에도 워커 `processDue` 경로를 넣어 실제 `finishJob`을 타는지 본다. |
| RV-02 | 중간 | `services/core-svc/test/notify-cs-case-queue.test.ts:392~420`(N-T29 ⑮), `:422~448`(⑯) | ⑮는 행 하나만 만들고 +29초에 `processDue`를 부른다. 그 행의 `nextAttemptAt`이 이미 +30초라 `leaseDueCsCases`가 0건인 것은 전역 30초 쉼이 없어도 같다. 같은 시각에 due인 발송 작업도 넣지 않아 '발송 작업은 계속 간다'를 보지 않는다. `#csCaseUnavailableUntilMs`를 지우거나 쉬는 동안 `processDue` 전체를 멈추는 구현도 통과한다. | ⑮에 T+1초에 due인 두 번째 CS 행과 발송 작업을 넣고, T+1초에는 두 번째 CS를 열지 않으면서 발송 작업은 처리하는지, T+30초 뒤 두 번째 CS를 여는지 본다. |
| RV-03 | 중간 | `services/core-svc/test/notify-cs-case-queue.test.ts:450~466`(N-T29 ⑰), `:392~420`(⑮) | ⑮는 `DONE`만 되돌리지 않는지 보고, ⑰은 `DEAD`로 만든 뒤 `saveCsCase`를 다시 부르지 않는다. `saveCsCase`가 `status <> 'DONE'`처럼 `DEAD`를 허용해 `DEAD`가 `RETRYING`으로 부활해도 모든 시험이 통과한다. 계획 §5.1·리뷰 'DONE·DEAD를 되돌리지 않는다'를 고정하지 못한다. | ⑰에서 `DEAD`가 된 뒤 옛 `RETRYING` 행을 `saveCsCase`로 저장해도 `DEAD`·`attempts`가 유지되고 `leaseDueCsCases`가 0건인지 본다. 또는 ⑮에 `DEAD` 변형을 더한다. |
| RV-04 | 낮음 | `services/core-svc/test/notify-cs-case-queue.test.ts:422~448`(N-T29 ⑯), `:468~496`(⑱) | ⑯은 `kind === 'notify-cs-case-dead'` 로그가 한 줄인지만 보고 `level: 'error'`를 보지 않는다. ⑱은 새 로그에서 PII 부재만 보고 `deliveryId`·`reason`·오류 분류가 있는지 보지 않는다. `level: 'info'`이거나 `{kind}`만 남기는 구현도 통과한다. | dead 로그에 `level:'error'`·`deliveryId`·`reason`·`attempts`·`error:'http-503'`을, retry 로그에 `deliveryId`·`reason`·`error:'SinkExploded'`를 단언한다. |
| RV-05 | 낮음 | `docs/review/plans/GAT-252-cs.md` §6 269·278~280행, §9 322행 | 계획 §6은 `services/core-svc/test/migration-0078.test.ts`(node --test)와 `notify-cs-cases.test.ts`·`notify-resend.test.ts`·`notify-maintenance.test.ts` 고침을 적었지만, 실제 커밋은 ⑳-a를 Vitest 새 파일에 넣고 기존 세 파일을 건드리지 않았다. §9의 `node --test test/migration-0078.test.ts`는 파일이 없어 실패한다. `## 실패 확인`은 합쳤다고 적지만 §6·§9는 그대로다. | (a) 계획 §6·§9를 실제 파일·명령으로 고치고 기존 시험은 블랙박스 회귀를 유지한다고 명시하거나, (b) 계획대로 `migration-0078.test.ts`를 만들고 기존 세 파일에 표 단언을 넣는다. 어느 쪽이든 `node --test` 명령이 통과해야 한다. |

- **RV-01~05 고침(2026-12-06, opencode-gat252-cs-test)**
  - RV-01: ⑫에 `MemoryFanNotifyStore` 스파이를 넣어 워커가 `finishJob` 정확히 1회, `insertDelivery`·`deleteJob` 직접 0회인지 본다. 통합 ⑳-c 정상 경로는 워커 `processDue`가 실제 `finishJob`을 타고 다음 바퀴에 ops를 한 번 연다.
  - RV-02: ⑮에 첫 실패 시각에 due인 두 번째 CS 행과 같은 시각 due인 정상 발송 작업을 넣었다. 전역 30초 쉼 동안 CS는 0건, 정상 발송은 1건이며, 쉼이 끝난 뒤 두 번째·첫 번째 CS 행이 차례로 `DONE`이 된다.
  - RV-03: ⑰에서 `DEAD`가 된 뒤 옛 `RETRYING` 행을 `saveCsCase`로 저장해도 `DEAD`·`attempts`가 유지되고 다시 집히지 않는지 본다.
  - RV-04: ⑯ `notify-cs-case-dead` 로그에 `level:'error'`·`deliveryId`·`reason`·`attempts`·`error`를, ⑱ retry 로그에 `deliveryId`·`reason`·`error`를, 표 행에 안전한 필드가 있는지 더했다.
  - RV-05: 계획 §6·§9를 실제 배치(새 Vitest 파일 하나에 ⑫~⑳-b와 `N-T30 ⑫`, `⑳-a` 포함, 기존 세 파일은 고치지 않음)로 고쳤고 `node --test test/migration-0078.test.ts` 명령을 지웠다.
  - 재실행: 24개 중 14 통과·10 실패(구현 부재), `tsc --noEmit`은 새 이름 부재 오류만, `python tools/doc-check/check_all.py` 오류 0.

- **닫힌 확인**: `finishJob`의 `onConflictDoNothing`(⑬), 임대 120초·만료 뒤 재집기(⑭), 30초→1분→5분→30분→2시간→6시간→12시간 뒤 8번째 `DEAD`(⑯), 4xx·accepted:false 즉시 `DEAD`(⑰), 표·로그 PII 부재(⑱), 비이메일 0행(⑲), 0078 정적 SQL·저널(⑳-a), 정비 일 `daily`·30일 파기(⑳-b), 수동 다시 보내기 재시작 회귀(`N-T30 ⑫`)는 계획과 맞는다. 웹 푸시 실패는 `FAILED`로 끝나 `DEAD`·`EXPIRED` 조건에 들지 않으므로 ⑲의 SMS·다른 종류 확인으로 충분하다고 보았다.

### 시험 재리뷰 (2026-12-06T15:40+09:00, opencode-gat252-cs-review)

- **판정: 시험 고정(frozen). RV-01~05 닫힘.** 1차 리뷰의 지적은 모두 시험 커밋 `7fcd9175c`에서 닫혔고, 이 재리뷰에서 새로 막는 지적은 없다. 1차 표의 줄 번호는 1차 커밋 기준의 이력이다.
- **RV-01 닫힘**: ⑫가 `finishJob` 1회·`insertDelivery`/`deleteJob` 직접 0회를 스파이로 보고, 통합 ⑳-c도 정상 경로를 워커 `processDue`로 돌려 원장 1행·작업 삭제·대기열 1행·다음 바퀴 ops 1건을 본다. 201자 `eventKey`는 프록시로 워커의 `finishJob` 경로에 주입해 원장·작업 삭제가 함께 롤백되는지 본다.
- **RV-02 닫힘**: ⑮가 전역 30초 쉼 동안 due인 두 번째 CS 행을 집지 않고 같은 시각 due인 정상 발송 작업은 1건 보내는지, 쉼이 끝난 뒤 두 CS 행이 차례로 `DONE`이 되는지 본다. `next_attempt_at` 순서는 계획 §6과 due 인덱스에 적힌 방향이라 시험 계약으로 받아들인다.
- **RV-03 닫힘**: ⑰이 `DEAD`가 된 뒤 옛 `RETRYING` 행을 `saveCsCase`해도 `DEAD`·`attempts`·`completedAt`이 유지되고 `leaseDueCsCases`가 0건인지 본다.
- **RV-04 닫힘**: ⑯이 dead 로그의 `level:'error'`·`deliveryId`·`reason`·`attempts`·`error:'http-503'`을, ⑱이 retry 로그의 `deliveryId`·`reason`·`error:'SinkExploded'`와 표 행의 안전한 필드를 본다. PII 부재 단언도 남아 있다.
- **RV-05 닫힘**: 계획 §6·§9가 실제 배치(새 Vitest 파일 하나, `migration-0078.test.ts` 없음)로 맞춰졌고 `node --test` 명령도 사라졌다. 이 재리뷰에서 §7의 잔여 파일 수와 §6 ⑲의 `EVENT_CANCELLATION_CONFIRMED` 이름도 실제 시험과 맞췄다.
- **재확인 명령**: `vitest run test/notify-cs-case-queue.test.ts test/notify-cs-cases.test.ts test/notify-resend.test.ts test/notify-maintenance.test.ts` — 24개 중 14 통과·10 실패. 실패 10건은 모두 `csCases`·`finishJob`·`CS_CASE_MAX_ATTEMPTS`·0078·정비 일 이름 부재이며 `N-T30 ⑫`는 통과(회귀). `tsc --noEmit -p tsconfig.json`은 `NotifyCsCaseJob` 미export와 `DrizzleFanNotifyStore.finishJob`·`leaseDueCsCases` 없음만 7건, `python tools/doc-check/check_all.py`는 오류 0·경고 13(기존), `pnpm lint`는 0. 통합 시험 둘은 작성만 했고 Docker 실행은 구현 확인 창에 남긴다.
- **범위**: 시험 커밋은 계획·시험만 바꿨고 제품 코드·계약 생성물·새 지표·새 경보가 없으며 `Batch-Grade`도 없다. 시험이 정의한 `NotifyCsCaseJob`·`finishJob`·`leaseDueCsCases`·`saveCsCase` 계약은 계획 §5와 같다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-gat252-cs-plan | deepseek-v4.1-flash | 2026-12-06T14:10:00+09:00 | 2026-12-06T14:40:00+09:00 |
| test | opencode-gat252-cs-test | deepseek-v4.1-flash | 2026-12-06T15:06:00+09:00 | 2026-12-06T15:20:00+09:00 |
| review | opencode-gat252-cs-review | deepseek-v4.1-flash | 2026-12-06T14:45:00+09:00 | 2026-12-06T15:05:00+09:00 |
| review | opencode-gat252-cs-review | deepseek-v4.1-flash | 2026-12-06T15:25:00+09:00 | 2026-12-06T15:40:00+09:00 |
| impl | opencode-gat252-cs-impl | deepseek-v4.1-flash | 2026-12-06T15:45:00+09:00 | 2026-12-06T16:10:00+09:00 |
| impl | opencode-gat252-cs-impl | deepseek-v4.1-flash | 2026-12-06T16:20:00+09:00 | 2026-12-06T16:30:00+09:00 |
| impl | opencode-gat252-cs-impl | deepseek-v4.1-flash | 2026-12-06T17:25:00+09:00 | 2026-12-06T17:40:00+09:00 |

## 열린 질문

- **Q1 제공자 웹훅 경로 통합**: `BOUNCED`·`COMPLAINED`도 같은 표에 넣고 웹훅은 200으로 빨리 끝낼지. 권장은 이번 범위 밖(제공자 재전송이 이미 영속 재시도다). 통합하면 `notification_provider_event` 적재·원장 갱신·대기열 넣기를 한 트랜잭션으로 묶는 별도 몫이 된다.
- **Q2 수동 다시 보내기 요청의 영속 멱등 키**: core가 작업을 만든 직후 응답 전에 죽고 ops가 503으로 기록한 좁은 창은 같은 `Idempotency-Key` 재호출이 두 번째 다시 보내기를 만들 수 있다. 고치려면 `notification_resend_request(idempotency_key PK, delivery_id, resend_no, created_at)` 같은 표가 필요하다. 권장은 이번 범위 밖, 후속 표 하나.
- **Q3 `DEAD` 대기열 행의 가시성·수동 재투입**: 8번 실패한 행은 ops 화면에 건이 없어 CS 담당자가 볼 수 없다. 이번에는 `level:error` 로그만 남긴다. 운영 화면·수동 재투입 API가 필요하면 별도 몫(관제 화면 변경은 이번 범위 밖).
- **Q4 대기열 지표·경보**: `notify_cs_case_job_due_backlog`·`notify_cs_case_job_dead_total`과 SEV3 규칙을 이번에 넣을지. 권장은 이번 범위 밖(로그만). 넣으면 notify §11·경보 규칙·promtool 시험이 함께 늘어난다.
- **Q5 값 승인**: 첫 재시도 30초, 8번째 실패 `DEAD`(약 20시간 36분), 임대 120초, 끝난 행 30일 보존. 정본에 없으므로 [가정]이다. 감독이 다른 값을 고르면 §5.2·§4를 고친다.
- **Q6 ADR 필요 여부**: 새 표·임대는 ADR-0109의 적용이고 CS 건 흐름은 ADR-0389의 후속이라 새 ADR 없이 계획·정본 문서로 남기는 안을 권장한다. 결정 기록을 따로 원하면 구현 전에 `docs/adr/`에 한 편 더한다.
