-- W8-audit2b(소유자 결정 2026-11-16 OPEN[43], ADR-0278 결정 3·5): 파트너 명단 보기·내려받기 접속기록을
-- core Outbox 사건 `audit.data-accessed`로 보낸다. core_partner에는 넣기와 시퀀스 사용만 준다(읽기·고치기·지우기 없음).
-- 스키마는 바뀌지 않는다(attendee_export_audit 표·권한은 이전 판이 배포 창에 쓰도록 그대로 둔다).
GRANT INSERT ON "outbox" TO core_partner;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE "outbox_seq" TO core_partner;
