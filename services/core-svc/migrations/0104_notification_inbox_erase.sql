-- 탈퇴와 1년 보존 만료로 알림함을 지우는 권한(docs/features/notify.md §4.11, ADR-0390, FR-044). 0062는 읽기와 읽음 표시만 주었다.
GRANT DELETE ON "notification_inbox" TO "core_app";
