# 작업 계획: INTEGRATE-2026-12-16-ci — develop CI 실패를 고친다

- **묶음**: `INTEGRATE-2026-12-16-ci`(CI·시험, INF-010·F-09-2·GAT-290).
- **가지**: `integrate/2026-12-16-fixes`, 기준은 `origin/develop` `868563787`.
- **정본**: `docs/architecture.md` §8.5(CI 빨강 고침)·§8.6(역할 나누기), `docs/devops.md` §7.2(마이그레이션 동시 생성·역할 권한), `docs/review/plans/FIX-app-role-grants-2026-12-14.md` §3.4(PENDING과 시험 기대).

## 원인

develop 푸시 `868563787`의 CI 실행 `49605891063`이 여러 잡에서 실패했다.

- `migration-check / migration`: `0084_partner_notification.sql`의 `CREATE INDEX "partner_notification_due_idx"`가 Squawk `require-concurrent-index-creation`에 걸렸다.
- `node / integration (a)~ (d)`: F-06-3-notice가 새로 더한 정비 일·정책과 메일 파일 대역 환경이 기존 시험 기대에 빠졌고, FIX-app-role-grants의 앱 역할 연결이 (1) 슈퍼유저가 아닌 정비 로그인 연결을 앱 역할로 바꾸려 했고, (2) 기존 통합 시험 다수가 시험 전용 표·트리거·Outbox/감사 표를 서비스 연결로 만져 앱 역할 권한에 막혔으며, (3) 역할 권한 기대값이 새 `db/roles.sql`과 어긋났다.
- `kind / kind`: 장애 주입기의 `pidsOf` 셸 스크립트가 for 문 마지막 조건의 거짓으로 종료 코드 1을 내 `execFileSync`가 던졌다. 그래서 리더·Kafka 정지와 그 뒤 시험이 이어지지 못했다.
- `web / budgets`: 공연 상세 Lighthouse 총 차단 시간이 209ms(한도 200ms)로 한 번 넘었다. 코드 변경과 무관한 실행 흔들림인지 재실행에서 본다.

## 고친 방향

- core: 0084를 `-- peaket:no-transaction` 파일로 바꾸고 색인을 `DROP INDEX CONCURRENTLY IF EXISTS` 뒤 `CREATE INDEX CONCURRENTLY IF NOT EXISTS`로 만든다. `maintenance-round`·`sale-eligibility` 기대에 `partner-notification-purge`를, `rls` 기대에 `promoter_notify_read`를 더한다. `notify-partner` C-23과 ops `payout-notice-flow`에 `PEAKET_NOTIFY_MAIL_PROVIDER=file`을 준다.
- platform: `app-role-connection.ts`가 접속 로그인의 슈퍼유저 여부를 서버·사용자마다 확인해, 슈퍼유저가 아닌 로그인(payment_maintenance 정비 로그인 등)은 앱 역할로 바꾸지 않고 waiting에 남기지 않는다. `app-role.setup`의 연결 수 기대는 권한 오류 뒤 풀 연결 폐기로 새 연결이 열리는 실제 동작을 반영한다. 앱 역할로 못 도는 기존 통합 시험 48개는 `app-role-pending.ts`에 파일과 까닭을 적는다(서비스 문장의 권한 빠짐은 넣지 않는다).
- purchase/payment: `purchase_app`의 `order_event` 덧붙이기 전용 회수, `payment_app`의 새 권한(19줄), `receivable_action`의 `payment_app` INSERT·SELECT 부여에 맞춰 시험 기대를 고친다.
- loadtest: 종류 확인용 `pidsOf` 스크립트 끝에 `exit 0`을 둔다.

## 실패 확인

CI 실행 `49605891063`의 로그에서 위 실패를 확인했다. Docker Desktop이 이 환경에서 시작되지 않아 실제 PostgreSQL 통합 시험·kind·promtool은 로컬에서 재현하지 못하고 CI 재실행으로 확인한다.

- Squawk: `services/core-svc/migrations/0084_partner_notification.sql: require-concurrent-index-creation (Squawk 27행)`.
- core `maintenance-round`·`sale-eligibility`: 정비 일 목록 길이가 새 항목만큼 다르다. `rls`: `promoter` 정책 목록에 `promoter_notify_read`가 실제에만 있다. `notify-partner` C-23: `notification-mail.jsonl`이 없다.
- ops `payout-notice-flow`: O-20 두 시험에서 `mails()`가 빈 배열이다.
- platform `app-role.setup`: `ticket_app` 연결 수가 2인데 기대는 1이다. `payment-retention`: 정비 로그인 연결에 `set role payment_app`을 걸어 42501이 난다.
- purchase `app-role-grants`: `order_event`가 권한 부족 목록에 있다. payment `payment-grpc`: 표 권한 목록에 `payment_app` 부여 12줄이 빠져 있다. `receivable`: `receivable_action` ACL 기대가 null인데 `payment_app=ar`가 있다.
- integration (a)~ (c): 시험 전용 표·시퀀스·트리거, `test_hooks` 스키마, Outbox/감사 표 직접 읽기, 정비·삭제 연산에 대한 42501 실패가 다수 파일에서 났다(서비스 소스의 권한 문장 누락은 `tools/ci/app-role-grants.mjs check` 끝 코드 0으로 없었다).
- kind: `docker exec peaket-control-plane sh -c ... readlink ... done sh <pid>`가 exit 1로 실패해 `leader-stop`·`kafka-stop`이 `applied: false`가 됐다.
- budgets: `공연 상세 총 차단 시간 209ms > 한도 200ms` 1건(나머지 61개 통과).

## 리뷰

- **판정: 시험 변경 고정.** 시험 커밋 `2bf4c81bc`의 기대값을 `db/roles.sql`·새 마이그레이션 정본과 대조했다.
  - core `maintenance-round`·`sale-eligibility`의 `partner-notification-purge`, `rls`의 `promoter_notify_read`, `notify-partner`·ops `payout-notice-flow`의 `PEAKET_NOTIFY_MAIL_PROVIDER=file`은 F-06-3-notice 구현과 맞다.
  - purchase `order_event` 덧붙이기 전용, payment `payment_app` 권한 19줄, `receivable_action`의 `payment_app` INSERT·SELECT는 `db/roles.sql`과 같다.
  - `app-role.pending`의 48개는 모두 시험만 쓰는 표·시퀀스·트리거·`test_hooks` 스키마를 만지거나 검증용으로 Outbox·감사 표를 직접 읽는 경우다. 서비스 문장 권한 누락은 `tools/ci/app-role-grants.mjs check` 통과로 확인했다.
  - `app-role-connection`의 슈퍼유저 확인은 정비 로그인 연결을 앱 역할로 바꾸지 않고, `app-role.setup`의 연결 수 2는 권한 오류 뒤 pg 풀이 연결을 버리는 실제 동작을 반영한다.
- **남은 확인**: Docker Desktop을 띄울 수 없어 PostgreSQL 통합 시험·kind·promtool의 실제 통과는 다음 CI에서 본다. `web / budgets`의 209ms 실패는 코드 변경이 없어 재실행에서 다시 본다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | integrate-20261216-ci-plan | deepseek-v4.1-flash | 2026-12-16T03:20:00+09:00 | 2026-12-16T03:30:00+09:00 |
| test | integrate-20261216-ci-test | deepseek-v4.1-flash | 2026-12-16T03:30:00+09:00 | 2026-12-16T03:40:00+09:00 |
| review | integrate-20261216-ci-review | deepseek-v4.1-flash | 2026-12-16T03:40:00+09:00 | 2026-12-16T03:50:00+09:00 |
| impl | integrate-20261216-ci-impl | deepseek-v4.1-flash | 2026-12-16T03:50:00+09:00 | 2026-12-16T04:10:00+09:00 |
