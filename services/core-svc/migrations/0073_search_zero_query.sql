-- HOT-280 잔여: 결과 0건 검색어 주간 목록(ADR-0414, docs/features/search.md §11 '0건 검색어 목록', docs/data.md search_zero_query).
-- 검색 원본이 search_query 줄과 같은 가린 검색어를 KST 주(월요일 날짜)마다 센다. 계정·IP·요청 ID는 두지 않는다.
-- 파드가 60초 [가정]마다 모은 수를 더하고(hits = hits + n), 주 끝 + 30일 뒤 그 주 줄을, 주 끝 + 1시간 [가정] 뒤 5번 미만 줄을 지운다.
-- 쓰기·읽기는 core_ops만 한다(관제 목록과 주기 일). 팬 경로(core_app)·파트너·검색 전용 연결(core_search)은 권한이 없다.
CREATE TABLE "search_zero_query" (
	"week_start" date NOT NULL,
	"query" text NOT NULL,
	"hits" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "search_zero_query_pk" PRIMARY KEY ("week_start", "query"),
	CONSTRAINT "search_zero_query_week_check" CHECK (extract(isodow from "week_start") = 1),
	CONSTRAINT "search_zero_query_query_check" CHECK (char_length("query") between 1 and 50),
	CONSTRAINT "search_zero_query_hits_check" CHECK ("hits" > 0)
);
--> statement-breakpoint
-- 0004의 기본 권한(새 표 SELECT를 core_app에 준다)을 이 표에서 거둔다. 팬 경로는 이 표를 읽을 일이 없다
REVOKE ALL ON "search_zero_query" FROM core_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "search_zero_query" TO core_ops;
