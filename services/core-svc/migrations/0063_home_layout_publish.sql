-- 홈 구성 게시(SCR-068, F-10-1/HOT-305): ops-svc가 core-svc CatalogAdminService.PublishHomeLayout으로 보낸
-- 배너·테마를 core_ops 연결로 통째로 교체한다. 0058은 core_app에 읽기(SELECT)만 주었다.
-- 표를 만들지 않고 권한만 더한다(게시는 트랜잭션에서 DELETE 후 INSERT).
GRANT SELECT, INSERT, DELETE ON "home_banner", "home_theme", "home_theme_item" TO core_ops;
