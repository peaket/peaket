-- F-03-5(OPS-410): 홈 구성(SCR-068 [홈 구성] 탭) 표. docs/data.md §2 home_layout, ADR-0063.
-- 배너·테마를 한 문서로 통째로 저장하고 판(version)으로 동시 수정을 막는다(openapi PUT /v1/ops/home-layout).
-- 한 행만 둔다(고정 UUID). 감사 체인의 record_id도 이 값이라서 되돌림·추적이 한 대상으로 모인다.
-- 배너 이미지(banner-images)와 판매 승인 확인은 이번 범위 밖이라 저장되는 배너는 빈 배열뿐이다.
CREATE TABLE "home_layout" (
  "id" uuid PRIMARY KEY,
  "version" integer DEFAULT 1 NOT NULL,
  "banners" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "themes" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "updated_by" text NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "home_layout_singleton_check" CHECK ("id" = '00000000-0000-7000-8000-000000000001'::uuid),
  CONSTRAINT "home_layout_version_check" CHECK ("version" > 0),
  CONSTRAINT "home_layout_banners_check" CHECK (case when jsonb_typeof("banners") = 'array' then jsonb_array_length("banners") <= 10 else false end),
  CONSTRAINT "home_layout_themes_check" CHECK (case when jsonb_typeof("themes") = 'array' then jsonb_array_length("themes") <= 5 else false end)
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "home_layout" TO ops_app;
-- 0015의 ALTER DEFAULT PRIVILEGES가 이 표의 DELETE를 이미 준다. 지금 판을 되돌려도 행을 지우지 않는다(이전 판은 감사 기록에)
REVOKE DELETE ON "home_layout" FROM ops_app;
