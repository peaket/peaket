# F-06-1-wallet 계획 — WALLET_OPEN_REMINDER 예약 생산자(GAT-250, T1)

- 기능 F-06-1(고객·CS·법정), 등급 B, 단계 `GAT-250`(wbs 5.6.1). 장부 범위는 기존 F-06-1과 같고, 이 슬라이스는 그 가운데 아직 남은 T1 하나만 다룬다.
- 기준 `origin/develop` `34f83b34c`, 작업 폴더 `D:/ticketpass-opencode-F-06-1`, 가지 `feature/lane4-F-06-1`.
- 정본: [docs/features/notify.md](../../features/notify.md) §4.1·§4.6·§8·§12·§14, [docs/features/offline-gate.md](../../features/offline-gate.md) §0·§2, [docs/design/d5-screen-blueprint.md](../../design/d5-screen-blueprint.md) §9.1·§9.1.1, [docs/planning/02-requirements.md](../../planning/02-requirements.md) FR-040, [docs/architecture.md](../../architecture.md) §3.2·§8.6.
- 값은 이 파일에 새로 정하지 않는다. 정본이 이미 정한 값은 위치만 가리키고, 이 슬라이스에서 정해야 하는데 정본에 없는 것은 `[열린 질문]`으로 모은다.
- 이번 턴 결론: **계획만 쓰고 멈춘다.** 생산자의 자료원·수신자 규칙·채널 묶음·예약 시각 표현이 정본에 충분히 정해져 있지 않아, 코드와 시험을 쓰면 추측이 된다. 시험·구현 커밋은 만들지 않았고 Docker·kind도 쓰지 않았다.
- **2026-12-05 감독 결정**: Q1~Q9를 추천안대로 확정했다(§15). 아래 본문의 "후보", "확정 아님", "계획만"은 결정 전 기록이다. 이번 슬라이스의 확정 범위와 구현 기본값은 §15가 이긴다.

## 0. 이번 턴에서 멈추는 곳

`WALLET_OPEN_REMINDER`의 **알림 종류·문자 허용·인테이크·워커**는 이미 있다(§1). 빠진 것은 그 작업을 **미리 잡아 두는 생산자** 하나다. 그런데 생산자를 제품 코드로 옮기려면 다음이 먼저 정해져야 한다.

1. 누가 생산자인가(ticket-svc의 티켓·기기 키 자료를 읽는 쪽인지, core-svc가 ticket-svc에 새 조회를 붙이는 쪽인지).
2. 어떤 자료를 어떤 경계로 읽는가(회차 시작 시각의 정본, 티켓 상태, 유효 기기 키 유무, 계정 상태).
3. 누구에게 몇 번 보내는가(티켓 한 장마다인지 계정·회차마다인지, 어떤 상태의 티켓을 넣는지, 키 등록을 언제 다시 보는지).
4. 어떤 채널 작업을 만드는가(이메일·웹 푸시·알림톡·문자를 모두 만드는지, 알림톡의 문자 대체에 맡기는지).
5. 두 번의 월렛 안내(전날·당일)와 24시간 전 키 미등록 안내를 중복 키로 어떻게 가르는가.
6. 예약 시각을 `next_attempt_at`으로 미루는지, 생산자가 그 시각에 맞춰 도는지(지금 `NotificationIntake.notice`는 `nextAttemptAt = now`로만 적는다).

이 여섯이 정해지기 전에는 "맞는 구현"과 "틀린 구현"을 가를 시험을 쓸 수 없다. 그래서 이 슬라이스는 계획과 열린 질문까지다.

## 1. 지금 있는 것(코드·시험에서 확인)

| 있는 것 | 확인한 자리 | 이 슬라이스에서 하지 않는 것 |
| --- | --- | --- |
| `WALLET_OPEN_REMINDER` 종류, `SMS_ALLOWED_KINDS`, `ALIMTALK_ALLOWED_KINDS`, `DUBIOUS_RETRY_KINDS`, 변수 `title`·`body`·`url`, 기본 문안, 알림함 `ENTRY` 분류 | `services/core-svc/src/modules/notify/domain/fan-notify.ts:37`·`:51-60`·`:68-78`·`:135`·`:193`·`:366-367`, `domain/notification-inbox.ts:50` | 새 종류·새 문안을 만들지 않는다 |
| `NotificationIntake.notice({kind,targetId,accountId,channel,vars,expiresAt?})`가 FAN 종류·ID·채널·문자 허용·알림톡 허용을 검사하고 `{kind}:{targetId}:{accountId}:{channel}` 중복 키로 작업을 적는다 | `services/core-svc/src/modules/notify/application/notification-intake.ts:415-432`·`:511-538` | 인테이크의 검사·중복 키 규칙을 바꾸지 않는다 |
| 워커의 문자 갈래는 `includeEmail=false, includePhone=true`로 전화번호를 묻고, `[피켓] ` 머리 본문으로 보내며, 번호가 없으면 재시도 없이 `FAILED`, 길이 초과는 `FAILED`다. 알림톡 갈래도 같은 번호 조회를 쓴다 | `services/core-svc/src/modules/notify/application/fan-notification-worker.ts:376-424`·`:430-491`·`:501-505`, `domain/fan-notify.ts:374` | 워커의 채널 동작을 바꾸지 않는다 |
| 이메일·웹 푸시 워커, 파일 대역 메일·푸시·문자, 인테이크·워커 시험 | `application/fan-notification-worker.ts`, `adapters/file-*-transport.ts`, `test/notify-channels.test.ts` 등 | 새 전송기·새 대역을 만들지 않는다 |
| ticket-svc의 `ticket` 표: 현재 보유자 `account_id`, `event_id`, `event_starts_at`, `status`, `payer_account_id` | `services/ticket-svc/src/modules/ticket/adapters/db/schema.ts:37-79` | 표 구조를 바꾸지 않는다 |
| ticket-svc의 `device_key`: 티켓당 유효 키 하나(부분 유일 인덱스), `registered_at`, `revoked_at` | `services/ticket-svc/src/modules/ticket/adapters/db/schema.ts:157-180` | 키 등록·폐기 로직을 바꾸지 않는다 |
| core-svc의 `event`: `starts_at`, `entry_opens_at` 등 회차 일정의 정본 | `services/core-svc/src/modules/catalog/adapters/db/schema.ts:372` 부근, `services/core-svc/src/modules/notify/adapters/db/drizzle-event-directory.ts:10-16` | catalog 표·일정 규칙을 바꾸지 않는다 |
| identity `RecipientQueryService.BatchGetRecipients`의 `include_phone`(전화번호는 `true`일 때만) | `docs/api/proto/peaket/identity/v1/identity.proto` `BatchGetRecipientsRequest`, `services/identity-svc/src/modules/session/inbound/recipient-query.grpc.ts` | identity 계약을 바꾸지 않는다 |
| 입장 키 알림의 생산자 패턴: ticket-svc가 `device_key_notice` 행을 잡아 core 내부 입구로 보내는 반복 | `services/ticket-svc/src/modules/ticket/application/device-key-notices.ts`, `start.ts`의 `DEVICE_KEY_NOTICE_EVERY_MS` | 이 패턴을 그대로 복사하지 않는다(아래 §3) |

**없는 것(확인)**

- `NotificationIntake.notice`를 부르는 제품 코드가 없다. 호출은 시험뿐이다(`services/core-svc/test/notify-channels.test.ts:131` 등).
- core-svc notify에는 예약 생산자·스케줄러·생산자 표가 없다. `FanNotificationWorker`는 이미 적힌 작업을 집어 보낼 뿐이다(`main.ts:544-546`).
- core-svc에는 회차의 티켓 보유자 목록을 읽는 질의가 없다. `NotificationEventDirectory`는 `find(eventId)` 하나이고(`drizzle-event-directory.ts:10-16`), 티켓은 core-svc DB에 없다.
- ticket-svc에는 회차·기간으로 티켓 보유자를 나열하는 질의가 없다. `listHeld(accountId,eventId,statuses)`는 계정·회차 하나씩이고(`domain/ports.ts:84-86`), `ListHeldTickets` gRPC도 같은 모양이다(`ticket.proto:331-343`).
- core-svc의 내부 입구에는 임의 `notice`를 받는 경로가 없다. 지금 있는 것은 `trade-events`·`ticket-events`·`transfer-events`·`identity-events` 같은 사건별 입구다(`services/core-svc/src/modules/notify/inbound/internal-notify*.ts`).
- `NotificationIntake.notice`는 `nextAttemptAt`을 받지 않는다. `enqueue`가 `now`로 적는다(`notification-intake.ts:511-527`). 정본 notify §4.1은 "시각을 잡는 안내는 `next_attempt_at`으로 미룬다"고만 하고, 누가 언제 그 값을 넣는지는 정하지 않는다.
- ticket-svc의 `device_key_notice` 같은 생산자 표·재시도·정리 규칙은 `WALLET_OPEN_REMINDER`에 없다.

## 2. 정본이 이미 정한 것

### 2.1 알림의 뜻·일정·채널

- 뜻: 공연 전날·당일 아침에 월렛을 열어 두게 하고, 입장 시작 24시간 전까지 입장용 휴대폰 키 등록이 없는 티켓의 보유자에게 등록을 안내한다. `docs/features/offline-gate.md:15`·`:70`·`:112`, `docs/design/d5-screen-blueprint.md:4253`.
- 시각: d5 §9.1의 한 줄이 정본이다. 전날 안내·당일 아침 안내·입장 24시간 전 키 미등록 안내의 시각과 "밤이면 앞의 20:00" 규칙은 `docs/design/d5-screen-blueprint.md:4253`·`:4318`에 있다. KST(UTC+9)이고 한국은 서머타임이 없다.
- 채널: d5 §9.1은 "이메일 + 알림톡·문자(+웹 푸시)"로 적고, notify §8 표는 "이메일 + 알림톡·문자(+웹 푸시)"·"Solapi 계정·템플릿 심사 전에는 이메일과 웹 푸시뿐"이라고 적는다(`docs/features/notify.md:854`). FR-040은 이메일과 알림톡/SMS를 "서로 보완하도록 동시에" 보낸다고 적는다(`docs/planning/02-requirements.md:116`).
- 종류·문자: `WALLET_OPEN_REMINDER`는 문자 허용 종류이고, 결과를 모르는 실패를 한 번 더 보내는 종류다(`fan-notify.ts:51-60`·`:68-69`). 문자 본문은 `[피켓] ` 머리를 붙인다(`fan-notify.ts:374`).
- 중복 키의 일반 규칙: `{알림 종류}:{대상 ID}:{사건 ID 또는 상태 버전}:{받는 계정 ID}:{채널}`(`docs/design/d5-screen-blueprint.md:4323`). 인테이크는 사건 ID 자리를 `targetId`로 접어 `{kind}:{targetId}:{accountId}:{channel}`을 쓴다(`notification-intake.ts:429`).
- 예약 시각: "시각을 잡는 안내(공연 전날 18:00 등)와 60초 모아 보내기는 `next_attempt_at`으로 미룬다"(`docs/features/notify.md:156`). 워커는 `nextAttemptAt`이 지난 작업만 집는다(`application/fan-notification-worker.ts:135-158`, `FanNotifyStore.leaseDueJobs`).

### 2.2 지금 구현이 지키는 경계

- 인테이크는 `WALLET_OPEN_REMINDER`를 `EMAIL`·`WEB_PUSH`·`ALIMTALK`·`SMS` 모두 받을 수 있다. 다만 `SMS`는 `SMS_ALLOWED_KINDS`, `ALIMTALK`은 `ALIMTALK_ALLOWED_KINDS`를 지난다(`notification-intake.ts:415-432`).
- 워커의 SMS는 전화번호가 없거나 `include_phone` 응답이 비면 재시도 없이 `FAILED`다(`fan-notification-worker.ts:396-402`). 이메일은 주소가 없으면 `no-email`로 재시도한다(`:255-257`).
- 워커의 알림톡은 같은 요청에서 `disableSms=false` 대체를 대행사에 맡기고, 대행사가 한 요청에서 대체하지 못한 영구 실패만 같은 예매의 문자 작업을 더 만든다(`fan-notification-worker.ts:426-491`). 이 대체는 `BOOKING_CONFIRMED`에만 있다(`:481`). `WALLET_OPEN_REMINDER` 알림톡이 실패하면 지금은 문자 작업을 더 만들지 않는다.

## 3. 빠진 생산자 — 후보 셋(아직 고르지 않음)

### 3.1 후보 A: ticket-svc가 생산자

ticket-svc가 `ticket`·`device_key`를 읽어 대상과 시각을 계산하고, core-svc의 새 내부 입구(예: `POST /internal/v1/notify/wallet-reminders`)나 새 Kafka 사건으로 `WALLET_OPEN_REMINDER` 작업을 만들게 한다.

- 좋은 점: 티켓 보유자·현재 보유자·유효 기기 키를 이미 아는 쪽이 ticket-svc다. `device_key_notice`처럼 "사건을 적어 두고 보내는 반복" 패턴을 재사용할 수 있다.
- 나쁜 점: 회차 시작·입장 시작의 정본은 core-svc `event`다. ticket-svc의 `ticket.event_starts_at`은 발권 때 복사한 값이라 연기·일정 변경을 반영하는지가 정본에 없다. core-svc에 새 내부 입구를 더해야 하고, 그 입구의 계약(어떤 사건을 받는지)이 아직 없다.

### 3.2 후보 B: core-svc가 생산자

core-svc가 `event`에서 다가오는 회차를 고르고, ticket-svc에 새 조회(예: `ListWalletReminderCandidates(eventId, from, to)` gRPC 또는 내부 HTTP)를 붙여 보유자·키 등록 상태를 받은 뒤, `NotificationIntake.notice`로 작업을 만든다.

- 좋은 점: 회차 일정·알림 원장·인테이크가 core-svc에 있고, 시험을 core-svc 단위에서 닫기 쉽다(사용자 지시의 "core-svc 시험 파일"과도 맞는다).
- 나쁜 점: ticket-svc에 새 조회 계약이 필요하고, `docs/api/proto/README.md`의 호출자 허용 표를 고쳐야 한다. core-svc가 ticket-svc의 내부 사정(현재 보유자·키 유효성)을 어디까지 알아야 하는지 경계가 새로 생긴다. 회차당 티켓 수가 큰 경우 페이지·커서·배치 상한도 정해야 한다.

### 3.3 후보 C: core-svc가 ticket DB를 직접 읽기

core-svc가 ticket DB의 `ticket`·`device_key`를 직접 조회한다.

- 좋은 점: 새 계약이 없다.
- 나쁜 점: `docs/architecture.md` §3.2의 바운디드 컨텍스트·DB 소유 규칙을 깬다. 이 저장소의 서비스 경계와 맞지 않아 후보에서 뺀다.

**추천(확정 아님)**: 후보 B. 이유는 회차 일정의 정본과 알림 원장이 core-svc에 있고, 생산자의 시각·중복 키·채널 결정을 한 곳에서 시험할 수 있기 때문이다. 다만 ticket-svc 조회 계약과 호출자 허용 표를 먼저 정해야 한다(열린 질문 Q1·Q2).

## 4. 생산자 인터페이스(후보, 확정 아님)

아래는 후보 B를 골랐을 때의 모양이다. 시험·구현은 이 모양이 감독 결정으로 확정된 뒤에 쓴다.

```ts
// core-svc notify domain (후보)
export interface WalletReminderCandidate {
  ticketId: string;
  eventId: string;
  accountId: string;
  /** core event.starts_at(정본). 연기·변경이 반영된 값 */
  eventStartsAt: Date;
  /** core event.entry_opens_at. 없으면 null */
  entryOpensAt: Date | null;
  /** 그 티켓에 지금 유효한 device_key가 있는가 */
  keyRegistered: boolean;
  /** ISSUED·ACTIVE 등 대상 상태만 원천에서 거른 뒤 넘긴다 */
  status: 'ISSUED' | 'ACTIVE';
}

export interface WalletReminderSource {
  /**
   * 지금부터 window.to까지 안에 안내 시각이 도래하는 후보를 준다.
   * 페이지·배치 상한은 구현이 정한다. 같은 후보를 두 번 줘도 인테이크 중복 키가 막는다.
   */
  listDue(now: Date, until: Date): Promise<readonly WalletReminderCandidate[]>;
}

export class WalletOpenReminderProducer {
  constructor(d: {
    source: WalletReminderSource;
    intake: Pick<NotificationIntake, 'notice'>;
    clock: Clock;
    /** 채널 묶음·문안·expiresAt 정책. 확정 전에는 넣지 않는다 */
  });
  runOnce(now: Date): Promise<{ planned: number; created: number; duplicate: number; skipped: number }>;
}
```

- `runOnce`가 후보마다 전날·당일·24시간 전 안내 중 도래한 것을 골라 `intake.notice`를 부른다. 인테이크는 지금처럼 `nextAttemptAt = now`로 적으므로, 생산자가 도래 시각에 맞춰 자주 돌아야 한다. 예약 시각을 미래로 적는 방식(`nextAttemptAt` 확장)을 고르면 `NotificationIntake.notice`의 입력에 `nextAttemptAt?`을 더해야 한다(열린 질문 Q6).
- 후보 B에서 ticket-svc 조회는 `WalletReminderSource`의 운영 어댑터가 맡는다. 단위 시험은 이 포트만 가짜로 두고, 인테이크·저장소·워커는 진짜를 쓴다(경계 가짜 규칙).
- 후보 A를 고르면 core-svc 쪽은 `NotificationIntake.notice`를 부르는 새 내부 입구만 갖고, 시각·대상 계산은 ticket-svc의 생산자가 맡는다. 그때는 core-svc 시험이 아니라 ticket-svc 시험이 중심이 된다.

## 5. 자료원·질의(후보)

### 5.1 필요한 값

| 값 | 정본·소유 | 지금 있는 자리 | 비고 |
| --- | --- | --- | --- |
| 회차 시작 시각 | core-svc `event.starts_at` | `catalog` 표, notify `DrizzleNotificationEventDirectory`는 `find`만 | ticket-svc `ticket.event_starts_at`은 발권 때 복사본이라 연기 반영 여부가 불명 |
| 입장 시작 시각 | core-svc `event.entry_opens_at` | catalog 표 | d5의 "입장 10:00 전이면 08:00" 판정에 필요 |
| 현재 보유자 | ticket-svc `ticket.account_id` | ticket 표 | 양도 뒤 바뀐다. `payer_account_id`가 아니다 |
| 티켓 상태 | ticket-svc `ticket.status` | ISSUED·ACTIVE·TRANSFER_PENDING·CANCEL_REQUESTED·REFUNDED·FLAGGED·VOIDED | 어떤 상태를 대상으로 할지 정본에 없다 |
| 유효 기기 키 유무 | ticket-svc `device_key` | 티켓당 `revoked_at IS NULL` 행 하나 | 24시간 전 키 미등록 안내에 필요 |
| 계정 상태·연락처 | identity | `BatchGetRecipients`의 `status`·`email`·`phone` | 워커가 보낼 때 읽는다. 생산자가 미리 읽을 필요는 없다 |

### 5.2 후보 질의(티켓 원천이 ticket-svc일 때)

- 회차·기간으로 대상 티켓을 고른다: `event_starts_at`이 `[from, to)` 안에 있고, `account_id`가 있고, `status`가 대상 집합에 들며, 필요하면 `NOT EXISTS (device_key WHERE ticket_id = t.id AND revoked_at IS NULL)`로 키 미등록만 고른다.
- 인덱스: `ticket_event_idx`(`event_id`)와 `device_key_active_key`(부분 유일)는 이미 있다. 기간 조회용 `event_starts_at` 인덱스는 없다. 큰 회차를 한 번에 읽지 않도록 커서·배치 상한이 필요하다.
- core-svc가 부르는 새 조회라면 `docs/api/proto/README.md`의 호출자 허용 표에 core-svc를 더하고, 응답에 이메일·전화번호를 싣지 않는다(계정 ID·티켓 ID·회차 ID·시각·키 유무만).
- 회차 일정은 core-svc `event`에서 읽는다. ticket-svc의 `event_starts_at`을 정본으로 쓰지 않는다.

## 6. 일정과 KST 경계

정본 값은 d5 §9.1·§9.1.1에 있고, 이 계획은 그 값을 새로 정하지 않는다. 구현이 맞출 경계의 후보는 아래와 같다.

| 안내 | 정본의 시각(위치만) | KST 경계 후보 | 확정 전 확인 |
| --- | --- | --- | --- |
| 전날 월렛 열기 | d5 `4253` | 회차 시작일(KST) 전날 18:00 | 회차 시작일이 자정을 넘기는 공연의 '전날' 정의 |
| 당일 아침 월렛 열기 | d5 `4253`·`4318` | 회차 시작일 09:00, 입장 시작이 10:00 전이면 08:00 | "입장 시작"은 `event.entry_opens_at`인지 `event.starts_at`인지 |
| 입장 24시간 전 키 미등록 | d5 `4253`·`4318`, offline-gate `70` | 회차 시작(또는 입장 시작) 24시간 전. 그 시각이 21:00~08:00 KST면 앞의 20:00으로 당김 | 24시간 기준이 시작인지 입장 시작인지, "앞의 20:00"이 같은 날인지 전날인지 |
| 공통 밤 경계 | d5 `4318` | 21:00:00 이상 08:00:00 미만을 밤으로 본다. 08:00:00부터 낮 | 이미 정해진 시각(18:00·09:00·08:00)은 밤 규칙에 걸리지 않는다 |

- 시각 계산은 UTC+9 고정이다(한국은 서머타임 없음). `isNightKst`와 같은 UTC+9 방식(`fan-notify.ts:433-437`)을 쓴다.
- 경계 직전·경계를 시험하려면 가짜 시계로 `18:00:00`·`17:59:59.999`·`09:00:00`·`08:00:00`·`21:00:00`·`20:59:59.999`를 둔다. 다만 아래 열린 질문이 정해지기 전에는 단언할 대상이 없다.
- 회차가 연기되거나 취소되면 이미 잡아 둔 안내를 어떻게 할지(작업 삭제·`expiresAt`·발송 직전 재확인)가 정본에 없다. `notification_job`에는 삭제·취소 경로가 있고, 워커는 `EXPIRED`만 본다.

## 7. 받는 사람

정본은 "보유자"라고만 적는다(`d5 4253`). 후보 규칙은 아래와 같다.

| 안내 | 후보 대상 | 확정 전 확인 |
| --- | --- | --- |
| 전날·당일 월렛 열기 | 그 회차의 `ticket.account_id`(현재 보유자)가 있고, 티켓 상태가 유효한(ISSUED·ACTIVE) 행 | `TRANSFER_PENDING`·`CANCEL_REQUESTED`·`FLAGGED`를 넣을지, 양도 요청 중인 표를 받는 사람에게 보낼지 |
| 24시간 전 키 미등록 | 위 대상 가운데 그 티켓에 `device_key(revoked_at IS NULL)`이 없는 행 | 키를 등록한 뒤 작업을 보내기 전에 취소할지(발송 직전 재확인), 키가 폐기된 뒤에는 어떻게 할지 |
| 계정 상태 | identity가 `MERGED`·`DELETED`·`NOT_FOUND`면 워커가 실패/재시도로 끝낸다 | 생산자가 미리 걸러야 하는지(불필요한 작업·실패 지표를 줄이는 문제) |
| 한 계정에 여러 장 | 후보는 티켓 한 장마다 한 행 | 계정·회차마다 한 통으로 묶을지, 티켓마다 한 통인지. 문안에 티켓 수를 넣을지 |

- "보유자"를 `payer_account_id`로 읽으면 양도받은 사람이 빠지고 결제자가 받는다. 정본의 '보유자'는 현재 보유자(`ticket.account_id`)로 읽는 것이 맞다고 보지만, 이 해석도 열린 질문 Q3에 넣는다.
- 한 계정이 같은 회차 표를 여러 장 가진 경우, 티켓마다 작업을 만들면 같은 계정에 여러 통이 간다. d5의 "보유자"와 중복 키의 `{대상 ID}`가 무엇을 가리키는지가 정해져야 한다.

## 8. 중복 키

일반 규칙은 d5 §9.1.1(`4323`)이고, 인테이크는 `{kind}:{targetId}:{accountId}:{channel}`을 쓴다(`notification-intake.ts:429`). 이 슬라이스에서 정해야 하는 것은 `targetId`와 사건 구분자다.

| 후보 | 전날 | 당일 | 24시간 전 키 미등록 | 문제 |
| --- | --- | --- | --- | --- |
| targetId = 회차 ID | `WALLET_OPEN_REMINDER:{eventId}:{accountId}:EMAIL` | 같은 키 | 같은 키 | 전날·당일·키 안내가 서로 중복으로 막힌다 |
| targetId = 회차 ID + 단계 | `…:{eventId}:D-1:{accountId}:EMAIL` | `…:{eventId}:D0:{accountId}:EMAIL` | `…:{eventId}:KEY24:{accountId}:EMAIL` | 단계 이름·구분자를 새로 만든다(정본에 없음) |
| targetId = 티켓 ID | `…:{ticketId}:{accountId}:EMAIL` | 같은 키 | 같은 키 | 전날·당일이 막히고, 계정 단위 문안과 티켓 단위 키가 섞인다 |

- 정본의 일반 규칙은 "사건 ID 또는 상태 버전" 자리를 두고 있으므로, 전날·당일·키 안내를 서로 다른 사건/판으로 보아야 한다. 그 이름을 무엇으로 할지는 정본에 없다.
- 같은 사건이 다시 와도 한 번만 가야 한다. 생산자가 같은 후보를 여러 번 읽어도 인테이크 중복 키가 막아야 한다.
- `expiresAt` 기본값은 인테이크가 `now + 24시간`으로 잡는다(`notification-intake.ts:526`). 전날 18:00 작업이 24시간 뒤 만료되면 공연 시작 전에 만료될 수 있다. 안내별 쓸모 기한을 정해야 한다(열린 질문 Q7).

## 9. 시험(계획)

열린 질문이 풀린 뒤, 후보 B를 고르면 아래 시험을 쓴다. 지금은 쓰지 않았다.

| 파일(후보) | 이름(정본 ID) | 보는 것 |
| --- | --- | --- |
| `services/core-svc/test/notify-wallet-reminder.test.ts` | `N-T19 ⑳`(새 세부) | 가짜 `WalletReminderSource`가 준 후보로 전날 18:00·당일 09:00/08:00·24시간 전 키 미등록 작업이 정확한 시각 경계에 만들어지고, 두 번째 바퀴에 중복 0·작업 0 |
| 같은 파일 | `N-T19 ㉑` | 키 등록 유무·티켓 상태·보유자(현재 보유자 vs 결제자)에 따라 대상이 갈리고, 제외 사유가 지표/로그에 남는다 |
| 같은 파일 | `N-T19 ㉒` | 채널 묶음(이메일·웹 푸시·알림톡·문자)이 정본대로 만들어지고, 전화번호가 없으면 문자 작업이 `FAILED`(재시도 없음), 이메일·웹 푸시는 그대로 |
| 같은 파일 | `N-T19 ㉓` | 연기·취소·일정 변경 뒤 이미 잡은 작업의 처리(삭제·EXPIRED·발송 직전 재확인) |
| `services/ticket-svc/test/wallet-reminder-source.test.ts`(후보 A·B의 원천) | `N-T19 ㉔` | 회차·기간·상태·현재 보유자·유효 키 조건의 질의가 정확하고, 이메일·전화번호를 응답에 싣지 않는다 |
| `services/core-svc/test-int/...`(Docker 필요) | `N-T19 ⑳` 통합 | 실제 PostgreSQL에서 후보 질의·인테이크·워커가 한 줄기로 돌고, 파일 대역 메일·문자·푸시가 각각 한 번 받는다. CI 통합 잡에서 돌린다 |

- 단위 시험의 가짜는 경계에만 둔다: 시계, `WalletReminderSource`(다른 서비스), 메일·문자·푸시 전송기. 인테이크·중복 키·워커는 진짜를 쓴다.
- 세부 번호는 기존 시험이 쓰지 않은 것을 고른다. F-06-1의 장부는 세부 번호가 없는 행이라 `ledger --batch F-06-1`은 지금처럼 '자동 시험'으로 센다.
- 시험 값은 코드 상수와 다르게 고른다(경계 −1ms·정각, 다른 회차·다른 계정, 키 있음/없음, 전화번호 없음).
- `notify-channels.test.ts`의 `N-T19 ⑦`은 이미 `intake.notice`로 `WALLET_OPEN_REMINDER`를 만드는 경로를 본다. 새 시험은 그 위에 **생산자**를 더한다.

## 실패 확인

- 기준 트리: 계획 커밋 `5b93bb96f` 뒤·구현 전. 새 시험 두 파일만 더한 상태에서 아래를 돌렸다.
- core-svc: `corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-wallet-reminder.test.ts` → 시험 9개 중 9개 실패(통과 0). 까닭 한 줄: `application/wallet-open-reminder.ts`가 없어 ⑳·㉑·㉒ 6개가 `월렛 안내 생산자 모듈이 아직 없다`, `application/wallet-reminder-guard.ts`가 없어 ㉓ 3개가 `월렛 안내 가드 모듈이 아직 없다`로 실패한다.
- ticket-svc: `corepack pnpm --filter @peaket/ticket-svc test test/wallet-reminder-candidates.test.ts` → 시험 2개 중 2개 실패(통과 0). 까닭 한 줄: `application/wallet-reminder-candidates.ts`가 없어 `월렛 안내 후보 조회 모듈이 아직 없다`로 실패한다.
- core-svc의 `test` 스크립트는 `vitest run && node --test "test/migration-*.test.ts"`라 파일 인자가 전체 스위트로 번진다. 새 파일만 보려고 같은 실행을 `exec vitest run`으로 좁혔다. 두 패키지 `typecheck`는 통과한다(동적 가져오기라 구현 전 모듈이 없어도 컴파일된다).
- 시험이 단언하지 않은 것(계획 §15에 없음): `runOnce` 결과의 `planned`·`created` 합계 정의(작업 수인지 계정·슬롯 수인지. 두 번째 바퀴 `created: 0`만 본다), ticket-svc 후보 조회의 limit 1,000 밖 입력 처리(거절인지 자름인지), 가드 생성자의 인자 모양(계획은 "같은 source·events로 만든다"만 정해 시험은 `{ source, events, clock }` deps 객체로 본다). `NotifyEvent`가 `entryOpensAt`·`status`를 함께 준다고도 본다(§15.2·ADR-0438 결정 2). 구현이 다르면 시험을 고치기 전에 이 절에 적는다.
- 구현이 들어온 뒤 같은 시험을 다시 돌려 통과를 확인한다. Docker가 필요한 통합 시험은 CI 통합 잡에 맡기고 이 작업 폴더에서는 돌리지 않는다.

## 11. 손댈 파일(후보, 확정 아님)

- 후보 B(core-svc 생산자):
  - `services/core-svc/src/modules/notify/application/wallet-open-reminder.ts`(새 생산자)
  - `services/core-svc/src/modules/notify/domain/fan-notify-ports.ts`(`WalletReminderSource` 포트)
  - `services/core-svc/src/modules/notify/adapters/grpc-wallet-reminder-source.ts`(ticket-svc 조회 어댑터, 새 계약 확정 뒤)
  - `services/core-svc/src/modules/notify/notify.module.ts`·`main.ts`(조립·주기 실행)
  - `services/core-svc/src/modules/notify/application/notification-intake.ts`(예약 시각을 미래로 적는 방식을 고르면 `nextAttemptAt` 입력)
  - `docs/api/proto/...`(ticket-svc 조회 계약)·`docs/api/proto/README.md`(호출자 허용 표), `packages/contracts` 생성물
- 후보 A(ticket-svc 생산자):
  - `services/ticket-svc/src/modules/ticket/application/wallet-reminders.ts`(새 생산자)
  - `services/ticket-svc/src/modules/ticket/domain/ports.ts`·`adapters/db/...`(대상 조회)
  - `services/ticket-svc/src/start.ts`(주기 실행)
  - `services/core-svc/src/modules/notify/inbound/internal-notify-wallet.controller.ts`(새 내부 입구), `notify.module.ts`
  - `docs/features/notify.md` §4.6·§8, `docs/features/offline-gate.md` §2, 필요하면 `docs/data.md`
- 표·마이그레이션: 원천 조회만으로 되면 새 표가 필요 없다. 생산자 상태(마지막으로 잡은 시각·보낸 표시)를 남겨야 하면 표·마이그레이션이 필요하고, 그때는 `docs/data.md`와 마이그레이션 검사를 함께 본다.
- 이번 슬라이스에서 실제로 바꾼 파일은 이 계획 파일 하나다.

## 12. 차례와 게이트(막힘 해소 뒤)

1. 감독이 §14의 Q1~Q5(막는 질문)를 정한다. 필요하면 정본(notify·offline-gate·d5)·ADR·계약을 먼저 고친다.
2. 시험 담당이 계획 §9의 시험을 쓰고, 기준 트리에서 실패를 확인해 §10에 적는다.
3. 구현 담당이 시험을 고치지 않고 생산자·조립을 만든다.
4. 게이트: `pnpm --filter @peaket/core-svc typecheck`, `pnpm --filter @peaket/core-svc test`, `pnpm lint`, `python -I -X utf8 tools/doc-check/check_all.py`, `node tools/ci/ledger.mjs --batch F-06-1 --require`, `node tools/ci/release-scope.mjs --check`, 필요하면 `node tools/ci/trace-check.mjs --ids "N-T19"`.
5. Docker 통합 시험은 CI 통합 잡에 맡긴다. kind·브라우저·k6는 이 슬라이스에서 쓰지 않는다.

## 13. 완료의 정의(이 슬라이스)

- 이번 턴: 계획 커밋 하나가 이 파일만 바꾸고, 열린 질문이 §14에 모두 적혀 있다. 시험·구현 커밋은 없다.
- 막힘 해소 뒤: §9의 시험이 기준 트리에서 실패한 기록이 §10에 있고, 구현이 그 시험을 통과하며, §12의 게이트가 통과한다. `WALLET_OPEN_REMINDER` 작업이 전날·당일·24시간 전 키 미등록의 정확한 시각에 만들어지고, 같은 사건은 채널마다 한 번만 나가며, 키 등록·연기·취소·전화번호 없음의 경계가 시험으로 고정된다.
- 이 슬라이스가 끝나도 실제 SES·Solapi·VAPID 운영 키와 대행사 계약은 미실행이고 F-06-6은 `막힘` 그대로다.

## 14. 열린 질문(막는 것부터)

> 2026-12-05 감독 결정으로 Q1~Q9는 닫혔다(§15). 아래 Q1~Q9는 결정 전 기록이고, Q10~Q16은 §15.2~§15.4의 구현 기본값으로 닫았다.

### 막는 질문

- **Q1. 생산자 소유와 계약**: 후보 A(ticket-svc 생산자 + core 새 내부 입구)와 후보 B(core-svc 생산자 + ticket-svc 새 조회) 가운데 무엇을 고르는가? 새 gRPC/HTTP/Kafka 계약의 이름·호출자 허용 표·응답 모양은 무엇인가? (정본에 없음)
- **Q2. 회차 일정의 정본**: 전날·당일·24시간 전 계산에 core `event.starts_at`·`entry_opens_at`을 쓰는가? ticket-svc `ticket.event_starts_at`은 연기·일정 변경을 반영하는가? 반영하지 않으면 core 일정을 어떻게 ticket-svc 생산자에게 전달하는가?
- **Q3. 수신자 단위**: 계정·회차마다 한 통인가, 티켓 한 장마다 한 통인가? `payer_account_id`가 아니라 현재 보유자(`ticket.account_id`)로 보는가? 한 계정이 같은 회차 표를 여러 장 가지면 어떻게 묶는가?
- **Q4. 대상 티켓 상태**: ISSUED·ACTIVE만인가? TRANSFER_PENDING·CANCEL_REQUESTED·FLAGGED를 넣는가? 양도 요청 중인 표의 받는 사람·보낸 사람에게 보내는가?
- **Q5. 키 미등록 판정 시점**: 생산자가 후보를 고를 때 한 번만 보는가, 워커가 보내기 직전에 다시 보는가? 후보를 고른 뒤 키를 등록하면 안내를 취소하는가? 키가 폐기되면 다시 보내는가?
- **Q6. 채널 작업 묶음**: 이메일·웹 푸시·알림톡·문자를 각각 작업으로 만드는가? "알림톡·문자"를 알림톡 하나(대행사 문자 대체)로 보는가, 문자 작업을 따로 만드는가? local·ci에서 Solapi가 없을 때 무엇을 만드는가?
- **Q7. 중복 키의 사건 구분자와 쓸모 기한**: 전날·당일·키 안내를 가르는 `targetId`/사건 구분자는 무엇인가? 각 작업의 `expiresAt`은 얼마인가(인테이크 기본 24시간이면 전날 작업이 공연 전에 만료될 수 있다)?
- **Q8. 예약 시각을 적는 자리**: 생산자가 도래 시각에 자주 돌아 `nextAttemptAt = now`로 적는가, `NotificationIntake.notice`에 `nextAttemptAt`을 더해 미래 시각으로 적는가? 정본 notify §4.1의 "`next_attempt_at`으로 미룬다"를 어느 쪽으로 구현하는가?
- **Q9. 일정 변경·취소**: 연기·취소·회차 시작 변경 때 이미 잡은 작업을 지우는가, `EXPIRED`로 끝내는가, 발송 직전에 회차 상태를 다시 보는가? 재확인을 하면 어떤 포트로 무엇을 보는가?

### 막지 않지만 정해야 하는 질문

- **Q10. "입장 10:00 전이면 08:00"의 기준**: `event.entry_opens_at`인가 `event.starts_at`인가? 입장 시작이 08:00보다 이르거나 공연 시작이 08:00보다 이르면 안내를 skip하는가, 당기는가?
- **Q11. 24시간 전의 기준**: 공연 시작 24시간 전인가 입장 시작 24시간 전인가? "밤이면 앞의 20:00"은 같은 날 20:00인가 전날 20:00인가? 24시간 전이 20:00~21:00 사이면 그대로 두는가?
- **Q12. 문안과 링크**: `WALLET_OPEN_REMINDER`의 `vars`는 지금 `title`·`body`·`url`만 받는다(`fan-notify.ts:193`). 공연명·회차 시각·장소를 넣으려면 허용 변수를 늘려야 하는가? 링크는 `/my/tickets`인가 `/my/tickets/{ticketId}`인가? 문안은 누가 정본에 쓰는가?
- **Q13. 계정 상태·연락처**: `MERGED`·`DELETED` 계정을 생산자가 미리 거르는가? 이메일·전화번호가 없는 계정에도 작업을 만드는가(워커가 재시도/실패로 끝낸다)?
- **Q14. 대량·성능**: 회차당 티켓 수가 큰 경우 후보 조회의 배치·커서·상한은 얼마인가? 생산자 주기(예: 1분)와 한 바퀴 처리량은? 정본 notify §4.1은 낱건 초당 수백 건 아래를 말하지만, 이 안내의 대상 규모는 정본에 없다.
- **Q15. 지표·관측**: 생산자 밀림·후보 수·제외 사유를 어떤 지표로 내는가? notify §11의 `notify_text_skipped_total{reason}`·`notify_suppressed_total`을 재사용하는가? 새 지표 이름은 무엇인가?
- **Q16. 시험 위치**: 후보 B를 고르면 `services/core-svc/test/`의 새 파일에서 가짜 `WalletReminderSource`로 시험할 수 있다. 후보 A를 고르면 `services/ticket-svc/test/`가 중심이 된다. 사용자 지시의 "core-svc 시험 파일"과 후보 A가 어긋나므로, 후보 A를 고를 때 시험 위치를 어떻게 할지 감독이 정해야 한다.

## 15. 감독 결정(2026-12-05)과 이번 슬라이스 확정 범위

Q1~Q9를 추천안대로 확정했다. Q10~Q16은 막지 않는 질문이라 구현 기본값을 아래처럼 정한다. 이 절이 §3~§14의 후보·열린 질문보다 이긴다.

### 15.1 결정

| 질문 | 확정 |
| --- | --- |
| Q1 생산자 소유 | core-svc notify가 생산자다(후보 B). ticket-svc에 회차 단위 후보 조회 gRPC를 더한다. |
| Q2 일정 정본 | core `event.starts_at`·`entry_opens_at`만 쓴다. ticket-svc `ticket.event_starts_at`은 일정 계산에 쓰지 않는다. |
| Q3 수신자 단위 | 현재 보유자 `ticket.account_id` 기준. 같은 계정·회차는 슬롯마다 한 통으로 묶는다. |
| Q4 티켓 상태 | `ISSUED`·`ACTIVE`만. `TRANSFER_PENDING`·`CANCEL_REQUESTED`·`FLAGGED` 등은 넣지 않는다. |
| Q5 키 재확인 | 생산자와 발송 직전 워커가 모두 본다. 키가 등록됐으면 작업을 `EXPIRED`로 끝낸다. |
| Q6 채널 | `EMAIL` + `SMS`. 웹 푸시·알림톡은 이번 슬라이스에서 만들지 않는다. |
| Q7 중복 키·만료 | `WALLET_OPEN_REMINDER:{eventId}:{slot}:{accountId}:{channel}`, slot은 `D-1`·`DAY`·`24H`. `expiresAt`은 회차 시작. |
| Q8 예약 시각 | `NotificationIntake.notice`에 `nextAttemptAt?`을 더해 미래 시각을 작업에 적는다. |
| Q9 연기·취소 | 발송 직전 재확인에서 회차 상태·시작 시각·보유자·티켓 상태·키를 다시 보고, 깨졌으면 `EXPIRED`. 새 일정은 생산자가 다음 바퀴에 새 슬롯으로 만든다. |

### 15.2 시각·실행 기본값

- `D-1`: `starts_at`의 KST 날짜 전날 18:00.
- `DAY`: `starts_at`의 KST 날짜 09:00. `entry_opens_at`(없으면 `starts_at`)이 10:00 KST 전이면 08:00.
- `24H`: `entry_opens_at`(없으면 `starts_at`) 24시간 전. 그 시각이 21:00 이상이거나 08:00 미만이면 그 시각 바로 앞의 20:00 KST로 당긴다.
- `starts_at`이 이미 지난 회차는 만들지 않는다. 슬롯 시각이 `now - 10분`보다 이르면 건너뛴다(생산자가 늦게 떠도 지난 안내를 몰아 보내지 않는다).
- 생산자는 5분 [가정]마다 돈다. `PEAKET_WALLET_REMINDER_EVERY_MS`로 바꾸고, `PEAKET_WALLET_REMINDER=off` 또는 ticket gRPC 주소가 없으면 켜지 않는다. 한 바퀴에 `now..now+28시간` 안에 시작하는 회차를 본다.
- 후보 조회는 회차마다 커서로 1,000개 [가정]씩, 한 바퀴에 20쪽 [가정]까지 읽는다. 넘으면 로그 한 줄을 남기고 다음 바퀴에 이어 읽는다(대량 회차의 남는 한계).

### 15.3 포트·생산자 모양(확정)

```ts
export type WalletReminderSlot = 'D-1' | 'DAY' | '24H';

export interface WalletReminderCandidate {
  ticketId: string;
  eventId: string;
  accountId: string;
  keyRegistered: boolean;
  status: 'ISSUED' | 'ACTIVE';
}

export interface WalletReminderSource {
  list(eventId: string, cursor: string | null, limit: number): Promise<{
    candidates: readonly WalletReminderCandidate[];
    nextCursor: string | null;
  }>;
}

// 기존 NotificationEventDirectory에 더한다.
listStartingBetween(from: Date, until: Date): Promise<NotifyEvent[]>;

export interface WalletReminderGuard {
  recheck(job: NotificationJob, now: Date): Promise<
    | { allowed: true }
    | { allowed: false; reason: 'event-changed' | 'event-cancelled' | 'ticket-changed' | 'key-registered' }
  >;
}

export class WalletOpenReminderProducer {
  constructor(d: {
    events: Pick<NotificationEventDirectory, 'listStartingBetween'>;
    source: WalletReminderSource;
    intake: Pick<NotificationIntake, 'notice'>;
    clock: Clock;
    log?: (line: Record<string, unknown>) => void;
  });
  runOnce(now: Date): Promise<{ planned: number; created: number; duplicate: number; skipped: number }>;
}
```

- `NotificationIntake.notice` 입력에 `nextAttemptAt?: Date`를 더하고, `enqueue`가 그 값을 쓴다. 없으면 지금처럼 `now`다.
- `FanNotificationWorker`에 `walletReminderGuard?: WalletReminderGuard`를 더한다. `WALLET_OPEN_REMINDER` 작업이 보내기 전에 `recheck`를 부르고, 거절이면 `EXPIRED`로 끝내며 `notify_suppressed_total{reason}`에 사유를 더한다.
- 가드는 같은 `WalletReminderSource`와 `NotificationEventDirectory`로 만들고 생성자 입력은 `{ source, events, clock }`이다. 작업의 `expiresAt`(만들 때의 회차 시작)과 지금 `event.startsAt`이 다르면 `event-changed`, `event.status`가 `CANCELLED`이면 `event-cancelled`다. 그 뒤 `targetId`의 슬롯과 `nextAttemptAt`으로 지금 슬롯을 다시 계산해 어긋나면 `event-changed`다. 보유자·티켓 상태·키는 원천에서 다시 읽어 `ticket-changed`·`key-registered`를 가른다.
- `runOnce`의 `planned`는 이번에 고려한 슬롯 수, `created`는 실제로 만든 작업 수, `duplicate`는 중복 키로 막힌 수, `skipped`는 유예 밖·대상 아님으로 건너뛴 수다. 계정·슬롯 단위로 센다.

### 15.4 계약(확정)

- `docs/api/proto/peaket/ticket/v1/ticket.proto`의 `TicketService`에 `ListWalletReminderCandidates`를 더한다.
- 요청: `event_id`(필수), `cursor`(첫 쪽이면 빈 값), `limit`(1~1,000).
- `limit`이 1~1,000 밖이거나 `event_id`가 비면 gRPC `INVALID_ARGUMENT`로 거절한다. 시험은 정상 범위만 단언한다.
- 응답: `candidates`(`ticket_id`·`event_id`·`account_id`·`key_registered`·`status`), `next_cursor`.
- 실어 보내지 않는 것: 이메일·전화번호·결제자·좌석·결제 금액·회차 시각. 회차 시각의 정본은 core다.
- 부르는 쪽은 core-svc만이다. `docs/api/proto/README.md`의 호출자 허용 표와 `deploy/platform/mesh/port-allow.yaml`을 함께 고친다.
- `packages/contracts`의 proto 설명자는 생성기로 다시 만든다(`pnpm --filter @peaket/contracts gen`).

ticket-svc 쪽 이름도 고정한다.

```ts
// services/ticket-svc/src/modules/ticket/application/wallet-reminder-candidates.ts
export interface WalletReminderTicket {
  ticketId: string;
  accountId: string;
  keyRegistered: boolean;
  status: 'ISSUED' | 'ACTIVE';
}

export interface WalletReminderCandidateRepository {
  list(eventId: string, afterTicketId: string | null, limit: number): Promise<{
    tickets: readonly WalletReminderTicket[];
    nextCursor: string | null;
  }>;
}

export class ListWalletReminderCandidates {
  constructor(private readonly repo: WalletReminderCandidateRepository) {}
  list(input: { eventId: string; cursor: string | null; limit: number }): Promise<{
    candidates: readonly WalletReminderTicket[];
    nextCursor: string | null;
  }>;
}
```

core-svc 쪽 파일 이름도 고정한다: `domain/wallet-reminder.ts`(타입·포트), `application/wallet-open-reminder.ts`(생산자), `application/wallet-reminder-guard.ts`(가드), `adapters/grpc-wallet-reminder-source.ts`(ticket-svc 클라이언트).

### 15.5 시험(확정)

| 파일 | 이름 | 보는 것 |
| --- | --- | --- |
| `services/core-svc/test/notify-wallet-reminder.test.ts` | `N-T19 ⑳` | D-1·DAY·24H 슬롯 시각(경계 −1ms·정각), `nextAttemptAt`, `expiresAt`=회차 시작, 28시간 창·10분 유예 밖 skip |
| 같은 파일 | `N-T19 ㉑` | 현재 보유자·계정 묶음, ISSUED/ACTIVE만, 키 있음/없음, 여러 장 중 하나만 키 없음, 중복 키로 두 번째 바퀴 created 0 |
| 같은 파일 | `N-T19 ㉒` | EMAIL·SMS 두 작업, vars는 title/body/url만, 이메일·전화번호를 원천 응답·로그에 싣지 않음 |
| 같은 파일 | `N-T19 ㉓` | 발송 직전 재확인: 키 등록·보유자 변경·티켓 상태·회차 연기/취소면 EXPIRED, 사유별 `notify_suppressed_total` |
| `services/ticket-svc/test/wallet-reminder-candidates.test.ts` | `N-T19 ㉔` | 회차·커서·상태·현재 보유자·유효 키 조건, 1,000 상한, 응답에 PII 없음 |

- 단위 시험의 가짜는 경계에만 둔다: 시계, `WalletReminderSource`(다른 서비스), 메일·문자 전송기. 인테이크·중복 키·워커는 진짜를 쓴다.
- 실제 PostgreSQL·gRPC 왕복 통합 시험은 Docker가 필요한 CI 통합 잡에 맡긴다. 이 작업 폴더에서는 쓰지 않는다.

### 15.6 이번 슬라이스가 하지 않는 것

- 실제 SES·Solapi 발송, 알림톡·웹 푸시 채널, 운영 키·대행사 계약(F-06-6·F-06-9).
- 과거 회차의 R0~R2 백필, 운영 지표 새 이름(로그와 기존 `notify_suppressed_total`만 쓴다).
- kind·브라우저 확인·k6·부하 측정. Docker 통합은 CI에 맡긴다.

## 리뷰

`opencode-f061-wallet-review`가 시험 커밋 `a5d87eeed`를 정본·계획·ADR-0438과 대조했다(2026-12-05). 높음 0, 중간 0, 낮음 0.

- ⑳은 D-1 18:00·DAY 09:00/08:00·24H 밤 당김, `nextAttemptAt`, `expiresAt`=회차 시작, 28시간 창, `now-10분` 유예 경계(정각 포함·1ms 이전 제외)를 본다. 시계·회차 디렉터리·후보 원천만 가짜다.
- ㉑은 현재 보유자별 묶음, ISSUED·ACTIVE만, 여러 장 중 하나만 키 없음, 24H 한 통, 두 번째 바퀴 created 0·duplicate>0을 본다. 원천에 섞인 REFUNDED도 생산자가 거른다.
- ㉒은 EMAIL·SMS 두 작업만, vars가 title·body·url뿐, 원천의 이메일·전화번호·좌석이 작업·로그로 새지 않음, 실제 워커가 대역 전송기로 한 통씩 보내는 것을 본다.
- ㉓은 키 등록·보유자 변경·티켓 상태·회차 연기·취소를 발송 직전에 다시 보고 EXPIRED와 `notify_suppressed_total` 사유를 남기는지 본다. 같은 날짜 안의 연기(20:00→21:00)도 `expiresAt` 비교로 잡는다(계획 §15.3 보강).
- ㉔는 회차·커서·현재 보유자·키 유무·ISSUED/ACTIVE를 그대로 넘기고 limit 1,000을 쓰며, 저장소가 개인정보를 더 실어도 응답 네 칸만 남기는지 본다.
- 경계 가짜는 시계·후보 원천·회차 디렉터리·전송기·받는 사람 조회뿐이다. 인테이크·중복 키·메모리 저장소·워커는 진짜를 쓴다. 고정 대기·내부 업무 로직 모킹은 없다.
- 실패 확인은 구현 전 11/11 실패(9+2)이고, 생산자·가드·후보 조회 모듈 부재를 실행 시점 오류로 확인했다. 수집 실패가 아니다.
- 남는 빈틈: 실제 PostgreSQL·gRPC 왕복, 1,000 밖 limit 거절, 대량 회차 커서 상한은 통합 CI·후속 시험이다. 계획 §15.6의 비범위(실제 SES·Solapi·알림톡·웹 푸시)는 그대로 둔다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-f061-wallet-plan | deepseek-v4.1-flash | 2026-12-05T18:20+09:00 | 2026-12-05T19:10+09:00 |
| test | opencode-f061-wallet-test | deepseek-v4.1-flash | 2026-12-05T18:58+09:00 | 2026-12-05T19:12+09:00 |
| review | opencode-f061-wallet-review | deepseek-v4.1-flash | 2026-12-05T19:12+09:00 | 2026-12-05T19:25+09:00 |
| impl | opencode-f061-wallet-impl | deepseek-v4.1-flash | 2026-12-05T19:25+09:00 | 2026-12-05T21:00+09:00 |

- 기록(`Role: record`) 줄은 두지 않는다(감독 몫). test·review·impl 줄은 그 세션이 시작·끝 시각을 채운다.
