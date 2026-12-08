# F-06-1-int 계획 — 월렛 열기 안내 예약 생산자의 실제 PostgreSQL·gRPC 왕복 통합 시험(GAT-250, T1)

- **무엇**: 기능 F-06-1(고객·CS·법정, B등급, 단계 줄 GAT-250)의 목표 안 남은 몫 가운데 **`WALLET_OPEN_REMINDER` 예약 생산자의 실제 PostgreSQL·gRPC 왕복 통합 시험**을 CI에서 도는 꼴로 더한다. 2026-12-05 F-06-1-wallet(R-912, 계획 [F-06-1-wallet.md](F-06-1-wallet.md) §15)이 core-svc `WalletOpenReminderProducer`·`WalletReminderGuard`와 ticket-svc `TicketService.ListWalletReminderCandidates`를 만들었지만 시험은 가짜 원천·메모리 저장소를 쓰는 단위 시험(N-T19 ⑳~㉔)뿐이었다. ticket DB 질의(`device_key` 왼쪽 잇기·커서·상태 거르기), gRPC 직렬화·내부 토큰, core DB의 회차 창 읽기·작업 행의 `next_attempt_at`, 실제 저장소 위의 워커·가드 차례는 한 번도 실제로 돈 적이 없다. 이 계획은 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **결론(묶음 종류)**: 통합 시험을 설계하며 코드를 읽다가 **결함 하나(D1)** 를 찾았다(§1.2). 일시 실패로 다시 집힌 월렛 안내 작업을 가드가 '일정 바뀜'으로 끝내 버린다. 그래서 이 묶음은 **시험만 묶음이 아니라 코드 묶음**이다(`Batch-Kind: test-only`를 달지 않는다). 차례는 **계획 → 시험 → 시험 리뷰(시험 고정) → 구현 → 기록**이고, B등급이라 구현 리뷰는 두지 않는다(ADR-0372·ADR-0381). 계획 커밋에 `Batch-Order: test-first`를 단다(F-06-3-s1b 예).
- **작업 자리**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-reclass-rows-9e7778`, 가지 `claude/lane-cs-cc204d`, 기준 `c0e2baea9`. 이 계획 커밋은 이 파일과 정본 빈칸 한 곳(`docs/features/notify.md` §4.15, §2.3)만 바꾼다.
- **정본**: [docs/features/notify.md](../../features/notify.md) §4.15(월렛 열기 안내 예약 생산자)·§12 N-T19 줄(5xx 재시도·EXPIRED), [ADR-0438](../../adr/0438-wallet-open-reminder-producer-core-svc.md) 결정 3·5·7·8, [docs/data.md](../../data.md) `event.status`·`notification_job`·`notification_dedup`·`ticket`·`device_key`, [docs/architecture.md](../../architecture.md) §3.2·§8.6(역할 나누기·'모든 시험은 한 번은 실패를 본다'). 값(슬롯 시각·창·유예·쪽 상한)은 이 파일에 옮겨 적지 않고 notify §4.15와 F-06-1-wallet §15.2를 가리킨다.

## 1. 지금 있는 것과 비어 있는 곳

### 1.1 코드(기준 `c0e2baea9`에서 읽음)

| 쪽 | 파일 | 실제 저장소·통신에서 처음 도는 것 |
| --- | --- | --- |
| ticket DB 읽기 | `services/ticket-svc/src/modules/ticket/adapters/db/drizzle-wallet-reminder-candidates.ts` | `ticket` ⟕ `device_key`(`revoked_at IS NULL`), `account_id`·`ISSUED`/`ACTIVE`·회차 거르기, `t.id > $2::uuid` 커서와 `limit + 1` 다음 쪽 판정. 단위 시험 ㉔는 가짜 저장소라 SQL을 한 번도 돌리지 않았다 |
| ticket gRPC 처리기 | `services/ticket-svc/src/modules/ticket/inbound/ticket.grpc.ts` `ListWalletReminderCandidates` | 내부 토큰 + 호출자 `core-svc` 검사, `TICKET_STATUS_*` 이름 바꾸기, `next_cursor` 빈 값 |
| core gRPC 클라이언트 | `services/core-svc/src/modules/notify/adapters/grpc-wallet-reminder-source.ts` | proto 설명자 적재, `createGrpcClient`의 토큰·호출자 머리, 상태 이름 되돌리기, 빈 `next_cursor` → `null` |
| core 회차 읽기 | `services/core-svc/src/modules/notify/adapters/db/drizzle-event-directory.ts` `listStartingBetween`·`find` | `event` ⨝ `production`, 창 `[from, until)`, `core_app` 권한 |
| core 작업 적재 | `NotificationIntake.notice` → `DrizzleNotificationIntakeWriter`(`core_notify`) → `notification_dedup`·`notification_job`·`notification_inbox` | `next_attempt_at`에 슬롯 시각, `expires_at`에 회차 시작이 실제 칸에 들어가는지 |
| core 워커 | `FanNotificationWorker.processDue` + `WalletReminderGuard`, 저장소 `DrizzleFanNotifyStore`(`core_notify`) | `next_attempt_at <= now`만 집는 임대, 가드 거절의 `EXPIRED` 기록(`notification_delivery` 파티션) |
| 조립 | `services/core-svc/src/modules/notify/notify.module.ts` | `PEAKET_TICKET_GRPC_URL`·`PEAKET_INTERNAL_GRPC_TOKEN`으로 `GrpcWalletReminderSource`를 만들고 생산자·가드·워커에 같은 원천을 넣는 Nest 조립 |

### 1.2 통합 설계 중 찾은 결함 D1 — 재시도한 월렛 안내가 '일정 바뀜'으로 끝난다

- `WalletReminderGuard.recheck`는 지금 회차로 슬롯 시각을 다시 계산해 `job.nextAttemptAt`과 **같지 않으면** `event-changed`로 거절한다(`wallet-reminder-guard.ts`의 `slotAt.getTime() !== job.nextAttemptAt.getTime()`).
- 그런데 워커의 `#retry`는 일시 실패(메일·문자 전송기의 재시도 오류, 또는 `#one` 안의 예외 — 가드가 ticket gRPC를 못 불러 던진 경우 포함) 뒤 `next_attempt_at`을 **지금 + 재시도 간격**으로 옮긴다(`fan-notification-worker.ts` `#retry`).
- 그래서 다시 집힌 월렛 안내는 회차·보유자·티켓·키가 그대로여도 가드가 `event-changed`로 거절하고 `EXPIRED`로 끝난다. 정본은 5xx를 간격을 두고 다시 보내라고 하고(notify §12 N-T19 '판정'), ADR-0438 결정 7은 회차 상태·시작 시각·보유자·티켓 상태·키가 **깨졌을 때만** 보내지 않는다고 한다(결정 7에는 슬롯 시각 비교가 없다. 비교는 F-06-1-wallet 계획 §15.3이 더했다). 결과적으로 메일 대행사·ticket-svc의 짧은 장애 한 번이 그 안내를 조용히 지운다.
- 단위 시험 ㉓은 첫 시도만 본다. 메모리 저장소로도 재현되지만, 실제 저장소의 `saveJob`이 `next_attempt_at`을 옮기는 것까지 보려고 통합 시험에도 넣는다.
- **고칠 동작(정본 빈칸 채움, §2.3)**: 슬롯 시각 비교는 **첫 시도(`attempts = 0`)에서만** 한다. 재시도에서도 회차 상태·시작 시각(`expiresAt` 비교)·현재 보유자·티켓 상태·(24H) 키는 그대로 다시 본다.

### 1.3 읽다가 본 다른 빈틈(이 묶음에서 고치지 않음, '열린 질문'으로)

- **D2 연기된 회차는 안내가 다시 생기지 않는다**: data.md `event.status`는 연기가 확정되면 `POSTPONED`로 두고 바뀐 `starts_at`을 따른다고 한다(core `drizzle-event-status-store.ts`도 상태와 시각을 함께 바꾼다). 생산자는 `SCHEDULED`만 고르고 가드는 `POSTPONED`면 거절하므로, 연기된 회차에는 새 일정의 안내가 영영 생기지 않는다. ADR-0438 결정 7('연기·취소 뒤 새 일정은 생산자가 다음 바퀴에 새 슬롯 작업으로 만든다')과 어긋난다.
- **D3 같은 중복 키가 새 일정의 작업을 막는다**: 결정 5의 중복 키 `WALLET_OPEN_REMINDER:{eventId}:{slot}:{accountId}:{channel}`에는 일정이 없다. `notification_dedup`은 7일 [가정] 뒤에야 지워지므로(core `maintenance-tasks.ts`의 `notification-dedup-purge`), D2를 고쳐도 7일 안의 연기·입장 시각 변경은 새 작업이 '중복'으로 막힌다. 고치려면 결정 5(중복 키 모양)를 바꿔야 해서 감독 결정이 필요하다.
- **D4 미래 안내의 알림함 행이 미리 보인다**: `DrizzleNotificationIntakeWriter`는 작업을 적는 그 트랜잭션에서 알림함 한 행을 넣는다(notify §4.11). 예약 안내는 최대 28시간 [가정] 앞서 적히므로 팬 알림함에 '공연이 내일입니다'가 미리 보이고, 가드가 나중에 `EXPIRED`로 끝내도(키 등록·양도) 그 행은 남는다. §4.11은 '이미 보낸 논리 알림을 모은 읽기 모델'이라 예약 안내를 어떻게 다룰지 정본이 비어 있다.
- 새 시험은 D2·D3·D4의 **지금 동작을 단언하지 않는다**(틀렸을 수 있는 동작을 시험으로 굳히지 않는다). 연기된 회차·알림함 행 수는 새 시험의 판정에 넣지 않는다.

## 2. 정확한 변경

### 2.1 시험(시험 담당)

| 파일 | 이름 | 무엇을 증명하나 | 기준 트리에서 |
| --- | --- | --- | --- |
| `services/core-svc/test-int/notify-wallet-reminder.int.test.ts`(새) | `N-T19 ㉕ ticket DB·gRPC 왕복: 현재 보유자·ISSUED/ACTIVE·유효 키만 커서로 빠짐없이 한 번씩 준다` | 실제 ticket DB(마이그레이션 적용)에 한 회차의 표를 섞어 둔다: 계정 둘(한 계정에 여러 장), `ISSUED`·`ACTIVE`·제외 상태 하나 이상(ADR-0438 결정 3의 목록), 유효 키 있는 표·폐기 키(`revoked_at` 있음)만 있는 표·키 없는 표, 다른 회차의 표. 실제 ticket gRPC 서버를 띄우고 core `GrpcWalletReminderSource.list`를 작은 `limit`(2 정도)로 끝까지 부른다. 판정: 대상 표 집합이 정확히 같고 겹침·빠짐이 없다, 폐기 키만 있는 표는 `keyRegistered=false`, 상태는 `ISSUED`/`ACTIVE` 이름으로 돌아온다, 마지막 쪽 `nextCursor`는 `null`, 응답 칸은 계약 칸뿐(이메일·전화번호·좌석·결제자 없음, ADR-0438 결정 8) | 통과 예상(이미 있는 동작) — §3의 틀린 구현 표본으로 실패를 본다 |
| 같은 파일 | `N-T19 ㉖ 실제 조립: 생산자가 core 회차 창과 ticket 후보로 EMAIL·SMS 작업을 next_attempt_at=슬롯 시각으로 적는다` | `AppModule.register`(DB 조립, `core_app`·`core_notify`·`core_partner` 로그인)에 `notify.env`로 `PEAKET_TICKET_GRPC_URL`(실제 ticket gRPC 서버)·`PEAKET_INTERNAL_GRPC_TOKEN`(서버와 같은 값, 실행 중에 만든다)을 주고, 메일·문자·받는 사람 조회만 `fanNotify` 대역으로 넣는다(`web-push-wiring.int.test.ts`와 같은 조립). core DB에 창 안 회차·창 밖 회차·`CANCELLED` 회차를 둔다. `svc.app.get(WalletOpenReminderProducer).runOnce(now)` 뒤 **`notification_job` 행을 DB에서 읽어** 판정: 창 안 회차의 계정·슬롯마다 EMAIL·SMS 두 행, `next_attempt_at`=슬롯 시각·`expires_at`=회차 시작(값은 notify §4.15 규칙대로 시험이 정본에서 계산), 중복 키 모양(결정 5), 창 밖·취소 회차는 0행, `vars` 키는 title·body·url뿐. 같은 `now`로 한 번 더 돌리면 새 행 0(중복 키). 내부 토큰이 틀린 조립(다른 토큰)으로는 작업이 0이고 생산자가 오류를 던지거나 로그를 남긴다(PERMISSION_DENIED/UNAUTHENTICATED가 조용히 '후보 없음'으로 바뀌지 않는다) | 통과 예상 — 틀린 구현 표본 |
| 같은 파일 | `N-T19 ㉗ 실제 저장소의 워커: 슬롯 전에는 집지 않고, 슬롯에 보내며, 키 등록·보유자 변경·회차 시각 변경은 EXPIRED와 사유를 남긴다` | ㉖ 조립 그대로. 슬롯 1ms 전 `processDue`는 그 작업을 집지 않는다(`attempted`에 없음). 슬롯 시각 `processDue`는 대역 메일·문자로 한 통씩 보내고 `notification_delivery`에 `SENT`. 다른 작업들은 슬롯 전에 ticket DB(키 등록·`account_id` 변경)·core DB(`starts_at` 변경)를 바꾼 뒤 `processDue` → 보내지 않고 `notification_delivery`에 `EXPIRED`, 작업 행은 끝남, `notify_suppressed_total` 사유가 `wallet-key-registered`·`wallet-ticket-changed`·`wallet-event-changed`(신호 대역 또는 `/metrics`로 본다) | 통과 예상 — 틀린 구현 표본 |
| 같은 파일 | `N-T19 ㉘ 재시도: 일시 실패로 다시 집힌 월렛 안내는 회차·보유자·키가 그대로면 다음 시도에 보낸다(D1)` | 두 갈래. ① 메일 대역이 첫 시도에 재시도 오류(`MailTransportError('RETRYABLE', …)`)를 내면 작업이 `RETRYING`·`attempts=1`이고 `next_attempt_at`이 옮겨진다(DB에서 읽음). 재시도 시각의 `processDue`에서 `SENT`가 된다(`EXPIRED` 아님, `wallet-event-changed` 0). ② 가드의 후보 원천이 닿지 않는 첫 시도(닫힌 포트를 가리키는 원천으로 만든 워커, 같은 DB 저장소)는 `RETRYING`이 되고, 실제 ticket 서버를 가리키는 워커의 다음 시도에서 `SENT`가 된다 | **실패**: 다음 시도가 `EXPIRED`·`wallet-event-changed`(결함 재현) |
| `services/core-svc/test/notify-wallet-reminder.test.ts`(기존에 더함) | `N-T19 ㉙ 재시도 작업은 자기 재시도 시각 때문에 event-changed로 끝나지 않고, 첫 시도의 슬롯 어긋남은 그대로 event-changed다(D1)` | 기존 단위 시험의 메모리 저장소·진짜 워커·진짜 가드로 ㉘ ①을 Docker 없이 재현한다. 같은 시험에서 `attempts=0`인 작업의 슬롯이 지금 회차와 어긋나면(입장 시각만 바뀜) 여전히 `event-changed`임을 함께 본다(고침이 비교를 통째로 없애지 않게) | **실패**(앞 단언), 뒤 단언은 통과 — 첫 단언 실패로 시험이 실패한다 |

- **경계의 가짜**: 메일·문자 전송기, 받는 사람 조회(identity-svc), 시계(고정 `now`), 신호(지표) 받는 쪽만. 생산자·인테이크·중복 키·저장소·워커·가드·gRPC 서버와 클라이언트·두 DB는 진짜다. 내부 업무 로직을 모킹하지 않는다(`.claude/skills/peaket-test-antipatterns/SKILL.md`).
- **두 DB**: 한 PostgreSQL 컨테이너에 core 기본 DB와 `ticket` 이름의 DB를 둔다. `createNamedDatabase` 꼴은 `services/purchase-svc/test-int/event-cancel-r-t24.int.test.ts`의 선례를 따르고, `migrateCore`·`migrateTicket`(`services/ticket-svc/scripts/migrate.mjs`)을 각각 적용한다. core 쪽 역할은 운영과 같게 `core_app`·`core_notify` 로그인(`test-int/roles.ts`)으로 잇는다.
- **ticket gRPC 서버**: `services/ticket-svc/src/grpc-server.js`의 `startGrpcServer`(포트 0)와 `ticketServiceHandlers({ ticket, walletReminderCandidates: new ListWalletReminderCandidates(new DrizzleWalletReminderCandidateRepository(ticketDb)) }, …, { internalToken })`. 선례는 purchase-svc `event-cancel-r-t24.int.test.ts`·`cancellation.int.test.ts`다. **core-svc 통합 시험이 ticket-svc 원본을 상대 경로로 가져오는 것은 이번이 처음**이다(§5 열린 질문 4).
- **표 만들기**: 가능하면 ticket-svc 자기 쓰기 경로(`TicketService.issue` 또는 gRPC `IssueTickets`, `ticket-svc/test-int/wallet-tickets.int.test.ts`의 `issue` 도움 꼴)로 만든다. 상태·보유자·키는 관리자 연결의 SQL로 행을 직접 바꾸고, 그것이 '양도 수락·키 등록이 이미 끝난 상태'를 흉내 낸다는 까닭을 주석으로 단다. `device_key`는 마이그레이션 0003의 제약(`key_id` 8바이트·`public_key` 33바이트·`reason` 목록·티켓당 유효 키 하나)을 지키는 값으로 넣는다.
- **core 회차**: `services/core-svc/test-int/entry-closed.int.test.ts`처럼 catalog 스키마(`promoter`·`place`·`production`·`event`)로 관리자 연결에서 넣는다.
- **시각**: 고정 `now`와 회차 시작은 세 슬롯이 모두 창 안·미래가 되게 고른다(예시 값은 단위 시험 ⑳을 참고하되, 기대 시각은 notify §4.15·F-06-1-wallet §15.2의 규칙으로 시험이 계산해 적는다. 코드 상수·함수(`walletReminderSlotAt`)를 가져와 기대값을 만들지 않는다).
- **파티션(날짜 폭탄 주의)**: `notification_delivery`는 월 파티션이다. `ensureMonthlyPartitions(admin, <고정 now의 시계>, { table: 'notification_delivery', key: 'timestamptz' })`로 **고정 시계의 달**을 만든다(`systemClock`으로 만들면 달이 바뀐 날 깨진다 — F-06-3-s1b의 CI 날짜 폭탄). outbox를 쓰면 같은 규칙이다.
- **정리**: `afterAll`에서 앱·gRPC 서버·클라이언트·DB 풀을 닫고 컨테이너를 `stop()`으로 지운다. 고정 대기(`setTimeout` 기다리기) 대신 `runOnce`·`processDue`를 직접 부른다.
- **비밀 값**: 내부 토큰은 실행 중에 `randomUUID()` 등으로 만든다(긴 hex·base64 글자를 시험에 박지 않는다).

### 2.2 제품 코드(구현 담당, 시험 고정 뒤)

- `services/core-svc/src/modules/notify/application/wallet-reminder-guard.ts`: 슬롯 시각 비교를 `job.attempts === 0`일 때만 한다. 나머지 검사(회차 없음·`CANCELLED`·`POSTPONED`·`expiresAt` ≠ `startsAt`·보유자·티켓 상태·24H 키)는 그대로 둔다. D2를 이 묶음에서 고치지 않으므로 `POSTPONED` 거절도 그대로다.
- 계약·마이그레이션·생성물·화면은 바뀌지 않는다. 워커(`fan-notification-worker.ts`)는 바꾸지 않아도 되게 가드만 고치는 것을 기본으로 한다. 구현이 다른 자리(워커가 재시도 여부를 넘기는 등)를 고르면 '시험 결과' 절에 까닭을 적는다.
- 구현은 시험 파일을 고치지 않는다. 시험이 정본과 어긋나 보이면 '시험 이의'에 적고 그 항목을 멈춘다.

### 2.3 정본 빈칸(이 계획 커밋)

- `docs/features/notify.md` §4.15 '보내기 직전 재확인'에 한 문장을 더한다: 슬롯 시각 비교는 첫 시도에서만 하고, 일시 실패로 다시 집힌 작업은 자기 재시도 시각 때문에 일정이 바뀐 것으로 보지 않는다(회차 상태·시작 시각·보유자·티켓 상태·키는 재시도에서도 다시 본다). 근거는 ADR-0438 결정 7과 §12 N-T19의 재시도 판정이다.
- 같은 절 '시험' 줄을 N-T19 ⑳~㉙과 통합 시험 파일로 고친다.
- ADR은 새로 쓰지 않는다. 결정 7이 이미 거절 조건을 다섯으로 정했고, 이 문장은 계획 §15.3이 더한 슬롯 비교의 범위를 결정 7 안으로 좁힐 뿐이다.

## 3. 실패 확인 방법(§8.6 '모든 시험은 한 번은 실패를 본다')

- **㉘·㉙(결함 재현)**: 기준 트리(`c0e2baea9`)에서 그대로 실패해야 한다. 실패 까닭은 '다음 시도가 `EXPIRED`·`wallet-event-changed`'여야 하고, 가져오기·조립·파티션·타입 오류로 실행조차 안 되는 실패는 세지 않는다.
- **㉕~㉗(이미 있는 동작)**: 기준 트리에서 실패를 볼 수 없다(R-912가 구현을 마쳤다). B등급 규칙(§8.6, ADR-0331 결정 2~4)대로 **틀린 구현 표본 10개 이하**를 한 번에 하나씩 넣어(커밋하지 않고 작업 트리에서만, 확인 뒤 되돌림) 해당 시험이 그 까닭으로 실패하는지 본다. 시험 담당이 아래 표본으로 시작하고, 실제로 넣은 변이·잡은 시험·까닭을 '실패 확인' 절 표에 적는다.

| 표본 | 넣을 틀린 구현 | 잡아야 할 시험 |
| --- | --- | --- |
| M1 | ticket SQL에서 `dk.revoked_at is null` 조건을 뺀다 | ㉕(폐기 키 표가 `keyRegistered=true`가 됨) |
| M2 | ticket SQL 상태 목록에 제외 상태 하나를 더한다 | ㉕ |
| M3 | 커서 비교를 `t.id >= $2::uuid`로 바꾼다 | ㉕(쪽 사이 겹침) |
| M4 | 저장소가 `limit + 1` 대신 `limit`을 읽는다(다음 쪽이 늘 없음) | ㉕(뒤 쪽 표 빠짐) |
| M5 | gRPC 처리기가 `key_registered`를 늘 `false`로 싣는다 | ㉕, ㉖(24H 작업 수) |
| M6 | core 클라이언트가 `next_cursor`를 무시한다(늘 `null`) | ㉕ |
| M7 | `listStartingBetween`이 `starts_at` 대신 `open_at`으로 창을 거른다 | ㉖ |
| M8 | 인테이크가 `nextAttemptAt`을 버리고 `now`를 적는다 | ㉖(`next_attempt_at`), ㉗(슬롯 전에 집힘) |
| M9 | 워커가 `WALLET_OPEN_REMINDER`에 가드를 부르지 않는다 | ㉗ |
| M10 | core 클라이언트의 `caller`를 `core-svc`가 아닌 값으로 바꾼다 | ㉖(토큰 조립에서 작업 0이 아니라 오류가 드러나야 함) |

- 표본이 잡히지 않으면(살아남으면) 시험을 고쳐 다시 본다. 다시 고쳐도 잡을 수 없는 표본은 까닭을 적고 시험 리뷰가 확인한다.

## 4. 게이트(Docker 잠금 포함)

- Docker 잠금: `bash D:/ticketpass-locks/lock.sh take docker lane-cs-F-06-1-int` → 0이면 돌리고 끝나면(실패해도) `bash D:/ticketpass-locks/lock.sh drop docker lane-cs-F-06-1-int`. 1이면 1~2분 간격으로 최대 20분 다시 잡고, 그래도 안 되면 '미실행(잠금)'으로 적는다(CI의 core-svc 통합 단계가 돈다).
- 통합 시험 전 빌드: `pnpm exec turbo run build --filter=@peaket/core-svc^...`(ticket-svc 원본이 읽는 `@peaket/platform/migrations`·`@peaket/contracts/proto`의 dist도 이것으로 생긴다).
- 명령:
  - `pnpm --filter @peaket/core-svc test:integration test-int/notify-wallet-reminder.int.test.ts`
  - `pnpm --filter @peaket/core-svc test test/notify-wallet-reminder.test.ts`
  - `pnpm --filter @peaket/ticket-svc test test/wallet-reminder-candidates.test.ts`(회귀)
  - `pnpm exec turbo run typecheck --filter=@peaket/core-svc --filter=@peaket/ticket-svc`(core 타입 검사가 test-int와 거기서 가져온 ticket-svc 원본까지 본다)
  - `pnpm lint`, `python -X utf8 tools/doc-check/check_all.py`
  - 구현 뒤: 위 다섯과 core 알림 단위 시험 묶음 `pnpm --filter @peaket/core-svc test test/notify-` (워커·가드 회귀)
- 끝나면 내가 띄운 시험 컨테이너만 `docker rm -f -v`로 정리한다. kind·k6·브라우저 확인은 이 묶음에 없다(화면이 바뀌지 않는다).
- CI: `.github/workflows/ci-node.yml`의 `pnpm --filter @peaket/core-svc test:integration` 단계가 범위와 상관없이 늘 돈다. 범위를 고른 실행에서도 `turbo run typecheck --filter=@peaket/core-svc`가 늘 돌므로, ticket-svc만 바뀐 PR에서도 이 시험의 타입 검사·실행이 빠지지 않는다.

## 실패 확인

- **계획 단계(2026-12-07, `claude-lanecs-f061int-plan`)**: 코드 읽기로만 판단했다. 이 작업 폴더의 의존 설치가 도는 중이라 단위 시험을 다시 돌리지 않았다(R-912 기록: N-T19 ⑳~㉔ 11/11). Docker는 쓰지 않았다.
- **시험 담당이 채울 것**: 실행 명령, 시험 수, 기준 트리의 실패 수와 까닭(㉘·㉙), 틀린 구현 표본(M1~M10)별로 잡은 시험·까닭·되돌림 확인, Docker 잠금을 잡았는지(못 잡았으면 '미실행(잠금)'). 실패가 시험 버그면 고친 뒤 기준 트리에서 다시 본다.

| 대상 | 기준 트리 기대 | 실제(시험 담당) |
| --- | --- | --- |
| ㉕ ticket DB·gRPC 왕복 | 통과(표본 M1~M6로 실패 확인) | 통과. M1·M2로 실패 확인(아래 표본 표), M3~M6 미실행(측정 창) |
| ㉖ 실제 조립 생산자 | 통과(표본 M5·M7·M8·M10) | 통과. M1로도 실패(H3 폐기 키 표의 24H 작업이 빠짐). M5·M7·M8·M10 미실행(측정 창) |
| ㉗ 실제 저장소 워커 | 통과(표본 M8·M9) | 통과. M8·M9 미실행(측정 창) |
| ㉘ 재시도(통합) | 실패 — 다음 시도 `EXPIRED`·`wallet-event-changed` | **실패 확인**: ① 다시 집힌 시도가 `{ sent: 0, expired: 1 }`(기대 `sent: 1, expired: 0`), ② `{ sent: 0, expired: 2 }`(기대 `sent: 2, expired: 0`). 결함 D1 그대로. 계획 §2.2 고침을 임시로 넣으면 5/5 통과, 곧바로 되돌림 |
| ㉙ 재시도(단위) | 실패 — 같은 까닭 | **실패 확인**: 1/10 실패(⑳~㉔ 9개 통과). 까닭은 다시 집힌 시도의 `{ sent: 0, expired: 1 }`(기대 `sent: 1, expired: 0`) — 결함 D1 그대로. 계획 §2.2 고침을 임시로 넣으면 10/10 통과(뒤 단언 '첫 시도 슬롯 어긋남은 event-changed' 포함), 곧바로 되돌림 |

- **시험 담당(2026-12-08, `claude-lanecs-f061int-test`)**:
  - 단위: `pnpm --filter @peaket/core-svc exec vitest run test/notify-wallet-reminder.test.ts`(패키지 `test` 스크립트는 파일 인자를 뒤의 `node --test`에 넘겨 vitest 전체를 돌리므로 vitest를 바로 불렀다). 기준 트리 10개 중 1개 실패(㉙), 까닭은 위 표.
  - 통합(2026-12-08 09:04 Docker 잠금 잡음, 09:16 측정 갈래에 자리를 내주려고 놓음): `PEAKET_TEST_CONTAINER_PREFIX=lanecs-f061int- npx vitest run --config vitest.integration.config.mjs test-int/notify-wallet-reminder.int.test.ts`(core-svc 폴더). 기준 트리 5개 중 2개 실패(㉘ ①·②, 까닭은 위 표), 3개 통과(㉕~㉗).
  - 틀린 구현 표본(한 번에 하나, 넣고 돌린 뒤 되돌림, 끝에 `git diff --stat` 제품 코드 변경 0). 기준 결함 때문에 ㉘ ①·②는 표본마다 늘 실패하므로 아래 '잡은 시험'에서 뺐다.

    | 표본 | 결과 | 잡은 시험과 까닭 |
    | --- | --- | --- |
    | FIX(계획 §2.2 고침) | 5/5 통과 | ㉘이 고침 뒤 통과함을 확인(시험이 고칠 동작을 바르게 가리킴) |
    | M1 `revoked_at is null` 뺌 | 4 실패 | ㉕(정렬 비교 단언: 폐기 키 표가 keyRegistered=true, 재발급 표 겹침), ㉖(작업 행 비교: H3의 24H 작업이 빠짐) |
    | M2 상태 목록에 FLAGGED 더함 | 3 실패 | ㉕(쪽 수 `[2,2,2,1]` 단언: FLAGGED 표가 생 gRPC 응답에 섞임) |
    | M3~M10 | 미실행(측정 창·잠금) | 09:16에 측정 갈래(`lane-measure-F-08-1`)에 자리를 내줬다. 09:25부터 다시 줄을 섰으나 09:43~ 측정 창(pause 파일, F-04-8·F-05-9) 뒤 줄이 길어 12:06까지(최대 120분) 잡지 못했다. 잡아야 할 시험은 계획 §3 표(M3·M4·M6 ㉕, M5 ㉕·㉖, M7·M10 ㉖, M8 ㉖·㉗, M9 ㉗). 넣고 빼기 도구로 넣기·되돌리기는 해 보았고 제품 코드 변경 0 |
  - 처음 쓴 시험 파일: `services/core-svc/test-int/notify-wallet-reminder.int.test.ts`에 ㉕·㉖·㉗·㉘ ①·㉘ ② 다섯 시험. 의존 dist 빌드(`pnpm exec turbo run build --filter=@peaket/core-svc^... --filter=@peaket/ticket-svc^...`) 끝. Docker 잠금은 다른 갈래(`lane-obs-F-01-11-s4`)가 잡고 있어 줄을 서 기다리다, 감독 지시로 측정 갈래(`lane-measure-F-04-8`, docker-all 약 40분, 07:48 잡음)에 자리를 내주고 줄에서 빠졌다. 그래서 통합 시험 실행·틀린 구현 표본(M1~M10)은 **미실행(측정 창)** 이다. 다음 담당(같은 시험 세션의 이어 받기 또는 시험 리뷰 전 감독)이 잠금을 잡고 `pnpm --filter @peaket/core-svc test:integration test-int/notify-wallet-reminder.int.test.ts`로 ㉘ 실패·㉕~㉗ 통과를 보고, 표본 M1~M10을 하나씩 넣었다 되돌리며 이 표를 채운다.
  - 표본 넣고 빼기 도구는 시험 담당 스크래치(커밋하지 않음)에 만들어 두었고, 넣기·되돌리기를 한 번씩 해 보아 제품 코드 변경 0(`git diff --stat` 빈 값)을 확인했다.
  - **RV-01 반영(2026-12-08, `Role: review-fix`·`Fix-By: test`)**: ㉙ describe에 세부 시험 `N-T19 ㉙ 재시도 작업도 재시도 시각 전에 보유자가 바뀌거나 회차 시작이 바뀌면 보내지 않고 EXPIRED와 사유를 남긴다(RV-01)`를 더했다. 메일 5xx로 `RETRYING`·`attempts=1`이 된 두 이메일 작업 가운데 하나는 재시도 시각 전에 보유자를 바꾸고, 다른 하나는 회차 시작을 20:00→21:00으로 바꾼다. 재시도 시각의 `processDue`가 `{ attempted: 2, sent: 0, expired: 2 }`이고 메일이 0통이며, 원장 둘이 `EXPIRED`, 사유가 `wallet-ticket-changed`·`wallet-event-changed` 하나씩임을 본다. 단일 파일 `npx vitest run test/notify-wallet-reminder.test.ts`(core-svc 폴더)로 세 번 돌렸다.
    - 기준 트리: 11개 중 2개 실패. ㉙ 첫 시험은 앞 기록과 같다. 새 시험은 EXPIRED·메일 0은 맞지만 사유가 `['wallet-event-changed', 'wallet-event-changed']`다(D1: 기준 코드는 재시도 작업을 모두 슬롯 어긋남으로 거절해, 보유자 변경도 `event-changed`로 적힌다).
    - 틀린 구현 '가드가 `attempts > 0`이면 바로 allowed'를 임시로 넣으면 새 시험만 실패한다(11개 중 1개, 받은 값 `{ sent: 2, expired: 0 }`). 이 틀린 구현이 고정 시험을 빠져나가지 못함을 보았다.
    - 계획 §2.2 고침을 임시로 넣으면 11/11 통과한다.
    - 두 임시 변경 모두 되돌렸고 `git status`로 제품 코드 변경 0을 확인했다.
  - 그 밖: `pnpm --filter @peaket/core-svc typecheck`(tsc --noEmit, test-int와 가져온 ticket-svc 원본 포함) 통과, `pnpm lint` 통과(뿌리 ESLint는 시험 파일을 보지 않는다), `python -X utf8 tools/doc-check/check_all.py` 오류 0.

## 시험 결과

- **구현(2026-12-08, `claude-lanecs-f061int-impl`)**: 계획 §2.2대로 `services/core-svc/src/modules/notify/application/wallet-reminder-guard.ts`만 고쳤다. 슬롯 시각 비교를 `job.attempts === 0`일 때만 하고, 회차 없음·`CANCELLED`·`POSTPONED`·`expiresAt` ≠ `startsAt`·보유자·티켓 상태·24H 키 검사는 재시도에서도 그대로 한다(notify §4.15, ADR-0438 결정 7). 워커는 리스 때 `attempts`를 올리지 않고 `#retry`·`#finish`에서만 올리므로 가드가 보는 `attempts === 0`이 첫 시도를 가리킨다(`fan-notification-worker.ts`). 워커·계약·마이그레이션·생성물은 바꾸지 않았고 시험 파일도 고치지 않았다.
- 게이트(core-svc 폴더, 단일 파일씩):
  - `npx vitest run test/notify-wallet-reminder.test.ts` → 11/11 통과(⑳~㉔, ㉙ 둘 포함).
  - `npx vitest run test/notify-worker.test.ts` → 10/10 통과, `npx vitest run test/fan-notify-store-contract.test.ts` → 1/1 통과(워커·저장소 회귀).
  - `npx tsc --noEmit -p .` → 오류 0(test-int와 가져온 ticket-svc 원본 포함).
  - 뿌리 `pnpm lint` → 통과, `python -X utf8 tools/doc-check/check_all.py` → 오류 0(경고 13, 이 묶음과 무관).
- 통합 `test-int/notify-wallet-reminder.int.test.ts`(㉕~㉘)와 틀린 구현 표본 M8·M9: **미실행(잠금), CI가 확인**. 12:56부터 14:00까지 60분 동안 90초 간격으로 `lock.sh take docker lane-cs-F-06-1-int`를 다시 불렀으나 앞 줄(다른 갈래 셋)이 빠지지 않아 4번째에서 멈췄고, 14:01에 `drop`으로 줄에서 빠졌다. CI(`ci-node.yml`의 `pnpm --filter @peaket/core-svc test:integration`)가 ㉕~㉘을 돌린다. ㉘ ①·②가 이 고침으로 통과함은 시험 담당이 같은 고침을 임시로 넣어 5/5로 본 기록(위 '실패 확인')이 있고, ㉗을 덮는 M8·M9 표본 실행은 시험 리뷰 권고대로 감독 몫(CI 뒤 확인)으로 남긴다.

- **감독 통합 실행(2026-12-08T14:39~14:40+09:00, Docker 잠금 `lane-cs-F-06-1-int`)**: develop 위로 다시 쌓기 전 구현 트리(cc4cec831)에서 `pnpm exec turbo run build --filter=@peaket/core-svc^...` 뒤 `vitest run --config vitest.integration.config.mjs test-int/notify-wallet-reminder.int.test.ts` → **5/5 통과**(N-T19 ㉕~㉘, 실제 PostgreSQL·ticket gRPC 왕복). 틀린 구현 표본 M3~M10(특히 ㉗을 덮는 M8·M9)은 Docker 줄이 길어 돌리지 않았다(시험 리뷰 권고, 후속).

## 리뷰

### 계획 자체 점검

| 항목 | 판정 | 근거 |
| --- | --- | --- |
| 정본 값을 옮겨 적지 않았는가 | 통과 | 슬롯 시각·창·유예·쪽 상한은 notify §4.15와 F-06-1-wallet §15.2를 가리키고, 시험도 정본 규칙으로 기대값을 계산하게 했다(§2.1 '시각') |
| 묶음 종류를 근거로 골랐는가 | 통과 | D1은 정본(N-T19 재시도·ADR-0438 결정 7)과 어긋나는 제품 동작이라 시험만 묶음으로는 닫을 수 없다(§1.2). 시험만 묶음으로 밝히면 구현 커밋이 금지된다(§8.6 4 '시험만 기능') |
| 결함 고침이 기존 결정 안인가 | 통과 | 결정 7의 거절 조건 다섯을 그대로 두고, 계획 §15.3이 더한 슬롯 비교만 첫 시도로 좁힌다. 첫 시도 슬롯 어긋남은 ㉙ 뒤 단언이 지킨다 |
| 틀렸을 수 있는 동작을 시험으로 굳히지 않는가 | 통과 | D2·D3·D4(연기 회차·중복 키·알림함 미리 보임)의 지금 동작은 판정에 넣지 않는다(§1.3) |
| 가짜가 경계에만 있는가 | 통과 | 전송기·받는 사람 조회·시계·신호만 가짜. 두 DB·gRPC·저장소·워커·가드는 진짜(§2.1) |
| 이미 있는 동작의 실패 확인 | 통과(계획) | B등급 틀린 구현 표본 10개(§3). 결함 재현 ㉘·㉙은 기준 트리에서 실패 |
| 날짜 폭탄·비밀 꼴 값 | 통과(계획) | 고정 시계의 달로 파티션, 내부 토큰은 실행 중에 만든다(§2.1) |
| 의존 선언 밖 가져오기 | 주의 | core-svc 통합 시험이 ticket-svc 원본을 처음 가져온다. CI는 늘 돌지만 CLAUDE.md 목록은 이 묶음 역할 밖이다(열린 질문 4) |
| B등급 역할 분리 | 통과(계획) | 계획·시험·시험 리뷰·구현을 다른 세션이 맡고 구현 리뷰는 두지 않는다. 이 커밋은 계획과 정본 빈칸만 바꾼다 |

### 시험 리뷰

- **본 것**: 시험 diff `git diff 8402108fb c04ea69c0 -- services`(통합 `test-int/notify-wallet-reminder.int.test.ts` 새 파일, 단위 `test/notify-wallet-reminder.test.ts`에 ㉙), 이 계획 §1~§3과 '실패 확인'(사실 확인용), 정본 notify §4.15·§12 N-T19, ADR-0438 결정 3·5·7·8, d5 §9.1(4253·4318), F-06-1-wallet §15.2, 장부 `docs/review/ledger/notify.md` N-T19 줄(B, 판정 '5xx는 1분·5분… 간격으로 다시 보내고 성공하면 기록 한 줄'). 시험 담당 요약은 받지 않았다. 시험·코드는 고치지 않았다.
- **직접 돌린 것**: 기준 트리(c04ea69c0, 제품 코드는 c0e2baea9와 같음)에서 `cd services/core-svc && npx vitest run test/notify-wallet-reminder.test.ts` → 10개 중 1개 실패(㉙), 9개 통과(⑳~㉔). 실패 자리는 다시 집힌 시도의 `processDue` 단언(580행)이고 받은 값 `{ attempted: 1, sent: 0, expired: 1 }`(기대 `sent: 1, expired: 0`) — 결함 D1 그대로의 까닭이며 가져오기·조립 오류가 아니다. 뒤 단언(첫 시도 슬롯 어긋남)은 앞 단언에서 멈춰 이 실행으로는 보지 않았다. 통합 시험은 Docker 줄이 길어 돌리지 않았다(시험 담당 기록의 기준 트리 결과 ㉕~㉗ 통과·㉘ ①② 실패와 표본 M1·M2를 사실로 쓴다).
- **판정: 지적 1(RV-01), 시험 고정 보류.** RV-01을 시험 담당이 고치면(`Fix-By: test`, `Finding: RV-01`) 고친 곳만 다시 보고 고정한다. 나머지 항목은 아래 확인 목록대로 문제 없다.

| RV-NN | 위치 | 문제 | 기대 | 고칠 곳 |
| --- | --- | --- | --- | --- |
| RV-01 | `services/core-svc/test/notify-wallet-reminder.test.ts` ㉙(그리고 통합 ㉘ ①·②) | 이 묶음이 정본에 더한 문장(notify §4.15 '보내기 직전 재확인')은 두 반쪽이다: 재시도 작업은 자기 재시도 시각을 일정 바뀜으로 보지 않는다 + **회차 상태·시작 시각·보유자·티켓 상태·키는 재시도에서도 다시 본다**(계획 §1.2 '고칠 동작', §2.2 '나머지 검사는 그대로'). ㉘·㉙은 앞 반쪽(재시도면 보낸다)과 첫 시도 슬롯 어긋남만 단언하고, **재시도 작업이 원천이 깨졌을 때 여전히 EXPIRED인지는 어느 시험도 보지 않는다**(㉓·㉗은 모두 첫 시도, 다른 알림 시험은 가드를 붙이지 않는다). 그래서 지나치게 넓은 고침 — 가드에서 `attempts > 0`이면 바로 `allowed`, 또는 워커가 재시도 작업에 가드를 부르지 않음 — 이 고정 시험을 모두 통과한다. 정본 '자주 놓친 결함'의 '겹친 가드는 하나씩 빼 보고 각각을 잡는 시험'과 '판정 함수만이 아니라 부르는 쪽' 줄에 걸린다 | ㉙에(또는 같은 describe의 새 세부 시험 `N-T19 ㉙ …`로) 한 갈래를 더한다: 5xx로 `RETRYING`·`attempts=1`이 된 월렛 작업의 재시도 시각 전에 원천을 깨면(보유자 변경 → `wallet-ticket-changed`, 그리고 가능하면 회차 시작 변경 → `wallet-event-changed` 한 가지 더) 재시도 시각의 `processDue`가 `sent: 0`·`expired`이고 그 사유가 지표에 더해지며 메일이 나가지 않는다. 기준 트리에서 이 갈래는 지금도 EXPIRED라 통과하므로, '실패 확인'에 '`attempts > 0`이면 allowed' 틀린 구현을 넣어 이 갈래가 실패함을 한 번 보고 적는다(Docker 없이 단위로 된다). 통합 ㉘은 그대로 두어도 된다 | 시험 담당(`Fix-By: test`) |

- **확인했으나 문제 없음**:
  - **판정과 단언의 대조(이름만 달린 시험 없음)**: ㉕는 생 gRPC 응답의 쪽 크기 `[2,2,2,1]`, 칸 다섯 이름, `TICKET_STATUS_*` 이름, 결제자·다른 회차·뺀 표가 응답에 없음, `ops-svc` 호출자 `PERMISSION_DENIED`, core 클라이언트의 정렬 비교·중복 없음·마지막 `nextCursor` null까지 정확한 값으로 본다(ADR-0438 결정 3·8, §4.15 '대상'·'계약'). ㉖는 작업 행 16개를 칸마다(`dedup_key` 결정 5 모양, `target_id`, 채널, `next_attempt_at`=슬롯, `expires_at`=시작, vars 키 셋) 통째로 비교하고, 창 밖·취소 회차·`TRANSFER_PENDING` 보유자·유효 키 있는 묶음의 24H가 빠짐을 같은 비교로 본다. 두 번째 바퀴 `created: 0, duplicate: 16`, 틀린 토큰은 `PERMISSION_DENIED`로 던짐(조용한 '후보 없음' 아님). ㉗은 슬롯 1ms 전 0건·슬롯에 SENT·보유자 변경·시작 변경·키 등록의 EXPIRED를 원장 행과 사유별 지표 증분(정확한 2)으로 본다. ㉘ ①은 `RETRYING`·`attempts=1`·`next_attempt_at`=슬롯+1분(정본 N-T19 '1분')을 DB에서 읽고 다음 시도의 SENT 한 줄(장부 판정 '성공하면 기록 한 줄')과 `wallet-event-changed` 증분 0을 본다. ㉙ 뒤 단언은 시작은 그대로·입장만 09:30으로 당긴 첫 시도에서 DAY 슬롯이 09:00→08:00으로 바뀌어 `event-changed` 둘임을 본다(§15.2 '입장 10:00 전이면 08:00') — 고침이 슬롯 비교를 통째로 없애는 것을 막는다.
  - **기대 시각의 출처**: 모든 슬롯 시각을 시험이 정본 규칙(d5 §9.1 4253·4318, F-06-1-wallet §15.2, notify §4.15)으로 글자 시각(`kst('…')`)으로 적는다. `walletReminderSlotAt`·코드 상수를 가져오지 않는다. 재시도 간격 1분은 notify §12 N-T19 판정에서 왔다.
  - **날짜 폭탄**: `notification_delivery` 파티션은 고정 시계(`CLOCK_START` 2026-12-01 KST)의 달로 만들고, 원장 `sent_at`은 워커에 넘긴 `now`(`drizzle-fan-notify-store`·워커가 주입 시계 값을 씀)라 실제 날짜와 무관하다. 모든 시험 시각은 2026-12 안이고 시험마다 다른 주를 써 28시간 창이 겹치지 않는다. 시간으로 나눈 다른 표(outbox는 id 범위)는 이 시험 경로가 쓰지 않는다.
  - **비밀 꼴 값**: 내부 토큰·틀린 토큰은 실행 중 `randomUUID()`, 키 바이트는 `randomBytes`. 40자 hex·긴 base64·`sk_live` 글자 없음(diff grep).
  - **가짜의 자리**: 메일·문자·푸시 전송기(`Fake*Transport`), 받는 사람 조회(`MemoryRecipientDirectory`), 고정 시계만 가짜. 생산자·인테이크·중복 키·Drizzle 저장소·워커·가드·gRPC 서버와 클라이언트·두 DB는 진짜이고, 지표는 진짜 `PromNotifySignals`를 시험 레지스트리로 읽는다. `vi.mock`·`vi.fn`·`as unknown as`·`as any` 없음. 표 만들기는 ticket-svc 자기 쓰기(`TicketService.issue`)를 쓰고, 상태·보유자·키의 직접 SQL은 '이미 끝난 쓰기를 흉내'라는 주석이 있다(계획 §2.1 '표 만들기').
  - **고정 대기·격리**: `setTimeout` 대기 없이 `runOnce`·`processDue`를 직접 부른다. `beforeEach`가 `notification_dedup`(작업 cascade)·`notification_delivery`·메일/문자 기록·실패 목록을 비운다. 지표는 증분(`delta`)으로 보아 시험 사이 누적에 영향받지 않는다. 시계는 앞으로만 가므로(`at`) 파일 안 차례에 기댄다 — vitest 설정에 섞기(shuffle)가 없고 날짜가 시험 차례대로 커지게 골라 문제 없다. `afterAll`이 클라이언트·앱·gRPC 서버·풀·컨테이너를 닫는다. ㉘ ②의 닫힌 포트는 열었다 닫은 포트라 다른 프로세스가 잡을 틈이 아주 짧다(받아들임).
  - **구현을 부당하게 묶거나 막는가**: ㉘·㉙은 결과(SENT·EXPIRED·지표·`next_attempt_at`)만 보고 가드 안의 모양을 묻지 않는다. 계획 §2.2의 가드 고침(`attempts === 0`일 때만 슬롯 비교)이든 워커가 재시도 여부를 넘기는 고침이든 통과할 수 있다. 다만 리스(lease)가 `attempts`를 먼저 올린 뒤 가드를 부르면 `attempts === 0`이 첫 시도를 못 가리키는데, 그 경우는 ㉙ 뒤 단언이 실패로 알려 준다(구현이 알아챌 수 있다). 시험 담당 기록대로 §2.2 고침을 임시로 넣으면 ㉘ 5/5·㉙ 10/10이다. ㉖의 '틀린 토큰이면 던진다'는 지금 동작이고 이 묶음 고침이 생산자를 건드리지 않아 막지 않는다. D2·D3·D4의 지금 동작(연기 회차·중복 키 일정·알림함 행)은 단언하지 않는다(계획 §1.3).
  - **실패 확인(§8.6 4의 7 '모든 시험은 한 번은 실패를 본다')**: ㉘ ①②·㉙은 기준 트리에서 결함 D1 까닭(다시 집힌 시도의 `{ sent: 0, expired: … }`)으로 실패한다 — ㉙은 이 리뷰가 직접 돌려 같은 까닭을 보았다. ㉕~㉗은 R-912가 만든 이미 있는 동작이라 기준 트리에서 실패를 볼 수 없다는 까닭이 계획 §3에 있고, 이 리뷰가 그 까닭을 확인한다. §8.6 4의 7은 이 경우 '까닭을 적고 시험 리뷰가 확인'을 요구하고 4의 6(틀린 구현 검사)은 2026-11-23부터 하지 않으므로, B '틀린 구현 표본 10개 이하'는 **상한**이지 고정의 조건이 아니다. 실행한 표본은 M1(㉕·㉖ 실패)·M2(㉕ 실패)뿐이고 M3~M10은 미실행(Docker 잠금)이다. 읽기로 보면 남은 표본도 각각 잡힌다: M3 `>=` 커서는 ㉕의 중복 없음·정렬 비교, M4 `limit` 읽기는 ㉕ 쪽 수 `[2,2,2,1]`·`cursors` 길이 4, M5 `key_registered=false` 고정은 ㉕ 비교와 ㉖ 행 수(H1 24H가 생김), M6 커서 무시는 ㉕ `cursors` 길이, M7 `open_at` 창은 ㉖ `created: 16`, M8 `now` 적기는 ㉖ `next_attempt_at`과 ㉗ 1ms 전 `attempted: 0`, M9 가드 안 부름은 ㉗의 EXPIRED 기대(SENT가 됨), M10 호출자 바꿈은 ㉖ 바른 조립의 `runOnce`가 `PERMISSION_DENIED`로 던져 실패. **㉗을 실제로 실패시킨 표본은 없다** — 고정을 막지는 않되, ㉗을 덮는 M8·M9(그리고 M3~M7·M10)의 실행은 구현 게이트(Docker 잠금을 잡을 때) 또는 합친 뒤 CI 통합 단계와 함께 한 번 돌려 '시험 결과' 절에 적기를 권한다(감독 몫, 이 리뷰의 지적 아님).
  - **CI**: `.github/workflows/ci-node.yml`이 `pnpm --filter @peaket/core-svc test:integration`을 늘 돌리므로 새 통합 파일이 CI에서 돈다(TA-V15). core-svc 통합 시험이 ticket-svc 원본을 처음 가져오는 것은 열린 질문 4(CLAUDE.md 목록)로 남아 있고 시험 문제는 아니다.

#### 다시 보기(RV-01 반영, 2026-12-08)

- **본 것**: 고친 곳만 봤다. `git diff b62361ed3 2bab969cf -- services`(단위 `test/notify-wallet-reminder.test.ts` ㉙ describe에 세부 시험 하나 추가)와 이 계획 '실패 확인'의 RV-01 반영 줄.
- **RV-01 닫힘**: 새 시험 `N-T19 ㉙ 재시도 작업도 재시도 시각 전에 보유자가 바뀌거나 회차 시작이 바뀌면 보내지 않고 EXPIRED와 사유를 남긴다(RV-01)`가 기대한 갈래를 그대로 덮는다. 메일 5xx로 `RETRYING`·`attempts=1`이 된 이메일 두 작업 중 하나는 보유자를 바꾸고 다른 하나는 회차 시작을 20:00→21:00으로 바꾼 뒤, 재시도 시각 `processDue`가 `{ attempted: 2, sent: 0, expired: 2 }`이고 메일 0통, 작업 행 끝남, 원장 둘 `EXPIRED`, 새 사유가 정확히 `wallet-event-changed`·`wallet-ticket-changed` 하나씩임을 본다. 기대 시각(슬롯 12-23 18:00, 재시도 +1분)은 정본 규칙에서 왔고, 사유 수는 시험 시작 전 길이부터 잘라 세어 앞 시도와 섞이지 않는다. 가짜는 기존 하네스의 경계(원천·회차 디렉터리·전송기·시계)뿐이다.
  - 넓은 고침을 잡는가: '가드가 `attempts > 0`이면 allowed'나 '워커가 재시도 작업에 가드를 안 부름'은 둘 다 `sent: 2, expired: 0`이 되어 첫 단언에서 실패한다(시험 담당 기록: 앞 틀린 구현에서 새 시험만 실패, 받은 값 `{ sent: 2, expired: 0 }`).
  - 바른 고침을 막지 않는가: 계획 §2.2 고침이면 보유자 쪽은 슬롯 비교를 건너뛰고 보유자 검사에서 `ticket-changed`, 시작 쪽은 `expiresAt` ≠ `startsAt` 검사에서 `event-changed`가 되어 기대와 맞는다(시험 담당 기록 11/11). 사유는 결과만 보고 검사 차례를 묻지 않는다.
- **직접 돌린 것**: 2bab969cf(제품 코드는 기준 트리와 같음)에서 `cd services/core-svc && npx vitest run test/notify-wallet-reminder.test.ts` → 11개 중 2개 실패, 9개 통과. 새 시험은 650행 사유 단언에서 받은 값 `['wallet-event-changed', 'wallet-event-changed']`(기대 `['wallet-event-changed', 'wallet-ticket-changed']`)로 실패한다 — 기준 코드가 재시도 작업을 보유자 검사 전에 슬롯 어긋남으로 거절하는 D1의 한 모습이고, 가져오기·조립 오류가 아니다. 앞 ㉙ 시험은 첫 리뷰 때와 같은 까닭(580행 `{ sent: 0, expired: 1 }`)이다.
- **판정: 지적 0, 시험 고정**(고정 커밋 `2bab969cf`). 구현 담당은 계획 §2.2를 고치고 시험 파일을 고치지 않는다. ㉗을 덮는 틀린 구현 표본(M8·M9 등)의 실행은 첫 리뷰의 권고대로 구현 게이트나 CI 뒤 확인으로 넘긴다(고정 조건 아님).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-lanecs-f061int-plan | claude-opus-5-5 | 2026-12-07T21:30+09:00 | 2026-12-07T22:20+09:00 |
| test | claude-lanecs-f061int-test | claude-opus-5-5 | 2026-12-08T07:00+09:00 | 2026-12-08T12:10+09:00 |
| review | claude-lanecs-f061int-test-review | claude-opus-5-5 | 2026-12-08T12:12+09:00 | 2026-12-08T12:45+09:00 |
| review | claude-lanecs-f061int-test-review | claude-opus-5-5 | 2026-12-08T12:47+09:00 | 2026-12-08T12:55+09:00 |
| impl | claude-lanecs-f061int-impl | claude-opus-5-5 | 2026-12-08T12:50+09:00 | 2026-12-08T14:05+09:00 |

- 각 역할 세션이 자기 줄의 세션 ID·모델·시작·끝(ISO+09:00)을 채운다. 기록(`Role: record`) 줄은 감독 몫이라 두지 않는다.

## 열린 질문·막는 것

1. **D2 연기된 회차의 안내(막지 않음, 감독 결정 필요)**: 생산자가 `POSTPONED`(새 `starts_at`을 가진) 회차도 고르고, 가드는 상태가 아니라 `expiresAt` ≠ `startsAt`으로만 연기를 거르게 할지. 추천: 그렇게 한다(data.md `event.status`·ADR-0438 결정 7과 맞음). D3과 함께 고쳐야 효과가 있어 후속 묶음(가칭 `F-06-1-resched`)으로 낸다.
2. **D3 중복 키에 일정 넣기(막지 않음, 감독 결정 필요)**: 결정 5의 `targetId`·중복 키에 회차 시작 시각(또는 슬롯 시각)을 넣어, 연기·입장 시각 변경 뒤 새 슬롯 작업이 중복으로 막히지 않게 할지. 추천: 넣는다(ADR-0438 결정 5를 고치는 새 ADR). 그 전까지 7일 [가정] 안의 일정 변경은 새 안내가 없다.
3. **D4 예약 안내의 알림함 행(막지 않음)**: 예약 안내를 적는 때 알림함 행을 넣을지, 처음 보낼 때 넣을지. 추천: 월렛 안내는 첫 발송(또는 첫 시도) 때 넣는다(notify §4.11 '이미 보낸 논리 알림'). 정본 §4.11·§4.15에 한 줄과 시험(N-T33)이 필요하다.
4. **CLAUDE.md '의존 선언 밖 상대 경로 가져오기' 목록**: core-svc 통합 시험이 `services/ticket-svc` 원본(`src/grpc-server.ts`·ticket 모듈·`scripts/migrate.mjs`)을 읽게 된다. 목록 고침은 이 묶음 역할(계획·시험·구현) 밖이라 감독·소유자 몫으로 남긴다. CI 실행은 §4대로 빠지지 않는다.
5. **가드의 후보 전체 읽기(막지 않음, 남는 한계)**: 가드는 작업 하나마다 그 회차 후보를 최대 20쪽 [가정]까지 다시 읽는다. 큰 회차에서 발송 직전 비용이 크고, 20쪽을 넘는 회차의 뒤쪽 계정은 `ticket-changed`로 잘못 끝날 수 있다. ADR-0438 '남는 한계'의 대량 회차 몫과 함께 부하 측정 뒤 본다(계정 단위 조회 메서드가 후보).
6. 외부 계정·비용이 드는 일은 없다. 실제 SES·Solapi·알림톡·웹 푸시는 F-06-6·F-06-9 몫으로 범위 밖이다.

## 기록과 다음

- 이 커밋: `docs(plan): F-06-1-int — 월렛 안내 예약 생산자의 실제 PostgreSQL·gRPC 왕복 통합 시험과 재시도 결함 고침 계획 (F-06-1-int, N-T19)`. 꼬리말 `Role: plan`, `Agent-Session: claude-lanecs-f061int-plan`, `Agent-Model: claude-opus-5-5`, `Batch: F-06-1-int`, `Batch-Order: test-first`. B등급이라 `Batch-Grade`는 달지 않고, 코드 묶음이라 `Batch-Kind`도 달지 않는다.
- 다음: 시험 담당이 §2.1의 ㉕~㉙을 쓰고 '실패 확인' 표를 채운다(Docker 잠금). 시험 리뷰가 실패 까닭·표본을 확인하고 시험을 고정한 뒤, 구현 담당이 §2.2를 고친다. 기록 담당이 `docs/review/ledger/notify.md` N-T19 줄의 시험 파일 목록, BUILD_ORDER F-06-1 행·GAT-250 꼬리('실제 PostgreSQL·gRPC 왕복 통합(CI)' 남음 지움)를 고치고, 열린 질문 1~3을 후속 묶음으로 감독에게 올린다.
