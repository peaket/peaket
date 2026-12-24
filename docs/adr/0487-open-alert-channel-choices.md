# ADR-0487: 오픈 알림 신청 때 브라우저·계정 알림함·휴대폰 채널을 고른다

- **상태**: 일부 대체(2026-12-18, ADR-0489가 결정 2·3의 모달 방식을 마이페이지 알림 설정으로 옮긴다. 결정 1·4는 유지). 휴대폰 채널(결정 1의 `PHONE`과 결정 3)은 [ADR-0557](0557-open-and-cancellation-alert-broadcast.md) 결정 8이 대신한다: 신청 알림에 문자를 쓰지 않는다(소유자 결정 2026-12-25).
- **관련**: FR-004, FR-018, FR-040, docs/features/notify.md §3.1, `docs/api/openapi.yaml` (`SubscriptionChannel`, `SubscriptionState.channels`, `createEventSubscription`), `apps/web/src/features/open-alert/`, `services/core-svc/src/modules/notify/`.
- **관련 ID**: FR-004, FR-053, N-T17.

## 맥락

- 지금까지 오픈 알림은 신청하면 이메일을 늘 보내고, 브라우저 웹 푸시는 계정에 푸시 구독이 있을 때만 보냈다. 신청 때 채널을 고르지 않았고 계정 알림함에 쌓이는지도 화면에서 알 수 없었다.
- 사용자는 오픈 알림을 신청할 때 브라우저 알림·계정 알림함·휴대폰 알림 가운데 원하는 것을 고르고, 휴대폰 알림을 고르면 휴대폰 본인확인을 마친 뒤 받을 수 있어야 한다.

## 결정

1. **신청 채널을 고른다.** `createEventSubscription` 본문에 `channels`(선택, `WEB_PUSH`·`INBOX`·`PHONE`)를 더하고 `SubscriptionState.channels`로 돌려준다. 새 신청의 기본값은 `WEB_PUSH`·`INBOX`이며 이메일은 채널과 상관없이 늘 보낸다.
2. **채널 선택은 모달에서 한다.** 오픈 알림을 켤 때 세 채널을 체크박스로 고르는 모달을 띄우고, 하나 이상 골라야 신청한다. `WEB_PUSH`를 고르면 기존처럼 브라우저 권한을 묻는다.
3. **휴대폰 알림은 본인확인을 거친다.** `PHONE`을 고른 계정이 휴대폰 본인확인 전이면 모달 안에서 본인확인을 시작할 수 있게 안내하고, 인증을 마치기 전에는 신청 버튼을 막는다.
4. **채널 설정을 저장한다.** `notification_subscription.channels`(`text[]`)을 더하고, 발송 워커는 구독 알림에서 고르지 않은 채널의 작업을 보내지 않으며 `INBOX`를 고르지 않으면 구독 알림의 알림함 행을 만들지 않는다.

## 결과

- 같은 회차라도 사용자마다 원하는 경로로 오픈 알림을 받는다. 계정 알림함 알림은 `GET /v1/notifications`와 머리 종 배지에서 보인다.
- 기본값은 기존 동작(웹 푸시 + 이메일)을 유지하면서 계정 알림함을 더한다. 휴대폰 문자는 본인확인이 있어야 켤 수 있다.
- 시험은 구독 HTTP·워커·알림함 시험과 화면 배선 시험이 본다.
