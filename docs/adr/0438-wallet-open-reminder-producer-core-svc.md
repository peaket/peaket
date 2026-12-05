# ADR-0438: 월렛 열기 안내 예약 생산자 — core-svc가 회차 일정을 정하고 ticket-svc에서 현재 보유자·키를 읽는다

- **상태**: 채택(2026-12-05, 감독 결정 Q1~Q9 추천안, 계획 [docs/review/plans/F-06-1-wallet.md](../review/plans/F-06-1-wallet.md) §15). 이 ADR이 [docs/features/notify.md](../features/notify.md) §4.15와 [docs/design/d5-screen-blueprint.md](../design/d5-screen-blueprint.md) §9.1의 빈틈(생산자)을 채운다.
- **관련**: [docs/features/offline-gate.md](../features/offline-gate.md) §2, [docs/architecture.md](../architecture.md) §3.2, `docs/api/proto/peaket/ticket/v1/ticket.proto`, `TicketService.ListWalletReminderCandidates`, [ADR-0109](0109-delivery-jobs-in-postgres-drop-bullmq-cache-redis-key-classes-noeviction.md), [ADR-0270](0270-independent-agents-per-role-test-first.md)
- **관련 ID**: F-06-1, GAT-250, N-T19 ⑳~㉔, FR-040

## 맥락

- 정본(d5 §9.1, notify §4.6·§8)은 공연 전날·당일 아침 월렛 열기와 입장 24시간 전 키 미등록 안내를 정했고, 종류(`WALLET_OPEN_REMINDER`)·문자 허용·`NotificationIntake.notice`·발송 워커는 이미 있다. 빠진 것은 그 작업을 **미리 잡아 두는 생산자**다(docs/BUILD_ORDER.md F-06-1 '남음 — WALLET_OPEN_REMINDER 예약 생산자(T1)').
- 회차 일정의 정본은 core-svc `event.starts_at`·`entry_opens_at`이고, 현재 보유자·티켓 상태·유효 기기 키는 ticket-svc `ticket`·`device_key`에만 있다. ticket-svc의 `ticket.event_starts_at`은 발권 때 복사한 값이라 연기·일정 변경을 반영한다고 볼 수 없다.
- 생산자를 ticket-svc에 두면 일정 정본이 core에 있어 연기·변경을 다시 받아야 하고, core에 새 내부 입구를 더해야 한다. core가 ticket DB를 직접 읽으면 바운디드 컨텍스트 경계를 깬다. 그래서 core-svc가 생산자가 되고 ticket-svc에 읽기 계약을 더한다(감독 결정 Q1·Q2).

## 결정

1. **생산자는 core-svc notify다.** `WalletOpenReminderProducer`가 주기적으로 돌아 후보를 만들고 `NotificationIntake.notice`로 작업을 적는다. 새 서비스나 새 프로세스는 두지 않는다. `PEAKET_WALLET_REMINDER=off` 또는 ticket gRPC 주소가 없으면 켜지 않는다.
2. **회차 일정은 core `event`만 쓴다.** `starts_at`·`entry_opens_at`·`status`를 읽고, ticket-svc의 `event_starts_at`은 일정 계산·정렬에 쓰지 않는다. `entry_opens_at`이 없으면 `starts_at`을 입장 시작으로 본다.
3. **대상은 현재 보유자와 유효 티켓이다.** `ticket.account_id`가 있는 `ISSUED`·`ACTIVE` 표만 대상으로 하고, `TRANSFER_PENDING`·`CANCEL_REQUESTED`·`REFUNDED`·`FLAGGED`·`VOIDED`는 뺀다. 같은 계정·회차에 여러 장이면 슬롯마다 한 통으로 묶는다. `24H` 키 미등록 안내는 그 묶음에 `revoked_at IS NULL`인 `device_key`가 하나도 없을 때만 만든다.
4. **채널은 이메일과 문자(SMS)다.** 웹 푸시·알림톡은 이 슬라이스에서 만들지 않는다. Solapi 템플릿·운영 키 없이도 동작하게 하고, 알림톡·웹 푸시는 뒤 슬라이스에서 같은 인테이크로 더한다.
5. **슬롯·중복 키·만료를 고정한다.** 슬롯은 `D-1`(전날 18:00 KST)·`DAY`(당일 09:00, 입장이 10:00 전이면 08:00)·`24H`(입장 24시간 전, 밤이면 앞의 20:00) 셋이다. `targetId`는 `{eventId}:{slot}`이고 중복 키는 `WALLET_OPEN_REMINDER:{eventId}:{slot}:{accountId}:{channel}`다. `nextAttemptAt`은 슬롯 시각, `expiresAt`은 회차 시작이다. 슬롯이 `now - 10분`보다 이르면 만들지 않는다.
6. **예약 시각은 인테이크가 받는다.** `NotificationIntake.notice`에 `nextAttemptAt?`을 더하고 `enqueue`가 그 값을 쓴다. 없으면 지금처럼 `now`다. 생산자는 5분 [가정]마다 `now..now+28시간` 안의 회차를 보고, 슬롯이 미래면 `nextAttemptAt`으로 미룬다.
7. **발송 직전에 한 번 더 본다.** 워커는 `WALLET_OPEN_REMINDER` 작업을 보내기 전에 `WalletReminderGuard`로 회차 `status`·`starts_at`·현재 보유자·티켓 상태·(24H만) 키 등록을 다시 본다. 하나라도 깨졌으면 보내지 않고 `EXPIRED`로 끝내며 `notify_suppressed_total{reason}`에 사유를 더한다. 연기·취소 뒤 새 일정은 생산자가 다음 바퀴에 새 슬롯 작업으로 만든다. 이미 잡은 작업을 지우는 경로는 두지 않는다.
8. **ticket-svc 읽기 계약은 한 메서드다.** `TicketService.ListWalletReminderCandidates(event_id, cursor, limit)`가 그 회차의 후보를 커서로 나눠 준다. 응답은 `ticket_id`·`event_id`·`account_id`·`key_registered`·`status`뿐이고 이메일·전화번호·결제자·좌석·금액·회차 시각을 싣지 않는다. 부르는 쪽은 core-svc만이며 `docs/api/proto/README.md`의 호출자 허용 표와 `deploy/platform/mesh/port-allow.yaml`에 적는다. `limit`은 1~1,000 [가정]이고 생산자는 한 바퀴에 회차마다 20쪽 [가정]까지 읽는다.
9. **지표는 기존 것을 재사용한다.** 생산자는 한 바퀴 결과(후보·생성·중복·건너뜀)를 로그 한 줄로 남기고, 발송 직전 거절은 `notify_suppressed_total{reason}`에 `wallet-event-changed`·`wallet-event-cancelled`·`wallet-ticket-changed`·`wallet-key-registered`로 더한다. 새 지표 이름은 이 슬라이스에서 만들지 않는다.

## 검토한 대안

| 대안 | 낫다 | 걸린다 | 판단 |
| --- | --- | --- | --- |
| ticket-svc가 생산자(core에 새 내부 입구) | 보유자·키를 이미 아는 쪽이 만든다 | 일정 정본이 core에 있어 연기·변경을 다시 받아야 하고, core에 새 입구·호출자 표가 필요하다 | 쓰지 않는다(감독 결정 Q1) |
| core-svc가 ticket DB를 직접 읽기 | 새 계약이 없다 | 서비스마다 DB를 따로 두는 경계를 깬다 | 쓰지 않는다 |
| core가 `trade.tickets` Outbox 사건을 모아 후보를 만들기 | 동기 호출이 없다 | 현재 보유자·유효 키의 최신 상태를 알 수 없고, 양도·폐기 사건을 모두 따라잡아야 한다 | 쓰지 않는다 |
| ticket-svc `ListTickets`를 회차 단위로 넓히기 | 메서드가 하나 준다 | 계정 단위 팬 목록 계약이라 회차 전체·현재 보유자·키 유무를 한 번에 줄 수 없다 | 쓰지 않는다 |
| 알림톡·웹 푸시까지 이번에 만들기 | 정본 채널을 한 번에 맞춘다 | Solapi 템플릿 심사·VAPID 운영 키가 없어 local·CI에서 검증할 수 없다 | 뒤 슬라이스로 미룬다(F-06-6·F-06-9) |
| 생산자가 기존 작업을 지우고 새로 만들기 | 연기·취소가 즉시 반영된다 | 작업 삭제·재생성 경로와 경합이 늘고, 발송 직전 재확인이 이미 같은 일을 한다 | 쓰지 않는다 |

## 결과와 트레이드오프

- 회차 일정·대상·중복 키·만료·재확인이 한 곳(core notify)에 모여 시험하기 쉽고, ticket-svc는 읽기 계약 하나만 더한다.
- 생산자가 늦게 떠도 `nextAttemptAt`이 미래 작업을 잡아 두므로 5분 주기로 충분하다. 반대로 5분 넘게 죽어 슬롯을 놓치면 그 슬롯은 건너뛴다(지난 안내를 몰아 보내지 않는다).
- 남는 한계:
  - 회차당 표가 20,000장 [가정]을 넘으면 한 바퀴에 다 읽지 못하고 다음 바퀴로 이어진다. 대량 회차의 커서·상한은 부하 측정 뒤 다시 본다.
  - 티켓이 슬롯 직전에 양도되면 이전 보유자의 작업은 재확인에서 만료되지만, 새 보유자는 다음 생산자 바퀴(최대 5분) 전에는 작업이 없다. 슬롯이 이미 지났으면 새 보유자는 받지 못한다.
  - 실제 SES·Solapi 발송·운영 키는 F-06-6·F-06-9이고, 알림톡·웹 푸시 채널은 뒤 슬라이스다.
  - 생산자·가드의 PostgreSQL·gRPC 왕복은 CI 통합 잡이 본다. 이 작업 폴더에서는 Docker 없이 단위 시험만 돈다.

## 되돌릴 조건과 확인

- 확인: `services/core-svc/test/notify-wallet-reminder.test.ts`(N-T19 ⑳~㉓), `services/ticket-svc/test/wallet-reminder-candidates.test.ts`(N-T19 ㉔), `pnpm --filter @peaket/core-svc typecheck`, `pnpm --filter @peaket/ticket-svc typecheck`, `pnpm lint`, `python tools/doc-check/check_all.py`.
- 되돌릴 조건: 5분 주기·28시간 창이 운영 부하에서 밀리거나, 회차당 후보가 20쪽을 자주 넘으면 주기·창·커서 상한을 다시 본다. 알림톡·웹 푸시를 더할 때 채널 묶음 결정 4를 다시 본다. ticket-svc 일정 사본이 정본과 같아지는 계약(연기 전파)이 생기면 결정 2를 다시 볼 수 있다.
