# ADR-0451: 연기된 회차의 월렛 안내를 새 일정으로 다시 만들고, 중복 키에 일정 시각을 더한다

- **상태**: 채택(2026-12-12, F-06-1-resched, GAT-250). ADR-0438 결정 5(중복 키)·7(발송 직전 재확인)의 동작을 연기(POSTPONED) 회차에 한해 넓힌다. ADR-0438의 다른 결정(생산자 위치·일정 정본·대상·채널·슬롯)은 그대로다.
- **관련**: [docs/features/notify.md](../features/notify.md) §4.15, [docs/review/plans/F-06-1-D4.md](../review/plans/F-06-1-D4.md) §1.3(D2·D3), [docs/review/plans/F-06-1-resched.md](../review/plans/F-06-1-resched.md), [ADR-0438](0438-wallet-open-reminder-producer-core-svc.md).
- **관련 ID**: F-06-1, GAT-250, N-T19 ⑳~㉓.

## 맥락

- F-06-1-D4는 D2(연기된 회차의 새 일정 안내)와 D3(중복 키에 일정 넣기)를 후속 묶음으로 남겼다. 당시 생산자는 `status === 'SCHEDULED'`인 회차만 골랐고, 발송 직전 가드는 `status === 'POSTPONED'`이면 무조건 `event-changed`로 끝냈다.
- 그런데 정본 `docs/features/notify.md` §4.15는 이미 "연기·취소 뒤 새 일정은 생산자가 다음 바퀴에 새 작업으로 만든다"고 적고 있었다. 코드와 정본이 어긋난 자리다.
- 중복 키는 `WALLET_OPEN_REMINDER:{eventId}:{slot}:{accountId}:{channel}`이다. 일정이 바뀌어도 키가 같아, 생산자가 새 작업을 만들려 해도 `notification_dedup`의 기존 키에 막힌다. 그래서 D2만 고치면 새 일정 안내가 만들어지지 않는다.
- 기존 키를 모든 회차에서 일정 시각을 포함하도록 바꾸면, 배포 직후 아직 보내지 않은 모든 예약 안내가 새 키로 다시 적재돼 같은 안내를 두 번 보낼 수 있다.

## 결정

1. **생산자는 `SCHEDULED`·`POSTPONED` 회차를 모두 고른다.** `WalletOpenReminderProducer`의 대상 조건은 `(status === 'SCHEDULED' || status === 'POSTPONED') && starts_at > now`다. 연기된 회차는 core `event.starts_at`의 새 시각으로 슬롯(`D-1`·`DAY`·`24H`)을 다시 계산한다. 취소(`CANCELLED`)는 계속 만들지 않는다.
2. **중복 키 꼬리표는 연기된 회차에만 붙인다.** `NotificationIntake.notice`에 숫자만 받는 `dedupSuffix?`를 더하고, 있으면 키 끝에 `:{suffix}`를 붙인다. 생산자는 `POSTPONED`일 때만 `dedupSuffix = String(slotAt.getTime())`(슬롯 시각 epoch ms)을 넘긴다. `SCHEDULED` 키는 지금과 같아 배포 때 대량 재적재가 없다.
3. **발송 직전 가드는 상태가 아니라 시각으로 가른다.** `WalletReminderGuard`에서 `status === 'POSTPONED'` 무조건 거절을 없애고, `event.startsAt !== job.expiresAt`이면 `event-changed`로 끝내는 규칙을 그대로 쓴다. 연기 전 일정으로 만든 작업은 `expiresAt`이 옛 시작 시각이라 계속 거절되고, 새 일정으로 만든 작업은 `expiresAt`이 새 시작 시각이라 통과한다. 첫 시도의 슬롯 일치 검사도 그대로다.
4. **같은 회차를 여러 번 연기해도 새 작업이 하나씩 생긴다.** 연기할 때마다 슬롯 시각이 달라져 꼬리표가 달라지고, 이전 일정의 작업은 시각 비교로 `EXPIRED`가 된다. 같은 새 일정에서 두 번째 바퀴는 같은 꼬리표라 중복이다.
5. **계약·마이그레이션·표는 바꾸지 않는다.** `notification_dedup`·`notification_job`의 열과 유일 제약은 그대로이고, 키 문자열만 연기된 회차에서 길어진다. ticket-svc·core-svc 사이 계약도 바뀌지 않는다.

## 결과

- 좋은 점: 연기된 회차의 관람객이 새 일정 기준으로 다시 안내를 받는다. 옛 일정 시각의 작업은 보내지 않고 `wallet-event-changed`로 끝나며, 새 일정이 28시간 창에 들어오는 바퀴에 자동으로 만들어진다. `SCHEDULED` 키가 그대로라 배포 때 재적재가 없다.
- 나쁜 점: 중복 키가 연기된 회차에서만 길어져 키 모양이 두 가지가 된다. 연기를 반복하면 옛 작업이 `EXPIRED` 행으로 남고, 같은 회차의 키가 일정 수만큼 생긴다(7일 뒤 `notification_dedup` 정리 대상).
- 남는 한계: 새 시작 시각이 `now+28시간` 밖이면 그 시각이 창에 들어오는 뒤에야 작업이 생긴다(지금 `SCHEDULED`와 같은 창 규칙). 연기 뒤 시작 시각이 이미 지났으면 만들지 않는다. 실제 SES·Solapi 발송은 F-06-6·F-06-9, 실제 PostgreSQL 통합은 core-svc 통합 시험이 본다.

## 다른 선택지

| 대안 | 고르지 않은 까닭 |
| --- | --- |
| 모든 회차의 중복 키에 일정 시각을 넣는다 | 배포 직후 보내지 않은 예약 안내가 새 키로 다시 적재돼 같은 안내를 두 번 보낸다. 연기된 회차만 새 키가 필요하다 |
| `targetId`에 슬롯 시각을 넣는다 | 가드·시험·로그가 `{eventId}:{slot}` 모양을 읽는다. 중복 키만 바꾸면 되는 일에 작업 식별자까지 바꾼다 |
| 기존 작업의 `next_attempt_at`·`expires_at`을 고쳐 재사용한다 | 이미 보낸 작업·재시도 중인 작업과 섞이고, 가드의 첫 시도 슬롯 검사가 옛 시각을 본다. 새 일정은 새 작업이 단순하다 |
| 가드에서 `POSTPONED`를 계속 무조건 거절한다 | 정본 §4.15의 "새 일정은 생산자가 새 작업으로 만든다"와 어긋나고, 연기된 회차는 새 일정 안내를 영영 받지 못한다 |

## 되돌릴 조건

- 연기된 회차에서 같은 안내가 두 번 나가거나, 중복 키가 일정 수만큼 늘어 `notification_dedup`·`notification_job` 부피가 감당하기 어려워지면, 꼬리표를 빼고 `SCHEDULED`와 같은 키로 되돌린다(이때 연기 안내는 다시 만들지 않는다).
- `dedupSuffix`에 숫자 아닌 값이 들어오거나 키 길이 상한을 넘는 사례가 생기면, 꼬리표 대신 작업 식별자(`targetId`)를 바꾸는 방식으로 다시 설계한다.
