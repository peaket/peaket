-- F-06-9 RECLASS 남은 몫 갈래 B(N-T29 ⑥, docs/features/notify.md §4.4 '결과 조회'·§4.9.3, docs/data.md notification_delivery.channel).
-- Solapi 결과 보고(SINGLE-REPORT)가 알림톡을 문자(SMS·LMS)로 대체했다고 알리면 발송기가 그 배송 기록의 channel을 실제 SMS로 고친다.
-- core_notify에는 channel 한 칸 고치기만 더 준다. 저장소는 channel·requested_channel이 둘 다 ALIMTALK인 행만 SMS로 바꾸고 되돌리지 않는다.
-- 스키마는 바뀌지 않는다.
GRANT UPDATE ("channel") ON "notification_delivery" TO core_notify;
