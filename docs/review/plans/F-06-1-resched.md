# 기능 계획: F-06-1-resched — 연기된 회차의 월렛 안내를 새 일정으로 다시 만든다

- **무엇**: F-06-1-D4가 남긴 D2(연기된 `POSTPONED` 회차의 새 일정 안내)와 D3(중복 키에 일정 넣기)를 함께 닫는다. 생산자가 연기된 회차도 새 `starts_at`으로 슬롯을 다시 계산해 작업을 만들고, 중복 키에는 **연기된 회차에만** 새 슬롯 시각을 더한다. 발송 직전 가드는 상태가 아니라 `starts_at`과 작업의 `expires_at`으로 가른다.
- **바탕**: 작업 폴더 `D:/ticketpass-f061-resched`, 가지 `feature/lane2-F-06-1-resched`, 기준 `origin/develop` `33a253905`(2026-12-12, F-01-11-pipeline 다음). 이 문서만 계획 커밋에서 바꾼다.
- **정본**: `docs/features/notify.md` §4.15(이미 "연기·취소 뒤 새 일정은 생산자가 다음 바퀴에 새 작업으로 만든다"고 적혀 있으나 코드가 어긋났다), ADR-0438 결정 5·7, 새 ADR-0451, `docs/review/plans/F-06-1-D4.md` §1.3(D2·D3), `docs/design/d5` §9.1.
- **말 풀이**: **슬롯**은 공연 전날 18:00·당일 09:00·입장 24시간 전 같은 예약 시각이다. **중복 키**는 같은 안내를 두 번 만들지 않으려고 인테이크가 쓰는 문자열이다. **POSTPONED**는 주최자가 회차 일정을 미룬 상태다.
- **종류**: B(알림·예약). 계획 → 시험(기준 트리 실패) → 시험 리뷰 → 구현 → 기록. 구현 리뷰·검증은 하지 않는다. 소유자 결정은 D4 §1.3의 D3(중복 키에 일정 넣기)를 2026-12-12 "추천대로" 승인받은 것으로 기록한다.

## 1. 목표

1. `WalletOpenReminderProducer`가 `SCHEDULED`와 `POSTPONED` 회차를 모두 고르고, 연기된 회차는 새 `starts_at`으로 `D-1`·`DAY`·`24H` 슬롯을 다시 계산해 작업을 만든다.
2. `NotificationIntake.notice`에 숫자만 받는 `dedupSuffix?`를 더해 중복 키 끝에 `:{suffix}`를 붙인다. 생산자는 `POSTPONED`일 때만 `dedupSuffix = String(slotAt.getTime())`을 넘긴다. `SCHEDULED` 키는 그대로다(배포 때 대량 재적재 방지).
3. `WalletReminderGuard`의 `status === 'POSTPONED'` 무조건 거절을 없애고, `starts_at !== expires_at` 비교로 옛 일정 작업만 `wallet-event-changed`로 끝낸다. 새 일정 작업은 통과해 발송된다.
4. 새 ADR-0451과 §4.15를 코드에 맞춘다. 기록 **R-1027**.

## 2. 비목표

- `notification_dedup`·`notification_job` 표·유일 제약·마이그레이션을 바꾸지 않는다. 키 문자열만 연기된 회차에서 길어진다.
- ticket-svc·core-svc 사이 gRPC 계약, 화면, API 계약을 바꾸지 않는다.
- 연기 회차의 **새 일정 자체를 알리는 별도 알림**(`EVENT_POSTPONED` 문안)은 purchase-svc `EVENT_POSTPONED` 길이 이미 맡는다. 이 묶음은 월렛 안내(전날·당일·24H) 재예약만 다룬다.
- 실제 SES·Solapi 발송, 실제 PostgreSQL 통합 시험은 F-06-6·F-06-9·통합 시험 몫이다(가짜 시계·메모리 저장소로 본다).
- D4가 닫은 알림함 행 시점·재시도 슬롯 비교를 되돌리지 않는다.

## 3. 근거와 기준선

- **정본-코드 어긋남**: `docs/features/notify.md` §4.15는 연기 뒤 새 작업을 만든다고 적지만, 기준 트리의 생산자는 `event.status === 'SCHEDULED'`만 고르고(`wallet-open-reminder.ts` `#eligible`), 가드는 `event.status === 'POSTPONED'`이면 무조건 `event-changed`를 돌려준다(`wallet-reminder-guard.ts`).
- **중복 키 충돌**: 인테이크 `notice`의 키는 `{kind}:{targetId}:{accountId}:{channel}`이다. 일정이 바뀌어도 키가 같아 새 작업이 `notification_dedup`에 막힌다(D3).
- **기준 시험**: `services/core-svc/test/notify-wallet-reminder.test.ts` 11/11이 지금 통과한다. 연기된 회차를 생산자에 넣으면 기준 트리에서는 작업이 0이라 새 시험이 빨강이어야 한다.
- **시험 환경**: 메모리 저장소·가짜 시계·가짜 전송기. Docker·실제 DB를 쓰지 않는다.

## 4. 고치는 법

### 4.1 코드

- `services/core-svc/src/modules/notify/application/notification-intake.ts`: `NoticeInput.dedupSuffix?: string`; `/^\d+$/`가 아니면 `INVALID`; 키 끝에 `:{suffix}`.
- `.../wallet-open-reminder.ts`: `#eligible`이 `SCHEDULED`·`POSTPONED`를 받는다. `notice()` 호출에 `POSTPONED`일 때만 `dedupSuffix: String(slotAt.getTime())`을 더한다. 헤더 주석에 ADR-0451.
- `.../wallet-reminder-guard.ts`: `status === 'POSTPONED'` 무조건 거절을 빼고 `starts_at !== expires_at` 비교만 남긴다. 주석을 새 일정/옛 일정으로 나눠 적는다.

### 4.2 시험

- `services/core-svc/test/notify-wallet-reminder.test.ts`:
  - 연기된 회차(새 시작 12-24 21:00, 생성 12-23 17:55)에서 `D-1`·`24H` 작업이 새 슬롯 시각과 새 `expires_at`으로 생기고, 키 끝에 슬롯 epoch가 붙는다. 같은 일정의 두 번째 바퀴는 중복이다.
  - 새 일정의 `D-1` 시각에 워커가 가드를 통과해 이메일·문자를 보낸다(가드가 `POSTPONED`를 무조건 거절하지 않는다).
  - 기존 시험 "연기되면 EXPIRED·wallet-event-changed"는 **옛 일정 작업**에서 그대로 통과한다(가드가 시각으로 거절).
  - `dedupSuffix`가 숫자가 아니면 `INVALID`이고, 맞으면 키 끝에 붙는다.
- 기존 11개 시험과 새 2개(총 13개)가 통과해야 한다.

### 4.3 문서

- `docs/features/notify.md` §4.15: 생산자 대상(`SCHEDULED`·`POSTPONED`)·중복 키 꼬리표·가드의 새 일정/옛 일정 판정.
- `docs/adr/0451-postponed-wallet-reminder-reschedule.md`: 결정 5개·결과·다른 선택지·되돌릴 조건.
- `docs/BUILD_ORDER.md` F-06-1 비고, `docs/PROGRESS.md` R-1027, `docs/progress-archive.md`, `docs/review/consistency-review.md`, `docs/00-summary.md`.

## 5. 시험과 판정

- **T1(단위)**: `corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-wallet-reminder.test.ts` — 13/13.
- **T2(이웃)**: `corepack pnpm --filter @peaket/core-svc typecheck`(의존 build 먼저), 필요하면 `notify-intake-inbox.test.ts`.
- **T3(정적)**: doc-check 0, records --check, roles-check.
- **T4(실제)**: 실제 PostgreSQL·SES·Solapi는 이 묶음 밖이다. 다음 CI가 최종 증거다.

## 6. 남는 것

- 실제 DB에서 연기 → 새 작업 → 발송 → 옛 작업 EXPIRED 통합 시험(기존 통합 시험에 이어 붙일지 결정).
- 실제 발송 사업자(F-06-6·F-06-9).
- 연기된 회차의 `EVENT_POSTPONED` 문안 자체는 purchase-svc가 맡는다(이 묶음은 월렛 안내만).

## 7. 검증 명령

```bash
corepack pnpm exec turbo run build --filter=@peaket/core-svc^...
corepack pnpm --filter @peaket/core-svc exec vitest run test/notify-wallet-reminder.test.ts
corepack pnpm --filter @peaket/core-svc typecheck
python tools/doc-check/check_all.py
node tools/ci/records.mjs --check && node tools/ci/roles-check.mjs
```

## 실패 확인

- 기준 트리(`33a253905`)에서 연기된 회차를 생산자에 넣으면 `#eligible`이 `SCHEDULED`만 받아 작업이 0이고, 새 시험의 `D-1`·`24H` 키 확인이 빨강이다.
- 기준 트리의 가드는 `status === 'POSTPONED'`이면 새 일정 작업도 `event-changed`로 끝내, 발송 시험이 `sent: 0`으로 빨강이다.
- 기존 11개 시험은 기준 트리에서 통과한다(동작 보존).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d99df1da2ffeGRUU03Dh6SKfD7 | deepseek-v4.1-flash | 2026-12-12T02:22:48+09:00 | 2026-12-12T02:22:48+09:00 |
| test | ses_d99c491e1ffeKXWpZiVTwTzzeP | deepseek-v4.1-flash | 2026-12-12T02:52:20+09:00 | 2026-12-12T02:52:20+09:00 |
| review | ses_d99c38bf8ffepmD293R2kn20kn | deepseek-v4.1-flash | 2026-12-12T02:52:53+09:00 | 2026-12-12T02:52:53+09:00 |
| impl | ses_d99c2491cffe1rdkcMsl21216T | deepseek-v4.1-flash | 2026-12-12T02:54:54+09:00 | 2026-12-12T02:54:54+09:00 |

## 리뷰

- **RV-01(설계)**: 중복 키 꼬리표를 연기된 회차에만 붙여 `SCHEDULED` 키를 바꾸지 않았다. 배포 직후 보내지 않은 예약 안내가 새 키로 다시 적재되는 일이 없다(ADR-0451 결정 2).
- **RV-02(경계)**: 새 시작 시각이 `now+28시간` 밖이면 그 시각이 창에 들어온 뒤에야 작업이 생긴다. 기존 `SCHEDULED`와 같은 창 규칙이고, 이미 지난 시각이면 만들지 않는다.
- **RV-03(가드)**: `status === 'POSTPONED'` 무조건 거절을 빼고 `starts_at === expires_at` 비교로 바꿨다. 옛 일정 작업은 계속 `EXPIRED`·`wallet-event-changed`이고 새 일정 작업만 발송된다. 재시도에서 슬롯 비교를 건너뛰는 기존 규칙(D1)도 그대로다.
- **RV-04(시험)**: 연기 회차 13/13. 기존 "연기되면 EXPIRED·wallet-event-changed" 시험이 그대로 통과해 옛 작업 거절이 보존됐고, 새 시험은 기준 트리에서 생산자가 0을 만들어 빨강이다.
- **RV-05(통과)**: core-svc typecheck 0, doc-check 0, records·roles-check 통과. 시험을 고정한다.
